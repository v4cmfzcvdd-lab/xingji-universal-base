const api = require('../../utils/api');

const TYPE_NAMES = { wheel: '幸运大转盘', lottery: '幸运抽奖', queue: '幸运排队', referral: '推三返一 · 满额抽奖' };

function highlights(a) {
  const c = a.config || {};
  if (a.type === 'wheel' || a.type === 'lottery') {
    const rewards = (c.prizes || []).filter(function (p) { return p.type !== 'thanks'; }).slice(0, 3).map(function (p) { return p.shortName || p.name; });
    return [
      { label: '每日机会', value: (c.dailyLimit || 1) + ' 次' },
      { label: '奖池数量', value: (c.prizes || []).length + ' 档' },
      { label: '热门好礼', value: rewards.slice(0, 2).join(' / ') || '好礼' },
    ];
  }
  if (a.type === 'queue') {
    return [
      { label: '每日取号', value: (c.maxPerDay || 100) + ' 个' },
      { label: '幸运号码', value: (c.luckyPositions || []).slice(0, 4).map(function (n) { return '#' + n; }).join(' ') },
      { label: '幸运好礼', value: (c.luckyReward && c.luckyReward.title) || '专属好礼' },
    ];
  }
  if (a.type === 'referral') {
    return [
      { label: '邀请人数', value: (c.requiredInvites || 3) + ' 位好友' },
      { label: '返还力度', value: c.rewardType === 'fixed' ? '固定 ' + Math.round((c.fixedRewardCents || 0) / 100) + ' 元' : (c.rewardPercent || 100) + '% 返还' },
      { label: '满额抽奖', value: '满 ' + (c.drawThreshold || 500) + ' 人开奖' },
    ];
  }
  return [];
}

Page({
  data: {
    loading: true,
    error: '',
    activities: [],
  },

  onShow() {
    this.loadActivities();
  },

  onPullDownRefresh() {
    this.loadActivities().finally(function () { wx.stopPullDownRefresh(); });
  },

  loadActivities() {
    this.setData({ loading: true, error: '' });
    return api.getActivities().then((res) => {
      const activities = (res.activities || []).map(function (a) {
        const theme = a.theme || {};
        return Object.assign({}, a, {
          gradient: 'background: linear-gradient(140deg, ' + (theme.primary || '#FF6B4A') + ' 0%, ' + (theme.dark || '#3B1F1A') + ' 100%);',
          typeName: TYPE_NAMES[a.type] || '限时活动',
          rows: highlights(a),
        });
      });
      this.setData({ activities: activities, loading: false });
    }).catch((err) => {
      this.setData({ loading: false, error: err.message || '活动加载失败' });
    });
  },

  goActivity(e) {
    wx.navigateTo({ url: '/pages/activity/activity?id=' + e.currentTarget.dataset.id });
  },

  onShareAppMessage() {
    return { title: '星集优选活动中心 · 抽奖、排队、转盘、推三返一', path: '/pages/index/index' };
  },
});
