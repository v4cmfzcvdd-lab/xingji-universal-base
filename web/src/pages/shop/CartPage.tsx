import { Link, useNavigate } from 'react-router-dom';
import { Minus, Plus, Trash2, ShoppingBag, ArrowRight, Truck } from 'lucide-react';
import { PageHeader, EmptyState, AssetImage } from '../../components/ui';
import { useCart } from '../../lib/cart';
import { useAuth } from '../../lib/auth';
import { fmtMoney } from '../../lib/format';
import { toast } from '../../lib/toast';

export default function CartPage() {
  const cart = useCart();
  const navigate = useNavigate();
  const { meta } = useAuth();
  const fee = meta?.shipping.feeCents ?? 0;
  const threshold = meta?.shipping.freeThresholdCents ?? 0;
  const freeShippingGap = Math.max(0, threshold - cart.totalCents);

  return (
    <div className="cart-page shop-subpage">
      <PageHeader title="购物车" subtitle={cart.count ? `共 ${cart.count} 件好物` : '把喜欢的都装进来'} onBack={() => { navigate('/shop'); return false; }} />
      <div className="subpage-body">
        {!cart.items.length ? (
          <EmptyState
            icon={<ShoppingBag size={28} />}
            title="购物车还是空的"
            description="AI 店长今天挑了不少好物，去逛逛吧。"
            action={<Link to="/shop" className="btn btn-primary">去逛逛 <ArrowRight size={16} /></Link>}
          />
        ) : (
          <>
            {threshold > 0 && freeShippingGap > 0 ? (
              <div className="shipping-tip"><Truck size={16} /><span>再买 <strong>{fmtMoney(freeShippingGap)}</strong> 即可包邮（未满 ¥{threshold / 100} 运费 ¥{fee / 100}）</span></div>
            ) : (
              <div className="shipping-tip shipping-tip--done"><Truck size={16} /><span>{threshold > 0 ? `已满足满 ¥${threshold / 100} 包邮条件` : '全场包邮'}</span></div>
            )}
            <div className="cart-list">
              {cart.items.map((item) => (
                <div className="cart-item" key={item.productId}>
                  <Link to={`/product/${item.productId}`} className="cart-item__media">
                    <AssetImage src={item.image} alt={item.title} />
                  </Link>
                  <div className="cart-item__info">
                    <Link to={`/product/${item.productId}`} className="cart-item__title">{item.title}</Link>
                    <span className="cart-item__price">{fmtMoney(item.priceCents)}</span>
                    <div className="cart-item__foot">
                      <div className="qty-stepper qty-stepper--sm" aria-label={`${item.title}数量`}>
                        <button type="button" aria-label="减少数量" disabled={item.qty <= 1} onClick={() => cart.setQty(item.productId, item.qty - 1)}><Minus size={14} /></button>
                        <span>{item.qty}</span>
                        <button type="button" aria-label="增加数量" disabled={item.qty >= (item.stock ? Math.min(item.stock, 99) : 99)} onClick={() => cart.setQty(item.productId, item.qty + 1)}><Plus size={14} /></button>
                      </div>
                      <span className="cart-item__subtotal">{fmtMoney(item.priceCents * item.qty)}</span>
                      <button type="button" className="icon-btn cart-item__remove" aria-label={`移除${item.title}`} onClick={() => { cart.removeItem(item.productId); toast('已从购物车移除', 'info'); }}>
                        <Trash2 size={17} />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
            <div className="cart-summary">
              <div className="cart-summary__row"><span>商品小计</span><strong>{fmtMoney(cart.totalCents)}</strong></div>
              <div className="cart-summary__row cart-summary__row--muted"><span>运费</span><span>{threshold > 0 && freeShippingGap > 0 ? `结算时计算（¥${fee / 100}）` : '包邮'}</span></div>
              <div className="cart-summary__row cart-summary__row--muted"><span>优惠</span><span>可在结算页使用优惠券</span></div>
              <button type="button" className="btn btn-primary btn-block btn-lg" onClick={() => navigate('/checkout')}>
                去结算（{cart.count} 件） <ArrowRight size={18} />
              </button>
              <Link to="/shop" className="cart-continue">继续逛逛</Link>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
