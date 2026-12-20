const CART_KEY = 'xj_cart';

function getCart() {
  try {
    const items = wx.getStorageSync(CART_KEY);
    return Array.isArray(items) ? items : [];
  } catch (e) {
    return [];
  }
}

function saveCart(items) {
  wx.setStorageSync(CART_KEY, items || []);
}

function addToCart(product, qty) {
  const addQty = Math.max(1, Number(qty) || 1);
  const items = getCart();
  const existing = items.find(function (item) { return item.productId === product.id; });
  const max = product.stock > 0 ? Math.min(99, product.stock) : 99;
  if (existing) {
    existing.qty = Math.min(max, existing.qty + addQty);
    existing.priceCents = product.priceCents;
    existing.title = product.title;
    existing.image = product.image;
    existing.stock = product.stock;
  } else {
    items.push({
      productId: product.id,
      title: product.title,
      image: product.image,
      priceCents: product.priceCents,
      stock: product.stock,
      qty: Math.min(max, addQty),
    });
  }
  saveCart(items);
  return items;
}

function updateQty(productId, qty) {
  const items = getCart().map(function (item) {
    if (item.productId !== productId) return item;
    const max = item.stock > 0 ? Math.min(99, item.stock) : 99;
    return Object.assign({}, item, { qty: Math.min(max, Math.max(1, Number(qty) || 1)) });
  });
  saveCart(items);
  return items;
}

function removeFromCart(productId) {
  const items = getCart().filter(function (item) { return item.productId !== productId; });
  saveCart(items);
  return items;
}

function clearCart() {
  saveCart([]);
}

function cartCount() {
  return getCart().reduce(function (sum, item) { return sum + item.qty; }, 0);
}

module.exports = { getCart, saveCart, addToCart, updateQty, removeFromCart, clearCart, cartCount };
