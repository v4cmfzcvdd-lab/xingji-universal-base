const api = require('../../utils/api');
const format = require('../../utils/format');

const TYPE_NAMES = { wheel: '幸运大转盘', lottery: '幸运抽奖', queue: '幸运排队', referral: '推三返一 · 满额抽奖' };

function pad3(n) {
  const num = Number(n) || 0;
  if (num < 10) return '00' + num;
  if (num < 100) return '0' + num;
  return String(num);
}

function wait(ms) {
  return new Promise(function (resolve) { setTimeout(resolve, ms); });
}

function formatCountdownMs(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = total % 60;
  return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m + ':' + (sec < 10 ? '0' : '') + sec;
}

Page({
  data: {
    loading: true,
    error: '',
    activity: null,
    type: '',
    typeName: '',
    heroStyle: '',
    availableSpins: 0,
    busy: false,
    spinning: false,
    wheelRotation: 0,
    wheelImage: '',
    prizes: [],
    lotteryPrizes: [],
    highlightIndex: -1,
    animating: false,
    queue: null,
    queueBusy: false,
    referral: null,
    simBusy: false,
    rules: [],
    myEvents: [],
    inviteCode: '',
    inviteLink: '',
    result: { open: false, thanks: false, emoji: '🎁', title: '', message: '', note: '' },
  },

  onLoad(options) {
    this.activityId = Number(options.id || 0);
    this.timers = [];
    this.loadActivity(true);
  },

  onUnload() {
    (this.timers || []).forEach(function (t) { clearTimeout(t); clearInterval(t); });
    if (this.referralTimer) { clearInterval(this.referralTimer); this.referralTimer = null; }
  },

  onPullDownRefresh() {
    this.loadActivity(false).finally(function () { wx.stopPullDownRefresh(); });
  },

  noop() {},

  loadActivity(showLoading) {
    if (showLoading) this.setData({ loading: true, error: '' });
    return Promise.all([
      api.getActivity(this.activityId),
      api.getMe().catch(function () { return { user: api.getSessionUser() || null }; }),
    ]).then((res) => {
      const activity = res[0].activity;
      const user = res[1] && res[1].user;
      if (!this.inviteCode && user && user.inviteCode) {
        this.setData({
          inviteCode: user.inviteCode,
          inviteLink: api.config.BASE_URL + '/#/shop?ref=' + user.inviteCode,
        });
      }
      this.applyActivity(activity);
    }).catch((err) => {
      this.setData({ loading: false, error: err.message || '活动加载失败，请稍后再试' });
    });
  },

  applyActivity(activity) {
    const state = activity.state || {};
    const config = activity.config || {};
    const theme = activity.theme || {};
    const type = activity.type;
    const prizes = (config.prizes || []).map(function (p) {
      return { id: p.id, emoji: p.emoji || '🎁', label: p.shortName || p.name || '好礼' };
    });
    const lotteryPrizes = (config.prizes || []).map(function (p) {
      return {
        id: p.id, emoji: p.emoji || '🎁', name: p.name,
        typeLabel: format.prizeTypeLabel(p.type),
        showStock: p.stock >= 0 && p.type !== 'thanks',
        stockText: p.stock >= 0 ? '剩余 ' + p.stock : '',
      };
    });
    const data = {
      activity: activity,
      type: type,
      typeName: TYPE_NAMES[type] || (activity.plugin && activity.plugin.name) || '限时活动',
      heroStyle: 'background: linear-gradient(155deg, ' + (theme.primary || '#FF6B4A') + ' 0%, ' + (theme.dark || '#3B1F1A') + ' 100%);',
      availableSpins: state.availableSpins || 0,
      prizes: prizes,
      lotteryPrizes: lotteryPrizes,
      rules: config.rules || [],
      wheelImage: api.resolveAsset(activity.wheelImageUrl || ('/api/activities/' + activity.id + '/wheel.png')),
      loading: false,
      error: '',
      myEvents: (activity.myEvents || []).map(function (ev) {
        const r = ev.result || {};
        let summary = r.title || (r.prize && r.prize.name) || r.prizeName || '参与活动';
        if (ev.kind === 'queue') summary = r.alreadyJoined ? '排队号 #' + pad3(r.number) : '取号 #' + pad3(r.number) + (r.lucky ? ' · 幸运号' : '');
        return { id: ev.id, summary: summary, timeText: format.fmtTime(ev.createdAt) };
      }),
    };

    if (type === 'queue' && state.queue) {
      const q = state.queue;
      data.queue = {
        currentServingText: q.currentServing ? '#' + pad3(q.currentServing) : '—',
        waitingCount: q.waitingCount,
        servedCount: q.servedCount,
        totalIssued: q.totalIssued,
        maxPerDay: config.maxPerDay || 100,
        luckyText: (config.luckyPositions || []).map(function (n) { return '#' + n; }).join('  '),
        luckyRewardTitle: (config.luckyReward && config.luckyReward.title) || '专属好礼',
        full: q.totalIssued >= (config.maxPerDay || 100),
        mine: q.mine ? {
          numberText: '#' + pad3(q.mine.number),
          status: q.mine.status,
          waiting: q.mine.status === 'waiting',
          position: q.mine.position,
          aheadCount: q.mine.aheadCount,
          estimatedWaitMinutes: q.mine.estimatedWaitMinutes,
          rewardText: (q.mine.reward && q.mine.reward.delivered) ? (q.mine.reward.message || q.mine.reward.title) : '',
        } : null,
      };
    } else {
      data.queue = null;
    }

    if (type === 'referral' && state.referral) {
      const r = state.referral;
      const required = r.requiredInvites || 3;
      const qualified = Math.min(r.qualifiedInvites || 0, required);
      const remaining = Math.max(0, required - qualified);
      const dots = [];
      for (let i = 0; i < required; i += 1) dots.push({ index: i, done: i < qualified });
      const tiers = (r.rewardTiers || []).map(function (t, i) {
        const isPaid = (r.paidTiers || []).indexOf(i + 1) >= 0;
        const reached = (r.qualifiedInvites || 0) >= i + 1;
        let label;
        if (t.rewardType === 'fixed') label = '¥' + ((t.fixedRewardCents || 0) / 100).toFixed(2);
        else label = (t.rewardPercent || 0) + '%' + (r.qualifyingAmountCents > 0 ? '（约¥' + (Math.round(r.qualifyingAmountCents * t.rewardPercent / 100) / 100).toFixed(2) + '）' : '');
        return { index: i, noText: '第 ' + (i + 1) + ' 位', label: label, statusText: isPaid ? '已到账' : (reached ? '结算中' : '待推荐'), paid: isPaid, reached: reached };
      });
      const requireDesignatedProduct = r.requireDesignatedProduct !== false;
      const minCumulativePaidCents = Number(r.minCumulativePaidCents) || 0;
      const cumulativePaidCents = Number(r.cumulativePaidCents) || 0;
      const conditionParts = [];
      if (requireDesignatedProduct) conditionParts.push('购买指定商品');
      if (minCumulativePaidCents > 0) conditionParts.push('累计已支付满 ¥' + (minCumulativePaidCents / 100).toFixed(2).replace(/\.00$/, ''));
      const conditionText = conditionParts.join('，且') || '满足参与条件';
      let titleText;
      if (r.rewarded) titleText = '全部 ' + required + ' 档阶梯奖励已到账（共 ¥' + ((r.rewardCents || 0) / 100).toFixed(2) + '），已获得抽奖资格并进入排队。';
      else if (!r.hasPurchaseQualification) titleText = '参与条件：' + conditionText + '。满足条件后才能获得推荐资格；推荐过程中不退款、不退货。';
      else {
        const nextTier = tiers[Math.min(qualified, Math.max(0, tiers.length - 1))];
        titleText = nextTier ? '还差 ' + remaining + ' 位好友购买指定商品；下一位成功推荐可领第 ' + Math.min(qualified + 1, required) + ' 档奖励 ' + nextTier.label + '。全部 ' + required + ' 档到账后获得抽奖资格。' : '继续邀请好友购买指定商品，完成全部阶梯后获得抽奖资格。';
      }
      const q = r.myQueue || r.queue || null;
      const currentQ = r.queue || null;
      const qDue = Boolean(q && q.drawAt && new Date(q.drawAt).getTime() <= Date.now());
      const timeline = (q && q.timeline) ? q.timeline : [];
      const maxCum = timeline.length ? Math.max(1, timeline[timeline.length - 1].cumulative) : 1;
      const nextRound = (r.myQueue && currentQ && currentQ.roundNo !== r.myQueue.roundNo)
        ? { roundNo: currentQ.roundNo, participants: currentQ.participants, threshold: currentQ.threshold }
        : null;
      const queueInfo = q ? {
        roundNo: q.roundNo,
        participants: q.participants,
        threshold: q.threshold,
        remaining: q.remaining,
        percent: Math.min(100, Math.round((q.participants / Math.max(1, q.threshold)) * 100)),
        thresholdReached: Boolean(q.thresholdReached),
        drawAtIso: q.drawAt || '',
        drawAtText: q.drawAt ? format.fmtTime(q.drawAt) : '',
        drawCountdownText: q.drawAt ? formatCountdownMs(new Date(q.drawAt).getTime() - Date.now()) : '',
        drawDue: qDue,
        timeline: timeline.map(function (day) {
          return { date: day.date.slice(5), cumulative: day.cumulative, added: day.added, width: Math.max(3, Math.round((day.cumulative / maxCum) * 100)) };
        }),
        prizePublic: Boolean(r.prizePublic),
        poolText: ((q.poolCents || 0) / 100).toFixed(2),
        poolIncrementText: ((q.poolIncrementCents || 0) / 100).toFixed(2),
        poolCapText: ((q.poolCapCents || 0) / 100).toFixed(2),
        poolReachedCap: Boolean(q.poolReachedCap),
        nextRound: nextRound,
      } : null;
      let drawText;
      if (r.lotteryDrawn) drawText = '你已参加本轮满额抽奖，结果如下。';
      else if (!r.lotteryEligible) drawText = '成功推荐并拿到全部返还后，才获得抽奖资格并进入排队；没有资格不能抽奖。';
      else if (q && !q.thresholdReached) drawText = '你正在第 ' + q.roundNo + ' 轮排队，当前 ' + q.participants + ' / ' + q.threshold + ' 人，还差 ' + q.remaining + ' 人满额后开始 24 小时倒计时。';
      else if (q && q.thresholdReached && !qDue) drawText = '本轮满 ' + q.threshold + ' 人，已开始 24 小时倒计时；倒计时结束后可抽奖一次。';
      else if (q && qDue) drawText = '倒计时已结束，抽奖开启；每位本轮资格用户可抽奖一次。';
      else drawText = '排队信息同步中，请稍后刷新。';
      const draw = r.lotteryDraw || null;
      const drawResultText = draw ? ((draw.reward && (draw.reward.message || draw.reward.title)) || (draw.prize && draw.prize.name) || '已抽奖') : '';
      let drawButtonText = '立即参加满额抽奖';
      if (!r.lotteryEligible) drawButtonText = '完成推荐并拿到返还后可抽奖';
      else if (!q || !q.thresholdReached) drawButtonText = '排队中 · 满 ' + (q ? q.threshold : (r.drawThreshold || 500)) + ' 人后开始 24 小时倒计时';
      else if (!qDue) drawButtonText = '距离开奖 ' + formatCountdownMs(new Date(q.drawAt).getTime() - Date.now());
      const heroMeta = r.lotteryDrawn ? '已完成本轮抽奖' : r.lotteryEligible ? (q && q.thresholdReached ? (qDue ? '满额抽奖已开启' : '排队倒计时中') : '排队中') : r.hasPurchaseQualification ? '推荐进度 ' + qualified + ' / ' + required : '满足参与条件解锁推荐资格';
      data.referral = {
        required: required,
        qualifiedInvites: r.qualifiedInvites || 0,
        cycleText: qualified + ' / ' + required,
        badgeText: (r.rewardCents || 0) > 0 ? '已到账 ¥' + ((r.rewardCents || 0) / 100).toFixed(2) : (r.hasPurchaseQualification ? '已获得推荐资格' : '待满足参与条件'),
        conditionText: conditionText,
        requireDesignatedProduct: requireDesignatedProduct,
        minCumulativePaidCents: minCumulativePaidCents,
        cumulativePaidCents: cumulativePaidCents,
        cumulativePaidText: (cumulativePaidCents / 100).toFixed(2),
        minPaidText: (minCumulativePaidCents / 100).toFixed(2).replace(/\.00$/, ''),
        paidPercent: minCumulativePaidCents > 0 ? Math.min(100, Math.round((cumulativePaidCents / minCumulativePaidCents) * 100)) : 100,
        amountGateTip: cumulativePaidCents >= minCumulativePaidCents
          ? '已满足累计金额门槛' + (requireDesignatedProduct ? '，并需购买指定商品' : '')
          : '还差 ¥' + Math.max(0, (minCumulativePaidCents - cumulativePaidCents) / 100).toFixed(2) + (requireDesignatedProduct ? '，并需购买指定商品' : ''),
        titleText: titleText,
        dots: dots,
        rewardTiers: tiers,
        queueInfo: queueInfo,
        hasPurchaseQualification: Boolean(r.hasPurchaseQualification),
        rewarded: Boolean(r.rewarded),
        qualifyingProducts: (r.qualifyingProducts || []).map(function (p) {
          return { id: p.id, title: p.title, image: api.resolveAsset(p.image), priceText: '¥' + (p.priceCents / 100).toFixed(2), soldOut: p.stock <= 0 };
        }),
        heroMeta: heroMeta,
        invitedCount: r.invitedCount || 0,
        invitedFriends: (r.invitedFriends || []).map(function (f) {
          return {
            id: f.id, name: f.name, avatarChar: (f.name || '好').slice(0, 1),
            timeText: format.fmtTime(f.joinedAt),
            statusText: f.counted ? '已成功推荐' : (f.qualified ? '已购买（不计入）' : '待购买指定商品'),
            done: Boolean(f.counted),
          };
        }),
        rewards: (r.rewards || []).map(function (x) {
          return {
            id: x.id, title: x.title, timeText: format.fmtTime(x.createdAt),
            amountText: x.amountCents > 0 ? '+¥' + (x.amountCents / 100).toFixed(2) : '已发放',
          };
        }),
        drawPool: r.prizePublic ? (r.drawPool || []).map(function (p) {
          return { id: p.id, emoji: p.emoji || '🎁', name: p.name };
        }) : [],
        lotteryEligible: Boolean(r.lotteryEligible),
        drawOpen: Boolean(r.lotteryEligible && !r.lotteryDrawn && qDue),
        lotteryDrawn: Boolean(r.lotteryDrawn),
        drawThreshold: r.drawThreshold || 500,
        eligibleParticipants: q ? q.participants : 0,
        remainingForDraw: q ? q.remaining : (r.drawThreshold || 500),
        drawText: drawText,
        drawResultText: drawResultText,
        drawButtonText: drawButtonText,
        drawButtonDisabled: !r.lotteryEligible || Boolean(r.lotteryDrawn) || !qDue,
      };
    } else {
      data.referral = null;
    }

    this.setData(data);
    if (activity && activity.name) wx.setNavigationBarTitle({ title: activity.name });
    if (this.referralTimer) { clearInterval(this.referralTimer); this.referralTimer = null; }
    if (type === 'referral' && data.referral && data.referral.queueInfo && data.referral.queueInfo.drawAtIso && !data.referral.queueInfo.drawDue) {
      const that = this;
      this.referralTimer = setInterval(function () {
        const r = that.data.referral;
        if (!r || !r.queueInfo) return;
        const ms = new Date(r.queueInfo.drawAtIso).getTime() - Date.now();
        if (ms <= 0) {
          clearInterval(that.referralTimer);
          that.referralTimer = null;
          that.loadActivity(false);
          return;
        }
        const text = formatCountdownMs(ms);
        that.setData({ 'referral.queueInfo.drawCountdownText': text, 'referral.drawButtonText': '距离开奖 ' + text });
      }, 1000);
    }
  },

  showResult(draw) {
    const prize = draw.prize || {};
    const thanks = draw.type === 'thanks' || draw.label === '谢谢参与' || prize.type === 'thanks';
    const type = prize.type || draw.type;
    this.setData({
      result: {
        open: true,
        thanks: thanks,
        emoji: thanks ? '🍀' : (draw.emoji || prize.emoji || '🎁'),
        title: thanks ? '差一点点，好运在下一把' : ('恭喜获得 ' + (draw.title || draw.label || prize.name || '好礼')),
        message: draw.message || '',
        note: this.data.type === 'referral' ? '满额抽奖结果已记录，每位获得资格的用户仅可抽奖一次。' : (thanks ? '每日次数 0 点刷新，明天再来试试手气。' : (type === 'physical' ? '实物奖品已登记，请留意客服联系。' : '奖励已发放到你的账户，可在「我的」中查看。')),
      },
    });
  },

  closeResult() {
    const result = this.data.result;
    this.setData({ result: Object.assign({}, result, { open: false }) });
  },

  spinWheel() {
    if (this.data.busy || this.data.spinning) return;
    if (this.data.availableSpins <= 0) { wx.showToast({ title: '今日抽奖次数已用完', icon: 'none' }); return; }
    this.setData({ busy: true });
    const that = this;
    api.joinActivity(this.activityId).then(function (res) {
      const draw = res.result;
      const prizes = that.data.prizes || [];
      const n = Math.max(2, prizes.length);
      const sector = 360 / n;
      const rotation = that.data.wheelRotation || 0;
      const base = ((rotation % 360) + 360) % 360;
      const targetMod = (360 - (draw.prizeIndex * sector + sector / 2)) % 360;
      const delta = (targetMod - base + 360) % 360;
      that.setData({ busy: false, spinning: true, wheelRotation: rotation + 360 * 5 + delta });
      const timer = setTimeout(function () {
        that.setData({ spinning: false });
        that.showResult(draw);
        if (res.activity) that.applyActivity(res.activity);
      }, 4400);
      that.timers.push(timer);
    }).catch(function (err) {
      that.setData({ busy: false });
      wx.showToast({ title: err.message || '抽奖失败，请稍后再试', icon: 'none' });
      that.loadActivity(false);
    });
  },

  spinLottery() {
    if (this.data.busy) return;
    if (this.data.availableSpins <= 0) { wx.showToast({ title: '今日抽奖次数已用完', icon: 'none' }); return; }
    this.setData({ busy: true });
    const that = this;
    api.joinActivity(this.activityId).then(function (res) {
      return that.runLotteryAnimation(res, 950);
    }).catch(function (err) {
      that.setData({ busy: false, animating: false, highlightIndex: -1 });
      wx.showToast({ title: err.message || '抽奖失败，请稍后再试', icon: 'none' });
      that.loadActivity(false);
    });
  },

  joinReferralLottery() {
    if (this.data.busy) return;
    const r = this.data.referral;
    if (!r) return;
    if (!r.lotteryEligible) {
      wx.showToast({ title: '成功推荐并拿到返还后才能获得抽奖资格', icon: 'none' });
      return;
    }
    if (!r.queueInfo || !r.queueInfo.thresholdReached) {
      wx.showToast({ title: '满 ' + r.drawThreshold + ' 人后开始 24 小时倒计时，还差 ' + r.remainingForDraw + ' 人', icon: 'none' });
      return;
    }
    if (!r.queueInfo.drawDue) {
      wx.showToast({ title: '本轮倒计时尚未结束，请等待开奖', icon: 'none' });
      return;
    }
    if (r.lotteryDrawn) {
      wx.showToast({ title: '你已参加过本次满额抽奖', icon: 'none' });
      return;
    }
    this.setData({ busy: true });
    const that = this;
    api.joinActivity(this.activityId).then(function (res) {
      that.setData({ busy: false });
      that.showResult(res.result);
      if (res.activity) that.applyActivity(res.activity);
    }).catch(function (err) {
      that.setData({ busy: false });
      wx.showToast({ title: err.message || '抽奖失败，请稍后再试', icon: 'none' });
      that.loadActivity(false);
    });
  },

  runLotteryAnimation(res, duration) {
    const that = this;
    const draw = res.result;
    const pool = this.data.lotteryPrizes || [];
    if (pool.length) {
      this.setData({ animating: true, highlightIndex: 0 });
      if (this.animTimer) clearInterval(this.animTimer);
      this.animTimer = setInterval(function () {
        const next = (that.data.highlightIndex + 1) % pool.length;
        that.setData({ highlightIndex: next });
      }, 85);
    }
    return wait(duration).then(function () {
      if (that.animTimer) { clearInterval(that.animTimer); that.animTimer = null; }
      that.setData({ animating: false, highlightIndex: -1, busy: false });
      that.showResult(draw);
      if (res.activity) that.applyActivity(res.activity);
    });
  },

  joinQueue() {
    if (this.data.queueBusy) return;
    if (this.data.queue && this.data.queue.full) { wx.showToast({ title: '今日排队号已发完', icon: 'none' }); return; }
    this.setData({ queueBusy: true });
    const that = this;
    api.joinActivity(this.activityId).then(function (res) {
      that.setData({ queueBusy: false });
      const r = res.result || {};
      if (r.alreadyJoined) wx.showToast({ title: r.message || '你已取号', icon: 'none' });
      else if (r.lucky && r.reward) wx.showToast({ title: '幸运号！奖励已发放', icon: 'success' });
      else wx.showToast({ title: r.message || '取号成功', icon: 'success' });
      if (res.activity) that.applyActivity(res.activity);
    }).catch(function (err) {
      that.setData({ queueBusy: false });
      wx.showToast({ title: err.message || '取号失败，请稍后再试', icon: 'none' });
      that.loadActivity(false);
    });
  },

  refreshQueue() {
    this.loadActivity(false);
  },

  copyInvite() {
    const link = this.data.inviteLink;
    if (!link) return;
    wx.setClipboardData({ data: link, success: function () { wx.showToast({ title: '邀请链接已复制', icon: 'success' }); } });
  },

  onShareAppMessage() {
    const a = this.data.activity;
    const code = this.data.inviteCode;
    let path = '/pages/index/index';
    if (code) path += '?ref=' + code;
    return {
      title: a ? (a.name + '｜' + a.subtitle) : '星集优选活动中心',
      path: path,
      imageUrl: this.data.type === 'wheel' ? this.data.wheelImage : '',
    };
  },
});
