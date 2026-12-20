import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// 测试环境：独立临时数据目录，关闭真实外部调用与耗时审计。
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xingji-test-'));
const __dirname = path.dirname(fileURLToPath(import.meta.url));
process.env.NODE_ENV = 'test';
process.env.DATA_DIR = tmpDir;
process.env.JWT_SECRET = 'integration-test-secret-0123456789abcdef';
process.env.ADMIN_PASSWORD = 'Xingji@2026';
process.env.DEMO_MODE = 'true';
process.env.SEED_DEMO = 'true';
process.env.OPS_SKIP_DEPENDENCY_AUDIT = 'true';
process.env.RELEASE_MODE = 'mock';
process.env.RELEASE_AUTO_APPROVE = 'false';
process.env.RELEASE_MOCK_UPLOAD_MS = '30';
process.env.RELEASE_MOCK_REVIEW_MS = '30';
process.env.BOT_RELAY_TOKEN = 'test-relay-token';
process.env.WATCHDOG_ENABLED = 'false';
process.env.AI_API_KEY = '';

const supertest = (await import('supertest')).default;
const sharp = (await import('sharp')).default;
const { initDb, getDb } = await import('../src/db.js');
const { seedDatabase } = await import('../src/seed.js');
const { createApp } = await import('../src/app.js');

initDb();
await seedDatabase();
const app = createApp();
const request = supertest(app);

const state = {
  adminToken: null,
  guestToken: null,
  guest: null,
  productId: null,
  customLotteryId: null,
  customCouponActivityId: null,
  wheelId: null,
  referralId: null,
  releaseToken: null,
  releaseId: null,
};

const auth = (token) => ({ Authorization: `Bearer ${token}` });

async function waitFor(fn, { timeout = 4000, interval = 40 } = {}) {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeout) {
    // eslint-disable-next-line no-await-in-loop
    last = await fn();
    if (last) return last;
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => setTimeout(resolve, interval));
  }
  throw new Error('waitFor timeout');
}

async function createGuest(name, refCode) {
  const res = await request.post('/api/auth/guest').send({ name, refCode });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body;
}

async function createAndPay(token, items, extra = {}) {
  const orderRes = await request.post('/api/orders').set(auth(token)).send({
    items,
    receiver: { name: '测试收货人', phone: '13800001234', address: '上海市浦东新区星集路 88 号 1 室' },
    ...extra,
  });
  assert.equal(orderRes.status, 201, JSON.stringify(orderRes.body));
  const payRes = await request.post(`/api/orders/${orderRes.body.order.id}/pay`).set(auth(token)).send({});
  assert.equal(payRes.status, 200, JSON.stringify(payRes.body));
  return { order: orderRes.body.order, paid: payRes.body };
}

test('health & meta expose runtime capabilities', async () => {
  const health = await request.get('/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.body.status, 'ok');
  assert.equal(health.body.service, 'xingji-mall');

  const meta = await request.get('/api/meta');
  assert.equal(meta.status, 200);
  assert.equal(meta.body.brand.name, '星集优选');
  assert.equal(meta.body.paymentMode, 'wechat_jsapi');
  assert.equal(meta.body.payment.configured, false);
  assert.equal(meta.body.auth.testGuest, true);
  assert.equal(meta.body.features.priceComparison, true);
  assert.equal(meta.body.shipping.feeCents, 800);
});

test('admin login, guest creation and profile', async () => {
  const bad = await request.post('/api/auth/login').send({ username: 'admin', password: 'wrong-password' });
  assert.equal(bad.status, 401);

  const login = await request.post('/api/auth/login').send({ username: 'admin', password: 'Xingji@2026' });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  assert.ok(login.body.token);
  assert.equal(login.body.user.role, 'owner');
  state.adminToken = login.body.token;

  const me = await request.get('/api/auth/me').set(auth(state.adminToken));
  assert.equal(me.status, 200);
  assert.equal(me.body.user.username, 'admin');

  const guest = await createGuest('端到端测试用户');
  state.guestToken = guest.token;
  state.guest = guest.user;
  assert.match(guest.user.inviteCode, /^[A-Z0-9]{8}$/);
  assert.equal(guest.user.role, 'member');

  const renamed = await request.patch('/api/auth/me').set(auth(state.guestToken)).send({ name: '测试用户改名' });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.body.user.name, '测试用户改名');

  const noAuth = await request.get('/api/admin/dashboard');
  assert.equal(noAuth.status, 401);
  const forbidden = await request.get('/api/admin/dashboard').set(auth(state.guestToken));
  assert.equal(forbidden.status, 403);
});

test('catalog lists seeded products and detail design', async () => {
  const list = await request.get('/api/products');
  assert.equal(list.status, 200);
  assert.equal(list.body.products.length, 9);
  const categories = Object.fromEntries(list.body.categories.map((c) => [c.key, c.count]));
  assert.equal(categories['美妆个护'], 2);
  assert.equal(categories['食品饮料'], 3);
  const first = list.body.products[0];
  assert.equal(first.title, '山茶花修护精华油 30ml');
  assert.equal(first.detailDesign, undefined);

  const detail = await request.get(`/api/products/${first.id}`);
  assert.equal(detail.status, 200);
  assert.ok(detail.body.product.detailDesign.sections.length >= 4);
  assert.equal(detail.body.product.costCents, undefined);
  assert.equal(detail.body.product.aiMeta, undefined);
  assert.equal(detail.body.product.comparison.source, 'simulated');
  assert.ok(detail.body.product.comparison.quotes.length >= 4);
  assert.ok(detail.body.product.related.length >= 3);

  const search = await request.get('/api/products?q=咖啡');
  assert.ok(search.body.products.some((p) => p.title.includes('咖啡')));

  const missing = await request.get('/api/products/999999');
  assert.equal(missing.status, 404);
});

test('dashboard reports seeded operations data', async () => {
  const res = await request.get('/api/admin/dashboard').set(auth(state.adminToken));
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.metrics.totals.products, 9);
  assert.ok(res.body.metrics.totals.paidOrders >= 3, 'total paid orders should be lifetime count');
  assert.ok(res.body.metrics.totals.gmvCents > 0, 'total GMV should accumulate');
  assert.ok(res.body.metrics.totals.paidBuyers >= 1, 'total paid buyers should be lifetime count');
  assert.equal(res.body.metrics.today.orders, 3);
  assert.equal(res.body.trend.length, 7);
  assert.ok(res.body.insights.length >= 2);
  assert.ok(res.body.recentOrders.length >= 1);
  assert.equal(res.body.watchdog.running, false);
  assert.ok(res.body.schedule.jobs.report.time);
});

test('AI listing: barcode catalog hit, local rules, detail page and comparison', async () => {
  const res = await request.post('/api/admin/ai/listing/draft').set(auth(state.adminToken)).send({ barcode: '6971234567890' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const { draft, comparison } = res.body;
  assert.equal(draft.title, '白桃乌龙冷泡茶 12袋');
  assert.equal(draft.category, '食品饮料');
  assert.equal(draft.priceCents, 4990);
  assert.equal(draft.aiMeta.provider, 'local-rules');
  assert.equal(draft.aiMeta.reviewRequired, true);
  assert.ok(draft.image.startsWith('/uploads/ai-cover-'));
  assert.deepEqual(draft.images, [draft.image]);
  assert.ok(draft.detailDesign.sections.some((s) => s.type === 'specs'));
  assert.ok(draft.detailDesign.sections.some((s) => s.type === 'faq'));
  assert.equal(draft.detailDesign.hero.title, draft.title);
  assert.equal(comparison.source, 'simulated');
  assert.equal(comparison.quotes.length, 4);
  assert.equal(comparison.summary.platformCount, 4);
  assert.ok(comparison.summary.suggestedPriceCents > 0);
  assert.ok(comparison.quotes[0].url.startsWith('https://'));

  const noCompare = await request.post('/api/admin/ai/listing/draft').set(auth(state.adminToken)).send({ hintName: '燕麦拿铁即饮咖啡 6瓶', withComparison: false });
  assert.equal(noCompare.status, 200);
  assert.equal(noCompare.body.comparison, null);
  assert.equal(noCompare.body.draft.category, '食品饮料');

  // 已存在的条码 → 提示并载入原资料
  const existing = await request.post('/api/admin/ai/listing/draft').set(auth(state.adminToken)).send({ barcode: '6901234567890' });
  assert.equal(existing.status, 200);
  assert.ok(existing.body.draft.existingProduct);
  assert.equal(existing.body.draft.title, '山茶花修护精华油 30ml');
  assert.ok(existing.body.draft.aiMeta.warnings.some((w) => w.includes('现有商品')));
});

test('AI listing: photo upload extracts barcode/name fallback and creates an editable draft', async () => {
  const png = await sharp({ create: { width: 640, height: 640, channels: 3, background: { r: 244, g: 214, b: 190 } } }).png().toBuffer();
  const res = await request.post('/api/admin/ai/listing/draft').set(auth(state.adminToken))
    .field('hintName', '桂花乌龙茶 8袋装')
    .field('note', '秋季新品')
    .field('withComparison', 'true')
    .attach('image', png, { filename: 'product.png', contentType: 'image/png' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.ok(res.body.draft.image.startsWith('/uploads/ai-'));
  assert.ok(res.body.draft.image.endsWith('.jpg'));
  assert.equal(res.body.draft.category, '食品饮料');
  assert.equal(res.body.draft.spec, '8袋装');
  assert.equal(res.body.draft.aiMeta.imageSource, 'upload');
  assert.ok(res.body.comparison);

  // 只有照片、没有名称，本地模式应明确告知需要补充信息
  const photoOnly = await request.post('/api/admin/ai/listing/draft').set(auth(state.adminToken))
    .attach('image', png, { filename: 'unknown.png', contentType: 'image/png' });
  assert.equal(photoOnly.status, 200);
  assert.ok(photoOnly.body.draft.title.includes('请补充标题'));
  assert.ok(photoOnly.body.draft.aiMeta.warnings.some((w) => w.includes('未配置视觉大模型')));
  assert.equal(photoOnly.body.comparison.summary.platformCount, 4);

  // 非图片文件被拒绝
  const badFile = await request.post('/api/admin/ai/listing/draft').set(auth(state.adminToken))
    .attach('image', Buffer.from('not an image'), { filename: 'note.txt', contentType: 'text/plain' });
  assert.equal(badFile.status, 400);
});

test('admin product CRUD and AI draft publication', async () => {
  const draftRes = await request.post('/api/admin/ai/listing/draft').set(auth(state.adminToken)).send({ hintName: '雪松木质香薰蜡烛 200g' });
  const draft = draftRes.body.draft;
  assert.equal(draft.category, '家居生活');

  const created = await request.post('/api/admin/products').set(auth(state.adminToken)).send({
    ...draft,
    status: 'draft',
    stock: 25,
    priceCents: 8900,
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  state.productId = created.body.product.id;
  assert.equal(created.body.product.status, 'draft');
  assert.equal(created.body.product.priceCents, 8900);
  assert.ok(created.body.product.detailDesign);

  const publicDraft = await request.get(`/api/products/${state.productId}`);
  assert.equal(publicDraft.status, 404);

  const updated = await request.put(`/api/admin/products/${state.productId}`).set(auth(state.adminToken)).send({ status: 'published', stock: 30, tags: ['木质调', '香薰'] });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.product.status, 'published');
  assert.deepEqual(updated.body.product.tags, ['木质调', '香薰']);

  const publicDetail = await request.get(`/api/products/${state.productId}`);
  assert.equal(publicDetail.status, 200);
  assert.equal(publicDetail.body.product.title, '雪松木质香薰蜡烛 200g');

  const adminList = await request.get('/api/admin/products?q=香薰').set(auth(state.adminToken));
  assert.ok(adminList.body.products.some((p) => p.id === state.productId));

  const compare = await request.post('/api/admin/ai/listing/compare').set(auth(state.adminToken)).send({
    title: '雪松木质香薰蜡烛 200g', category: '家居生活', priceCents: 8900, marketPriceCents: 12900,
  });
  assert.equal(compare.status, 200);
  assert.equal(compare.body.comparison.summary.platformCount, 4);
  assert.ok(compare.body.comparison.summary.suggestedPriceCents < 12900);

  // 归档后不再公开展示
  const archived = await request.delete(`/api/admin/products/${state.productId}`).set(auth(state.adminToken));
  assert.equal(archived.status, 200);
  assert.equal(archived.body.product.status, 'archived');
  const gone = await request.get(`/api/products/${state.productId}`);
  assert.equal(gone.status, 404);
});

test('activity plugins: wheel daily limit, lottery and generated wheel image', async () => {
  const types = await request.get('/api/admin/activity-types').set(auth(state.adminToken));
  assert.equal(types.status, 200);
  assert.deepEqual(types.body.types.map((t) => t.type).sort(), ['lottery', 'queue', 'referral', 'wheel']);
  for (const plugin of types.body.types) {
    assert.ok(plugin.defaultConfig, `${plugin.type} should expose defaultConfig`);
    assert.ok(plugin.defaultTheme, `${plugin.type} should expose defaultTheme`);
  }

  const pub = await request.get('/api/activities').set(auth(state.guestToken));
  assert.equal(pub.status, 200);
  assert.equal(pub.body.activities.length, 4);
  const wheel = pub.body.activities.find((a) => a.type === 'wheel');
  state.wheelId = wheel.id;

  const detail = await request.get(`/api/activities/${wheel.id}`).set(auth(state.guestToken));
  assert.equal(detail.status, 200);
  assert.equal(detail.body.activity.state.availableSpins, 1);
  assert.equal(detail.body.activity.config.prizes.length, 8);
  assert.ok(detail.body.activity.wheelImageUrl.includes('/wheel.png'));

  const img = await request.get(`/api/activities/${wheel.id}/wheel.png`);
  assert.equal(img.status, 200);
  assert.match(img.headers['content-type'], /image\/png/);
  assert.ok(img.body.length > 2000);
  assert.equal(img.body.subarray(1, 4).toString(), 'PNG');

  const join = await request.post(`/api/activities/${wheel.id}/join`).set(auth(state.guestToken)).send({});
  assert.equal(join.status, 200, JSON.stringify(join.body));
  assert.equal(typeof join.body.result.prizeIndex, 'number');
  assert.ok(join.body.result.prizeIndex >= 0 && join.body.result.prizeIndex < 8);
  assert.ok(join.body.result.message);
  assert.equal(join.body.activity.state.availableSpins, 0);
  assert.equal(join.body.activity.myEvents.length, 1);

  const again = await request.post(`/api/activities/${wheel.id}/join`).set(auth(state.guestToken)).send({});
  assert.equal(again.status, 400);
  assert.match(again.body.error, /次数/);

  const lottery = pub.body.activities.find((a) => a.type === 'lottery');
  const l1 = await request.post(`/api/activities/${lottery.id}/join`).set(auth(state.guestToken)).send({});
  assert.equal(l1.status, 200);
  const l2 = await request.post(`/api/activities/${lottery.id}/join`).set(auth(state.guestToken)).send({});
  assert.equal(l2.status, 200);
  const l3 = await request.post(`/api/activities/${lottery.id}/join`).set(auth(state.guestToken)).send({});
  assert.equal(l3.status, 400);
});

test('admin activity CRUD, config validation and deterministic prize payout', async () => {
  const created = await request.post('/api/admin/activities').set(auth(state.adminToken)).send({
    type: 'lottery', name: '测试必中积分', emoji: '🧪', status: 'active',
    config: {
      dailyLimit: 1, description: '测试奖池', rules: ['每天 1 次'],
      prizes: [{ id: 'only', name: '5积分', emoji: '💎', type: 'points', value: 5, weight: 100, stock: -1 }],
    },
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  state.customLotteryId = created.body.activity.id;
  assert.equal(created.body.activity.stats.totalParticipations, 0);

  const before = await request.get('/api/auth/me').set(auth(state.guestToken));
  const join = await request.post(`/api/activities/${state.customLotteryId}/join`).set(auth(state.guestToken)).send({});
  assert.equal(join.status, 200, JSON.stringify(join.body));
  assert.equal(join.body.result.prize.name, '5积分');
  assert.equal(join.body.result.reward.delivered, true);
  const after = await request.get('/api/auth/me').set(auth(state.guestToken));
  assert.equal(after.body.user.points, before.body.user.points + 5);
  assert.equal(join.body.user.points, before.body.user.points + 5);

  // 非法配置被拒绝
  const invalid = await request.post('/api/admin/activities').set(auth(state.adminToken)).send({
    type: 'wheel', name: '坏配置', config: { dailyLimit: 1, prizes: [{ id: 'x', name: '谢谢参与', type: 'thanks', weight: 100, stock: -1 }] },
  });
  assert.equal(invalid.status, 400);

  // 暂停 → 公开详情消失且不可参与；恢复后可参与
  const paused = await request.put(`/api/admin/activities/${state.customLotteryId}`).set(auth(state.adminToken)).send({ status: 'paused' });
  assert.equal(paused.status, 200);
  assert.equal(paused.body.activity.status, 'paused');
  const hidden = await request.get(`/api/activities/${state.customLotteryId}`).set(auth(state.guestToken));
  assert.equal(hidden.status, 404);
  const blocked = await request.post(`/api/activities/${state.customLotteryId}/join`).set(auth(state.guestToken)).send({});
  assert.equal(blocked.status, 400);
  const resumed = await request.put(`/api/admin/activities/${state.customLotteryId}`).set(auth(state.adminToken)).send({ status: 'active' });
  assert.equal(resumed.body.activity.status, 'active');

  // 30 元 guaranteed coupon activity, used to verify coupon flow
  const couponActivity = await request.post('/api/admin/activities').set(auth(state.adminToken)).send({
    type: 'lottery', name: '测试必中优惠券', emoji: '🧧', status: 'active',
    config: {
      dailyLimit: 1, description: '测试券', rules: ['每天 1 次'],
      prizes: [{ id: 'only', name: '10元无门槛券', emoji: '🎫', type: 'coupon', value: 1000, weight: 100, stock: 50 }],
    },
  });
  assert.equal(couponActivity.status, 201);
  state.customCouponActivityId = couponActivity.body.activity.id;
});

test('queue plugin: take number, lucky number reward, advance and served state', async () => {
  const pub = await request.get('/api/activities').set(auth(state.guestToken));
  const queue = pub.body.activities.find((a) => a.type === 'queue');
  assert.ok(queue);
  const join = await request.post(`/api/activities/${queue.id}/join`).set(auth(state.guestToken)).send({});
  assert.equal(join.status, 200, JSON.stringify(join.body));
  assert.equal(join.body.result.alreadyJoined, false);
  assert.equal(join.body.result.number, 1);
  assert.equal(join.body.result.position, 1);
  assert.equal(join.body.result.lucky, true);
  assert.ok(join.body.result.reward.couponId);
  assert.ok(join.body.activity.state.queue.mine);

  const again = await request.post(`/api/activities/${queue.id}/join`).set(auth(state.guestToken)).send({});
  assert.equal(again.status, 200);
  assert.equal(again.body.result.alreadyJoined, true);
  assert.equal(again.body.result.number, 1);

  const advance = await request.post(`/api/admin/activities/${queue.id}/queue/advance`).set(auth(state.adminToken)).send({});
  assert.equal(advance.status, 200);
  assert.equal(advance.body.served.number, 1);
  assert.equal(advance.body.overview.currentServing, null);

  const view = await request.get(`/api/activities/${queue.id}`).set(auth(state.guestToken));
  assert.equal(view.body.activity.state.queue.mine.status, 'served');
  assert.equal(view.body.activity.state.queue.mine.position, 0);
  assert.equal(view.body.activity.state.queue.waitingCount, 0);
});

test('orders: pricing, shipping, stock, points, idempotent payment and coupons', async () => {
  const buyer = await createGuest('下单测试买家');
  const products = await request.get('/api/products');
  const tea = products.body.products.find((p) => p.title.includes('玫瑰花茶'));
  assert.ok(tea);

  const order = await request.post('/api/orders').set(auth(buyer.token)).send({
    items: [{ productId: tea.id, qty: 1 }],
    receiver: { name: '张三', phone: '13812345678', address: '上海市黄浦区测试路 1 号 101 室' },
  });
  assert.equal(order.status, 201, JSON.stringify(order.body));
  assert.equal(order.body.order.subtotalCents, 3990);
  assert.equal(order.body.order.shippingCents, 800);
  assert.equal(order.body.order.totalCents, 4790);
  assert.equal(order.body.order.status, 'pending');

  const stockBefore = (await request.get(`/api/products/${tea.id}`)).body.product.stock;
  const pay = await request.post(`/api/orders/${order.body.order.id}/pay`).set(auth(buyer.token)).send({});
  assert.equal(pay.status, 200, JSON.stringify(pay.body));
  assert.equal(pay.body.order.status, 'paid');
  assert.equal(pay.body.user.points, 47);
  const stockAfter = (await request.get(`/api/products/${tea.id}`)).body.product.stock;
  assert.equal(stockAfter, stockBefore - 1);

  const payAgain = await request.post(`/api/orders/${order.body.order.id}/pay`).set(auth(buyer.token)).send({});
  assert.equal(payAgain.status, 200);
  assert.equal(payAgain.body.alreadyPaid, true);
  assert.equal((await request.get(`/api/products/${tea.id}`)).body.product.stock, stockBefore - 1);

  // 优惠券核销
  const couponGuest = await createGuest('券测试用户');
  const join = await request.post(`/api/activities/${state.customCouponActivityId}/join`).set(auth(couponGuest.token)).send({});
  assert.equal(join.status, 200, JSON.stringify(join.body));
  const coupons = await request.get('/api/coupons').set(auth(couponGuest.token));
  assert.equal(coupons.body.coupons.length, 1);
  assert.equal(coupons.body.coupons[0].amountCents, 1000);
  const couponId = coupons.body.coupons[0].id;

  const couponOrder = await request.post('/api/orders').set(auth(couponGuest.token)).send({
    items: [{ productId: tea.id, qty: 1 }], couponId,
    receiver: { name: '李四', phone: '13912345678', address: '上海市徐汇区测试路 2 号 202 室' },
  });
  assert.equal(couponOrder.status, 201, JSON.stringify(couponOrder.body));
  assert.equal(couponOrder.body.order.discountCents, 1000);
  assert.equal(couponOrder.body.order.totalCents, 3790);
  const paid = await request.post(`/api/orders/${couponOrder.body.order.id}/pay`).set(auth(couponGuest.token)).send({});
  assert.equal(paid.status, 200, JSON.stringify(paid.body));
  const couponsAfter = await request.get('/api/coupons').set(auth(couponGuest.token));
  assert.equal(couponsAfter.body.coupons[0].status, 'used');

  // 无效优惠券
  const invalidCouponOrder = await request.post('/api/orders').set(auth(couponGuest.token)).send({
    items: [{ productId: tea.id, qty: 1 }], couponId,
    receiver: { name: '李四', phone: '13912345678', address: '上海市徐汇区测试路 2 号 202 室' },
  });
  assert.equal(invalidCouponOrder.status, 400);

  // 参数校验与越权
  const badPhone = await request.post('/api/orders').set(auth(couponGuest.token)).send({
    items: [{ productId: tea.id, qty: 1 }], receiver: { name: '李四', phone: '123', address: '上海市徐汇区测试路 2 号' },
  });
  assert.equal(badPhone.status, 400);
  const otherPay = await request.post(`/api/orders/${order.body.order.id}/pay`).set(auth(couponGuest.token)).send({});
  assert.equal(otherPay.status, 404);

  const myOrders = await request.get('/api/orders').set(auth(buyer.token));
  assert.equal(myOrders.body.orders.length, 1);
  assert.equal(myOrders.body.orders[0].totalCents, 4790);

  const adminOrders = await request.get('/api/admin/orders').set(auth(state.adminToken));
  assert.ok(adminOrders.body.orders.length >= 4);
});

test('referral: designated-product purchase → 3 qualified referrals → return → threshold lottery', async () => {
  const activities = await request.get('/api/activities').set(auth(state.guestToken));
  const referral = activities.body.activities.find((a) => a.type === 'referral');
  state.referralId = referral.id;
  assert.ok(referral);
  const config = referral.config;
  assert.ok(Array.isArray(config.qualifyingProductIds) && config.qualifyingProductIds.length > 0, 'referral must have designated products');
  const products = (await request.get('/api/products')).body.products;
  const qualifyingProduct = products.find((p) => config.qualifyingProductIds.includes(p.id));
  assert.ok(qualifyingProduct);
  const otherProduct = products.find((p) => !config.qualifyingProductIds.includes(p.id) && p.stock > 0);
  const minCumulativePaidCents = Number(config.minCumulativePaidCents ?? 50000);
  assert.equal(config.requireDesignatedProduct !== false, true, 'seed activity should require designated product by default');
  assert.equal(minCumulativePaidCents, 50000, 'default cumulative paid threshold is ¥500');
  const qualifyingQty = Math.max(1, Math.ceil(minCumulativePaidCents / qualifyingProduct.priceCents));

  const referrer = await createGuest('推三返一邀请人');

  // 先通过邀请链接注册、并在推荐人获得资格之前购买指定商品的好友，不能计入推荐人数。
  const earlyFriend = await createGuest('提前购买的好友', referrer.user.inviteCode);
  await createAndPay(earlyFriend.token, [{ productId: qualifyingProduct.id, qty: qualifyingQty }]);
  const earlyFriendView = await request.get(`/api/activities/${referral.id}`).set(auth(earlyFriend.token));
  assert.equal(earlyFriendView.body.activity.state.referral.hasPurchaseQualification, true, 'early friend has spent enough to qualify before the referrer');
  await new Promise((resolve) => setTimeout(resolve, 5));

  // 未购买指定商品：没有推荐资格，不能参与满额抽奖。
  let view = await request.get(`/api/activities/${referral.id}`).set(auth(referrer.token));
  let progress = view.body.activity.state.referral;
  assert.equal(progress.hasPurchaseQualification, false);
  assert.equal(progress.qualifiedInvites, 0);
  assert.equal(progress.lotteryEligible, false);
  assert.equal(progress.lotteryDrawn, false);
  assert.equal(progress.rewarded, false);
  assert.equal(progress.drawThreshold, 500);
  const earlyDraw = await request.post(`/api/activities/${referral.id}/join`).set(auth(referrer.token)).send({});
  assert.equal(earlyDraw.status, 400);
  assert.match(earlyDraw.body.error, /指定商品/);

  // 购买非指定商品不算资格。
  if (otherProduct) {
    await createAndPay(referrer.token, [{ productId: otherProduct.id, qty: 1 }]);
    view = await request.get(`/api/activities/${referral.id}`).set(auth(referrer.token));
    assert.equal(view.body.activity.state.referral.hasPurchaseQualification, false, 'non-designated product must not qualify');
  }

  // 购买指定商品 → 获得推荐资格与返还基数。
  const qualifyingOrder = await createAndPay(referrer.token, [{ productId: qualifyingProduct.id, qty: qualifyingQty }]);
  view = await request.get(`/api/activities/${referral.id}`).set(auth(referrer.token));
  progress = view.body.activity.state.referral;
  assert.equal(progress.hasPurchaseQualification, true);
  assert.equal(progress.qualifyingAmountCents, Math.min(qualifyingOrder.order.totalCents, qualifyingProduct.priceCents * qualifyingQty));
  assert.equal(progress.requireDesignatedProduct, true);
  assert.equal(progress.minCumulativePaidCents, 50000);
  assert.ok(progress.cumulativePaidCents >= minCumulativePaidCents);
  assert.equal(progress.qualifiedInvites, 0, 'an invited purchase before referrer qualification must not count');
  assert.equal(progress.rewarded, false);
  assert.equal(progress.rewardTiers.length, 3, 'default 3-step ladder');
  assert.equal(progress.rewardTiers.reduce((sum, tier) => sum + (tier.rewardType === 'percent' ? tier.rewardPercent : 0), 0), 100, 'default ladder should total 100%');
  const expectedTierAmounts = progress.rewardTiers.map((tier) => tier.rewardType === 'fixed' ? tier.fixedRewardCents : Math.round(progress.qualifyingAmountCents * tier.rewardPercent / 100));
  let expectedCumulative = 0;

  // 阶梯奖励：每成功推荐 1 位好友，立即到账对应档位；满 3 位并拿到全部阶梯返还后才有抽奖资格。
  const friends = [];
  for (let i = 0; i < 3; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    const friend = await createGuest(`推三返一好友${i + 1}`, referrer.user.inviteCode);
    friends.push(friend);
    // eslint-disable-next-line no-await-in-loop
    await createAndPay(friend.token, [{ productId: qualifyingProduct.id, qty: qualifyingQty }]);
    // eslint-disable-next-line no-await-in-loop
    view = await request.get(`/api/activities/${referral.id}`).set(auth(referrer.token));
    progress = view.body.activity.state.referral;
    assert.equal(progress.qualifiedInvites, i + 1);
    expectedCumulative += expectedTierAmounts[i];
    assert.equal(progress.rewardCents, expectedCumulative, `tier ${i + 1} should be paid immediately`);
    assert.equal(progress.rewards.length, i + 1);
    assert.deepEqual(progress.paidTiers, Array.from({ length: i + 1 }, (_, index) => index + 1));
    assert.equal(progress.rewarded, i === 2, 'only completion of all tiers grants lottery eligibility');
    assert.equal(progress.lotteryEligible, i === 2);
    // eslint-disable-next-line no-await-in-loop
    assert.equal((await request.get('/api/auth/me').set(auth(referrer.token))).body.user.walletCents, expectedCumulative);
  }
  assert.equal(progress.qualifiedInvites, 3);
  assert.equal(progress.rewarded, true);
  assert.equal(progress.rewardCents, progress.qualifyingAmountCents, '100% of designated product subtotal');
  assert.equal(progress.lotteryEligible, true);
  assert.equal(progress.lotteryDrawn, false);
  assert.equal(progress.drawOpen, false);
  const me = await request.get('/api/auth/me').set(auth(referrer.token));
  assert.equal(me.body.user.walletCents, progress.rewardCents);

  // 有购买资格但未完成推荐的好友，无抽奖资格。
  const friendView = await request.get(`/api/activities/${referral.id}`).set(auth(friends[0].token));
  assert.equal(friendView.body.activity.state.referral.hasPurchaseQualification, true);
  assert.equal(friendView.body.activity.state.referral.lotteryEligible, false);
  const notEligibleDraw = await request.post(`/api/activities/${referral.id}/join`).set(auth(friends[0].token)).send({});
  assert.equal(notEligibleDraw.status, 400);
  assert.match(notEligibleDraw.body.error, /成功推荐/);

  // 已获得抽奖资格，但未满 500 人：开奖尚未开始。
  const notOpen = await request.post(`/api/activities/${referral.id}/join`).set(auth(referrer.token)).send({});
  assert.equal(notOpen.status, 409);
  assert.match(notOpen.body.error, /满 500 人|还差/);

  // 缺少指定商品的配置会被拒绝。
  const badConfig = await request.put(`/api/admin/activities/${referral.id}`).set(auth(state.adminToken)).send({ config: { ...config, qualifyingProductIds: [] } });
  assert.equal(badConfig.status, 400);
  const badTiers = await request.put(`/api/admin/activities/${referral.id}`).set(auth(state.adminToken)).send({ config: { ...config, rewardTiers: [{ rewardType: 'percent', rewardPercent: 20, fixedRewardCents: 0 }] } });
  assert.equal(badTiers.status, 400);

  // 管理员把开奖人数阈值改成 1：本轮满额后开始 24 小时倒计时，倒计时结束前不能抽奖。
  const thresholdConfig = { ...config, drawThreshold: 1 };
  const updated = await request.put(`/api/admin/activities/${referral.id}`).set(auth(state.adminToken)).send({ config: thresholdConfig });
  assert.equal(updated.status, 200, JSON.stringify(updated.body));
  view = await request.get(`/api/activities/${referral.id}`).set(auth(referrer.token));
  progress = view.body.activity.state.referral;
  assert.equal(progress.drawOpen, false, '满额后仍需等待 24 小时倒计时');
  assert.equal(progress.lotteryEligible, true);
  assert.equal(progress.myQueue.roundNo, 1);
  assert.equal(progress.myQueue.thresholdReached, true);
  assert.equal(progress.myQueue.participants, 1);
  assert.equal(progress.eligibleParticipants, 1);
  assert.equal(progress.remainingForDraw, 0);
  assert.ok(progress.myQueue.drawAt);
  const countdownMs = new Date(progress.myQueue.drawAt).getTime() - Date.now();
  assert.ok(countdownMs > 23.5 * 3600 * 1000 && countdownMs <= 24 * 3600 * 1000 + 5000, 'should start a 24h countdown');
  assert.equal(progress.prizePublic, true);
  assert.equal(progress.poolCents, 10000, '公开模式：1 人 × ¥100 = ¥100');
  assert.ok(Array.isArray(progress.myQueue.timeline) && progress.myQueue.timeline.length >= 1);
  const todayRow = progress.myQueue.timeline[progress.myQueue.timeline.length - 1];
  assert.equal(todayRow.added, 1);
  assert.equal(todayRow.cumulative, 1);

  const waitDraw = await request.post(`/api/activities/${referral.id}/join`).set(auth(referrer.token)).send({});
  assert.equal(waitDraw.status, 409);
  assert.match(waitDraw.body.error, /倒计时/);

  // 测试把 draw_at 调整到过去，模拟 24 小时倒计时结束；此时才允许抽奖一次。
  const roundOneNo = progress.myQueue.roundNo;
  getDb().prepare('UPDATE referral_lottery_rounds SET draw_at = ? WHERE activity_id = ? AND round_no = ?')
    .run(new Date(Date.now() - 1000).toISOString(), referral.id, roundOneNo);
  view = await request.get(`/api/activities/${referral.id}`).set(auth(referrer.token));
  progress = view.body.activity.state.referral;
  assert.equal(progress.drawOpen, true);
  assert.equal(progress.myQueue.drawDue, true);

  const draw = await request.post(`/api/activities/${referral.id}/join`).set(auth(referrer.token)).send({});
  assert.equal(draw.status, 200, JSON.stringify(draw.body));
  assert.ok(draw.body.result && draw.body.result.prize, 'should return a lottery prize');
  view = await request.get(`/api/activities/${referral.id}`).set(auth(referrer.token));
  assert.equal(view.body.activity.state.referral.lotteryDrawn, true);
  assert.ok(view.body.activity.state.referral.lotteryDraw?.prize?.name);
  const secondDraw = await request.post(`/api/activities/${referral.id}/join`).set(auth(referrer.token)).send({});
  assert.equal(secondDraw.status, 409);
  assert.equal((await request.post(`/api/activities/${referral.id}/join`).set(auth(friends[0].token)).send({})).status, 400);

  // 不公开模式：隐藏奖品价值/奖金池，但人数动态和倒计时仍保留。
  const adminActivities = await request.get('/api/admin/activities').set(auth(state.adminToken));
  const publicConfig = adminActivities.body.activities.find((activity) => activity.id === referral.id).config;
  const hiddenUpdate = await request.put(`/api/admin/activities/${referral.id}`).set(auth(state.adminToken)).send({ config: { ...publicConfig, prizePublic: false } });
  assert.equal(hiddenUpdate.status, 200, JSON.stringify(hiddenUpdate.body));
  view = await request.get(`/api/activities/${referral.id}`).set(auth(referrer.token));
  const hiddenProgress = view.body.activity.state.referral;
  assert.equal(hiddenProgress.prizePublic, false);
  assert.equal(hiddenProgress.poolCents, null);
  assert.equal(hiddenProgress.drawPool, null);
  assert.equal(view.body.activity.config.drawPool, undefined, '非公开模式不应在公开接口暴露奖品配置');
  assert.ok(hiddenProgress.myQueue, '人数和开奖进度仍可见');
  const shownAgain = await request.put(`/api/admin/activities/${referral.id}`).set(auth(state.adminToken)).send({ config: { ...publicConfig, prizePublic: true } });
  assert.equal(shownAgain.status, 200, JSON.stringify(shownAgain.body));

  // 本轮开奖后新获得资格的用户自动进入下一轮；重新满额（此处阈值为 1）后再开始 24h 倒计时。
  const nextReferrer = await createGuest('下一轮排队用户');
  await createAndPay(nextReferrer.token, [{ productId: qualifyingProduct.id, qty: qualifyingQty }]);
  for (let i = 0; i < 3; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    const sim = await request.post(`/api/activities/${referral.id}/referral/simulate`).set(auth(nextReferrer.token)).send({});
    assert.equal(sim.status, 200, JSON.stringify(sim.body));
  }
  view = await request.get(`/api/activities/${referral.id}`).set(auth(nextReferrer.token));
  const nextProgress = view.body.activity.state.referral;
  assert.equal(nextProgress.lotteryEligible, true);
  assert.equal(nextProgress.queueRoundNo, roundOneNo + 1, 'newly eligible users after the round draw should enter the next round');
  assert.equal(nextProgress.myQueue.roundNo, roundOneNo + 1);
  assert.equal(nextProgress.myQueue.participants, 1);
  assert.equal(nextProgress.myQueue.thresholdReached, true);
  assert.equal(nextProgress.drawOpen, false, 'new round must wait its own 24h countdown');

  // 当前 drawThreshold 已改成 1，后续固定返还测试沿用；不能通过自己的邀请码注册。
  const selfAttempt = await request.post('/api/auth/bind-referral').set(auth(referrer.token)).send({ refCode: referrer.user.inviteCode });
  assert.equal(selfAttempt.status, 400);
});

test('referral: fixed-amount return mode and simulated friend purchases use the same qualification flow', async () => {
  const view0 = await request.get(`/api/activities/${state.referralId}`).set(auth(state.adminToken));
  const config = view0.body.activity.config;
  const qualifyingId = config.qualifyingProductIds[0];
  const fixedTiers = [
    { rewardType: 'fixed', rewardPercent: 0, fixedRewardCents: 100 },
    { rewardType: 'fixed', rewardPercent: 0, fixedRewardCents: 200 },
    { rewardType: 'fixed', rewardPercent: 0, fixedRewardCents: 588 },
  ];
  const updated = await request.put(`/api/admin/activities/${state.referralId}`).set(auth(state.adminToken)).send({
    config: { ...config, rewardTiers: fixedTiers, requiredInvites: 3, demoSimulation: true },
  });
  assert.equal(updated.status, 200, JSON.stringify(updated.body));

  const referrer = await createGuest('固定返现邀请人');
  const products = (await request.get('/api/products')).body.products;
  const qualifyingProduct = products.find((p) => p.id === qualifyingId);
  const minPaid = Number(config.minCumulativePaidCents ?? 50000);
  const qty = Math.max(1, Math.ceil(minPaid / qualifyingProduct.priceCents));
  await createAndPay(referrer.token, [{ productId: qualifyingId, qty }]);
  let expected = 0;
  for (let i = 0; i < 3; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    const sim = await request.post(`/api/activities/${state.referralId}/referral/simulate`).set(auth(referrer.token)).send({});
    assert.equal(sim.status, 200, JSON.stringify(sim.body));
    assert.ok(sim.body.friend && sim.body.friend.name.includes('体验好友'));
    expected += fixedTiers[i].fixedRewardCents;
    assert.equal(sim.body.progress.rewardCents, expected, `fixed tier ${i + 1} should pay immediately`);
    assert.equal(sim.body.progress.rewarded, i === 2);
    assert.equal(sim.body.progress.lotteryEligible, i === 2);
  }
  const me = await request.get('/api/auth/me').set(auth(referrer.token));
  assert.equal(me.body.user.walletCents, 888, 'fixed-amount tiers 100+200+588 should total exactly 888');
  const view = await request.get(`/api/activities/${state.referralId}`).set(auth(referrer.token));
  const progress = view.body.activity.state.referral;
  assert.equal(progress.rewarded, true);
  assert.equal(progress.rewardCents, 888);
  assert.equal(progress.qualifiedInvites, 3);
  assert.equal(progress.lotteryEligible, true);
  assert.deepEqual(progress.paidTiers, [1, 2, 3]);
});

test('referral simulation can be disabled per activity config', async () => {
  const view = await request.get(`/api/activities/${state.referralId}`).set(auth(state.guestToken));
  const config = view.body.activity.config;
  const updated = await request.put(`/api/admin/activities/${state.referralId}`).set(auth(state.adminToken)).send({ config: { ...config, demoSimulation: false } });
  assert.equal(updated.status, 200, JSON.stringify(updated.body));
  const sim = await request.post(`/api/activities/${state.referralId}/referral/simulate`).set(auth(state.guestToken)).send({});
  assert.equal(sim.status, 403);
  const restored = await request.put(`/api/admin/activities/${state.referralId}`).set(auth(state.adminToken)).send({ config: { ...config, demoSimulation: true } });
  assert.equal(restored.status, 200);
});

test('referral: participation conditions are configurable (designated product and cumulative paid threshold)', async () => {
  const getAdminConfig = async () => {
    const res = await request.get('/api/admin/activities').set(auth(state.adminToken));
    return res.body.activities.find((activity) => activity.id === state.referralId).config;
  };
  let config = await getAdminConfig();
  assert.equal(config.requireDesignatedProduct, true);
  assert.equal(config.minCumulativePaidCents, 50000);
  const products = (await request.get('/api/products')).body.products;
  const designated = products.find((p) => config.qualifyingProductIds.includes(p.id));
  const other = products.find((p) => !config.qualifyingProductIds.includes(p.id) && p.stock > 0);
  assert.ok(designated && other);

  // 累计实付未达到 500 元：即使买了指定商品，也不获得推荐资格。
  const low = await createGuest('未达累计门槛用户');
  const lowOrder = await createAndPay(low.token, [{ productId: designated.id, qty: 1 }]);
  let view = await request.get(`/api/activities/${state.referralId}`).set(auth(low.token));
  let progress = view.body.activity.state.referral;
  assert.equal(progress.hasPurchaseQualification, false, 'designated product alone must not qualify when cumulative threshold is 500');
  assert.equal(progress.requireDesignatedProduct, true);
  assert.equal(progress.minCumulativePaidCents, 50000);
  assert.equal(progress.cumulativePaidCents, lowOrder.order.totalCents);

  // 关闭指定商品条件，保留累计 500 元门槛：购买任意商品累计达标即可获得资格。
  let updated = await request.put(`/api/admin/activities/${state.referralId}`).set(auth(state.adminToken)).send({
    config: { ...config, requireDesignatedProduct: false, minCumulativePaidCents: 50000, qualifyingProductIds: [] },
  });
  assert.equal(updated.status, 200, JSON.stringify(updated.body));
  const amountOnly = await createGuest('仅累计门槛用户');
  const otherQty = Math.max(1, Math.ceil(50000 / other.priceCents));
  const amountOrder = await createAndPay(amountOnly.token, [{ productId: other.id, qty: otherQty }]);
  view = await request.get(`/api/activities/${state.referralId}`).set(auth(amountOnly.token));
  progress = view.body.activity.state.referral;
  assert.equal(progress.requireDesignatedProduct, false);
  assert.equal(progress.hasPurchaseQualification, true, 'amount-only condition should qualify without designated product');
  assert.equal(progress.cumulativePaidCents, amountOrder.order.totalCents);
  assert.equal(progress.qualifyingAmountCents, amountOrder.order.totalCents, 'amount-only mode uses cumulative paid at threshold crossing as reward base');

  // 关闭金额门槛，保留指定商品条件：购买 1 件指定商品即可获得资格。
  config = await getAdminConfig();
  updated = await request.put(`/api/admin/activities/${state.referralId}`).set(auth(state.adminToken)).send({
    config: { ...config, requireDesignatedProduct: true, minCumulativePaidCents: 0, qualifyingProductIds: [designated.id] },
  });
  assert.equal(updated.status, 200, JSON.stringify(updated.body));
  const productOnly = await createGuest('仅指定商品条件用户');
  await createAndPay(productOnly.token, [{ productId: designated.id, qty: 1 }]);
  view = await request.get(`/api/activities/${state.referralId}`).set(auth(productOnly.token));
  progress = view.body.activity.state.referral;
  assert.equal(progress.requireDesignatedProduct, true);
  assert.equal(progress.minCumulativePaidCents, 0);
  assert.equal(progress.hasPurchaseQualification, true, 'product-only condition should not require 500 yuan');

  // 两项条件都关闭时保存会被拒绝。
  config = await getAdminConfig();
  const bothOff = await request.put(`/api/admin/activities/${state.referralId}`).set(auth(state.adminToken)).send({
    config: { ...config, requireDesignatedProduct: false, minCumulativePaidCents: 0 },
  });
  assert.equal(bothOff.status, 400);
  assert.match(bothOff.body.error, /至少启用一个参与条件/);
});

test('bot simulator: reports, server status, listing, price change and activity control', async () => {
  const send = async (text) => {
    const res = await request.post('/api/admin/bot/simulate').set(auth(state.adminToken)).send({ text });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return res.body;
  };

  const report = await send('今日日报');
  assert.equal(report.intent, 'report');
  assert.match(report.reply, /经营日报/);
  assert.match(report.reply, /经营概览/);

  const server = await send('服务器状态');
  assert.equal(server.intent, 'server');
  assert.match(server.reply, /服务器实时状态/);
  assert.match(server.reply, /看门狗/);

  const inventory = await send('库存预警');
  assert.equal(inventory.intent, 'inventory');
  assert.match(inventory.reply, /库存概览/);

  const help = await send('帮助');
  assert.equal(help.intent, 'help');
  assert.match(help.reply, /上架/);

  const listing = await send('上架 秋日桂花乌龙茶 价格 59.9 库存 30');
  assert.equal(listing.intent, 'listing', listing.reply);
  assert.match(listing.reply, /商品已上架/);
  assert.match(listing.reply, /秋日桂花乌龙茶/);
  assert.equal(listing.product.priceCents, 5990);
  assert.equal(listing.product.stock, 30);
  assert.equal(listing.product.status, 'published');
  assert.match(listing.product.detailDesign.hero.highlight, /59\.9/);

  const publicSearch = await request.get('/api/products?q=秋日桂花乌龙茶');
  assert.equal(publicSearch.body.products.length, 1);
  assert.equal(publicSearch.body.products[0].category, '食品饮料');

  const price = await send('调价 秋日桂花乌龙茶 到 49.9');
  assert.equal(price.intent, 'price', price.reply);
  assert.equal(price.product.priceCents, 4990);
  assert.match(price.reply, /调价成功/);

  const pause = await send('暂停活动 幸运大转盘');
  assert.equal(pause.intent, 'activity', pause.reply);
  assert.equal(pause.activity.status, 'paused');
  const publicHidden = await request.get(`/api/activities/${state.wheelId}`).set(auth(state.guestToken));
  assert.equal(publicHidden.status, 404);
  const resume = await send('开启活动 幸运大转盘');
  assert.equal(resume.intent, 'activity', resume.reply);
  assert.equal(resume.activity.status, 'active');

  const unknown = await send('随便聊聊今天天气');
  assert.equal(unknown.intent, 'unknown');
  assert.match(unknown.reply, /帮助|理解/);

  const security = await send('安全巡检');
  assert.equal(security.intent, 'security');
  assert.match(security.reply, /安全评分/);
});

test('relay bot: official sender identity is recorded, admin confirms binding, then answers', async () => {
  const relay = (payload, token = 'test-relay-token') => request.post('/api/bot/relay').set('Authorization', `Bearer ${token}`).send(payload);

  const unauth = await relay({ from: 'boss-wx', text: '今日日报' }, 'wrong-token');
  assert.equal(unauth.status, 401);

  // 未授权身份：消息不执行，只记录为待确认身份；旧版对话内绑定码流程已移除。
  const unbound = await relay({ from: 'boss-wx', text: '今日日报' });
  assert.equal(unbound.status, 200);
  assert.equal(unbound.body.intent, 'unbound');
  assert.equal(unbound.body.bound, false);
  assert.match(unbound.body.reply, /管理员.*确认|后台.*确认/);
  assert.doesNotMatch(unbound.body.reply, /绑定码|绑定 123456/);

  const oldBindCode = await request.post('/api/admin/bot/bind-code').set(auth(state.adminToken)).send({});
  assert.equal(oldBindCode.status, 404, 'wecom intelligent bot has no in-chat bind-code API');

  const beforeBind = await request.get('/api/admin/bot/status').set(auth(state.adminToken));
  assert.equal(beforeBind.status, 200);
  assert.ok(beforeBind.body.bindings.every((b) => !(b.channel === 'relay' && b.externalId === 'boss-wx')));
  const pending = beforeBind.body.pendingIdentities.find((p) => p.channel === 'relay' && p.externalId === 'boss-wx');
  assert.ok(pending, 'unbound sender should be recorded as pending official identity');
  assert.match(pending.lastText, /今日日报/);
  assert.equal(pending.messageCount, 1);

  // 未登录管理员不能确认绑定；未在待确认列表里的身份也不能凭空绑定。
  const anonymousBind = await request.post('/api/admin/bot/bind').send({ channel: 'relay', externalId: 'boss-wx' });
  assert.equal(anonymousBind.status, 401);
  const unknownBind = await request.post('/api/admin/bot/bind').set(auth(state.adminToken)).send({ channel: 'relay', externalId: 'never-seen' });
  assert.equal(unknownBind.status, 404);

  // 管理员在后台确认绑定。无需、也不存在对话内绑定码。
  const bind = await request.post('/api/admin/bot/bind').set(auth(state.adminToken)).send({ channel: 'relay', externalId: 'boss-wx' });
  assert.equal(bind.status, 200, JSON.stringify(bind.body));
  assert.equal(bind.body.binding.channel, 'relay');
  assert.equal(bind.body.binding.externalId, 'boss-wx');

  const report = await relay({ from: 'boss-wx', text: '今天生意怎么样？' });
  assert.equal(report.body.intent, 'report');
  assert.match(report.body.reply, /经营日报/);

  const botStatus = await request.get('/api/admin/bot/status').set(auth(state.adminToken));
  assert.equal(botStatus.status, 200);
  assert.ok(botStatus.body.bindings.some((b) => b.channel === 'relay' && b.externalId === 'boss-wx'));
  assert.ok(botStatus.body.pendingIdentities.every((p) => !(p.channel === 'relay' && p.externalId === 'boss-wx')));
  assert.ok(botStatus.body.channels.relay);
  assert.equal(botStatus.body.channels.wecomCallback, false);
  assert.equal(botStatus.body.channels.wecomBot, false);

  // 管理员解绑后该身份立即失去权限，再发消息重新进入待确认列表。
  const unbind = await request.post('/api/admin/bot/unbind').set(auth(state.adminToken)).send({ channel: 'relay', externalId: 'boss-wx' });
  assert.equal(unbind.status, 200);
  assert.equal(unbind.body.removed, true);
  const afterUnbind = await relay({ from: 'boss-wx', text: '库存预警' });
  assert.equal(afterUnbind.body.intent, 'unbound');
  assert.equal(afterUnbind.body.bound, false);
});

test('release: QR token, admin-only confirm, simulated upload, manual review decisions', async () => {
  const created = await request.post('/api/admin/releases').set(auth(state.adminToken)).send({ version: '1.2.0', note: '集成测试发布' });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.equal(created.body.job.status, 'pending_confirm');
  assert.match(created.body.confirmUrl, /#\/release-confirm\?token=/);
  state.releaseToken = created.body.confirmToken;
  state.releaseId = created.body.job.id;
  assert.equal(created.body.autoApprove, false);

  const preview = await request.get(`/api/releases/preview?token=${state.releaseToken}`);
  assert.equal(preview.status, 200);
  assert.equal(preview.body.release.version, '1.2.0');
  assert.equal(preview.body.release.status, 'pending_confirm');

  const badToken = await request.get('/api/releases/preview?token=invalid-token');
  assert.equal(badToken.status, 404);

  const guestConfirm = await request.post('/api/releases/confirm').set(auth(state.guestToken)).send({ token: state.releaseToken });
  assert.equal(guestConfirm.status, 403);
  const noAuthConfirm = await request.post('/api/releases/confirm').send({ token: state.releaseToken });
  assert.equal(noAuthConfirm.status, 401);

  const confirm = await request.post('/api/releases/confirm').set(auth(state.adminToken)).send({ token: state.releaseToken });
  assert.equal(confirm.status, 200, JSON.stringify(confirm.body));
  assert.equal(confirm.body.alreadyConfirmed, false);
  assert.ok(['queued', 'running'].includes(confirm.body.job.status));

  const inReview = await waitFor(async () => {
    const res = await request.get(`/api/admin/releases/${state.releaseId}`).set(auth(state.adminToken));
    return res.body.release.status === 'in_review' ? res.body.release : null;
  });
  assert.ok(inReview.logs.length >= 3);

  const decided = await request.post(`/api/admin/releases/${state.releaseId}/mock-decision`).set(auth(state.adminToken)).send({ approved: true });
  assert.equal(decided.status, 200);
  assert.equal(decided.body.release.status, 'live');
  assert.equal(decided.body.release.result.mock, true);

  const confirmAgain = await request.post('/api/releases/confirm').set(auth(state.adminToken)).send({ token: state.releaseToken });
  assert.equal(confirmAgain.status, 200);
  assert.equal(confirmAgain.body.alreadyConfirmed, true);

  // 驳回流程
  const second = await request.post('/api/admin/releases').set(auth(state.adminToken)).send({ version: '1.2.1', note: '模拟驳回' });
  assert.equal(second.status, 201);
  const confirmSecond = await request.post('/api/releases/confirm').set(auth(state.adminToken)).send({ token: second.body.confirmToken });
  assert.equal(confirmSecond.status, 200);
  const secondId = second.body.job.id;
  await waitFor(async () => {
    const res = await request.get(`/api/admin/releases/${secondId}`).set(auth(state.adminToken));
    return res.body.release.status === 'in_review' ? res.body.release : null;
  });
  const rejected = await request.post(`/api/admin/releases/${secondId}/mock-decision`).set(auth(state.adminToken)).send({ approved: false, reason: '演示驳回' });
  assert.equal(rejected.status, 200);
  assert.equal(rejected.body.release.status, 'rejected');
  assert.match(rejected.body.release.result.reason, /演示驳回/);

  const markLiveMock = await request.post(`/api/admin/releases/${secondId}/mark-live`).set(auth(state.adminToken)).send({});
  assert.equal(markLiveMock.status, 400);

  const invalidVersion = await request.post('/api/admin/releases').set(auth(state.adminToken)).send({ version: 'v-next' });
  assert.equal(invalidVersion.status, 400);

  const list = await request.get('/api/admin/releases').set(auth(state.adminToken));
  assert.equal(list.status, 200);
  assert.ok(list.body.releases.length >= 2);
  assert.ok(list.body.info.mode === 'mock');
});

test('ops: security audit, alerts, backup, report delivery and notification center', async () => {
  const audit = await request.post('/api/admin/ops/audit').set(auth(state.adminToken)).send({ deep: false });
  assert.equal(audit.status, 200, JSON.stringify(audit.body));
  const report = audit.body.report;
  assert.ok(report.score >= 0 && report.score <= 100);
  assert.ok(Array.isArray(report.checks));
  assert.ok(report.checks.some((c) => c.id === 'jwt_secret' && c.status === 'pass'));
  const adminCheck = report.checks.find((c) => c.id === 'admin_password');
  assert.equal(adminCheck.status, 'warn');
  const trafficCheck = report.checks.find((c) => c.id === 'traffic');
  assert.match(trafficCheck.detail, /累计处理 \d+ 个请求/);
  assert.ok(audit.body.alerts.some((a) => a.ruleKey === 'audit:admin_password'));

  const status = await request.get('/api/admin/ops/status').set(auth(state.adminToken));
  assert.equal(status.status, 200);
  assert.ok(status.body.latestReport);
  assert.ok(status.body.watchdog);
  assert.equal(status.body.watchdog.running, false);
  assert.ok(status.body.jobs.report.time);
  assert.ok(status.body.externalWatchdog.script.includes('external-watchdog.sh'));

  const backup = await request.post('/api/admin/ops/backup').set(auth(state.adminToken)).send({});
  assert.equal(backup.status, 200);
  assert.equal(backup.body.backup.ok, true);
  assert.ok(backup.body.latest.name.endsWith('.db'));

  const reportSend = await request.post('/api/admin/ops/report/send').set(auth(state.adminToken)).send({});
  assert.equal(reportSend.status, 200, JSON.stringify(reportSend.body));
  assert.match(reportSend.body.report.content, /AI 经营日报/);
  assert.equal(reportSend.body.notification.status, 'simulated');
  assert.equal(reportSend.body.notification.channel, 'simulated');

  const testNotify = await request.post('/api/admin/ops/notifications/test').set(auth(state.adminToken)).send({});
  assert.equal(testNotify.status, 200);
  assert.equal(testNotify.body.notification.kind, 'test');

  const openAlert = audit.body.alerts.find((a) => a.ruleKey === 'audit:admin_password');
  const resolved = await request.post(`/api/admin/alerts/${openAlert.id}/resolve`).set(auth(state.adminToken)).send({});
  assert.equal(resolved.status, 200);
  assert.equal(resolved.body.alert.status, 'resolved');
});

test('admin password rotation is validated and login uses the new password', async () => {
  const wrong = await request.post('/api/admin/account/password').set(auth(state.adminToken)).send({ currentPassword: 'wrong', newPassword: 'NewAdminPass2026' });
  assert.equal(wrong.status, 400);
  const weak = await request.post('/api/admin/account/password').set(auth(state.adminToken)).send({ currentPassword: 'Xingji@2026', newPassword: 'short' });
  assert.equal(weak.status, 400);
  const changed = await request.post('/api/admin/account/password').set(auth(state.adminToken)).send({ currentPassword: 'Xingji@2026', newPassword: 'NewAdminPass2026' });
  assert.equal(changed.status, 200, JSON.stringify(changed.body));

  const oldLogin = await request.post('/api/auth/login').send({ username: 'admin', password: 'Xingji@2026' });
  assert.equal(oldLogin.status, 401);
  const newLogin = await request.post('/api/auth/login').send({ username: 'admin', password: 'NewAdminPass2026' });
  assert.equal(newLogin.status, 200);
  assert.ok(newLogin.body.token);

  // 改密后再次巡检：默认口令告警应自动关闭（原有告警去重 + 自动恢复）
  const audit = await request.post('/api/admin/ops/audit').set(auth(state.adminToken)).send({ deep: false });
  assert.equal(audit.status, 200);
  const adminCheck = audit.body.report.checks.find((c) => c.id === 'admin_password');
  assert.equal(adminCheck.status, 'pass');
  const openAlerts = audit.body.alerts.filter((a) => a.ruleKey === 'audit:admin_password' && a.status === 'open');
  assert.equal(openAlerts.length, 0);

  // 修改密码后，原 JWT 仍有效，可用于继续管理（无状态 JWT 特性；如需强制失效可轮换 JWT_SECRET）
  const me = await request.get('/api/auth/me').set(auth(state.adminToken));
  assert.equal(me.status, 200);
});

test('unknown API routes return JSON 404 and secrets are not leaked', async () => {
  const notFound = await request.get('/api/definitely-not-a-route');
  assert.equal(notFound.status, 404);
  assert.equal(notFound.body.error, '接口不存在');

  // 响应头包含基础安全头
  const meta = await request.get('/api/meta');
  assert.equal(meta.headers['x-content-type-options'], 'nosniff');
  assert.ok(!JSON.stringify(meta.body).includes('integration-test-secret'));

  const db = getDb();
  assert.ok(db.prepare('SELECT COUNT(*) AS count FROM products').get().count >= 10);
});

test('admin settings center: validation, secrets never echoed, and hot-applied shipping/points', async () => {
  const headers = auth(state.adminToken);
  const merchantKeys = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const platformKeys = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const merchantPrivatePem = merchantKeys.privateKey.export({ type: 'pkcs8', format: 'pem' });
  const platformPublicPem = platformKeys.publicKey.export({ type: 'spki', format: 'pem' });
  const testApiV3Key = '0123456789abcdef0123456789abcdef';

  // 获取分组/字段；默认来自环境变量，密钥不回显
  const initial = await request.get('/api/admin/settings').set(headers);
  assert.equal(initial.status, 200, JSON.stringify(initial.body));
  assert.ok(initial.body.groups.some((g) => g.key === 'store'));
  const paths = initial.body.fields.map((f) => f.path);
  for (const expected of ['shippingFeeCents', 'freeShippingThresholdCents', 'pointsPerYuan', 'ai.apiKey', 'miniprogram.apiBaseUrl', 'wechat.appId', 'wechatOfficial.appId', 'pay.mchId', 'priceCompare.endpoint', 'priceCompare.apiKey', 'pay.merchantPrivateKey', 'wecomBot.secret', 'bot.relayToken', 'jwtSecret', 'watchdog.intervalMs']) {
    assert.ok(paths.includes(expected), `missing setting field ${expected}`);
  }
  assert.equal(initial.body.values.shippingFeeCents, 800);
  assert.equal(initial.body.secrets['ai.apiKey'].configured, false);
  assert.ok(!JSON.stringify(initial.body).includes('integration-test-secret'));
  assert.ok(!('ai.apiKey' in initial.body.values));

  // 未登录不能改；越权字段/非法类型/非法阈值必须 400
  const anonymous = await request.post('/api/admin/settings').send({ values: { shippingFeeCents: 900 } });
  assert.equal(anonymous.status, 401);
  const unknown = await request.post('/api/admin/settings').set(headers).send({ values: { 'hack.field': 1 } });
  assert.equal(unknown.status, 400);
  const negative = await request.post('/api/admin/settings').set(headers).send({ values: { shippingFeeCents: -1 } });
  assert.equal(negative.status, 400);
  const badMode = await request.post('/api/admin/settings').set(headers).send({ values: { 'release.mode': 'whatever' } });
  assert.equal(badMode.status, 400);
  const badMiniUrl = await request.post('/api/admin/settings').set(headers).send({ values: { 'miniprogram.apiBaseUrl': 'ftp://mini.example.com' } });
  assert.equal(badMiniUrl.status, 400);
  const badPriceUrl = await request.post('/api/admin/settings').set(headers).send({ values: { 'priceCompare.endpoint': 'not-a-url' } });
  assert.equal(badPriceUrl.status, 400);
  const badThreshold = await request.post('/api/admin/settings').set(headers).send({ values: { 'watchdog.heapWarnPct': 96, 'watchdog.heapCriticalPct': 90 } });
  assert.equal(badThreshold.status, 400);
  const secretViaValues = await request.post('/api/admin/settings').set(headers).send({ values: { 'ai.apiKey': 'leak' } });
  assert.equal(secretViaValues.status, 400);
  const badApiV3 = await request.post('/api/admin/settings').set(headers).send({ secrets: { 'pay.apiV3Key': 'too-short' } });
  assert.equal(badApiV3.status, 400, JSON.stringify(badApiV3.body));
  const badPrivateKey = await request.post('/api/admin/settings').set(headers).send({ secrets: { 'pay.merchantPrivateKey': 'not-a-pem' } });
  assert.equal(badPrivateKey.status, 400, JSON.stringify(badPrivateKey.body));
  const badPlatformKey = await request.post('/api/admin/settings').set(headers).send({ secrets: { 'pay.wechatPayPublicKey': 'not-a-pem' } });
  assert.equal(badPlatformKey.status, 400, JSON.stringify(badPlatformKey.body));

  // 选取一件低于新包邮门槛的商品，以便验证运费/积分使用后台配置
  const publicList = await request.get('/api/products?limit=50');
  const product = publicList.body.products.find((p) => p.stock > 0);
  assert.ok(product);
  const newThreshold = product.priceCents + 100;
  const newFee = 1200;
  const newPointsRate = 2;

  const saved = await request.post('/api/admin/settings').set(headers).send({
    values: {
      shippingFeeCents: newFee,
      freeShippingThresholdCents: newThreshold,
      pointsPerYuan: newPointsRate,
      priceSourceLabel: '测试行情来源',
      'wechat.appId': 'wx-test-mini',
      'wechatOfficial.appId': 'wx-test-official',
      'pay.mchId': '1900000001',
      'pay.merchantSerialNo': 'TEST_SERIAL_NO',
      'pay.wechatPayPublicKeyId': 'PUB_KEY_ID_TEST',
      'pay.notifyUrl': 'https://mall.test/api/payments/wechat/notify',
      'ops.reportHour': 10, 'ops.reportMinute': 15,
      'watchdog.intervalMs': 20000,
      'watchdog.heapWarnPct': 70, 'watchdog.heapCriticalPct': 96,
    },
    secrets: {
      'ai.apiKey': 'settings-test-ai-key-123',
      'wechat.appSecret': 'mini-secret-test',
      'wechatOfficial.appSecret': 'official-secret-test',
      'pay.apiV3Key': testApiV3Key,
      'pay.merchantPrivateKey': merchantPrivatePem,
      'pay.wechatPayPublicKey': platformPublicPem,
    },
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(saved.body.values.shippingFeeCents, newFee);
  assert.equal(saved.body.values.pointsPerYuan, newPointsRate);
  assert.equal(saved.body.secrets['ai.apiKey'].configured, true);
  assert.equal(saved.body.secrets['ai.apiKey'].source, 'admin');
  assert.ok(!JSON.stringify(saved.body).includes('settings-test-ai-key-123'));
  assert.ok(!JSON.stringify(saved.body).includes('mini-secret-test'));
  assert.ok(!JSON.stringify(saved.body).includes('BEGIN PRIVATE KEY'));
  for (const secretPath of ['wechat.appSecret', 'wechatOfficial.appSecret', 'pay.apiV3Key', 'pay.merchantPrivateKey', 'pay.wechatPayPublicKey']) {
    assert.equal(saved.body.secrets[secretPath].configured, true, `${secretPath} should be configured`);
    assert.equal(saved.body.secrets[secretPath].source, 'admin');
  }

  // 运行时应用：meta、AI 模式、看门狗阈值与定时任务时间
  const meta = await request.get('/api/meta');
  assert.equal(meta.body.shipping.feeCents, newFee);
  assert.equal(meta.body.shipping.freeThresholdCents, newThreshold);
  assert.equal(meta.body.pointsPerYuan, newPointsRate);
  assert.equal(meta.body.features.aiMode, 'openai-compatible');
  assert.equal(meta.body.payment.configured, true, 'payment config hot-applied');
  assert.equal(meta.body.payment.channels.mini, true);
  assert.equal(meta.body.payment.channels.h5, true);
  assert.equal(meta.body.auth.h5.configured, true);
  assert.equal(meta.body.auth.mini.configured, true);
  const ops = await request.get('/api/admin/ops/status').set(headers);
  assert.equal(ops.body.watchdog.intervalMs, 20000);
  assert.equal(ops.body.watchdog.thresholds.heapWarnPct, 70);
  assert.equal(ops.body.jobs.report.time, '10:15');

  // 下单/支付验证运费和积分使用后台参数
  const guest = await request.post('/api/auth/guest').send({ name: '设置测试用户' });
  assert.equal(guest.status, 200);
  const orderRes = await request.post('/api/orders').set(auth(guest.body.token)).send({
    items: [{ productId: product.id, qty: 1 }],
    receiver: { name: '设置测试', phone: '13800001234', address: '上海市测试路 1 号' },
  });
  assert.equal(orderRes.status, 201, JSON.stringify(orderRes.body));
  assert.equal(orderRes.body.order.shippingCents, newFee);
  assert.equal(orderRes.body.order.totalCents, product.priceCents + newFee);
  const paid = await request.post(`/api/orders/${orderRes.body.order.id}/pay`).set(auth(guest.body.token)).send({});
  assert.equal(paid.status, 200, JSON.stringify(paid.body));
  const me = await request.get('/api/auth/me').set(auth(guest.body.token));
  assert.equal(me.body.user.points, Math.floor(((product.priceCents + newFee) * newPointsRate) / 100));

  // 恢复默认值并清除测试密钥，确保后续/演示数据不受测试影响
  const restored = await request.post('/api/admin/settings').set(headers).send({
    values: {
      shippingFeeCents: 800,
      freeShippingThresholdCents: 9900,
      pointsPerYuan: 1,
      priceSourceLabel: '多平台比价',
      'wechat.appId': '',
      'wechatOfficial.appId': '',
      'pay.mchId': '',
      'pay.merchantSerialNo': '',
      'pay.wechatPayPublicKeyId': '',
      'pay.notifyUrl': '',
      'ops.reportHour': 9, 'ops.reportMinute': 0,
      'watchdog.intervalMs': 15000,
      'watchdog.heapWarnPct': 88, 'watchdog.heapCriticalPct': 96,
    },
    secrets: {
      'ai.apiKey': '',
      'wechat.appSecret': '',
      'wechatOfficial.appSecret': '',
      'pay.apiV3Key': '',
      'pay.merchantPrivateKey': '',
      'pay.wechatPayPublicKey': '',
    },
  });
  assert.equal(restored.status, 200, JSON.stringify(restored.body));
  assert.equal(restored.body.secrets['ai.apiKey'].configured, false);
  assert.equal(restored.body.secrets['wechat.appSecret'].configured, false);
  assert.equal(restored.body.secrets['pay.merchantPrivateKey'].configured, false);
  const metaRestored = await request.get('/api/meta');
  assert.equal(metaRestored.body.payment.configured, false);
  assert.equal(metaRestored.body.auth.h5.configured, false);
  const metaAfter = await request.get('/api/meta');
  assert.equal(metaAfter.body.shipping.feeCents, 800);
  assert.equal(metaAfter.body.pointsPerYuan, 1);
  assert.equal(metaAfter.body.features.aiMode, 'local-rules');
});

test('admin settings center: WeChat bot credentials saved in console activate URL callback at runtime', async () => {
  const headers = auth(state.adminToken);
  const enable = await request.post('/api/admin/settings').set(headers).send({
    values: { 'wecomBot.mode': 'url_callback' },
    secrets: { 'wecomBot.urlToken': 'console-bot-token', 'wecomBot.urlEncodingAesKey': 'a'.repeat(43) },
  });
  assert.equal(enable.status, 200, JSON.stringify(enable.body));
  assert.equal(enable.body.values['wecomBot.mode'], 'url_callback');
  const botStatus = await request.get('/api/admin/bot/status').set(headers);
  assert.equal(botStatus.status, 200);
  assert.equal(botStatus.body.channels.wecomBotUrlCallback, true);
  assert.equal(botStatus.body.wecomBot.mode, 'url_callback');
  assert.ok(!JSON.stringify(botStatus.body).includes('console-bot-token'));

  const disable = await request.post('/api/admin/settings').set(headers).send({
    values: { 'wecomBot.mode': 'none' },
    secrets: { 'wecomBot.urlToken': '', 'wecomBot.urlEncodingAesKey': '' },
  });
  assert.equal(disable.status, 200, JSON.stringify(disable.body));
  const after = await request.get('/api/admin/bot/status').set(headers);
  assert.equal(after.body.channels.wecomBotUrlCallback, false);
  assert.equal(after.body.wecomBot.mode, 'none');
});
