import { useEffect } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { Home, Gift, ShoppingBag, UserRound } from 'lucide-react';
import { useCart } from '../lib/cart';

const NAV_ITEMS = [
  { to: '/shop', label: '首页', icon: Home, match: (path: string) => path === '/shop' || path.startsWith('/product/') },
  { to: '/activities', label: '活动', icon: Gift, match: (path: string) => path.startsWith('/activit') },
  { to: '/cart', label: '购物车', icon: ShoppingBag, match: (path: string) => path === '/cart' },
  { to: '/profile', label: '我的', icon: UserRound, match: (path: string) => path === '/profile' || path === '/orders' },
];

export default function ShopLayout() {
  const location = useLocation();
  const { count } = useCart();
  // 商品详情页与结算页有自己的底部操作栏，隐藏全局 TabBar，避免相互遮挡。
  const hideNav = location.pathname.startsWith('/checkout') || location.pathname.startsWith('/product/');

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, [location.pathname]);

  return (
    <div className="shop-shell">
      <main className={`shop-main ${hideNav ? 'shop-main--no-nav' : ''}`}>
        <Outlet />
      </main>
      {!hideNav ? (
        <nav className="bottom-nav" aria-label="商城主导航">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = item.match(location.pathname);
            return (
              <NavLink key={item.to} to={item.to} className={`bottom-nav__item ${active ? 'is-active' : ''}`} aria-current={active ? 'page' : undefined}>
                <span className="bottom-nav__icon">
                  <Icon size={22} strokeWidth={active ? 2.4 : 2} />
                  {item.to === '/cart' && count > 0 ? <span className="nav-badge">{count > 99 ? '99+' : count}</span> : null}
                </span>
                <span>{item.label}</span>
              </NavLink>
            );
          })}
        </nav>
      ) : null}
    </div>
  );
}
