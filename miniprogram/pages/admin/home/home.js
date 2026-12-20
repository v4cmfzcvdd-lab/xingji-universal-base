const api = require('../../../utils/api');
const format = require('../../../utils/format');

const SEVERITY_TEXT = { critical: '严重', high: '高', medium: '中', low: '低', healthy: '健康' };
const WATCHDOG_TEXT = { critical: '严重异常', warning: '存在预警', healthy: '运行正常', unknown: '启动中' };

Page({
  data: {
    adminUser: null,
    adminAvatar: '老',
    loading: true,
    error: '',
    uploading: false,
    stats: {
      gmvText: '¥0', orders: 0, visitors: 0, newMembers: 0, lowStock: 0, pendingShipments: 0,
      score: '—', severityText: '待巡检', securitySummary: '暂无安全巡检报告', watchdogText: '启动中',
      dayKey: '',
    },
    releaseBusy: false,
  },

  onLoad() {
    if (!api.hasAdminToken()) {
      wx.redirectTo({ url: '/pages/admin/login/login' });
      return;
    }
    const adminUser = api.getAdminUser();
    this.setData({ adminUser: adminUser, adminAvatar: (adminUser && adminUser.name ? adminUser.name.slice(0, 1) : '老') });
  },

  onShow() {
    if (!api.hasAdminToken()) {
      wx.redirectTo({ url: '/pages/admin/login/login' });
      return;
    }
    const adminUser = api.getAdminUser() || this.data.adminUser;
    this.setData({ adminUser: adminUser, adminAvatar: (adminUser && adminUser.name ? adminUser.name.slice(0, 1) : '老') });
    this.loadDashboard();
  },

  onPullDownRefresh() {
    this.loadDashboard().finally(function () { wx.stopPullDownRefresh(); });
  },

  loadDashboard() {
    this.setData({ loading: true, error: '' });
    return api.adminRequest('/dashboard').then((data) => {
      const m = data.metrics || {};
      const today = m.today || {};
      const totals = m.totals || {};
      const report = data.latestReport;
      const watchdog = data.watchdog || {};
      this.setData({
        loading: false,
        stats: {
          gmvText: format.money(today.gmvCents || 0),
          orders: today.orders || 0,
          visitors: today.visitors || 0,
          newMembers: today.newMembers || 0,
          lowStock: totals.lowStock || 0,
          pendingShipments: totals.pendingShipments || 0,
          score: report ? String(report.score) : '—',
          severityText: report ? (SEVERITY_TEXT[report.severity] || report.severity) : '待巡检',
          securitySummary: report ? report.summary : '暂无安全巡检报告，可在电脑后台「运维安全」中立即巡检。',
          watchdogText: WATCHDOG_TEXT[watchdog.status] || '未知',
          dayKey: m.dayKey || '',
        },
      });
    }).catch((err) => {
      if (err.needAdminLogin || err.status === 401) {
        wx.redirectTo({ url: '/pages/admin/login/login' });
        return;
      }
      this.setData({ loading: false, error: err.message || '数据加载失败' });
    });
  },

  scanListing() {
    const that = this;
    wx.scanCode({
      onlyFromCamera: false,
      scanType: ['barCode', 'qrCode'],
      success: function (res) {
        const code = String(res.result || '').trim();
        if (!code) { wx.showToast({ title: '没有识别到条码内容', icon: 'none' }); return; }
        wx.navigateTo({ url: '/pages/admin/listing/listing?mode=scan&code=' + encodeURIComponent(code) });
      },
      fail: function (err) {
        if (err && /cancel/.test(err.errMsg || '')) return;
        wx.showToast({ title: '扫码失败，请重试或手动登录电脑后台上架', icon: 'none' });
      },
    });
  },

  choosePhoto() {
    const that = this;
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sourceType: ['camera', 'album'],
      sizeType: ['compressed'],
      success: function (res) {
        const file = res.tempFiles && res.tempFiles[0];
        if (!file) return;
        that.uploadPhoto(file.tempFilePath);
      },
    });
  },

  uploadPhoto(filePath) {
    if (this.data.uploading) return;
    this.setData({ uploading: true });
    const that = this;
    api.adminUpload('/ai/listing/draft', filePath, { withComparison: 'true' }).then(function (res) {
      wx.setStorageSync(api.KEYS.ADMIN_DRAFT, { draft: res.draft, comparison: res.comparison });
      that.setData({ uploading: false });
      wx.navigateTo({ url: '/pages/admin/listing/listing?mode=photo' });
    }).catch(function (err) {
      that.setData({ uploading: false });
      if (err.needAdminLogin) {
        wx.redirectTo({ url: '/pages/admin/login/login' });
        return;
      }
      wx.showModal({ title: 'AI 识别失败', content: err.message || '图片上传失败，请重试', showCancel: false, confirmColor: '#FF5A3C' });
    });
  },

  scanRelease() {
    if (this.data.releaseBusy) return;
    const that = this;
    wx.scanCode({
      onlyFromCamera: false,
      scanType: ['qrCode'],
      success: function (res) {
        const text = String(res.result || '');
        const match = text.match(/[?&]token=([^&#\s]+)/i);
        if (!match) {
          wx.showModal({ title: '未识别到发布令牌', content: '请扫描电脑后台「小程序发布」页面生成的最新发布确认二维码。', showCancel: false, confirmColor: '#FF5A3C' });
          return;
        }
        that.setData({ releaseBusy: true });
        api.rawRequest('/releases/confirm', {
          method: 'POST', token: wx.getStorageSync(api.KEYS.ADMIN_TOKEN), data: { token: decodeURIComponent(match[1]) },
        }).then(function (result) {
          that.setData({ releaseBusy: false });
          const job = result.job || {};
          wx.showModal({
            title: result.alreadyConfirmed ? '该发布任务已确认' : '发布确认成功',
            content: '版本 v' + (job.version || '') + ' 已确认，当前状态：' + (job.status === 'queued' ? '排队中' : job.status === 'running' ? '上传中' : job.status || '处理中') + '。系统正在上传代码并进入审核流程，请到电脑后台「发布中心」查看实时日志。',
            showCancel: false, confirmColor: '#FF5A3C',
          });
        }).catch(function (err) {
          that.setData({ releaseBusy: false });
          if (err.status === 401 || err.status === 403) {
            api.clearAdminSession();
            wx.showModal({ title: '需要管理员权限', content: '当前登录状态已失效，请重新登录管理员账号后再扫码确认。', showCancel: false, success: function () { wx.redirectTo({ url: '/pages/admin/login/login' }); } });
            return;
          }
          wx.showModal({ title: '确认发布失败', content: err.message || '请稍后重试', showCancel: false, confirmColor: '#FF5A3C' });
        });
      },
    });
  },

  goListing() {
    wx.navigateTo({ url: '/pages/admin/listing/listing?mode=manual' });
  },

  logout() {
    const that = this;
    wx.showModal({
      title: '退出管理后台',
      content: '确定退出管理员登录状态吗？',
      confirmColor: '#FF5A3C',
      success: function (res) {
        if (!res.confirm) return;
        api.clearAdminSession();
        wx.redirectTo({ url: '/pages/admin/login/login' });
      },
    });
  },

  goShop() {
    wx.switchTab({ url: '/pages/index/index' });
  },

  copyBotInfo() {
    wx.setClipboardData({ data: '在微信里向星集 AI 店长发送「今日日报」「服务器状态」「库存预警」即可管理商城；首次使用请先在电脑后台「Bot 助理」确认你的企业微信官方身份。', success: function () { wx.showToast({ title: '已复制说明', icon: 'success' }); } });
  },
});
