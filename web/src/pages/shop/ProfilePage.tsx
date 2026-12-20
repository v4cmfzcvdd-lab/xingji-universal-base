import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ChevronRight, Copy, Pencil, Wallet, Coins, Ticket, Gift, ReceiptText, Store, Sparkles, Users, ArrowRight, Lock,
} from 'lucide-react';
import { api, guestToken } from '../../lib/api';
import { useFetch } from '../../lib/hooks';
import { useAuth } from '../../lib/auth';
import { copyText, toast } from '../../lib/toast';
import { couponKindLabel, couponValueText, fmtDate, fmtMoney } from '../../lib/format';
import type { Activity, Coupon, User } from '../../lib/types';
import { ErrorBlock, LoadingBlock, Modal, Spinner } from '../../components/ui';

interface ProfileData { user: User; coupons: Coupon[]; referral: Activity | null }

export default function ProfilePage() {
  const navigate = useNavigate();
  const { user: contextUser, updateName, adminUser } = useAuth();
  const feed = useFetch<ProfileData>(async () => {
    const [me, couponRes, activityRes] = await Promise.all([
      api<{ user: User }>('/auth/me', { token: guestToken() }),
      api<{ coupons: Coupon[] }>('/coupons', { token: guestToken() }),
      api<{ activities: Activity[] }>('/activities'),
    ]);
    return {
      user: me.user, coupons: couponRes.coupons,
      referral: activityRes.activities.find((a) => a.type === 'referral') || null,
    };
  }, []);

  const [editOpen, setEditOpen] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [savingName, setSavingName] = useState(false);

  const user = feed.data?.user || contextUser;
  const coupons = feed.data?.coupons || [];
  const usableCoupons = coupons.filter((c) => c.status === 'unused');
  const referral = feed.data?.referral || null;
  const inviteLink = user ? `${window.location.origin}/#/shop?ref=${user.inviteCode}` : '';

  const openEdit = () => { setNameDraft(user?.name || ''); setEditOpen(true); };
  const saveName = async () => {
    const name = nameDraft.trim();
    if (!name) { toast('昵称不能为空', 'error'); return; }
    setSavingName(true);
    try {
      await updateName(name);
      feed.setData((prev) => (prev ? { ...prev, user: { ...prev.user, name } } : prev));
      setEditOpen(false);
      toast('昵称已更新', 'success');
    } catch (error: any) {
      toast(error?.message || '修改失败', 'error');
    } finally {
      setSavingName(false);
    }
  };
  const copyInvite = async () => {
    const ok = await copyText(inviteLink);
    toast(ok ? '邀请链接已复制' : '复制失败，请手动复制', ok ? 'success' : 'error');
  };

  if (feed.loading && !feed.data) {
    return <div className="profile-page"><LoadingBlock label="正在打开个人中心…" minHeight={400} /></div>;
  }
  if (feed.error && !feed.data) {
    return <div className="profile-page"><ErrorBlock message={feed.error} onRetry={feed.reload} /></div>;
  }

  return (
    <div className="profile-page">
      <section className="profile-hero">
        <div className="profile-orb" aria-hidden="true" />
        <div className="profile-hero__top">
          <span className="brand-lockup brand-lockup--light"><span className="brand-mark"><Sparkles size={16} /></span><div><strong>星集优选</strong><span>MEMBER CENTER</span></div></span>
          <span className="member-tag">MEMBER</span>
        </div>
        <div className="profile-identity">
          <div className="avatar">{user?.name?.slice(0, 1) || '星'}</div>
          <div className="profile-identity__copy">
            <div className="name-row">
              <h1>{user?.name || '星集会员'}</h1>
              <button type="button" className="icon-btn icon-btn--glass icon-btn--sm" aria-label="编辑昵称" onClick={openEdit}><Pencil size={14} /></button>
            </div>
            <p>会员编号 XJ-{String(user?.id || 0).padStart(5, '0')} · 邀请码 {user?.inviteCode}</p>
          </div>
        </div>
        <div className="profile-stats">
          <div><span><Coins size={15} /> 积分</span><strong>{user?.points ?? 0}</strong></div>
          <div><span><Wallet size={15} /> 余额</span><strong>{fmtMoney(user?.walletCents || 0)}</strong></div>
          <div><span><Ticket size={15} /> 券包</span><strong>{usableCoupons.length}<small> 张</small></strong></div>
        </div>
      </section>

      <div className="profile-body">
        <section className="profile-invite-card">
          <div className="profile-invite-card__icon"><Gift size={22} /></div>
          <div className="profile-invite-card__copy">
            <strong>{referral ? referral.name : '邀请好友，一起省'}</strong>
            <p>{referral ? referral.subtitle : '邀请好友完成首单，解锁返还与抽奖机会。'}</p>
          </div>
          <button type="button" className="icon-btn" aria-label="复制邀请链接" onClick={copyInvite}><Copy size={18} /></button>
          {referral ? (
            <Link to={`/activity/${referral.id}`} className="profile-invite-card__go">去看看 <ArrowRight size={15} /></Link>
          ) : null}
        </section>

        <section className="profile-menu-card">
          <Link to="/orders" className="profile-menu-row">
            <span className="menu-icon menu-icon--orange"><ReceiptText size={19} /></span>
            <div><strong>我的订单</strong><em>查看全部订单与支付状态</em></div>
            <ChevronRight size={18} />
          </Link>
          <Link to={referral ? `/activity/${referral.id}` : '/activities'} className="profile-menu-row">
            <span className="menu-icon menu-icon--rose"><Users size={19} /></span>
            <div><strong>邀请有礼</strong><em>{referral ? `邀 ${referral.config.requiredInvites || 3} 位好友，阶梯返利 + 满额抽奖` : '查看活动中心'}</em></div>
            <ChevronRight size={18} />
          </Link>
          <Link to="/shop" className="profile-menu-row">
            <span className="menu-icon menu-icon--green"><Store size={19} /></span>
            <div><strong>继续逛逛</strong><em>发现 AI 店长今天挑的好物</em></div>
            <ChevronRight size={18} />
          </Link>
          <Link to={adminUser ? '/admin/dashboard' : '/admin/login'} className="profile-menu-row">
            <span className="menu-icon menu-icon--ink"><Lock size={19} /></span>
            <div><strong>商家管理后台</strong><em>AI 上架、活动配置、Bot 与运维</em></div>
            <ChevronRight size={18} />
          </Link>
        </section>

        <section className="profile-coupons">
          <div className="section-head">
            <div><p className="section-kicker">MY COUPONS</p><h2>我的券包 <small>{usableCoupons.length} 张可用</small></h2></div>
          </div>
          {coupons.length ? (
            <div className="coupon-list">
              {coupons.map((coupon) => (
                <div className={`coupon-card ${coupon.status !== 'unused' ? 'is-inactive' : ''}`} key={coupon.id}>
                  <div className="coupon-card__value">
                    <strong>{couponValueText(coupon)}</strong>
                    <span>{couponKindLabel(coupon.kind)}</span>
                  </div>
                  <div className="coupon-card__info">
                    <strong>{coupon.title}</strong>
                    <em>{coupon.minSpendCents > 0 ? `满 ¥${coupon.minSpendCents / 100} 可用` : '无门槛使用'} · {fmtDate(coupon.expiresAt)} 到期</em>
                    <small>券码 {coupon.code}</small>
                  </div>
                  <span className="coupon-card__status">{coupon.status === 'unused' ? '可使用' : coupon.status === 'used' ? '已使用' : '已过期'}</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="profile-empty-card">
              <p>券包还是空的。去活动中心转一转，优惠券和好礼等你来拿。</p>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => navigate('/activities')}><Gift size={15} /> 去活动中心</button>
            </div>
          )}
        </section>
        <p className="shop-footnote">星集优选 · 让每一次选择都更省心</p>
      </div>

      <Modal
        open={editOpen}
        onClose={() => setEditOpen(false)}
        title="修改昵称"
        size="sm"
        footer={(
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setEditOpen(false)}>取消</button>
            <button type="button" className="btn btn-primary" disabled={savingName} onClick={saveName}>{savingName ? <Spinner light size={16} /> : null} 保存</button>
          </>
        )}
      >
        <label className="field">
          <span>昵称</span>
          <input value={nameDraft} onChange={(e) => setNameDraft(e.target.value)} maxLength={24} placeholder="输入你的昵称" autoFocus />
        </label>
        <p className="muted-text">昵称会展示在订单与邀请记录中。</p>
      </Modal>
    </div>
  );
}
