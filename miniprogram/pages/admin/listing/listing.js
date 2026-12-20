const api = require('../../../utils/api');
const format = require('../../../utils/format');

const CATEGORIES = ['美妆个护', '食品饮料', '家居生活', '数码配件', '康养产品'];

Page({
  data: {
    loading: false,
    error: '',
    mode: 'manual',
    manualName: '',
    manualCode: '',
    draft: null,
    comparison: null,
    compareRows: [],
    summary: null,
    form: {
      title: '', subtitle: '', brand: '', category: '家居生活', spec: '',
      price: '', marketPrice: '', stock: '60', tags: '', description: '',
    },
    categoryIndex: 2,
    categories: CATEGORIES,
    imageUrl: '',
    points: [],
    sections: [],
    warnings: [],
    providerText: '',
    confidenceText: '',
    barcode: '',
    saving: false,
    published: null,
    notice: '',
  },

  onLoad(options) {
    if (!api.hasAdminToken()) {
      wx.redirectTo({ url: '/pages/admin/login/login' });
      return;
    }
    const mode = options.mode || 'manual';
    this.setData({ mode: mode });
    if (mode === 'photo') {
      const stored = wx.getStorageSync(api.KEYS.ADMIN_DRAFT);
      if (stored && stored.draft) {
        this.applyDraft(stored.draft, stored.comparison || null);
        wx.removeStorageSync(api.KEYS.ADMIN_DRAFT);
      } else {
        this.setData({ error: '没有找到照片上架草稿，请返回管理后台重新拍照上架。' });
      }
    } else if (mode === 'scan') {
      const code = decodeURIComponent(options.code || '');
      if (!code) {
        this.setData({ error: '缺少扫码内容，请返回管理后台重新扫码。' });
        return;
      }
      this.generateByCode(code, '');
    }
  },

  generateByCode(code, name) {
    this.setData({ loading: true, error: '', notice: '' });
    return api.adminRequest('/ai/listing/draft', {
      method: 'POST',
      data: { barcode: code || '', hintName: name || '', withComparison: true },
    }).then((res) => {
      this.setData({ loading: false });
      this.applyDraft(res.draft, res.comparison || null);
    }).catch((err) => {
      this.setData({ loading: false });
      if (err.needAdminLogin) {
        wx.redirectTo({ url: '/pages/admin/login/login' });
        return;
      }
      this.setData({ error: err.message || 'AI 生成失败，请稍后重试' });
    });
  },

  manualNameInput(e) { this.setData({ manualName: e.detail.value }); },
  manualCodeInput(e) { this.setData({ manualCode: e.detail.value }); },

  manualGenerate() {
    const name = (this.data.manualName || '').trim();
    const code = (this.data.manualCode || '').trim();
    if (!name && !code) {
      wx.showToast({ title: '请输入商品名称或条码', icon: 'none' });
      return;
    }
    this.generateByCode(code, name);
  },

  applyDraft(draft, comparison) {
    const categoryIndex = Math.max(0, CATEGORIES.indexOf(draft.category));
    const design = draft.detailDesign || {};
    const form = {
      title: draft.title || '',
      subtitle: draft.subtitle || '',
      brand: draft.brand || '',
      category: CATEGORIES[categoryIndex],
      spec: draft.spec || '',
      price: format.moneyPlain(draft.priceCents || 0),
      marketPrice: format.moneyPlain(draft.marketPriceCents || 0),
      stock: String(draft.stock === undefined ? 60 : draft.stock),
      tags: (draft.tags || []).join('、'),
      description: draft.description || '',
    };
    const aiMeta = draft.aiMeta || {};
    const data = {
      draft: draft,
      form: form,
      categoryIndex: categoryIndex,
      imageUrl: api.resolveAsset(draft.image || ''),
      points: design.sellingPoints || [],
      sections: design.sections || [],
      warnings: aiMeta.warnings || [],
      providerText: aiMeta.provider === 'openai-compatible' ? ('大模型 · ' + (aiMeta.model || 'AI')) : '本地智能引擎',
      confidenceText: Math.round((draft.confidence || 0) * 100) + '%',
      barcode: draft.barcode || '',
      published: null,
      error: '',
    };
    Object.assign(data, this.buildComparison(comparison));
    this.setData(data);
  },

  buildComparison(comparison) {
    if (!comparison || !comparison.summary) {
      return { comparison: null, compareRows: [], summary: null };
    }
    return {
      comparison: comparison,
      compareRows: (comparison.quotes || []).map(function (q) {
        return {
          platform: q.platform,
          platformKey: q.platformKey || 'other',
          letter: (q.platform || '平').slice(0, 1),
          shopName: q.shopName,
          priceText: format.money(q.priceCents),
          isLowest: q.isLowest,
          rating: q.rating,
          sales: q.sales,
        };
      }),
      summary: {
        suggestedCents: comparison.summary.suggestedPriceCents,
        suggestedText: format.money(comparison.summary.suggestedPriceCents),
        lowestText: format.money(comparison.summary.lowestCents),
        highestText: format.money(comparison.summary.highestCents),
        averageText: format.money(comparison.summary.averageCents),
        sourceLabel: comparison.source === 'simulated' ? '演示行情' : '实时比价',
        disclaimer: comparison.disclaimer,
      },
    };
  },

  onFieldInput(e) {
    const field = e.currentTarget.dataset.field;
    const value = e.detail.value;
    const patch = {};
    patch['form.' + field] = value;
    this.setData(patch);
  },

  onCategoryChange(e) {
    const index = Number(e.detail.value || 0);
    this.setData({ categoryIndex: index, 'form.category': CATEGORIES[index] });
  },

  useSuggested() {
    const summary = this.data.summary;
    if (!summary) return;
    this.setData({ 'form.price': format.moneyPlain(summary.suggestedCents) });
    wx.showToast({ title: '已采用建议价 ' + summary.suggestedText, icon: 'success' });
  },

  publish() {
    if (this.data.saving) return;
    const draft = this.data.draft;
    if (!draft) return;
    const form = this.data.form;
    const title = (form.title || '').trim();
    if (!title) { wx.showToast({ title: '商品标题不能为空', icon: 'none' }); return; }
    if (title.indexOf('请补充标题') >= 0) { wx.showToast({ title: '请把占位标题改成真实商品名称', icon: 'none' }); return; }
    const priceCents = format.centsFromYuan(form.price);
    if (priceCents <= 0) { wx.showToast({ title: '请填写大于 0 的销售价', icon: 'none' }); return; }
    const stock = Number(form.stock);
    if (!isInteger(stock) || stock < 0) { wx.showToast({ title: '库存需为大于等于 0 的整数', icon: 'none' }); return; }
    const marketPriceCents = format.centsFromYuan(form.marketPrice);
    const design = JSON.parse(JSON.stringify(draft.detailDesign || {}));
    const priceYuanText = (priceCents / 100).toFixed(2).replace(/\.00$/, '');
    if (design.hero) {
      design.hero.title = title;
      design.hero.subtitle = (form.subtitle || '').trim() || design.hero.subtitle;
      design.hero.highlight = '到手价 ¥' + priceYuanText;
    }
    if (Array.isArray(design.sections)) {
      design.sections.forEach(function (section) {
        if (section.type === 'specs' && Array.isArray(section.items)) {
          section.items.forEach(function (item) {
            if (item.label === '品名') item.value = title;
          });
        }
      });
    }
    const payload = {
      title: title,
      subtitle: (form.subtitle || '').trim(),
      brand: (form.brand || '').trim(),
      category: form.category,
      spec: (form.spec || '').trim(),
      description: (form.description || '').trim(),
      image: draft.image,
      images: draft.images && draft.images.length ? draft.images : [draft.image],
      tags: String(form.tags || '').split(/[、,，\n]/).map(function (t) { return t.trim(); }).filter(Boolean).slice(0, 8),
      priceCents: priceCents,
      marketPriceCents: marketPriceCents,
      costCents: draft.costCents || 0,
      stock: stock,
      status: 'published',
      detailDesign: design,
      aiMeta: draft.aiMeta || null,
      comparison: this.data.comparison,
      barcode: draft.barcode || '',
    };
    this.setData({ saving: true });
    const that = this;
    api.adminRequest('/products', { method: 'POST', data: payload }).then(function (res) {
      that.setData({ saving: false, published: { id: res.product.id, title: res.product.title } });
      wx.showToast({ title: '发布成功', icon: 'success' });
      wx.pageScrollTo({ scrollTop: 0, duration: 200 });
    }).catch(function (err) {
      that.setData({ saving: false });
      if (err.needAdminLogin) {
        wx.redirectTo({ url: '/pages/admin/login/login' });
        return;
      }
      wx.showModal({ title: '发布失败', content: err.message || '请稍后重试', showCancel: false, confirmColor: '#FF5A3C' });
    });
  },

  viewProduct() {
    if (!this.data.published) return;
    wx.navigateTo({ url: '/pages/product/product?id=' + this.data.published.id });
  },

  backHome() {
    wx.reLaunch({ url: '/pages/admin/home/home' });
  },

  back() {
    wx.navigateBack({ delta: 1, fail: function () { wx.reLaunch({ url: '/pages/admin/home/home' }); } });
  },
});

function isInteger(n) {
  return typeof n === 'number' && isFinite(n) && Math.floor(n) === n;
}
