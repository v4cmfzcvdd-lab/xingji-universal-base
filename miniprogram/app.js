const api = require('./utils/api');

App({
  globalData: {
    user: null,
    ready: null,
  },
  onLaunch(options) {
    const ref = options && options.query && options.query.ref;
    if (ref) {
      api.captureRef(ref);
    } else {
      api.ensureSession().catch(function () { /* 页面请求时会重试 */ });
    }
    this.refreshUserSilently();
  },
  onShow(options) {
    const ref = options && options.query && options.query.ref;
    if (ref) {
      api.captureRef(ref).then(() => this.refreshUserSilently());
    }
  },
  refreshUserSilently() {
    return api.refreshUser().then((user) => {
      if (user) this.globalData.user = user;
      return user;
    }).catch(function () { return null; });
  },
  getUser() {
    return this.globalData.user || api.getSessionUser();
  },
  currentRoute() {
    const pages = getCurrentPages();
    if (!pages.length) return '';
    return pages[pages.length - 1].route || '';
  },
});
