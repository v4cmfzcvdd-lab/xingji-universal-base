import { getDb } from '../../db.js';
import { nowIso } from '../../utils/time.js';
import {
  advanceQueue, appError, awardPrize, dayKey, parseActivity, queueOverview, sanitizeStringArray,
} from '../helpers.js';

export default {
  type: 'queue',
  name: '幸运排队',
  emoji: '🧍',
  description: '限量取号排队，按号叫号；可设置幸运号，取号即得奖励。',
  defaultTheme: { primary: '#1FB58F', accent: '#FFD166', soft: '#E9FBF5', dark: '#123A31' },
  defaultConfig: {
    dailyLimit: 1,
    minutesPerPerson: 2,
    luckyPositions: [1, 6, 16, 28, 50],
    maxPerDay: 100,
    description: '每日限量好物开放排队，取号后按顺序叫号。幸运号码可直接获得专属好礼。',
    rules: ['每位用户每天可领取 1 个排队号', '请留意页面叫号进度，过号需重新取号', '排队号仅限当日有效'],
    luckyReward: { type: 'coupon', title: '30元无门槛券', value: 3000 },
  },
  validateConfig(input = {}) {
    const maxPerDay = Math.min(100000, Math.max(10, Math.floor(Number(input.maxPerDay) || 100)));
    const luckies = Array.isArray(input.luckyPositions) ? input.luckyPositions : [];
    const luckyPositions = [...new Set(luckies
      .map((n) => Math.floor(Number(n)))
      .filter((n) => Number.isFinite(n) && n >= 1 && n <= maxPerDay))]
      .sort((a, b) => a - b)
      .slice(0, 30);
    const rewardInput = input.luckyReward || {};
    const rewardType = ['coupon', 'points'].includes(rewardInput.type) ? rewardInput.type : 'coupon';
    const rewardValue = Math.floor(Number(rewardInput.value) || 0);
    if (luckyPositions.length && rewardValue <= 0) throw appError('配置了幸运号时，luckyReward.value 必须大于 0');
    if (rewardType === 'coupon' && rewardValue > 10000000) throw appError('优惠券金额过大');
    if (!Array.isArray(input.luckyPositions) || !luckyPositions.length) {
      // 允许没有幸运号，但默认给一个，保证活动有奖励。
      luckyPositions.push(1);
    }
    return {
      dailyLimit: 1,
      minutesPerPerson: Math.min(60, Math.max(1, Math.floor(Number(input.minutesPerPerson) || 2))),
      luckyPositions,
      maxPerDay,
      description: String(input.description || this.defaultConfig.description).slice(0, 300),
      rules: sanitizeStringArray(input.rules, 8, 120),
      luckyReward: {
        type: rewardType,
        title: String(rewardInput.title || (rewardType === 'coupon' ? '幸运号专属券' : '幸运号积分礼')).slice(0, 30),
        value: rewardValue || 500,
      },
    };
  },
  join({ user, activity }) {
    if (activity.status !== 'active') throw appError('活动暂未开放', 400, 'INACTIVE');
    const db = getDb();
    const config = activity.config;
    const date = dayKey();
    const overviewBefore = queueOverview(activity.id, user.id);
    if (overviewBefore.mine) {
      return {
        kind: 'queue',
        noEvent: true,
        result: {
          alreadyJoined: true,
          ...overviewBefore.mine,
          overview: overviewBefore,
          message: overviewBefore.mine.status === 'served' ? '你的号码已被叫到，请留意客服联系。' : `你已取号，当前排在第 ${overviewBefore.mine.position} 位。`,
        },
      };
    }
    if (overviewBefore.totalIssued >= config.maxPerDay) {
      throw appError('今日排队号已发完，明天早点来～', 409, 'QUEUE_FULL');
    }
    const nextNumber = overviewBefore.totalIssued + 1;
    const now = nowIso();
    db.prepare(`
      INSERT INTO queue_entries (activity_id, user_id, queue_date, number, status, created_at)
      VALUES (?, ?, ?, ?, 'waiting', ?)
    `).run(activity.id, user.id, date, nextNumber, now);

    let reward = null;
    if ((config.luckyPositions || []).map(Number).includes(nextNumber)) {
      const lucky = config.luckyReward || {};
      reward = awardPrize({
        user,
        activityId: activity.id,
        activityName: activity.name,
        source: 'queue',
        prize: {
          id: `queue-lucky-${nextNumber}`,
          name: lucky.title || '幸运号专属礼',
          emoji: lucky.type === 'points' ? '💎' : '🎟️',
          type: lucky.type === 'points' ? 'points' : 'coupon',
          value: lucky.value || 0,
        },
      });
      db.prepare('UPDATE queue_entries SET reward_json = ? WHERE activity_id = ? AND user_id = ? AND queue_date = ?')
        .run(JSON.stringify(reward), activity.id, user.id, date);
    }
    const overview = queueOverview(activity.id, user.id);
    const mine = overview.mine;
    return {
      kind: 'queue',
      result: {
        alreadyJoined: false,
        ...mine,
        lucky: Boolean(reward),
        reward,
        overview,
        message: reward
          ? `幸运号！你抽中了 ${nextNumber} 号，${reward.message}`
          : `取号成功，你的号码是 ${nextNumber} 号，当前排在第 ${mine.position} 位。`,
      },
    };
  },
  adminAdvance(activityId) {
    const served = advanceQueue(activityId);
    const row = parseActivity(getDb().prepare('SELECT * FROM activities WHERE id = ?').get(Number(activityId)));
    return { served: served ? { number: served.number, userId: served.user_id, date: served.queue_date } : null, overview: queueOverview(activityId), activity: row };
  },
};
