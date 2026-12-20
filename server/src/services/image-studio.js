import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { config } from '../config.js';
import { getDb } from '../db.js';
import { nowIso } from '../utils/time.js';
import { presentProduct, updateProduct } from './products.js';

/**
 * 商品图片工作室：AI 精修 + 3 张可读的详情图。
 *
 * - 精修：调用 OpenAI 兼容的 SiliconFlow 图像编辑模型 Qwen/Qwen-Image-Edit-2509
 *   （POST {baseUrl}/images/generations，image 传 data URL）。
 * - 详情图：用 sharp 把精修图和准确的商品文案做成本地 SVG 排版图，避免图像模型写错中文。
 * - 只更新草稿/商品图片，不改变上架状态和售价。
 */

export const IMAGE_EDIT_MODEL = 'Qwen/Qwen-Image-Edit-2509';
const IMAGE_EDIT_TIMEOUT_MS = 180000;

function escapeXml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[ch]));
}

function clampText(value, max = 40) {
  return Array.from(String(value ?? '').trim()).slice(0, max).join('');
}

function sniffMime(buffer) {
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.length >= 12 && buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return 'image/jpeg';
}

function dataUrl(buffer, mime = null) {
  return `data:${mime || sniffMime(buffer)};base64,${buffer.toString('base64')}`;
}

function uploadPath(product) {
  const image = String(product?.image || '');
  if (!image.startsWith('/uploads/')) throw new Error('商品主图不在可编辑的 uploads 目录中');
  const filename = path.basename(image);
  const resolved = path.join(config.uploadDir, filename);
  if (!fs.existsSync(resolved)) throw new Error('商品主图文件不存在');
  return resolved;
}

function wrapZh(text, maxChars = 12) {
  let rest = String(text || '').replace(/\s+/g, ' ').trim();
  const lines = [];
  while (rest.length > maxChars) {
    let cut = maxChars;
    for (let i = maxChars; i > Math.max(4, maxChars - 4); i -= 1) {
      if (/[，。；、,.;:：!?！？]/.test(rest[i - 1])) { cut = i; break; }
    }
    lines.push(rest.slice(0, cut));
    rest = rest.slice(cut).trim();
  }
  if (rest) lines.push(rest);
  return lines.slice(0, 2);
}

function palette(product) {
  const theme = product?.detailDesign?.theme || {};
  return {
    primary: /^#[0-9a-f]{6}$/i.test(theme.primary || '') ? theme.primary : '#E65343',
    accent: /^#[0-9a-f]{6}$/i.test(theme.accent || '') ? theme.accent : '#FFC766',
    dark: /^#[0-9a-f]{6}$/i.test(theme.dark || '') ? theme.dark : '#261F1C',
    soft: /^#[0-9a-f]{6}$/i.test(theme.soft || '') ? theme.soft : '#FFF5EF',
  };
}

function productPoints(product) {
  const fromDesign = Array.isArray(product?.detailDesign?.sellingPoints) ? product.detailDesign.sellingPoints : [];
  const points = fromDesign.map((p) => ({
    title: clampText(p?.title || '', 12),
    desc: clampText(p?.desc || '', 42),
  })).filter((p) => p.title);
  while (points.length < 3) {
    const tag = (product?.tags || [])[points.length];
    points.push({ title: clampText(tag || ['商品亮点', '日常适用', '品质之选'][points.length], 12), desc: clampText(product?.subtitle || product?.description || '', 30) });
  }
  return points.slice(0, 3);
}

function titleFontSize(title) {
  const len = Array.from(String(title || '')).length;
  if (len > 18) return 56;
  if (len > 13) return 66;
  if (len > 9) return 78;
  return 92;
}

function svgDocument(width, height, body) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${body}</svg>`;
}

function buildDetailOneSvg(product, mainDataUrl) {
  const c = palette(product);
  const title = escapeXml(clampText(product.title, 26));
  const subtitle = escapeXml(clampText(product.subtitle || product.description || '', 28));
  const brand = escapeXml(clampText(product.brand || '', 16));
  const points = productPoints(product);
  const chipWidth = 276;
  const chips = points.map((point, i) => {
    const x = 84 + i * (chipWidth + 20);
    return `<rect x="${x}" y="354" width="${chipWidth}" height="66" rx="33" fill="${c.primary}"/>
      <text x="${x + chipWidth / 2}" y="397" text-anchor="middle" font-size="30" font-weight="700" fill="#fff">${escapeXml(clampText(point.title, 9))}</text>`;
  }).join('');
  const body = `
  <defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#FFF9F4"/><stop offset="1" stop-color="#FFE8DD"/></linearGradient></defs>
  <rect width="1080" height="1440" fill="url(#bg)"/>
  <circle cx="1020" cy="100" r="270" fill="${c.primary}" opacity="0.10"/>
  <circle cx="30" cy="1300" r="300" fill="${c.accent}" opacity="0.18"/>
  <text x="84" y="118" font-family="Microsoft YaHei, PingFang SC, Noto Sans CJK SC, sans-serif" font-size="30" font-weight="700" letter-spacing="2" fill="${c.primary}">${brand} · 商品详情</text>
  <text x="80" y="236" font-family="Microsoft YaHei, PingFang SC, Noto Sans CJK SC, sans-serif" font-size="${titleFontSize(title)}" font-weight="800" fill="${c.dark}">${title}</text>
  <text x="84" y="305" font-family="Microsoft YaHei, PingFang SC, Noto Sans CJK SC, sans-serif" font-size="34" fill="#6C5C56">${subtitle}</text>
  ${chips}
  <rect x="164" y="456" width="752" height="900" rx="48" fill="#fff" stroke="#F3E0D6" stroke-width="3"/>
  <image x="250" y="486" width="580" height="840" href="${mainDataUrl}" preserveAspectRatio="xMidYMid meet"/>
  <text x="540" y="1396" text-anchor="middle" font-family="Microsoft YaHei, PingFang SC, Noto Sans CJK SC, sans-serif" font-size="25" fill="#9B8B85">${brand} · ${title}</text>`;
  return svgDocument(1080, 1440, body);
}

async function cropForDetail(mainBuffer) {
  const meta = await sharp(mainBuffer).metadata();
  const width = meta.width || 768;
  const height = meta.height || 1360;
  const left = Math.max(0, Math.round(width * 0.12));
  const top = Math.max(0, Math.round(height * 0.08));
  const cw = Math.min(width - left, Math.round(width * 0.76));
  const ch = Math.min(height - top, Math.round(height * 0.60));
  return sharp(mainBuffer).extract({ left, top, width: cw, height: ch }).resize(620, 960, { fit: 'inside' }).jpeg({ quality: 90 }).toBuffer();
}

function buildDetailTwoSvg(product, cropDataUrl) {
  const c = palette(product);
  const title = escapeXml(clampText(product.title, 24));
  const subtitle = escapeXml(clampText(product.subtitle || product.description || '', 28));
  const points = productPoints(product);
  const blocks = points.map((point, i) => {
    const y = 430 + i * 252;
    const lines = wrapZh(point.desc, 12);
    return `<rect x="580" y="${y}" width="70" height="70" rx="20" fill="${c.soft}"/>
      <text x="615" y="${y + 47}" text-anchor="middle" font-family="Microsoft YaHei, PingFang SC, Noto Sans CJK SC, sans-serif" font-size="30" font-weight="800" fill="${c.primary}">0${i + 1}</text>
      <text x="672" y="${y + 44}" font-family="Microsoft YaHei, PingFang SC, Noto Sans CJK SC, sans-serif" font-size="38" font-weight="800" fill="${c.dark}">${escapeXml(point.title)}</text>
      ${lines.map((line, li) => `<text x="672" y="${y + 98 + li * 38}" font-family="Microsoft YaHei, PingFang SC, Noto Sans CJK SC, sans-serif" font-size="26" fill="#6C5C56">${escapeXml(line)}</text>`).join('')}
      ${i < 2 ? `<line x1="580" y1="${y + 205}" x2="990" y2="${y + 205}" stroke="#EBDAD0" stroke-width="2"/>` : ''}`;
  }).join('');
  const body = `
  <defs><clipPath id="cropClip"><rect x="74" y="398" width="454" height="904" rx="38"/></clipPath></defs>
  <rect width="1080" height="1440" fill="#F8F3EE"/>
  <rect x="0" y="0" width="1080" height="18" fill="${c.primary}"/>
  <text x="80" y="136" font-family="Microsoft YaHei, PingFang SC, Noto Sans CJK SC, sans-serif" font-size="29" font-weight="700" letter-spacing="2" fill="${c.primary}">DETAIL / 细节展示</text>
  <text x="78" y="234" font-family="Microsoft YaHei, PingFang SC, Noto Sans CJK SC, sans-serif" font-size="78" font-weight="800" fill="${c.dark}">细节，看得见</text>
  <text x="82" y="300" font-family="Microsoft YaHei, PingFang SC, Noto Sans CJK SC, sans-serif" font-size="32" fill="#6C5C56">${subtitle}</text>
  <rect x="64" y="388" width="474" height="924" rx="44" fill="#fff" stroke="#EEDCD2" stroke-width="3"/>
  <g clip-path="url(#cropClip)"><image x="74" y="398" width="454" height="904" href="${cropDataUrl}" preserveAspectRatio="xMidYMid slice"/></g>
  ${blocks}
  <text x="540" y="1400" text-anchor="middle" font-family="Microsoft YaHei, PingFang SC, Noto Sans CJK SC, sans-serif" font-size="25" fill="#9B8B85">${title}</text>`;
  return svgDocument(1080, 1440, body);
}

function buildDetailThreeSvg(product, mainDataUrl) {
  const c = palette(product);
  const title = escapeXml(clampText(product.title, 25));
  const subtitle = escapeXml(clampText(product.subtitle || product.description || '', 30));
  const tags = Array.from(new Set((product.tags || []).map((t) => String(t).trim()).filter(Boolean))).slice(0, 4);
  const chips = tags.map((tag, i) => {
    const x = 68 + i * 240;
    return `<rect x="${x}" y="1180" width="224" height="68" rx="34" fill="#fff" opacity="0.92"/><text x="${x + 112}" y="1225" text-anchor="middle" font-family="Microsoft YaHei, PingFang SC, Noto Sans CJK SC, sans-serif" font-size="27" font-weight="700" fill="${c.dark}">${escapeXml(clampText(tag, 8))}</text>`;
  }).join('');
  const body = `
  <defs><linearGradient id="bg3" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#FFF5EE"/><stop offset="1" stop-color="#FFDCCB"/></linearGradient></defs>
  <rect width="1080" height="1440" fill="url(#bg3)"/>
  <circle cx="1010" cy="90" r="270" fill="${c.primary}" opacity="0.12"/>
  <text x="80" y="132" font-family="Microsoft YaHei, PingFang SC, Noto Sans CJK SC, sans-serif" font-size="29" font-weight="700" letter-spacing="2" fill="${c.primary}">SCENES / 适用场景</text>
  <text x="78" y="235" font-family="Microsoft YaHei, PingFang SC, Noto Sans CJK SC, sans-serif" font-size="76" font-weight="800" fill="${c.dark}">办公 · 学习 · 会议</text>
  <text x="82" y="303" font-family="Microsoft YaHei, PingFang SC, Noto Sans CJK SC, sans-serif" font-size="31" fill="#6C5C56">${subtitle}</text>
  <rect x="64" y="366" width="952" height="630" rx="48" fill="#fff" stroke="#EEDCD2" stroke-width="3"/>
  <text x="120" y="460" font-family="Microsoft YaHei, PingFang SC, Noto Sans CJK SC, sans-serif" font-size="32" font-weight="700" fill="#B9AEA7">今日要点</text>
  <line x1="120" y1="522" x2="900" y2="522" stroke="#F2E3DB" stroke-width="5" stroke-linecap="round"/>
  <line x1="120" y1="607" x2="780" y2="607" stroke="#F2E3DB" stroke-width="5" stroke-linecap="round"/>
  <line x1="120" y1="692" x2="850" y2="692" stroke="#F2E3DB" stroke-width="5" stroke-linecap="round"/>
  <line x1="120" y1="777" x2="630" y2="777" stroke="#F2E3DB" stroke-width="5" stroke-linecap="round"/>
  <text x="120" y="882" font-family="Microsoft YaHei, PingFang SC, Noto Sans CJK SC, sans-serif" font-size="32" font-weight="700" fill="${c.primary}">清晰书写 · 红色醒目</text>
  <image x="730" y="430" width="230" height="500" href="${mainDataUrl}" preserveAspectRatio="xMidYMin meet" transform="rotate(18 845 680)"/>
  ${chips}
  <text x="540" y="1368" text-anchor="middle" font-family="Microsoft YaHei, PingFang SC, Noto Sans CJK SC, sans-serif" font-size="26" fill="#8F7D75">${title}</text>`;
  return svgDocument(1080, 1440, body);
}

async function fetchGeneratedImage(prompt, imageBuffer) {
  if (!config.ai.apiKey) throw new Error('AI API Key 未配置，无法调用图像编辑模型');
  const endpoint = `${String(config.ai.baseUrl || '').replace(/\/$/, '')}/images/generations`;
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.ai.apiKey}` },
    body: JSON.stringify({ model: IMAGE_EDIT_MODEL, prompt, image: dataUrl(imageBuffer), num_inference_steps: 25 }),
    signal: AbortSignal.timeout(IMAGE_EDIT_TIMEOUT_MS),
  });
  const text = await response.text();
  let payload = null;
  try { payload = text ? JSON.parse(text) : null; } catch { payload = null; }
  if (!response.ok) {
    const message = payload?.message || payload?.error || text.slice(0, 200) || response.statusText;
    throw new Error(`图像编辑接口返回 ${response.status}：${message}`);
  }
  const url = payload?.images?.[0]?.url;
  if (!url) throw new Error('图像编辑接口未返回图片地址');
  const imageResponse = await fetch(url, { signal: AbortSignal.timeout(60000) });
  if (!imageResponse.ok) throw new Error(`下载生成图片失败：HTTP ${imageResponse.status}`);
  return Buffer.from(await imageResponse.arrayBuffer());
}

/**
 * 为已上传的商品生成精修主图 + 3 张详情图，并写回商品（不改变 status / price）。
 * @param {number} productId
 */
export async function runProductImageStudio(productId) {
  const db = getDb();
  const row = db.prepare('SELECT * FROM products WHERE id = ?').get(Number(productId));
  if (!row) throw new Error(`商品 #${productId} 不存在`);
  const product = presentProduct(row, { full: true });
  const sourcePath = uploadPath(product);
  const sourceBuffer = fs.readFileSync(sourcePath);

  const prompt = `电商商品主图精修：只保留照片中的${clampText(product.title, 30)}，完全移除手、手指、杂物和杂乱背景；将商品主体完整、竖直居中放在干净的纯白或极浅灰影棚背景上，柔和均匀的灯光，清晰呈现颜色、外观、品牌文字和细节；保持商品形状、颜色、文字和比例不变，不添加其他物品、价格、促销标签、认证标志或额外文字；电商高级质感，画面干净，细节清晰。`;
  const editedRaw = await fetchGeneratedImage(prompt, sourceBuffer);
  const editedJpeg = await sharp(editedRaw).jpeg({ quality: 91 }).toBuffer();

  const stamp = Date.now();
  const mainName = `studio-${product.id}-main-${stamp}.jpg`;
  await sharp(editedJpeg).toFile(path.join(config.uploadDir, mainName));
  const mainDataUrl = dataUrl(editedJpeg);

  const cropBuffer = await cropForDetail(editedJpeg);
  const cropDataUrl = dataUrl(cropBuffer);
  const specs = [
    { key: '1', title: '卖点一览', svg: buildDetailOneSvg(product, mainDataUrl) },
    { key: '2', title: '细节展示', svg: buildDetailTwoSvg(product, cropDataUrl) },
    { key: '3', title: '适用场景', svg: buildDetailThreeSvg(product, mainDataUrl) },
  ];
  const detailImages = [];
  for (const item of specs) {
    const filename = `studio-${product.id}-detail-${item.key}-${stamp}.jpg`;
    const buffer = await sharp(Buffer.from(item.svg)).jpeg({ quality: 92 }).toBuffer();
    await sharp(buffer).toFile(path.join(config.uploadDir, filename));
    detailImages.push({ title: item.title, url: `/uploads/${filename}` });
  }

  const existingDesign = product.detailDesign && typeof product.detailDesign === 'object' ? product.detailDesign : {};
  const existingSections = Array.isArray(existingDesign.sections) ? existingDesign.sections.filter((section) => section?.type !== 'image') : [];
  const newSections = detailImages.map((item, i) => ({ type: 'image', title: item.title, image: item.url, caption: i === 0 ? product.subtitle || '' : '' }));
  const faqIndex = existingSections.findIndex((section) => section?.type === 'faq');
  const insertAt = faqIndex >= 0 ? faqIndex : existingSections.length;
  const nextDesign = {
    ...existingDesign,
    sections: [...existingSections.slice(0, insertAt), ...newSections, ...existingSections.slice(insertAt)],
  };

  const previousImages = (Array.isArray(product.images) ? product.images : []).filter((x) => x && x !== product.image && x.startsWith('/uploads/') && !x.startsWith('/uploads/studio-'));
  const updated = updateProduct(product.id, {
    image: `/uploads/${mainName}`,
    images: [`/uploads/${mainName}`, ...detailImages.map((item) => item.url), ...previousImages.filter((x) => x !== `/uploads/${mainName}`)],
    detailDesign: nextDesign,
    aiMeta: {
      ...(product.aiMeta || {}),
      studio: { model: IMAGE_EDIT_MODEL, generatedAt: nowIso(), mainImage: `/uploads/${mainName}`, detailImages: detailImages.map((item) => item.url) },
    },
  });
  return { product: updated, mainImage: `/uploads/${mainName}`, detailImages: detailImages.map((item) => item.url) };
}
