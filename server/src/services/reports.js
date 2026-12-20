import { config } from '../config.js';
import { getDb } from '../db.js';
import { formatShanghai, dayKey, dayRange, nowIso, previousDays } from '../utils/time.js';
import { adminListOrders, presentOrder } from './orders.js';
import { latestSecurityReport, presentAlert, listAlerts } from './ops.js';
import { listAllActivities, listPublicActivities } from '../activities/engine.js';
import { parseJson } from '../utils/helpers.js';

const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;

export function money(cents, { compact = false } = {}) {
  const value = (Math.round(Number(cents) || 0)) / 100;
  if (compact && value >= 10000) return `¥${(value / 10000).toFixed(2)}万`;
  return `¥${value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function pctChange(current, previous) {
  if (!previous) return null;
  return Number((((current - previous) / previous) * 100).toFixed(1));
}

function countScalar(sql, ...params) {
  return getDb().prepare(sql).get(...params)?.count || 0;
}

export function businessMetrics(anchor = new Date()) {
  const db = getDb();
  const today = dayRange(anchor);
  const yesterday = dayRange(new Date(anchor.getTime() - 24 * 60 * 60 * 1000));
  const paidInRange = (range) => db.prepare(`
    SELECT COUNT(*) AS orders, COALESCE(SUM(total_cents), 0) AS gmv, COALESCE(SUM(discount_cents), 0) AS discount,
           COUNT(DISTINCT user_id) AS buyers
    FROM orders WHERE status = 'paid' AND paid_at >= ? AND paid_at < ?
  `).get(range.start, range.end);
  const todayPaid = paidInRange(today);
  const yesterdayPaid = paidInRange(yesterday);
  const visitorsToday = countScalar("SELECT COUNT(DISTINCT user_id) AS count FROM analytics_events WHERE name = 'page_view' AND created_at >= ? AND created_at < ? AND user_id IS NOT NULL", today.start, today.end);
  const visitorsYesterday = countScalar("SELECT COUNT(DISTINCT user_id) AS count FROM analytics_events WHERE name = 'page_view' AND created_at >= ? AND created_at < ? AND user_id IS NOT NULL", yesterday.start, yesterday.end);
  const newMembersToday = countScalar('SELECT COUNT(*) AS count FROM users WHERE role = \'member\' AND created_at >= ? AND created_at < ?', today.start, today.end);
  const totalMembers = countScalar("SELECT COUNT(*) AS count FROM users WHERE role = 'member'");
  const pendingOrders = countScalar("SELECT COUNT(*) AS count FROM orders WHERE status = 'pending'");
  const activeActivities = countScalar("SELECT COUNT(*) AS count FROM activities WHERE status = 'active'");
  const totalActivities = countScalar('SELECT COUNT(*) AS count FROM activities');
  const totalProducts = countScalar("SELECT COUNT(*) AS count FROM products WHERE status = 'published'");
  const lowStock = countScalar("SELECT COUNT(*) AS count FROM products WHERE status = 'published' AND stock <= 10");
  const outOfStock = countScalar("SELECT COUNT(*) AS count FROM products WHERE status = 'published' AND stock = 0");
  const activityToday = countScalar('SELECT COUNT(*) AS count FROM activity_events WHERE created_at >= ? AND created_at < ?', today.start, today.end);
  const activityYesterday = countScalar('SELECT COUNT(*) AS count FROM activity_events WHERE created_at >= ? AND created_at < ?', yesterday.start, yesterday.end);
  const pendingShipments = countScalar("SELECT COUNT(*) AS count FROM notifications WHERE kind = 'prize_claim' AND status = 'pending'");
  const referrerRewardsToday = countScalar('SELECT COUNT(*) AS count FROM referral_rewards WHERE created_at >= ? AND created_at < ?', today.start, today.end);
  const lifetimePaid = db.prepare(`
    SELECT COUNT(*) AS orders, COALESCE(SUM(total_cents), 0) AS gmv, COUNT(DISTINCT user_id) AS buyers
    FROM orders WHERE status = 'paid'
  `).get();
  const refundsToday = countScalar('SELECT COALESCE(SUM(amount_cents), 0) AS count FROM referral_rewards WHERE created_at >= ? AND created_at < ?', today.start, today.end);
  return {
    dayKey: today.dayKey,
    range: { start: today.start, end: today.end },
    today: {
      orders: todayPaid.orders, gmvCents: todayPaid.gmv, discountCents: todayPaid.discount,
      buyers: todayPaid.buyers, visitors: visitorsToday, newMembers: newMembersToday,
      activityParticipations: activityToday, referralRewards: referrerRewardsToday, refundCents: refundsToday,
    },
    yesterday: {
      orders: yesterdayPaid.orders, gmvCents: yesterdayPaid.gmv, buyers: yesterdayPaid.buyers,
      visitors: visitorsYesterday, activityParticipations: activityYesterday,
    },
    totals: {
      gmvCents: lifetimePaid.gmv, paidOrders: lifetimePaid.orders, paidBuyers: lifetimePaid.buyers,
      members: totalMembers, pendingOrders, activeActivities, totalActivities, products: totalProducts,
      lowStock, outOfStock, pendingShipments,
    },
    changes: {
      gmvPct: pctChange(todayPaid.gmv, yesterdayPaid.gmv),
      ordersPct: pctChange(todayPaid.orders, yesterdayPaid.orders),
      visitorsPct: pctChange(visitorsToday, visitorsYesterday),
    },
  };
}

export function salesTrend(days = 7, anchor = new Date()) {
  const db = getDb();
  const ranges = previousDays(days, anchor);
  const start = ranges[0].start;
  const end = ranges[ranges.length - 1].end;
  const orders = db.prepare("SELECT total_cents, paid_at FROM orders WHERE status = 'paid' AND paid_at >= ? AND paid_at < ?").all(start, end);
  const buckets = new Map(ranges.map((r) => [r.dayKey, { date: r.dayKey, label: r.dayKey.slice(5), gmvCents: 0, orders: 0 }]));
  for (const order of orders) {
    const key = dayKey(new Date(order.paid_at));
    const bucket = buckets.get(key);
    if (bucket) { bucket.gmvCents += order.total_cents; bucket.orders += 1; }
  }
  return [...buckets.values()];
}

export function lowStockProducts(limit = 8) {
  return getDb().prepare(`
    SELECT id, title, stock, image, price_cents AS priceCents, sales FROM products
    WHERE status = 'published' AND stock <= 10 ORDER BY stock ASC, id ASC LIMIT ?
  `).all(Math.min(30, limit));
}

export function buildInsights(metrics = businessMetrics()) {
  const insights = [];
  const { today, yesterday, changes, totals } = metrics;
  if (yesterday.orders > 0) {
    const dir = (changes.gmvPct ?? 0) >= 0 ? '增长' : '下降';
    insights.push({
      tone: (changes.gmvPct ?? 0) >= 0 ? 'good' : 'warn',
      title: `今日成交 ${money(today.gmvCents)}，较昨日${dir} ${Math.abs(changes.gmvPct ?? 0)}%`,
      detail: `昨日成交 ${money(yesterday.gmvCents)}；今日已支付订单 ${today.orders} 笔、客单价 ${money(today.orders ? today.gmvCents / today.orders : 0)}。`,
    });
  } else {
    insights.push({
      tone: 'info',
      title: `今日成交 ${money(today.gmvCents)}`,
      detail: today.orders ? `已支付订单 ${today.orders} 笔。` : '今天还没有已支付订单，可检查活动与商品曝光，或通过 Bot 让 AI 助手生成一条促销建议。',
    });
  }
  insights.push({
    tone: today.visitors > 0 ? 'good' : 'info',
    title: `今日访客 ${today.visitors} 人，新增会员 ${today.newMembers} 人`,
    detail: `活动参与 ${today.activityParticipations} 人次，昨日为 ${yesterday.activityParticipations} 人次；当前会员总数 ${totals.members} 人。`,
  });
  if (totals.lowStock > 0) {
    insights.push({
      tone: 'warn',
      title: `${totals.lowStock} 款在售商品库存偏低${totals.pendingShipments ? `，${totals.pendingShipments} 份实物奖品待寄出` : ''}`,
      detail: totals.outOfStock > 0 ? `其中 ${totals.outOfStock} 款已售罄。建议尽快补货，避免流量浪费。` : '库存低于 10 件的商品建议优先补货，避免活动期间断货。',
    });
  }
  if (totals.pendingShipments > 0) {
    insights.push({
      tone: 'warn',
      title: `${totals.pendingShipments} 份实物奖品等待寄出`,
      detail: '请在「活动中心」或消息记录中核对中奖用户信息，并在 7 个工作日内联系寄出。',
    });
  }
  return insights;
}

export function generateDailyReport({ deliver = false } = {}) {
  const metrics = businessMetrics();
  const report = latestSecurityReport();
  const alerts = listAlerts({ limit: 5, status: 'open' });
  const activities = listAllActivities().filter((a) => a.status === 'active');
  const activityLine = activities.length
    ? activities.map((a) => `${a.name}(${a.stats.todayParticipations}人次)`).join('、')
    : '暂无进行中的活动';
  const dateLabel = metrics.dayKey.replace(/-/g, '.');
  const title = `星集优选 · AI 经营日报 ${dateLabel}`;
  const lines = [];
  lines.push(`**${title}**`);
  lines.push(`生成时间：${formatShanghai()}（Asia/Shanghai）`);
  lines.push('');
  lines.push('**一、经营概览**');
  lines.push(`- 今日成交额：${money(metrics.today.gmvCents)}（昨日 ${money(metrics.yesterday.gmvCents)}${metrics.changes.gmvPct === null ? '' : `，环比 ${metrics.changes.gmvPct >= 0 ? '+' : ''}${metrics.changes.gmvPct}%`}）`);
  lines.push(`- 今日支付订单：${metrics.today.orders} 笔；待支付订单：${metrics.totals.pendingOrders} 笔`);
  lines.push(`- 今日访客：${metrics.today.visitors} 人；新增会员：${metrics.today.newMembers} 人；会员总数：${metrics.totals.members} 人`);
  lines.push('');
  lines.push('**二、活动与用户**');
  lines.push(`- 今日活动参与：${metrics.today.activityParticipations} 人次（昨日 ${metrics.yesterday.activityParticipations} 人次）`);
  lines.push(`- 进行中活动：${activityLine}`);
  lines.push(`- 推三返一今日结算：${metrics.today.referralRewards} 轮，返现金额 ${money(metrics.today.refundCents)}`);
  lines.push('');
  lines.push('**三、库存与履约**');
  lines.push(`- 在售商品：${metrics.totals.products} 款；库存预警：${metrics.totals.lowStock} 款（售罄 ${metrics.totals.outOfStock} 款）`);
  lines.push(`- 实物奖品待寄出：${metrics.totals.pendingShipments} 份；未处理告警：${alerts.length} 条`);
  lines.push('');
  lines.push('**四、安全与运维**');
  if (report) {
    lines.push(`- 最近一次安全巡检：${report.score} 分（${report.severity}）· ${report.createdAt.replace('T', ' ').slice(0, 16)} UTC`);
    lines.push(`- ${report.summary}`);
  } else {
    lines.push('- 尚未执行安全巡检，建议立即在后台点击「立即巡检」。');
  }
  lines.push('');
  lines.push('**五、AI 店长建议**');
  const insights = buildInsights(metrics);
  for (const item of insights) lines.push(`- ${item.title}${item.detail && !item.title.includes(item.detail) ? `：${item.detail}` : ''}`);
  if (report && report.score < 80) lines.push('- 安全评分低于 80 分，请优先处理高危配置项并检查备份。');
  const content = lines.join('\n');
  return { title, content, metrics, report, generatedAt: nowIso() };
}

export function getDashboardData() {
  const metrics = businessMetrics();
  const trend = salesTrend(7);
  const insights = buildInsights(metrics);
  const recentOrders = adminListOrders({ limit: 6 });
  const activities = listAllActivities();
  const topActivities = [...activities].sort((a, b) => b.stats.todayParticipations - a.stats.todayParticipations).slice(0, 4);
  const report = latestSecurityReport();
  return {
    metrics,
    trend,
    insights,
    recentOrders,
    lowStock: lowStockProducts(6),
    topActivities,
    latestReport: report ? { id: report.id, score: report.score, severity: report.severity, summary: report.summary, createdAt: report.createdAt } : null,
    generatedAt: nowIso(),
  };
}

export function couponSummaryText() {
  return '优惠券已发放，可在「我的 - 券包」查看。';
}

export { parseJson, presentAlert, presentOrder };
