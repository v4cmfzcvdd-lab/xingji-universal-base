function money(cents) {
  var value = (Number(cents) || 0) / 100;
  var text = value.toFixed(Number.isInteger(value) ? 0 : 2);
  var parts = text.split('.');
  parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return '¥' + parts.join('.');
}

function moneyPlain(cents) {
  var value = (Number(cents) || 0) / 100;
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

function centsFromYuan(value) {
  var n = Number(value);
  if (!isFinite(n) || n <= 0) return 0;
  return Math.round(n * 100);
}

function pad(n) {
  return n < 10 ? '0' + n : '' + n;
}

function fmtTime(iso) {
  if (!iso) return '—';
  var d = new Date(iso);
  if (isNaN(d.getTime())) return '—';
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
}

function fmtDate(iso) {
  if (!iso) return '—';
  var d = new Date(iso);
  if (isNaN(d.getTime())) return '—';
  return pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}

function orderStatusLabel(status) {
  var map = { pending: '待支付', paid: '已支付', cancelled: '已取消', refunded: '已退款' };
  return map[status] || status || '未知';
}

function couponKindLabel(kind) {
  var map = { amount: '满减券', percent: '折扣券', free_shipping: '免邮券' };
  return map[kind] || '优惠券';
}

function couponValueText(coupon) {
  if (coupon.kind === 'amount') return '¥' + Math.round((coupon.amountCents || 0) / 100);
  if (coupon.kind === 'percent') {
    var v = ((coupon.discountPercent || 90) / 10);
    return (Math.round(v * 10) / 10) + '折';
  }
  return '免邮';
}

function prizeTypeLabel(type) {
  var map = {
    points: '积分', coupon: '优惠券', coupon_percent: '折扣券', free_shipping: '免邮券',
    physical: '实物好礼', thanks: '谢谢参与',
  };
  return map[type] || '好礼';
}

function statusText(value) {
  var map = { active: '进行中', paused: '已暂停', ended: '已结束', published: '在售', draft: '草稿', archived: '已归档' };
  return map[value] || value || '—';
}

function countdown(expiresAt) {
  if (!expiresAt) return '—';
  var diff = new Date(expiresAt).getTime() - Date.now();
  if (diff <= 0) return '已到期';
  var m = Math.floor(diff / 60000);
  var s = Math.floor((diff % 60000) / 1000);
  return m + ':' + pad(s);
}

// 后台「系统设置」里的运费规则通过 /api/meta 下发，前端不写死 99/8 等业务参数。
function shippingPerk(meta) {
  var threshold = Number(meta && meta.shipping && meta.shipping.freeThresholdCents);
  if (!isFinite(threshold) || threshold <= 0) return '全场包邮';
  var value = threshold / 100;
  return '满 ¥' + (value % 1 === 0 ? value : value.toFixed(2)) + ' 包邮';
}

module.exports = {
  money, moneyPlain, centsFromYuan, fmtTime, fmtDate, orderStatusLabel, couponKindLabel,
  couponValueText, prizeTypeLabel, statusText, countdown, shippingPerk,
};
