import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// 真实微信登录 + 微信支付 v3 的本地集成测试：
// 使用本地生成的 RSA 密钥模拟商户/微信支付方，用 stub 替换微信 REST 接口；
// 不访问真实微信，不改变生产代码路径。
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xingji-wechat-pay-test-'));
const merchantKeys = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const platformKeys = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const merchantPrivateKey = merchantKeys.privateKey.export({ type: 'pkcs8', format: 'pem' });
const merchantPublicKey = merchantKeys.publicKey.export({ type: 'spki', format: 'pem' });
const platformPrivateKey = platformKeys.privateKey.export({ type: 'pkcs8', format: 'pem' });
const platformPublicKey = platformKeys.publicKey.export({ type: 'spki', format: 'pem' });
const API_V3_KEY = '12345678901234567890123456789012';
const MINI_APPID = 'wxmini-test';
const OFFICIAL_APPID = 'wxofficial-test';
const MCH_ID = '1900000001';

process.env.NODE_ENV = 'test';
process.env.DATA_DIR = tmpDir;
process.env.JWT_SECRET = 'wechat-pay-test-secret-0123456789abcdef';
process.env.OPS_SKIP_DEPENDENCY_AUDIT = 'true';
process.env.WATCHDOG_ENABLED = 'false';
process.env.DEMO_MODE = 'false';
process.env.SEED_DEMO = 'true';
process.env.PUBLIC_BASE_URL = 'https://mall.test';
process.env.RELEASE_MODE = 'mock';
process.env.BOT_RELAY_TOKEN = '';
process.env.AI_API_KEY = '';
process.env.WECHAT_APPID = MINI_APPID;
process.env.WECHAT_APP_SECRET = 'mini-app-secret';
process.env.WECHAT_OFFICIAL_APPID = OFFICIAL_APPID;
process.env.WECHAT_OFFICIAL_APPSECRET = 'official-app-secret';
process.env.WECHAT_PAY_MCHID = MCH_ID;
process.env.WECHAT_PAY_APIV3_KEY = API_V3_KEY;
process.env.WECHAT_PAY_MERCHANT_SERIAL_NO = 'MERCHANT_SERIAL_TEST';
process.env.WECHAT_PAY_MERCHANT_PRIVATE_KEY = merchantPrivateKey;
process.env.WECHAT_PAY_PUBLIC_KEY_ID = 'PUB_KEY_ID_TEST';
process.env.WECHAT_PAY_PUBLIC_KEY = platformPublicKey;
process.env.WECHAT_PAY_NOTIFY_URL = 'https://mall.test/api/payments/wechat/notify';

const supertest = (await import('supertest')).default;
const { initDb, getDb } = await import('../src/db.js');
const { seedDatabase } = await import('../src/seed.js');
const { createApp } = await import('../src/app.js');

initDb();
await seedDatabase();
const app = createApp();
const request = supertest(app);
const auth = (token) => ({ Authorization: `Bearer ${token}` });

const calls = [];
const originalFetch = globalThis.fetch;
globalThis.fetch = async (url, options = {}) => {
  const target = String(url);
  const body = options.body ? String(options.body) : '';
  calls.push({ url: target, method: options.method || 'GET', body, headers: options.headers || {} });
  if (target.includes('/sns/jscode2session')) {
    return new Response(JSON.stringify({ openid: 'mini-openid-1', unionid: 'union-test-1', session_key: 'sk' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  if (target.includes('/sns/oauth2/access_token')) {
    return new Response(JSON.stringify({ openid: 'official-openid-1', unionid: 'union-test-1', access_token: 'at', scope: 'snsapi_base' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  if (target.includes('/v3/pay/transactions/jsapi')) {
    return new Response(JSON.stringify({ prepay_id: 'wx-prepay-123' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  if (target.includes('/v3/pay/transactions/out-trade-no/') && (options.method || 'GET') === 'GET') {
    const url = new URL(target);
    const outTradeNo = decodeURIComponent(url.pathname.split('/').pop());
    const payment = getDb().prepare('SELECT * FROM payments WHERE out_trade_no = ?').get(outTradeNo);
    if (!payment) return new Response(JSON.stringify({ code: 'ORDER_NOT_EXIST', message: 'order not found' }), { status: 404, headers: { 'Content-Type': 'application/json' } });
    return new Response(JSON.stringify({
      appid: payment.appid, mchid: MCH_ID, out_trade_no: outTradeNo, transaction_id: '4200009999',
      trade_state: 'SUCCESS', amount: { total: payment.amount_cents, payer_total: payment.amount_cents, currency: 'CNY' },
      payer: { openid: payment.openid },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  if (target.includes('/close')) {
    return new Response(null, { status: 204 });
  }
  throw new Error(`unexpected fetch in test: ${target}`);
};

function parseWechatAuthHeader(header) {
  const fields = {};
  const regex = /(\w+)="([^"]*)"/g;
  let match;
  while ((match = regex.exec(header))) fields[match[1]] = match[2];
  return fields;
}

function verifyMerchantRequest(record) {
  const fields = parseWechatAuthHeader(record.headers.Authorization || '');
  assert.equal(fields.mchid, MCH_ID);
  assert.equal(fields.serial_no, 'MERCHANT_SERIAL_TEST');
  const url = new URL(record.url);
  const message = `${record.method}\n${url.pathname}${url.search}\n${fields.timestamp}\n${fields.nonce_str}\n${record.body}\n`;
  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(message, 'utf8');
  verifier.end();
  assert.equal(verifier.verify(merchantPublicKey, fields.signature, 'base64'), true, 'merchant request signature must verify with merchant public key');
}

function encryptResource(plainObject) {
  const nonce = 'notifynonce1';
  const cipher = crypto.createCipheriv('aes-256-gcm', Buffer.from(API_V3_KEY, 'utf8'), Buffer.from(nonce, 'utf8'));
  cipher.setAAD(Buffer.from('transaction', 'utf8'));
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(plainObject), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    algorithm: 'AEAD_AES_256_GCM',
    ciphertext: Buffer.concat([encrypted, tag]).toString('base64'),
    nonce,
    associated_data: 'transaction',
  };
}

function buildNotification(resourcePlain, { eventType = 'TRANSACTION.SUCCESS', signWith = platformPrivateKey, timestamp = Math.floor(Date.now() / 1000) } = {}) {
  const rawBody = JSON.stringify({
    id: 'evt_' + Math.random().toString(36).slice(2),
    event_type: eventType,
    resource_type: 'encrypt-resource',
    resource: encryptResource(resourcePlain),
  });
  const nonce = crypto.randomBytes(8).toString('hex');
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${timestamp}\n${nonce}\n${rawBody}\n`, 'utf8');
  signer.end();
  return {
    rawBody,
    headers: {
      'wechatpay-timestamp': String(timestamp),
      'wechatpay-nonce': nonce,
      'wechatpay-serial': 'PUB_KEY_ID_TEST',
      'wechatpay-signature': signer.sign(signWith, 'base64'),
    },
  };
}

async function postNotification(notification) {
  return request.post('/api/payments/wechat/notify')
    .set({ ...notification.headers, 'Content-Type': 'application/json' })
    .send(notification.rawBody);
}

test('WeChat mini login and H5 OAuth exchange create/link real identities', async () => {
  const meta = await request.get('/api/meta');
  assert.equal(meta.body.payment.configured, true);
  assert.equal(meta.body.payment.channels.mini, true);
  assert.equal(meta.body.payment.channels.h5, true);
  assert.equal(meta.body.auth.mini.configured, true);
  assert.equal(meta.body.auth.h5.configured, true);
  assert.equal(meta.body.paymentMode, 'wechat_jsapi');

  // 非 test 环境的游客登录已关闭由代码守卫；这里的关闭行为通过独立运行环境验证会过于昂贵，
  // 测试环境保留 /auth/guest 供其他自动化测试使用。
  const mini = await request.post('/api/auth/wechat/mini').send({ code: 'mini-code-1' });
  assert.equal(mini.status, 200, JSON.stringify(mini.body));
  assert.ok(mini.body.token);
  assert.equal(mini.body.user.source, 'wechat_miniprogram');
  const loginCall = calls.find((c) => c.url.includes('/sns/jscode2session'));
  assert.match(loginCall.url, new RegExp(`appid=${MINI_APPID}`));
  assert.match(loginCall.url, /js_code=mini-code-1/);

  // 同一 openid 再次登录应返回同一会员，不重复建号
  const miniAgain = await request.post('/api/auth/wechat/mini').send({ code: 'mini-code-1' });
  assert.equal(miniAgain.body.user.id, mini.body.user.id);

  // H5 OAuth：start → callback（验证 state cookie）→ ticket → exchange
  const start = await request.get('/api/auth/wechat/oauth/start').query({ redirect: '/shop' });
  assert.equal(start.status, 302);
  const startCookie = String(start.headers['set-cookie'] || '').match(/xj_oauth_state=([^;]+)/);
  assert.ok(startCookie, 'oauth start must set state cookie');
  const authorizeUrl = new URL(start.headers.location);
  assert.equal(authorizeUrl.hostname, 'open.weixin.qq.com');
  const state = authorizeUrl.searchParams.get('state');
  assert.equal(state, decodeURIComponent(startCookie[1]));
  assert.equal(authorizeUrl.searchParams.get('appid'), OFFICIAL_APPID);

  const callback = await request.get('/api/auth/wechat/oauth/callback')
    .query({ code: 'oauth-code-1', state })
    .set('Cookie', `xj_oauth_state=${encodeURIComponent(state)}`);
  assert.equal(callback.status, 302, callback.text);
  assert.match(callback.headers.location, /^\/#\/auth\/wechat\?ticket=/);
  const ticket = new URL('https://x' + callback.headers.location.replace('/#/', '/')).searchParams.get('ticket');
  assert.ok(ticket);

  // 未带/错误 state cookie 的回调必须拒绝
  const badCallback = await request.get('/api/auth/wechat/oauth/callback').query({ code: 'oauth-code-1', state: 'another-state' }).set('Cookie', 'xj_oauth_state=wrong');
  assert.equal(badCallback.status, 302);
  assert.match(badCallback.headers.location, /error=state_mismatch/);

  const exchange = await request.post('/api/auth/wechat/exchange').send({ ticket });
  assert.equal(exchange.status, 200, JSON.stringify(exchange.body));
  assert.equal(exchange.body.redirect, '/shop');
  assert.ok(exchange.body.token);
  // 同一 unionid：H5 公众号身份应关联到小程序创建的同一个会员
  assert.equal(exchange.body.user.id, mini.body.user.id);

  // ticket 只能使用一次
  const exchangeAgain = await request.post('/api/auth/wechat/exchange').send({ ticket });
  assert.equal(exchangeAgain.status, 401);
});

test('WeChat Pay JSAPI prepay, notification signature/decrypt, settlement and idempotency', async () => {
  const mini = await request.post('/api/auth/wechat/mini').send({ code: 'mini-code-pay' });
  const token = mini.body.token;
  const product = (await request.get('/api/products')).body.products.find((p) => p.stock > 0);
  assert.ok(product);
  const orderRes = await request.post('/api/orders').set(auth(token)).send({
    items: [{ productId: product.id, qty: 1 }],
    receiver: { name: '支付测试', phone: '13800001234', address: '上海市测试路 1 号' },
  });
  assert.equal(orderRes.status, 201, JSON.stringify(orderRes.body));
  const order = orderRes.body.order;
  assert.equal(order.status, 'pending');

  // 非测试环境的模拟支付接口已停用；test 环境保留旧接口供其他测试使用，这里验证真实预下单
  const stockBefore = (await request.get(`/api/products/${product.id}`)).body.product.stock;
  const prepay = await request.post('/api/payments/wechat/prepay').set(auth(token)).send({ orderId: order.id, channel: 'mini' });
  assert.equal(prepay.status, 200, JSON.stringify(prepay.body));
  assert.equal(prepay.body.payParams.signType, 'RSA');
  const params = prepay.body.payParams;
  const message = `${params.appId}\n${params.timeStamp}\n${params.nonceStr}\n${params.package}\n`;
  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(message, 'utf8');
  verifier.end();
  assert.equal(verifier.verify(merchantPublicKey, params.paySign, 'base64'), true, 'paySign must verify');

  const prepayCall = calls.find((c) => c.url.includes('/v3/pay/transactions/jsapi'));
  assert.ok(prepayCall);
  verifyMerchantRequest(prepayCall);
  const prepayBody = JSON.parse(prepayCall.body);
  assert.equal(prepayBody.appid, MINI_APPID);
  assert.equal(prepayBody.mchid, MCH_ID);
  assert.equal(prepayBody.out_trade_no, order.orderNo);
  assert.equal(prepayBody.amount.total, order.totalCents);
  assert.equal(prepayBody.payer.openid, 'mini-openid-1');
  assert.equal(prepayBody.notify_url, 'https://mall.test/api/payments/wechat/notify');

  // 同一订单再次预下单复用 prepay_id（90 分钟内），不重复调用微信接口
  const callsBeforeReuse = calls.filter((c) => c.url.includes('/v3/pay/transactions/jsapi')).length;
  const prepayAgain = await request.post('/api/payments/wechat/prepay').set(auth(token)).send({ orderId: order.id, channel: 'mini' });
  assert.equal(prepayAgain.status, 200);
  assert.equal(prepayAgain.body.payParams.package, params.package);
  assert.equal(calls.filter((c) => c.url.includes('/v3/pay/transactions/jsapi')).length, callsBeforeReuse);

  const resource = {
    mchid: MCH_ID, appid: MINI_APPID, out_trade_no: order.orderNo, transaction_id: '4200000001',
    trade_state: 'SUCCESS', amount: { total: order.totalCents, payer_total: order.totalCents, currency: 'CNY' },
    payer: { openid: 'mini-openid-1' },
  };

  // 错误签名必须被拒绝（订单保持 pending）
  const badNotification = buildNotification(resource, { signWith: platformKeys.privateKey }); // 占位，下面篡改签名
  badNotification.headers['wechatpay-signature'] = crypto.randomBytes(64).toString('base64');
  const badNotify = await postNotification(badNotification);
  assert.equal(badNotify.status, 401);
  assert.equal((await request.get(`/api/orders/${order.id}`).set(auth(token))).body.order.status, 'pending');

  // 正确签名与加密的通知 → 订单置为已支付并完成扣库存/积分
  const notification = buildNotification(resource);
  const notify = await postNotification(notification);
  assert.equal(notify.status, 200, notify.text);
  assert.equal(notify.body.code, 'SUCCESS');
  const paidOrder = await request.get(`/api/orders/${order.id}`).set(auth(token));
  assert.equal(paidOrder.body.order.status, 'paid');
  assert.equal(paidOrder.body.order.payMode, 'wechat_jsapi');
  const stockAfter = (await request.get(`/api/products/${product.id}`)).body.product.stock;
  assert.equal(stockAfter, stockBefore - 1);
  const me = await request.get('/api/auth/me').set(auth(token));
  const pointsAfter = me.body.user.points;
  assert.ok(pointsAfter >= Math.floor(order.totalCents / 100));

  // 重复通知幂等：不重复扣库存/积分
  const duplicate = await postNotification(buildNotification(resource));
  assert.equal(duplicate.status, 200);
  assert.equal((await request.get(`/api/products/${product.id}`)).body.product.stock, stockAfter);
  assert.equal((await request.get('/api/auth/me').set(auth(token))).body.user.points, pointsAfter);

  // 金额不一致必须拒绝（即使签名合法）
  const wrongAmount = buildNotification({ ...resource, out_trade_no: order.orderNo, transaction_id: '4200000002', amount: { total: order.totalCents + 1, currency: 'CNY' } });
  const wrongRes = await postNotification(wrongAmount);
  assert.equal(wrongRes.status, 400);
});

test('WeChat Pay sync query settles a delayed callback using the signed order query API', async () => {
  const mini = await request.post('/api/auth/wechat/mini').send({ code: 'mini-code-sync' });
  assert.equal(mini.status, 200, JSON.stringify(mini.body));
  const token = mini.body.token;
  const product = (await request.get('/api/products')).body.products.find((p) => p.stock > 0);
  assert.ok(product);
  const orderRes = await request.post('/api/orders').set(auth(token)).send({
    items: [{ productId: product.id, qty: 1 }], receiver: { name: '查单测试', phone: '13800001234', address: '上海市测试路 3 号' },
  });
  assert.equal(orderRes.status, 201, JSON.stringify(orderRes.body));
  const order = orderRes.body.order;
  const stockBefore = (await request.get(`/api/products/${product.id}`)).body.product.stock;
  const prepay = await request.post('/api/payments/wechat/prepay').set(auth(token)).send({ orderId: order.id, channel: 'mini' });
  assert.equal(prepay.status, 200, JSON.stringify(prepay.body));

  const sync = await request.post('/api/payments/wechat/sync').set(auth(token)).send({ orderId: order.id });
  assert.equal(sync.status, 200, JSON.stringify(sync.body));
  assert.equal(sync.body.paid, true);
  assert.equal(sync.body.tradeState, 'SUCCESS');
  const paid = await request.get(`/api/orders/${order.id}`).set(auth(token));
  assert.equal(paid.body.order.status, 'paid');
  assert.equal(paid.body.order.payMode, 'wechat_jsapi');
  const stockAfter = (await request.get(`/api/products/${product.id}`)).body.product.stock;
  assert.equal(stockAfter, stockBefore - 1);

  const queryCall = [...calls].reverse().find((c) => c.url.includes('/v3/pay/transactions/out-trade-no/'));
  assert.ok(queryCall, 'sync must call WeChat order query API');
  assert.equal(queryCall.method, 'GET');
  assert.match(queryCall.url, new RegExp(`mchid=${MCH_ID}`));
  verifyMerchantRequest(queryCall);

  const payment = getDb().prepare('SELECT * FROM payments WHERE order_id = ?').get(order.id);
  assert.equal(payment.status, 'paid');
  assert.equal(payment.transaction_id, '4200009999');

  // 重复查单不应重复扣库存或积分
  const syncAgain = await request.post('/api/payments/wechat/sync').set(auth(token)).send({ orderId: order.id });
  assert.equal(syncAgain.status, 200);
  assert.equal(syncAgain.body.paid, true);
  assert.equal((await request.get(`/api/products/${product.id}`)).body.product.stock, stockAfter);
});

test('H5 WeChat Pay uses official-account appid and openid after OAuth login', async () => {
  // 重新走一遍 OAuth 获取 H5 登录态（前面 ticket 已消费；这里用同一 openid 新建 ticket 更接近真实回调）
  const start = await request.get('/api/auth/wechat/oauth/start').query({ redirect: '/checkout' });
  const state = new URL(start.headers.location).searchParams.get('state');
  const callback = await request.get('/api/auth/wechat/oauth/callback').query({ code: 'oauth-code-2', state }).set('Cookie', `xj_oauth_state=${encodeURIComponent(state)}`);
  const ticket = new URL('https://x' + callback.headers.location.replace('/#/', '/')).searchParams.get('ticket');
  const exchange = await request.post('/api/auth/wechat/exchange').send({ ticket });
  assert.equal(exchange.status, 200, JSON.stringify(exchange.body));
  assert.equal(exchange.body.redirect, '/checkout');
  const token = exchange.body.token;
  const product = (await request.get('/api/products')).body.products.find((p) => p.stock > 0);
  const orderRes = await request.post('/api/orders').set(auth(token)).send({
    items: [{ productId: product.id, qty: 1 }], receiver: { name: 'H5 测试', phone: '13800001234', address: '上海市测试路 2 号' },
  });
  assert.equal(orderRes.status, 201, JSON.stringify(orderRes.body));
  const h5Prepay = await request.post('/api/payments/wechat/prepay').set(auth(token)).send({ orderId: orderRes.body.order.id, channel: 'h5' });
  assert.equal(h5Prepay.status, 200, JSON.stringify(h5Prepay.body));
  assert.equal(h5Prepay.body.payParams.appId, OFFICIAL_APPID);
  const h5Call = [...calls].reverse().find((c) => c.url.includes('/v3/pay/transactions/jsapi'));
  const h5Body = JSON.parse(h5Call.body);
  assert.equal(h5Body.appid, OFFICIAL_APPID);
  assert.equal(h5Body.payer.openid, 'official-openid-1');
  verifyMerchantRequest(h5Call);
});

test.after(() => { globalThis.fetch = originalFetch; });
