import { useEffect, useState } from 'react';
import { NavLink, Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard, Wand2, Package, Megaphone, ReceiptText, Bot, ShieldCheck, Rocket, LogOut, Menu, X,
  KeyRound, ChevronRight, Sparkles, Store, Settings, Code2,
} from 'lucide-react';
import { useAuth } from '../lib/auth';
import { adminToken, api } from '../lib/api';
import { toast } from '../lib/toast';
import { Modal, Spinner } from './ui';

const NAV_GROUPS: { label: string; items: { to: string; label: string; icon: any; hint: string }[] }[] = [
  {
    label: '经营',
    items: [
      { to: '/admin/dashboard', label: '经营驾驶舱', icon: LayoutDashboard, hint: '今日数据与 AI 洞察' },
      { to: '/admin/listing', label: 'AI 智能上架', icon: Wand2, hint: '扫码 / 拍照生成详情页' },
      { to: '/admin/products', label: '商品管理', icon: Package, hint: '价格、库存与上下架' },
      { to: '/admin/activities', label: '活动中心', icon: Megaphone, hint: '裂变玩法与奖池' },
      { to: '/admin/orders', label: '订单管理', icon: ReceiptText, hint: '全部订单' },
    ],
  },
  {
    label: '智能与安全',
    items: [
      { to: '/admin/bot', label: 'Bot 助理', icon: Bot, hint: '微信对话式管理' },
      { to: '/admin/ops', label: '运维安全', icon: ShieldCheck, hint: '巡检与实时看门狗' },
      { to: '/admin/ai-dev', label: 'AI 定制开发', icon: Code2, hint: '计划、隔离验证与发布' },
    ],
  },
  {
    label: '发布',
    items: [
      { to: '/admin/releases', label: '小程序发布', icon: Rocket, hint: '扫码上传与审核' }
    ],
  },
  {
    label: '系统',
    items: [
      { to: '/admin/settings', label: '系统设置', icon: Settings, hint: '参数、密钥与对接配置' },
    ],
  },
];

function PasswordModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) { setCurrent(''); setNext(''); setConfirm(''); setError(''); setBusy(false); }
  }, [open]);

  const submit = async () => {
    setError('');
    if (!current || !next) { setError('请填写当前密码与新密码'); return; }
    if (next.length < 10 || !/[A-Za-z]/.test(next) || !/\d/.test(next)) { setError('新密码需为 10 位以上，且同时包含字母和数字'); return; }
    if (next !== confirm) { setError('两次输入的新密码不一致'); return; }
    setBusy(true);
    try {
      const res = await api<{ message?: string }>('/admin/account/password', { method: 'POST', token: adminToken(), body: { currentPassword: current, newPassword: next } });
      toast(res.message || '密码已更新', 'success');
      onClose();
    } catch (err: any) {
      setError(err?.message || '修改失败');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open} onClose={onClose} title="修改管理员密码" size="sm"
      footer={<><button type="button" className="btn btn-ghost" onClick={onClose}>取消</button><button type="button" className="btn btn-primary" disabled={busy} onClick={submit}>{busy ? <Spinner light size={16} /> : null} 确认修改</button></>}
    >
      <div className="form-grid">
        <label className="field field--full"><span>当前密码</span><input type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" /></label>
        <label className="field field--full"><span>新密码 <em>至少 10 位，包含字母与数字</em></span><input type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" /></label>
        <label className="field field--full"><span>确认新密码</span><input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" /></label>
      </div>
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      <p className="muted-text">修改后，安全巡检中的「默认口令」告警会自动关闭。建议同时设置 DEMO_MODE=false 与 SEED_DEMO=false。</p>
    </Modal>
  );
}

export default function AdminLayout() {
  const { adminReady, adminUser, adminLogout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);

  useEffect(() => { setSidebarOpen(false); }, [location.pathname]);

  if (!adminReady) {
    return <div className="admin-loading"><Spinner size={26} /><span>正在校验管理员身份…</span></div>;
  }
  if (!adminUser) return <Navigate to="/admin/login" replace />;

  const logout = () => {
    adminLogout();
    toast('已安全退出管理后台', 'info');
    navigate('/admin/login', { replace: true });
  };

  return (
    <div className="admin-shell">
      <aside className={`admin-sidebar ${sidebarOpen ? 'is-open' : ''}`}>
        <div className="admin-brand">
          <span className="admin-brand__mark"><Sparkles size={20} /></span>
          <div><strong>星集优选</strong><span>AI 管理运营后台</span></div>
          <button type="button" className="icon-btn admin-sidebar__close" aria-label="关闭菜单" onClick={() => setSidebarOpen(false)}><X size={20} /></button>
        </div>
        <nav className="admin-nav" aria-label="后台导航">
          {NAV_GROUPS.map((group) => (
            <div className="admin-nav__group" key={group.label}>
              <p>{group.label}</p>
              {group.items.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink key={item.to} to={item.to} className={({ isActive }) => `admin-nav__item ${isActive ? 'is-active' : ''}`}>
                    <span className="admin-nav__icon"><Icon size={18} /></span>
                    <span className="admin-nav__text"><strong>{item.label}</strong><em>{item.hint}</em></span>
                    <ChevronRight size={15} className="admin-nav__arrow" />
                  </NavLink>
                );
              })}
            </div>
          ))}
        </nav>
        <div className="admin-sidebar__foot">
          <div className="admin-user">
            <span className="avatar avatar--sm">{adminUser.name.slice(0, 1)}</span>
            <div><strong>{adminUser.name}</strong><span>{adminUser.role === 'owner' ? '超级管理员 · 老板' : adminUser.role === 'demo' ? '演示管理员 · 只读' : '管理员'}</span></div>
          </div>
          <div className="admin-sidebar__actions">
            {adminUser.role !== 'demo' ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPasswordOpen(true)}><KeyRound size={14} /> 改密</button> : null}
            <button type="button" className="btn btn-ghost btn-sm" onClick={logout}><LogOut size={14} /> 退出</button>
          </div>
          <NavLink to="/shop" className="admin-side-link"><Store size={14} /> 查看 H5 商城</NavLink>
        </div>
      </aside>
      {sidebarOpen ? <div className="admin-sidebar-overlay" onClick={() => setSidebarOpen(false)} aria-hidden="true" /> : null}

      <div className="admin-main">
        <div className="admin-mobile-bar">
          <button type="button" className="icon-btn" aria-label="打开导航" onClick={() => setSidebarOpen(true)}><Menu size={22} /></button>
          <span className="admin-mobile-brand"><Sparkles size={16} /> 星集后台</span>
          {adminUser.role !== 'demo' ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPasswordOpen(true)}><KeyRound size={14} /> 改密</button> : null}
        </div>
        {adminUser.role === 'demo' ? <div className="admin-demo-banner">演示模式 · 只读：可以浏览后台各模块，所有保存/修改操作都不会生效。要用真实功能请登录自己的管理员账号。</div> : null}
        <div className="admin-content"><Outlet /></div>
      </div>
      <PasswordModal open={passwordOpen} onClose={() => setPasswordOpen(false)} />
    </div>
  );
}
