import crypto from 'node:crypto';
import { config } from '../config.js';
import { getDb } from '../db.js';
import { issueCoupon } from '../services/coupons.js';
import { findUserById, presentUser } from '../services/users.js';
import { dayKey, dayRange, nowIso } from '../utils/time.js';
import { parseJson, truncate } from '../utils/helpers.js';

export function appError(message, status = 400, code = undefined) {
  return Object.assign(new Error(message), { status, code });
}

export function parseActivity(row) {
  if (!row) return null;
  return {
    id: row.id,
    type: row.type,
    name: row.name,
    subtitle: row.subtitle || '',
    emoji: row.emoji || '🎁',
    status: row.status,
    config: parseJson(row.config, {}) || {},
    theme: parseJson(row.theme, {}) || {},
    sort: row.sort,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function saveActivityConfig(activityId, config) {
  getDb().prepare('UPDATE activities SET config = ?, updated_at = ? WHERE id = ?')
    .run(JSON.stringify(config), nowIso(), activityId);
}

export function getActivityRow(id) {
  return getDb().prepare('SELECT * FROM activities WHERE id = ?').get(Number(id)) || null;
}

export function dailyDrawCount(userId, activityId) {
  const { start, end } = dayRange();
  const row = getDb().prepare(`
    SELECT COUNT(*) AS count FROM activity_events
    WHERE user_id = ? AND activity_id = ? AND kind = 'draw' AND created_at >= ? AND created_at < ?
  `).get(userId, activityId, start, end);
  return row?.count || 0;
}

export function getBonusBalance(userId, activityId) {
  const row = getDb().prepare('SELECT balance FROM user_spins WHERE user_id = ? AND activity_id = ?').get(userId, activityId);
  return row?.balance || 0;
}

export function addBonusSpins(userId, activityId, amount) {
  const add = Math.max(0, Math.floor(Number(amount) || 0));
  if (!add) return getBonusBalance(userId, activityId);
  getDb().prepare(`
    INSERT INTO user_spins (user_id, activity_id, balance, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(user_id, activity_id) DO UPDATE SET balance = balance + excluded.balance, updated_at = excluded.updated_at
  `).run(userId, activityId, add, nowIso());
  return getBonusBalance(userId, activityId);
}

export function availableSpins({ userId, activityId, baseDailyLimit = 1 }) {
  const used = dailyDrawCount(userId, activityId);
  const bonus = getBonusBalance(userId, activityId);
  return {
    dailyUsed: used,
    bonusSpins: bonus,
    freeSpins: Math.max(0, baseDailyLimit - used),
    availableSpins: Math.max(0, baseDailyLimit - used) + bonus,
    baseDailyLimit,
  };
}

function deductBonusSpin(userId, activityId) {
  const bal = getBonusBalance(userId, activityId);
  if (bal <= 0) throw appError('抽奖次数不足', 400, 'NO_SPINS');
  getDb().prepare('UPDATE user_spins SET balance = balance - 1, updated_at = ? WHERE user_id = ? AND activity_id = ?')
    .run(nowIso(), userId, activityId);
}

export function pickPrize(prizes, seedText = '') {
  const eligible = (prizes || [])
    .map((prize, index) => ({ prize, index }))
    .filter(({ prize }) => prize && Number(prize.weight) > 0 && (Number(prize.stock) === -1 || Number(prize.stock) > 0));
  if (!eligible.length) throw appError('奖品库存不足，请稍后再试', 409, 'NO_PRIZE');
  const totalWeight = eligible.reduce((sum, item) => sum + Math.max(1, Math.floor(Number(item.prize.weight) || 0)), 0);
  // 使用密码学随机数，避免 Math.random 的可预测性。
  let ticket = crypto.randomInt(0, totalWeight);
  for (const item of eligible) {
    ticket -= Math.max(1, Math.floor(Number(item.prize.weight) || 0));
    if (ticket < 0) return item;
  }
  return eligible[eligible.length - 1];
}

/**
 * 发放奖品并返回面向用户的描述。
 */
export function awardPrize({ user, activityId, prize, source = 'activity', activityName = '' }) {
  const now = nowIso();
  const db = getDb();
  const base = {
    prizeId: prize.id,
    prizeName: prize.name,
    emoji: prize.emoji || '🎁',
    type: prize.type,
    value: Number(prize.value) || 0,
    title: prize.name,
  };
  try {
    if (prize.type === 'points') {
      const value = Math.max(0, Math.floor(Number(prize.value) || 0));
      db.prepare('UPDATE users SET points = points + ? WHERE id = ?').run(value, user.id);
      return { ...base, delivered: true, label: `${value} 积分`, message: `恭喜获得 ${value} 积分，已存入你的账户。` };
    }
    if (prize.type === 'coupon') {
      const amount = Math.max(0, Math.floor(Number(prize.value) || 0));
      const coupon = issueCoupon({
        userId: user.id, title: prize.name, kind: 'amount', amountCents: amount,
        source: `${source}:${activityId}`, validDays: 30,
      });
      return { ...base, delivered: true, label: prize.name, couponId: coupon.id, message: `恭喜获得「${prize.name}」，已放入你的券包，30 天内有效。` };
    }
    if (prize.type === 'coupon_percent') {
      const percent = Math.max(1, Math.min(99, Math.floor(Number(prize.value) || 90)));
      const coupon = issueCoupon({
        userId: user.id, title: prize.name, kind: 'percent', discountPercent: percent,
        source: `${source}:${activityId}`, validDays: 30,
      });
      return { ...base, delivered: true, label: prize.name, couponId: coupon.id, message: `恭喜获得「${prize.name}」，已放入你的券包，30 天内有效。` };
    }
    if (prize.type === 'free_shipping') {
      const coupon = issueCoupon({
        userId: user.id, title: prize.name, kind: 'free_shipping',
        source: `${source}:${activityId}`, validDays: 30,
      });
      return { ...base, delivered: true, label: prize.name, couponId: coupon.id, message: `恭喜获得「${prize.name}」，已放入你的券包。` };
    }
    if (prize.type === 'physical') {
      db.prepare(`
        INSERT INTO notifications (channel, recipient, kind, title, content, status, created_at)
        VALUES ('admin', NULL, 'prize_claim', '实物奖品待发货', ?, 'pending', ?)
      `).run(
        `用户 ${user.name}（ID ${user.id}）在「${activityName || '活动'}」中抽中实物奖品「${prize.name}」，请及时联系中奖用户安排寄出。`,
        now,
      );
      return { ...base, delivered: true, pendingShipment: true, label: prize.name, message: `恭喜抽中「${prize.name}」！中奖信息已登记，客服将在 7 个工作日内联系你安排寄出。` };
    }
    return { ...base, delivered: false, label: prize.name, message: '谢谢参与，这次的幸运值正在蓄力，下次再来试试吧～' };
  } catch (error) {
    // 发奖在事务内执行：必须抛出，让扣库存 / 扣抽奖次数一起回滚，避免“次数没了、奖也没到账”。
    console.error('[activities] 奖品发放失败，事务回滚：', error);
    throw appError('奖品发放失败，请稍后重试', 500, 'PRIZE_FAILED');
  }
}

/**
 * 从奖池抽奖：检查次数、抽取奖品、扣减库存、发放奖励、消费抽奖机会。
 * 必须在事务中调用。
 */
export function drawFromPool({
  user, activityId, activityName = '', config, prizes, dailyUsed, baseDailyLimit = 1, source = 'activity',
}) {
  const bonusBalance = getBonusBalance(user.id, activityId);
  const freeLeft = Math.max(0, baseDailyLimit - dailyUsed);
  if (freeLeft + bonusBalance <= 0) throw appError('今日抽奖次数已用完，明天再来吧', 400, 'NO_SPINS');
  const { prize, index: prizeIndex } = pickPrize(prizes, `${user.id}:${activityId}`);
  const useBonus = freeLeft <= 0;
  if (useBonus) deductBonusSpin(user.id, activityId);
  if (Number(prize.stock) >= 0) {
    prize.stock = Math.max(0, Number(prize.stock) - 1);
    saveActivityConfig(activityId, config);
  }
  const reward = awardPrize({ user, activityId, prize, source, activityName });
  return {
    prize: {
      id: prize.id, name: prize.name, emoji: prize.emoji || '🎁', type: prize.type,
      value: Number(prize.value) || 0, shortName: prize.shortName || prize.name,
    },
    prizeIndex,
    reward,
    usedBonusSpin: useBonus,
  };
}

export function listQualifiedReferrals(userId) {
  return getDb().prepare(`
    SELECT id, name, created_at, first_paid_at FROM users
    WHERE referred_by = ? AND first_paid_at IS NOT NULL
    ORDER BY first_paid_at ASC
  `).all(userId);
}

export function listInvitedFriends(userId, limit = 50) {
  return getDb().prepare(`
    SELECT id, name, created_at, first_paid_at FROM users
    WHERE referred_by = ? ORDER BY created_at DESC LIMIT ?
  `).all(userId, limit).map((row) => ({
    id: row.id,
    name: row.name,
    joinedAt: row.created_at,
    qualified: Boolean(row.first_paid_at),
    qualifiedAt: row.first_paid_at,
  }));
}

function referralQualifyingProductIds(configValue = {}) {
  const raw = Array.isArray(configValue.qualifyingProductIds) ? configValue.qualifyingProductIds : [];
  return [...new Set(raw.map((id) => Math.floor(Number(id))).filter((id) => Number.isFinite(id) && id > 0))];
}

/** 找出用户最早一笔包含指定商品的已支付订单，并计算可返还的指定商品小计（不超过订单实付）。 */
function findQualifyingPurchase(userId, productIds) {
  if (!productIds.length) return null;
  const rows = getDb().prepare(`
    SELECT id, total_cents, paid_at, items FROM orders
    WHERE user_id = ? AND status = 'paid' AND paid_at IS NOT NULL
    ORDER BY paid_at ASC, id ASC
  `).all(userId);
  for (const row of rows) {
    const items = parseJson(row.items, []) || [];
    const eligibleSubtotal = items.reduce((sum, item) => {
      if (!item || !productIds.includes(Number(item.productId))) return sum;
      return sum + Math.max(0, Number(item.priceCents) || 0) * Math.max(0, Number(item.qty) || 0);
    }, 0);
    if (eligibleSubtotal > 0) {
      return {
        orderId: row.id, paidAt: row.paid_at,
        amountCents: Math.max(0, Math.min(Number(row.total_cents) || 0, eligibleSubtotal)),
      };
    }
  }
  return null;
}

/** 累计已支付金额达到门槛的最早一笔订单（按支付时间顺序累计实付）。 */
function findCumulativeThresholdOrder(userId, thresholdCents) {
  if (!(thresholdCents > 0)) return null;
  const rows = getDb().prepare(`
    SELECT id, total_cents, paid_at FROM orders
    WHERE user_id = ? AND status = 'paid' AND paid_at IS NOT NULL
    ORDER BY paid_at ASC, id ASC
  `).all(userId);
  let running = 0;
  for (const row of rows) {
    running += Math.max(0, Number(row.total_cents) || 0);
    if (running >= thresholdCents) return { orderId: row.id, paidAt: row.paid_at, amountCents: running };
  }
  return null;
}

/**
 * 推荐参与资格（两个条件均可独立配置）：
 *   - requireDesignatedProduct=true 时必须购买活动指定商品；
 *   - minCumulativePaidCents>0 时，用户在本商城全部「已支付」订单累计实付金额必须达到该门槛。
 * 默认两者同时生效（购买指定商品 + 累计实付满 500 元）。至少启用一个条件。
 * 推荐过程中不退款、不退货；只认 paid 订单，退款/售后的订单不计入资格。
 */
export function ensureReferralQualification(userId, activity) {
  const db = getDb();
  const existing = db.prepare('SELECT * FROM referral_qualifications WHERE activity_id = ? AND user_id = ?').get(activity.id, userId);
  if (existing) return existing;
  const configValue = activity.config || {};
  const requireProduct = configValue.requireDesignatedProduct !== false;
  const minCumulativePaidCents = Math.max(0, Math.floor(Number(configValue.minCumulativePaidCents ?? 50000) || 0));
  if (!requireProduct && minCumulativePaidCents <= 0) return null;
  const found = requireProduct ? findQualifyingPurchase(userId, referralQualifyingProductIds(configValue)) : null;
  if (requireProduct && !found) return null;
  const thresholdOrder = minCumulativePaidCents > 0 ? findCumulativeThresholdOrder(userId, minCumulativePaidCents) : null;
  if (minCumulativePaidCents > 0 && !thresholdOrder) return null;
  let qualifyingOrderId;
  let qualifyingAmountCents;
  let qualifiedAt;
  if (requireProduct) {
    qualifyingOrderId = found.orderId;
    qualifyingAmountCents = found.amountCents;
    qualifiedAt = found.paidAt;
    if (thresholdOrder) {
      const foundTime = new Date(found.paidAt).getTime();
      const thresholdTime = new Date(thresholdOrder.paidAt).getTime();
      if (thresholdTime > foundTime) qualifiedAt = thresholdOrder.paidAt;
    }
  } else {
    qualifyingOrderId = thresholdOrder.orderId;
    qualifyingAmountCents = thresholdOrder.amountCents;
    qualifiedAt = thresholdOrder.paidAt;
  }
  const now = nowIso();
  db.prepare(`
    INSERT OR IGNORE INTO referral_qualifications
      (activity_id, user_id, qualifying_order_id, qualifying_amount_cents, qualified_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(activity.id, userId, qualifyingOrderId, qualifyingAmountCents, qualifiedAt || now, now);
  return db.prepare('SELECT * FROM referral_qualifications WHERE activity_id = ? AND user_id = ?').get(activity.id, userId) || null;
}

function syncReferredReferralQualifications(inviterId, activity) {
  const db = getDb();
  const referred = db.prepare('SELECT id FROM users WHERE referred_by = ?').all(inviterId);
  for (const friend of referred) ensureReferralQualification(friend.id, activity);
}

/**
 * 统计成功推荐人数：被邀请人必须已购买指定商品，并且购买时间不早于邀请人获得推荐资格的时间。
 * 只有购买资格之后产生的成功推荐才计入。退款/未支付订单不会产生 referral_qualifications。
 */
function countQualifiedReferrals(inviterId, activityId, inviterQualifiedAt) {
  return getDb().prepare(`
    SELECT COUNT(DISTINCT q.user_id) AS count
    FROM referral_qualifications q
    JOIN users u ON u.id = q.user_id
    JOIN orders o ON o.id = q.qualifying_order_id AND o.status = 'paid'
    WHERE q.activity_id = ? AND u.referred_by = ? AND q.user_id != ? AND q.qualified_at >= ?
  `).get(activityId, inviterId, inviterId, inviterQualifiedAt).count;
}

/**
 * 推三返一结算：
 *  1) 购买指定商品 → 获得推荐资格；
 *  2) 成功推荐 requiredInvites 位好友购买指定商品（购买时间晚于邀请人获得资格）→ 一次性返还；
 *  3) 返还完成后才获得满额抽奖资格；不再赠送/消耗额外抽奖次数。
 * 幂等：referral_rewards(activity,user,cycle=1) 唯一；qualification.rewarded_at 防重复。
 */
function defaultRewardTiers(required) {
  if (required === 3) return [20, 30, 50].map((percent) => ({ rewardType: 'percent', rewardPercent: percent, fixedRewardCents: 0 }));
  const base = Math.floor(100 / required);
  const remainder = 100 - base * required;
  return Array.from({ length: required }, (_, i) => ({ rewardType: 'percent', rewardPercent: base + (i === required - 1 ? remainder : 0), fixedRewardCents: 0 }));
}

function normalizeRewardTiers(configValue = {}, required = 3) {
  const raw = Array.isArray(configValue.rewardTiers) ? configValue.rewardTiers : [];
  if (!raw.length) return defaultRewardTiers(required);
  const defaults = defaultRewardTiers(required);
  return Array.from({ length: required }, (_, i) => {
    const tier = raw[i] && typeof raw[i] === 'object' ? raw[i] : defaults[i];
    const rewardType = tier.rewardType === 'fixed' ? 'fixed' : 'percent';
    const rewardPercent = Math.min(100, Math.max(0, Math.floor(Number(tier.rewardPercent) || 0)));
    const fixedRewardCents = Math.max(0, Math.floor(Number(tier.fixedRewardCents) || 0));
    if (rewardType === 'fixed' && fixedRewardCents <= 0) return defaults[i];
    if (rewardType === 'percent' && rewardPercent <= 0) return defaults[i];
    return { rewardType, rewardPercent: rewardType === 'percent' ? rewardPercent : 0, fixedRewardCents: rewardType === 'fixed' ? fixedRewardCents : 0 };
  });
}

function tierRewardAmount(tier, qualifyingAmountCents) {
  if (tier.rewardType === 'fixed') return Math.max(0, Math.floor(Number(tier.fixedRewardCents) || 0));
  return Math.round((Number(qualifyingAmountCents) || 0) * Math.min(100, Math.max(0, Number(tier.rewardPercent) || 0)) / 100);
}

const REFERRAL_LOTTERY_DELAY_MS = 24 * 60 * 60 * 1000;

function referralRoundThreshold(activity) {
  return Math.max(1, Math.floor(Number(activity?.config?.drawThreshold) || 500));
}

function countReferralRoundParticipants(activityId, roundNo) {
  return getDb().prepare(`
    SELECT COUNT(*) AS count FROM referral_qualifications
    WHERE activity_id = ? AND lottery_round = ? AND lottery_eligible_at IS NOT NULL
  `).get(activityId, roundNo).count;
}

function createReferralLotteryRound(activityId, roundNo) {
  const db = getDb();
  const ts = nowIso();
  db.prepare(`
    INSERT INTO referral_lottery_rounds (activity_id, round_no, created_at, updated_at)
    VALUES (?, ?, ?, ?)
  `).run(activityId, roundNo, ts, ts);
  return db.prepare('SELECT * FROM referral_lottery_rounds WHERE activity_id = ? AND round_no = ?').get(activityId, roundNo);
}

function startReferralLotteryCountdownIfNeeded(activity, round) {
  if (!round || round.threshold_reached_at) return round;
  const threshold = referralRoundThreshold(activity);
  const participants = countReferralRoundParticipants(activity.id, round.round_no);
  if (participants < threshold) return round;
  const reachedAt = nowIso();
  const drawAt = new Date(Date.now() + REFERRAL_LOTTERY_DELAY_MS).toISOString();
  getDb().prepare(`
    UPDATE referral_lottery_rounds
    SET threshold_reached_at = ?, draw_at = ?, updated_at = ?
    WHERE id = ? AND threshold_reached_at IS NULL
  `).run(reachedAt, drawAt, reachedAt, round.id);
  return getDb().prepare('SELECT * FROM referral_lottery_rounds WHERE id = ?').get(round.id);
}

/**
 * 抽奖排队分轮：
 *  - 获得抽奖资格进入「当前轮」；
 *  - 本轮人数满 drawThreshold 后开始 24 小时倒计时；倒计时期间新资格仍进入本轮并累加人数/奖金池；
 *  - 倒计时结束（draw_at）后，本轮成员可手动抽奖一次；
 *  - 之后新获得资格的用户自动进入下一轮，重新累计。
 */
function assignReferralLotteryRound(activity, qualification) {
  if (!qualification || !qualification.lottery_eligible_at || qualification.lottery_round) return qualification?.lottery_round || null;
  const db = getDb();
  let latest = db.prepare('SELECT * FROM referral_lottery_rounds WHERE activity_id = ? ORDER BY round_no DESC LIMIT 1').get(activity.id);
  if (!latest) {
    latest = createReferralLotteryRound(activity.id, 1);
  } else if (latest.draw_at && new Date(qualification.lottery_eligible_at).getTime() >= new Date(latest.draw_at).getTime()) {
    latest = createReferralLotteryRound(activity.id, latest.round_no + 1);
  }
  db.prepare('UPDATE referral_qualifications SET lottery_round = ? WHERE id = ?').run(latest.round_no, qualification.id);
  startReferralLotteryCountdownIfNeeded(activity, latest);
  return latest.round_no;
}

/** 补齐旧数据（或并发补录）中已获得资格但尚未分轮的用户；并检查未开始的轮次是否已经满额。 */
export function syncReferralLotteryQueues(activityId) {
  const db = getDb();
  const row = getActivityRow(activityId);
  if (!row) return;
  const activity = parseActivity(row);
  const pending = db.prepare(`
    SELECT * FROM referral_qualifications
    WHERE activity_id = ? AND lottery_eligible_at IS NOT NULL AND lottery_round IS NULL
    ORDER BY lottery_eligible_at ASC, id ASC
  `).all(activityId);
  for (const qualification of pending) assignReferralLotteryRound(activity, qualification);
  const unstarted = db.prepare(`
    SELECT * FROM referral_lottery_rounds
    WHERE activity_id = ? AND threshold_reached_at IS NULL
    ORDER BY round_no ASC
  `).all(activityId);
  for (const round of unstarted) startReferralLotteryCountdownIfNeeded(activity, round);
}

function buildReferralQueueTimeline(activityId, roundNo) {
  const rows = getDb().prepare(`
    SELECT lottery_eligible_at FROM referral_qualifications
    WHERE activity_id = ? AND lottery_round = ? AND lottery_eligible_at IS NOT NULL
    ORDER BY lottery_eligible_at ASC
  `).all(activityId, roundNo);
  if (!rows.length) return [];
  const byDay = new Map();
  for (const row of rows) {
    const key = dayKey(row.lottery_eligible_at);
    byDay.set(key, (byDay.get(key) || 0) + 1);
  }
  const endKey = dayKey(new Date());
  let key = dayKey(rows[0].lottery_eligible_at);
  let cumulative = 0;
  const timeline = [];
  for (let guard = 0; guard < 370; guard += 1) {
    const added = byDay.get(key) || 0;
    cumulative += added;
    timeline.push({ date: key, added, cumulative });
    if (key >= endKey) break;
    key = dayKey(new Date(new Date(`${key}T00:00:00+08:00`).getTime() + 24 * 60 * 60 * 1000));
  }
  return timeline.slice(-30);
}

function summarizeReferralLotteryRound(activity, round) {
  if (!round) return null;
  const config = activity.config || {};
  const threshold = referralRoundThreshold(activity);
  const participants = countReferralRoundParticipants(activity.id, round.round_no);
  const drawnCount = getDb().prepare(`
    SELECT COUNT(*) AS count FROM referral_lottery_draws d
    JOIN referral_qualifications q ON q.activity_id = d.activity_id AND q.user_id = d.user_id
    WHERE d.activity_id = ? AND q.lottery_round = ?
  `).get(activity.id, round.round_no).count;
  const nowMs = Date.now();
  const dueAt = round.draw_at ? new Date(round.draw_at).getTime() : null;
  const prizePublic = config.prizePublic !== false;
  const increment = Math.max(0, Math.floor(Number(config.poolIncrementCents ?? 10000) || 0));
  const cap = Math.max(0, Math.floor(Number(config.poolCapCents ?? 5000000) || 0));
  const rawPool = participants * increment;
  const poolCents = Math.min(cap, rawPool);
  return {
    roundNo: round.round_no,
    participants,
    threshold,
    remaining: Math.max(0, threshold - participants),
    thresholdReached: Boolean(round.threshold_reached_at),
    thresholdReachedAt: round.threshold_reached_at || null,
    drawAt: round.draw_at || null,
    drawDue: Boolean(dueAt !== null && dueAt <= nowMs),
    drawnCount,
    prizePublic,
    poolCents: prizePublic ? poolCents : null,
    poolIncrementCents: prizePublic ? increment : null,
    poolCapCents: prizePublic ? cap : null,
    poolReachedCap: prizePublic ? rawPool >= cap : false,
    timeline: buildReferralQueueTimeline(activity.id, round.round_no),
  };
}

/**
 * 推三返一阶梯结算：
 *  1) 购买指定商品 → 获得推荐资格；
 *  2) 成功推荐第 1/2/3… 位好友购买指定商品 → 每一位对应一档奖励（每档可为比例或固定金额），逐档到账；
 *  3) 全部档位到账后 → 才获得满额抽奖资格。
 * 幂等：referral_rewards(activity,user,cycle=第N档) 唯一；qualification.rewarded_at 表示全部档次完成。
 */
export function settleReferralRewardsForUser(userId) {
  const db = getDb();
  const user = findUserById(userId);
  if (!user) return [];
  const rows = db.prepare("SELECT * FROM activities WHERE type = 'referral' AND status = 'active'").all();
  const rewards = [];
  for (const row of rows) {
    const activity = parseActivity(row);
    const config = activity.config || {};
    const productIds = referralQualifyingProductIds(config);
    const requireProduct = config.requireDesignatedProduct !== false;
    const minCumulativePaidCents = Math.max(0, Math.floor(Number(config.minCumulativePaidCents ?? 50000) || 0));
    if ((requireProduct && !productIds.length) || (!requireProduct && minCumulativePaidCents <= 0)) continue;
    const qualification = ensureReferralQualification(userId, activity);
    if (!qualification || qualification.rewarded_at) continue;
    syncReferredReferralQualifications(userId, activity);
    const required = Math.max(1, Math.floor(Number(config.requiredInvites) || 3));
    const qualifiedInvites = countQualifiedReferrals(userId, activity.id, qualification.qualified_at);
    const tiers = normalizeRewardTiers(config, required);
    const paidRows = db.prepare('SELECT cycle, amount_cents FROM referral_rewards WHERE user_id = ? AND activity_id = ?').all(userId, activity.id);
    const paid = new Set(paidRows.map((r) => r.cycle));
    const tierCount = Math.min(tiers.length, qualifiedInvites);
    let totalReward = paidRows.reduce((sum, r) => sum + (Number(r.amount_cents) || 0), 0);
    for (let i = 0; i < tierCount; i += 1) {
      const cycle = i + 1;
      if (paid.has(cycle)) continue;
      const tier = tiers[i];
      const amount = tierRewardAmount(tier, qualification.qualifying_amount_cents);
      const title = tier.rewardType === 'fixed'
        ? `推三返一 · 推荐第 ${cycle} 位好友固定返还`
        : `推三返一 · 推荐第 ${cycle} 位好友返还 ${tier.rewardPercent}%`;
      db.prepare(`
        INSERT INTO referral_rewards (user_id, activity_id, cycle, kind, title, amount_cents, created_at)
        VALUES (?, ?, ?, 'referral', ?, ?, ?)
      `).run(userId, activity.id, cycle, title, amount, nowIso());
      if (amount > 0) db.prepare('UPDATE users SET wallet_cents = wallet_cents + ? WHERE id = ?').run(amount, userId);
      totalReward += amount;
      paid.add(cycle);
      const allDoneNow = tiers.every((_, index) => paid.has(index + 1));
      db.prepare(`
        INSERT INTO notifications (channel, recipient, kind, title, content, status, created_at)
        VALUES ('user', ?, 'referral_reward', '推三返一阶梯奖励到账', ?, 'delivered', ?)
      `).run(userId, `你在「${activity.name}」成功推荐第 ${cycle} 位好友，获得第 ${cycle} 档奖励 ¥${(amount / 100).toFixed(2)} 已到账。${allDoneNow ? '全部推荐档位完成，已获得满额抽奖资格。' : '继续推荐下一位好友可领取下一档奖励。'}`, nowIso());
      rewards.push({ activityId: activity.id, activityName: activity.name, cycle, title, amountCents: amount, lotteryEligible: allDoneNow });
    }
    const allPaid = tiers.every((_, index) => paid.has(index + 1));
    const now = nowIso();
    if (allPaid) {
      db.prepare(`
        UPDATE referral_qualifications
        SET reward_cents = ?, rewarded_at = COALESCE(rewarded_at, ?), lottery_eligible_at = COALESCE(lottery_eligible_at, ?)
        WHERE id = ?
      `).run(totalReward, now, now, qualification.id);
      const refreshedQualification = db.prepare('SELECT * FROM referral_qualifications WHERE id = ?').get(qualification.id);
      if (refreshedQualification) assignReferralLotteryRound(activity, refreshedQualification);
    } else if (totalReward > 0) {
      db.prepare('UPDATE referral_qualifications SET reward_cents = ? WHERE id = ?').run(totalReward, qualification.id);
    }
  }
  return rewards;
}

export function getReferralProgress(userId, activityId) {
  const db = getDb();
  const row = getActivityRow(activityId);
  if (!row) return null;
  const activity = parseActivity(row);
  const config = activity.config || {};
  // 读取时自愈：若满足条件但还没有结算（例如补录/旧数据），在这里补一次幂等结算。
  settleReferralRewardsForUser(userId);
  syncReferralLotteryQueues(activityId);
  const qualification = ensureReferralQualification(userId, activity);
  const required = Math.max(1, Math.floor(Number(config.requiredInvites) || 3));
  const qualifiedInvites = qualification
    ? countQualifiedReferrals(userId, activityId, qualification.qualified_at)
    : 0;
  const invitedCount = db.prepare('SELECT COUNT(*) AS count FROM users WHERE referred_by = ?').get(userId).count;
  const rewardRows = db.prepare('SELECT * FROM referral_rewards WHERE user_id = ? AND activity_id = ? ORDER BY cycle ASC').all(userId, activityId);
  const drawRow = db.prepare('SELECT prize_json, created_at FROM referral_lottery_draws WHERE activity_id = ? AND user_id = ?').get(activityId, userId);
  const drawThreshold = referralRoundThreshold(activity);
  const prizePublic = config.prizePublic !== false;
  const latestRoundRow = db.prepare('SELECT * FROM referral_lottery_rounds WHERE activity_id = ? ORDER BY round_no DESC LIMIT 1').get(activityId);
  const myRoundRow = qualification?.lottery_round
    ? db.prepare('SELECT * FROM referral_lottery_rounds WHERE activity_id = ? AND round_no = ?').get(activityId, qualification.lottery_round)
    : null;
  const myQueue = myRoundRow ? summarizeReferralLotteryRound(activity, myRoundRow) : null;
  const queue = latestRoundRow ? summarizeReferralLotteryRound(activity, latestRoundRow) : null;
  const displayQueue = myQueue || queue || null;
  const myDrawDue = Boolean(myQueue?.drawAt && new Date(myQueue.drawAt).getTime() <= Date.now());
  const drawOpen = Boolean(qualification?.lottery_eligible_at && myQueue && myDrawDue && !drawRow);
  const eligibleParticipants = displayQueue?.participants ?? 0;
  const invitedFriends = db.prepare(`
    SELECT u.id, u.name, u.created_at AS joined_at, q.qualified_at
    FROM users u
    LEFT JOIN referral_qualifications q ON q.activity_id = ? AND q.user_id = u.id
    WHERE u.referred_by = ? ORDER BY u.created_at DESC LIMIT 50
  `).all(activityId, userId).map((friend) => ({
    id: friend.id, name: friend.name, joinedAt: friend.joined_at,
    qualified: Boolean(friend.qualified_at), qualifiedAt: friend.qualified_at || null,
    counted: Boolean(qualification && friend.qualified_at && friend.qualified_at >= qualification.qualified_at),
  }));
  const ids = referralQualifyingProductIds(config);
  let qualifyingProducts = [];
  if (ids.length) {
    const placeholders = ids.map(() => '?').join(',');
    qualifyingProducts = db.prepare(`SELECT id, title, image, price_cents, stock, status FROM products WHERE id IN (${placeholders}) ORDER BY id ASC`)
      .all(...ids).map((p) => ({ id: p.id, title: p.title, image: p.image, priceCents: p.price_cents, stock: p.stock, status: p.status }));
  }
  const rewardTiers = normalizeRewardTiers(config, required);
  const requireDesignatedProduct = config.requireDesignatedProduct !== false;
  const minCumulativePaidCents = Math.max(0, Math.floor(Number(config.minCumulativePaidCents ?? 50000) || 0));
  const cumulativePaidCents = db.prepare("SELECT COALESCE(SUM(total_cents), 0) AS total FROM orders WHERE user_id = ? AND status = 'paid'").get(userId).total;
  return {
    requiredInvites: required,
    qualifiedInvites,
    invitedCount,
    cycleProgress: Math.min(qualifiedInvites, required),
    rewardTiers,
    paidTiers: rewardRows.map((r) => r.cycle),
    requireDesignatedProduct,
    minCumulativePaidCents,
    cumulativePaidCents,
    qualifyingProductIds: ids,
    qualifyingProducts,
    hasPurchaseQualification: Boolean(qualification),
    qualifyingOrderId: qualification?.qualifying_order_id || null,
    qualifyingAmountCents: qualification?.qualifying_amount_cents || 0,
    qualifiedAt: qualification?.qualified_at || null,
    rewarded: Boolean(qualification?.rewarded_at),
    rewardCents: qualification?.reward_cents || 0,
    rewardedAt: qualification?.rewarded_at || null,
    lotteryEligible: Boolean(qualification?.lottery_eligible_at),
    lotteryEligibleAt: qualification?.lottery_eligible_at || null,
    drawThreshold,
    eligibleParticipants,
    drawOpen,
    remainingForDraw: displayQueue?.remaining ?? drawThreshold,
    drawAt: myQueue?.drawAt || null,
    queueDrawAt: queue?.drawAt || null,
    myQueue,
    queue,
    queueRoundNo: myQueue?.roundNo || null,
    currentQueueRoundNo: queue?.roundNo || null,
    queueTimeline: displayQueue?.timeline || [],
    prizePublic,
    poolCents: prizePublic ? (displayQueue?.poolCents ?? null) : null,
    poolIncrementCents: prizePublic ? (displayQueue?.poolIncrementCents ?? null) : null,
    poolCapCents: prizePublic ? (displayQueue?.poolCapCents ?? null) : null,
    poolReachedCap: prizePublic ? Boolean(displayQueue?.poolReachedCap) : false,
    drawPool: prizePublic ? (config.drawPool || []).map((p) => ({ id: p.id, name: p.name, emoji: p.emoji || '🎁', type: p.type, value: Number(p.value) || 0 })) : null,
    lotteryDrawn: Boolean(drawRow),
    lotteryDraw: drawRow ? parseJson(drawRow.prize_json, null) : null,
    walletCents: findUserById(userId)?.wallet_cents || 0,
    demoSimulation: process.env.NODE_ENV === 'test' && Boolean(config.demoSimulation),
    invitedFriends,
    rewards: rewardRows.map((r) => ({
      id: r.id, cycle: r.cycle, title: r.title, amountCents: r.amount_cents, createdAt: r.created_at,
    })),
  };
}

export function sanitizePrizePool(prizes, { min = 2, max = 12, wheel = false } = {}) {
  if (!Array.isArray(prizes)) throw appError('奖池 prizes 必须是数组');
  if (prizes.length < min || prizes.length > max) throw appError(`奖池数量需在 ${min}-${max} 之间`);
  const allowed = new Set(['points', 'coupon', 'coupon_percent', 'free_shipping', 'physical', 'thanks']);
  const seen = new Set();
  const normalized = prizes.map((raw, index) => {
    if (!raw || typeof raw !== 'object') throw appError(`第 ${index + 1} 个奖品格式不正确`);
    const id = String(raw.id || `p${index + 1}`).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || `p${index + 1}`;
    if (seen.has(id)) throw appError(`奖品 id 重复：${id}`);
    seen.add(id);
    const name = String(raw.name || '').trim().slice(0, 30);
    if (!name) throw appError(`第 ${index + 1} 个奖品缺少名称`);
    const type = allowed.has(raw.type) ? raw.type : 'thanks';
    const weight = Math.floor(Number(raw.weight));
    if (!Number.isFinite(weight) || weight <= 0) throw appError(`奖品「${name}」的权重必须为正整数`);
    const stockRaw = Number(raw.stock);
    const stock = Number.isFinite(stockRaw) ? (stockRaw < 0 ? -1 : Math.floor(stockRaw)) : -1;
    let value = Math.max(0, Math.floor(Number(raw.value) || 0));
    if (type === 'coupon' && value <= 0) throw appError(`优惠券奖品「${name}」需要填写金额（分）`);
    if (type === 'coupon_percent') {
      if (value < 1 || value > 99) throw appError(`折扣券奖品「${name}」的 value 应为 1-99 的折扣百分比（如 90 表示 9 折）`);
    }
    if (type === 'points' && value <= 0) throw appError(`积分奖品「${name}」需要填写积分数量`);
    const item = {
      id, name, emoji: String(raw.emoji || '🎁').slice(0, 8), type, value, weight, stock,
    };
    if (raw.shortName) item.shortName = String(raw.shortName).trim().slice(0, 8);
    if (type === 'coupon' || type === 'coupon_percent' || type === 'free_shipping') {
      item.minSpendCents = Math.max(0, Math.floor(Number(raw.minSpendCents) || 0));
    }
    return item;
  });
  const totalWeight = normalized.reduce((sum, prize) => sum + prize.weight, 0);
  if (totalWeight <= 0) throw appError('奖池权重总和必须大于 0');
  if (!normalized.some((p) => p.type !== 'thanks')) throw appError('奖池至少需要一个非「谢谢参与」的奖项');
  if (wheel) {
    const slots = normalized.length;
    const thanks = normalized.filter((p) => p.type === 'thanks').reduce((sum, p) => sum + p.weight, 0);
    // 保证转盘不会出现所有扇区都是「谢谢参与」的极端情况（上面已校验）。
    if (slots < 2) throw appError('大转盘至少需要 2 个奖项');
    if (thanks / totalWeight > 0.9) throw appError('大转盘的「谢谢参与」权重过高，请降低到 90% 以下');
  }
  return normalized;
}

export function sanitizeStringArray(value, maxItems = 8, maxLen = 120) {
  if (!Array.isArray(value)) return [];
  return value.map((item) => String(item || '').trim().slice(0, maxLen)).filter(Boolean).slice(0, maxItems);
}

/**
 * 管理员/模拟器统一使用的队列推进操作，返回被叫号的那个人。
 */
export function advanceQueue(activityId) {
  const db = getDb();
  const date = dayKey();
  const next = db.prepare(`
    SELECT * FROM queue_entries WHERE activity_id = ? AND queue_date = ? AND status = 'waiting' ORDER BY number ASC LIMIT 1
  `).get(activityId, date);
  if (!next) return null;
  db.prepare("UPDATE queue_entries SET status = 'served', served_at = ? WHERE id = ?").run(nowIso(), next.id);
  return next;
}

export function queueOverview(activityId, userId = null) {
  const db = getDb();
  const date = dayKey();
  const waiting = db.prepare(`
    SELECT q.*, u.name AS user_name FROM queue_entries q JOIN users u ON u.id = q.user_id
    WHERE q.activity_id = ? AND q.queue_date = ? AND q.status = 'waiting' ORDER BY q.number ASC
  `).all(activityId, date);
  const servedCount = db.prepare(`
    SELECT COUNT(*) AS count FROM queue_entries WHERE activity_id = ? AND queue_date = ? AND status = 'served'
  `).get(activityId, date).count;
  let mine = null;
  if (userId) {
    const entry = db.prepare('SELECT * FROM queue_entries WHERE activity_id = ? AND user_id = ? AND queue_date = ?').get(activityId, userId, date);
    if (entry) {
      const position = entry.status === 'waiting' ? waiting.findIndex((item) => item.id === entry.id) + 1 : 0;
      const row = getActivityRow(activityId);
      const config = parseJson(row?.config, {}) || {};
      mine = {
        id: entry.id,
        number: entry.number,
        status: entry.status,
        position,
        aheadCount: Math.max(0, position - 1),
        estimatedWaitMinutes: Math.max(0, position - 1) * Math.max(1, Number(config.minutesPerPerson) || 2),
        reward: parseJson(entry.reward_json, null),
        joinedAt: entry.created_at,
        servedAt: entry.served_at,
      };
    }
  }
  return {
    date,
    currentServing: waiting.length ? waiting[0].number : null,
    waitingCount: waiting.length,
    servedCount,
    totalIssued: waiting.length + servedCount,
    mine,
    nextNumber: (waiting.length + servedCount) + 1,
  };
}

export function presentEvent(row) {
  return {
    id: row.id,
    kind: row.kind,
    result: parseJson(row.result, null),
    createdAt: row.created_at,
  };
}

export function presentReferralReward(row) {
  return {
    cycle: row.cycle, title: row.title, amountCents: row.amount_cents, createdAt: row.created_at,
  };
}

export { dayKey, presentUser, truncate };
