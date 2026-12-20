const api = require('../../utils/api');
const cartUtil = require('../../utils/cart');
const format = require('../../utils/format');

Page({
  data: {
    items: [],
    count: 0,
    subtotalText: '¥0',
    freeShipping: false,
    freeGapText: '',
    thresholdText: '',
    feeText: '',
    showFreeGap: false,
    shippingDoneText: '',
  },

  onShow() {
    this.syncBadge();
    this.loadShippingThenCart();
  },

  loadShippingThenCart() {
    const that = this;
    api.getMeta().then(function (meta) {
      const shipping = (meta && meta.shipping) || {};
      that.shippingMeta = {
        feeCents: Number(shipping.feeCents) || 0,
        freeThresholdCents: Number(shipping.freeThresholdCents) || 0,
      };
      that.loadCart();
    }).catch(function () {
      that.shippingMeta = { feeCents: 0, freeThresholdCents: 0 };
      that.loadCart();
    });
  },

  syncBadge() {
    const count = cartUtil.cartCount();
    try {
      if (count > 0) {
        wx.setTabBarBadge({ index: 2, text: count > 99 ? '99+' : String(count) });
      } else {
        wx.removeTabBarBadge({ index: 2 });
      }
    } catch (e) { /* 非 tab 页面或 tabBar 未就绪时忽略 */ }
  },

  loadCart() {
    const raw = cartUtil.getCart();
    const items = raw.map(function (item) {
      return Object.assign({}, item, {
        imageUrl: api.resolveAsset(item.image),
        priceText: format.money(item.priceCents),
        lineText: format.money(item.priceCents * item.qty),
      });
    });
    const subtotal = raw.reduce(function (sum, item) { return sum + item.priceCents * item.qty; }, 0);
    const count = raw.reduce(function (sum, item) { return sum + item.qty; }, 0);
    const shipping = this.shippingMeta || { feeCents: 0, freeThresholdCents: 0 };
    const threshold = Number(shipping.freeThresholdCents) || 0;
    const fee = Number(shipping.feeCents) || 0;
    const gap = threshold > 0 ? Math.max(0, threshold - subtotal) : 0;
    const freeShipping = threshold <= 0 || subtotal >= threshold;
    this.setData({
      items: items,
      count: count,
      subtotalText: format.money(subtotal),
      freeShipping: freeShipping,
      freeGapText: format.money(gap),
      showFreeGap: threshold > 0 && !freeShipping,
      shippingDoneText: threshold > 0 ? '已满足满 ¥' + (threshold / 100) + ' 包邮条件' : '全场包邮',
      thresholdText: String(threshold / 100),
      feeText: String(fee / 100),
    });
  },

  changeQty(e) {
    const id = e.currentTarget.dataset.id;
    const delta = Number(e.currentTarget.dataset.delta || 0);
    const item = cartUtil.getCart().find(function (x) { return x.productId === id; });
    if (!item) return;
    const next = item.qty + delta;
    if (next < 1) return;
    const max = item.stock > 0 ? Math.min(99, item.stock) : 99;
    if (next > max) {
      wx.showToast({ title: '库存仅剩 ' + item.stock + ' 件', icon: 'none' });
      return;
    }
    cartUtil.updateQty(id, next);
    this.loadCart();
    this.syncBadge();
  },

  removeItem(e) {
    const id = e.currentTarget.dataset.id;
    const that = this;
    wx.showModal({
      title: '移除商品',
      content: '确定把这件好物从购物车移除吗？',
      confirmColor: '#FF5A3C',
      success: function (res) {
        if (!res.confirm) return;
        cartUtil.removeFromCart(id);
        that.loadCart();
        that.syncBadge();
        wx.showToast({ title: '已移除', icon: 'none' });
      },
    });
  },

  goProduct(e) {
    wx.navigateTo({ url: '/pages/product/product?id=' + e.currentTarget.dataset.id });
  },

  goShopping() {
    wx.switchTab({ url: '/pages/index/index' });
  },

  goCheckout() {
    if (!this.data.count) return;
    wx.navigateTo({ url: '/pages/checkout/checkout?mode=cart' });
  },
});
