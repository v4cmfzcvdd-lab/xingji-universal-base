import { useMemo, useState } from 'react';
import { RefreshCw, ReceiptText, Search, Wallet, Clock3, CheckCircle2 } from 'lucide-react';
import { adminToken, api } from '../../lib/api';
import { useFetch } from '../../lib/hooks';
import { fmtDateTime, fmtMoney, orderStatusLabel, shortNo } from '../../lib/format';
import type { Order } from '../../lib/types';
import AdminPageHeader from '../../components/AdminPageHeader';
import { AssetImage, EmptyState, ErrorBlock, LoadingBlock, Modal } from '../../components/ui';

export default function AdminOrders() {
  const feed = useFetch<{ orders: Order[] }>(() => api('/admin/orders?limit=100', { token: adminToken() }), []);
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [detail, setDetail] = useState<Order | null>(null);
  const orders = feed.data?.orders || [];

  const stats = useMemo(() => {
    const paid = orders.filter((o) => o.status === 'paid');
    return {
      count: orders.length,
      paidCount: paid.length,
      paidTotal: paid.reduce((sum, o) => sum + o.totalCents, 0),
      pending: orders.filter((o) => o.status === 'pending').length,
    };
  }, [orders]);

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    return orders.filter((o) => {
      if (filter !== 'all' && o.status !== filter) return false;
      if (!keyword) return true;
      return `${o.orderNo} ${o.userName || ''} ${o.receiver.name} ${o.receiver.phone}`.toLowerCase().includes(keyword);
    });
  }, [orders, filter, query]);

  return (
    <div className="admin-page orders-admin-page">
      <AdminPageHeader kicker="ORDERS" title="订单管理" subtitle="查看全部订单、买家、收货信息与微信支付结算结果。">
        <button type="button" className="btn btn-ghost" onClick={() => feed.reload()} disabled={feed.loading}><RefreshCw size={15} /> 刷新订单</button>
      </AdminPageHeader>

      <section className="stat-mini-row stat-mini-row--4">
        <div className="stat-mini"><span><ReceiptText size={14} /> 全部订单</span><strong>{stats.count}</strong></div>
        <div className="stat-mini"><span><CheckCircle2 size={14} /> 已支付订单</span><strong>{stats.paidCount}</strong></div>
        <div className="stat-mini"><span><Wallet size={14} /> 已支付金额</span><strong>{fmtMoney(stats.paidTotal)}</strong></div>
        <div className="stat-mini stat-mini--warn"><span><Clock3 size={14} /> 待支付</span><strong>{stats.pending}</strong></div>
      </section>

      <section className="panel table-panel">
        <div className="table-toolbar">
          <label className="search-box search-box--admin">
            <Search size={17} />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索订单号、买家或收货人" aria-label="搜索订单" />
          </label>
          <div className="filter-chips">
            {[{ key: 'all', label: '全部' }, { key: 'paid', label: '已支付' }, { key: 'pending', label: '待支付' }].map((item) => (
              <button type="button" key={item.key} className={`filter-chip ${filter === item.key ? 'is-active' : ''}`} onClick={() => setFilter(item.key)}>{item.label}</button>
            ))}
          </div>
        </div>
        {feed.loading && !feed.data ? <LoadingBlock label="正在读取订单…" /> : feed.error ? <ErrorBlock message={feed.error} onRetry={feed.reload} /> : filtered.length ? (
          <div className="table-wrap">
            <table className="data-table orders-table">
              <thead><tr><th>订单号</th><th>买家 / 收货人</th><th>商品</th><th>实付</th><th>状态</th><th>下单时间</th></tr></thead>
              <tbody>
                {filtered.map((order) => (
                  <tr key={order.id} className="clickable-row" onClick={() => setDetail(order)}>
                    <td><strong className="mono">{shortNo(order.orderNo)}</strong><span className="td-sub">ID #{order.id} · {order.payMode === 'wechat_jsapi' ? '微信支付' : order.payMode}</span></td>
                    <td>{order.userName || `会员 #${order.userId}`}<span className="td-sub">{order.receiver.name} · {order.receiver.phone}</span></td>
                    <td><div className="td-item-titles">{order.items.slice(0, 2).map((item) => <span key={item.productId}>{item.title} ×{item.qty}</span>)}{order.items.length > 2 ? <em>等 {order.items.length} 件</em> : null}</div></td>
                    <td><strong>{fmtMoney(order.totalCents)}</strong><span className="td-sub">{order.discountCents > 0 ? `优惠 ${fmtMoney(order.discountCents)}` : order.shippingCents > 0 ? `含运费 ${fmtMoney(order.shippingCents)}` : '包邮'}</span></td>
                    <td><span className={`status-pill status-pill--${order.status}`}>{orderStatusLabel(order.status)}</span></td>
                    <td className="td-muted">{fmtDateTime(order.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState icon={<ReceiptText size={26} />} title="还没有订单" description="调整筛选条件，或等待顾客在商城内下单。" />
        )}
      </section>

      <Modal open={Boolean(detail)} onClose={() => setDetail(null)} title={`订单详情 · ${detail ? shortNo(detail.orderNo) : ''}`} size="lg">
        {detail ? (
          <div className="order-detail">
            <div className="order-detail__head">
              <div><span>订单号</span><strong>{detail.orderNo}</strong></div>
              <span className={`status-pill status-pill--${detail.status}`}>{orderStatusLabel(detail.status)}</span>
            </div>
            <div className="order-detail__grid">
              <div><span>买家</span><strong>{detail.userName || `会员 #${detail.userId}`}</strong></div>
              <div><span>收货人</span><strong>{detail.receiver.name} · {detail.receiver.phone}</strong></div>
              <div className="order-detail__wide"><span>收货地址</span><strong>{detail.receiver.address}</strong></div>
              <div><span>下单时间</span><strong>{fmtDateTime(detail.createdAt)}</strong></div>
              <div><span>支付时间</span><strong>{detail.paidAt ? fmtDateTime(detail.paidAt) : '—'}</strong></div>
            </div>
            <div className="order-detail__items">
              {detail.items.map((item, index) => (
                <div className="order-detail__item" key={`${item.productId}-${index}`}>
                  <div className="order-detail__media"><AssetImage src={item.image} alt={item.title} /></div>
                  <div><strong>{item.title}</strong><span>{fmtMoney(item.priceCents)} × {item.qty}</span></div>
                  <b>{fmtMoney(item.priceCents * item.qty)}</b>
                </div>
              ))}
            </div>
            <div className="order-detail__totals">
              <div><span>商品小计</span><span>{fmtMoney(detail.subtotalCents)}</span></div>
              <div><span>优惠</span><span>-{fmtMoney(detail.discountCents)}</span></div>
              <div><span>运费</span><span>{detail.shippingCents > 0 ? fmtMoney(detail.shippingCents) : '包邮'}</span></div>
              <div className="order-detail__grand"><span>实付</span><strong>{fmtMoney(detail.totalCents)}</strong></div>
            </div>
            {detail.remark ? <p className="order-detail__remark"><span>买家备注</span>{detail.remark}</p> : null}
            <p className="muted-text">演示提示：发货与物流信息将在接入真实支付/履约服务后提供。</p>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
