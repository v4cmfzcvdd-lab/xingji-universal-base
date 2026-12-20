import express from 'express';
import rateLimit from 'express-rate-limit';
import bcrypt from 'bcryptjs';
import { config } from '../config.js';
import { getDb } from '../db.js';
import { adminRequired, authRequired, optionalAuth, signToken } from '../auth.js';
import { logAudit } from '../services/audit.js';
import { bindReferral, createGuest, findUserByInviteCode, findUserById, presentUser } from '../services/users.js';
import { categoriesWithCounts, getProductDetail, listProducts } from '../services/products.js';
import { CATEGORY_PROFILES } from '../services/catalog-templates.js';
import {
  getPublicActivity, joinActivity, listPublicActivities, simulateReferral, parseActivity,
} from '../activities/engine.js';
import { getWheelPng } from '../services/wheel-art.js';
import {
  createOrder, getOrderForUser, listUserOrders, payOrder, shippingFeeFor,
} from '../services/orders.js';
import {
  miniCodeToSession, oauthCodeToSession, findOrCreateWechatUser, createOAuthState, consumeOAuthState, createLoginTicket,
  consumeLoginTicket, buildOAuthAuthorizeUrl, sanitizeRedirect, miniLoginConfigured, oauthLoginConfigured,
  WECHAT_MINI, WECHAT_OFFICIAL,
} from '../services/wechat-auth.js';
import {
  prepareWechatPayment, handleWechatPayNotification, syncWechatPayment, wechatPayBaseConfigured, wechatPayChannelConfigured,
} from '../services/wechat-pay.js';
import { listUserCoupons } from '../services/coupons.js';
import {
  confirmRelease, getReleaseModeInfoSafe, publicReleasePreview,
} from '../services/release.js';
import { nowIso } from '../utils/time.js';
import { safeText, toInt } from '../utils/helpers.js';

const router = express.Router();
const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: '登录尝试过于频繁，请 15 分钟后再试' },
});

// Broad per-IP safety net for the public API; authentication endpoints keep
// their tighter loginLimiter on top of this.
const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 600,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => config.env === 'test',
  message: { error: '请求过于频繁，请稍后再试' },
});
router.use(apiLimiter);

function clientIp(req) {
  return req.ip || req.socket?.remoteAddress || '';
}

async function resolveWechatOpenid(code) {
  if (!code || !config.wechat.appId || !config.wechat.appSecret) return null;
  try {
    const url = `https://api.weixin.qq.com/sns/jscode2session?appid=${encodeURIComponent(config.wechat.appId)}&secret=${encodeURIComponent(config.wechat.appSecret)}&js_code=${encodeURIComponent(code)}&grant_type=authorization_code`;
    const response = await fetch(url, { signal: AbortSignal.timeout(6000) });
    const payload = await response.json().catch(() => null);
    return payload?.openid || null;
  } catch {
    return null;
  }
}

function requestBaseUrl(req) {
  return config.publicBaseUrl || `${req.protocol}://${req.get('host')}`;
}

// ---------------------------------------------------------------------------
// 基础信息
// ---------------------------------------------------------------------------
router.get('/health', (req, res) => {
  let dbOk = true;
  try { getDb().prepare('SELECT 1').get(); } catch { dbOk = false; }
  res.status(dbOk ? 200 : 503).json({
    status: dbOk ? 'ok' : 'degraded',
    service: 'xingji-mall',
    version: config.appVersion,
    uptimeSec: Math.round(process.uptime()),
    db: dbOk ? 'ok' : 'error',
    timestamp: nowIso(),
  });
});

router.get('/meta', asyncHandler(async (req, res) => {
  const release = await getReleaseModeInfoSafe();
  res.json({
    brand: {
      name: '星集优选',
      english: 'XINGJI SELECT',
      slogan: 'AI 店长全天候在岗的精选好物商城',
    },
    version: config.appVersion,
    env: config.env,
    paymentMode: 'wechat_jsapi',
    payment: {
      configured: wechatPayBaseConfigured(),
      channels: { mini: wechatPayChannelConfigured('mini'), h5: wechatPayChannelConfigured('h5') },
    },
    auth: {
      h5: { provider: 'wechat_oauth', configured: oauthLoginConfigured(), guestAccess: Boolean(config.h5GuestAccess) },
      mini: { provider: 'wechat_mini', configured: miniLoginConfigured() },
      testGuest: config.env === 'test',
    },
    shipping: {
      feeCents: config.shippingFeeCents,
      freeThresholdCents: config.freeShippingThresholdCents,
    },
    pointsPerYuan: config.pointsPerYuan,
    features: {
      aiMode: config.aiConfigured ? 'openai-compatible' : (config.env === 'test' ? 'local-rules' : 'unavailable'),
      aiVision: config.aiConfigured,
      priceComparison: config.env === 'test' || Boolean(config.priceCompare?.endpoint),
      priceSource: config.env === 'test' ? 'simulated' : (config.priceCompare?.endpoint ? 'authorized_api' : 'unavailable'),
      wecomSend: config.wecomConfigured,
      wecomCallback: config.botCallbackConfigured,
      botRelay: Boolean(config.bot.relayToken),
      webhook: Boolean(config.bot.webhookUrl),
      releaseMode: release.mode,
    },
    releaseMode: release.mode,
  });
}));

// ---------------------------------------------------------------------------
// 登录与用户
// ---------------------------------------------------------------------------
router.post('/auth/guest', asyncHandler(async (req, res) => {
  // 默认仅供 NODE_ENV=test；生产可通过 H5_GUEST_ACCESS=true 临时开放 H5 预览游客入口。
  if (config.env !== 'test' && !config.h5GuestAccess) return res.status(410).json({ error: '游客登录已停用，请使用微信登录（小程序登录或微信公众号授权）' });
  const body = req.body || {};
  const db = getDb();
  const refCode = safeText(body.refCode, 20).toUpperCase();
  const name = safeText(body.name, 24);
  const openid = await resolveWechatOpenid(body.code);
  let user = null;
  if (openid) {
    user = db.prepare('SELECT * FROM users WHERE openid = ?').get(openid) || null;
    if (user) {
      db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(nowIso(), user.id);
      if (refCode && !user.referred_by) bindReferral(user.id, refCode);
      user = findUserById(user.id);
    } else {
      user = createGuest({ name, refCode, openid, source: 'wechat_miniprogram' }).user;
    }
  } else {
    user = createGuest({ name, refCode, source: 'guest' }).user;
  }
  if (!user) return res.status(500).json({ error: '创建访客失败，请重试' });
  return res.json({ token: signToken(user), user: presentUser(user) });
}));


// 小程序真实登录：wx.login code → jscode2session → openid → 会员
router.post('/auth/wechat/mini', asyncHandler(async (req, res) => {
  const refCode = safeText(req.body?.refCode, 20).toUpperCase();
  const session = await miniCodeToSession(req.body?.code);
  const user = findOrCreateWechatUser({
    provider: WECHAT_MINI, openid: session.openid, unionid: session.unionid,
    appid: config.wechat.appId, refCode, source: 'wechat_miniprogram',
  });
  getDb().prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(nowIso(), user.id);
  logAudit({ actorId: user.id, actorType: 'member', action: 'wechat_mini_login', detail: 'mini program', ip: clientIp(req) });
  return res.json({ token: signToken(user), user: presentUser(findUserById(user.id)) });
}));

function parseCookies(header) {
  const output = {};
  String(header || '').split(';').forEach((part) => {
    const index = part.indexOf('=');
    if (index <= 0) return;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    try { output[key] = decodeURIComponent(value); } catch { output[key] = value; }
  });
  return output;
}

function oauthCookie(state, maxAge) {
  const secure = config.isProd ? '; Secure' : '';
  return `xj_oauth_state=${encodeURIComponent(state)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${secure}`;
}

// H5 微信内公众号 OAuth：跳转微信授权（snsapi_base），回调换 openid 后签发一次性登录 ticket
router.get('/auth/wechat/oauth/start', (req, res) => {
  if (!oauthLoginConfigured()) return res.status(503).json({ error: '微信公众号登录未配置，请在后台系统设置填写公众号 AppID / AppSecret' });
  const redirect = sanitizeRedirect(req.query.redirect);
  const refCode = safeText(req.query.ref, 20).toUpperCase();
  const state = createOAuthState({ redirect, refCode });
  const base = (config.publicBaseUrl || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
  res.setHeader('Set-Cookie', oauthCookie(state, 600));
  return res.redirect(302, buildOAuthAuthorizeUrl({ redirectUri: `${base}/api/auth/wechat/oauth/callback`, state }));
});

router.get('/auth/wechat/oauth/callback', asyncHandler(async (req, res) => {
  const fail = (reason) => res.redirect(302, `/#/auth/wechat?error=${encodeURIComponent(reason)}`);
  if (req.query.error || !req.query.code || !req.query.state) return fail('cancelled');
  const cookies = parseCookies(req.headers.cookie);
  if (!cookies.xj_oauth_state || cookies.xj_oauth_state !== String(req.query.state)) return fail('state_mismatch');
  const stateRow = consumeOAuthState(req.query.state);
  res.setHeader('Set-Cookie', oauthCookie('', 0));
  if (!stateRow) return fail('state_expired');
  try {
    const session = await oauthCodeToSession(req.query.code);
    const user = findOrCreateWechatUser({
      provider: WECHAT_OFFICIAL, openid: session.openid, unionid: session.unionid,
      appid: config.wechatOfficial.appId, refCode: stateRow.ref_code || '', source: 'wechat_h5',
    });
    getDb().prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(nowIso(), user.id);
    const ticket = createLoginTicket({ userId: user.id, redirect: stateRow.redirect || '/shop' });
    return res.redirect(302, `/#/auth/wechat?ticket=${encodeURIComponent(ticket)}`);
  } catch (error) {
    logAudit({ actorType: 'member', action: 'wechat_oauth_failed', detail: String(error.message || '').slice(0, 160), ip: clientIp(req) });
    return fail('wechat_auth_failed');
  }
}));

router.post('/auth/wechat/exchange', asyncHandler(async (req, res) => {
  const row = consumeLoginTicket(req.body?.ticket);
  if (!row) return res.status(401).json({ error: '微信登录凭证无效或已过期，请在微信中重新打开商城' });
  const user = findUserById(row.user_id);
  if (!user) return res.status(401).json({ error: '登录用户不存在' });
  getDb().prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(nowIso(), user.id);
  logAudit({ actorId: user.id, actorType: 'member', action: 'wechat_h5_login', detail: 'official account oauth', ip: clientIp(req) });
  return res.json({ token: signToken(user), user: presentUser(user), redirect: sanitizeRedirect(row.redirect || '/shop') });
}));

router.post('/auth/login', loginLimiter, asyncHandler(async (req, res) => {
  const { username, password } = req.body || {};
  const cleanName = safeText(username, 40);
  const db = getDb();
  const row = cleanName ? db.prepare('SELECT * FROM users WHERE username = ?').get(cleanName) : null;
  const ok = row && row.password_hash && typeof password === 'string' && await bcrypt.compare(password, row.password_hash);
  if (!ok) {
    logAudit({ actorId: row?.id || null, actorType: 'admin', action: 'login_failed', detail: `username=${cleanName.slice(0, 40)}`, ip: clientIp(req) });
    return res.status(401).json({ error: '账号或密码不正确' });
  }
  if (!['owner', 'admin', 'demo'].includes(row.role)) return res.status(403).json({ error: '该账号没有管理后台权限' });
  db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(nowIso(), row.id);
  logAudit({ actorId: row.id, actorType: 'admin', action: 'login_success', detail: 'admin console', ip: clientIp(req) });
  return res.json({ token: signToken(row), user: presentUser(findUserById(row.id)) });
}));

/**
 * 公开演示管理员只读入口：只对 role=demo 的账号签发令牌。
 * 该账号由平台显式创建（默认用户名 demo），所有写请求都会被 adminRequired 拒绝。
 */
router.post('/auth/demo-login', loginLimiter, asyncHandler(async (req, res) => {
  const db = getDb();
  const row = db.prepare("SELECT * FROM users WHERE username = 'demo' AND role = 'demo'").get();
  if (!row) return res.status(404).json({ error: '演示管理员账号尚未开通' });
  db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(nowIso(), row.id);
  logAudit({ actorId: row.id, actorType: 'admin', action: 'demo_admin_login', detail: 'readonly demo auto login', ip: clientIp(req) });
  return res.json({ token: signToken(row), user: presentUser(findUserById(row.id)), readonly: true });
}));

router.get('/auth/me', authRequired, (req, res) => {
  getDb().prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(nowIso(), req.user.id);
  res.json({ user: presentUser(findUserById(req.user.id)) });
});

router.patch('/auth/me', authRequired, (req, res) => {
  const name = safeText(req.body?.name, 24);
  if (!name) return res.status(400).json({ error: '昵称不能为空' });
  getDb().prepare('UPDATE users SET name = ?, last_seen_at = ? WHERE id = ?').run(name, nowIso(), req.user.id);
  getDb().prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(nowIso(), req.user.id);
  return res.json({ user: presentUser(findUserById(req.user.id)) });
});

router.post('/auth/bind-referral', authRequired, (req, res) => {
  const result = bindReferral(req.user.id, safeText(req.body?.refCode, 20));
  if (!result.ok) return res.status(400).json({ error: result.error, alreadyBound: Boolean(result.alreadyBound) });
  return res.json({ ok: true, user: presentUser(findUserById(req.user.id)), referrerId: result.referrerId });
});

router.post('/track/view', optionalAuth, (req, res) => {
  if (req.user) {
    getDb().prepare('INSERT INTO analytics_events (name, user_id, path, created_at) VALUES (?, ?, ?, ?)')
      .run('page_view', req.user.id, safeText(req.body?.path, 120) || '/', nowIso());
  }
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// 商品
// ---------------------------------------------------------------------------
router.get('/products', (req, res) => {
  const products = listProducts({
    category: safeText(req.query.category, 20), q: safeText(req.query.q, 40),
    sort: safeText(req.query.sort, 20) || 'default', limit: toInt(req.query.limit, 50),
  });
  const categories = categoriesWithCounts().map((item) => ({
    key: item.key, count: item.count,
    emoji: CATEGORY_PROFILES[item.key]?.emoji || '🛍️',
    tagline: CATEGORY_PROFILES[item.key]?.tagline || '',
  }));
  res.json({ products, categories, total: products.length });
});

router.get('/products/:id', (req, res) => {
  const product = getProductDetail(req.params.id);
  if (!product || product.status !== 'published') return res.status(404).json({ error: '商品不存在或已下架' });
  // 公开商品详情不能泄露成本价、AI 审核元数据等后台字段。
  const { costCents, aiMeta, ...publicProduct } = product;
  return res.json({ product: publicProduct });
});

// ---------------------------------------------------------------------------
// 优惠券
// ---------------------------------------------------------------------------
router.get('/coupons', authRequired, (req, res) => {
  res.json({ coupons: listUserCoupons(req.user.id) });
});

// ---------------------------------------------------------------------------
// 活动
// ---------------------------------------------------------------------------
router.get('/activities', optionalAuth, (req, res) => {
  res.json({ activities: listPublicActivities() });
});

router.get('/activities/:id/wheel.png', asyncHandler(async (req, res) => {
  const row = getDb().prepare('SELECT * FROM activities WHERE id = ?').get(Number(req.params.id));
  if (!row || row.type !== 'wheel') return res.status(404).json({ error: '转盘不存在' });
  const buffer = await getWheelPng(parseActivity(row));
  res.setHeader('Content-Type', 'image/png');
  res.setHeader('Cache-Control', 'public, max-age=300');
  return res.send(buffer);
}));

router.get('/activities/:id', authRequired, (req, res) => {
  const activity = getPublicActivity(req.params.id, req.user);
  if (!activity) return res.status(404).json({ error: '活动不存在、已结束或暂未开放' });
  return res.json({ activity });
});

router.post('/activities/:id/join', authRequired, (req, res, next) => {
  try {
    const result = joinActivity(req.params.id, req.user);
    logAudit({ actorId: req.user.id, actorType: 'member', action: 'activity_join', detail: `activity=${req.params.id} kind=${result?.result?.type || ''}` });
    res.json(result);
  } catch (error) { next(error); }
});

router.post('/activities/:id/referral/simulate', authRequired, (req, res, next) => {
  if (config.env !== 'test') return res.status(410).json({ error: '演示模拟接口已停用，请真实邀请好友参与' });
  try {
    const result = simulateReferral(req.params.id, req.user);
    logAudit({ actorId: req.user.id, actorType: 'member', action: 'referral_simulate', detail: `activity=${req.params.id}` });
    res.json(result);
  } catch (error) { next(error); }
});

// ---------------------------------------------------------------------------
// 微信支付（APIv3 JSAPI）
// ---------------------------------------------------------------------------
router.post('/payments/wechat/prepay', authRequired, asyncHandler(async (req, res) => {
  const orderId = toInt(req.body?.orderId, 0);
  const channel = String(req.body?.channel || '');
  if (!orderId) return res.status(400).json({ error: '缺少订单号' });
  if (!['mini', 'h5'].includes(channel)) return res.status(400).json({ error: '支付渠道必须为 mini 或 h5' });
  const result = await prepareWechatPayment({ orderId, userId: req.user.id, channel });
  logAudit({ actorId: req.user.id, actorType: 'member', action: 'wechat_pay_prepay', detail: `order=${orderId} channel=${channel}`, ip: clientIp(req) });
  return res.json(result);
}));

// 回调延迟兜底：主动向微信查询订单状态并同步结果（前端支付后轮询可调用）。
router.post('/payments/wechat/sync', authRequired, asyncHandler(async (req, res) => {
  const orderId = toInt(req.body?.orderId, 0);
  if (!orderId) return res.status(400).json({ error: '缺少订单号' });
  const result = await syncWechatPayment({ orderId, userId: req.user.id });
  return res.json(result);
}));

// 微信支付成功通知：验签、解密、核对金额/商户，事务内结算订单。
router.post('/payments/wechat/notify', async (req, res) => {
  try {
    const result = await handleWechatPayNotification({ headers: req.headers, rawBody: req.rawBody || '' });
    return res.status(200).json({ code: 'SUCCESS', message: '成功', handled: Boolean(result.ok) });
  } catch (error) {
    console.error('[wechat-pay] notify error:', error.message);
    const status = error.status && error.status < 500 ? error.status : 500;
    return res.status(status).json({ code: 'FAIL', message: error.message || '处理失败' });
  }
});

// ---------------------------------------------------------------------------
// 订单
// ---------------------------------------------------------------------------
router.post('/orders', authRequired, (req, res, next) => {
  try {
    const order = createOrder(req.user, req.body || {});
    res.status(201).json({ order });
  } catch (error) { next(error); }
});

// 仅供 NODE_ENV=test 的测试支付；其他环境一律不允许跳过微信支付。
router.post('/orders/:id/pay', authRequired, (req, res, next) => {
  if (config.env !== 'test') return res.status(410).json({ error: '模拟支付已移除，请使用微信支付' });
  try {
    const result = payOrder(req.params.id, req.user);
    logAudit({ actorId: req.user.id, actorType: 'member', action: 'order_paid_test', detail: `order=${req.params.id}` });
    res.json({ ...result, user: presentUser(result.user) });
  } catch (error) { next(error); }
});

router.get('/orders', authRequired, (req, res) => {
  res.json({ orders: listUserOrders(req.user.id, toInt(req.query.limit, 50)) });
});

router.get('/orders/:id', authRequired, (req, res) => {
  const order = getOrderForUser(req.params.id, req.user.id);
  if (!order) return res.status(404).json({ error: '订单不存在' });
  return res.json({ order });
});

// ---------------------------------------------------------------------------
// 小程序发布：扫码确认
// ---------------------------------------------------------------------------
router.get('/releases/preview', (req, res) => {
  const preview = publicReleasePreview(safeText(req.query.token, 200));
  if (!preview) return res.status(404).json({ error: '发布任务不存在或令牌无效' });
  return res.json({ release: preview });
});

router.post('/releases/confirm', authRequired, adminRequired, (req, res, next) => {
  try {
    const result = confirmRelease(safeText(req.body?.token, 200), req.user, requestBaseUrl(req));
    res.json(result);
  } catch (error) { next(error); }
});

export { shippingFeeFor };
export default router;
