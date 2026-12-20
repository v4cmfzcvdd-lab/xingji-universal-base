import { appError, drawFromPool, sanitizePrizePool, sanitizeStringArray } from '../helpers.js';

export default {
  type: 'wheel',
  name: '幸运大转盘',
  emoji: '🎡',
  description: '转盘抽奖，最适合做每日签到与分享裂变的轻量互动。',
  defaultTheme: { primary: '#FF6B4A', accent: '#FFC93C', soft: '#FFF3E6', dark: '#3B1F1A' },
  defaultConfig: {
    dailyLimit: 1,
    description: '转动转盘，转出今天的小幸运。积分、优惠券与精选好物等你来拿。',
    rules: ['每位用户每天可免费抽奖 1 次', '优惠券与积分即时到账', '实物奖品由客服联系寄出'],
    prizes: [
      { id: 'p1', name: '100积分', shortName: '100积分', emoji: '🪙', type: 'points', value: 100, weight: 20, stock: -1 },
      { id: 'p2', name: '5元券', shortName: '5元券', emoji: '🎫', type: 'coupon', value: 500, weight: 15, stock: 200 },
      { id: 'p3', name: '谢谢参与', shortName: '谢谢参与', emoji: '🍀', type: 'thanks', value: 0, weight: 45, stock: -1 },
      { id: 'p4', name: '20元券', shortName: '20元券', emoji: '🎁', type: 'coupon', value: 2000, weight: 5, stock: 80 },
      { id: 'p5', name: '50积分', shortName: '50积分', emoji: '⭐', type: 'points', value: 50, weight: 12, stock: -1 },
      { id: 'p6', name: '免邮券', shortName: '免邮券', emoji: '🚚', type: 'free_shipping', value: 0, weight: 3, stock: 99 },
    ],
  },
  validateConfig(input = {}) {
    const dailyLimit = Math.min(10, Math.max(1, Math.floor(Number(input.dailyLimit) || 1)));
    const prizes = sanitizePrizePool(input.prizes, { min: 2, max: 8, wheel: true });
    return {
      dailyLimit,
      description: String(input.description || this.defaultConfig.description).slice(0, 300),
      rules: sanitizeStringArray(input.rules, 8, 120),
      prizes,
    };
  },
  join({ user, activity, dailyUsed }) {
    const config = activity.config;
    if (activity.status !== 'active') throw appError('活动暂未开放', 400, 'INACTIVE');
    const draw = drawFromPool({
      user,
      activityId: activity.id,
      activityName: activity.name,
      config,
      prizes: config.prizes,
      dailyUsed,
      baseDailyLimit: Math.max(1, Number(config.dailyLimit) || 1),
      source: 'wheel',
    });
    return {
      kind: 'draw',
      result: {
        ...draw,
        message: draw.reward.message,
        title: draw.reward.title,
        label: draw.reward.label,
        emoji: draw.reward.emoji,
        type: 'wheel',
      },
    };
  },
};
