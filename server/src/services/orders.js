import { config } from '../config.js';
import { getDb } from '../db.js';
import { settleReferralRewardsForUser } from '../activities/helpers.js';
import { validateCouponForUser } from './coupons.js';
import { findUserById } from './users.js';
import { parseJson, randomDigits, safeText, toInt } from '../utils/helpers.js';
import { nowIso } from '../utils/time.js';

export function shippingFeeFor(subtotalCents) {
  if (subtotalCents <= 0) return 0;
  return subtotalCents >= config.freeShippingThresholdCents ? 0 : config.shippingFeeCents;
}

export function presentOrder(row, { admin = false } = {}) {
  if (!row) return null;
  const data = {
    id: row.id,
    orderNo: row.order_no,
    userId: row.user_id,
    items: parseJson(row.items, []) || [],
    subtotalCents: row.subtotal_cents,
    discountCents: row.discount_cents,
    shippingCents: row.shipping_cents || 0,
    totalCents: row.total_cents,
    status: row.status,
    payMode: row.pay_mode,
    couponId: row.coupon_id,
    receiver: {
      name: row.receiver_name,
      phone: row.receiver_phone,
      address: row.address,
    },
    remark: row.remark || '',
    createdAt: row.created_at,
    paidAt: row.paid_at,
    updatedAt: row.updated_at,
  };
  if (admin) {
    data.userName = row.user_name || null;
    data.userPhone = row.user_phone || null;
  }
  return data;
}

export function presentCouponForPreview(coupon, subtotalCents) {
  return {
    id: coupon.id, title: coupon.title, kind: coupon.kind, amountCents: coupon.amount_cents,
    discountPercent: coupon.discount_percent, minSpendCents: coupon.min_spend_cents,
    expiresAt: coupon.expires_at, usable: subtotalCents >= (coupon.min_spend_cents || 0),
    freeShipping: coupon.kind === 'free_shipping',
  };
}

function makeOrderNo() {
  const now = new Date();
  const stamp = now.toISOString().replace(/[-:TZ.]/g, '').slice(0, 14);
  return `XJ${stamp}${randomDigits(6)}`;
}

export function createOrder(user, payload = {}) {
  const db = getDb();
  const rawItems = Array.isArray(payload.items) ? payload.items : [];
  if (!rawItems.length) throw Object.assign(new Error('订单中没有商品'), { status: 400 });
  if (rawItems.length > 30) throw Object.assign(new Error('单次下单商品种类过多'), { status: 400 });
  const merged = new Map();
  for (const raw of rawItems) {
    const productId = toInt(raw?.productId, 0);
    const qty = toInt(raw?.qty, 0);
    if (productId <= 0 || qty <= 0 || qty > 99) throw Object.assign(new Error('商品数量不合法'), { status: 400 });
    merged.set(productId, (merged.get(productId) || 0) + qty);
  }
  const receiver = payload.receiver || {};
  const name = safeText(receiver.name, 30);
  const phone = safeText(receiver.phone, 20);
  const address = safeText(receiver.address, 200);
  if (!name) throw Object.assign(new Error('请填写收货人姓名'), { status: 400 });
  if (!/^1[3-9]\d{9}$/.test(phone)) throw Object.assign(new Error('请填写正确的 11 位手机号'), { status: 400 });
  if (address.length < 5) throw Object.assign(new Error('请填写完整的收货地址'), { status: 400 });
  if (merged.size > 30) throw Object.assign(new Error('单次下单商品种类过多'), { status: 400 });

  const items = [];
  let subtotal = 0;
  let totalQty = 0;
  for (const [productId, qty] of merged.entries()) {
    if (qty > 99) throw Object.assign(new Error('单个商品购买数量不能超过 99 件'), { status: 400 });
    totalQty += qty;
    const product = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
    if (!product || product.status !== 'published') throw Object.assign(new Error('部分商品已下架，请刷新后重试'), { status: 400 });
    if (product.stock < qty) throw Object.assign(new Error(`「${product.title}」库存不足，仅剩 ${product.stock} 件`), { status: 409 });
    items.push({
      productId: product.id, title: product.title, image: product.image,
      priceCents: product.price_cents, qty,
    });
    subtotal += product.price_cents * qty;
  }
  if (totalQty > 99) throw Object.assign(new Error('单笔订单商品总数不能超过 99 件'), { status: 400 });

  let discount = 0;
  let shipping = shippingFeeFor(subtotal);
  let coupon = null;
  if (payload.couponId) {
    const validation = validateCouponForUser(user.id, toInt(payload.couponId, 0), subtotal);
    if (!validation.ok) throw Object.assign(new Error(validation.error), { status: 400 });
    coupon = validation.coupon;
    discount = validation.discountCents;
    if (validation.freeShipping) shipping = 0;
  }
  const total = Math.max(0, subtotal - discount + shipping);
  const now = nowIso();
  const insertOrder = db.prepare(`
    INSERT INTO orders (
      order_no, user_id, items, subtotal_cents, discount_cents, shipping_cents, total_cents,
      status, pay_mode, coupon_id, receiver_name, receiver_phone, address, remark, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', 'wechat_jsapi', ?, ?, ?, ?, ?, ?, ?)
  `);
  let result;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      result = insertOrder.run(
        makeOrderNo(), user.id, JSON.stringify(items), subtotal, discount, shipping, total,
        coupon?.id || null, name, phone, address, safeText(payload.remark, 200), now, now,
      );
      break;
    } catch (error) {
      const hitOrderNo = /UNIQUE constraint failed: orders\.order_no/.test(String(error?.message || ''));
      if (attempt < 2 && hitOrderNo) continue; // 订单号撞号：重新生成再试
      throw error;
    }
  }
  return presentOrder(db.prepare('SELECT * FROM orders WHERE id = ?').get(result.lastInsertRowid));
}

/**
 * 真实支付成功后的统一结算（微信支付回调或测试支付调用）。
 * 在一个事务中扣库存、核销券、发放积分、置订单已支付并结算推三返一奖励。
 * paymentId 存在时同步把 payments 记录置为 paid/transaction_id。
 */
export function settleOrderPaid(orderId, { paidAt = null, payMode = 'wechat_jsapi', paymentId = null, transactionId = null } = {}) {
  const db = getDb();
  const run = db.transaction(() => {
    const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(Number(orderId));
    if (!order) throw Object.assign(new Error('订单不存在'), { status: 404 });
    if (order.status === 'paid') return { alreadyPaid: true, orderId: order.id, userId: order.user_id };
    if (order.status !== 'pending') throw Object.assign(new Error('当前订单状态不可支付'), { status: 400 });
    const items = parseJson(order.items, []) || [];
    for (const item of items) {
      const product = db.prepare('SELECT * FROM products WHERE id = ?').get(item.productId);
      if (!product || product.status !== 'published') {
        throw Object.assign(new Error(`「${item.title}」已下架，无法支付`), { status: 409 });
      }
      if (product.stock < item.qty) {
        throw Object.assign(new Error(`「${item.title}」库存不足，仅剩 ${product.stock} 件`), { status: 409 });
      }
    }
    const now = paidAt || nowIso();
    if (order.coupon_id) {
      const coupon = db.prepare('SELECT * FROM coupons WHERE id = ? AND user_id = ?').get(order.coupon_id, order.user_id);
      if (!coupon || coupon.status !== 'unused' || (coupon.expires_at && coupon.expires_at < now)) {
        throw Object.assign(new Error('优惠券已失效，订单无法自动结算，请联系管理员处理'), { status: 409 });
      }
      db.prepare("UPDATE coupons SET status = 'used', used_at = ? WHERE id = ?").run(now, coupon.id);
    }
    for (const item of items) {
      db.prepare('UPDATE products SET stock = stock - ?, sales = sales + ? WHERE id = ?').run(item.qty, item.qty, item.productId);
    }
    db.prepare('UPDATE orders SET status = ?, paid_at = ?, updated_at = ?, pay_mode = ? WHERE id = ?').run('paid', now, now, payMode, order.id);
    if (paymentId) {
      db.prepare("UPDATE payments SET status = 'paid', transaction_id = ?, paid_at = ?, updated_at = ? WHERE id = ?").run(transactionId || null, now, now, paymentId);
    }
    const buyer = findUserById(order.user_id);
    const pointsPerYuan = Number.isFinite(Number(config.pointsPerYuan)) ? Math.max(0, Number(config.pointsPerYuan)) : 1;
    const awardedPoints = Math.max(0, Math.floor((order.total_cents * pointsPerYuan) / 100));
    db.prepare('UPDATE users SET first_paid_at = COALESCE(first_paid_at, ?), points = points + ? WHERE id = ?')
      .run(now, awardedPoints, order.user_id);
    // 买家自己的邀请进度可能早在首单之前就已完成，这里一并结算。
    settleReferralRewardsForUser(order.user_id);
    // 若买家是通过邀请链接注册的，其首单使邀请人的进度 +1，并触发邀请人结算。
    if (buyer?.referred_by) settleReferralRewardsForUser(buyer.referred_by);
    return { alreadyPaid: false, orderId: order.id, userId: order.user_id };
  });
  const outcome = run();
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(Number(orderId));
  return { order: presentOrder(order), user: findUserById(outcome.userId), ...outcome };
}

/**
 * 仅供 NODE_ENV=test 的测试支付入口使用；生产环境由微信支付回调调用 settleOrderPaid。
 * 校验订单归属，保持测试语义。
 */
export function payOrder(orderId, user) {
  const order = getDb().prepare('SELECT id FROM orders WHERE id = ? AND user_id = ?').get(Number(orderId), user.id);
  if (!order) throw Object.assign(new Error('订单不存在'), { status: 404 });
  return settleOrderPaid(orderId, { payMode: 'mock' });
}

export function listUserOrders(userId, limit = 50) {
  const rows = getDb().prepare('SELECT * FROM orders WHERE user_id = ? ORDER BY id DESC LIMIT ?').all(userId, Math.min(100, limit));
  return rows.map((row) => presentOrder(row));
}

export function getOrderForUser(orderId, userId) {
  const row = getDb().prepare('SELECT * FROM orders WHERE id = ? AND user_id = ?').get(Number(orderId), userId);
  return presentOrder(row);
}

export function adminListOrders({ limit = 50, status = '' } = {}) {
  const safeLimit = Math.min(200, Math.max(1, toInt(limit, 50)));
  const where = [];
  const params = [];
  if (status) { where.push('o.status = ?'); params.push(status); }
  const rows = getDb().prepare(`
    SELECT o.*, u.name AS user_name, u.phone AS user_phone FROM orders o JOIN users u ON u.id = o.user_id
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY o.id DESC LIMIT ${safeLimit}
  `).all(...params);
  return rows.map((row) => presentOrder(row, { admin: true }));
}
