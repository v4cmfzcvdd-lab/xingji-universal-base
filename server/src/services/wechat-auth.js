import { config } from '../config.js';
import { getDb } from '../db.js';
import { createGuest, findUserById } from './users.js';
import { randomToken, sha256 } from '../utils/helpers.js';
import { nowIso } from '../utils/time.js';

const WECHAT_API = 'https://api.weixin.qq.com';
export const WECHAT_MINI = 'wechat_mini';
export const WECHAT_OFFICIAL = 'wechat_official';

function authError(message, status = 401) {
  return Object.assign(new Error(message), { status });
}

export function miniLoginConfigured() {
  return Boolean(config.wechat.appId && config.wechat.appSecret);
}

export function oauthLoginConfigured() {
  return Boolean(config.wechatOfficial.appId && config.wechatOfficial.appSecret);
}

async function wechatJson(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw authError(`微信接口请求失败（${response.status}）`, 502);
  return payload || {};
}

/** 小程序 wx.login code → openid（jscode2session）。 */
export async function miniCodeToSession(code) {
  if (!miniLoginConfigured()) throw authError('微信小程序登录未配置：请在后台系统设置填写小程序 AppID / AppSecret', 503);
  const cleanCode = String(code || '').trim();
  if (!cleanCode) throw authError('缺少微信登录 code', 400);
  const url = `${WECHAT_API}/sns/jscode2session?appid=${encodeURIComponent(config.wechat.appId)}&secret=${encodeURIComponent(config.wechat.appSecret)}&js_code=${encodeURIComponent(cleanCode)}&grant_type=authorization_code`;
  const payload = await wechatJson(url);
  if (payload.errcode || !payload.openid) throw authError(`微信登录失败：${payload.errmsg || '未返回 openid'}`, 401);
  return { openid: payload.openid, unionid: payload.unionid || null };
}

/** 公众号网页授权 code → openid。 */
export async function oauthCodeToSession(code) {
  if (!oauthLoginConfigured()) throw authError('微信公众号登录未配置：请在后台系统设置填写公众号 AppID / AppSecret', 503);
  const cleanCode = String(code || '').trim();
  if (!cleanCode) throw authError('缺少微信授权 code', 400);
  const url = `${WECHAT_API}/sns/oauth2/access_token?appid=${encodeURIComponent(config.wechatOfficial.appId)}&secret=${encodeURIComponent(config.wechatOfficial.appSecret)}&code=${encodeURIComponent(cleanCode)}&grant_type=authorization_code`;
  const payload = await wechatJson(url);
  if (payload.errcode || !payload.openid) throw authError(`微信授权失败：${payload.errmsg || '未返回 openid'}`, 401);
  return { openid: payload.openid, unionid: payload.unionid || null, scope: payload.scope || 'snsapi_base' };
}

function placeholderName() {
  return `微信用户${1000 + Math.floor(Math.random() * 9000)}`;
}

/**
 * 根据微信身份查找/创建会员。同一用户在小程序和公众号下 openid 不同，
 * 通过 unionid（如已绑定微信开放平台）关联到同一账号。
 */
export function findOrCreateWechatUser({ provider, openid, unionid = null, appid = null, refCode = '', source = 'wechat' }) {
  const db = getDb();
  const now = nowIso();
  const existing = db.prepare('SELECT * FROM wechat_identities WHERE provider = ? AND openid = ?').get(provider, openid);
  if (existing) {
    db.prepare('UPDATE wechat_identities SET last_seen_at = ?, unionid = COALESCE(?, unionid) WHERE id = ?').run(now, unionid || null, existing.id);
    return findUserById(existing.user_id);
  }

  let userId = null;
  if (unionid) {
    const linked = db.prepare('SELECT user_id FROM wechat_identities WHERE unionid = ? ORDER BY id ASC LIMIT 1').get(unionid);
    if (linked) userId = linked.user_id;
  }
  if (!userId && provider === WECHAT_MINI) {
    // 兼容旧版本仅保存在 users.openid 的小程序用户
    const legacy = db.prepare('SELECT id FROM users WHERE openid = ?').get(openid);
    if (legacy) userId = legacy.id;
  }
  if (!userId) {
    const created = createGuest({
      name: placeholderName(), refCode, openid: provider === WECHAT_MINI ? openid : null,
      source: provider === WECHAT_MINI ? 'wechat_miniprogram' : 'wechat_h5',
    });
    userId = created.user.id;
  }
  db.prepare(`
    INSERT OR IGNORE INTO wechat_identities (user_id, provider, appid, openid, unionid, created_at, last_seen_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(userId, provider, appid || null, openid, unionid || null, now, now);
  const finalIdentity = db.prepare('SELECT * FROM wechat_identities WHERE provider = ? AND openid = ?').get(provider, openid);
  return findUserById(finalIdentity?.user_id || userId);
}

// ---------------------------------------------------------------------------
// 公众号 OAuth state 与 H5 登录 ticket
// ---------------------------------------------------------------------------
export function createOAuthState({ redirect = '/', refCode = '' } = {}) {
  const db = getDb();
  const state = randomToken(24);
  const now = nowIso();
  db.prepare('DELETE FROM oauth_states WHERE expires_at < ?').run(now);
  db.prepare('INSERT INTO oauth_states (state_hash, redirect, ref_code, created_at, expires_at) VALUES (?, ?, ?, ?, ?)')
    .run(sha256(state), String(redirect || '/').slice(0, 500), String(refCode || '').slice(0, 20) || null, now, new Date(Date.now() + 10 * 60 * 1000).toISOString());
  return state;
}

export function consumeOAuthState(state) {
  const token = String(state || '').trim();
  if (!token) return null;
  const db = getDb();
  const hash = sha256(token);
  const row = db.prepare('SELECT * FROM oauth_states WHERE state_hash = ?').get(hash);
  if (!row) return null;
  db.prepare('DELETE FROM oauth_states WHERE state_hash = ?').run(hash);
  if (row.expires_at < nowIso()) return null;
  return row;
}

export function createLoginTicket({ userId, redirect = '/' } = {}) {
  const db = getDb();
  const ticket = randomToken(24);
  const now = nowIso();
  db.prepare('DELETE FROM login_tickets WHERE expires_at < ?').run(now);
  db.prepare('INSERT INTO login_tickets (ticket_hash, user_id, redirect, created_at, expires_at) VALUES (?, ?, ?, ?, ?)')
    .run(sha256(ticket), userId, String(redirect || '/').slice(0, 500), now, new Date(Date.now() + 5 * 60 * 1000).toISOString());
  return ticket;
}

export function consumeLoginTicket(ticket) {
  const token = String(ticket || '').trim();
  if (!token) return null;
  const db = getDb();
  const hash = sha256(token);
  const row = db.prepare('SELECT * FROM login_tickets WHERE ticket_hash = ?').get(hash);
  if (!row) return null;
  db.prepare('DELETE FROM login_tickets WHERE ticket_hash = ?').run(hash);
  if (row.expires_at < nowIso()) return null;
  return row;
}

export function buildOAuthAuthorizeUrl({ redirectUri, state }) {
  const params = new URLSearchParams({
    appid: config.wechatOfficial.appId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'snsapi_base',
    state,
  });
  return `https://open.weixin.qq.com/connect/oauth2/authorize?${params.toString()}#wechat_redirect`;
}

/** 仅允许本站 HashRouter 内部路径，防止开放重定向。 */
export function sanitizeRedirect(redirect) {
  const value = String(redirect || '/shop');
  if (!value.startsWith('/') || value.startsWith('//') || value.startsWith('/admin') || value.startsWith('/release-confirm') || value.startsWith('/auth/wechat')) return '/shop';
  return value;
}
