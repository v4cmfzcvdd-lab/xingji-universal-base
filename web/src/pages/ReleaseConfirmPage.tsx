import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Rocket, ShieldCheck, LogOut, CheckCircle2, Clock3, ChevronLeft, Lock, AlertTriangle } from 'lucide-react';
import { api, adminToken } from '../lib/api';
import { useAuth } from '../lib/auth';
import { toast } from '../lib/toast';
import { fmtDateTime, releaseStatusLabel } from '../lib/format';
import type { ReleaseJob } from '../lib/types';
import { Spinner } from '../components/ui';

interface Preview {
  version: string; note: string; status: string; stage: string; expiresAt: string;
  requestedByName: string; createdAt: string; mode: string;
}

export default function ReleaseConfirmPage() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') || '';
  const { adminUser, adminReady, adminLogin, adminLogout } = useAuth();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loggingIn, setLoggingIn] = useState(false);
  const [loginError, setLoginError] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [job, setJob] = useState<ReleaseJob | null>(null);
  const [confirmError, setConfirmError] = useState('');

  useEffect(() => {
    let alive = true;
    if (!token) { setError('缺少发布确认令牌，请重新在后台生成二维码。'); setLoading(false); return undefined; }
    api<{ release: Preview }>(`/releases/preview?token=${encodeURIComponent(token)}`)
      .then((res) => { if (alive) setPreview(res.release); })
      .catch((err: any) => { if (alive) setError(err?.message || '发布任务不存在或令牌已失效'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [token]);

  const login = async () => {
    if (loggingIn) return;
    if (!username.trim() || !password) { setLoginError('请输入管理员账号和密码'); return; }
    setLoggingIn(true); setLoginError('');
    try {
      await adminLogin(username.trim(), password);
      toast('管理员登录成功，请确认本次发布', 'success');
    } catch (err: any) {
      setLoginError(err?.message || '登录失败');
    } finally {
      setLoggingIn(false);
    }
  };

  const confirm = async () => {
    if (confirming) return;
    setConfirming(true); setConfirmError('');
    try {
      const res = await api<{ job: ReleaseJob; alreadyConfirmed: boolean }>('/releases/confirm', {
        method: 'POST', token: adminToken(), body: { token },
      });
      setJob(res.job);
      setPreview((prev) => (prev ? { ...prev, status: 'queued' } : prev));
      toast(res.alreadyConfirmed ? '该发布任务此前已确认，正在处理中' : '已确认发布，系统正在上传代码', 'success');
    } catch (err: any) {
      setConfirmError(err?.message || '确认发布失败');
    } finally {
      setConfirming(false);
    }
  };

  const settled = job && job.status !== 'pending_confirm' && job.status !== 'queued' && job.status !== 'running';

  return (
    <div className="release-confirm-page">
      <div className="release-confirm-nav">
        <Link to="/shop" className="brand-lockup brand-lockup--light">
          <span className="brand-mark"><Rocket size={17} /></span>
          <div><strong>星集优选</strong><span>RELEASE CONFIRM</span></div>
        </Link>
        {adminUser ? <button type="button" className="btn btn-ghost btn-sm release-logout" onClick={adminLogout}><LogOut size={14} /> 退出管理员</button> : null}
      </div>

      <div className="release-confirm-card">
        <div className="release-confirm-icon"><ShieldCheck size={30} /></div>
        <p className="section-kicker">SECURE RELEASE</p>
        <h1>确认发布小程序新版本</h1>
        <p className="release-confirm-sub">你正在扫描二维码确认发布。请核对版本信息，确认后将由系统上传代码并进入审核流程。</p>

        {loading ? (
          <div className="loading-block" style={{ minHeight: 180 }}><Spinner size={24} /><span>正在校验发布令牌…</span></div>
        ) : error ? (
          <div className="release-confirm-error"><AlertTriangle size={20} /><p>{error}</p></div>
        ) : preview ? (
          <>
            <dl className="release-info">
              <div><dt>发布版本</dt><dd>v{preview.version}</dd></div>
              <div><dt>版本说明</dt><dd>{preview.note || '—'}</dd></div>
              <div><dt>发起人</dt><dd>{preview.requestedByName}</dd></div>
              <div><dt>创建时间</dt><dd>{fmtDateTime(preview.createdAt)}</dd></div>
              <div><dt>当前状态</dt><dd><span className="soft-badge">{releaseStatusLabel(preview.status)}</span></dd></div>
              <div><dt>发布模式</dt><dd>微信 CI 上传（miniprogram-ci）</dd></div>
            </dl>

            {settled && job ? (
              <div className="release-confirm-done">
                <CheckCircle2 size={26} />
                <h2>{releaseStatusLabel(job.status)}</h2>
                <p>{job.status === 'rejected' ? (job.result?.reason || '审核未通过，请在后台查看日志。') : job.status === 'failed' ? (job.result?.error || '发布失败，请在后台查看日志。') : '发布流程已处理完成，可在后台发布中心查看详细进度。'}</p>
                <Link to="/admin/releases" className="btn btn-primary btn-block">查看发布进度</Link>
              </div>
            ) : job ? (
              <div className="release-confirm-waiting">
                <Spinner size={20} />
                <div><strong>已确认发布，正在处理中…</strong><p>当前状态：{releaseStatusLabel(job.status)}。你可以留在本页等待，或前往后台发布中心查看实时日志。</p></div>
              </div>
            ) : preview.status !== 'pending_confirm' ? (
              <div className="release-confirm-done">
                <CheckCircle2 size={26} />
                <h2>该发布任务已处理</h2>
                <p>当前状态：{releaseStatusLabel(preview.status)}。无需重复确认。</p>
                <Link to="/admin/releases" className="btn btn-primary btn-block">查看发布进度</Link>
              </div>
            ) : !adminReady ? (
              <div className="loading-block" style={{ minHeight: 120 }}><Spinner size={22} /><span>正在确认管理员登录状态…</span></div>
            ) : adminUser ? (
              <>
                <div className="release-confirm-admin"><Lock size={15} /><span>已登录管理员：<strong>{adminUser.name}</strong>（{adminUser.role === 'owner' ? '超级管理员' : '管理员'}）</span></div>
                {confirmError ? <p className="form-error" role="alert">{confirmError}</p> : null}
                <button type="button" className="btn btn-primary btn-block btn-lg" disabled={confirming} onClick={confirm}>
                  {confirming ? <><Spinner light size={18} /> 确认中…</> : <><ShieldCheck size={18} /> 确认发布 v{preview.version}</>}
                </button>
                <p className="release-confirm-note"><Clock3 size={14} /> 二维码有效期至 {fmtDateTime(preview.expiresAt)}。仅管理员可确认，确认操作会写入审计日志。</p>
              </>
            ) : (
              <div className="release-login-box">
                <div className="release-login-box__head"><Lock size={17} /><div><strong>请先登录管理员账号</strong><span>扫码确认发布需要商城管理员权限</span></div></div>
                <div className="form-grid">
                  <label className="field">
                    <span>管理员账号</span>
                    <input value={username} onChange={(e) => setUsername(e.target.value)} placeholder="请输入管理员账号" autoComplete="username" />
                  </label>
                  <label className="field">
                    <span>密码</span>
                    <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="请输入密码" autoComplete="current-password" onKeyDown={(e) => { if (e.key === 'Enter') login(); }} />
                  </label>
                </div>
                {loginError ? <p className="form-error" role="alert">{loginError}</p> : null}
                <button type="button" className="btn btn-primary btn-block btn-lg" disabled={loggingIn} onClick={login}>
                  {loggingIn ? <><Spinner light size={18} /> 登录中…</> : '登录管理员账号'}
                </button>
              </div>
            )}
          </>
        ) : null}

        <div className="release-confirm-foot">
          <Link to="/shop" className="text-link"><ChevronLeft size={15} /> 返回商城首页</Link>
          <span>·</span>
          <Link to="/admin/releases" className="text-link">进入发布中心</Link>
        </div>
      </div>
      <p className="release-confirm-copyright">星集优选 · AI 管理运营商城 · 安全发布确认</p>
    </div>
  );
}
