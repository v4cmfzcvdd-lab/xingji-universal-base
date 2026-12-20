const api = require('../../utils/api');
const cartUtil = require('../../utils/cart');
const format = require('../../utils/format');

const ACTIVITY_TEASERS = {
  wheel: function (c) { return '每日 ' + (c.dailyLimit || 1) + ' 次 · 转出今天的小幸运'; },
  lottery: function (c) { return '每日 ' + (c.dailyLimit || 1) + ' 次 · 好礼抽不停'; },
  queue: function (c) {
    const lucky = (c.luckyPositions || []).slice(0, 3).map(function (n) { return '#' + n; }).join(' ');
    return '幸运号 ' + lucky + ' 得 ' + ((c.luckyReward && c.luckyReward.title) || '好礼');
  },
  referral: function (c) {
    return '邀 ' + (c.requiredInvites || 3) + ' 人 · 首单' + (c.rewardType === 'fixed' ? '返现' : (c.rewardPercent || 100) + '%返还') + ' + 抽奖';
  },
};

Page({
  data: {
    loading: true,
    error: '',
    keyword: '',
    activeCategory: '全部',
    categories: [],
    products: [],
    filtered: [],
    heroProducts: [],
    activities: [],
    cartCount: 0,
    shippingPerk: '',
  },

  onLoad() {
    this.loadData();
  },

  onShow() {
    this.setData({ cartCount: cartUtil.cartCount() });
  },

  onPullDownRefresh() {
    this.loadData().finally(function () { wx.stopPullDownRefresh(); });
  },

  loadData() {
    this.setData({ loading: true, error: '' });
    return Promise.all([
      api.getProducts({ limit: 50 }),
      api.getActivities(),
      api.getMeta(),
    ]).then((res) => {
      const products = (res[0].products || []).map(function (p) {
        return Object.assign({}, p, {
          imageUrl: api.resolveAsset(p.image),
          priceText: format.money(p.priceCents),
          marketText: p.marketPriceCents > p.priceCents ? format.money(p.marketPriceCents) : '',
          firstTag: (p.tags && p.tags[0]) || '',
          soldOut: p.stock <= 0,
        });
      });
      const categories = [{ key: '全部', emoji: '✨' }].concat((res[0].categories || []).map(function (c) {
        return { key: c.key, emoji: c.emoji };
      }));
      const activities = (res[1].activities || []).map(function (a) {
        const theme = a.theme || {};
        const teaser = (ACTIVITY_TEASERS[a.type] || function () { return '点击查看活动详情'; })(a.config || {});
        return Object.assign({}, a, {
          teaser: teaser,
          gradient: 'background: linear-gradient(140deg, ' + (theme.primary || '#FF6B4A') + ' 0%, ' + (theme.dark || '#3B1F1A') + ' 100%);',
        });
      });
      this.setData({
        products: products,
        filtered: products,
        categories: categories,
        activities: activities,
        heroProducts: products.slice(0, 2),
        shippingPerk: format.shippingPerk(res[2]),
        loading: false,
      });
      this.applyFilter();
    }).catch((err) => {
      this.setData({ loading: false, error: err.message || '加载失败，请下拉刷新' });
    });
  },

  applyFilter() {
    const keyword = (this.data.keyword || '').trim().toLowerCase();
    const category = this.data.activeCategory;
    const filtered = this.data.products.filter(function (p) {
      if (category !== '全部' && p.category !== category) return false;
      if (!keyword) return true;
      const haystack = [p.title, p.subtitle, p.brand, (p.tags || []).join(' ')].join(' ').toLowerCase();
      return haystack.indexOf(keyword) >= 0;
    });
    this.setData({ filtered: filtered });
  },

  onSearchInput(e) {
    this.setData({ keyword: e.detail.value || '' });
    this.applyFilter();
  },

  clearSearch() {
    this.setData({ keyword: '' });
    this.applyFilter();
  },

  resetFilter() {
    this.setData({ keyword: '', activeCategory: '全部' });
    this.applyFilter();
  },

  selectCategory(e) {
    const key = e.currentTarget.dataset.key;
    this.setData({ activeCategory: key });
    this.applyFilter();
  },

  goProduct(e) {
    wx.navigateTo({ url: '/pages/product/product?id=' + e.currentTarget.dataset.id });
  },

  addToCart(e) {
    const id = e.currentTarget.dataset.id;
    const product = this.data.products.find(function (p) { return p.id === id; });
    if (!product) return;
    if (product.stock <= 0) {
      wx.showToast({ title: '这件好物暂时售罄了', icon: 'none' });
      return;
    }
    cartUtil.addToCart(product, 1);
    this.setData({ cartCount: cartUtil.cartCount() });
    wx.showToast({ title: '已加入购物车', icon: 'success' });
  },

  goActivity(e) {
    wx.navigateTo({ url: '/pages/activity/activity?id=' + e.currentTarget.dataset.id });
  },

  goActivities() {
    wx.switchTab({ url: '/pages/activities/activities' });
  },

  onShareAppMessage() {
    return {
      title: '星集优选 · AI 店长全天候在岗的精选好物商城',
      path: '/pages/index/index',
    };
  },
});
