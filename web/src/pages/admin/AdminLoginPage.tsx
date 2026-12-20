import { useEffect, useRef, useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import {
  Sparkles, Eye, EyeOff, ArrowRight, ShieldCheck, Bot, ScanLine, TrendingUp, LockKeyhole,
} from 'lucide-react';
import { useAuth } from '../../lib/auth';
import { toast } from '../../lib/toast';
import { Spinner } from '../../components/ui';
import { DEMO_ADMIN_PASSWORD, DEMO_ADMIN_USERNAME } from '../../lib/demo';

export default function AdminLoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { adminUser, adminLogin, adminDemoLogin } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const redirectTo = new URLSearchParams(location.search).get('redirect') || '/admin/dashboard';
  const demoAutoStarted = useRef(false);

  const enterDemo = async () => {
    if (busy) return;
    setBusy(true); setError('');
    try {
      await adminDemoLogin();
      toast('已进入只读演示后台', 'success');
      navigate(redirectTo, { replace: true });
    } catch (err: any) {
      setError(err?.message || '演示账号登录失败，请稍后重试');
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (new URLSearchParams(location.search).get('demo') !== '1' || adminUser || demoAutoStarted.current) return;
    demoAutoStarted.current = true;
    void enterDemo();
  // 仅在带 demo=1 的入口自动触发一次；enterDemo 通过当前 render 的闭包执行。
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (adminUser) return <Navigate to={redirectTo} replace />;

  const submit = async () => {
    if (busy) return;
    if (!username.trim() || !password) { setError('请输入管理员账号和密码'); return; }
    setBusy(true); setError('');
    try {
      const user = await adminLogin(username.trim(), password);
      toast(`欢迎回来，${user.name}`, 'success');
      navigate(redirectTo, { replace: true });
    } catch (err: any) {
      setError(err?.message || '登录失败，请检查账号密码');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login-page">
      <section className="login-showcase">
        <div className="login-showcase__orb login-showcase__orb--one" aria-hidden="true" />
        <div className="login-showcase__orb login-showcase__orb--two" aria-hidden="true" />
        <div className="login-showcase__brand">
          <span className="brand-mark brand-mark--lg"><Sparkles size={22} /></span>
          <div><strong>星集优选</strong><span>XINGJI SELECT · AI OPS</span></div>
        </div>
        <div className="login-showcase__copy">
          <p className="hero-eyebrow">YOUR AI STOREKEEPER</p>
          <h1>让 AI 替你守店，<br />你只管做决定。</h1>
          <p>从拍照上架、全网比价，到活动裂变、微信汇报与服务器值守，一整套商城经营能力都在这一个后台里。</p>
        </div>
        <div className="login-features">
          <div><span><ScanLine size={18} /></span><em>扫码 / 拍照，30 秒生成详情页</em></div>
          <div><span><Bot size={18} /></span><em>微信里问一句，经营数据与操作即刻响应</em></div>
          <div><span><TrendingUp size={18} /></span><em>抽奖、排队、转盘、推三返一，玩法持续上新</em></div>
          <div><span><ShieldCheck size={18} /></span><em>每日安全巡检 + 实时看门狗，风险主动报警</em></div>
        </div>
        <div className="login-chat-card" aria-hidden="true">
          <div className="login-chat-card__head"><span className="bot-avatar"><Bot size={16} /></span><div><strong>星集 AI 店长</strong><i>在线</i></div></div>
          <p className="login-chat-bubble login-chat-bubble--user">今天生意怎么样？</p>
          <p className="login-chat-bubble login-chat-bubble--bot">今日成交 ¥1,286.00，较昨日 +18.6%。有 2 款商品库存偏低，需要我帮你上架新品吗？</p>
        </div>
        <p className="login-showcase__foot">© {new Date().getFullYear()} 星集优选 · AI 管理运营商城</p>
      </section>

      <section className="login-panel">
        <div className="login-form-wrap">
          <div className="login-form-head">
            <span className="login-badge"><LockKeyhole size={14} /> 管理后台</span>
            <h2>欢迎回来，老板</h2>
            <p>登录后管理商品、活动、Bot 助理与服务器运维。</p>
          </div>

          <form className="login-form" onSubmit={(e) => { e.preventDefault(); submit(); }}>
            <label className="field">
              <span>管理员账号</span>
              <input value={username} onChange={(e) => setUsername(e.target.value)} placeholder="请输入账号" autoComplete="username" autoFocus />
            </label>
            <label className="field">
              <span>登录密码</span>
              <div className="password-field">
                <input type={showPassword ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="请输入密码" autoComplete="current-password" />
                <button type="button" className="icon-btn" aria-label={showPassword ? '隐藏密码' : '显示密码'} onClick={() => setShowPassword((v) => !v)}>
                  {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
            </label>
            {error ? <p className="form-error login-error" role="alert">{error}</p> : null}
            <button type="submit" className="btn btn-primary btn-block btn-lg login-submit" disabled={busy}>
              {busy ? <><Spinner light size={18} /> 正在登录…</> : <>进入管理后台 <ArrowRight size={18} /></>}
            </button>
            <button type="button" className="btn btn-ghost btn-block" disabled={busy} onClick={() => void enterDemo()}>
              只看不操作 · 一键进入只读演示后台
            </button>
          </form>

          <p className="login-security-note">演示账号：<strong>{DEMO_ADMIN_USERNAME}</strong> / 密码：<strong>{DEMO_ADMIN_PASSWORD}</strong>（只读，不能保存修改）。</p>
          <p className="login-security-note"><ShieldCheck size={14} /> 登录失败会记录审计日志；连续尝试将触发限流。请使用强密码并妥善保管管理员账号。</p>
          <button type="button" className="login-back-shop" onClick={() => navigate('/shop')}>← 返回 H5 商城</button>
        </div>
      </section>
    </div>
  );
}
