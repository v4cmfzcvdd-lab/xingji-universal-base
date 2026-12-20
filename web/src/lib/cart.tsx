import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { CART_KEY } from './api';
import type { CartItem } from './types';

interface CartContextValue {
  items: CartItem[];
  count: number;
  totalCents: number;
  addItem: (item: Omit<CartItem, 'qty'>, qty?: number) => void;
  setQty: (productId: number, qty: number) => void;
  removeItem: (productId: number) => void;
  clear: () => void;
}

const CartContext = createContext<CartContextValue | null>(null);

function loadCart(): CartItem[] {
  try {
    const raw = localStorage.getItem(CART_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((x) => x && typeof x.productId === 'number' && typeof x.qty === 'number' && x.qty > 0);
  } catch {
    return [];
  }
}

export function CartProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<CartItem[]>(loadCart);

  useEffect(() => {
    try { localStorage.setItem(CART_KEY, JSON.stringify(items)); } catch { /* ignore */ }
  }, [items]);

  const addItem = useCallback((item: Omit<CartItem, 'qty'>, qty = 1) => {
    setItems((prev) => {
      const existing = prev.find((x) => x.productId === item.productId);
      const max = typeof item.stock === 'number' && item.stock > 0 ? Math.min(99, item.stock) : 99;
      if (existing) {
        return prev.map((x) => (x.productId === item.productId
          ? { ...x, ...item, qty: Math.min(max, x.qty + qty) }
          : x));
      }
      return [...prev, { ...item, qty: Math.min(max, Math.max(1, qty)) }];
    });
  }, []);

  const setQty = useCallback((productId: number, qty: number) => {
    setItems((prev) => prev.map((item) => {
      if (item.productId !== productId) return item;
      const max = item.stock && item.stock > 0 ? Math.min(99, item.stock) : 99;
      return { ...item, qty: Math.min(max, Math.max(1, Math.floor(qty) || 1)) };
    }));
  }, []);

  const removeItem = useCallback((productId: number) => {
    setItems((prev) => prev.filter((x) => x.productId !== productId));
  }, []);

  const clear = useCallback(() => setItems([]), []);

  const value = useMemo<CartContextValue>(() => {
    const count = items.reduce((sum, item) => sum + item.qty, 0);
    const totalCents = items.reduce((sum, item) => sum + item.qty * item.priceCents, 0);
    return { items, count, totalCents, addItem, setQty, removeItem, clear };
  }, [items, addItem, setQty, removeItem, clear]);

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart(): CartContextValue {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error('useCart must be used within CartProvider');
  return ctx;
}
