const api = require('../../utils/api');
const cartUtil = require('../../utils/cart');
const format = require('../../utils/format');

Page({
  data: {
    loading: true,
    error: '',
    product: null,
    qty: 1,
    cartCount: 0,
    id: 0,
    shippingPerk: '',
  },

  onLoad(options) {
    this.productId = Number(options.id || 0);
    this.setData({ id: this.productId });
    this.loadProduct();
  },

  onShow() {
    this.setData({ cartCount: cartUtil.cartCount() });
  },

  onPullDownRefresh() {
    this.loadProduct().finally(function () { wx.stopPullDownRefresh(); });
  },

  loadProduct() {
    this.setData({ loading: true, error: '' });
    return Promise.all([
      api.getProduct(this.productId),
      api.getMeta(),
    ]).then((res) => {
      const p = res[0].product;
      const design = p.detailDesign || {};
      const theme = design.theme || {};
      const gradient = (theme.gradient && theme.gradient.length === 2) ? theme.gradient : ['#FFD9C2', '#FFF1DC'];
      const comparison = p.comparison;
      const prepared = Object.assign({}, p, {
        imageUrl: api.resolveAsset(p.image),
        priceText: format.money(p.priceCents),
        marketText: p.marketPriceCents > p.priceCents ? format.money(p.marketPriceCents) : '',
        savingText: p.marketPriceCents > p.priceCents ? format.money(p.marketPriceCents - p.priceCents) : '',
        soldOut: p.stock <= 0,
        tags: p.tags || [],
        design: design,
        heroBadge: (design.hero && design.hero.badge) || '',
        heroStyle: 'background: linear-gradient(150deg, ' + gradient[0] + ', ' + gradient[1] + ');',
        points: design.sellingPoints || [],
        sections: design.sections || [],
        guarantee: design.guarantee || [],
        footerNote: design.footerNote || '',
        compare: comparison ? {
          source: comparison.source,
          sourceLabel: comparison.source === 'simulated' ? '演示行情' : '实时比价',
          quotes: (comparison.quotes || []).map(function (q) {
            return {
              platform: q.platform,
              platformKey: q.platformKey || 'other',
              letter: (q.platform || '平').charAt(0),
              shopName: q.shopName,
              priceText: format.money(q.priceCents),
              priceCents: q.priceCents,
              isLowest: q.isLowest,
              rating: q.rating,
              sales: q.sales,
              shippingText: q.shippingCents > 0 ? '运费 ' + format.money(q.shippingCents) : '包邮',
              url: q.url,
              widthPct: Math.max(18, Math.round((q.priceCents / comparison.summary.highestCents) * 100)),
            };
          }),
          summary: {
            lowestText: format.money(comparison.summary.lowestCents),
            highestText: format.money(comparison.summary.highestCents),
            saveText: comparison.summary.highestCents > p.priceCents ? '比最高参考价省 ' + format.money(comparison.summary.highestCents - p.priceCents) : '',
          },
          disclaimer: comparison.disclaimer,
        } : null,
        related: (p.related || []).map(function (item) {
          return Object.assign({}, item, { imageUrl: api.resolveAsset(item.image), priceText: format.money(item.priceCents) });
        }),
      });
      this.setData({ product: prepared, qty: 1, shippingPerk: format.shippingPerk(res[1]), loading: false });
      wx.setNavigationBarTitle({ title: p.title || '商品详情' });
    }).catch((err) => {
      this.setData({ loading: false, error: err.message || '商品加载失败' });
    });
  },

  decreaseQty() {
    const p = this.data.product;
    if (!p) return;
    if (this.data.qty > 1) this.setData({ qty: this.data.qty - 1 });
  },

  increaseQty() {
    const p = this.data.product;
    if (!p) return;
    const max = Math.min(99, p.stock);
    if (this.data.qty < max) this.setData({ qty: this.data.qty + 1 });
  },

  addCart() {
    const p = this.data.product;
    if (!p) return;
    if (p.stock <= 0) {
      wx.showToast({ title: '这件好物暂时售罄了', icon: 'none' });
      return;
    }
    cartUtil.addToCart(p, this.data.qty);
    this.setData({ cartCount: cartUtil.cartCount() });
    wx.showToast({ title: '已加入购物车', icon: 'success' });
  },

  buyNow() {
    const p = this.data.product;
    if (!p) return;
    if (p.stock <= 0) {
      wx.showToast({ title: '这件好物暂时售罄了', icon: 'none' });
      return;
    }
    wx.setStorageSync('xj_checkout_buy', [{ productId: p.id, qty: this.data.qty }]);
    wx.navigateTo({ url: '/pages/checkout/checkout?mode=buy' });
  },

  goCart() {
    wx.switchTab({ url: '/pages/cart/cart' });
  },

  goProduct(e) {
    wx.navigateTo({ url: '/pages/product/product?id=' + e.currentTarget.dataset.id });
  },

  copyLink() {
    const url = api.config.BASE_URL + '/#/product/' + this.productId;
    wx.setClipboardData({ data: url, success: function () { wx.showToast({ title: '链接已复制', icon: 'success' }); } });
  },

  openCompare(e) {
    const url = e.currentTarget.dataset.url;
    if (url) {
      wx.setClipboardData({ data: url, success: function () { wx.showToast({ title: '参考链接已复制，可在浏览器查看', icon: 'none' }); } });
    }
  },

  onShareAppMessage() {
    const p = this.data.product;
    return {
      title: p ? p.title + ' ｜ ' + p.subtitle : '星集优选',
      path: '/pages/product/product?id=' + this.productId,
      imageUrl: p ? p.imageUrl : '',
    };
  },
});
