import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// 以 NODE_ENV=production 启动真实业务路由，验证模拟/演示/游客路径全部关闭。
process.env.NODE_ENV = 'production';
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'xingji-production-gates-'));
process.env.JWT_SECRET = 'production-gates-test-secret-0123456789abcdef';
process.env.ADMIN_USERNAME = 'gateadmin';
process.env.ADMIN_PASSWORD = 'GateAdmin@2026';
process.env.ADMIN_NAME = 'Gate Admin';
process.env.OPS_SKIP_DEPENDENCY_AUDIT = 'true';
process.env.WATCHDOG_ENABLED = 'false';
process.env.SEED_DEMO = 'false';
process.env.AI_API_KEY = '';
process.env.WECHAT_APPID = '';
process.env.WECHAT_APP_SECRET = '';
process.env.WECHAT_OFFICIAL_APPID = '';
process.env.WECHAT_OFFICIAL_APPSECRET = '';
process.env.WECHAT_PAY_MCHID = '';
process.env.PRICE_COMPARE_ENDPOINT = '';

const supertest = (await import('supertest')).default;
const { initDb } = await import('../src/db.js');
const { seedDatabase } = await import('../src/seed.js');
const { createApp } = await import('../src/app.js');
initDb();
await seedDatabase();
const request = supertest(createApp());

test('production meta exposes real-only flags and no demo credentials', async () => {
  const meta = await request.get('/api/meta');
  assert.equal(meta.status, 200);
  assert.equal(meta.body.paymentMode, 'wechat_jsapi');
  assert.equal(meta.body.auth.testGuest, false);
  assert.equal(meta.body.auth.h5.configured, false);
  assert.equal(meta.body.auth.mini.configured, false);
  assert.equal(meta.body.payment.configured, false);
  assert.equal(meta.body.features.priceComparison, false);
  assert.equal(meta.body.features.priceSource, 'unavailable');
  assert.equal(meta.body.features.aiMode, 'unavailable');
  assert.equal(meta.body.releaseMode, 'wechat-ci');
  assert.equal('demoMode' in meta.body, false);
  assert.equal('demoAdmin' in meta.body, false);
  assert.equal('licenseNotice' in meta.body, false);
});

test('production disables guest login, mock pay, mock release decisions and simulators', async () => {
  const guest = await request.post('/api/auth/guest').send({ name: '不应创建游客' });
  assert.equal(guest.status, 410);

  const login = await request.post('/api/auth/login').send({ username: 'gateadmin', password: 'GateAdmin@2026' });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const auth = { Authorization: `Bearer ${login.body.token}` };

  const testPay = await request.post('/api/orders/1/pay').set(auth).send({});
  assert.equal(testPay.status, 410);

  const botSim = await request.post('/api/admin/bot/simulate').set(auth).send({ text: 'hi' });
  assert.equal(botSim.status, 410);
  const botIdentitySim = await request.post('/api/admin/bot/simulate-inbound').set(auth).send({ channel: 'wecom_bot', externalId: 'x' });
  assert.equal(botIdentitySim.status, 410);

  const referralSim = await request.post('/api/activities/1/referral/simulate').set(auth).send({});
  assert.equal(referralSim.status, 410);

  // 未配置真实凭据时明确报错，而不是回退游客/模拟登录。
  const miniLogin = await request.post('/api/auth/wechat/mini').send({ code: 'fake-code' });
  assert.equal(miniLogin.status, 503);
  const oauthStart = await request.get('/api/auth/wechat/oauth/start').query({ redirect: '/shop' });
  assert.equal(oauthStart.status, 503);
});

test('production never stores or returns simulated comparison data', async () => {
  const login = await request.post('/api/auth/login').send({ username: 'gateadmin', password: 'GateAdmin@2026' });
  const auth = { Authorization: `Bearer ${login.body.token}` };
  const simulatedComparison = {
    source: 'simulated',
    quotes: [{ platform: '京东', shopName: '模拟店铺', priceCents: 3990, dataSource: 'simulated' }],
    summary: { lowestCents: 3990, highestCents: 3990, averageCents: 3990, medianCents: 3990, suggestedPriceCents: 3890, platformCount: 1, spreadPct: 0 },
  };
  const created = await request.post('/api/admin/products').set(auth).send({
    title: '生产比价数据清洗测试商品', category: '食品饮料', priceCents: 2990, marketPriceCents: 3990,
    stock: 10, status: 'published', description: '用于验证生产环境不会返回模拟比价数据', comparison: simulatedComparison,
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.equal(created.body.product.comparison, null, 'simulated comparison must be dropped on write');
  const publicDetail = await request.get(`/api/products/${created.body.product.id}`);
  assert.equal(publicDetail.status, 200);
  assert.equal(publicDetail.body.product.comparison, null);
  const publicList = await request.get('/api/products');
  const listed = publicList.body.products.find((product) => product.id === created.body.product.id);
  assert.ok(listed);
  assert.equal(listed.marketSummary, undefined);

  const authorized = await request.put(`/api/admin/products/${created.body.product.id}`).set(auth).send({
    comparison: { source: 'authorized_api', quotes: [{ platform: '天猫', shopName: '授权店铺', priceCents: 3590, url: 'https://shop.example.com/p' }], summary: { lowestCents: 3590, highestCents: 3590, averageCents: 3590, medianCents: 3590, suggestedPriceCents: 3490, platformCount: 1, spreadPct: 0 } },
  });
  assert.equal(authorized.status, 200, JSON.stringify(authorized.body));
  assert.equal(authorized.body.product.comparison.source, 'authorized_api');
});

test('production settings include real payment/mini/price fields and remove mock options', async () => {
  const login = await request.post('/api/auth/login').send({ username: 'gateadmin', password: 'GateAdmin@2026' });
  const auth = { Authorization: `Bearer ${login.body.token}` };
  const settings = await request.get('/api/admin/settings').set(auth);
  assert.equal(settings.status, 200);
  const paths = settings.body.fields.map((field) => field.path);
  for (const expected of [
    'wechatOfficial.appId', 'pay.mchId', 'pay.merchantPrivateKey', 'miniprogram.apiBaseUrl',
    'priceCompare.endpoint', 'priceCompare.apiKey',
  ]) assert.ok(paths.includes(expected), `missing setting ${expected}`);
  for (const removed of ['demoMode', 'release.mode', 'release.autoApprove', 'release.mockUploadMs', 'release.mockReviewMs']) {
    assert.equal(paths.includes(removed), false, `mock/demo field must be removed: ${removed}`);
  }
});
