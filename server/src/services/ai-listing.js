import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { config } from '../config.js';
import { getDb } from '../db.js';
import {
  buildLocalDraft, buildDetailDesign, CATEGORY_KEYS, DEMO_BARCODES, getCategoryProfile,
  normalizeCategory, normalizePrice,
} from './catalog-templates.js';
import { comparePlatformPrices } from './price-compare.js';
import { CATEGORY_ART_DEFAULTS, renderProductArtBuffer } from './product-art.js';
import {
  hashString, randomToken, safeJsonParseFromModel, safeText, toInt, truncate,
} from '../utils/helpers.js';
import { nowIso } from '../utils/time.js';
import { withChatModelOptions } from '../utils/ai-request.js';

const SHOT_TYPES = new Set(['imageText', 'highlights', 'specs', 'quote', 'faq']);
const HEX = /^#[0-9a-fA-F]{6}$/;

async function prepareImage(file, fallback) {
  if (!file) return null;
  if (!file.mimetype?.startsWith('image/')) {
    throw Object.assign(new Error('仅支持上传图片文件'), { status: 400 });
  }
  try {
    const filename = `ai-${Date.now()}-${randomToken(5)}.jpg`;
    const output = path.join(config.uploadDir, filename);
    await sharp(file.buffer)
      .rotate()
      .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 86, mozjpeg: true })
      .toFile(output);
    return { url: `/uploads/${filename}`, filename, buffer: fs.readFileSync(output), fallback };
  } catch (error) {
    throw Object.assign(new Error(`图片处理失败：${error.message}`), { status: 400 });
  }
}

async function ensurePlaceholderImage(draft) {
  const defaults = CATEGORY_ART_DEFAULTS[draft.category] || CATEGORY_ART_DEFAULTS['家居生活'];
  const profile = getCategoryProfile(draft.category);
  const svgProduct = {
    title: draft.title,
    brand: draft.brand,
    category: draft.category,
    spec: draft.spec,
    art: {
      shape: defaults.shape,
      palette: defaults.palette,
      decor: defaults.decor,
      brand: draft.brand,
      title: draft.title,
      labelLines: [draft.brand || '星集严选', truncate(draft.title, 7), draft.spec || profile.defaultSpec],
    },
  };
  const buffer = await renderProductArtBuffer(svgProduct, 800);
  const filename = `ai-cover-${hashString(`${draft.title}|${draft.brand}|${draft.spec}`)}.png`;
  const output = path.join(config.uploadDir, filename);
  if (!fs.existsSync(output)) fs.writeFileSync(output, buffer);
  return `/uploads/${filename}`;
}

function normalizeSections(rawSections) {
  if (!Array.isArray(rawSections)) return null;
  const sections = [];
  for (const raw of rawSections.slice(0, 8)) {
    if (!raw || typeof raw !== 'object' || !SHOT_TYPES.has(raw.type)) continue;
    if (raw.type === 'imageText') {
      const text = safeText(raw.text, 1200);
      if (!text) continue;
      sections.push({
        type: 'imageText',
        kicker: safeText(raw.kicker, 40),
        title: safeText(raw.title, 80) || '关于这一件好物',
        text,
        bullets: Array.isArray(raw.bullets) ? raw.bullets.map((b) => safeText(b, 120)).filter(Boolean).slice(0, 5) : [],
      });
    } else if (raw.type === 'highlights') {
      const items = Array.isArray(raw.items) ? raw.items.slice(0, 6).map((item) => ({
        title: safeText(item?.title, 40),
        desc: safeText(item?.desc, 200),
      })).filter((item) => item.title && item.desc) : [];
      if (items.length) sections.push({ type: 'highlights', title: safeText(raw.title, 80) || '每一处，都刚刚好', items });
    } else if (raw.type === 'specs') {
      const items = Array.isArray(raw.items) ? raw.items.slice(0, 12).map((item) => ({
        label: safeText(item?.label, 30),
        value: safeText(item?.value, 130),
      })).filter((item) => item.label && item.value) : [];
      if (items.length) sections.push({ type: 'specs', title: safeText(raw.title, 80) || '产品参数', items });
    } else if (raw.type === 'faq') {
      const items = Array.isArray(raw.items) ? raw.items.slice(0, 8).map((item) => ({
        q: safeText(item?.q, 100), a: safeText(item?.a, 600),
      })).filter((item) => item.q && item.a) : [];
      if (items.length) sections.push({ type: 'faq', title: safeText(raw.title, 80) || '购买前你可能想知道', items });
    } else if (raw.type === 'quote') {
      const text = safeText(raw.text, 300);
      if (text) sections.push({ type: 'quote', text, caption: safeText(raw.caption, 100) });
    }
  }
  return sections.length >= 2 ? sections : null;
}

function normalizeSellingPoints(raw) {
  if (!Array.isArray(raw)) return null;
  const points = raw.slice(0, 4).map((item) => ({
    icon: /^[a-z0-9-]{1,24}$/i.test(String(item?.icon || '')) ? String(item.icon) : 'sparkles',
    title: safeText(item?.title, 30),
    desc: safeText(item?.desc, 160),
  })).filter((item) => item.title && item.desc);
  return points.length >= 2 ? points.slice(0, 3) : null;
}

function normalizeTheme(raw, fallback) {
  if (!raw || typeof raw !== 'object') return fallback;
  const gradient = Array.isArray(raw.gradient) && raw.gradient.length === 2 && raw.gradient.every((c) => HEX.test(c))
    ? raw.gradient
    : fallback.gradient;
  return {
    primary: HEX.test(raw.primary || '') ? raw.primary : fallback.primary,
    accent: HEX.test(raw.accent || '') ? raw.accent : fallback.accent,
    soft: HEX.test(raw.soft || '') ? raw.soft : fallback.soft,
    dark: HEX.test(raw.dark || '') ? raw.dark : fallback.dark,
    gradient,
  };
}

function mergeAiPayload(local, raw) {
  if (!raw || typeof raw !== 'object') return local;
  const category = raw.category && CATEGORY_KEYS.includes(raw.category)
    ? raw.category : (raw.category ? normalizeCategory(raw.category) : local.category);
  const title = safeText(raw.title, 80) || local.title;
  const merged = {
    ...local,
    title,
    subtitle: safeText(raw.subtitle, 120) || local.subtitle,
    brand: safeText(raw.brand, 40) || local.brand,
    category,
    spec: safeText(raw.spec, 40) || local.spec,
    description: safeText(raw.description, 2000) || local.description,
    tags: Array.isArray(raw.tags) ? raw.tags.map((t) => safeText(t, 20)).filter(Boolean).slice(0, 8) : local.tags,
    priceCents: normalizePrice(toInt(raw.priceCents, local.priceCents), local.priceCents),
    marketPriceCents: normalizePrice(toInt(raw.marketPriceCents, local.marketPriceCents), local.marketPriceCents),
  };
  const profile = getCategoryProfile(category);
  const baseDesign = buildDetailDesign(merged);
  const sellingPoints = normalizeSellingPoints(raw.sellingPoints) || profile.sellingPoints;
  const sections = normalizeSections(raw.sections) || baseDesign.sections;
  merged.detailDesign = {
    ...baseDesign,
    styleName: profile.styleName,
    theme: normalizeTheme(raw.theme, profile.theme),
    hero: {
      ...baseDesign.hero,
      badge: safeText(raw.badge, 30) || profile.badge,
      subtitle: merged.subtitle,
      highlight: `到手价 ¥${(merged.priceCents / 100).toFixed(2).replace(/\.00$/, '')}`,
      title: merged.title,
    },
    sellingPoints,
    sections,
  };
  return merged;
}

const HIGH_VALUE_PRICE_RULES = [
  {
    re: /(macbook|mac book|笔记本电脑|游戏本|轻薄本|thinkpad|surfacebook|surface laptop|matebook)/i,
    neg: /(保护套|保护壳|电脑包|内胆包|键盘膜|贴膜|贴纸|支架|充电器|电源|适配器|数据线|鼠标|耳机|散热)/i,
    label: '笔记本电脑', minCents: 100000,
  },
  {
    re: /(iphone|ipad|华为mate|平板电脑|智能手机|手机(?!壳|膜|架|套|配件)|手机$)/i,
    neg: /(保护套|保护壳|手机壳|钢化膜|贴膜|支架|充电器|充电宝|数据线|贴纸|散热)/i,
    label: '手机/平板整机', minCents: 50000,
  },
  {
    re: /(imac|台式机|一体机|显示器|投影仪|微单|单反相机|无人机)/i,
    neg: /(保护套|保护壳|支架|贴膜|贴纸|数据线|充电器|电源|适配器|云台)/i,
    label: '高价值数码整机', minCents: 60000,
  },
];

/**
 * 小模型偶尔会把「元」当成「分」填（例如 MacBook Air 填 7999 而不是 799900）。
 * 仅对明确的高价值整机关键词做一次 ×100 纠偏；配件/保护类关键词不触发。
 */
function fixHighValuePriceUnit(draft, warnings) {
  const title = `${draft.title || ''} ${draft.brand || ''}`;
  for (const rule of HIGH_VALUE_PRICE_RULES) {
    if (!rule.re.test(title) || rule.neg.test(title)) continue;
    if (draft.priceCents > 0 && draft.priceCents < rule.minCents && draft.priceCents * 100 <= 99999900) {
      draft.priceCents *= 100;
      if (draft.marketPriceCents > 0) draft.marketPriceCents *= 100;
      if (!(draft.marketPriceCents > draft.priceCents)) draft.marketPriceCents = Math.round((draft.priceCents * 1.3) / 100) * 100;
      warnings.push(`AI 返回的价格单位疑似把「元」当成「分」（这是${rule.label}整机），已自动按 ¥${(draft.priceCents / 100).toFixed(2).replace(/\.00$/, '')} 修正，请核对后再对外销售。`);
      return;
    }
  }
}

const LISTING_SYSTEM_PROMPT = `你是「星集优选」商城的资深电商商品运营与视觉文案专家。根据用户提供的商品线索，生成一份可以直接上架的商品资料 JSON（中文）。
严格要求：
1. 只输出一个 JSON 对象，不要输出 Markdown 或解释。
2. category 必须是 ["美妆个护","食品饮料","家居生活","数码配件"] 之一。
3. priceCents 与 marketPriceCents 是人民币「分」的整数，不是元：¥7999 必须输出 799900，不能输出 7999；价格要符合具体商品的实际整机市场价（如 MacBook Air 13 英寸笔记本通常是数千元到上万元，不能按几十元的配件价填写），价格末尾可用 9 结尾；marketPriceCents 应高于 priceCents。参考草稿中的价格只是系统占位，绝不能照抄，必须以图片识别的具体型号/配置重新判断。
4. 不得虚构具体认证、医疗功效、绝对化承诺或他人商标；描述以品质、体验、场景为主，语气真诚克制。
5. 字段结构：
{"title":"","subtitle":"","brand":"","category":"","spec":"","description":"","tags":[""],"priceCents":0,"marketPriceCents":0,"badge":"","theme":{"primary":"#RRGGBB","accent":"#RRGGBB","soft":"#RRGGBB","dark":"#RRGGBB","gradient":["#RRGGBB","#RRGGBB"]},"sellingPoints":[{"icon":"sparkles","title":"","desc":""}],"sections":[{"type":"imageText","kicker":"","title":"","text":"","bullets":[""]},{"type":"highlights","title":"","items":[{"title":"","desc":""}]},{"type":"specs","title":"","items":[{"label":"","value":""}]},{"type":"quote","text":"","caption":""},{"type":"faq","title":"","items":[{"q":"","a":""}]}]}
6. sellingPoints 恰好 3 条，icon 只能使用 sparkles、leaf、heart、coffee、package、home、gift、zap、bluetooth、award、star、shield 之一。
7. sections 至少包含 imageText、highlights、specs、faq 四种；specs 至少 6 项（含品牌、品名、规格/净含量、产地、保质期或质保、使用/储存方式）。`;

async function callListingModel({ localDraft, imageDataUrl, hintName, note, barcode }) {
  const model = imageDataUrl ? config.ai.visionModel : config.ai.model;
  const hints = [
    `用户填写/扫描到的商品线索：${hintName || '（未填写名称）'}`,
    barcode ? `条码/二维码内容：${barcode}` : '',
    note ? `补充说明：${note}` : '',
    `参考草稿（仅作占位，可优化，不必照抄；其中价格绝不可信）：${JSON.stringify({
      title: localDraft.title, brand: localDraft.brand, category: localDraft.category, spec: localDraft.spec,
      ...(imageDataUrl ? {} : { priceCents: localDraft.priceCents, marketPriceCents: localDraft.marketPriceCents }),
    })}`,
  ].filter(Boolean).join('\n');
  const userContent = imageDataUrl
    ? [{ type: 'text', text: `${hints}\n请识别图片中的商品信息（品类、包装文字、规格、卖点与价格区间），生成商品资料 JSON。` }, { type: 'image_url', image_url: { url: imageDataUrl } }]
    : `${hints}\n请根据线索生成商品资料 JSON。`;
  const response = await fetch(`${config.ai.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.ai.apiKey}`,
    },
    body: JSON.stringify(withChatModelOptions({
      model,
      temperature: 0.45,
      messages: [
        { role: 'system', content: LISTING_SYSTEM_PROMPT },
        { role: 'user', content: userContent },
      ],
    })),
    signal: AbortSignal.timeout(config.ai.timeoutMs),
  });
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(`大模型接口返回 ${response.status}：${text.slice(0, 180)}`);
  }
  const payload = await response.json();
  const content = payload?.choices?.[0]?.message?.content;
  const parsed = safeJsonParseFromModel(typeof content === 'string' ? content : JSON.stringify(content));
  if (!parsed) throw new Error('大模型未返回可解析的 JSON');
  return { raw: parsed, model };
}

/**
 * 拍照/扫码 → AI 商品草稿。
 * @param {object} params
 * @param {string} [params.barcode]
 * @param {string} [params.hintName]
 * @param {string} [params.note]
 * @param {object} [params.imageFile] multer memory file
 * @param {boolean} [params.withComparison]
 */
export async function generateListingDraft({
  barcode = '', hintName = '', note = '', imageFile = null, withComparison = true,
} = {}) {
  const db = getDb();
  // 生产环境必须使用真实大模型生成；本地规则模板只保留给 NODE_ENV=test 的自动化测试。
  if (config.env !== 'test' && !config.aiConfigured) {
    throw Object.assign(new Error('AI 上架未配置模型：请在后台「系统设置 → AI 与比价」填写 AI API Key、模型与视觉模型'), { status: 503, code: 'AI_NOT_CONFIGURED' });
  }
  const cleanBarcode = safeText(barcode, 120);
  const cleanHint = safeText(hintName, 120);
  const cleanNote = safeText(note, 300);
  const image = await prepareImage(imageFile);
  const existing = cleanBarcode
    ? db.prepare('SELECT * FROM products WHERE barcode = ? AND status != \'archived\' ORDER BY id ASC LIMIT 1').get(cleanBarcode)
    : null;
  const catalogHit = config.env === 'test' && cleanBarcode ? DEMO_BARCODES[cleanBarcode] : null; // 演示条码目录仅测试

  let local = buildLocalDraft({
    hintName: cleanHint,
    barcode: cleanBarcode,
    note: cleanNote,
    image: image?.url || existing?.image || '',
    demoCatalog: catalogHit,
    category: hintName || catalogHit ? undefined : undefined,
    priceCents: catalogHit?.priceCents,
    marketPriceCents: catalogHit?.marketPriceCents,
    brand: catalogHit?.brand,
    spec: existing?.spec || undefined,
  });

  const warnings = [];
  let confidence = local.confidence;
  if (existing) {
    local = buildLocalDraft({
      hintName: cleanHint || existing.title,
      barcode: cleanBarcode,
      note: cleanNote,
      image: existing.image,
      category: existing.category,
      brand: existing.brand,
      spec: existing.spec,
      priceCents: existing.price_cents,
      marketPriceCents: existing.market_price_cents,
      description: existing.description,
      tags: JSON.parse(existing.tags || '[]'),
    });
    local.existingProduct = { id: existing.id, title: existing.title, status: existing.status };
    warnings.push('该条码已对应商城中的现有商品，已载入原有资料；保存时将创建一条新商品。');
    confidence = 0.98;
  }

  let provider = 'local-rules';
  let model = null;
  let aiRaw = null;
  if (config.aiConfigured) {
    try {
      let dataUrl = null;
      if (image?.buffer) {
        dataUrl = `data:image/jpeg;base64,${image.buffer.toString('base64')}`;
      } else if (existing?.image) {
        // 仅当原图位于本地上传目录时，才把原图发送给视觉模型。
        const relative = String(existing.image).replace(/^\/uploads\//, '');
        if (String(existing.image).startsWith('/uploads/')) {
          const original = path.join(config.uploadDir, relative);
          if (fs.existsSync(original)) dataUrl = `data:image/jpeg;base64,${fs.readFileSync(original).toString('base64')}`;
        }
      }
      const aiResult = await callListingModel({ localDraft: local, imageDataUrl: dataUrl, hintName: cleanHint, note: cleanNote, barcode: cleanBarcode });
      aiRaw = aiResult.raw;
      model = aiResult.model;
      local = mergeAiPayload(local, aiRaw);
      fixHighValuePriceUnit(local, warnings);
      provider = 'openai-compatible';
      confidence = image ? 0.93 : 0.88;
    } catch (error) {
      if (config.env !== 'test') {
        throw Object.assign(new Error(`AI 生成失败：${error.message}。未保存任何草稿，请检查 AI 配置后重试`), { status: 502, code: 'AI_GENERATION_FAILED' });
      }
      warnings.push(`外部 AI 生成失败（测试环境回退本地引擎）：${error.message}`);
    }
  } else {
    if (!cleanHint && !existing && !catalogHit) {
      warnings.push('未配置视觉大模型（AI_API_KEY），且没有商品名称/条码线索：已生成基础模板草稿，请补充标题与卖点后再上架。');
    } else if (image && !cleanHint && !catalogHit && !existing) {
      warnings.push('未配置视觉大模型（AI_API_KEY），仅凭照片无法识别具体商品：已根据品类模板生成基础草稿，请核对并补充信息。');
    }
  }

  if (!local.image) {
    local.image = await ensurePlaceholderImage(local);
  }
  local.images = [local.image];
  local.sku = undefined;
  local.detailDesign = {
    ...local.detailDesign,
    hero: {
      ...local.detailDesign.hero,
      subtitle: local.subtitle,
      highlight: `到手价 ¥${(local.priceCents / 100).toFixed(2).replace(/\.00$/, '')}`,
    },
  };

  let comparison = null;
  if (withComparison) {
    try {
      comparison = await comparePlatformPrices({
        title: local.title, brand: local.brand || '', spec: local.spec || '', barcode: local.barcode || '',
        category: local.category, priceCents: local.priceCents, marketPriceCents: local.marketPriceCents,
      });
    } catch (error) {
      // 比价 API 未接入/暂不可用时不影响 AI 上架本身；草稿不生成任何伪造行情。
      warnings.push(error.code === 'PRICE_PROVIDER_UNAVAILABLE' || error.status === 503
        ? '多平台比价数据源尚未接入，本次草稿未生成比价行情；请配置授权比价 API 后重新比价。'
        : error.code === 'PRICE_NO_SAME_PRODUCT'
          ? '未找到同品牌同型号/同规格的授权报价，本次未生成比价行情；不会用跨品牌或相似款价格替代。'
          : `多平台比价请求失败：${error.message}；本次草稿未生成比价行情，可稍后单独重试。`);
    }
  }

  return {
    draft: {
      ...local,
      confidence,
      detailDesign: local.detailDesign,
      aiMeta: {
        provider, model, confidence, warnings, barcode: cleanBarcode,
        generatedAt: nowIso(), reviewRequired: true,
        imageSource: image ? 'upload' : (local.image ? 'generated-or-existing' : 'none'),
      },
      existingProduct: local.existingProduct || null,
    },
    comparison,
  };
}

export { ensurePlaceholderImage };
