import { Link } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { isWechatBrowser } from '../lib/wechat';
import { Spinner } from './ui';
import ShopLayout from './ShopLayout';

/**
 * H5 商城访问门禁：真实版本中商城必须通过微信公众号 OAuth 登录（在微信内打开）。
 * 后台管理 / 发布确认页不使用该门禁。
 */
export default function ShopGate() {
  const { user, meta } = useAuth();
  if (user) return <ShopLayout />;

  const inWechat = isWechatBrowser();
  const configured = Boolean(meta?.auth?.h5?.configured);
  const brandName = meta?.brand?.name || '星集优选';
  const slogan = meta?.brand?.slogan || 'AI 店长全天候在岗的精选好物商城';

  return (
    <div className="splash-screen">
      <div className="splash-card">
        <div className="splash-logo">{brandName.slice(0, 1)}</div>
        <h1>{brandName}</h1>
        <p>{slogan}</p>
        {!meta ? (
          <div className="splash-error">初始化信息加载中，请稍后刷新重试。</div>
        ) : !configured ? (
          <div className="splash-error">
            H5 微信登录尚未配置。<br />请管理员在后台「系统设置 → 微信登录与支付」填写公众号 AppID / AppSecret，并配置公众号网页授权域名。
          </div>
        ) : inWechat ? (
          <div className="splash-loading"><Spinner size={18} /><span>正在通过微信登录…</span></div>
        ) : (
          <div className="splash-error">
            请在微信内打开本商城。<br />H5 商城使用微信公众号授权登录与微信支付；普通浏览器无法完成登录与支付。
          </div>
        )}
        <Link to="/admin/login" className="splash-link">管理员入口</Link>
        <small>商城需在微信中访问；管理员后台可在普通浏览器登录。</small>
      </div>
    </div>
  );
}
