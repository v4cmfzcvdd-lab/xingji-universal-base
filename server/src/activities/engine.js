import { getDb } from '../db.js';
import { parseJson } from '../utils/helpers.js';
import { dayRange, nowIso } from '../utils/time.js';
import {
  appError, availableSpins, dailyDrawCount, getReferralProgress, parseActivity, presentEvent,
  queueOverview, saveActivityConfig, settleReferralRewardsForUser,
} from './helpers.js';
import { activityPlugins, getPlugin } from './plugins/index.js';

export const ACTIVITY_STATUSES = ['active', 'paused', 'ended'];
const HEX = /^#[0-9a-fA-F]{6}$/;
const THEME_KEYS = ['primary', 'accent', 'soft', 'dark'];

export function listPlugins() {
  return activityPlugins.map((plugin) => ({
    type: plugin.type,
    name: plugin.name,
    emoji: plugin.emoji,
    description: plugin.description,
    defaultTheme: plugin.defaultTheme,
    defaultConfig: plugin.defaultConfig,
  }));
}

export function isWithinWindow(activity, now = new Date()) {
  const t = now.getTime();
  if (activity.startsAt && Date.parse(activity.startsAt) > t) return false;
  if (activity.endsAt && Date.parse(activity.endsAt) < t) return false;
  return true;
}

function pluginBrief(plugin) {
  return plugin ? {
    type: plugin.type, name: plugin.name, emoji: plugin.emoji, description: plugin.description,
  } : null;
}

export function activityStats(activityId) {
  const db = getDb();
  const { start, end } = dayRange();
  const total = db.prepare('SELECT COUNT(*) AS count FROM activity_events WHERE activity_id = ?').get(activityId).count;
  const unique = db.prepare('SELECT COUNT(DISTINCT user_id) AS count FROM activity_events WHERE activity_id = ?').get(activityId).count;
  const today = db.prepare('SELECT COUNT(*) AS count, COUNT(DISTINCT user_id) AS uniqueUsers FROM activity_events WHERE activity_id = ? AND created_at >= ? AND created_at < ?').get(activityId, start, end);
  return {
    totalParticipations: total,
    uniqueParticipants: unique,
    todayParticipations: today.count,
    todayParticipants: today.uniqueUsers,
  };
}

export function presentActivity(activity, { admin = false } = {}) {
  if (!activity) return null;
  const plugin = getPlugin(activity.type);
  let publicConfig = activity.config;
  if (!admin && activity.type === 'referral' && activity.config?.prizePublic === false) {
    publicConfig = { ...activity.config };
    delete publicConfig.drawPool;
    delete publicConfig.poolIncrementCents;
    delete publicConfig.poolCapCents;
  }
  const data = {
    id: activity.id,
    type: activity.type,
    name: activity.name,
    subtitle: activity.subtitle,
    emoji: activity.emoji,
    status: activity.status,
    config: publicConfig,
    theme: activity.theme,
    sort: activity.sort,
    startsAt: activity.startsAt,
    endsAt: activity.endsAt,
    createdAt: activity.createdAt,
    updatedAt: activity.updatedAt,
    plugin: pluginBrief(plugin),
  };
  if (admin) data.stats = activityStats(activity.id);
  return data;
}

export function listPublicActivities() {
  const rows = getDb().prepare("SELECT * FROM activities WHERE status = 'active' ORDER BY sort ASC, id ASC").all();
  const now = new Date();
  return rows.map(parseActivity).filter((activity) => isWithinWindow(activity, now)).map((activity) => presentActivity(activity));
}

export function listAllActivities() {
  const rows = getDb().prepare('SELECT * FROM activities ORDER BY sort ASC, id ASC').all();
  return rows.map(parseActivity).map((activity) => presentActivity(activity, { admin: true }));
}

export function getAdminActivity(id) {
  const row = getDb().prepare('SELECT * FROM activities WHERE id = ?').get(Number(id));
  if (!row) return null;
  return presentActivity(parseActivity(row), { admin: true });
}

export function getActivityView(id, user) {
  const row = getDb().prepare('SELECT * FROM activities WHERE id = ?').get(Number(id));
  if (!row) return null;
  const activity = parseActivity(row);
  const plugin = getPlugin(activity.type);
  if (!plugin) return null;
  if (activity.status !== 'active' || !isWithinWindow(activity)) return null;
  const base = presentActivity(activity);
  const db = getDb();
  const baseDailyLimit = (activity.type === 'wheel' || activity.type === 'lottery')
    ? Math.max(1, Number(activity.config.dailyLimit) || 1) : 0;
  const spins = availableSpins({ userId: user.id, activityId: activity.id, baseDailyLimit });
  const events = db.prepare('SELECT * FROM activity_events WHERE activity_id = ? AND user_id = ? ORDER BY id DESC LIMIT 12').all(activity.id, user.id).map(presentEvent);
  let queue = null;
  let referral = null;
  if (activity.type === 'queue') queue = queueOverview(activity.id, user.id);
  if (activity.type === 'referral') referral = getReferralProgress(user.id, activity.id);
  return {
    ...base,
    state: {
      ...spins,
      dailyLimitExhausted: spins.availableSpins <= 0,
      queue,
      referral,
    },
    myEvents: events,
    wheelImageUrl: activity.type === 'wheel' ? `/api/activities/${activity.id}/wheel.png?v=${encodeURIComponent(activity.updatedAt || '')}` : null,
    refreshPath: `/api/activities/${activity.id}`,
  };
}

/**
 * 公共活动详情访问：只在活动进行中且未过期时返回；否则返回 null。
 */
export function getPublicActivity(id, user) {
  return getActivityView(id, user);
}

export function joinActivity(id, user) {
  const db = getDb();
  const row = db.prepare('SELECT * FROM activities WHERE id = ?').get(Number(id));
  if (!row) throw appError('活动不存在', 404, 'NOT_FOUND');
  const activity = parseActivity(row);
  const plugin = getPlugin(activity.type);
  if (!plugin) throw appError('活动类型暂不支持', 400);
  if (activity.status !== 'active') throw appError('活动暂未开放', 400, 'INACTIVE');
  if (!isWithinWindow(activity)) throw appError('活动不在进行时间内', 400, 'OUT_OF_WINDOW');

  const run = db.transaction(() => {
    const freshUser = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
    if (!freshUser) throw appError('用户不存在', 404);
    const dailyUsed = dailyDrawCount(user.id, activity.id);
    const ctx = { db, user: freshUser, activity, dailyUsed, now: new Date() };
    const joinResult = plugin.join(ctx);
    let eventId = null;
    if (!joinResult.noEvent) {
      const inserted = db.prepare(`
        INSERT INTO activity_events (activity_id, user_id, kind, result, created_at) VALUES (?, ?, ?, ?, ?)
      `).run(activity.id, user.id, joinResult.kind || 'join', JSON.stringify(joinResult.result || {}), nowIso());
      eventId = inserted.lastInsertRowid;
    }
    return { result: joinResult.result, eventId };
  });

  let outcome;
  try {
    outcome = run();
  } catch (error) {
    if (error?.code === 'SQLITE_CONSTRAINT_UNIQUE' || /UNIQUE constraint failed/.test(error?.message || '')) {
      throw appError('操作过于频繁，请稍后再试', 409);
    }
    throw error;
  }
  const view = getActivityView(activity.id, user);
  const freshUser = db.prepare('SELECT points, wallet_cents FROM users WHERE id = ?').get(user.id);
  return { ok: true, ...outcome, activity: view, user: { points: freshUser?.points || 0, walletCents: freshUser?.wallet_cents || 0 } };
}

export function simulateReferral(id, user) {
  const db = getDb();
  const row = db.prepare('SELECT * FROM activities WHERE id = ?').get(Number(id));
  if (!row) throw appError('活动不存在', 404, 'NOT_FOUND');
  const activity = parseActivity(row);
  const plugin = getPlugin(activity.type);
  if (!plugin || activity.type !== 'referral' || !plugin.simulateFriend) throw appError('该活动不支持体验模拟', 400);
  if (activity.status !== 'active') throw appError('活动暂未开放', 400);
  const run = db.transaction(() => plugin.simulateFriend({ user: db.prepare('SELECT * FROM users WHERE id = ?').get(user.id), activity }));
  const outcome = run();
  return { ok: true, ...outcome, activity: getActivityView(activity.id, user) };
}

function sanitizeDates(payload, existing = {}) {
  const result = {};
  if (payload.startsAt !== undefined) {
    if (!payload.startsAt) result.starts_at = null;
    else {
      const d = new Date(payload.startsAt);
      if (Number.isNaN(d.getTime())) throw appError('开始时间格式不正确');
      result.starts_at = d.toISOString();
    }
  } else if (existing.startsAt) result.starts_at = existing.startsAt;
  if (payload.endsAt !== undefined) {
    if (!payload.endsAt) result.ends_at = null;
    else {
      const d = new Date(payload.endsAt);
      if (Number.isNaN(d.getTime())) throw appError('结束时间格式不正确');
      result.ends_at = d.toISOString();
    }
  } else if (existing.endsAt) result.ends_at = existing.endsAt;
  if (result.starts_at && result.ends_at && Date.parse(result.ends_at) <= Date.parse(result.starts_at)) {
    throw appError('结束时间必须晚于开始时间');
  }
  return result;
}

function sanitizeTheme(rawTheme, fallback = {}) {
  const theme = { ...fallback };
  if (rawTheme && typeof rawTheme === 'object') {
    for (const key of THEME_KEYS) {
      if (HEX.test(rawTheme[key] || '')) theme[key] = rawTheme[key];
    }
  }
  for (const key of THEME_KEYS) {
    if (!HEX.test(theme[key] || '')) theme[key] = '#FF6B4A';
  }
  return theme;
}

function sanitizeStatus(value, fallback = 'paused') {
  return ACTIVITY_STATUSES.includes(value) ? value : fallback;
}

export function createActivity(payload = {}) {
  const db = getDb();
  const plugin = getPlugin(payload.type);
  if (!plugin) throw appError('未知的活动类型');
  const name = String(payload.name || plugin.name).trim().slice(0, 60);
  if (!name) throw appError('活动名称不能为空');
  const config = plugin.validateConfig(payload.config || plugin.defaultConfig);
  if (!Array.isArray(config.rules)) config.rules = [];
  if (!Array.isArray(plugin.defaultConfig.rules) || config.rules.length === 0) config.rules = plugin.defaultConfig.rules || [];
  const dates = sanitizeDates(payload);
  const theme = sanitizeTheme(payload.theme, plugin.defaultTheme);
  const sort = Number.isFinite(Number(payload.sort)) ? Math.floor(Number(payload.sort)) : 100;
  const now = nowIso();
  const result = db.prepare(`
    INSERT INTO activities (type, name, subtitle, emoji, status, config, sort, theme, starts_at, ends_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    plugin.type, name, String(payload.subtitle || '').trim().slice(0, 120) || `全新玩法 · ${plugin.name}`,
    String(payload.emoji || plugin.emoji).slice(0, 8), sanitizeStatus(payload.status, 'paused'),
    JSON.stringify(config), sort, JSON.stringify(theme), dates.starts_at || null, dates.ends_at || null, now, now,
  );
  return getAdminActivity(result.lastInsertRowid);
}

export function updateActivity(id, payload = {}) {
  const db = getDb();
  const row = db.prepare('SELECT * FROM activities WHERE id = ?').get(Number(id));
  if (!row) return null;
  const existing = parseActivity(row);
  const plugin = getPlugin(existing.type);
  if (payload.type && payload.type !== existing.type) throw appError('活动创建后不可更改类型');
  const fields = [];
  const values = [];
  const set = (column, value) => { fields.push(`${column} = ?`); values.push(value); };

  if (payload.name !== undefined) {
    const name = String(payload.name).trim().slice(0, 60);
    if (!name) throw appError('活动名称不能为空');
    set('name', name);
  }
  if (payload.subtitle !== undefined) set('subtitle', String(payload.subtitle || '').trim().slice(0, 120));
  if (payload.emoji !== undefined) set('emoji', String(payload.emoji || '🎁').slice(0, 8));
  if (payload.status !== undefined) set('status', sanitizeStatus(payload.status, existing.status));
  if (payload.sort !== undefined) set('sort', Number.isFinite(Number(payload.sort)) ? Math.floor(Number(payload.sort)) : existing.sort);
  if (payload.config !== undefined) {
    let config = plugin.validateConfig(payload.config);
    if (config.rules.length === 0) config.rules = existing.config.rules || plugin.defaultConfig.rules || [];
    set('config', JSON.stringify(config));
  }
  if (payload.theme !== undefined) set('theme', JSON.stringify(sanitizeTheme(payload.theme, existing.theme)));
  const dates = sanitizeDates(payload, existing);
  if (dates.starts_at !== undefined) set('starts_at', dates.starts_at);
  if (dates.ends_at !== undefined) set('ends_at', dates.ends_at);
  if (!fields.length) return getAdminActivity(id);
  set('updated_at', nowIso());
  values.push(Number(id));
  db.prepare(`UPDATE activities SET ${fields.join(', ')} WHERE id = ?`).run(...values);
  return getAdminActivity(id);
}

export function advanceQueueForActivity(id) {
  const db = getDb();
  const row = db.prepare('SELECT * FROM activities WHERE id = ?').get(Number(id));
  if (!row) throw appError('活动不存在', 404);
  const activity = parseActivity(row);
  if (activity.type !== 'queue') throw appError('只有排队活动支持叫号', 400);
  const plugin = getPlugin('queue');
  const result = plugin.adminAdvance(activity.id);
  return { ok: true, ...result, activity: getAdminActivity(activity.id) };
}

export function retryReferralSettlement(userId) {
  return settleReferralRewardsForUser(userId);
}

export { parseActivity, saveActivityConfig };
