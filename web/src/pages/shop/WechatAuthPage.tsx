import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api, GUEST_TOKEN_KEY, consumePendingRef } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { startWechatOAuth } from '../../lib/wechat';
import { Spinner } from '../../components/ui';

const ERROR_TEXT: Record<string, string> = {
  cancelled: '已取消微信授权',
  state_mismatch: '登录状态校验失败，请重试',
  state_expired: '登录请求已过期，请重试',
  wechat_auth_failed: '微信授权失败，请重试或联系管理员',
  not_configured: '微信公众号登录尚未配置',
};

/** 公众号 OAuth 回跳页：用一次性 ticket 换取商城登录态，然后回到原页面。 */
export default function WechatAuthPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user, refreshUser } = useAuth();
  const [error, setError] = useState('');
  const [working, setWorking] = useState(true);
  const errorCode = searchParams.get('error');
  const ticket = searchParams.get('ticket');

  useEffect(() => {
    if (user) { navigate('/shop', { replace: true }); return undefined; }
    const friendly = (code: string) => ERROR_TEXT[code] || '微信登录失败，请重试';
    if (errorCode) { setError(friendly(errorCode)); setWorking(false); return undefined; }
    if (!ticket) { setError('缺少登录票据，请重新从微信进入商城'); setWorking(false); return undefined; }
    let alive = true;
    (async () => {
      try {
        const result = await api<{ token: string; redirect?: string }>('/auth/wechat/exchange', {
          method: 'POST', body: { ticket },
        });
        try { localStorage.setItem(GUEST_TOKEN_KEY, result.token); } catch { /* ignore */ }
        consumePendingRef();
        if (!alive) return;
        await refreshUser();
        if (!alive) return;
        navigate(result.redirect || '/shop', { replace: true });
      } catch (err: any) {
        if (!alive) return;
        setError(err?.message || '微信登录失败，请重试');
        setWorking(false);
      }
    })();
    return () => { alive = false; };
  }, [errorCode, ticket, navigate, refreshUser, user]);

  const retry = () => {
    setError('');
    setWorking(true);
    startWechatOAuth('/shop');
  };

  return (
    <div className="splash-screen">
      <div className="splash-card">
        <div className="splash-logo">星</div>
        <h1>星集优选</h1>
        <p>AI 店长全天候在岗的精选好物商城</p>
        {error ? (
          <>
            <div className="splash-error">{error}</div>
            <button type="button" className="btn btn-primary" onClick={retry}>重新登录</button>
          </>
        ) : (
          <div className="splash-loading">{working ? <Spinner size={18} /> : null}<span>正在完成微信登录…</span></div>
        )}
        <small>使用微信公众号授权登录；授权后即可使用购物车、下单与支付。</small>
      </div>
    </div>
  );
}
