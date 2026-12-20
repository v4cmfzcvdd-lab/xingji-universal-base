const config = require('../config');

const KEYS = {
  TOKEN: 'xj_token',
  USER: 'xj_user',
  ADMIN_TOKEN: 'xj_admin_token',
  ADMIN_USER: 'xj_admin_user',
  PENDING_REF: 'xj_pending_ref',
  ADMIN_DRAFT: 'xj_admin_draft',
};

let initPromise = null;
let sessionInitialized = false;

function rawRequest(path, options) {
  const opts = options || {};
  return new Promise(function (resolve, reject) {
    const header = { 'Content-Type': 'application/json' };
    const token = opts.token || '';
    if (token) header.Authorization = 'Bearer ' + token;
    wx.request({
      url: config.BASE_URL + '/api' + path,
      method: opts.method || 'GET',
      data: opts.data,
      header: header,
      timeout: opts.timeout || 20000,
      success: function (res) {
        const body = res.data;
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve(body);
          return;
        }
        const err = new Error((body && body.error) || ('请求失败（' + res.statusCode + '）'));
        err.status = res.statusCode;
        err.data = body;
        reject(err);
      },
      fail: function (e) {
        const err = new Error('网络连接失败，请确认后端服务已启动并在 config.js 中配置了正确地址');
        err.network = true;
        err.detail = e && e.errMsg;
        reject(err);
      },
    });
  });
}

function qs(params) {
  const parts = [];
  Object.keys(params || {}).forEach(function (key) {
    const value = params[key];
    if (value !== undefined && value !== null && value !== '') {
      parts.push(encodeURIComponent(key) + '=' + encodeURIComponent(value));
    }
  });
  return parts.length ? '?' + parts.join('&') : '';
}

function wxLoginCode() {
  return new Promise(function (resolve) {
    wx.login({
      success: function (res) { resolve(res.code || ''); },
      fail: function () { resolve(''); },
    });
  });
}

function storeUser(user) {
  if (user) {
    wx.setStorageSync(KEYS.USER, user);
    try { getApp().globalData.user = user; } catch (e) { /* ignore */ }
  }
}

async function bindPendingRef(token) {
  const ref = wx.getStorageSync(KEYS.PENDING_REF);
  if (!ref) return;
  try {
    const result = await rawRequest('/auth/bind-referral', { method: 'POST', token: token, data: { refCode: ref } });
    if (result && result.user) storeUser(result.user);
    wx.removeStorageSync(KEYS.PENDING_REF);
  } catch (e) {
    if (e.status === 400) wx.removeStorageSync(KEYS.PENDING_REF);
  }
}

async function doInitSession() {
  let token = wx.getStorageSync(KEYS.TOKEN);
  if (token) {
    if (wx.getStorageSync(KEYS.PENDING_REF)) await bindPendingRef(token);
    if (!wx.getStorageSync(KEYS.USER)) {
      try {
        const me = await rawRequest('/auth/me', { token: token });
        if (me && me.user) storeUser(me.user);
      } catch (e) {
        if (e.status === 401) {
          wx.removeStorageSync(KEYS.TOKEN);
          token = '';
        }
      }
    }
    if (token) return;
  }
  const pendingRef = wx.getStorageSync(KEYS.PENDING_REF);
  const code = await wxLoginCode();
  if (!code) throw new Error('微信登录失败：未获取到 wx.login code，请重试');
  const payload = { code: code };
  if (pendingRef) payload.refCode = pendingRef;
  const result = await rawRequest('/auth/wechat/mini', { method: 'POST', data: payload });
  wx.setStorageSync(KEYS.TOKEN, result.token);
  storeUser(result.user);
  if (pendingRef) wx.removeStorageSync(KEYS.PENDING_REF);
}

function ensureSession() {
  if (sessionInitialized && wx.getStorageSync(KEYS.TOKEN)) return Promise.resolve();
  if (initPromise) return initPromise;
  initPromise = doInitSession()
    .then(function () { sessionInitialized = true; })
    .catch(function (err) { throw err; })
    .finally(function () { initPromise = null; });
  return initPromise;
}

function request(path, options) {
  const opts = options || {};
  return ensureSession().then(function () {
    return rawRequest(path, Object.assign({}, opts, { token: wx.getStorageSync(KEYS.TOKEN) }));
  });
}

function captureRef(ref) {
  if (!ref) return Promise.resolve();
  const clean = String(ref).trim().toUpperCase();
  if (!/^[A-Z0-9]{4,20}$/.test(clean)) return Promise.resolve();
  wx.setStorageSync(KEYS.PENDING_REF, clean);
  return ensureSession().catch(function () { /* 由页面请求时再次重试 */ });
}

function refreshUser() {
  return ensureSession().then(function () {
    return rawRequest('/auth/me', { token: wx.getStorageSync(KEYS.TOKEN) });
  }).then(function (res) {
    if (res && res.user) storeUser(res.user);
    return res && res.user;
  });
}

function getSessionUser() {
  return wx.getStorageSync(KEYS.USER) || null;
}

function updateProfile(name) {
  return request('/auth/me', { method: 'PATCH', data: { name: name } }).then(function (res) {
    if (res && res.user) storeUser(res.user);
    return res && res.user;
  });
}

// ------------------------- 商城公开接口 -------------------------
const getMeta = function () { return rawRequest('/meta'); };
const getProducts = function (query) { return rawRequest('/products' + qs(query || {})); };
const getProduct = function (id) { return rawRequest('/products/' + id); };
const getActivities = function () { return rawRequest('/activities'); };
const getActivity = function (id) { return request('/activities/' + id); };
const joinActivity = function (id) { return request('/activities/' + id + '/join', { method: 'POST', data: {} }); };
const getMe = function () { return request('/auth/me'); };
const getCoupons = function () { return request('/coupons'); };
const getOrders = function () { return request('/orders'); };
const createOrder = function (payload) { return request('/orders', { method: 'POST', data: payload }); };
const getOrder = function (id) { return request('/orders/' + id); };

function sleep(ms) {
  return new Promise(function (resolve) { setTimeout(resolve, ms); });
}

function invokeRequestPayment(payParams) {
  return new Promise(function (resolve, reject) {
    wx.requestPayment({
      timeStamp: String(payParams.timeStamp),
      nonceStr: String(payParams.nonceStr),
      package: String(payParams['package']),
      signType: payParams.signType || 'RSA',
      paySign: String(payParams.paySign),
      success: function () { resolve(); },
      fail: function (err) {
        const cancelled = /cancel/i.test((err && err.errMsg) || '');
        const e = new Error(cancelled ? '已取消支付' : '微信支付未完成，请重试');
        e.code = cancelled ? 'CANCELLED' : 'PAY_FAILED';
        e.detail = err && err.errMsg;
        reject(e);
      },
    });
  });
}

async function waitForOrderPaid(orderId, attempts) {
  const max = attempts || 8;
  let synced = false;
  for (let i = 0; i < max; i += 1) {
    const token = wx.getStorageSync(KEYS.TOKEN);
    try {
      const res = await rawRequest('/orders/' + orderId, { token: token });
      if (res && res.order && res.order.status === 'paid') return { paid: true, order: res.order };
    } catch (e) { /* 轮询失败继续重试 */ }
    // 回调偶尔延迟：主动让服务端向微信查单一次，仍以订单最终状态为准。
    if (i >= 1 && !synced) {
      synced = true;
      try {
        const sync = await rawRequest('/payments/wechat/sync', { method: 'POST', token: token, data: { orderId: orderId } });
        if (sync && sync.paid) {
          const res = await rawRequest('/orders/' + orderId, { token: token });
          if (res && res.order && res.order.status === 'paid') return { paid: true, order: res.order };
        }
      } catch (e) { /* 查单失败继续轮询 */ }
    }
    await sleep(700);
  }
  return { paid: false, pending: true };
}

// 小程序真实微信支付：服务端预下单 → wx.requestPayment → 轮询微信支付回调结算结果。
const payOrder = function (orderId) {
  return request('/payments/wechat/prepay', { method: 'POST', data: { orderId: orderId, channel: 'mini' } }).then(function (res) {
    return invokeRequestPayment(res.payParams).then(function () {
      return waitForOrderPaid(orderId);
    });
  });
};

// ------------------------- 管理端接口 -------------------------
function adminToken() {
  return wx.getStorageSync(KEYS.ADMIN_TOKEN) || '';
}

function adminRequest(path, options) {
  const opts = options || {};
  const token = adminToken();
  if (!token) {
    const err = new Error('请先登录管理员账号');
    err.status = 401;
    err.needAdminLogin = true;
    return Promise.reject(err);
  }
  return rawRequest('/admin' + path, Object.assign({}, opts, { token: token })).catch(function (err) {
    if (err.status === 401) {
      clearAdminSession();
      err.needAdminLogin = true;
    }
    throw err;
  });
}

function adminLogin(username, password) {
  return rawRequest('/auth/login', { method: 'POST', data: { username: username, password: password } }).then(function (res) {
    wx.setStorageSync(KEYS.ADMIN_TOKEN, res.token);
    wx.setStorageSync(KEYS.ADMIN_USER, res.user);
    return res.user;
  });
}

function clearAdminSession() {
  wx.removeStorageSync(KEYS.ADMIN_TOKEN);
  wx.removeStorageSync(KEYS.ADMIN_USER);
}

function getAdminUser() {
  return wx.getStorageSync(KEYS.ADMIN_USER) || null;
}

function hasAdminToken() {
  return Boolean(adminToken());
}

function adminUpload(path, filePath, formData) {
  return new Promise(function (resolve, reject) {
    const token = adminToken();
    if (!token) {
      const err = new Error('请先登录管理员账号');
      err.needAdminLogin = true;
      reject(err);
      return;
    }
    wx.uploadFile({
      url: config.BASE_URL + '/api/admin' + path,
      filePath: filePath,
      name: 'image',
      formData: formData || {},
      header: { Authorization: 'Bearer ' + token },
      timeout: 60000,
      success: function (res) {
        let body = null;
        try { body = JSON.parse(res.data); } catch (e) { body = null; }
        if (res.statusCode >= 200 && res.statusCode < 300 && body) {
          resolve(body);
          return;
        }
        if (res.statusCode === 401) clearAdminSession();
        const err = new Error((body && body.error) || ('上传失败（' + res.statusCode + '）'));
        err.status = res.statusCode;
        err.needAdminLogin = res.statusCode === 401;
        reject(err);
      },
      fail: function () {
        reject(new Error('图片上传失败，请检查网络后重试'));
      },
    });
  });
}

function resolveAsset(path) {
  if (!path) return '';
  if (/^(https?:)?\/\//i.test(path) || String(path).indexOf('data:') === 0) return path;
  return config.BASE_URL + (String(path).charAt(0) === '/' ? path : '/' + path);
}

module.exports = {
  KEYS,
  config,
  rawRequest,
  ensureSession,
  captureRef,
  refreshUser,
  getSessionUser,
  updateProfile,
  resolveAsset,
  getMeta,
  getProducts,
  getProduct,
  getActivities,
  getActivity,
  joinActivity,
  getMe,
  getCoupons,
  getOrders,
  getOrder,
  createOrder,
  payOrder,
  adminRequest,
  adminLogin,
  adminLogout: clearAdminSession,
  clearAdminSession,
  getAdminUser,
  hasAdminToken,
  adminUpload,
  qs,
};
