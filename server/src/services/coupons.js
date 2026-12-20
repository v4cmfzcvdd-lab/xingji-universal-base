import { getDb } from '../db.js';
import { randomToken } from '../utils/helpers.js';

export const COUPON_KINDS = ['amount', 'percent', 'free_shipping'];

export function issueCoupon({
  userId,
  title,
  kind = 'amount',
  amountCents = 0,
  discountPercent = null,
  minSpendCents = 0,
  source = 'activity',
  validDays = 30,
}) {
  if (!COUPON_KINDS.includes(kind)) kind = 'amount';
  const now = new Date();
  const expiresAt = new Date(now.getTime() + validDays * 24 * 60 * 60 * 1000).toISOString();
  const code = `XJ${randomToken(5).toUpperCase()}`;
  const result = getDb().prepare(`
    INSERT INTO coupons (user_id, title, kind, amount_cents, discount_percent, min_spend_cents, code, status, source, expires_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'unused', ?, ?, ?)
  `).run(
    userId, title, kind,
    kind === 'amount' ? Math.max(0, Math.round(amountCents)) : 0,
    kind === 'percent' ? Math.max(1, Math.min(99, Number(discountPercent) || 90)) : null,
    Math.max(0, Math.round(minSpendCents)),
    code, source, expiresAt, now.toISOString(),
  );
  return getDb().prepare('SELECT * FROM coupons WHERE id = ?').get(result.lastInsertRowid);
}

export function presentCoupon(row) {
  if (!row) return null;
  return {
    id: row.id,
    title: row.title,
    kind: row.kind,
    amountCents: row.amount_cents,
    discountPercent: row.discount_percent,
    minSpendCents: row.min_spend_cents,
    code: row.code,
    status: row.status,
    source: row.source,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    usedAt: row.used_at,
  };
}

export function listUserCoupons(userId, { status = 'all' } = {}) {
  const now = new Date().toISOString();
  // Expire stale unused coupons lazily so every read is accurate.
  getDb().prepare(`UPDATE coupons SET status = 'expired' WHERE user_id = ? AND status = 'unused' AND expires_at IS NOT NULL AND expires_at < ?`).run(userId, now);
  const rows = status === 'all'
    ? getDb().prepare('SELECT * FROM coupons WHERE user_id = ? ORDER BY CASE status WHEN \'unused\' THEN 0 ELSE 1 END, expires_at ASC').all(userId)
    : getDb().prepare('SELECT * FROM coupons WHERE user_id = ? AND status = ? ORDER BY expires_at ASC').all(userId, status);
  return rows.map(presentCoupon);
}

export function couponDiscount(coupon, subtotalCents) {
  if (!coupon || coupon.status !== 'unused') return 0;
  if (coupon.expires_at && coupon.expires_at < new Date().toISOString()) return 0;
  if (subtotalCents < (coupon.min_spend_cents || 0)) return 0;
  if (coupon.kind === 'amount') return Math.min(subtotalCents, coupon.amount_cents || 0);
  if (coupon.kind === 'free_shipping') return 0; // 免邮券用于抵扣运费，由下单逻辑通过 freeShipping 标记处理
  if (coupon.kind === 'percent') {
    const discount = Math.round(subtotalCents * (100 - (coupon.discount_percent || 100)) / 100);
    return Math.min(subtotalCents, discount);
  }
  return 0;
}

export function validateCouponForUser(userId, couponId, subtotalCents) {
  if (!couponId) return { ok: true, coupon: null, discountCents: 0 };
  const coupon = getDb().prepare('SELECT * FROM coupons WHERE id = ? AND user_id = ?').get(couponId, userId);
  if (!coupon) return { ok: false, error: '优惠券不存在' };
  if (coupon.status !== 'unused') return { ok: false, error: '优惠券已使用或已过期' };
  if (coupon.expires_at && coupon.expires_at < new Date().toISOString()) return { ok: false, error: '优惠券已过期' };
  if (subtotalCents < (coupon.min_spend_cents || 0)) return { ok: false, error: '未达到优惠券使用门槛' };
  return {
    ok: true,
    coupon,
    discountCents: couponDiscount(coupon, subtotalCents),
    freeShipping: coupon.kind === 'free_shipping',
  };
}
