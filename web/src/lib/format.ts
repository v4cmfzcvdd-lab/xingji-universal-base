export function fmtMoney(cents?: number | null, { symbol = true, decimals = 2 } = {}): string {
  const value = (Number(cents) || 0) / 100;
  const text = value.toLocaleString('zh-CN', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  return symbol ? `¥${text}` : text;
}

export function fmtCompactMoney(cents?: number | null): string {
  const value = (Number(cents) || 0) / 100;
  if (value >= 10000) return `¥${(value / 10000).toFixed(2)}万`;
  return fmtMoney(cents, { decimals: Number.isInteger(value) ? 0 : 2 });
}

export function centsToYuanInput(cents?: number | null): string {
  const value = (Number(cents) || 0) / 100;
  return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}

export function yuanToCents(value: string | number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

export function fmtDateTime(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const parts = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value || '';
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}`;
}

export function fmtDate(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const parts = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit' }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value || '';
  return `${get('month')}-${get('day')}`;
}

export function fmtClock(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(d);
}

export function timeAgo(iso?: string | null): string {
  if (!iso) return '—';
  const diff = Date.now() - new Date(iso).getTime();
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  return fmtDate(iso);
}

export function shortNo(orderNo?: string): string {
  const s = String(orderNo || '');
  return s.length > 16 ? `…${s.slice(-12)}` : s;
}

export function orderStatusLabel(status: string): string {
  return ({ pending: '待支付', paid: '已支付', cancelled: '已取消', refunded: '已退款' } as Record<string, string>)[status] || status;
}

export function couponKindLabel(kind: string): string {
  return ({ amount: '满减券', percent: '折扣券', free_shipping: '免邮券' } as Record<string, string>)[kind] || '优惠券';
}

export function couponValueText(c: { kind: string; amountCents?: number; discountPercent?: number | null }): string {
  if (c.kind === 'amount') return `¥${((c.amountCents || 0) / 100).toFixed(0)}`;
  if (c.kind === 'percent') return `${((c.discountPercent || 90) / 10).toFixed(1).replace(/\.0$/, '')}折`;
  return '免邮';
}

export function releaseStatusLabel(status: string): string {
  return ({
    pending_confirm: '待扫码确认', queued: '排队中', running: '上传中', in_review: '审核中',
    awaiting_manual_review: '已上传 · 待提交审核', approved: '审核通过', rejected: '已驳回',
    live: '已上线', failed: '失败', expired: '二维码已过期', cancelled: '已取消',
  } as Record<string, string>)[status] || status;
}

export function severityLabel(severity: string): string {
  return ({
    critical: '严重', high: '高', medium: '中', low: '低', info: '提示', healthy: '健康',
    warning: '预警', warn: '预警', fail: '异常', pass: '通过',
  } as Record<string, string>)[severity] || severity;
}

export function countdownText(iso?: string | null): string {
  if (!iso) return '—';
  const diff = new Date(iso).getTime() - Date.now();
  if (diff <= 0) return '已到期';
  const mins = Math.floor(diff / 60000);
  const secs = Math.floor((diff % 60000) / 1000);
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function truncate(text: string, max = 30): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export function maskPhone(phone?: string | null): string {
  return String(phone || '').replace(/^(\d{3})\d{4}(\d{4})$/, '$1****$2');
}

/** 根据后台配置的运费规则生成包邮文案（不把 99/8 等业务参数写死在页面里）。 */
export function shippingPerkLabel(meta?: { shipping?: { freeThresholdCents?: number } } | null): string {
  const threshold = Number(meta?.shipping?.freeThresholdCents ?? 0);
  if (!Number.isFinite(threshold) || threshold <= 0) return '全场包邮';
  const yuan = threshold / 100;
  return `满 ¥${Number.isInteger(yuan) ? yuan : yuan.toFixed(2)} 包邮`;
}
