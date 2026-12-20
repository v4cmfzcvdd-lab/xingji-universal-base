import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  ADMIN_TOKEN_KEY, ADMIN_USER_KEY, GUEST_TOKEN_KEY, PENDING_REF_KEY,
  api, captureRefFromUrl, consumePendingRef, guestToken, peekPendingRef,
} from './api';
import type { Meta, User } from './types';
import { isShopPath, isWechatBrowser, startWechatOAuth } from './wechat';

interface AuthContextValue {
  user: User | null;
  meta: Meta | null;
  ready: boolean;
  bootError: string | null;
  adminUser: User | null;
  adminReady: boolean;
  refreshUser: () => Promise<User | null>;
  updateName: (name: string) => Promise<User>;
  refreshMeta: () => Promise<void>;
  adminLogin: (username: string, password: string) => Promise<User>;
  adminDemoLogin: () => Promise<User>;
  adminLogout: () => void;
  setAdminUser: (user: User | null) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function clearAdminStorage() {
  try {
    localStorage.removeItem(ADMIN_TOKEN_KEY);
    localStorage.removeItem(ADMIN_USER_KEY);
  } catch { /* ignore */ }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [ready, setReady] = useState(false);
  const [bootError, setBootError] = useState<string | null>(null);
  const [adminUser, setAdminUserState] = useState<User | null>(null);
  const [adminReady, setAdminReady] = useState(false);

  const refreshMeta = useCallback(async () => {
    const result = await api<Meta>('/meta');
    setMeta(result);
  }, []);

  const refreshUser = useCallback(async () => {
    const token = guestToken();
    if (!token) return null;
    const result = await api<{ user: User }>('/auth/me', { token });
    setUser(result.user);
    return result.user;
  }, []);

  const bootstrap = useCallback(async () => {
    captureRefFromUrl();
    setReady(false);
    setBootError(null);
    setAdminReady(false);
    try {
      const metaResult = await api<Meta>('/meta');
      setMeta(metaResult);
      let current: User | null = null;
      const token = guestToken();
      if (token) {
        try {
          const me = await api<{ user: User }>('/auth/me', { token });
          current = me.user;
        } catch {
          try { localStorage.removeItem(GUEST_TOKEN_KEY); } catch { /* ignore */ }
        }
      }
      const pendingRef = peekPendingRef();
      if (current && pendingRef) {
        if (current.role === 'member' && !current.referredBy && !current.firstPaidAt) {
          try {
            const bound = await api<{ user: User }>('/auth/bind-referral', {
              method: 'POST', token: guestToken(), body: { refCode: pendingRef },
            });
            current = bound.user;
          } catch { /* 已绑定/已首单等场景忽略，仅清理待处理邀请 */ }
        }
        consumePendingRef();
      }
      if (current) {
        setUser(current);
        setReady(true);
      } else {
        const hashPath = (window.location.hash || '').replace(/^#/, '') || '/shop';
        // 商城必须使用真实微信公众号 OAuth 登录；不再创建游客账号。后台/发布确认页/登录回调页不触发 OAuth。
        if (isShopPath(hashPath) && metaResult.auth?.h5?.configured && isWechatBrowser()) {
          startWechatOAuth(hashPath);
          return; // 页面即将跳转到微信授权，保持 loading
        }
        // 临时 H5 预览入口：后台配置 H5_GUEST_ACCESS=true 后，普通浏览器自动创建游客账号进入商城。
        if (isShopPath(hashPath) && metaResult.auth?.h5?.guestAccess) {
          try {
            const guestName = `游客${Math.floor(100000 + Math.random() * 900000)}`;
            const guest = await api<{ token: string; user: User }>('/auth/guest', {
              method: 'POST', body: { name: guestName, refCode: pendingRef || '' },
            });
            localStorage.setItem(GUEST_TOKEN_KEY, guest.token);
            if (pendingRef) consumePendingRef();
            setUser(guest.user);
            setReady(true);
            return;
          } catch { /* 自动游客登录失败时回退到登录门禁页 */ }
        }
        setUser(null);
        setReady(true);
      }
    } catch (error: any) {
      setBootError(error?.message || '初始化失败');
      setReady(true);
    }

    try {
      const adminTk = localStorage.getItem(ADMIN_TOKEN_KEY);
      if (adminTk) {
        try {
          const me = await api<{ user: User }>('/auth/me', { token: adminTk });
          if (['owner', 'admin'].includes(me.user.role)) {
            setAdminUserState(me.user);
            try { localStorage.setItem(ADMIN_USER_KEY, JSON.stringify(me.user)); } catch { /* ignore */ }
          } else {
            clearAdminStorage();
            setAdminUserState(null);
          }
        } catch {
          clearAdminStorage();
          setAdminUserState(null);
        }
      }
    } finally {
      setAdminReady(true);
    }
  }, []);

  useEffect(() => {
    bootstrap();
  }, [bootstrap]);

  useEffect(() => {
    const handleUnauthorized = () => {
      clearAdminStorage();
      setAdminUserState(null);
    };
    window.addEventListener('xj-admin-unauthorized', handleUnauthorized);
    return () => window.removeEventListener('xj-admin-unauthorized', handleUnauthorized);
  }, []);

  const updateName = useCallback(async (name: string) => {
    const result = await api<{ user: User }>('/auth/me', { method: 'PATCH', token: guestToken(), body: { name } });
    setUser(result.user);
    return result.user;
  }, []);

  const adminLogin = useCallback(async (username: string, password: string) => {
    const result = await api<{ token: string; user: User }>('/auth/login', { method: 'POST', body: { username, password } });
    try {
      localStorage.setItem(ADMIN_TOKEN_KEY, result.token);
      localStorage.setItem(ADMIN_USER_KEY, JSON.stringify(result.user));
    } catch { /* ignore */ }
    setAdminUserState(result.user);
    setAdminReady(true);
    return result.user;
  }, []);

  const adminDemoLogin = useCallback(async () => {
    const result = await api<{ token: string; user: User }>('/auth/demo-login', { method: 'POST' });
    try {
      localStorage.setItem(ADMIN_TOKEN_KEY, result.token);
      localStorage.setItem(ADMIN_USER_KEY, JSON.stringify(result.user));
    } catch { /* ignore */ }
    setAdminUserState(result.user);
    setAdminReady(true);
    return result.user;
  }, []);

  const adminLogout = useCallback(() => {
    clearAdminStorage();
    setAdminUserState(null);
  }, []);

  const setAdminUser = useCallback((next: User | null) => {
    setAdminUserState(next);
    try {
      if (next) localStorage.setItem(ADMIN_USER_KEY, JSON.stringify(next));
      else clearAdminStorage();
    } catch { /* ignore */ }
  }, []);

  const value = useMemo<AuthContextValue>(() => ({
    user, meta, ready, bootError, adminUser, adminReady, refreshUser, updateName, refreshMeta,
    adminLogin, adminDemoLogin, adminLogout, setAdminUser,
  }), [user, meta, ready, bootError, adminUser, adminReady, refreshUser, updateName, refreshMeta, adminLogin, adminDemoLogin, adminLogout, setAdminUser]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}

export { PENDING_REF_KEY };
