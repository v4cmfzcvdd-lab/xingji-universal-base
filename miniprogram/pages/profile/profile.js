const api = require('../../utils/api');
const format = require('../../utils/format');

Page({
  data: {
    loading: true,
    error: '',
    user: null,
    userAvatar: '星',
    walletText: '¥0',
    points: 0,
    usableCouponCount: 0,
    coupons: [],
    referralId: 0,
    adminLoggedIn: false,
  },

  onShow() {
    this.setData({ adminLoggedIn: api.hasAdminToken() });
    this.loadProfile();
  },

  onPullDownRefresh() {
    this.loadProfile().finally(function () { wx.stopPullDownRefresh(); });
  },

  loadProfile() {
    this.setData({ loading: true, error: '' });
    return Promise.all([
      api.getMe(),
      api.getCoupons(),
      api.getActivities(),
    ]).then((res) => {
      const user = res[0].user || {};
      const allCoupons = res[1].coupons || [];
      const unused = allCoupons.filter(function (c) { return c.status === 'unused'; });
      const referral = (res[2].activities || []).find(function (a) { return a.type === 'referral'; });
      this.setData({
        loading: false,
        user: user,
        userAvatar: (user.name || '星').slice(0, 1),
        points: user.points || 0,
        walletText: format.money(user.walletCents || 0),
        usableCouponCount: unused.length,
        coupons: unused.slice(0, 4).map(function (c) {
          return {
            id: c.id, title: c.title, valueText: format.couponValueText(c),
            kindLabel: format.couponKindLabel(c.kind),
            minText: c.minSpendCents > 0 ? '满 ¥' + (c.minSpendCents / 100) + ' 可用' : '无门槛',
            expiresText: format.fmtDate(c.expiresAt) + ' 到期',
          };
        }),
        referralId: referral ? referral.id : 0,
      });
    }).catch((err) => {
      this.setData({ loading: false, error: err.message || '个人中心加载失败' });
    });
  },

  editName() {
    const that = this;
    const current = (this.data.user && this.data.user.name) || '';
    wx.showModal({
      title: '修改昵称',
      editable: true,
      placeholderText: '输入你的昵称',
      content: current,
      confirmColor: '#FF5A3C',
      success: function (res) {
        if (!res.confirm) return;
        const name = String(res.content || '').trim();
        if (!name) { wx.showToast({ title: '昵称不能为空', icon: 'none' }); return; }
        api.updateProfile(name).then(function () {
          wx.showToast({ title: '昵称已更新', icon: 'success' });
          that.loadProfile();
        }).catch(function (err) {
          wx.showToast({ title: err.message || '修改失败', icon: 'none' });
        });
      },
    });
  },

  copyInvite() {
    const user = this.data.user;
    if (!user) return;
    const link = api.config.BASE_URL + '/#/shop?ref=' + user.inviteCode;
    wx.setClipboardData({ data: link, success: function () { wx.showToast({ title: '邀请链接已复制', icon: 'success' }); } });
  },

  goOrders() {
    wx.navigateTo({ url: '/pages/orders/orders' });
  },

  goReferral() {
    const id = this.data.referralId;
    if (id) wx.navigateTo({ url: '/pages/activity/activity?id=' + id });
    else wx.switchTab({ url: '/pages/activities/activities' });
  },

  goShopping() {
    wx.switchTab({ url: '/pages/index/index' });
  },

  goActivities() {
    wx.switchTab({ url: '/pages/activities/activities' });
  },

  goAdmin() {
    if (this.data.adminLoggedIn) wx.navigateTo({ url: '/pages/admin/home/home' });
    else wx.navigateTo({ url: '/pages/admin/login/login' });
  },
});
