import { config } from '../config.js';
import { getDb } from '../db.js';
import { parseJson, safeText as cleanText, toInt } from '../utils/helpers.js';
import { nowIso } from '../utils/time.js';
import { buildDetailDesign, CATEGORY_KEYS } from './catalog-templates.js';

export const PRODUCT_STATUSES = ['published', 'draft', 'archived'];

function categorySlug(category) {
  switch (category) {
    case '美妆个护': return 'BEAUTY';
    case '食品饮料': return 'FOOD';
    case '家居生活': return 'HOME';
    case '数码配件': return 'DIGITAL';
    case '康养产品': return 'WELLNESS';
    default: return 'GOODS';
  }
}

/**
 * 生产/开发环境屏蔽历史或外部写入的 simulated 比价数据；测试环境保留夹具。
 */
function sanitizeComparison(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (config.env !== 'test') {
    const simulated = raw.source === 'simulated' || raw.dataSource === 'simulated'
      || (Array.isArray(raw.quotes) && raw.quotes.some((quote) => quote?.dataSource === 'simulated'));
    if (simulated) return null;
  }
  return raw;
}

export function presentProduct(row, { full = true } = {}) {
  if (!row) return null;
  const images = parseJson(row.images, []) || [];
  const data = {
    id: row.id,
    sku: row.sku,
    title: row.title,
    subtitle: row.subtitle || '',
    brand: row.brand || '',
    category: row.category,
    spec: row.spec || '',
    description: row.description || '',
    image: row.image || images[0] || '',
    priceCents: row.price_cents,
    marketPriceCents: row.market_price_cents || 0,
    stock: row.stock,
    sales: row.sales,
    status: row.status,
    tags: parseJson(row.tags, []) || [],
    barcode: row.barcode || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
  if (full) {
    data.images = images.length ? images : (row.image ? [row.image] : []);
    data.costCents = row.cost_cents;
    data.detailDesign = parseJson(row.detail_design, null);
    data.aiMeta = parseJson(row.ai_meta, null);
    data.comparison = sanitizeComparison(parseJson(row.comparison, null));
  } else {
    const comparison = sanitizeComparison(parseJson(row.comparison, null));
    if (comparison?.summary) {
      data.marketSummary = {
        lowestCents: comparison.summary.lowestCents,
        highestCents: comparison.summary.highestCents,
        platformCount: comparison.summary.platformCount,
        source: comparison.source,
      };
    }
  }
  return data;
}

export function getProductRow(id) {
  return getDb().prepare('SELECT * FROM products WHERE id = ?').get(Number(id)) || null;
}

export function listProducts({
  category = '', q = '', sort = 'default', limit = 50, includeAll = false,
} = {}) {
  const db = getDb();
  const where = [];
  const params = [];
  if (!includeAll) where.push("status = 'published'");
  if (category && category !== '全部') {
    where.push('category = ?');
    params.push(category);
  }
  if (q) {
    where.push('(title LIKE ? OR subtitle LIKE ? OR brand LIKE ? OR tags LIKE ?)');
    const like = `%${String(q).slice(0, 40)}%`;
    params.push(like, like, like, like);
  }
  let order = 'id ASC';
  if (sort === 'price_asc') order = 'price_cents ASC';
  else if (sort === 'price_desc') order = 'price_cents DESC';
  else if (sort === 'sales') order = 'sales DESC';
  else if (sort === 'new') order = 'created_at DESC';
  const safeLimit = Math.min(100, Math.max(1, toInt(limit, 50)));
  const rows = db.prepare(`SELECT * FROM products ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY ${order} LIMIT ${safeLimit}`).all(...params);
  return rows.map((row) => presentProduct(row, { full: false }));
}

export function getProductDetail(id) {
  const row = getProductRow(id);
  if (!row) return null;
  const product = presentProduct(row, { full: true });
  let related = getDb().prepare(`
    SELECT * FROM products WHERE status = 'published' AND category = ? AND id != ? ORDER BY sales DESC LIMIT 4
  `).all(row.category, row.id);
  if (related.length < 4) {
    const fill = getDb().prepare(`
      SELECT * FROM products WHERE status = 'published' AND id != ? AND category != ? ORDER BY sales DESC LIMIT ?
    `).all(row.id, row.category, 4 - related.length);
    related = related.concat(fill);
  }
  product.related = related.map((r) => presentProduct(r, { full: false }));
  return product;
}

function normalizeTags(tags) {
  if (Array.isArray(tags)) return tags.map((t) => cleanText(t, 20)).filter(Boolean).slice(0, 8);
  if (typeof tags === 'string') {
    return tags.split(/[,，\n]/).map((t) => cleanText(t, 20)).filter(Boolean).slice(0, 8);
  }
  return [];
}

function uniqueSku(category, requested) {
  const db = getDb();
  if (requested) {
    const sku = cleanText(requested, 40).toUpperCase();
    if (sku && !db.prepare('SELECT 1 FROM products WHERE sku = ?').get(sku)) return sku;
  }
  for (let i = 0; i < 30; i += 1) {
    const sku = `XJ-${categorySlug(category)}-${Date.now().toString(36).toUpperCase().slice(-4)}${Math.floor(Math.random() * 900 + 100)}`;
    if (!db.prepare('SELECT 1 FROM products WHERE sku = ?').get(sku)) return sku;
  }
  return `XJ-${Date.now()}`;
}

function normalizeImages(payload, fallbackImage) {
  const images = Array.isArray(payload.images)
    ? payload.images.map((x) => cleanText(x, 500)).filter(Boolean).slice(0, 8)
    : [];
  const image = cleanText(payload.image, 500) || images[0] || fallbackImage || '';
  if (image && !images.includes(image)) images.unshift(image);
  return { image, images };
}

export function createProduct(payload = {}) {
  const db = getDb();
  const title = cleanText(payload.title, 80);
  if (!title) throw Object.assign(new Error('商品标题不能为空'), { status: 400 });
  const category = CATEGORY_KEYS.includes(payload.category) ? payload.category : '家居生活';
  const priceCents = toInt(payload.priceCents, 0);
  if (priceCents <= 0) throw Object.assign(new Error('商品价格必须大于 0'), { status: 400 });
  const marketPriceCents = Math.max(0, toInt(payload.marketPriceCents, Math.round(priceCents * 1.3)));
  const stock = Math.max(0, toInt(payload.stock, 0));
  const status = PRODUCT_STATUSES.includes(payload.status) ? payload.status : 'draft';
  const { image, images } = normalizeImages(payload);
  const spec = cleanText(payload.spec, 40);
  const detailDesign = payload.detailDesign && typeof payload.detailDesign === 'object'
    ? payload.detailDesign
    : buildDetailDesign({
      title, subtitle: cleanText(payload.subtitle, 100), brand: cleanText(payload.brand, 40),
      category, spec, description: cleanText(payload.description, 2000), priceCents,
    });
  const now = nowIso();
  const sku = uniqueSku(category, payload.sku);
  const result = db.prepare(`
    INSERT INTO products (
      sku, title, subtitle, brand, category, spec, description, image, images,
      price_cents, market_price_cents, cost_cents, stock, status, tags,
      detail_design, ai_meta, comparison, barcode, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    sku, title, cleanText(payload.subtitle, 120), cleanText(payload.brand, 40), category, spec,
    cleanText(payload.description, 4000), image, JSON.stringify(images),
    priceCents, marketPriceCents, Math.max(0, toInt(payload.costCents, 0)), stock, status,
    JSON.stringify(normalizeTags(payload.tags)),
    JSON.stringify(detailDesign),
    JSON.stringify(payload.aiMeta && typeof payload.aiMeta === 'object' ? payload.aiMeta : null),
    JSON.stringify(sanitizeComparison(payload.comparison && typeof payload.comparison === 'object' ? payload.comparison : null)),
    cleanText(payload.barcode, 80),
    now, now,
  );
  return presentProduct(getProductRow(result.lastInsertRowid), { full: true });
}

export function updateProduct(id, payload = {}) {
  const db = getDb();
  const existing = getProductRow(id);
  if (!existing) return null;
  const fields = [];
  const values = [];
  const set = (column, value) => { fields.push(`${column} = ?`); values.push(value); };

  if (payload.title !== undefined) {
    const title = cleanText(payload.title, 80);
    if (!title) throw Object.assign(new Error('商品标题不能为空'), { status: 400 });
    set('title', title);
  }
  if (payload.subtitle !== undefined) set('subtitle', cleanText(payload.subtitle, 120));
  if (payload.brand !== undefined) set('brand', cleanText(payload.brand, 40));
  if (payload.category !== undefined && CATEGORY_KEYS.includes(payload.category)) set('category', payload.category);
  if (payload.spec !== undefined) set('spec', cleanText(payload.spec, 40));
  if (payload.description !== undefined) set('description', cleanText(payload.description, 4000));
  if (payload.image !== undefined) set('image', cleanText(payload.image, 500));
  if (payload.images !== undefined && Array.isArray(payload.images)) set('images', JSON.stringify(payload.images.map((x) => cleanText(x, 500)).filter(Boolean).slice(0, 8)));
  if (payload.priceCents !== undefined) {
    const price = toInt(payload.priceCents, 0);
    if (price <= 0) throw Object.assign(new Error('商品价格必须大于 0'), { status: 400 });
    set('price_cents', price);
  }
  if (payload.marketPriceCents !== undefined) set('market_price_cents', Math.max(0, toInt(payload.marketPriceCents, 0)));
  if (payload.costCents !== undefined) set('cost_cents', Math.max(0, toInt(payload.costCents, 0)));
  if (payload.stock !== undefined) set('stock', Math.max(0, toInt(payload.stock, 0)));
  if (payload.sales !== undefined) set('sales', Math.max(0, toInt(payload.sales, 0)));
  if (payload.status !== undefined && PRODUCT_STATUSES.includes(payload.status)) set('status', payload.status);
  if (payload.tags !== undefined) set('tags', JSON.stringify(normalizeTags(payload.tags)));
  if (payload.detailDesign !== undefined) set('detail_design', JSON.stringify(payload.detailDesign));
  if (payload.aiMeta !== undefined) set('ai_meta', JSON.stringify(payload.aiMeta));
  const nextComparison = payload.comparison !== undefined
    ? sanitizeComparison(payload.comparison && typeof payload.comparison === 'object' ? payload.comparison : null)
    : undefined;
  if (nextComparison !== undefined) set('comparison', JSON.stringify(nextComparison));
  if (payload.barcode !== undefined) set('barcode', cleanText(payload.barcode, 80));

  if (nextComparison?.summary?.suggestedPriceCents && payload.applySuggestedPrice) {
    // 仅当调用方明确要求应用比价建议价时，才联动修改售价。
    set('price_cents', Math.max(100, toInt(nextComparison.summary.suggestedPriceCents, existing.price_cents)));
  }
  if (!fields.length) return presentProduct(existing, { full: true });
  set('updated_at', nowIso());
  values.push(Number(id));
  db.prepare(`UPDATE products SET ${fields.join(', ')} WHERE id = ?`).run(...values);
  return presentProduct(getProductRow(id), { full: true });
}

/** 永久删除商品（不删除历史订单快照；前端会二次确认）。 */
export function deleteProduct(id) {
  const db = getDb();
  const existing = getProductRow(Number(id));
  if (!existing) return null;
  let orderRefs = 0;
  for (const row of db.prepare('SELECT items FROM orders').all()) {
    try {
      const items = JSON.parse(row.items);
      if (Array.isArray(items) && items.some((item) => Number(item.productId) === Number(id))) orderRefs += 1;
    } catch { /* ignore malformed historical item snapshot */ }
  }
  db.prepare('DELETE FROM products WHERE id = ?').run(Number(id));
  return { product: presentProduct(existing, { full: true }), orderRefs };
}

export function archiveProduct(id) {
  const existing = getProductRow(id);
  if (!existing) return null;
  getDb().prepare("UPDATE products SET status = 'archived', updated_at = ? WHERE id = ?").run(nowIso(), Number(id));
  return presentProduct(getProductRow(id), { full: true });
}

export function categoriesWithCounts() {
  const rows = getDb().prepare("SELECT category, COUNT(*) AS count FROM products WHERE status = 'published' GROUP BY category").all();
  const counts = Object.fromEntries(rows.map((r) => [r.category, r.count]));
  return CATEGORY_KEYS.map((key) => ({ key, count: counts[key] || 0 }));
}
