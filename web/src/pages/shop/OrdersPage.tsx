import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { CheckCircle2, Clock3, Package, ReceiptText, ArrowRight } from 'lucide-react';
import { api, guestToken } from '../../lib/api';
import { useFetch } from '../../lib/hooks';
import { useAuth } from '../../lib/auth';
import { toast } from '../../lib/toast';
import { payOrderWithWechat } from '../../lib/wechat-pay';
import { fmtDateTime, fmtMoney, orderStatusLabel, shortNo } from '../../lib/format';
import type { Order } from '../../lib/types';
import { AssetImage, EmptyState, ErrorBlock, LoadingBlock, PageHeader, Spinner } from '../../components/ui';

export default function OrdersPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { refreshUser, meta } = useAuth();
  const paymentReady = Boolean(meta?.payment?.configured && meta?.payment?.channels?.h5);
  const feed = useFetch<{ orders: Order[] }>(() => api('/orders', { token: guestToken() }), []);
  const [payingId, setPayingId] = useState<number | null>(null);
  const justPaid = searchParams.get('paid') === '1';
  const orders = feed.data?.orders || [];

  const payAgain = async (order: Order) => {
    if (payingId) return;
    if (!paymentReady) { toast('微信支付尚未配置完成，暂时不能付款', 'error'); return; }
    setPayingId(order.id);
    try {
      const result = await payOrderWithWechat(order.id);
      toast(result.paid ? '支付成功' : '支付结果确认中，请稍后刷新订单状态', result.paid ? 'success' : 'info');
      await refreshUser().catch(() => null);
      feed.reload();
    } catch (error: any) {
      toast(error?.message || '支付未完成，请稍后再试', 'error');
      feed.reload();
    } finally {
      setPayingId(null);
    }
  };

  return (
    <div className="orders-page shop-subpage">
      <PageHeader title="我的订单" subtitle="每一笔认真挑选，都值得被好好记录" onBack={() => { navigate('/profile'); return false; }} />
      <div className="subpage-body">
        {justPaid ? (
          <div className="paid-banner">
            <CheckCircle2 size={22} />
            <div><strong>支付成功</strong><span>AI 店长已经收到订单，会尽快为你安排发货。</span></div>
          </div>
        ) : null}
        {feed.loading && !feed.data ? <LoadingBlock label="正在读取订单…" /> : feed.error ? <ErrorBlock message={feed.error} onRetry={feed.reload} /> : !orders.length ? (
          <EmptyState icon={<ReceiptText size={28} />} title="还没有订单" description="挑一件喜欢的好物，开启第一笔订单吧。" action={<Link to="/shop" className="btn btn-primary">去逛逛 <ArrowRight size={16} /></Link>} />
        ) : (
          <div className="order-list">
            {!paymentReady ? (
              <div className="wechat-pay-note" role="status"><span>微信支付尚未配置完成，待支付订单暂时不能继续付款。请管理员到后台「系统设置 → 微信登录与支付」补齐商户参数。</span></div>
            ) : null}
            {orders.map((order) => (
              <article className="order-card" key={order.id}>
                <header className="order-card__head">
                  <div><span>订单号</span><strong>{shortNo(order.orderNo)}</strong></div>
                  <span className={`order-status order-status--${order.status}`}>{order.status === 'pending' ? <Clock3 size={13} /> : <CheckCircle2 size={13} />} {orderStatusLabel(order.status)}</span>
                </header>
                <div className="order-card__items">
                  {order.items.map((item, index) => (
                    <Link to={`/product/${item.productId}`} className="order-item" key={`${item.productId}-${index}`}>
                      <div className="order-item__media"><AssetImage src={item.image} alt={item.title} /></div>
                      <div><strong>{item.title}</strong><span>{fmtMoney(item.priceCents)} × {item.qty}</span></div>
                      <b>{fmtMoney(item.priceCents * item.qty)}</b>
                    </Link>
                  ))}
                </div>
                <div className="order-card__meta">
                  <span><Package size={14} /> {order.receiver.name} · {order.receiver.address}</span>
                  <span>{fmtDateTime(order.createdAt)}</span>
                </div>
                <footer className="order-card__foot">
                  <div className="order-total">
                    {order.discountCents > 0 ? <em>券已抵 {fmtMoney(order.discountCents)}</em> : null}
                    <span>实付 <strong>{fmtMoney(order.totalCents)}</strong></span>
                  </div>
                  {order.status === 'pending' ? (
                    <button type="button" className="btn btn-primary btn-sm" disabled={payingId === order.id || !paymentReady} onClick={() => payAgain(order)}>
                      {payingId === order.id ? <Spinner light size={15} /> : null} 继续支付
                    </button>
                  ) : (
                    <span className="order-paid-time">{order.paidAt ? `${fmtDateTime(order.paidAt)} 支付` : '已支付'}</span>
                  )}
                </footer>
              </article>
            ))}
            <p className="shop-footnote">支付结果由微信支付成功回调确认；如刚完成支付请稍候刷新</p>
          </div>
        )}
      </div>
    </div>
  );
}
