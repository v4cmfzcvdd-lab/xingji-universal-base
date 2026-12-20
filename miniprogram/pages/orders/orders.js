const api = require('../../utils/api');
const format = require('../../utils/format');

Page({
  data: {
    loading: true,
    error: '',
    orders: [],
    paidBanner: false,
    payingId: 0,
  },

  onLoad(options) {
    this.setData({ paidBanner: options.paid === '1' });
  },

  onShow() {
    this.loadOrders();
  },

  onPullDownRefresh() {
    this.loadOrders().finally(function () { wx.stopPullDownRefresh(); });
  },

  loadOrders() {
    this.setData({ loading: true, error: '' });
    return api.getOrders().then((res) => {
      const orders = (res.orders || []).map(function (order) {
        const items = (order.items || []).map(function (item) {
          return Object.assign({}, item, {
            imageUrl: api.resolveAsset(item.image),
            priceText: format.money(item.priceCents),
            lineText: format.money(item.priceCents * item.qty),
          });
        });
        return Object.assign({}, order, {
          items: items,
          statusText: format.orderStatusLabel(order.status),
          statusClass: order.status === 'paid' ? 'st-paid' : (order.status === 'pending' ? 'st-pending' : 'st-muted'),
          totalText: format.money(order.totalCents),
          createdText: format.fmtTime(order.createdAt),
          paidText: order.paidAt ? format.fmtTime(order.paidAt) + ' 支付' : '',
          discountText: order.discountCents > 0 ? '券已抵 ' + format.money(order.discountCents) : '',
          canPay: order.status === 'pending',
        });
      });
      this.setData({ orders: orders, loading: false });
    }).catch((err) => {
      this.setData({ loading: false, error: err.message || '订单加载失败' });
    });
  },

  payOrder(e) {
    const id = e.currentTarget.dataset.id;
    if (this.data.payingId) return;
    this.setData({ payingId: id });
    const that = this;
    api.payOrder(id).then(function (result) {
      wx.showToast({ title: result && result.paid ? '支付成功' : '支付结果确认中', icon: result && result.paid ? 'success' : 'none' });
      that.setData({ payingId: 0 });
      const app = getApp();
      if (app && app.refreshUserSilently) app.refreshUserSilently();
      that.loadOrders();
    }).catch(function (err) {
      that.setData({ payingId: 0 });
      wx.showToast({ title: err.message || '支付未完成，请稍后再试', icon: 'none' });
      that.loadOrders();
    });
  },

  goShopping() {
    wx.switchTab({ url: '/pages/index/index' });
  },

  goProduct(e) {
    wx.navigateTo({ url: '/pages/product/product?id=' + e.currentTarget.dataset.id });
  },
});
