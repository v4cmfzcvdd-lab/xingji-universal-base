export const API_ORIGIN = String(import.meta.env.VITE_API_BASE || '').replace(/\/$/, '');
export const GUEST_TOKEN_KEY = 'xj_guest_token';
export const ADMIN_TOKEN_KEY = 'xj_admin_token';
export const ADMIN_USER_KEY = 'xj_admin_user';
export const CART_KEY = 'xj_cart';
export const PENDING_REF_KEY = 'xj_pending_ref';
export const ADDRESS_KEY = 'xj_address';

export class ApiError extends Error {
  status: number;
  data: any;
  constructor(message: string, status: number, data?: any) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
  }
}

interface ApiOptions {
  method?: string;
  token?: string | null;
  body?: any;
  formData?: FormData;
  signal?: AbortSignal;
}

export async function api<T = any>(path: string, options: ApiOptions = {}): Promise<T> {
  const { method = 'GET', token, body, formData, signal } = options;
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload: BodyInit | undefined;
  if (formData) payload = formData;
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const endpoint = path.startsWith('/api/') || path === '/api' ? path : `/api${path.startsWith('/') ? '' : '/'}${path}`;
  let response: Response;
  try {
    response = await fetch(`${API_ORIGIN}${endpoint}`, { method, headers, body: payload, signal });
  } catch (error: any) {
    if (error?.name === 'AbortError') throw error;
    throw new ApiError('网络连接失败，请检查网络或稍后重试', 0);
  }
  const text = await response.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!response.ok) {
    if (response.status === 401) {
      try {
        const adminToken = localStorage.getItem(ADMIN_TOKEN_KEY);
        if (adminToken && token && adminToken === token) window.dispatchEvent(new CustomEvent('xj-admin-unauthorized'));
      } catch { /* ignore */ }
    }
    throw new ApiError(data?.error || `请求失败（${response.status}）`, response.status, data);
  }
  return data as T;
}

export function assetUrl(path?: string | null): string {
  if (!path) return '';
  if (/^(https?:)?\/\//i.test(path) || path.startsWith('data:') || path.startsWith('blob:')) return path;
  return `${API_ORIGIN}${path.startsWith('/') ? path : `/${path}`}`;
}

export function guestToken(): string | null {
  try { return localStorage.getItem(GUEST_TOKEN_KEY); } catch { return null; }
}
export function adminToken(): string | null {
  try { return localStorage.getItem(ADMIN_TOKEN_KEY); } catch { return null; }
}

export function captureRefFromUrl() {
  try {
    const hash = window.location.hash || '';
    const hashQuery = hash.includes('?') ? hash.slice(hash.indexOf('?') + 1) : '';
    const params = new URLSearchParams(hashQuery || window.location.search);
    const ref = params.get('ref');
    if (ref && /^[A-Za-z0-9]{4,20}$/.test(ref)) {
      sessionStorage.setItem(PENDING_REF_KEY, ref.toUpperCase());
      // 清理 URL 中的 ref，避免刷新/分享时重复绑定；不影响其余 hash 路由。
      if (hashQuery) {
        params.delete('ref');
        const rest = params.toString();
        const base = hash.split('?')[0];
        window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${base}${rest ? `?${rest}` : ''}`);
      }
    }
  } catch { /* ignore */ }
}

export function consumePendingRef(): string | null {
  try {
    const ref = sessionStorage.getItem(PENDING_REF_KEY);
    if (ref) sessionStorage.removeItem(PENDING_REF_KEY);
    return ref;
  } catch { return null; }
}

export function peekPendingRef(): string | null {
  try { return sessionStorage.getItem(PENDING_REF_KEY); } catch { return null; }
}
