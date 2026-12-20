import { useEffect, useState, type CSSProperties } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ChevronLeft, ShoppingBag, Share2, ExternalLink, ShieldCheck, Truck, RotateCcw, Minus, Plus, BadgeCheck,
} from 'lucide-react';
import { api } from '../../lib/api';
import { useFetch } from '../../lib/hooks';
import { useCart } from '../../lib/cart';
import { useAuth } from '../../lib/auth';
import { toast, copyText } from '../../lib/toast';
import { fmtMoney, shippingPerkLabel } from '../../lib/format';
import type { Product } from '../../lib/types';
import { AssetImage, EmptyState, ErrorBlock, LoadingBlock } from '../../components/ui';
import { DetailDesignView } from '../../components/DetailDesignView';

export default function ProductPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const cart = useCart();
  const { meta } = useAuth();
  const [qty, setQty] = useState(1);
  const [activeImage, setActiveImage] = useState(0);
  const detail = useFetch<{ product: Product }>(() => api(`/products/${id}`), [id]);

  useEffect(() => { setQty(1); setActiveImage(0); }, [id]);

  if (detail.loading && !detail.data) {
    return <div className="product-page"><div className="simple-topbar"><button type="button" className="icon-btn" aria-label="返回" onClick={() => navigate(-1)}><ChevronLeft size={22} /></button></div><LoadingBlock label="正在打开这件好物…" minHeight={360} /></div>;
  }
  if (detail.error || !detail.data?.product) {
    return (
      <div className="product-page">
        <div className="simple-topbar"><button type="button" className="icon-btn" aria-label="返回" onClick={() => navigate(-1)}><ChevronLeft size={22} /></button></div>
        <ErrorBlock message={detail.error || '商品不存在或已下架'} onRetry={detail.reload} />
      </div>
    );
  }
  const product = detail.data.product;
  const design = product.detailDesign;
  const theme = { primary: '#FF5A3C', accent: '#FFC93C', soft: '#FFF1EA', dark: '#2B1B21', gradient: ['#FF8A65', '#FFD37A'], ...(design?.theme || {}) };
  const themeStyle = {
    '--p-primary': theme.primary, '--p-accent': theme.accent, '--p-soft': theme.soft, '--p-dark': theme.dark,
    '--p-grad-a': theme.gradient?.[0] || theme.primary, '--p-grad-b': theme.gradient?.[1] || theme.accent,
  } as CSSProperties;
  const images = (product.images && product.images.length ? product.images : [product.image]).filter(Boolean);
  const currentImage = images[activeImage] || product.image;
  const stock = product.stock;
  const compare = product.comparison;
  const canBuy = stock > 0;

  const handleAdd = (silent = false) => {
    if (!canBuy) { toast('这件好物暂时售罄了', 'info'); return; }
    cart.addItem({ productId: product.id, title: product.title, image: product.image, priceCents: product.priceCents, stock }, qty);
    if (!silent) toast(`已加入购物车 × ${qty}`, 'success');
  };
  const handleBuy = () => {
    if (!canBuy) return;
    navigate(`/checkout?buy=${product.id}&qty=${qty}`);
  };
  const handleShare = async () => {
    const url = `${window.location.origin}/#/product/${product.id}`;
    if (navigator.share) {
      try { await navigator.share({ title: product.title, text: product.subtitle, url }); return; } catch { /* user cancelled */ }
    }
    const ok = await copyText(url);
    toast(ok ? '商品链接已复制，去分享给朋友吧' : '复制失败，请手动复制地址栏链接', ok ? 'success' : 'error');
  };

  return (
    <div className="product-page" style={themeStyle}>
      <div className="product-topbar">
        <button type="button" className="icon-btn icon-btn--glass" aria-label="返回" onClick={() => navigate(-1)}><ChevronLeft size={22} /></button>
        <div className="product-topbar__right">
          <button type="button" className="icon-btn icon-btn--glass" aria-label="分享商品" onClick={handleShare}><Share2 size={19} /></button>
          <Link to="/cart" className="icon-btn icon-btn--glass product-cart-link" aria-label="购物车">
            <ShoppingBag size={19} />
            {cart.count > 0 ? <span className="nav-badge">{cart.count > 99 ? '99+' : cart.count}</span> : null}
          </Link>
        </div>
      </div>

      <section className="product-hero">
        <div className="product-hero__glow" aria-hidden="true" />
        <div className="product-hero__image">
          <AssetImage src={currentImage} alt={product.title} />
        </div>
        {design?.hero?.badge ? <span className="product-hero__badge"><BadgeCheck size={14} /> {design.hero.badge}</span> : null}
        {images.length > 1 ? (
          <div className="product-thumbs">
            {images.map((image, index) => (
              <button type="button" key={index} className={index === activeImage ? 'is-active' : ''} onClick={() => setActiveImage(index)} aria-label={`查看第 ${index + 1} 张图`}>
                <img src={image} alt="" />
              </button>
            ))}
          </div>
        ) : null}
      </section>

      <div className="product-sheet">
        <div className="product-title-row">
          <div>
            <h1>{product.title}</h1>
            <p className="product-sub">{product.subtitle}</p>
          </div>
        </div>
        <div className="product-tags">
          {(product.tags || []).map((tag) => <span key={tag}>#{tag}</span>)}
        </div>
        <div className="product-price-row">
          <div className="product-price">
            <span><small>¥</small>{(product.priceCents / 100).toFixed(product.priceCents % 100 === 0 ? 0 : 2)}{product.priceCents % 100 === 0 ? '' : ''}</span>
            {product.marketPriceCents > product.priceCents ? <s>{fmtMoney(product.marketPriceCents)}</s> : null}
            {product.marketPriceCents > product.priceCents ? (
              <em>省 {fmtMoney(product.marketPriceCents - product.priceCents)}</em>
            ) : null}
          </div>
          <span className="product-sales">已售 {product.sales} · 库存 {stock}</span>
        </div>
        <div className="product-perks">
          <span><ShieldCheck size={15} /> 正品保障</span>
          <span><Truck size={15} /> {shippingPerkLabel(meta)}</span>
          <span><RotateCcw size={15} /> 7 天无理由</span>
        </div>
        <p className="product-desc">{product.description}</p>
      </div>

      <DetailDesignView design={design} product={product} className="product-design" />

      {compare?.quotes?.length ? (
        <section className="compare-card">
          <div className="compare-head">
            <div>
              <p className="section-kicker">PRICE CHECK</p>
              <h2>同品牌同款比价</h2>
            </div>
            <span className="soft-badge">{compare.source === 'simulated' ? '演示行情' : '实时比价'}</span>
          </div>
          <div className="compare-mine">
            <span>星集优选价</span>
            <strong>{fmtMoney(product.priceCents)}</strong>
            {compare.summary.highestCents > product.priceCents ? (
              <em>比最高参考价省 {fmtMoney(compare.summary.highestCents - product.priceCents)}</em>
            ) : null}
          </div>
          <div className="compare-list">
            {compare.quotes.map((quote) => {
              const width = Math.max(18, Math.round((quote.priceCents / compare.summary.highestCents) * 100));
              return (
                <a key={`${quote.platform}-${quote.shopName}`} href={quote.url} target="_blank" rel="noreferrer noopener" className="compare-row">
                  <div className="compare-row__top">
                    <div className="compare-platform">
                      <span className={`platform-dot platform-${quote.platformKey || 'other'}`}>{quote.platform.slice(0, 1)}</span>
                      <div>
                        <strong>{quote.platform}</strong>
                        <span>{quote.shopName}</span>
                      </div>
                    </div>
                    <div className="compare-price">
                      {quote.isLowest ? <span className="lowest-tag">参考最低</span> : null}
                      <strong>{fmtMoney(quote.priceCents)}</strong>
                      <ExternalLink size={13} />
                    </div>
                  </div>
                  <div className="compare-bar"><i style={{ width: `${width}%` }} /></div>
                  <div className="compare-meta">
                    <span>评分 {quote.rating}</span><span>月销 {quote.sales}</span><span>{quote.shippingCents > 0 ? `运费 ${fmtMoney(quote.shippingCents)}` : '包邮'}</span>
                  </div>
                </a>
              );
            })}
          </div>
          <p className="compare-disclaimer">{compare.disclaimer}</p>
        </section>
      ) : null}

      {product.related?.length ? (
        <section className="related-section">
          <div className="section-head">
            <div><p className="section-kicker">YOU MAY ALSO LIKE</p><h2>看了又看</h2></div>
          </div>
          <div className="related-scroll">
            {product.related.map((item) => (
              <Link to={`/product/${item.id}`} key={item.id} className="related-card">
                <div className="related-card__media"><AssetImage src={item.image} alt={item.title} /></div>
                <h3>{item.title}</h3>
                <span>{fmtMoney(item.priceCents, { decimals: 0 })}</span>
              </Link>
            ))}
          </div>
        </section>
      ) : null}

      {!stock ? (
        <EmptyState title="这件好物暂时售罄" description="AI 店长已经记下补货提醒，去逛逛其他精选吧。" />
      ) : null}

      <div className="product-action-bar">
        <div className="qty-stepper" aria-label="购买数量">
          <button type="button" aria-label="减少数量" disabled={qty <= 1} onClick={() => setQty((n) => Math.max(1, n - 1))}><Minus size={15} /></button>
          <span>{qty}</span>
          <button type="button" aria-label="增加数量" disabled={qty >= Math.min(stock, 99)} onClick={() => setQty((n) => Math.min(Math.min(stock, 99), n + 1))}><Plus size={15} /></button>
        </div>
        <button type="button" className="btn btn-soft btn-action" disabled={!canBuy} onClick={() => handleAdd()}>加入购物车</button>
        <button type="button" className="btn btn-primary btn-action" disabled={!canBuy} onClick={handleBuy}>{canBuy ? '立即购买' : '已售罄'}</button>
      </div>
      <p className="shop-footnote">支付由微信支付提供，订单以支付成功回调为准</p>
    </div>
  );
}
