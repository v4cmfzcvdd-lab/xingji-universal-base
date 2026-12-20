const api = require('../../../utils/api');

Page({
  data: {
    username: '',
    password: '',
    busy: false,
    error: '',
  },

  onLoad() {
    if (api.hasAdminToken()) {
      wx.redirectTo({ url: '/pages/admin/home/home' });
      return;
    }
  },

  onInput(e) {
    const field = e.currentTarget.dataset.field;
    const patch = {};
    patch[field] = e.detail.value;
    this.setData(patch);
  },

  submit() {
    if (this.data.busy) return;
    const username = (this.data.username || '').trim();
    const password = this.data.password || '';
    if (!username || !password) {
      this.setData({ error: '请输入管理员账号和密码' });
      return;
    }
    this.setData({ busy: true, error: '' });
    const that = this;
    api.adminLogin(username, password).then(function (user) {
      that.setData({ busy: false });
      wx.showToast({ title: '欢迎回来，' + (user.name || '管理员'), icon: 'success' });
      setTimeout(function () { wx.redirectTo({ url: '/pages/admin/home/home' }); }, 450);
    }).catch(function (err) {
      that.setData({ busy: false, error: err.message || '登录失败，请检查账号密码' });
    });
  },

  backShop() {
    wx.switchTab({ url: '/pages/index/index' });
  },
});
