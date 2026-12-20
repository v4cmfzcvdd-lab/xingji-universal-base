import { appError, drawFromPool, sanitizePrizePool, sanitizeStringArray } from '../helpers.js';

export default {
  type: 'lottery',
  name: '幸运抽奖',
  emoji: '🎰',
  description: '即点即抽的盲盒式抽奖，可配置每日次数与多档奖池。',
  defaultTheme: { primary: '#7C5CFC', accent: '#FFB86B', soft: '#F2EEFF', dark: '#241B4A' },
  defaultConfig: {
    dailyLimit: 2,
    description: '轻点抽奖按钮，即有机会获得红包券、会员折扣券与精选好物。',
    rules: ['每位用户每天可免费抽奖 2 次', '优惠券自领取之日起 30 天内有效', '积分即时到账，可在个人中心查看'],
    prizes: [
      { id: 'p1', name: '8.8元红包券', emoji: '🧧', type: 'coupon', value: 880, weight: 8, stock: 100 },
      { id: 'p2', name: '88积分', emoji: '💎', type: 'points', value: 88, weight: 20, stock: -1 },
      { id: 'p3', name: '谢谢参与', emoji: '🍀', type: 'thanks', value: 0, weight: 62, stock: -1 },
      { id: 'p4', name: '会员9折券', emoji: '🏅', type: 'coupon_percent', value: 90, weight: 8, stock: 200 },
      { id: 'p5', name: '20元券', emoji: '🎁', type: 'coupon', value: 2000, weight: 2, stock: 60 },
    ],
  },
  validateConfig(input = {}) {
    return {
      dailyLimit: Math.min(10, Math.max(1, Math.floor(Number(input.dailyLimit) || 1))),
      description: String(input.description || this.defaultConfig.description).slice(0, 300),
      rules: sanitizeStringArray(input.rules, 8, 120),
      prizes: sanitizePrizePool(input.prizes, { min: 1, max: 12 }),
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
      source: 'lottery',
    });
    return {
      kind: 'draw',
      result: {
        ...draw,
        message: draw.reward.message,
        title: draw.reward.title,
        label: draw.reward.label,
        emoji: draw.reward.emoji,
        type: 'lottery',
      },
    };
  },
};
