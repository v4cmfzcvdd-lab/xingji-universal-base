import { useEffect } from 'react';
import { HashRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './lib/auth';
import { CartProvider } from './lib/cart';
import { ToastHost } from './lib/toast';
import { Spinner } from './components/ui';
import ShopGate from './components/ShopGate';
import AdminLayout from './components/AdminLayout';

import HomePage from './pages/shop/HomePage';
import ProductPage from './pages/shop/ProductPage';
import ActivitiesPage from './pages/shop/ActivitiesPage';
import ActivityPage from './pages/shop/ActivityPage';
import CartPage from './pages/shop/CartPage';
import CheckoutPage from './pages/shop/CheckoutPage';
import OrdersPage from './pages/shop/OrdersPage';
import ProfilePage from './pages/shop/ProfilePage';
import WechatAuthPage from './pages/shop/WechatAuthPage';
import ReleaseConfirmPage from './pages/ReleaseConfirmPage';

import AdminLoginPage from './pages/admin/AdminLoginPage';
import AdminDashboard from './pages/admin/AdminDashboard';
import AdminListing from './pages/admin/AdminListing';
import AdminProducts from './pages/admin/AdminProducts';
import AdminActivities from './pages/admin/AdminActivities';
import AdminOrders from './pages/admin/AdminOrders';
import AdminBot from './pages/admin/AdminBot';
import AdminOps from './pages/admin/AdminOps';
import AdminReleases from './pages/admin/AdminReleases';
import AdminSettings from './pages/admin/AdminSettings';
import AdminAiDev from './pages/admin/AdminAiDev';

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);
  return null;
}

function Splash({ error }: { error?: string | null }) {
  return (
    <div className="splash-screen">
      <div className="splash-card">
        <div className="splash-logo">星</div>
        <h1>星集优选</h1>
        <p>AI 店长全天候在岗的精选好物商城</p>
        {error ? (
          <>
            <div className="splash-error">初始化失败：{error}</div>
            <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>重新加载</button>
            <small>请确认后端服务已启动（默认 http://127.0.0.1:8787），或稍后重试。</small>
          </>
        ) : (
          <div className="splash-loading"><Spinner size={18} /><span>正在唤醒 AI 店长…</span></div>
        )}
      </div>
    </div>
  );
}

function AppRoutes() {
  const { ready, bootError, user } = useAuth();
  if (!ready) return <Splash />;
  if (!user && bootError) return <Splash error={bootError} />;

  return (
    <>
      <ScrollToTop />
      <Routes>
        <Route path="/" element={<Navigate to="/shop" replace />} />
        <Route element={<ShopGate />}>
          <Route path="/shop" element={<HomePage />} />
          <Route path="/product/:id" element={<ProductPage />} />
          <Route path="/activities" element={<ActivitiesPage />} />
          <Route path="/activity/:id" element={<ActivityPage />} />
          <Route path="/cart" element={<CartPage />} />
          <Route path="/checkout" element={<CheckoutPage />} />
          <Route path="/orders" element={<OrdersPage />} />
          <Route path="/profile" element={<ProfilePage />} />
        </Route>
        <Route path="/auth/wechat" element={<WechatAuthPage />} />
        <Route path="/release-confirm" element={<ReleaseConfirmPage />} />
        <Route path="/admin/login" element={<AdminLoginPage />} />
        <Route path="/admin" element={<AdminLayout />}>
          <Route index element={<Navigate to="/admin/dashboard" replace />} />
          <Route path="dashboard" element={<AdminDashboard />} />
          <Route path="listing" element={<AdminListing />} />
          <Route path="products" element={<AdminProducts />} />
          <Route path="activities" element={<AdminActivities />} />
          <Route path="orders" element={<AdminOrders />} />
          <Route path="bot" element={<AdminBot />} />
          <Route path="ops" element={<AdminOps />} />
          <Route path="releases" element={<AdminReleases />} />
          <Route path="ai-dev" element={<AdminAiDev />} />
          <Route path="settings" element={<AdminSettings />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <CartProvider>
        <HashRouter>
          <AppRoutes />
        </HashRouter>
        <ToastHost />
      </CartProvider>
    </AuthProvider>
  );
}
