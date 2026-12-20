import { Link } from 'react-router-dom';
import {
  TrendingUp, TrendingDown, ShoppingBag, Wallet, Users, Gift, Sparkles, ArrowUpRight, ArrowRight,
  AlertTriangle, ShieldCheck, Activity, RefreshCw, Bot, PackageX, Boxes, Radio, Clock3, PartyPopper,
} from 'lucide-react';
import { api, adminToken, assetUrl } from '../../lib/api';
import { useFetch } from '../../lib/hooks';
import { useAuth } from '../../lib/auth';
import { fmtCompactMoney, fmtMoney, fmtDateTime, orderStatusLabel, severityLabel, shortNo, timeAgo } from '../../lib/format';
import type { DashboardData, Insight } from '../../lib/types';
import AdminPageHeader from '../../components/AdminPageHeader';
import { AssetImage, ErrorBlock, LoadingBlock, ScoreRing, Spinner } from '../../components/ui';

const TONE_ICON: Record<string, any> = { good: TrendingUp, warn: AlertTriangle, info: Sparkles };

function greeting(): string {
  const hour = Number(new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', hour: '2-digit', hour12: false }).format(new Date()));
  if (hour < 6) return '夜深了';
  if (hour < 12) return '上午好';
  if (hour < 18) return '下午好';
  return '晚上好';
}

function pctNode(value: number | null, label = '较昨日') {
  if (value === null) return <span className="kpi-change kpi-change--flat">{label} —</span>;
  const positive = value >= 0;
  return (
    <span className={`kpi-change ${positive ? 'kpi-change--up' : 'kpi-change--down'}`}>
      {positive ? <TrendingUp size={13} /> : <TrendingDown size={13} />}{positive ? '+' : ''}{value}% <small>{label}</small>
    </span>
  );
}

export default function AdminDashboard() {
  const { adminUser, adminLogout } = useAuth();
  const feed = useFetch<DashboardData>(() => api('/admin/dashboard', { token: adminToken() }), []);
  const data = feed.data;

  if (feed.loading && !data) {
    return <div className="admin-page"><AdminPageHeader title="经营驾驶舱" subtitle="正在汇总今日经营数据…" /><LoadingBlock label="AI 店长正在汇总数据…" minHeight={360} /></div>;
  }
  if (feed.error || !data) {
    return <div className="admin-page"><AdminPageHeader title="经营驾驶舱" /><ErrorBlock message={feed.error || '数据加载失败'} onRetry={feed.reload} /></div>;
  }

  const { metrics, trend, insights, recentOrders, lowStock, topActivities, latestReport, watchdog, schedule, mode } = data;
  const maxGmv = Math.max(1, ...trend.map((t) => t.gmvCents));
  const badgeForWatchdog = watchdog?.status === 'critical' ? 'critical' : watchdog?.status === 'warning' ? 'warning' : watchdog?.status === 'unknown' ? 'unknown' : 'healthy';
  const nextReport = schedule?.jobs?.report?.nextRunAtShanghai || schedule?.jobs?.report?.time || '—';

  return (
    <div className="admin-page dashboard-page">
      <AdminPageHeader
        kicker="COMMAND CENTER"
        title="经营总驾驶舱"
        subtitle={`${metrics.dayKey} · ${greeting()}，${adminUser?.name || '老板'}。全店累计与今日经营一屏总览，AI 店长已为你整理好重点。`}
      >
        {mode?.env === 'production' ? <span className="admin-chip admin-chip--green">生产环境</span> : <span className="admin-chip admin-chip--warm">非生产环境</span>}
        <button type="button" className="btn btn-ghost" onClick={() => feed.reload()} disabled={feed.loading}>{feed.loading ? <Spinner size={15} /> : <RefreshCw size={15} />} 刷新数据</button>
        <Link to="/admin/listing" className="btn btn-primary"><Sparkles size={16} /> AI 上架新品</Link>
      </AdminPageHeader>

      <section className="dashboard-hero-strip">
        <div className="hero-insight">
          <span className="hero-insight__icon"><Bot size={20} /></span>
          <div>
            <strong>AI 店长播报</strong>
            <p>{insights[0]?.title}{insights[0]?.detail ? `，${insights[0].detail}` : ''}</p>
          </div>
        </div>
        <div className="hero-statuses">
          <Link to="/admin/ops" className="hero-status-pill">
            <ShieldCheck size={16} /><span>安全评分</span><strong>{latestReport ? latestReport.score : '—'}</strong>
            <em className={`status-dot-text status-${latestReport?.severity || 'unknown'}`}>{latestReport ? severityLabel(latestReport.severity) : '待巡检'}</em>
          </Link>
          <Link to="/admin/ops" className="hero-status-pill">
            <Radio size={16} /><span>看门狗</span><strong>{watchdog?.running ? (badgeForWatchdog === 'critical' ? '严重' : badgeForWatchdog === 'warning' ? '预警' : '正常') : '未启动'}</strong>
            <em>{watchdog?.lastCheckAt ? timeAgo(watchdog.lastCheckAt) : '等待检查'}</em>
          </Link>
          <Link to="/admin/bot" className="hero-status-pill">
            <Bot size={16} /><span>微信 Bot</span><strong>随时待命</strong><em>发消息即可管理</em>
          </Link>
        </div>
      </section>

      <div className="dashboard-section-title panel-kicker">TOTAL OVERVIEW · 全店累计</div>
      <section className="kpi-grid kpi-grid--totals">
        <article className="kpi-card">
          <div className="kpi-card__top"><span className="kpi-icon kpi-icon--coral"><Wallet size={20} /></span><span className="kpi-label">累计成交额</span></div>
          <div className="kpi-value">{fmtMoney(metrics.totals.gmvCents)}</div>
          <div className="kpi-foot"><span className="kpi-change kpi-change--flat">累计支付 {metrics.totals.paidOrders} 笔</span><span className="kpi-muted">累计买家 {metrics.totals.paidBuyers} 人</span></div>
        </article>
        <article className="kpi-card">
          <div className="kpi-card__top"><span className="kpi-icon kpi-icon--sun"><ShoppingBag size={20} /></span><span className="kpi-label">累计支付订单</span></div>
          <div className="kpi-value">{metrics.totals.paidOrders}<small> 笔</small></div>
          <div className="kpi-foot"><span className="kpi-change kpi-change--flat">客单价 {fmtMoney(metrics.totals.paidOrders ? Math.round(metrics.totals.gmvCents / metrics.totals.paidOrders) : 0)}</span><span className="kpi-muted">待支付 {metrics.totals.pendingOrders} 笔</span></div>
        </article>
        <article className="kpi-card">
          <div className="kpi-card__top"><span className="kpi-icon kpi-icon--mint"><Users size={20} /></span><span className="kpi-label">累计会员</span></div>
          <div className="kpi-value">{metrics.totals.members}<small> 人</small></div>
          <div className="kpi-foot"><span className="kpi-change kpi-change--flat">今日新增 {metrics.today.newMembers} 人</span><span className="kpi-muted">累计买家 {metrics.totals.paidBuyers} 人</span></div>
        </article>
        <article className="kpi-card">
          <div className="kpi-card__top"><span className="kpi-icon kpi-icon--violet"><Boxes size={20} /></span><span className="kpi-label">在售商品</span></div>
          <div className="kpi-value">{metrics.totals.products}<small> 款</small></div>
          <div className="kpi-foot"><span className="kpi-change kpi-change--flat">低库存 {metrics.totals.lowStock} 款</span><span className="kpi-muted">售罄 {metrics.totals.outOfStock} 款</span></div>
        </article>
      </section>
      <div className="dashboard-section-title panel-kicker">TODAY · 今日经营</div>
      <section className="kpi-grid">
        <article className="kpi-card">
          <div className="kpi-card__top"><span className="kpi-icon kpi-icon--coral"><Wallet size={20} /></span><span className="kpi-label">今日成交额</span></div>
          <div className="kpi-value">{fmtMoney(metrics.today.gmvCents)}</div>
          <div className="kpi-foot">{pctNode(metrics.changes.gmvPct)}<span className="kpi-muted">昨日 {fmtMoney(metrics.yesterday.gmvCents, { decimals: 0 })}</span></div>
        </article>
        <article className="kpi-card">
          <div className="kpi-card__top"><span className="kpi-icon kpi-icon--sun"><ShoppingBag size={20} /></span><span className="kpi-label">今日支付订单</span></div>
          <div className="kpi-value">{metrics.today.orders}<small> 笔</small></div>
          <div className="kpi-foot">{pctNode(metrics.changes.ordersPct)}<span className="kpi-muted">待支付 {metrics.totals.pendingOrders} 笔</span></div>
        </article>
        <article className="kpi-card">
          <div className="kpi-card__top"><span className="kpi-icon kpi-icon--mint"><Users size={20} /></span><span className="kpi-label">今日访客</span></div>
          <div className="kpi-value">{metrics.today.visitors}<small> 人</small></div>
          <div className="kpi-foot">{pctNode(metrics.changes.visitorsPct)}<span className="kpi-muted">新增会员 {metrics.today.newMembers} 人</span></div>
        </article>
        <article className="kpi-card">
          <div className="kpi-card__top"><span className="kpi-icon kpi-icon--violet"><Gift size={20} /></span><span className="kpi-label">今日活动参与</span></div>
          <div className="kpi-value">{metrics.today.activityParticipations}<small> 人次</small></div>
          <div className="kpi-foot"><span className="kpi-change kpi-change--flat">进行中 {metrics.totals.activeActivities} 个活动</span><span className="kpi-muted">会员 {metrics.totals.members} 人</span></div>
        </article>
      </section>

      <section className="dash-grid dash-grid--two">
        <article className="panel trend-panel">
          <div className="panel-head">
            <div><p className="panel-kicker">7-DAY GMV</p><h2>近 7 天成交趋势</h2></div>
            <span className="panel-meta">累计 {fmtCompactMoney(trend.reduce((sum, t) => sum + t.gmvCents, 0))}</span>
          </div>
          <div className="trend-chart" role="img" aria-label="近 7 天成交额柱状图">
            {trend.map((item, index) => {
              const height = Math.max(5, Math.round((item.gmvCents / maxGmv) * 100));
              const isToday = index === trend.length - 1;
              return (
                <div className={`trend-col ${isToday ? 'is-today' : ''}`} key={item.date} title={`${item.date}：${fmtMoney(item.gmvCents)} · ${item.orders} 单`}>
                  <span className="trend-value">{item.gmvCents > 0 ? `¥${Math.round(item.gmvCents / 100)}` : '0'}</span>
                  <div className="trend-bar-wrap"><div className="trend-bar" style={{ height: `${height}%` }} /></div>
                  <span className="trend-label">{isToday ? '今天' : item.label}</span>
                </div>
              );
            })}
          </div>
        </article>

        <article className="panel insights-panel">
          <div className="panel-head">
            <div><p className="panel-kicker">AI INSIGHTS</p><h2>AI 经营洞察</h2></div>
            <span className="ai-chip"><Sparkles size={13} /> 实时生成</span>
          </div>
          <div className="insight-list">
            {insights.map((insight: Insight, index) => {
              const Icon = TONE_ICON[insight.tone] || Sparkles;
              return (
                <div className={`insight-item insight-item--${insight.tone}`} key={index}>
                  <span className="insight-icon"><Icon size={16} /></span>
                  <div><strong>{insight.title}</strong><p>{insight.detail}</p></div>
                </div>
              );
            })}
          </div>
          <Link to="/admin/bot" className="panel-link">让 AI 店长给出更具体的建议 <ArrowRight size={15} /></Link>
        </article>
      </section>

      <section className="dash-grid dash-grid--wide">
        <article className="panel orders-panel">
          <div className="panel-head">
            <div><p className="panel-kicker">RECENT ORDERS</p><h2>最近订单</h2></div>
            <Link to="/admin/orders" className="text-link">全部订单 <ArrowUpRight size={14} /></Link>
          </div>
          {recentOrders.length ? (
            <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th>订单</th><th>买家</th><th>金额</th><th>状态</th><th>下单时间</th></tr></thead>
                <tbody>
                  {recentOrders.map((order) => (
                    <tr key={order.id}>
                      <td><strong className="mono">{shortNo(order.orderNo)}</strong><span className="td-sub">{order.items.length} 件商品</span></td>
                      <td>{order.userName || `会员 #${order.userId}`}<span className="td-sub">{order.receiver.name}</span></td>
                      <td><strong>{fmtMoney(order.totalCents)}</strong></td>
                      <td><span className={`status-pill status-pill--${order.status}`}>{orderStatusLabel(order.status)}</span></td>
                      <td className="td-muted">{fmtDateTime(order.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <div className="panel-empty">还没有订单，去 Bot 助理或商品页生成第一笔成交吧。</div>}
        </article>

        <div className="dash-side">
          <article className="panel ops-mini-panel">
            <div className="panel-head">
              <div><p className="panel-kicker">SECURITY & OPS</p><h2>店铺安全状态</h2></div>
              <Link to="/admin/ops" className="text-link">运维安全 <ArrowUpRight size={14} /></Link>
            </div>
            <div className="ops-mini">
              <ScoreRing score={latestReport?.score ?? 0} size={108} severity={latestReport?.severity || 'healthy'} />
              <div className="ops-mini__copy">
                <strong>{latestReport ? `${severityLabel(latestReport.severity)} · 上次巡检 ${timeAgo(latestReport.createdAt)}` : '尚未执行安全巡检'}</strong>
                <p>{latestReport?.summary || '前往运维安全页执行首次巡检，获取安全评分与改进建议。'}</p>
                <div className="ops-mini__meta"><span><Radio size={13} /> 看门狗：{watchdog?.running ? (badgeForWatchdog === 'critical' ? '严重异常' : badgeForWatchdog === 'warning' ? '存在预警' : '运行正常') : '未启动'}</span><span><Clock3 size={13} /> 下次日报：{nextReport}</span></div>
              </div>
            </div>
          </article>

          <article className="panel low-stock-panel">
            <div className="panel-head">
              <div><p className="panel-kicker">INVENTORY ALERT</p><h2>库存预警</h2></div>
              <Link to="/admin/products" className="text-link">商品管理 <ArrowUpRight size={14} /></Link>
            </div>
            {lowStock.length ? (
              <div className="mini-product-list">
                {lowStock.map((product) => (
                  <div className="mini-product" key={product.id}>
                    <div className="mini-product__media"><AssetImage src={product.image} alt={product.title} /></div>
                    <div className="mini-product__info"><strong>{product.title}</strong><span>{fmtMoney(product.priceCents)} · 已售 {product.sales}</span></div>
                    <span className={`stock-pill ${product.stock === 0 ? 'stock-pill--out' : ''}`}>{product.stock === 0 ? '已售罄' : `剩 ${product.stock} 件`}</span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="panel-empty panel-empty--sm"><PackageX size={18} /> 库存充足，暂时没有需要补货的商品。</div>
            )}
          </article>
        </div>
      </section>

      <section className="dash-grid dash-grid--two dash-grid--bottom">
        <article className="panel">
          <div className="panel-head">
            <div><p className="panel-kicker">ACTIVITY PERFORMANCE</p><h2>活动表现</h2></div>
            <Link to="/admin/activities" className="text-link">活动中心 <ArrowUpRight size={14} /></Link>
          </div>
          <div className="activity-perf-list">
            {topActivities.length ? topActivities.map((activity) => (
              <div className="activity-perf" key={activity.id}>
                <span className="activity-perf__emoji" style={{ background: activity.theme?.soft || '#FFF3E6' }}>{activity.emoji}</span>
                <div><strong>{activity.name}</strong><span>{activity.plugin?.name || activity.type} · 今日 {activity.stats?.todayParticipations || 0} 人次 / 累计 {activity.stats?.totalParticipations || 0} 人次</span></div>
                <span className={`status-pill status-pill--${activity.status === 'active' ? 'paid' : 'pending'}`}>{activity.status === 'active' ? '进行中' : activity.status === 'paused' ? '已暂停' : '已结束'}</span>
              </div>
            )) : <div className="panel-empty panel-empty--sm"><PartyPopper size={18} /> 还没有活动，去活动中心新建第一个玩法。</div>}
          </div>
        </article>

        <article className="panel quick-panel">
          <div className="panel-head"><div><p className="panel-kicker">QUICK ACTIONS</p><h2>常用操作</h2></div></div>
          <div className="quick-grid">
            <Link to="/admin/listing" className="quick-tile"><span className="quick-tile__icon"><Sparkles size={19} /></span><strong>AI 上架新品</strong><em>扫码 / 拍照生成详情页</em></Link>
            <Link to="/admin/bot" className="quick-tile"><span className="quick-tile__icon"><Bot size={19} /></span><strong>和 AI 店长聊聊</strong><em>在微信里随时管理商城</em></Link>
            <Link to="/admin/releases" className="quick-tile"><span className="quick-tile__icon"><ShieldCheck size={19} /></span><strong>发布小程序</strong><em>管理员扫码确认上传</em></Link>
            <button type="button" className="quick-tile" onClick={() => { adminLogout(); }}><span className="quick-tile__icon"><Activity size={19} /></span><strong>退出登录</strong><em>安全退出管理后台</em></button>
          </div>
        </article>
      </section>
    </div>
  );
}
