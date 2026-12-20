import crypto from 'node:crypto';
import { config } from '../config.js';
import { getDb } from '../db.js';
import { logAudit } from './audit.js';
import { settleOrderPaid } from './orders.js';
import { nowIso } from '../utils/time.js';
import { WECHAT_MINI, WECHAT_OFFICIAL } from './wechat-auth.js';

const PAY_API_BASE = 'https://api.mch.weixin.qq.com';
const CHANNELS = {
  mini: { provider: WECHAT_MINI, appId: () => config.wechat.appId, label: '小程序' },
  h5: { provider: WECHAT_OFFICIAL, appId: () => config.wechatOfficial.appId, label: '微信内 H5' },
};

function payError(message, status = 400, extra = {}) {
  return Object.assign(new Error(message), { status, ...extra });
}

function normalizePem(value) {
  return String(value || '').replace(/\\n/g, '\n').trim();
}

export function wechatPayBaseConfigured() {
  const pay = config.pay || {};
  return Boolean(pay.mchId && pay.apiV3Key && pay.merchantSerialNo && pay.merchantPrivateKey && pay.wechatPayPublicKey);
}

export function wechatPayChannelConfigured(channel) {
  if (!wechatPayBaseConfigured()) return false;
  if (channel === 'mini') return Boolean(config.wechat.appId);
  if (channel === 'h5') return Boolean(config.wechatOfficial.appId);
  return false;
}

function assertPayBaseConfig() {
  if (!wechatPayBaseConfigured()) throw payError('微信支付 APIv3 尚未配置完整：请在后台系统设置填写商户号、APIv3 密钥、商户证书序列号、商户私钥与微信支付公钥', 503);
  const apiV3Key = String(config.pay.apiV3Key || '');
  if (apiV3Key.length !== 32) throw payError('APIv3 密钥必须为 32 位', 503);
}

function assertPayConfig(channel) {
  if (!CHANNELS[channel]) throw payError('不支持的支付渠道', 400);
  assertPayBaseConfig();
  if (!CHANNELS[channel].appId()) throw payError(channel === 'mini' ? '未配置小程序 AppID' : '未配置公众号 AppID', 503);
}

function merchantPrivateKey() {
  try {
    return crypto.createPrivateKey(normalizePem(config.pay.merchantPrivateKey));
  } catch {
    throw payError('商户 API 私钥格式不正确，请检查系统设置中的 PEM 内容', 503);
  }
}

function wechatPayPublicKey() {
  const pem = normalizePem(config.pay.wechatPayPublicKey);
  try {
    return crypto.createPublicKey(pem);
  } catch {
    try {
      return new crypto.X509Certificate(pem).publicKey;
    } catch {
      throw payError('微信支付公钥/平台证书格式不正确，请检查系统设置中的 PEM 内容', 503);
    }
  }
}

function rsaSign(message) {
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(message, 'utf8');
  signer.end();
  return signer.sign(merchantPrivateKey(), 'base64');
}

function rsaVerify(message, signature) {
  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(message, 'utf8');
  verifier.end();
  return verifier.verify(wechatPayPublicKey(), Buffer.from(String(signature || ''), 'base64'));
}

function randomNonce() {
  return crypto.randomBytes(16).toString('hex');
}

function authorizationHeader(method, urlPath, body) {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const nonceStr = randomNonce();
  const message = `${method}\n${urlPath}\n${timestamp}\n${nonceStr}\n${body || ''}\n`;
  const signature = rsaSign(message);
  return `WECHATPAY2-SHA256-RSA2048 mchid="${config.pay.mchId}",nonce_str="${nonceStr}",signature="${signature}",timestamp="${timestamp}",serial_no="${config.pay.merchantSerialNo}"`;
}

async function wechatPayRequest(method, urlPath, bodyObject = null) {
  const body = bodyObject ? JSON.stringify(bodyObject) : '';
  const response = await fetch(`${PAY_API_BASE}${urlPath}`, {
    method,
    headers: {
      Authorization: authorizationHeader(method, urlPath, body),
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'User-Agent': `xingji-mall/${config.appVersion || '1.0.0'}`,
    },
    body: body || undefined,
    signal: AbortSignal.timeout(15000),
  });
  const text = await response.text();
  let data = {};
  if (text) { try { data = JSON.parse(text); } catch { data = { raw: text }; } }
  if (!response.ok) {
    throw payError(`微信支付接口错误：${data.message || data.code || response.status}`, 502, {
      wechatCode: data.code || null, httpStatus: response.status,
    });
  }
  return data;
}

function notifyUrl() {
  if (config.pay.notifyUrl) return config.pay.notifyUrl;
  if (config.publicBaseUrl) return `${config.publicBaseUrl.replace(/\/$/, '')}/api/payments/wechat/notify`;
  return '';
}

function buildJsapiPayParams(appId, prepayId) {
  const timeStamp = String(Math.floor(Date.now() / 1000));
  const nonceStr = randomNonce();
  const packageValue = `prepay_id=${prepayId}`;
  const paySign = rsaSign(`${appId}\n${timeStamp}\n${nonceStr}\n${packageValue}\n`);
  return { appId, timeStamp, nonceStr, package: packageValue, signType: 'RSA', paySign };
}

async function closeWechatOrder(outTradeNo) {
  try {
    await wechatPayRequest('POST', `/v3/pay/transactions/out-trade-no/${encodeURIComponent(outTradeNo)}/close`, {
      mchid: config.pay.mchId,
    });
  } catch (error) {
    // 已关闭/不存在的旧单不阻断重新下单。
    if (!['ORDER_NOT_EXIST', 'ORDER_CLOSED', 'ORDERNOTEXIST'].includes(error.wechatCode)) {
      console.warn('[wechat-pay] 关闭旧订单失败：', error.message);
    }
  }
}

function getIdentityForChannel(userId, channel) {
  const provider = CHANNELS[channel]?.provider;
  if (!provider) return null;
  return getDb().prepare('SELECT * FROM wechat_identities WHERE user_id = ? AND provider = ? ORDER BY id DESC LIMIT 1').get(userId, provider) || null;
}

/**
 * 创建微信支付 JSAPI 预下单并返回前端调起支付参数。
 * 同一订单使用订单号作为 out_trade_no，防止重复支付；90 分钟内重试复用已有 prepay_id。
 */
export async function prepareWechatPayment({ orderId, userId, channel = 'mini' }) {
  assertPayConfig(channel);
  const amounts = CHANNELS[channel];
  const appId = amounts.appId();
  const db = getDb();
  const order = db.prepare('SELECT * FROM orders WHERE id = ? AND user_id = ?').get(Number(orderId), userId);
  if (!order) throw payError('订单不存在', 404);
  if (order.status === 'paid') throw payError('订单已支付，无需重复支付', 409);
  if (order.status !== 'pending') throw payError('当前订单状态不可支付', 400);

  const identity = getIdentityForChannel(userId, channel);
  if (!identity?.openid) {
    throw payError(channel === 'mini' ? '当前账号未通过微信小程序登录，请重新进入小程序后再支付' : '当前账号未通过微信公众号登录，请在微信内重新打开商城后再支付', 401);
  }
  const targetUrl = notifyUrl();
  if (!targetUrl) throw payError('未配置对外访问地址或支付回调地址，无法发起微信支付', 503);

  let payment = db.prepare('SELECT * FROM payments WHERE order_id = ?').get(order.id);
  const now = Date.now();
  let prepayId = '';
  if (payment && payment.status === 'prepay' && payment.prepay_id && payment.channel === channel && payment.appid === appId && payment.openid === identity.openid) {
    const age = now - new Date(payment.updated_at || payment.created_at).getTime();
    if (age >= 0 && age < 90 * 60 * 1000) prepayId = payment.prepay_id;
  }

  if (!prepayId) {
    if (payment) await closeWechatOrder(order.order_no);
    const created = await wechatPayRequest('POST', '/v3/pay/transactions/jsapi', {
      appid: appId,
      mchid: config.pay.mchId,
      description: `星集优选订单 ${order.order_no}`,
      out_trade_no: order.order_no,
      notify_url: targetUrl,
      amount: { total: order.total_cents, currency: 'CNY' },
      payer: { openid: identity.openid },
    });
    prepayId = created.prepay_id;
    if (!prepayId) throw payError('微信支付下单失败：未返回 prepay_id', 502);
    const stamp = nowIso();
    db.prepare(`
      INSERT INTO payments (order_id, user_id, out_trade_no, provider, channel, appid, openid, prepay_id, status, amount_cents, created_at, updated_at)
      VALUES (?, ?, ?, 'wechat', ?, ?, ?, ?, 'prepay', ?, ?, ?)
      ON CONFLICT(order_id) DO UPDATE SET
        user_id = excluded.user_id, channel = excluded.channel, appid = excluded.appid, openid = excluded.openid,
        prepay_id = excluded.prepay_id, status = 'prepay', transaction_id = NULL, paid_at = NULL, updated_at = excluded.updated_at
    `).run(order.id, userId, order.order_no, channel, appId, identity.openid, prepayId, order.total_cents, stamp, stamp);
    payment = db.prepare('SELECT * FROM payments WHERE order_id = ?').get(order.id);
  }

  return {
    orderId: order.id,
    orderNo: order.order_no,
    channel,
    paymentId: payment?.id || null,
    payParams: buildJsapiPayParams(appId, prepayId),
  };
}

/**
 * 主动查询微信支付订单并同步结果：用于回调延迟时的兜底（前端支付后轮询可触发）。
 * 只以微信 API 返回的商户号/AppID/订单号/金额校验通过为前提；不修改未成功的订单。
 */
export async function syncWechatPayment({ orderId, userId }) {
  assertPayBaseConfig();
  const db = getDb();
  const order = db.prepare('SELECT * FROM orders WHERE id = ? AND user_id = ?').get(Number(orderId), userId);
  if (!order) throw payError('订单不存在', 404);
  if (order.status === 'paid') return { paid: true, alreadyPaid: true, orderId: order.id, tradeState: 'SUCCESS' };
  if (order.status !== 'pending') throw payError('当前订单状态不可同步支付', 400);
  const payment = db.prepare('SELECT * FROM payments WHERE order_id = ?').get(order.id);
  if (!payment) throw payError('该订单尚未发起微信支付', 409, { code: 'PAYMENT_NOT_STARTED' });
  const queryPath = `/v3/pay/transactions/out-trade-no/${encodeURIComponent(payment.out_trade_no)}?mchid=${encodeURIComponent(config.pay.mchId)}`;
  const remote = await wechatPayRequest('GET', queryPath);
  if (remote.out_trade_no && remote.out_trade_no !== payment.out_trade_no) throw payError('微信查询返回的订单号不一致', 400);
  if (remote.mchid && remote.mchid !== config.pay.mchId) throw payError('微信查询返回的商户号不一致', 400);
  if (remote.appid && payment.appid && remote.appid !== payment.appid) throw payError('微信查询返回的 AppID 不一致', 400);
  const state = String(remote.trade_state || 'NOTPAY');
  if (state !== 'SUCCESS') {
    if (['CLOSED', 'REVOKED'].includes(state)) {
      db.prepare("UPDATE payments SET status = 'closed', updated_at = ? WHERE id = ?").run(nowIso(), payment.id);
    }
    return { paid: false, orderId: order.id, tradeState: state };
  }
  if (Number(remote.amount?.total) !== Number(payment.amount_cents) || Number(remote.amount?.total) !== Number(order.total_cents)) {
    throw payError('微信查询返回的金额与订单金额不一致', 400);
  }
  const result = settleOrderPaid(order.id, {
    paymentId: payment.id,
    transactionId: remote.transaction_id || null,
    paidAt: nowIso(),
    payMode: 'wechat_jsapi',
  });
  if (!result.alreadyPaid) {
    logAudit({ actorType: 'system', action: 'wechat_pay_sync_settled', detail: `order=${order.order_no} payment=${payment.id}` });
  }
  return { paid: true, alreadyPaid: Boolean(result.alreadyPaid), orderId: order.id, tradeState: state };
}

/** 微信支付 v3 回调 resource 解密（AEAD_AES_256_GCM）。 */
export function decryptWechatPayResource(resource) {
  if (!resource || resource.algorithm !== 'AEAD_AES_256_GCM') throw payError('不支持的支付回调解密算法', 400);
  const key = Buffer.from(String(config.pay.apiV3Key || ''), 'utf8');
  if (key.length !== 32) throw payError('APIv3 密钥长度不正确', 503);
  const data = Buffer.from(String(resource.ciphertext || ''), 'base64');
  if (data.length <= 16) throw payError('支付回调密文不合法', 400);
  const authTag = data.subarray(data.length - 16);
  const ciphertext = data.subarray(0, data.length - 16);
  let decipher;
  try {
    decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(String(resource.nonce || ''), 'utf8'));
    decipher.setAuthTag(authTag);
    if (resource.associated_data) decipher.setAAD(Buffer.from(String(resource.associated_data), 'utf8'));
  } catch {
    throw payError('支付回调解密初始化失败', 400);
  }
  let plain;
  try {
    plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  } catch {
    throw payError('支付回调解密失败（验签或 APIv3 密钥错误）', 401);
  }
  try { return JSON.parse(plain); } catch { throw payError('支付回调明文格式不正确', 400); }
}

/** 验证微信支付回调签名（微信支付公钥或平台证书模式）。 */
export function verifyWechatPayNotification({ headers = {}, rawBody = '' }) {
  const timestamp = String(headers['wechatpay-timestamp'] || '');
  const nonce = String(headers['wechatpay-nonce'] || '');
  const signature = String(headers['wechatpay-signature'] || '');
  const serial = String(headers['wechatpay-serial'] || '');
  if (!timestamp || !nonce || !signature || !rawBody) throw payError('支付回调缺少签名头或请求体', 400);
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(Date.now() / 1000 - ts) > 600) throw payError('支付回调时间戳超出允许范围', 401);
  if (config.pay.wechatPayPublicKeyId && serial && serial !== config.pay.wechatPayPublicKeyId) throw payError('支付回调公钥 ID 不匹配', 401);
  let valid = false;
  try {
    valid = rsaVerify(`${timestamp}\n${nonce}\n${rawBody}\n`, signature);
  } catch {
    valid = false;
  }
  if (!valid) throw payError('支付回调签名校验失败', 401);
  return { timestamp, nonce, serial };
}

/**
 * 处理微信支付成功通知：验签 → 解密 → 校验订单/金额/商户 → 在事务内结算订单并标记支付记录。
 * 返回 { ok:true, orderId, alreadyPaid } 或抛出带 status 的错误。
 */
export async function handleWechatPayNotification({ headers = {}, rawBody = '' } = {}) {
  assertPayBaseConfig(); // 回调不区分渠道，只校验基础支付配置
  verifyWechatPayNotification({ headers, rawBody });
  let envelope;
  try { envelope = JSON.parse(rawBody); } catch { throw payError('支付回调不是合法 JSON', 400); }
  if (envelope.event_type && envelope.event_type !== 'TRANSACTION.SUCCESS') {
    return { ok: true, ignored: true, eventType: envelope.event_type };
  }
  const resource = decryptWechatPayResource(envelope.resource);
  if (resource.trade_state && resource.trade_state !== 'SUCCESS') {
    return { ok: true, ignored: true, tradeState: resource.trade_state };
  }
  const outTradeNo = String(resource.out_trade_no || '');
  if (!outTradeNo) throw payError('支付回调缺少商户订单号', 400);
  const db = getDb();
  const payment = db.prepare('SELECT * FROM payments WHERE out_trade_no = ?').get(outTradeNo);
  if (!payment) throw payError('找不到对应的支付记录', 404);
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(payment.order_id);
  if (!order) throw payError('支付记录对应的订单不存在', 404);
  if (resource.mchid && resource.mchid !== config.pay.mchId) throw payError('支付回调商户号不匹配', 400);
  if (resource.appid && payment.appid && resource.appid !== payment.appid) throw payError('支付回调 AppID 不匹配', 400);
  if (Number(resource.amount?.total) !== Number(payment.amount_cents) || Number(resource.amount?.total) !== Number(order.total_cents)) {
    throw payError('支付回调金额与订单金额不一致', 400);
  }
  const result = settleOrderPaid(order.id, {
    paymentId: payment.id,
    transactionId: resource.transaction_id || null,
    paidAt: nowIso(),
    payMode: 'wechat_jsapi',
  });
  if (!result.alreadyPaid) {
    logAudit({ actorType: 'system', action: 'wechat_pay_success', detail: `order=${order.order_no} payment=${payment.id} txn=${String(resource.transaction_id || '').slice(0, 32)}` });
  }
  return { ok: true, orderId: order.id, alreadyPaid: result.alreadyPaid };
}

export const wechatPayInternals = { buildJsapiPayParams, rsaSign, rsaVerify, authorizationHeader, notifyUrl };
