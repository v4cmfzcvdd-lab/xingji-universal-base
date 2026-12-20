import { useMemo, useState, type CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { Search, Plus, ArrowUpRight, Sparkles, ShieldCheck, Truck, RotateCcw, ChevronRight } from 'lucide-react';
import { api, assetUrl } from '../../lib/api';
import { useFetch } from '../../lib/hooks';
import { useCart } from '../../lib/cart';
import { useAuth } from '../../lib/auth';
import { toast } from '../../lib/toast';
import { fmtMoney, shippingPerkLabel } from '../../lib/format';
import type { Activity, Category, Product, ProductsResponse } from '../../lib/types';
import { AssetImage, EmptyState, ErrorBlock, LoadingBlock } from '../../components/ui';

interface HomeFeed { products: Product[]; categories: Category[]; activities: Activity[] }

function activityTeaser(activity: Activity): string {
  const config = activity.config || {};
  if (activity.type === 'wheel' || activity.type === 'lottery') {
    const names = (config.prizes || []).filter((p: any) => p.type !== 'thanks').slice(0, 2).map((p: any) => p.shortName || p.name).join(' / ');
    return `每日 ${config.dailyLimit || 1} 次 · ${names || '好礼抽不停'}`;
  }
  if (activity.type === 'queue') {
    const lucky = (config.luckyPositions || []).slice(0, 3).map((n: number) => `#${n}`).join(' ');
    return `幸运号 ${lucky}${(config.luckyPositions || []).length > 3 ? '…' : ''} 得 ${config.luckyReward?.title || '好礼'}`;
  }
  if (activity.type === 'referral') {
    const tiers = Array.isArray(config.rewardTiers) ? config.rewardTiers : [];
    return `邀 ${config.requiredInvites || 3} 人 · ${tiers.length ? '阶梯返利' : '返利'} + 满额抽奖`;
  }
  return '点击查看活动详情';
}

function activityTone(activity: Activity): CSSProperties {
  return {
    background: `linear-gradient(145deg, ${activity.theme?.primary || '#FF6B4A'}, ${activity.theme?.dark || '#3B1F1A'})`,
    color: '#fff',
  };
}

export default function HomePage() {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('全部');
  const [sort, setSort] = useState('default');
  const cart = useCart();
  const { meta } = useAuth();

  const feed = useFetch<HomeFeed>(async () => {
    const [productsRes, activitiesRes] = await Promise.all([
      api<ProductsResponse>('/products?limit=50'),
      api<{ activities: Activity[] }>('/activities'),
    ]);
    return { products: productsRes.products, categories: productsRes.categories, activities: activitiesRes.activities };
  }, []);

  const products = feed.data?.products || [];
  const categories = feed.data?.categories || [];
  const activities = feed.data?.activities || [];

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    let list = products.filter((product) => {
      if (category !== '全部' && product.category !== category) return false;
      if (!keyword) return true;
      const haystack = `${product.title} ${product.subtitle} ${product.brand} ${(product.tags || []).join(' ')}`.toLowerCase();
      return haystack.includes(keyword);
    });
    list = [...list];
    if (sort === 'sales') list.sort((a, b) => b.sales - a.sales);
    else if (sort === 'price_asc') list.sort((a, b) => a.priceCents - b.priceCents);
    else if (sort === 'price_desc') list.sort((a, b) => b.priceCents - a.priceCents);
    return list;
  }, [products, category, query, sort]);

  const addToCart = (product: Product) => {
    if (product.stock <= 0) { toast('这件好物暂时售罄了', 'info'); return; }
    cart.addItem({ productId: product.id, title: product.title, image: product.image, priceCents: product.priceCents, stock: product.stock }, 1);
    toast('已加入购物车', 'success');
  };

  const heroProducts = products.slice(0, 3);

  return (
    <div className="home-page">
      <section className="home-hero">
        <div className="hero-orb hero-orb--one" aria-hidden="true" />
        <div className="hero-orb hero-orb--two" aria-hidden="true" />
        <div className="hero-top">
          <div className="brand-lockup">
            <span className="brand-mark"><Sparkles size={17} /></span>
            <div>
              <strong>星集优选</strong>
              <span>XINGJI SELECT</span>
            </div>
          </div>
          <span className="live-chip"><i /> AI 店长在线</span>
        </div>
        <div className="hero-copy">
          <p className="hero-eyebrow">AI SHOPKEEPER · 24H ON DUTY</p>
          <h1>AI 店长全天候在岗<br /><em>好物与好价</em>，<br />一起带给你</h1>
          <p className="hero-sub">会选品、会比价、会做活动的商城，每一件都认真挑过。</p>
          <div className="hero-pills">
            <span>AI 智能上架</span><span>多平台比价</span><span>玩法持续上新</span>
          </div>
        </div>
        {heroProducts.length ? (
          <div className="hero-visual" aria-hidden="true">
            {heroProducts.slice(0, 2).map((product, index) => (
              <div className={`hero-product hero-product--${index}`} key={product.id}>
                <img src={assetUrl(product.image)} alt="" />
                <div>
                  <span>{product.tags?.[0] || '今日精选'}</span>
                  <strong>{fmtMoney(product.priceCents, { decimals: 0 })}</strong>
                </div>
              </div>
            ))}
          </div>
        ) : null}
      </section>

      <div className="home-search">
        <label className="search-box">
          <Search size={18} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索好物、品牌或功效"
            aria-label="搜索商品"
          />
          {query ? <button type="button" onClick={() => setQuery('')}>清除</button> : null}
        </label>
      </div>

      <section className="home-section home-categories">
        <div className="category-scroll">
          <button type="button" className={`category-chip ${category === '全部' ? 'is-active' : ''}`} onClick={() => setCategory('全部')}>
            <span>✨</span>全部
          </button>
          {categories.map((item) => (
            <button
              key={item.key}
              type="button"
              className={`category-chip ${category === item.key ? 'is-active' : ''}`}
              onClick={() => setCategory(category === item.key ? '全部' : item.key)}
            >
              <span>{item.emoji}</span>{item.key}
            </button>
          ))}
        </div>
      </section>

      {activities.length ? (
        <section className="home-section">
          <div className="section-head">
            <div>
              <p className="section-kicker">PLAY & SAVE</p>
              <h2>活动中心</h2>
            </div>
            <Link to="/activities" className="section-more">全部活动 <ChevronRight size={16} /></Link>
          </div>
          <div className="activity-scroll">
            {activities.map((activity) => (
              <Link to={`/activity/${activity.id}`} key={activity.id} className="activity-mini" style={activityTone(activity)}>
                <div className="activity-mini__top">
                  <span className="activity-mini__emoji">{activity.emoji}</span>
                  <ArrowUpRight size={18} />
                </div>
                <h3>{activity.name}</h3>
                <p>{activityTeaser(activity)}</p>
                <span className="activity-mini__cta">立即参与</span>
              </Link>
            ))}
          </div>
        </section>
      ) : null}

      <section className="home-section home-products">
        <div className="section-head">
          <div>
            <p className="section-kicker">CURATED FOR YOU</p>
            <h2>今日精选 <small>{filtered.length} 件</small></h2>
          </div>
          <select className="sort-select" value={sort} onChange={(event) => setSort(event.target.value)} aria-label="商品排序">
            <option value="default">综合推荐</option>
            <option value="sales">销量优先</option>
            <option value="price_asc">价格从低到高</option>
            <option value="price_desc">价格从高到低</option>
          </select>
        </div>

        {feed.loading ? (
          <LoadingBlock label="AI 店长正在整理货架…" />
        ) : feed.error ? (
          <ErrorBlock message={feed.error} onRetry={feed.reload} />
        ) : filtered.length ? (
          <div className="product-grid">
            {filtered.map((product, index) => (
              <Link
                to={`/product/${product.id}`}
                key={product.id}
                className="product-card"
                style={{ animationDelay: `${Math.min(index, 8) * 45}ms` }}
              >
                <div className="product-card__media">
                  <AssetImage src={product.image} alt={product.title} />
                  {product.tags?.[0] ? <span className="product-card__tag">{product.tags[0]}</span> : null}
                  {product.stock <= 0 ? <span className="product-card__soldout">已售罄</span> : null}
                  <button
                    type="button"
                    className="product-card__add"
                    aria-label={`将${product.title}加入购物车`}
                    onClick={(event) => { event.preventDefault(); event.stopPropagation(); addToCart(product); }}
                  >
                    <Plus size={18} />
                  </button>
                </div>
                <div className="product-card__body">
                  <h3>{product.title}</h3>
                  <p className="product-card__sub">{product.subtitle}</p>
                  <div className="product-card__foot">
                    <div className="price-wrap">
                      <span className="price"><small>¥</small>{(product.priceCents / 100).toFixed(product.priceCents % 100 === 0 ? 0 : 1)}</span>
                      {product.marketPriceCents > product.priceCents ? <s>{fmtMoney(product.marketPriceCents, { decimals: 0 })}</s> : null}
                    </div>
                    <span className="product-card__sales">已售 {product.sales}</span>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        ) : (
          <EmptyState
            icon={<Search size={26} />}
            title="没有找到匹配的好物"
            description="换个关键词，或者看看其他分类吧。"
            action={<button type="button" className="btn btn-ghost" onClick={() => { setQuery(''); setCategory('全部'); }}>清空筛选</button>}
          />
        )}
      </section>

      <section className="home-trust">
        <div><ShieldCheck size={18} /><span><strong>正品保障</strong>每一件都来源可溯</span></div>
        <div><RotateCcw size={18} /><span><strong>7 天无理由</strong>安心试，放心买</span></div>
        <div><Truck size={18} /><span><strong>48h 发货</strong>{shippingPerkLabel(meta)}</span></div>
      </section>
      <p className="shop-footnote">星集优选 · AI 店长辅助运营 · 正品保障</p>
    </div>
  );
}
