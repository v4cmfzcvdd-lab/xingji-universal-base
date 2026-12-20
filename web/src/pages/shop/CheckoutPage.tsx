import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams, Link } from 'react-router-dom';
import { MapPin, Ticket, ShieldCheck, ArrowRight, Check, ShoppingBag, Sparkles } from 'lucide-react';
import { ADDRESS_KEY, api, guestToken } from '../../lib/api';
import { useFetch } from '../../lib/hooks';
import { useAuth } from '../../lib/auth';
import { useCart } from '../../lib/cart';
import { toast } from '../../lib/toast';
import { payOrderWithWechat } from '../../lib/wechat-pay';
import { couponKindLabel, couponValueText, fmtMoney, yuanToCents } from '../../lib/format';
import type { CartItem, Coupon, Order, Product } from '../../lib/types';
import { AssetImage, ErrorBlock, LoadingBlock, PageHeader, Spinner } from '../../components/ui';

interface CheckoutData { items: CartItem[]; coupons: Coupon[]; mode: 'buy' | 'cart' }

export default function CheckoutPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { meta, refreshUser } = useAuth();
  const paymentReady = Boolean(meta?.payment?.configured && meta?.payment?.channels?.h5);
  const cart = useCart();
  const buyId = Number(searchParams.get('buy') || 0);
  const buyQty = Math.max(1, Math.min(99, Number(searchParams.get('qty') || 1) || 1));
  const mode: 'buy' | 'cart' = buyId > 0 ? 'buy' : 'cart';

  const data = useFetch<CheckoutData>(async () => {
    let items: CartItem[] = [];
    if (buyId > 0) {
      const res = await api<{ product: Product }>(`/products/${buyId}`);
      const p = res.product;
      items = [{ productId: p.id, title: p.title, image: p.image, priceCents: p.priceCents, qty: Math.min(buyQty, Math.max(1, p.stock)), stock: p.stock }];
    } else {
      items = cart.items.map((item) => ({ ...item }));
    }
    const couponRes = await api<{ coupons: Coupon[] }>('/coupons', { token: guestToken() });
    return { items, coupons: couponRes.coupons.filter((c) => c.status === 'unused'), mode };
  }, [buyId, buyQty, mode]);

  const [form, setForm] = useState({ name: '', phone: '', address: '', remark: '' });
  const [couponId, setCouponId] = useState<number | null>(null);
  const [couponTouched, setCouponTouched] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');

  useEffect(() => {
    try {
      const saved = localStorage.getItem(ADDRESS_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        setForm((prev) => ({ ...prev, name: parsed.name || '', phone: parsed.phone || '', address: parsed.address || '' }));
      }
    } catch { /* ignore */ }
  }, []);

  const items = data.data?.items || [];
  const coupons = data.data?.coupons || [];
  const subtotal = useMemo(() => items.reduce((sum, item) => sum + item.priceCents * item.qty, 0), [items]);
  const freeThreshold = meta?.shipping.freeThresholdCents ?? 0;
  const shippingFee = meta?.shipping.feeCents ?? 0;
  const shippingBase = subtotal > 0 && freeThreshold > 0 && subtotal < freeThreshold ? shippingFee : 0;

  const couponSaving = (coupon: Coupon): number => {
    if (subtotal < coupon.minSpendCents) return 0;
    if (coupon.kind === 'amount') return Math.min(subtotal, coupon.amountCents);
    if (coupon.kind === 'percent') return Math.round(subtotal * (100 - (coupon.discountPercent || 100)) / 100);
    if (coupon.kind === 'free_shipping') return shippingBase;
    return 0;
  };

  useEffect(() => {
    if (!data.data || couponTouched) return;
    let best: Coupon | null = null;
    let bestSaving = 0;
    for (const coupon of coupons) {
      const saving = couponSaving(coupon);
      if (saving > bestSaving) { best = coupon; bestSaving = saving; }
    }
    setCouponId(best ? best.id : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.data, couponTouched]);

  const selectedCoupon = coupons.find((c) => c.id === couponId) || null;
  const usableSelected = selectedCoupon && subtotal >= selectedCoupon.minSpendCents ? selectedCoupon : null;
  const discount = usableSelected ? couponSaving(usableSelected) : 0;
  const shipping = usableSelected?.kind === 'free_shipping' ? 0 : shippingBase;
  const total = Math.max(0, subtotal - discount + shipping);

  const update = (key: keyof typeof form, value: string) => setForm((prev) => ({ ...prev, [key]: value }));

  const submit = async () => {
    if (submitting) return;
    setFormError('');
    if (!form.name.trim()) { setFormError('请填写收货人姓名'); return; }
    if (!/^1[3-9]\d{9}$/.test(form.phone.trim())) { setFormError('请填写正确的 11 位手机号'); return; }
    if (form.address.trim().length < 5) { setFormError('请填写完整的收货地址'); return; }
    setSubmitting(true);
    let createdOrderId: number | null = null;
    try {
      const created = await api<{ order: Order }>('/orders', {
        method: 'POST', token: guestToken(),
        body: {
          items: items.map((item) => ({ productId: item.productId, qty: item.qty })),
          receiver: { name: form.name.trim(), phone: form.phone.trim(), address: form.address.trim() },
          couponId: couponId || undefined, remark: form.remark.trim(),
        },
      });
      createdOrderId = created.order.id;
      try { localStorage.setItem(ADDRESS_KEY, JSON.stringify({ name: form.name.trim(), phone: form.phone.trim(), address: form.address.trim() })); } catch { /* ignore */ }
      if (mode === 'cart') cart.clear();
      const payment = await payOrderWithWechat(created.order.id);
      await refreshUser().catch(() => null);
      toast(payment.paid ? '支付成功，订单已确认' : '支付结果确认中，请在订单页查看；如已完成支付，稍后会自动更新', payment.paid ? 'success' : 'info');
      navigate(payment.paid ? '/orders?paid=1' : '/orders', { replace: true });
    } catch (error: any) {
      setSubmitting(false);
      if (createdOrderId) {
        toast((error as any)?.code === 'CANCELLED' ? '已取消支付，订单可在订单页继续支付' : (error?.message || '支付未完成，可在订单页继续支付'), 'info');
        navigate('/orders', { replace: true });
      } else {
        setFormError(error?.message || '下单失败，请稍后再试');
        toast(error?.message || '下单失败，请稍后再试', 'error');
      }
    }
  };

  if (data.loading && !data.data) {
    return <div className="checkout-page"><PageHeader title="确认订单" /><LoadingBlock label="正在核对价格与优惠…" /></div>;
  }
  if (data.error) {
    return <div className="checkout-page"><PageHeader title="确认订单" /><ErrorBlock message={data.error} onRetry={data.reload} /></div>;
  }
  if (!items.length) {
    return (
      <div className="checkout-page">
        <PageHeader title="确认订单" />
        <div className="empty-state">
          <div className="empty-icon"><ShoppingBag size={28} /></div>
          <h3>还没有可结算的商品</h3>
          <p>先去挑选几件喜欢的好物，再回来结算吧。</p>
          <Link to="/shop" className="btn btn-primary">去逛逛 <ArrowRight size={16} /></Link>
        </div>
      </div>
    );
  }

  return (
    <div className="checkout-page">
      <PageHeader title="确认订单" subtitle={`共 ${items.reduce((n, i) => n + i.qty, 0)} 件 · 微信支付`} />
      <div className="checkout-body">
        <section className="card address-card">
          <div className="card-title"><MapPin size={18} /><h2>收货信息</h2></div>
          <div className="form-grid">
            <label className="field">
              <span>收货人</span>
              <input value={form.name} onChange={(e) => update('name', e.target.value)} placeholder="请输入姓名" maxLength={30} autoComplete="name" />
            </label>
            <label className="field">
              <span>手机号</span>
              <input value={form.phone} onChange={(e) => update('phone', e.target.value.replace(/[^\d]/g, '').slice(0, 11))} placeholder="11 位手机号" inputMode="numeric" maxLength={11} autoComplete="tel" />
            </label>
            <label className="field field--full">
              <span>收货地址</span>
              <textarea value={form.address} onChange={(e) => update('address', e.target.value)} placeholder="省 / 市 / 区 / 街道门牌号" rows={2} maxLength={200} />
            </label>
            <label className="field field--full">
              <span>订单备注 <em>选填</em></span>
              <input value={form.remark} onChange={(e) => update('remark', e.target.value)} placeholder="例如：工作日送达、需要礼品包装" maxLength={200} />
            </label>
          </div>
        </section>

        <section className="card order-items-card">
          <div className="card-title"><ShoppingBag size={18} /><h2>商品清单</h2></div>
          <div className="checkout-items">
            {items.map((item) => (
              <div className="checkout-item" key={item.productId}>
                <div className="checkout-item__media"><AssetImage src={item.image} alt={item.title} /></div>
                <div className="checkout-item__info">
                  <strong>{item.title}</strong>
                  <span>{fmtMoney(item.priceCents)} × {item.qty}</span>
                </div>
                <b>{fmtMoney(item.priceCents * item.qty)}</b>
              </div>
            ))}
          </div>
        </section>

        <section className="card checkout-coupon-card">
          <div className="card-title"><Ticket size={18} /><h2>优惠券</h2><span className="card-title__hint">{coupons.length ? `${coupons.length} 张可用` : '暂无优惠券'}</span></div>
          {coupons.length ? (
            <div className="coupon-options">
              <button type="button" className={`coupon-option ${couponId === null ? 'is-selected' : ''}`} onClick={() => { setCouponId(null); setCouponTouched(true); }}>
                <span className="coupon-option__radio">{couponId === null ? <Check size={13} /> : null}</span>
                <div><strong>不使用优惠券</strong><em>保留优惠券下次使用</em></div>
              </button>
              {coupons.map((coupon) => {
                const usable = subtotal >= coupon.minSpendCents;
                const selected = couponId === coupon.id;
                return (
                  <button
                    type="button"
                    key={coupon.id}
                    className={`coupon-option ${selected ? 'is-selected' : ''} ${!usable ? 'is-disabled' : ''}`}
                    disabled={!usable}
                    onClick={() => { setCouponId(coupon.id); setCouponTouched(true); }}
                  >
                    <span className="coupon-option__radio">{selected ? <Check size={13} /> : null}</span>
                    <span className="coupon-option__value">{couponValueText(coupon)}</span>
                    <div>
                      <strong>{coupon.title} <small>{couponKindLabel(coupon.kind)}</small></strong>
                      <em>{coupon.minSpendCents > 0 ? `满 ¥${coupon.minSpendCents / 100} 可用` : '无门槛'} · {coupon.expiresAt.slice(0, 10)} 到期{!usable ? ` · 还差 ¥${((coupon.minSpendCents - subtotal) / 100).toFixed(2)}` : ''}</em>
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="muted-text">去活动中心参与抽奖，有机会获得更多优惠券。</p>
          )}
        </section>

        <section className="card totals-card">
          <div className="totals-row"><span>商品小计</span><span>{fmtMoney(subtotal)}</span></div>
          <div className="totals-row"><span>运费（{freeThreshold > 0 ? `满 ¥${freeThreshold / 100} 包邮` : '全场包邮'}）</span><span>{shipping === 0 ? <em className="free-text">包邮</em> : fmtMoney(shipping)}</span></div>
          <div className="totals-row"><span>优惠券抵扣</span><span className="discount-text">-{fmtMoney(discount)}</span></div>
          <div className="totals-row totals-row--grand"><span>应付金额</span><strong>{fmtMoney(total)}</strong></div>
        </section>

        {formError ? <p className="form-error" role="alert">{formError}</p> : null}
        {paymentReady ? (
          <div className="wechat-pay-note"><ShieldCheck size={16} /><span>将使用<strong>微信支付</strong>完成付款；支付结果以微信支付成功回调为准，未完成支付的订单可在「我的订单」继续支付。</span></div>
        ) : (
          <div className="wechat-pay-note" role="status"><ShieldCheck size={16} /><span><strong>微信支付尚未配置完成，暂时不能付款。</strong> 请管理员到后台「系统设置 → 微信登录与支付」补齐商户参数，配置完成后刷新本页再试。</span></div>
        )}
        <button type="button" className="btn btn-primary btn-block btn-lg" disabled={submitting || !paymentReady} onClick={submit}>
          {submitting ? <><Spinner light size={18} /> 正在支付…</> : <><Sparkles size={18} /> 确认支付 {fmtMoney(total)}</>}
        </button>
        <p className="shop-footnote">下单即表示同意《星集优选购买须知》· 支持 7 天无理由退换</p>
      </div>
    </div>
  );
}
