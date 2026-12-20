import { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  QrCode, Rocket, RefreshCw, ExternalLink, CheckCircle2, Clock3, Copy, Terminal, ShieldCheck,
  AlertTriangle, Info, XCircle, Smartphone, Upload, FileText, Sparkles,
} from 'lucide-react';
import { adminToken, api } from '../../lib/api';
import { useFetch, usePolling } from '../../lib/hooks';
import { toast, copyText } from '../../lib/toast';
import { countdownText, fmtClock, fmtDateTime, releaseStatusLabel, timeAgo } from '../../lib/format';
import type { ReleaseInfo, ReleaseJob } from '../../lib/types';
import AdminPageHeader from '../../components/AdminPageHeader';
import { ErrorBlock, LoadingBlock, Spinner } from '../../components/ui';

interface ReleasesPayload { releases: ReleaseJob[]; info: ReleaseInfo }
interface CreatedSession {
  jobId: number; version: string; confirmUrl: string; confirmToken: string; qrDataUrl: string;
  expiresAt: string; mode: string; autoApprove: boolean; instructions: string;
}

const STEPS = ['生成二维码', '管理员扫码确认', '上传代码', '审核', '已上线'];
const STATUS_STEP: Record<string, number> = {
  pending_confirm: 0, queued: 1, running: 1, in_review: 3, awaiting_manual_review: 2, approved: 3,
  rejected: 3, live: 4, failed: 2, expired: 0, cancelled: 0,
};

function statusTone(status: string): string {
  if (status === 'live') return 'ok';
  if (status === 'failed' || status === 'rejected' || status === 'expired') return 'critical';
  if (status === 'pending_confirm' || status === 'awaiting_manual_review') return 'high';
  if (status === 'in_review') return 'medium';
  return 'info';
}

function StepRail({ status }: { status: string }) {
  const current = STATUS_STEP[status] ?? 0;
  const failed = ['failed', 'rejected', 'expired', 'cancelled'].includes(status);
  return (
    <ol className="release-steps">
      {STEPS.map((step, index) => {
        const done = index < current || status === 'live';
        const active = index === current && status !== 'live';
        return (
          <li key={step} className={`${done ? 'is-done' : ''} ${active ? 'is-active' : ''} ${failed && active ? 'is-failed' : ''}`}>
            <span>{done ? <CheckCircle2 size={14} /> : index + 1}</span>
            <em>{step}</em>
          </li>
        );
      })}
    </ol>
  );
}

export default function AdminReleases() {
  const feed = useFetch<ReleasesPayload>(() => api('/admin/releases', { token: adminToken() }), []);
  const releases = feed.data?.releases || [];
  const info = feed.data?.info || null;
  const [version, setVersion] = useState('0.1.0');
  const [note, setNote] = useState('星集优选 0.1.0 发布');
  const [creating, setCreating] = useState(false);
  const [session, setSession] = useState<CreatedSession | null>(null);
  const [tick, setTick] = useState(Date.now());
  const [busyId, setBusyId] = useState<number | null>(null);
  const [createError, setCreateError] = useState('');

  const active = releases.some((job) => ['queued', 'running', 'in_review'].includes(job.status))
    || releases.some((job) => job.id === session?.jobId && job.status === 'pending_confirm');
  usePolling(() => { feed.reload(); }, 2000, active);

  useEffect(() => {
    if (!session) return undefined;
    const timer = window.setInterval(() => setTick(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [session]);

  const sessionJob = useMemo(() => (session ? releases.find((job) => job.id === session.jobId) || null : null), [releases, session]);
  const qrExpired = session ? new Date(session.expiresAt).getTime() <= tick : false;
  const remaining = session ? countdownText(session.expiresAt) : '';

  const createRelease = async () => {
    if (creating) return;
    setCreateError('');
    const cleanVersion = version.trim();
    if (!/^\d+\.\d+\.\d+([-.][0-9A-Za-z.-]+)?$/.test(cleanVersion)) { setCreateError('版本号格式应为 x.y.z，例如 1.0.0 或 1.2.0-beta.1'); return; }
    setCreating(true);
    try {
      const res = await api<{ job: ReleaseJob; confirmUrl: string; confirmToken: string; qrExpiresAt: string; mode: string; autoApprove: boolean; instructions: string }>('/admin/releases', {
        method: 'POST', token: adminToken(), body: { version: cleanVersion, note: note.trim() || `星集优选 ${cleanVersion} 发布` },
      });
      const qrDataUrl = await QRCode.toDataURL(res.confirmUrl, { width: 560, margin: 1, errorCorrectionLevel: 'M', color: { dark: '#1E1B2E', light: '#FFFFFF' } });
      setSession({ jobId: res.job.id, version: cleanVersion, confirmUrl: res.confirmUrl, confirmToken: res.confirmToken, qrDataUrl, expiresAt: res.qrExpiresAt, mode: res.mode, autoApprove: res.autoApprove, instructions: res.instructions });
      toast('发布二维码已生成，请用管理员微信扫码确认', 'success');
      feed.reload();
    } catch (error: any) {
      setCreateError(error?.message || '创建发布任务失败');
    } finally {
      setCreating(false);
    }
  };

  const markLive = async (job: ReleaseJob) => {
    if (busyId) return;
    setBusyId(job.id);
    try {
      await api(`/admin/releases/${job.id}/mark-live`, { method: 'POST', token: adminToken(), body: {} });
      toast(`v${job.version} 已标记为上线`, 'success');
      feed.reload();
    } catch (error: any) {
      toast(error?.message || '操作失败', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const copyUrl = async () => {
    if (!session) return;
    const ok = await copyText(session.confirmUrl);
    toast(ok ? '确认链接已复制' : '复制失败，请手动复制', ok ? 'success' : 'error');
  };

  if (feed.loading && !feed.data) {
    return <div className="admin-page"><AdminPageHeader kicker="MINIPROGRAM RELEASE" title="小程序发布" subtitle="正在读取发布任务…" /><LoadingBlock label="正在读取发布信息…" minHeight={320} /></div>;
  }
  if (feed.error && !feed.data) {
    return <div className="admin-page"><AdminPageHeader kicker="MINIPROGRAM RELEASE" title="小程序发布" /><ErrorBlock message={feed.error} onRetry={feed.reload} /></div>;
  }
  const ci = info?.wechatCi;

  return (
    <div className="admin-page releases-page">
      <AdminPageHeader kicker="MINIPROGRAM RELEASE" title="小程序发布" subtitle="管理员扫码确认 → 上传代码 → 微信审核 → 审核通过即上线。让拥有开发者权限的管理员用微信扫一扫，就能完成发布确认。">
        <span className="admin-chip admin-chip--violet">微信 CI 上传模式</span>
        <button type="button" className="btn btn-ghost" onClick={() => feed.reload()} disabled={feed.loading}>{feed.loading ? <Spinner size={15} /> : <RefreshCw size={15} />} 刷新状态</button>
      </AdminPageHeader>

      <div className="release-mode-banner">
        <div className="release-mode-banner__icon"><Upload size={22} /></div>
        <div>
          <strong>真实微信 CI 上传已启用（miniprogram-ci）</strong>
          <p>扫码确认后会把 <code>miniprogram/</code> 目录的代码上传到微信开发版本。上传不等于上架：还需要到微信公众平台提交审核，审核通过后版本才会自动上线，届时回到本页点击「标记为已上线」。</p>
          <div className="ci-checklist">
            <span className={ci?.appIdConfigured ? 'is-ok' : 'is-missing'}>{ci?.appIdConfigured ? <CheckCircle2 size={14} /> : <XCircle size={14} />} WECHAT_APPID</span>
            <span className={ci?.privateKeyExists ? 'is-ok' : 'is-missing'}>{ci?.privateKeyExists ? <CheckCircle2 size={14} /> : <XCircle size={14} />} 代码上传密钥</span>
            <span className={ci?.projectPathValid ? 'is-ok' : 'is-missing'}>{ci?.projectPathValid ? <CheckCircle2 size={14} /> : <XCircle size={14} />} 小程序项目目录</span>
            <span className={ci?.ciInstalled ? 'is-ok' : 'is-missing'}>{ci?.ciInstalled ? <CheckCircle2 size={14} /> : <XCircle size={14} />} miniprogram-ci 依赖</span>
          </div>
        </div>
      </div>

      <div className="release-layout">
        <div className="release-left">
          <section className="panel create-release-panel">
            <div className="panel-head"><div><p className="panel-kicker">STEP 01</p><h2><Rocket size={18} /> 创建发布任务</h2></div></div>
            <div className="form-grid">
              <label className="field"><span>版本号 <b>*</b></span><input value={version} onChange={(e) => setVersion(e.target.value)} placeholder="0.1.0" maxLength={40} /></label>
              <label className="field"><span>发布说明</span><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="本次更新了什么？" maxLength={200} /></label>
            </div>
            <button type="button" className="btn btn-primary btn-block btn-lg" disabled={creating} onClick={createRelease}>{creating ? <><Spinner light size={17} /> 正在生成发布二维码…</> : <><QrCode size={18} /> 生成发布二维码</>}</button>
            {createError ? <p className="form-error" role="alert">{createError}</p> : null}
            <p className="release-panel-note"><Info size={13} /> 二维码 / 链接有效期 {info?.qrTtlMinutes || 15} 分钟。创建后需要管理员扫码确认（或在手机上打开确认页登录管理员账号后确认）。</p>
          </section>

          {session ? (
            <section className="panel qr-panel">
              <div className="panel-head">
                <div><p className="panel-kicker">STEP 02 · SCAN TO CONFIRM</p><h2><Smartphone size={18} /> 管理员扫码确认</h2></div>
                <span className={`status-pill status-pill--${sessionJob?.status === 'live' ? 'paid' : sessionJob?.status === 'failed' || sessionJob?.status === 'rejected' || sessionJob?.status === 'expired' || qrExpired ? 'cancelled' : 'pending'}`}>{qrExpired && sessionJob?.status === 'pending_confirm' ? '二维码已过期' : releaseStatusLabel(sessionJob?.status || 'pending_confirm')}</span>
              </div>
              <div className="qr-wrap">
                <div className={`qr-frame ${qrExpired || (sessionJob && !['pending_confirm', 'queued', 'running'].includes(sessionJob.status)) ? 'is-dim' : ''}`}>
                  <img src={session.qrDataUrl} alt={`发布确认二维码 v${session.version}`} width={236} height={236} />
                  {qrExpired && sessionJob?.status === 'pending_confirm' ? <span className="qr-overlay">已过期</span> : null}
                  {sessionJob && ['queued', 'running', 'in_review', 'awaiting_manual_review', 'live'].includes(sessionJob.status) ? <span className="qr-overlay qr-overlay--ok"><CheckCircle2 size={22} /> {sessionJob.status === 'queued' || sessionJob.status === 'running' ? '已确认' : '已扫码'}</span> : null}
                </div>
                <div className="qr-info">
                  <span className="qr-mode">微信 CI 上传</span>
                  <strong>星集优选小程序 v{session.version}</strong>
                  <p>{session.instructions}</p>
                  <div className="qr-countdown"><Clock3 size={14} /> {sessionJob && sessionJob.status !== 'pending_confirm' ? `当前状态：${releaseStatusLabel(sessionJob.status)}` : qrExpired ? '二维码已过期，请重新创建发布任务' : `二维码剩余有效期 ${remaining}`}</div>
                  {/localhost|127\.0\.0\.1/i.test(session.confirmUrl) ? (
                    <div className="qr-local-warning"><AlertTriangle size={15} /><span>当前确认链接指向本机地址（127.0.0.1 / localhost），手机扫码无法访问。请在后台「系统设置 → 基础与运营 → 对外访问地址」配置公网 HTTPS 域名后再用手机扫码；本机可点击下方按钮打开确认页。</span></div>
                  ) : null}
                  <div className="qr-actions">
                    <a className="btn btn-primary" href={`#/release-confirm?token=${encodeURIComponent(session.confirmToken)}`} target="_blank" rel="noreferrer"><Smartphone size={16} /> 在本机打开确认页</a>
                    <button type="button" className="btn btn-ghost" onClick={copyUrl}><Copy size={15} /> 复制确认链接</button>
                  </div>
                  <p className="qr-url"><span>确认链接</span><code>{session.confirmUrl}</code></p>
                </div>
              </div>
              <div className="qr-footnote"><ShieldCheck size={14} /> 只有管理员账号可以确认发布；确认、上传、审核、上线每一步都会写入发布日志与审计日志。</div>
            </section>
          ) : (
            <section className="panel qr-placeholder">
              <span className="qr-placeholder__icon"><QrCode size={30} /></span>
              <h3>还没有待确认的发布任务</h3>
              <p>在上方填写版本信息并点击「生成发布二维码」，二维码与确认链接会显示在这里。</p>
              <div className="qr-placeholder__flow">
                <span>管理员微信扫码</span><i>→</i><span>登录/确认管理员身份</span><i>→</i><span>确认发布</span>
              </div>
            </section>
          )}

          <section className="panel miniprogram-flow-panel">
            <div className="panel-head"><div><p className="panel-kicker">HOW IT WORKS</p><h2><FileText size={18} /> 从确认到上线的完整流程</h2></div></div>
            <ol className="release-flow-list">
              <li><span>1</span><div><strong>生成发布二维码</strong><p>填写版本号与发布说明，系统生成一次性确认令牌（hash 后入库，{info?.qrTtlMinutes || 15} 分钟内有效）。</p></div></li>
              <li><span>2</span><div><strong>管理员扫码确认</strong><p>用微信扫一扫打开确认页，登录管理员账号后点击「确认发布」；也可在微信小程序管理端扫码确认。</p></div></li>
              <li><span>3</span><div><strong>上传代码</strong><p>发布服务调用 <code>miniprogram-ci</code> 将 <code>miniprogram/</code> 上传为微信开发版本，并自动写入后台配置的 API 地址。</p></div></li>
              <li><span>4</span><div><strong>提交审核</strong><p>真实模式需管理员登录微信公众平台，在「版本管理」把开发版本提交审核；审核通过后微信会自动发布上线。</p></div></li>
              <li><span>5</span><div><strong>标记上线</strong><p>收到微信审核通过通知后，回到本页点击「标记为已上线」，同步发布状态与日志。</p></div></li>
            </ol>
            <p className="muted-text">开发者权限与代码上传密钥在微信公众平台配置；CI 上传密钥需加入微信「小程序代码上传 IP 白名单」。详见 docs/WECHAT_SETUP.md。</p>
          </section>
        </div>

        <div className="release-right">
          <div className="release-right__head">
            <div><p className="panel-kicker">RELEASE HISTORY</p><h2>发布记录 <small>{releases.length} 条</small></h2></div>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => feed.reload()} disabled={feed.loading}>{feed.loading ? <Spinner size={14} /> : <RefreshCw size={14} />} 刷新</button>
          </div>
          {releases.length ? (
            <div className="release-list">
              {releases.map((job) => (
                <article className={`panel release-card release-card--${statusTone(job.status)}`} key={job.id}>
                  <header className="release-card__head">
                    <div className="release-card__title">
                      <span className="release-card__icon"><Rocket size={18} /></span>
                      <div><strong>v{job.version} <span className={`status-pill status-pill--${job.status === 'live' ? 'paid' : ['failed', 'rejected', 'expired'].includes(job.status) ? 'cancelled' : 'pending'}`}>{releaseStatusLabel(job.status)}</span></strong><em>{job.note || '—'} · 由 {job.requestedByName || '管理员'} 创建于 {fmtDateTime(job.createdAt)}</em></div>
                    </div>
                    <span className="release-card__mode">微信 CI</span>
                  </header>
                  {!['expired', 'pending_confirm'].includes(job.status) ? <StepRail status={job.status} /> : null}
                  {job.confirmedByName ? <p className="release-card__confirmed"><CheckCircle2 size={14} /> {job.confirmedByName} 已扫码确认 · {fmtDateTime(job.confirmedAt)}</p> : null}
                  {job.status === 'awaiting_manual_review' && job.result?.nextSteps?.length ? (
                    <div className="release-next-steps">
                      <strong>下一步（需管理员在微信公众平台操作）</strong>
                      <ol>{job.result.nextSteps.map((step: string, index: number) => <li key={index}>{step}</li>)}</ol>
                    </div>
                  ) : null}
                  {job.result?.error ? <div className="release-error"><XCircle size={16} /><span>{job.result.error}</span></div> : null}
                  {job.status === 'rejected' && job.result?.reason ? <div className="release-error release-error--soft"><AlertTriangle size={16} /><span>驳回原因：{job.result.reason}</span></div> : null}
                  {job.status === 'live' ? <div className="release-success"><CheckCircle2 size={16} /><span>{fmtDateTime(job.result?.liveAt || job.finishedAt)} 已上线（由 {job.result?.liveMarkedBy || '管理员'} 确认）。</span></div> : null}
                  {job.expired ? <div className="release-error release-error--soft"><Clock3 size={16} /><span>二维码已过期，未进行确认。需要发布时请重新创建发布任务。</span></div> : null}
                  <details className="release-logs" open={['queued', 'running', 'in_review', 'awaiting_manual_review', 'failed', 'rejected'].includes(job.status)}>
                    <summary><Terminal size={14} /> 发布日志（{job.logs?.length || 0}）<span>展开 / 收起</span></summary>
                    <div className="release-log-box">
                      {(job.logs || []).map((log, index) => (
                        <div key={index} className={`release-log release-log--${log.level}`}>
                          <time>{fmtClock(log.at)}</time><span>{log.message}</span>
                        </div>
                      ))}
                    </div>
                  </details>
                  <footer className="release-card__foot">
                    <span className="release-card__expire"><Clock3 size={13} /> {job.expiresAt ? `二维码有效期至 ${fmtDateTime(job.expiresAt)}（${timeAgo(job.expiresAt)}）` : '—'}</span>
                    <div className="release-card__actions">
                      {job.status === 'awaiting_manual_review' ? (
                        <button type="button" className="btn btn-primary btn-sm" disabled={busyId === job.id} onClick={() => markLive(job)}>{busyId === job.id ? <Spinner light size={14} /> : <CheckCircle2 size={14} />} 标记为已上线</button>
                      ) : null}
                      {job.status === 'pending_confirm' && !job.expired ? <span className="release-waiting"><Spinner size={13} /> 等待管理员扫码确认…</span> : null}
                      {job.status === 'queued' || job.status === 'running' || job.status === 'in_review' ? <span className="release-waiting"><Spinner size={13} /> {job.status === 'in_review' ? '等待审核结果…' : '处理中，请稍候…'}</span> : null}
                    </div>
                  </footer>
                </article>
              ))}
            </div>
          ) : (
            <section className="panel qr-placeholder">
              <span className="qr-placeholder__icon"><Rocket size={30} /></span>
              <h3>还没有发布记录</h3>
              <p>创建第一个发布任务，体验管理员扫码确认上架的完整流程。</p>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
