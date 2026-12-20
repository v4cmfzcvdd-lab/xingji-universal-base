import { config } from '../config.js';
import { hashString, truncate, yuan } from '../utils/helpers.js';

/**
 * 多平台比价连接器。
 *
 * 生产/开发环境固定使用 authorized_http：请求管理员在系统设置中配置的授权比价 API，
 * 不生成任何模拟/兜底报价；只有 NODE_ENV=test 的自动化测试可使用 simulated provider。
 * provider: ({ title, category, basePriceCents, priceCents, marketPriceCents }) => Promise<Array<Quote>>
 */
const PLATFORMS = [
  { key: 'jd', name: '京东', shopSuffix: '京东自营旗舰店', factor: 1.04, jitter: 0.035 },
  { key: 'tmall', name: '天猫', shopSuffix: '官方旗舰店', factor: 1.01, jitter: 0.03 },
  { key: 'pdd', name: '拼多多', shopSuffix: '品牌百亿补贴店', factor: 0.94, jitter: 0.04 },
  { key: 'douyin', name: '抖音商城', shopSuffix: '品牌官方店', factor: 0.97, jitter: 0.045 },
];

function roundTo90(cents) {
  return Math.max(500, Math.round(Number(cents) / 100) * 100 - 10);
}

function platformUrl(platform, keyword) {
  const q = encodeURIComponent(keyword);
  switch (platform.key) {
    case 'jd': return `https://search.jd.com/Search?keyword=${q}&enc=utf-8`;
    case 'tmall': return `https://list.tmall.com/search_product.htm?q=${q}`;
    case 'pdd': return `https://mobile.yangkeduo.com/search_result.html?search_key=${q}`;
    case 'douyin': return `https://www.douyin.com/search/${q}`;
    default: return 'https://www.baidu.com/s?wd=' + q;
  }
}

function simulateProvider({ title, basePriceCents }) {
  const keyword = truncate(title.replace(/[（(].*?[)）]/g, '').trim(), 40);
  return PLATFORMS.map((platform) => {
    const seed = hashString(`${keyword}|${platform.key}`);
    const jitter = ((seed % 1000) / 1000 - 0.5) * 2 * platform.jitter;
    const raw = basePriceCents * (platform.factor + jitter);
    const priceCents = roundTo90(raw);
    const sales = 320 + (seed % 8600);
    return {
      platform: platform.name,
      platformKey: platform.key,
      shopName: `${truncate(keyword.split(/\s+/)[0] || '星集', 10)}·${platform.shopSuffix}`,
      priceCents,
      shippingCents: seed % 4 === 0 ? 800 : 0,
      rating: Number((4.6 + ((seed % 35) / 100)).toFixed(1)),
      sales,
      url: platformUrl(platform, keyword),
      dataSource: 'simulated',
    };
  });
}

const GENERIC_SPECS = new Set(['标准款', '标准版', '标准', '默认', '通用', '均码', '其他', '基础款', '普通款', '无', 'none']);

function compactKey(value) {
  return String(value ?? '').toLowerCase().replace(/\s+/g, '').replace(/[^\p{L}\p{N}]/gu, '');
}

function canonicalBrand(value) {
  return compactKey(String(value || '').replace(/苹果/g, 'apple'));
}

function canonicalProductTitle(value, brand) {
  let raw = String(value || '').toLowerCase().replace(/苹果/g, 'apple');
  const b = String(brand || '').trim().toLowerCase();
  if (b) raw = raw.split(b).join('');
  return compactKey(raw
    .replace(/星集优选|星集严选/g, '')
    .replace(/官方旗舰店|官方店|旗舰店|专营店|自营|正品|全新|包邮|现货/g, ''));
}

function bigramDice(a, b) {
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const grams = new Map();
  for (let i = 0; i < a.length - 1; i += 1) {
    const g = a.slice(i, i + 2);
    grams.set(g, (grams.get(g) || 0) + 1);
  }
  let overlap = 0;
  for (let i = 0; i < b.length - 1; i += 1) {
    const g = b.slice(i, i + 2);
    const n = grams.get(g) || 0;
    if (n > 0) { overlap += 1; grams.set(g, n - 1); }
  }
  return (2 * overlap) / (a.length - 1 + b.length - 1);
}

/**
 * 严格同款判定：必须同品牌；型号/条码/规格冲突直接淘汰；其余用清理后的标题相似度兜底。
 * 宁可没有比价，也不能把跨品牌、相似款、不同规格的价格混进来。
 */
export function sameBrandSameProduct(target, quote) {
  if (!target || !quote) return { matched: false, reason: '缺少商品身份' };
  const targetBrand = canonicalBrand(target.brand);
  const quoteBrand = canonicalBrand(quote.brand);
  if (!targetBrand || !quoteBrand || targetBrand !== quoteBrand) return { matched: false, reason: '品牌不一致或缺少品牌' };
  const targetBarcode = compactKey(target.barcode);
  const quoteBarcode = compactKey(quote.barcode);
  if (targetBarcode && quoteBarcode && targetBarcode !== quoteBarcode) return { matched: false, reason: '条码不一致' };
  const targetModel = compactKey(target.model);
  const quoteModel = compactKey(quote.model);
  if (targetModel && quoteModel && targetModel !== quoteModel) return { matched: false, reason: '型号不一致' };
  const targetSpec = compactKey(target.spec);
  const quoteSpec = compactKey(quote.spec);
  if (targetSpec && quoteSpec && !GENERIC_SPECS.has(targetSpec) && !GENERIC_SPECS.has(quoteSpec) && targetSpec !== quoteSpec) {
    return { matched: false, reason: '规格不一致' };
  }
  const strongCode = Boolean((targetBarcode && quoteBarcode && targetBarcode === quoteBarcode) || (targetModel && quoteModel && targetModel === quoteModel));
  if (strongCode) return { matched: true, similarity: 1, basis: 'brand+code' };
  const ta = canonicalProductTitle(target.title, target.brand);
  const qa = canonicalProductTitle(quote.title, quote.brand);
  if (!ta || !qa) return { matched: false, reason: '缺少可比商品标题' };
  const similarity = bigramDice(ta, qa);
  if (similarity < 0.62) return { matched: false, reason: '标题相似度不足', similarity: Number(similarity.toFixed(3)) };
  return { matched: true, similarity: Number(similarity.toFixed(3)), basis: 'brand+title' };
}

function safeHttpUrl(value) {
  const raw = String(value || '').trim();
  return /^https?:\/\//i.test(raw) ? raw : '';
}

function normalizeAuthorizedQuote(quote, index) {
  if (!quote || typeof quote !== 'object') return null;
  const rawPrice = Number(quote.priceCents ?? quote.price ?? NaN);
  if (!Number.isFinite(rawPrice) || rawPrice <= 0) return null;
  const platform = String(quote.platform || quote.platformName || quote.source || '').trim().slice(0, 40);
  const platformKey = String(quote.platformKey || platform.toLowerCase().replace(/[^a-z0-9]+/g, '-') || `platform-${index + 1}`).slice(0, 40);
  const shopName = String(quote.shopName || quote.shop || quote.seller || quote.merchant || platform || '授权数据源').trim().slice(0, 80);
  return {
    platform: platform || `平台${index + 1}`,
    platformKey,
    shopName,
    brand: String(quote.brand || quote.brandName || quote.brand_name || '').trim().slice(0, 80),
    title: String(quote.title || quote.productTitle || quote.product_title || quote.name || '').trim().slice(0, 200),
    model: String(quote.model || quote.modelName || quote.modelCode || quote.sku || '').trim().slice(0, 80),
    spec: String(quote.spec || quote.specification || quote.variant || '').trim().slice(0, 120),
    barcode: String(quote.barcode || quote.gtin || quote.ean || '').replace(/\s+/g, '').slice(0, 40),
    priceCents: Math.round(rawPrice),
    shippingCents: Math.max(0, Math.round(Number(quote.shippingCents ?? quote.shipping ?? 0) || 0)),
    rating: Number.isFinite(Number(quote.rating)) ? Number(quote.rating) : 0,
    sales: Number.isFinite(Number(quote.sales)) ? Number(quote.sales) : 0,
    url: safeHttpUrl(quote.url || quote.link),
    dataSource: 'authorized_api',
  };
}

/**
 * 授权比价 HTTP 连接器（生产默认 provider）。
 * 由管理员在后台「系统设置 → AI 与比价」配置 endpoint/apiKey；严格按真实接口返回报价，
 * 不生成任何兜底/模拟报价。接口契约：
 *   POST endpoint
 *   Authorization: Bearer <apiKey>（配置 Key 时）
 *   Body: { title, category, priceCents, marketPriceCents }
 *   Response: Quote[] 或 { quotes: Quote[] }；Quote 至少含 platform、shopName、priceCents，可选 platformKey/shippingCents/rating/sales/url。
 */
async function authorizedHttpProvider({ title, brand, model, spec, barcode, category, priceCents, marketPriceCents }) {
  const endpoint = config.priceCompare?.endpoint;
  if (!endpoint) {
    throw Object.assign(new Error('授权比价 API 尚未配置：请在后台「系统设置 → AI 与比价」填写接口地址与 Key'), { status: 503, code: 'PRICE_PROVIDER_UNAVAILABLE' });
  }
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
  if (config.priceCompare.apiKey) headers.Authorization = `Bearer ${config.priceCompare.apiKey}`;
  let response;
  try {
    response = await fetch(endpoint, {
      method: 'POST', headers,
      body: JSON.stringify({ title, brand, model, spec, barcode, category, priceCents, marketPriceCents }),
      signal: AbortSignal.timeout(Math.min(60000, Math.max(1000, Number(config.priceCompare.timeoutMs) || 10000))),
    });
  } catch (error) {
    const reason = error?.name === 'TimeoutError' ? '请求超时' : (error?.message || '网络错误');
    throw Object.assign(new Error(`授权比价 API 请求失败：${reason}`), { status: 502, code: 'PRICE_PROVIDER_FAILED' });
  }
  const text = await response.text().catch(() => '');
  let payload = null;
  try { payload = text ? JSON.parse(text) : null; } catch { payload = null; }
  if (!response.ok) {
    throw Object.assign(new Error(`授权比价 API 返回错误（${response.status}）：${payload?.message || payload?.error || text.slice(0, 160)}`), { status: 502, code: 'PRICE_PROVIDER_FAILED' });
  }
  const list = Array.isArray(payload) ? payload : (Array.isArray(payload?.quotes) ? payload.quotes : (Array.isArray(payload?.data?.quotes) ? payload.data.quotes : []));
  const quotes = list.slice(0, 30).map(normalizeAuthorizedQuote).filter(Boolean);
  if (!quotes.length) {
    throw Object.assign(new Error('授权比价 API 未返回有效报价（需要至少一条含 platform/shopName/priceCents 的记录）'), { status: 502, code: 'PRICE_PROVIDER_FAILED' });
  }
  return quotes;
}

/** 可替换的连接器注册表。可按平台接入真实比价 API（需自行申请对应平台权限）。 */
export const PRICE_PROVIDERS = {
  simulated: simulateProvider,
  authorized_http: authorizedHttpProvider,
};

export async function comparePlatformPrices({
  title,
  brand = '',
  model = '',
  spec = '',
  barcode = '',
  category = '',
  priceCents = 0,
  marketPriceCents = 0,
  provider = 'simulated',
}) {
  const cleanTitle = String(title || '星集好物').trim() || '星集好物';
  const basePriceCents = marketPriceCents > 0
    ? marketPriceCents
    : (priceCents > 0 ? Math.round(priceCents * 1.3) : 9900);
  // 生产环境固定使用真实授权 API，不允许调用 simulated；仅 NODE_ENV=test 自动化测试可使用模拟连接器。
  const chosen = config.env === 'test' ? (PRICE_PROVIDERS[provider] ? provider : 'simulated') : 'authorized_http';
  const runner = PRICE_PROVIDERS[chosen];
  if (!runner) {
    throw Object.assign(new Error('多平台比价数据源尚未接入：请在后台系统设置配置授权比价 API'), { status: 503, code: 'PRICE_PROVIDER_UNAVAILABLE' });
  }
  const cleanBrand = String(brand || '').trim().slice(0, 80);
  const cleanModel = String(model || '').trim().slice(0, 80);
  const cleanSpec = String(spec || '').trim().slice(0, 120);
  const cleanBarcode = String(barcode || '').replace(/\s+/g, '').slice(0, 40);
  const target = { title: cleanTitle, brand: cleanBrand, model: cleanModel, spec: cleanSpec, barcode: cleanBarcode };
  const rawQuotes = await runner({ ...target, category, basePriceCents, priceCents, marketPriceCents });
  const isAuthorized = chosen === 'authorized_http';
  const acceptedQuotes = isAuthorized ? rawQuotes.filter((quote) => sameBrandSameProduct(target, quote).matched) : rawQuotes;
  if (isAuthorized && !acceptedQuotes.length) {
    throw Object.assign(new Error('未找到同品牌同型号/同规格的授权报价（已剔除跨品牌和相似款）；本次不展示比价，也不会用相似商品价格替代'), { status: 404, code: 'PRICE_NO_SAME_PRODUCT' });
  }
  const quotes = acceptedQuotes
    .map((quote) => ({ ...quote, priceCents: Math.max(100, Math.round(quote.priceCents)) }))
    .sort((a, b) => a.priceCents - b.priceCents);
  const prices = quotes.map((q) => q.priceCents);
  const lowestCents = Math.min(...prices);
  const highestCents = Math.max(...prices);
  const sum = prices.reduce((acc, n) => acc + n, 0);
  const averageCents = Math.round(sum / prices.length);
  const mid = Math.floor(prices.length / 2);
  const medianCents = prices.length % 2 === 0
    ? Math.round((prices[mid - 1] + prices[mid]) / 2)
    : prices[mid];
  const suggestedPriceCents = roundTo90(medianCents * 0.97);
  const spreadPct = lowestCents > 0 ? Number((((highestCents - lowestCents) / lowestCents) * 100).toFixed(1)) : 0;

  return {
    source: isAuthorized ? 'authorized_api' : 'simulated',
    sourceLabel: isAuthorized ? (config.priceSourceLabel || '授权比价数据') : '测试用模拟行情',
    generatedAt: new Date().toISOString(),
    keyword: cleanTitle,
    query: { title: cleanTitle, brand: cleanBrand, model: cleanModel, spec: cleanSpec, barcode: cleanBarcode },
    matchPolicy: 'same_brand_same_product',
    match: { policy: 'same_brand_same_product', rejectedCount: rawQuotes.length - acceptedQuotes.length, acceptedCount: acceptedQuotes.length },
    quotes: quotes.map((quote) => ({
      ...quote,
      isLowest: quote.priceCents === lowestCents,
    })),
    summary: {
      lowestCents,
      highestCents,
      averageCents,
      medianCents,
      suggestedPriceCents,
      platformCount: quotes.length,
      spreadPct,
    },
    disclaimer: isAuthorized
      ? '仅展示同品牌、同款（型号/规格/条码匹配）的授权平台报价；已剔除跨品牌和相似款。受库存与价格波动影响，以各平台实际结算价为准。'
      : '当前为 NODE_ENV=test 自动化测试用模拟行情，不代表真实平台售价；生产环境不会生成此数据。',
  };
}

export function comparisonHeadline(comparison) {
  if (!comparison?.summary) return '';
  const { lowestCents, highestCents, platformCount, suggestedPriceCents } = comparison.summary;
  return `${platformCount} 家平台参考价 ¥${yuan(lowestCents)}–¥${yuan(highestCents)}，建议上架价 ¥${yuan(suggestedPriceCents)}`;
}

export const priceCompareInternals = { PLATFORMS, roundTo90, simulateProvider, authorizedHttpProvider, sameBrandSameProduct };
