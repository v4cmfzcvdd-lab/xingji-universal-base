import { peekPendingRef } from './api';

export function isWechatBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /micromessenger/i.test(navigator.userAgent || '');
}

/** 当前 HashRouter 路径（含 query），用于 OAuth 回跳。 */
export function currentShopPath(): string {
  const raw = (window.location.hash || '').replace(/^#/, '') || '/shop';
  return raw.startsWith('/') ? raw : `/${raw}`;
}

export function isShopPath(path: string): boolean {
  return path === '/shop' || path.startsWith('/product/') || path === '/activities' || path.startsWith('/activity/')
    || path === '/cart' || path === '/checkout' || path === '/orders' || path === '/profile';
}

/** 跳转到后端公众号 OAuth 起始地址（H5 微信内真实登录）。 */
export function startWechatOAuth(redirectPath?: string): void {
  const redirect = redirectPath || currentShopPath();
  const params = new URLSearchParams({ redirect });
  const ref = peekPendingRef();
  if (ref) params.set('ref', ref);
  window.location.replace(`/api/auth/wechat/oauth/start?${params.toString()}`);
}
