import { getDb } from '../../db.js';
import { createGuest } from '../../services/users.js';
import { nowIso } from '../../utils/time.js';
import {
  appError, awardPrize, getReferralProgress, pickPrize, sanitizePrizePool, sanitizeStringArray,
  saveActivityConfig, settleReferralRewardsForUser, syncReferralLotteryQueues,
} from '../helpers.js';

const FRIEND_NAMES = ['小星', '阿梨', '团团', '果果', '七喜', '多多', '小满月', '栗子', '南风', '闪闪'];

export default {
  type: 'referral',
  name: '推三返一 + 满额抽奖',
  emoji: '🎁',
  description: '先购买指定商品获得推荐资格，成功推荐 N 位好友购买指定商品后获得返还与满额抽奖资格；满额后开奖。',
  defaultTheme: { primary: '#E8505B', accent: '#FFD166', soft: '#FFF0EE', dark: '#411A1D' },
  defaultConfig: {
    qualifyingProductIds: [],
    requiredInvites: 3,
    requireDesignatedProduct: true,
    minCumulativePaidCents: 50000,
    rewardTiers: [
      { rewardType: 'percent', rewardPercent: 20, fixedRewardCents: 0 },
      { rewardType: 'percent', rewardPercent: 30, fixedRewardCents: 0 },
      { rewardType: 'percent', rewardPercent: 50, fixedRewardCents: 0 },
    ],
    drawThreshold: 500,
    prizePublic: true,
    poolIncrementCents: 10000,
    poolCapCents: 5000000,
    demoSimulation: false,
    description: '购买指定商品且累计实付满 500 元获得推荐资格；每成功推荐 1 位好友，按对应档位获得阶梯返还；完成全部邀请并拿到返还后进入抽奖排队，本轮满 500 人开始 24 小时倒计时，倒计时结束后可抽奖一次。',
    rules: [
      '参与条件：购买指定商品，且累计已支付金额达到 500 元；达到条件后获得推荐资格。推荐过程中不退款、不退货',
      '好友需通过你的专属邀请链接满足同样的参与条件并完成支付，且购买时间晚于你获得推荐资格的时间，才计入推荐人数',
      '每成功推荐 1 位好友，按对应档位领取阶梯返还；全部推荐档位完成并拿到返还后，才获得满额抽奖资格',
      '获得抽奖资格后自动进入当前轮排队；本轮排队人数满 500 人后开始 24 小时倒计时，倒计时结束后每位本轮资格用户可抽奖一次',
      '本轮开奖后新获得资格的用户自动进入下一轮，重新累计人数；达到 500 人后再次开始 24 小时倒计时',
      '奖品与奖金池信息以活动页面实际展示为准；本轮开奖后重新累计下一轮排队人数',
      '返还进入账户余额；同一好友仅计一次，邀请自己不计入',
    ],
    drawPool: [
      { id: 'd1', name: '6.6元无门槛券', emoji: '🧧', type: 'coupon', value: 660, weight: 12, stock: 200 },
      { id: 'd2', name: '100积分', emoji: '💎', type: 'points', value: 100, weight: 24, stock: -1 },
      { id: 'd3', name: '谢谢参与', emoji: '🍀', type: 'thanks', value: 0, weight: 54, stock: -1 },
      { id: 'd4', name: '20元券', emoji: '🎁', type: 'coupon', value: 2000, weight: 8, stock: 100 },
      { id: 'd5', name: '5元券', emoji: '🎫', type: 'coupon', value: 500, weight: 2, stock: 200 },
    ],
  },
  validateConfig(input = {}) {
    const db = getDb();
    const requiredInvites = Math.min(20, Math.max(1, Math.floor(Number(input.requiredInvites) || 3)));
    const requiredInvitesValue = requiredInvites;
    const rawTiers = Array.isArray(input.rewardTiers) ? input.rewardTiers : [];
    if (rawTiers.length !== requiredInvitesValue) throw appError(`阶梯奖励必须配置 ${requiredInvitesValue} 档（对应成功推荐第 1 到第 ${requiredInvitesValue} 位好友）`);
    const rewardTiers = rawTiers.map((rawTier, index) => {
      const tier = rawTier && typeof rawTier === 'object' ? rawTier : {};
      const tierType = tier.rewardType === 'fixed' ? 'fixed' : 'percent';
      if (tierType === 'fixed') {
        const fixedRewardCents = Math.floor(Number(tier.fixedRewardCents) || 0);
        if (fixedRewardCents <= 0) throw appError(`第 ${index + 1} 档阶梯奖励：固定返还金额必须大于 0`);
        return { rewardType: 'fixed', rewardPercent: 0, fixedRewardCents };
      }
      const rewardPercentValue = Math.floor(Number(tier.rewardPercent) || 0);
      if (rewardPercentValue <= 0 || rewardPercentValue > 100) throw appError(`第 ${index + 1} 档阶梯奖励：返还比例必须在 1-100 之间`);
      return { rewardType: 'percent', rewardPercent: Math.min(100, rewardPercentValue), fixedRewardCents: 0 };
    });
    const requireDesignatedProduct = input.requireDesignatedProduct !== false;
    const minCumulativePaidCents = Math.min(1000000000, Math.max(0, Math.floor(Number(input.minCumulativePaidCents ?? 50000) || 0)));
    if (!requireDesignatedProduct && minCumulativePaidCents <= 0) throw appError('请至少启用一个参与条件：指定商品购买条件或累计已支付金额门槛');
    const rawIds = Array.isArray(input.qualifyingProductIds) ? input.qualifyingProductIds : [];
    const qualifyingProductIds = [...new Set(rawIds.map((id) => Math.floor(Number(id))).filter((id) => Number.isFinite(id) && id > 0))];
    if (requireDesignatedProduct) {
      if (!qualifyingProductIds.length) throw appError('请至少选择一个「指定商品」：推荐人必须先购买指定商品才能获得推荐资格');
      const placeholders = qualifyingProductIds.map(() => '?').join(',');
      const existingProducts = db.prepare(`SELECT id FROM products WHERE id IN (${placeholders}) AND status != 'archived'`).all(...qualifyingProductIds);
      if (existingProducts.length !== qualifyingProductIds.length) throw appError('指定商品中有不存在或已归档的商品，请重新选择');
    }
    return {
      qualifyingProductIds,
      requiredInvites,
      requireDesignatedProduct,
      minCumulativePaidCents,
      rewardTiers,
      drawThreshold: Math.min(100000, Math.max(1, Math.floor(Number(input.drawThreshold) || 500))),
      prizePublic: input.prizePublic !== false,
      poolIncrementCents: Math.min(100000000, Math.max(0, Math.floor(Number(input.poolIncrementCents ?? 10000) || 0))),
      poolCapCents: Math.min(1000000000, Math.max(0, Math.floor(Number(input.poolCapCents ?? 5000000) || 0))),
      demoSimulation: input.demoSimulation === true,
      description: String(input.description || this.defaultConfig.description).slice(0, 400),
      rules: sanitizeStringArray(input.rules, 8, 200),
      drawPool: sanitizePrizePool(input.drawPool, { min: 1, max: 12 }),
    };
  },
  /**
   * 「满额抽奖」入口：不消耗每日次数/额外抽奖次数，独立于其他抽奖活动。
   * 获得资格后进入当前轮排队；满 drawThreshold 人开始 24 小时倒计时，倒计时结束（draw_at）
   * 后本轮成员可抽奖一次；本轮之后新获得资格的用户自动进入下一轮。
   */
  join({ user, activity }) {
    if (activity.status !== 'active') throw appError('活动暂未开放', 400, 'INACTIVE');
    const db = getDb();
    const config = activity.config || {};
    settleReferralRewardsForUser(user.id);
    syncReferralLotteryQueues(activity.id);
    let qualification = db.prepare('SELECT * FROM referral_qualifications WHERE activity_id = ? AND user_id = ?').get(activity.id, user.id);
    if (!qualification) {
      throw appError('请先购买指定商品获得推荐资格，成功推荐 3 位好友并获得返还后，才能参加满额抽奖', 400, 'NOT_QUALIFIED');
    }
    if (!qualification.lottery_eligible_at) {
      const required = Math.max(1, Math.floor(Number(config.requiredInvites) || 3));
      throw appError(`成功推荐 ${required} 位好友购买指定商品并拿到返还后，才能获得抽奖资格`, 400, 'NOT_ELIGIBLE');
    }
    const existingDraw = db.prepare('SELECT 1 FROM referral_lottery_draws WHERE activity_id = ? AND user_id = ?').get(activity.id, user.id);
    if (existingDraw) throw appError('你已参加过本次满额抽奖', 409, 'ALREADY_DRAWN');
    if (!qualification.lottery_round) {
      syncReferralLotteryQueues(activity.id);
      qualification = db.prepare('SELECT * FROM referral_qualifications WHERE activity_id = ? AND user_id = ?').get(activity.id, user.id);
    }
    const round = qualification?.lottery_round
      ? db.prepare('SELECT * FROM referral_lottery_rounds WHERE activity_id = ? AND round_no = ?').get(activity.id, qualification.lottery_round)
      : null;
    const threshold = Math.max(1, Math.floor(Number(config.drawThreshold) || 500));
    if (!round) throw appError(`排队信息同步中，请稍后刷新（满 ${threshold} 人开始 24 小时倒计时）`, 409, 'DRAW_NOT_STARTED');
    const participants = db.prepare(`
      SELECT COUNT(*) AS count FROM referral_qualifications
      WHERE activity_id = ? AND lottery_round = ? AND lottery_eligible_at IS NOT NULL
    `).get(activity.id, round.round_no).count;
    if (!round.threshold_reached_at || !round.draw_at) {
      throw appError(`满 ${threshold} 人排队后开始 24 小时倒计时，本轮当前 ${participants} 人，还差 ${Math.max(0, threshold - participants)} 人`, 409, 'DRAW_NOT_STARTED');
    }
    if (Date.now() < new Date(round.draw_at).getTime()) {
      throw appError(`满 ${threshold} 人已达成，正在 24 小时倒计时，开奖尚未开始，请等待倒计时结束`, 409, 'DRAW_COUNTDOWN');
    }

    const { prize, index: prizeIndex } = pickPrize(config.drawPool || [], `${user.id}:${activity.id}`);
    if (Number(prize.stock) >= 0) {
      prize.stock = Math.max(0, Number(prize.stock) - 1);
      saveActivityConfig(activity.id, config);
    }
    const reward = awardPrize({ user, activityId: activity.id, prize, source: 'referral_lottery', activityName: activity.name });
    const draw = {
      prize: {
        id: prize.id, name: prize.name, emoji: prize.emoji || '🎁', type: prize.type,
        value: Number(prize.value) || 0, shortName: prize.shortName || prize.name,
      },
      prizeIndex,
      reward,
      usedBonusSpin: false,
      message: reward.message,
      title: reward.title,
      label: reward.label,
      emoji: reward.emoji,
      type: 'referral',
    };
    db.prepare('INSERT INTO referral_lottery_draws (activity_id, user_id, prize_json, created_at) VALUES (?, ?, ?, ?)')
      .run(activity.id, user.id, JSON.stringify(draw), nowIso());
    return { kind: 'referral_lottery', result: draw };
  },
  /**
   * 仅用于 NODE_ENV=test 的自动化验收：模拟好友通过邀请链接购买指定商品。
   * 会真实插入 paid 订单与购买资格，走同一套结算逻辑；生产不暴露该接口。
   */
  simulateFriend({ user, activity }) {
    const db = getDb();
    const config = activity.config || {};
    if (!config.demoSimulation) throw appError('演示模拟已关闭，请真实邀请好友参与', 403, 'DEMO_DISABLED');
    const current = db.prepare("SELECT COUNT(*) AS count FROM users WHERE referred_by = ? AND source = 'referral_demo'").get(user.id).count;
    if (current >= 30) throw appError('演示好友数量已达上限（30 位）', 400, 'DEMO_LIMIT');
    const qualifyingIds = Array.isArray(config.qualifyingProductIds) ? config.qualifyingProductIds.map(Number) : [];
    const product = qualifyingIds.length
      ? db.prepare('SELECT * FROM products WHERE id = ?').get(qualifyingIds[0])
      : null;
    if (!product) throw appError('活动没有配置可用的指定商品，无法模拟', 400);
    const minCumulativePaidCents = Math.max(0, Math.floor(Number(config.minCumulativePaidCents ?? 50000) || 0));
    const simulateQty = Math.max(1, Math.ceil(minCumulativePaidCents / Math.max(1, Number(product.price_cents) || 1)));
    if (Number(product.stock) >= 0 && Number(product.stock) < simulateQty) throw appError('指定商品库存不足，无法模拟体验好友', 400);
    const name = `${FRIEND_NAMES[current % FRIEND_NAMES.length]}（体验好友）`;
    const { user: friend } = createGuest({ name, refCode: user.invite_code, source: 'referral_demo' });
    const now = nowIso();
    const items = [{ productId: product.id, title: product.title, image: product.image, priceCents: product.price_cents, qty: simulateQty }];
    const subtotal = product.price_cents * simulateQty;
    db.prepare(`
      INSERT INTO orders (order_no, user_id, items, subtotal_cents, discount_cents, shipping_cents, total_cents, status, pay_mode,
        receiver_name, receiver_phone, address, created_at, paid_at, updated_at)
      VALUES (?, ?, ?, ?, 0, 0, ?, 'paid', 'mock', ?, ?, ?, ?, ?, ?)
    `).run(
      `SIM${Date.now().toString(36)}${friend.id}`, friend.id, JSON.stringify(items), subtotal, subtotal,
      friend.name, '13800000000', '模拟体验地址（测试环境）', now, now, now,
    );
    db.prepare('UPDATE users SET first_paid_at = COALESCE(first_paid_at, ?) WHERE id = ?').run(now, friend.id);
    db.prepare('UPDATE products SET stock = MAX(0, stock - ?), sales = sales + ? WHERE id = ?').run(simulateQty, simulateQty, product.id);
    settleReferralRewardsForUser(friend.id);
    const newRewards = settleReferralRewardsForUser(user.id);
    return {
      friend: { id: friend.id, name: friend.name },
      newRewards,
      progress: getReferralProgress(user.id, activity.id),
      message: newRewards.length
        ? `好友「${friend.name}」已购买指定商品，你的返还与抽奖资格已到账。`
        : `好友「${friend.name}」已购买指定商品，推荐进度 +1。`,
    };
  },
};
