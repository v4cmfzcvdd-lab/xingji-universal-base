import bcrypt from 'bcryptjs';
import { config } from './config.js';
import { getDb } from './db.js';
import { SEED_ACTIVITIES, SEED_MEMBERS, SEED_ORDER_PLAN, SEED_PRODUCTS } from './seed-data.js';
import { buildDetailDesign } from './services/catalog-templates.js';
import { comparePlatformPrices } from './services/price-compare.js';
import { dayKey, dayRange, nowIso } from './utils/time.js';
import { randomToken } from './utils/helpers.js';

function minusDays(days, extraMs = 0) {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000 - extraMs);
}

/**
 * 首次启动时写入种子数据；已有用户时直接跳过。
 * 返回 'demo'（写入演示数据）、'admin'（仅创建管理员账号）或 false（已初始化，跳过）。
 */
export async function seedDatabase() {
  const db = getDb();
  const existing = db.prepare('SELECT COUNT(*) AS count FROM users').get();
  if (existing.count > 0) return false;

  const now = new Date().toISOString();
  // 演示数据里的「今日」必须落在 Asia/Shanghai 当日 [dayRange.start, now] 内。
  // 之前用 Date.now() - N 分钟生成当日订单，在 00:00–01:10 会滑到前一天，
  // 导致仪表盘的 today.orders 断言（应为 3）在 CI 午夜时段偶发失败。
  const seedNowMs = Date.now();
  const todayStartMs = new Date(dayRange(new Date(seedNowMs)).start).getTime();
  const todayElapsedMs = Math.max(0, seedNowMs - todayStartMs);
  const todayOrderCount = SEED_ORDER_PLAN.filter(([daysAgo]) => daysAgo === 0).length;
  let todayOrderSeq = 0;
  const todayPaidAt = () => {
    // 在 [dayStart, now] 内均匀铺开；刚过零点时全部落在 dayStart，仍在当日范围内。
    const slot = Math.floor((todayElapsedMs * (todayOrderSeq + 1)) / (todayOrderCount + 1));
    todayOrderSeq += 1;
    return new Date(todayStartMs + slot).toISOString();
  };
  const insertUser = db.prepare(`
    INSERT INTO users (name, username, role, password_hash, invite_code, points, wallet_cents, source, created_at, last_seen_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const adminPasswordHash = bcrypt.hashSync(config.adminPassword, 10);
  insertUser.run(
    config.adminName, config.adminUsername, 'owner', adminPasswordHash,
    'XJOWNER01', 0, 0, 'admin', now, now,
  );

  if (!config.seedDemo || config.env !== 'test') return 'admin'; // 仅自动化测试可写入演示数据

  const seedDate = minusDays(16).toISOString();
  const insertProduct = db.prepare(`
    INSERT INTO products (
      sku, title, subtitle, brand, category, spec, description, image, images,
      price_cents, market_price_cents, cost_cents, stock, sales, status, tags,
      detail_design, ai_meta, comparison, barcode, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'published', ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const [index, product] of SEED_PRODUCTS.entries()) {
    const image = `/static/products/${product.slug}.png`;
    const comparison = await comparePlatformPrices({
      title: product.title, brand: product.brand, spec: product.spec, barcode: product.barcode || '',
      category: product.category,
      priceCents: product.priceCents,
      marketPriceCents: product.marketPriceCents,
    });
    const detailDesign = buildDetailDesign(product);
    insertProduct.run(
      product.sku, product.title, product.subtitle, product.brand, product.category, product.spec,
      product.description, image, JSON.stringify([image]),
      product.priceCents, product.marketPriceCents, product.costCents, product.stock, product.baseSales,
      JSON.stringify(product.tags),
      JSON.stringify(detailDesign),
      JSON.stringify({ provider: 'seed', model: null, confidence: 1, warnings: [], generatedAt: now, reviewRequired: false }),
      JSON.stringify(comparison),
      product.barcode,
      minusDays(12, -index * 3600 * 1000).toISOString(), seedDate,
    );
  }

  const insertActivity = db.prepare(`
    INSERT INTO activities (type, name, subtitle, emoji, status, config, sort, theme, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const firstSeededProduct = db.prepare('SELECT id FROM products ORDER BY id ASC LIMIT 1').get();
  for (const activity of SEED_ACTIVITIES) {
    let activityConfig = activity.config;
    if (activity.type === 'referral') {
      activityConfig = { ...activityConfig, qualifyingProductIds: firstSeededProduct ? [firstSeededProduct.id] : [] };
    }
    insertActivity.run(
      activity.type, activity.name, activity.subtitle, activity.emoji, activity.status,
      JSON.stringify(activityConfig), activity.sort, JSON.stringify(activity.theme), seedDate, now,
    );
  }

  const memberIds = [];
  for (const member of SEED_MEMBERS) {
    const createdAt = minusDays(member.daysAgo).toISOString();
    const result = insertUser.run(
      member.name, null, 'member', null, member.inviteCode, member.points, member.walletCents,
      'seed', createdAt, now,
    );
    memberIds.push(Number(result.lastInsertRowid));
  }

  const productRows = db.prepare('SELECT * FROM products ORDER BY id ASC').all();
  const insertOrder = db.prepare(`
    INSERT INTO orders (
      order_no, user_id, items, subtotal_cents, discount_cents, shipping_cents, total_cents, status,
      pay_mode, receiver_name, receiver_phone, address, remark, created_at, paid_at, updated_at
    ) VALUES (?, ?, ?, ?, 0, 0, ?, 'paid', 'mock', ?, ?, ?, ?, ?, ?, ?)
  `);
  const updateStock = db.prepare('UPDATE products SET stock = stock - ?, sales = sales + ? WHERE id = ?');
  const addPoints = db.prepare('UPDATE users SET points = points + ?, first_paid_at = COALESCE(first_paid_at, ?) WHERE id = ?');

  for (const [index, plan] of SEED_ORDER_PLAN.entries()) {
    const [daysAgo, memberIndex, lines] = plan;
    const member = SEED_MEMBERS[memberIndex];
    const userId = memberIds[memberIndex];
    const items = [];
    let subtotal = 0;
    for (const [productIndex, qty] of lines) {
      const product = productRows[productIndex];
      items.push({
        productId: product.id,
        title: product.title,
        image: product.image,
        priceCents: product.price_cents,
        qty,
      });
      subtotal += product.price_cents * qty;
      updateStock.run(qty, qty, product.id);
    }
    const paidAt = daysAgo === 0
      ? todayPaidAt()
      : minusDays(daysAgo, (index + 2) * 3600 * 1000).toISOString();
    const paidMs = new Date(paidAt).getTime();
    // 当日订单的创建时间同样不能先于当日零点。
    const createdAt = new Date(daysAgo === 0 ? Math.max(paidMs - 120 * 1000, todayStartMs) : paidMs - 120 * 1000).toISOString();
    const orderNo = `XJ${dayKey(new Date(paidAt)).replace(/-/g, '')}${randomToken(3).toUpperCase()}`;
    insertOrder.run(
      orderNo, userId, JSON.stringify(items), subtotal, subtotal, member.name,
      `1380000${String(memberIndex + 1).padStart(4, '0')}`, `上海市浦东新区星集路 ${88 + memberIndex} 号`,
      daysAgo === 0 ? '演示订单 · 当日' : '演示订单', createdAt, paidAt, paidAt,
    );
    addPoints.run(Math.floor(subtotal / 100), paidAt, userId);
  }

  const insertView = db.prepare('INSERT INTO analytics_events (name, user_id, path, created_at) VALUES (?, ?, ?, ?)');
  for (const [index, userId] of memberIds.entries()) {
    // 今日访客种子同样锚定在当日 [dayStart, now] 内，避免零点附近访客数突然归零。
    const viewAt = todayStartMs + Math.floor((todayElapsedMs * (index + 1)) / (memberIds.length + 1));
    insertView.run('page_view', userId, '/', new Date(viewAt).toISOString());
  }
  return 'demo';
}
