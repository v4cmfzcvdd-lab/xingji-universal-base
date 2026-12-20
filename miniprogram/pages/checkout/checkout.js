const api = require('../../utils/api');
const cartUtil = require('../../utils/cart');
const format = require('../../utils/format');

Page({
  data: {
    loading: true,
    error: '',
    items: [],
    coupons: [],
    selectedCouponId: 0,
    form: { name: '', phone: '', address: '', remark: '' },
    subtotalCents: 0,
    subtotalText: '¥0',
    shippingText: '¥0',
    discountText: '¥0',
    totalText: '¥0',
    shippingLabel: '运费',
    submitting: false,
    mode: 'cart',
  },

  onLoad(options) {
    this.setData({ mode: options.mode === 'buy' ? 'buy' : 'cart' });
    this.loadData(options.mode === 'buy' ? 'buy' : 'cart');
  },

  async loadData(forceMode) {
    // 由按钮重试触发时第一个参数是事件对象，此时沿用当前下单模式。
    const mode = typeof forceMode === 'string' ? forceMode : this.data.mode;
    this.setData({ loading: true, error: '' });
    try {
      let rawItems = [];
      if (mode === 'buy') {
        const buy = wx.getStorageSync('xj_checkout_buy') || [];
        const loaded = await Promise.all(buy.map(async function (row) {
          const res = await api.getProduct(row.productId);
          const p = res.product;
          return {
            productId: p.id, title: p.title, image: p.image, priceCents: p.priceCents,
            stock: p.stock, qty: Math.min(row.qty, Math.max(1, p.stock)),
          };
        }));
        rawItems = loaded;
      } else {
        rawItems = cartUtil.getCart();
      }
      rawItems = rawItems.filter(function (item) { return item.qty > 0; });
      const items = rawItems.map(function (item) {
        return Object.assign({}, item, {
          imageUrl: api.resolveAsset(item.image),
          priceText: format.money(item.priceCents),
          lineText: format.money(item.priceCents * item.qty),
        });
      });
      const subtotal = rawItems.reduce(function (sum, item) { return sum + item.priceCents * item.qty; }, 0);
      const couponRes = await api.getCoupons();
      const metaRes = await api.getMeta();
      const metaShipping = (metaRes && metaRes.shipping) || {};
      this.shippingMeta = {
        feeCents: Number(metaShipping.feeCents) || 0,
        freeThresholdCents: Number(metaShipping.freeThresholdCents) || 0,
      };
      const coupons = (couponRes.coupons || []).filter(function (c) { return c.status === 'unused'; }).map(function (c) {
        return Object.assign({}, c, {
          valueText: format.couponValueText(c),
          kindLabel: format.couponKindLabel(c.kind),
          minText: c.minSpendCents > 0 ? '满 ¥' + (c.minSpendCents / 100) + ' 可用' : '无门槛',
          expiresText: format.fmtDate(c.expiresAt) + ' 到期',
          usable: subtotal >= (c.minSpendCents || 0),
          selected: false,
        });
      });
      let saved = { name: '', phone: '', address: '' };
      try { saved = wx.getStorageSync('xj_address') || saved; } catch (e) { /* ignore */ }
      const form = {
        name: saved.name || '', phone: saved.phone || '', address: saved.address || '', remark: '',
      };
      // 默认选择最优的可用优惠券
      let bestId = 0;
      let bestSaving = 0;
      coupons.forEach(function (c) {
        if (!c.usable) return;
        let saving = 0;
        if (c.kind === 'amount') saving = Math.min(subtotal, c.amountCents || 0);
        else if (c.kind === 'percent') saving = Math.round(subtotal * (100 - (c.discountPercent || 100)) / 100);
        else if (c.kind === 'free_shipping') saving = this.shippingMeta.freeThresholdCents > 0 && subtotal < this.shippingMeta.freeThresholdCents ? this.shippingMeta.feeCents : 0;
        if (saving > bestSaving) { bestSaving = saving; bestId = c.id; }
      });
      const freeThreshold = this.shippingMeta.freeThresholdCents;
      this.setData({
        items: items,
        coupons: coupons,
        selectedCouponId: bestId,
        form: form,
        subtotalCents: subtotal,
        shippingLabel: freeThreshold > 0 ? '运费（满 ¥' + (freeThreshold / 100) + ' 包邮）' : '运费（全场包邮）',
        loading: false,
      });
      this.recalculate(bestId);
    } catch (err) {
      this.setData({ loading: false, error: err.message || '加载失败，请稍后重试' });
    }
  },

  recalculate(couponId) {
    const subtotal = this.data.subtotalCents;
    const selected = this.data.coupons.find(function (c) { return c.id === couponId; });
    const shippingMeta = this.shippingMeta || { feeCents: 0, freeThresholdCents: 0 };
    const freeThreshold = Number(shippingMeta.freeThresholdCents) || 0;
    const feeCents = Number(shippingMeta.feeCents) || 0;
    const baseShipping = subtotal > 0 && freeThreshold > 0 && subtotal < freeThreshold ? feeCents : 0;
    let discount = 0;
    let shipping = baseShipping;
    if (selected && subtotal >= (selected.minSpendCents || 0)) {
      if (selected.kind === 'amount') discount = Math.min(subtotal, selected.amountCents || 0);
      else if (selected.kind === 'percent') discount = Math.round(subtotal * (100 - (selected.discountPercent || 100)) / 100);
      else if (selected.kind === 'free_shipping') shipping = 0;
    }
    const total = Math.max(0, subtotal - discount + shipping);
    this.setData({
      shippingText: shipping === 0 ? '包邮' : format.money(shipping),
      discountText: '-' + format.money(discount),
      totalText: format.money(total),
    });
  },

  selectCoupon(e) {
    const id = Number(e.currentTarget.dataset.id || 0);
    this.setData({ selectedCouponId: id });
    this.recalculate(id);
  },

  onFieldInput(e) {
    const field = e.currentTarget.dataset.field;
    const value = e.detail.value;
    const patch = {};
    patch['form.' + field] = field === 'phone' ? String(value || '').replace(/[^\d]/g, '').slice(0, 11) : value;
    this.setData(patch);
  },

  async submit() {
    if (this.data.submitting) return;
    const form = this.data.form;
    if (!form.name.trim()) { wx.showToast({ title: '请填写收货人姓名', icon: 'none' }); return; }
    if (!/^1[3-9]\d{9}$/.test(form.phone.trim())) { wx.showToast({ title: '请填写正确的 11 位手机号', icon: 'none' }); return; }
    if (form.address.trim().length < 5) { wx.showToast({ title: '请填写完整的收货地址', icon: 'none' }); return; }
    if (!this.data.items.length) { wx.showToast({ title: '没有可结算的商品', icon: 'none' }); return; }
    this.setData({ submitting: true });
    let createdId = 0;
    try {
      const issue = await api.createOrder({
        items: this.data.items.map(function (item) { return { productId: item.productId, qty: item.qty }; }),
        receiver: { name: form.name.trim(), phone: form.phone.trim(), address: form.address.trim() },
        couponId: this.data.selectedCouponId || undefined,
        remark: form.remark.trim(),
      });
      createdId = issue.order.id;
      wx.setStorageSync('xj_address', { name: form.name.trim(), phone: form.phone.trim(), address: form.address.trim() });
      if (this.data.mode === 'cart') cartUtil.clearCart(); else wx.removeStorageSync('xj_checkout_buy');
      const payResult = await api.payOrder(issue.order.id);
      const app = getApp();
      if (app && app.refreshUserSilently) app.refreshUserSilently();
      wx.showToast({ title: payResult.paid ? '支付成功' : '支付结果确认中', icon: payResult.paid ? 'success' : 'none' });
      setTimeout(function () { wx.redirectTo({ url: '/pages/orders/orders' + (payResult.paid ? '?paid=1' : '') }); }, 500);
    } catch (err) {
      this.setData({ submitting: false });
      if (createdId) {
        wx.showToast({ title: err && err.code === 'CANCELLED' ? '已取消支付，可在订单页继续支付' : (err && err.message ? err.message : '支付未完成，可到订单页继续支付'), icon: 'none' });
        setTimeout(function () { wx.redirectTo({ url: '/pages/orders/orders' }); }, 800);
      } else {
        wx.showToast({ title: err.message || '下单失败，请稍后再试', icon: 'none' });
      }
    }
  },

  goShopping() {
    wx.switchTab({ url: '/pages/index/index' });
  },
});
