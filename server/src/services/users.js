import { getDb } from '../db.js';
import { randomInviteCode } from '../utils/helpers.js';
import { nowIso } from '../utils/time.js';

export function presentUser(row, { includePrivate = false } = {}) {
  if (!row) return null;
  const data = {
    id: row.id,
    name: row.name,
    avatar: row.avatar || '',
    role: row.role,
    inviteCode: row.invite_code,
    points: row.points || 0,
    walletCents: row.wallet_cents || 0,
    referredBy: row.referred_by || null,
    firstPaidAt: row.first_paid_at || null,
    createdAt: row.created_at,
    username: row.username || undefined,
    phone: row.phone || undefined,
    source: row.source,
  };
  if (includePrivate) data.lastSeenAt = row.last_seen_at;
  return data;
}

export function generateUniqueInviteCode() {
  const db = getDb();
  for (let i = 0; i < 20; i += 1) {
    const code = randomInviteCode();
    if (!db.prepare('SELECT 1 FROM users WHERE invite_code = ?').get(code)) return code;
  }
  return `XJ${Date.now().toString(36).toUpperCase()}`;
}

export function findUserById(id) {
  return getDb().prepare('SELECT * FROM users WHERE id = ?').get(id) || null;
}

export function findUserByInviteCode(code) {
  return getDb().prepare('SELECT * FROM users WHERE invite_code = ?').get(String(code || '').trim().toUpperCase()) || null;
}

export function createGuest({ name = '', refCode = '', openid = null, source = 'guest' } = {}) {
  const db = getDb();
  let referrer = null;
  if (refCode) {
    referrer = findUserByInviteCode(refCode);
    // 只接受管理员/普通会员的邀请码；无效邀请码不阻断注册。
  }
  const safeName = String(name || '').trim().slice(0, 24) || `微信用户${Math.floor(1000 + Math.random() * 9000)}`;
  const inviteCode = generateUniqueInviteCode();
  const now = nowIso();
  try {
    const result = db.prepare(`
      INSERT INTO users (openid, name, role, invite_code, referred_by, source, created_at, last_seen_at)
      VALUES (?, ?, 'member', ?, ?, ?, ?, ?)
    `).run(openid, safeName, inviteCode, referrer?.id || null, source, now, now);
    return { user: findUserById(result.lastInsertRowid), referrer };
  } catch (error) {
    if (openid) {
      const existing = db.prepare('SELECT * FROM users WHERE openid = ?').get(openid);
      if (existing) return { user: existing, referrer };
    }
    throw error;
  }
}

export function bindReferral(userId, refCode) {
  const db = getDb();
  const user = findUserById(userId);
  if (!user) return { ok: false, error: '用户不存在' };
  const referrer = findUserByInviteCode(refCode);
  if (!referrer) return { ok: false, error: '邀请码不存在' };
  if (referrer.id === user.id) return { ok: false, error: '不能邀请自己' };
  if (user.referred_by) return { ok: false, error: '已绑定过邀请人', alreadyBound: true };
  if (user.first_paid_at) return { ok: false, error: '已完成首单的账号不能再绑定邀请关系' };
  if (user.role !== 'member') return { ok: false, error: '管理员账号不参与邀请活动' };
  db.prepare('UPDATE users SET referred_by = ? WHERE id = ?').run(referrer.id, user.id);
  return { ok: true, referrerId: referrer.id };
}
