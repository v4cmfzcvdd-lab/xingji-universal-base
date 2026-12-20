import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ShieldCheck, Play, RefreshCw, Send, Database, BellRing, CheckCircle2, AlertTriangle, XCircle, Info,
  Cpu, MemoryStick, HardDrive, Activity, Radio, Clock3, Server, CalendarClock, Terminal, ListChecks, ChevronRight,
} from 'lucide-react';
import { adminToken, api } from '../../lib/api';
import { useFetch, usePolling } from '../../lib/hooks';
import { toast } from '../../lib/toast';
import { fmtClock, fmtDateTime, severityLabel, timeAgo } from '../../lib/format';
import type { AlertItem, NotificationItem, OpsStatus, SecurityCheck } from '../../lib/types';
import AdminPageHeader from '../../components/AdminPageHeader';
import { ErrorBlock, LoadingBlock, ScoreRing, Spinner } from '../../components/ui';

const CHECK_ICON: Record<string, any> = { pass: CheckCircle2, warn: AlertTriangle, fail: XCircle, info: Info };

function statusTone(status: string): string {
  if (status === 'critical' || status === 'fail') return 'critical';
  if (status === 'warning' || status === 'warn' || status === 'high') return 'high';
  if (status === 'medium') return 'medium';
  if (status === 'low') return 'low';
  return 'ok';
}

function WatchdogStatusPill({ status, running }: { status: string; running: boolean }) {
  const tone = statusTone(status === 'healthy' ? 'ok' : status);
  const label = !running ? '未启动' : status === 'critical' ? '严重异常' : status === 'warning' ? '存在预警' : status === 'unknown' ? '启动中' : '运行正常';
  return <span className={`watchdog-pill watchdog-pill--${running ? tone : 'low'}`}><i /> {label}</span>;
}

export default function AdminOps() {
  const feed = useFetch<OpsStatus>(() => api('/admin/ops/status', { token: adminToken() }), []);
  const data = feed.data;
  const [auditing, setAuditing] = useState(false);
  const [sending, setSending] = useState(false);
  const [backingUp, setBackingUp] = useState(false);
  const [testing, setTesting] = useState(false);
  const [resolvingId, setResolvingId] = useState<number | null>(null);

  usePolling(() => { feed.reload(); }, 8000, true);

  const runAudit = async () => {
    if (auditing) return;
    setAuditing(true);
    try {
      const res = await api<{ report: { score: number; severity: string }; notification?: NotificationItem | null }>('/admin/ops/audit', { method: 'POST', token: adminToken(), body: { deep: true } });
      toast(`巡检完成：安全评分 ${res.report.score} 分（${severityLabel(res.report.severity)}）`, res.report.severity === 'healthy' ? 'success' : 'info');
      feed.reload();
    } catch (error: any) {
      toast(error?.message || '巡检失败，请稍后再试', 'error');
    } finally {
      setAuditing(false);
    }
  };

  const sendReport = async () => {
    if (sending) return;
    setSending(true);
    try {
      const res = await api<{ report: { title: string; content: string }; notification: NotificationItem }>('/admin/ops/report/send', { method: 'POST', token: adminToken(), body: {} });
      const n = res.notification;
      toast(n.status === 'sent' ? `「${res.report.title}」已发送（${n.channel}）` : n.status === 'failed' ? '日报已生成，但通道发送失败' : '日报已生成并保存到消息中心（未配置外部通道）', n.status === 'sent' ? 'success' : n.status === 'failed' ? 'error' : 'info');
      feed.reload();
    } catch (error: any) {
      toast(error?.message || '日报发送失败', 'error');
    } finally {
      setSending(false);
    }
  };

  const runBackup = async () => {
    if (backingUp) return;
    setBackingUp(true);
    try {
      const res = await api<{ backup: { ok: boolean; filename?: string | null; size?: number; error?: string } }>('/admin/ops/backup', { method: 'POST', token: adminToken(), body: {} });
      if (res.backup.ok) toast(`数据库已备份：${res.backup.filename}`, 'success');
      else toast(res.backup.error || '备份失败', 'error');
      feed.reload();
    } catch (error: any) {
      toast(error?.message || '备份失败', 'error');
    } finally {
      setBackingUp(false);
    }
  };

  const testNotify = async () => {
    if (testing) return;
    setTesting(true);
    try {
      const res = await api<{ notification: NotificationItem }>('/admin/ops/notifications/test', { method: 'POST', token: adminToken(), body: {} });
      const n = res.notification;
      toast(n.status === 'sent' ? `测试通知已发送（${n.channel}）` : n.status === 'failed' ? '测试通知发送失败，请检查通道配置' : '未配置外部通道，测试通知已保存到消息中心', n.status === 'sent' ? 'success' : n.status === 'failed' ? 'error' : 'info');
      feed.reload();
    } catch (error: any) {
      toast(error?.message || '发送失败', 'error');
    } finally {
      setTesting(false);
    }
  };

  const resolveAlert = async (alert: AlertItem) => {
    if (resolvingId) return;
    setResolvingId(alert.id);
    try {
      await api(`/admin/alerts/${alert.id}/resolve`, { method: 'POST', token: adminToken(), body: {} });
      toast(`告警 #${alert.id} 已标记为已处理`, 'success');
      feed.reload();
    } catch (error: any) {
      toast(error?.message || '操作失败', 'error');
    } finally {
      setResolvingId(null);
    }
  };

  if (feed.loading && !data) {
    return <div className="admin-page"><AdminPageHeader kicker="SECURITY & OPS" title="运维安全" subtitle="正在读取安全巡检与看门狗状态…" /><LoadingBlock label="正在读取运维数据…" minHeight={360} /></div>;
  }
  if (feed.error && !data) {
    return <div className="admin-page"><AdminPageHeader kicker="SECURITY & OPS" title="运维安全" /><ErrorBlock message={feed.error} onRetry={feed.reload} /></div>;
  }
  if (!data) return null;

  const report = data.latestReport;
  const watchdog = data.watchdog;
  const metrics = watchdog?.metrics || {};
  const findings = report?.findings || [];
  const alertOpen = data.openAlerts || [];
  const scheduleJobs = ['backup', 'audit', 'report'].map((key) => data.jobs?.[key]).filter(Boolean);
  const latestNotificationKinds = data.notifications || [];

  return (
    <div className="admin-page ops-page">
      <AdminPageHeader kicker="SECURITY & OPS" title="运维安全" subtitle="AI 店长每日执行安全巡检并反馈；实时看门狗持续关注内存、磁盘、延迟与错误率，异常时主动预警并通知老板。">
        <button type="button" className="btn btn-ghost" onClick={() => feed.reload()} disabled={feed.loading}>{feed.loading ? <Spinner size={15} /> : <RefreshCw size={15} />} 刷新</button>
        <button type="button" className="btn btn-primary" disabled={auditing} onClick={runAudit}>{auditing ? <Spinner light size={16} /> : <Play size={16} />} {auditing ? '巡检中，请稍候…' : '立即安全巡检'}</button>
      </AdminPageHeader>

      <div className="ops-top-grid">
        <section className="panel score-card">
          <div className="score-card__bg" aria-hidden="true" />
          <div className="score-card__head">
            <div><p className="panel-kicker panel-kicker--light">SECURITY SCORE</p><h2>最近一次安全巡检</h2></div>
            <span className={`severity-chip severity-chip--${report?.severity || 'unknown'}`}>{report ? severityLabel(report.severity) : '尚无报告'}</span>
          </div>
          <div className="score-card__main">
            <ScoreRing score={report?.score ?? 0} severity={report?.severity || 'healthy'} size={148} />
            <div className="score-card__copy">
              <strong>{report ? `${report.score} / 100` : '尚未执行巡检'}</strong>
              <p>{report?.summary || '点击右上角「立即安全巡检」，生成第一份安全体检报告。'}</p>
              <div className="score-card__meta">
                <span><Clock3 size={13} /> {report ? `${fmtDateTime(report.createdAt)} · ${timeAgo(report.createdAt)}` : '—'}</span>
                <span><Radio size={13} /> 触发来源：{report?.triggerSource === 'schedule' ? '每日定时巡检' : report?.triggerSource === 'manual' ? '管理员手动触发' : report?.triggerSource === 'bot' ? 'Bot 指令触发' : report?.triggerSource === 'startup' ? '启动时自动检查' : report?.triggerSource === 'test' ? '测试' : report?.triggerSource || '—'}</span>
              </div>
            </div>
          </div>
          <div className="score-card__findings">
            {findings.length ? findings.slice(0, 4).map((f: SecurityCheck) => (
              <span className={`finding-chip finding-chip--${f.severity}`} key={f.id}><i /> {f.title}</span>
            )) : <span className="finding-chip finding-chip--ok"><CheckCircle2 size={13} /> 未发现需要处理的风险项</span>}
            {findings.length > 4 ? <span className="finding-more">等 {findings.length} 项</span> : null}
          </div>
        </section>

        <section className="panel watchdog-card">
          <div className="panel-head">
            <div><p className="panel-kicker">REAL-TIME WATCHDOG</p><h2><Activity size={18} /> 实时看门狗</h2></div>
            <WatchdogStatusPill status={watchdog?.status || 'unknown'} running={Boolean(watchdog?.running)} />
          </div>
          <div className="watchdog-metrics">
            <div className="watchdog-metric">
              <span className="watchdog-metric__icon"><MemoryStick size={17} /></span>
              <div><span>堆内存使用率</span><strong>{metrics.heapUsedPct ?? '—'}<small>%</small></strong><em>预警 {watchdog?.thresholds?.heapWarnPct}% / 严重 {watchdog?.thresholds?.heapCriticalPct}%</em></div>
            </div>
            <div className="watchdog-metric">
              <span className="watchdog-metric__icon"><Cpu size={17} /></span>
              <div><span>常驻内存（RSS）</span><strong>{metrics.rssMb ?? '—'}<small> MB</small></strong><em>占系统 {metrics.rssPct ?? '—'}% · 阈值 {watchdog?.thresholds?.rssWarnPct}%</em></div>
            </div>
            <div className="watchdog-metric">
              <span className="watchdog-metric__icon"><HardDrive size={17} /></span>
              <div><span>磁盘使用率</span><strong>{metrics.diskUsedPct ?? '—'}<small>%</small></strong><em>预警 {watchdog?.thresholds?.diskWarnPct}% / 严重 {watchdog?.thresholds?.diskCriticalPct}%</em></div>
            </div>
            <div className="watchdog-metric">
              <span className="watchdog-metric__icon"><Activity size={17} /></span>
              <div><span>事件循环延迟</span><strong>{watchdog?.eventLoopLagMs ?? 0}<small> ms</small></strong><em>预警 {watchdog?.thresholds?.eventLoopWarnMs}ms / 严重 {watchdog?.thresholds?.eventLoopCriticalMs}ms</em></div>
            </div>
            <div className="watchdog-metric">
              <span className="watchdog-metric__icon"><Database size={17} /></span>
              <div><span>数据库健康</span><strong>{metrics.dbOk === false ? '异常' : '正常'}</strong><em>5xx 累计 {metrics.requests?.errors5xx ?? 0} 次 · 请求 {metrics.requests?.total ?? 0} 个</em></div>
            </div>
            <div className="watchdog-metric">
              <span className="watchdog-metric__icon"><CalendarClock size={17} /></span>
              <div><span>巡检节奏</span><strong>{Math.round((watchdog?.intervalMs || 15000) / 1000)}<small> 秒/次</small></strong><em>连续 {watchdog?.consecutiveRequired ?? 2} 次超阈值才告警 · 冷却 {Math.round((watchdog?.cooldownMs || 900000) / 60000)} 分钟</em></div>
            </div>
          </div>
          {watchdog?.violations?.length ? (
            <div className="watchdog-violations">
              {watchdog.violations.map((v) => <p key={v.rule}><AlertTriangle size={14} /> <strong>{v.title}</strong>：{v.detail}</p>)}
            </div>
          ) : null}
          <div className="watchdog-foot"><span><Clock3 size={13} /> 上次检查：{watchdog?.lastCheckAt ? `${fmtClock(watchdog.lastCheckAt)} · ${timeAgo(watchdog.lastCheckAt)}` : '尚未检查'}</span><span><Radio size={13} /> 每 8 秒自动刷新 · 页面不可见时暂停</span></div>
        </section>
      </div>

      <div className="ops-grid">
        <section className="panel ops-checks-panel">
          <div className="panel-head">
            <div><p className="panel-kicker">AUDIT CHECKLIST</p><h2><ListChecks size={18} /> 安全体检项</h2></div>
            <span className="panel-meta">{report?.checks?.length || 0} 项检查 · 深度巡检包含依赖漏洞审计</span>
          </div>
          {report?.checks?.length ? (
            <div className="ops-checks">
              {report.checks.map((check: SecurityCheck) => {
                const Icon = CHECK_ICON[check.status] || Info;
                return (
                  <div className={`ops-check ops-check--${check.status}`} key={check.id}>
                    <span className="ops-check__icon"><Icon size={17} /></span>
                    <div className="ops-check__body">
                      <div><strong>{check.title}</strong><span className={`severity-chip severity-chip--${check.severity}`}>{check.status === 'pass' ? '通过' : severityLabel(check.severity)}</span></div>
                      <p>{check.detail}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : <div className="panel-empty">还没有巡检报告。点击「立即安全巡检」生成第一份报告。</div>}
        </section>

        <div className="ops-side">
          <section className="panel alerts-panel">
            <div className="panel-head">
              <div><p className="panel-kicker">ALERTS</p><h2><BellRing size={18} /> 告警中心</h2></div>
              <span className={`admin-chip ${alertOpen.length ? 'admin-chip--warm' : 'admin-chip--green'}`}>{alertOpen.length ? `${alertOpen.length} 条待处理` : '全部已处理'}</span>
            </div>
            {alertOpen.length ? (
              <div className="alert-list">
                {alertOpen.map((alert) => (
                  <div className={`alert-card alert-card--${alert.severity}`} key={alert.id}>
                    <div className="alert-card__head">
                      <span className={`severity-chip severity-chip--${alert.severity}`}>{severityLabel(alert.severity)}</span>
                      <strong>{alert.title}</strong>
                      <em>#{alert.id} · {timeAgo(alert.createdAt)}</em>
                    </div>
                    <p>{alert.detail}</p>
                    <div className="alert-card__foot">
                      <span>来源：{alert.source === 'watchdog' ? '实时看门狗' : '安全巡检'}</span>
                      <button type="button" className="btn btn-ghost btn-sm" disabled={resolvingId === alert.id} onClick={() => resolveAlert(alert)}>{resolvingId === alert.id ? <Spinner size={14} /> : <CheckCircle2 size={14} />} 标记已处理</button>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="ops-all-clear"><CheckCircle2 size={28} /><div><strong>太棒了，当前没有未处理的告警</strong><p>看门狗会持续守夜，发现异常会第一时间通知老板微信。</p></div></div>
            )}
            {data.alerts?.some((a) => a.status === 'resolved') ? (
              <details className="resolved-alerts">
                <summary>查看已处理告警（{data.alerts.filter((a) => a.status === 'resolved').length}）</summary>
                {data.alerts.filter((a) => a.status === 'resolved').slice(0, 6).map((a) => (
                  <div className="resolved-row" key={a.id}><CheckCircle2 size={13} /><span>#{a.id} {a.title}</span><em>{a.resolvedAt ? timeAgo(a.resolvedAt) : '已处理'}</em></div>
                ))}
              </details>
            ) : null}
          </section>

          <section className="panel schedule-panel">
            <div className="panel-head"><div><p className="panel-kicker">AUTOMATION</p><h2><CalendarClock size={18} /> 每日自动化</h2></div><div className="ops-panel-actions"><span className="panel-meta">时区 Asia/Shanghai</span><Link to="/admin/settings?group=ops" className="text-link">配置定时任务 <ChevronRight size={14} /></Link></div></div>
            <div className="schedule-list">
              {scheduleJobs.map((job) => (
                <div className="schedule-row" key={job.key}>
                  <span className="schedule-row__icon">{job.key === 'backup' ? <Database size={17} /> : job.key === 'audit' ? <ShieldCheck size={17} /> : <Send size={17} />}</span>
                  <div><strong>{job.label}</strong><em>每天 {job.time} · 下次 {job.nextRunAtShanghai || '待调度'}</em></div>
                  <span className={`schedule-state schedule-state--${job.lastStatus || 'idle'}`}>{job.lastStatus === 'succeeded' ? '上次成功' : job.lastStatus === 'failed' ? '上次失败' : '等待执行'}</span>
                </div>
              ))}
            </div>
            <button type="button" className="btn btn-ghost btn-block" disabled={sending} onClick={sendReport}>{sending ? <Spinner size={15} /> : <Send size={15} />} 立即生成并推送 AI 经营日报</button>
            <p className="muted-text">每日备份、安全巡检、AI 日报的执行时间，以及看门狗阈值与通知设置，都在 <Link to="/admin/settings?group=ops" className="text-link">系统设置 → 运维、定时与看门狗</Link> 中配置，保存后立即生效。</p>
            {data.jobs?.report?.lastError ? <p className="form-error">日报任务错误：{data.jobs.report.lastError}</p> : null}
          </section>
        </div>
      </div>

      <div className="ops-bottom-grid">
        <section className="panel backup-panel">
          <div className="panel-head"><div><p className="panel-kicker">BACKUPS</p><h2><Database size={18} /> 数据备份</h2></div><button type="button" className="btn btn-primary btn-sm" disabled={backingUp} onClick={runBackup}>{backingUp ? <Spinner light size={14} /> : <Database size={14} />} 立即备份</button></div>
          {data.backup ? (
            <div className="backup-info">
              <div className="backup-info__icon"><Database size={24} /></div>
              <div><strong>{data.backup.name}</strong><span>最近备份时间：{fmtDateTime(new Date(data.backup.mtime).toISOString())}（{timeAgo(new Date(data.backup.mtime).toISOString())}）</span><span>备份大小：{(data.backup.size / 1024).toFixed(1)} KB · 自动保留最近 14 份，每日 {data.jobs?.backup?.time || '03:30'} 自动备份</span></div>
            </div>
          ) : <div className="panel-empty panel-empty--sm">还没有备份记录。点击「立即备份」创建第一份数据库快照。</div>}
          <p className="muted-text">备份保存在 <code>data/backups/</code>，使用 SQLite 在线备份 API，不阻塞正常读写；上线后建议同步到异地存储。</p>
        </section>

        <section className="panel notify-log-panel">
          <div className="panel-head"><div><p className="panel-kicker">MESSAGE LOG</p><h2><BellRing size={18} /> 通知记录</h2></div><button type="button" className="btn btn-ghost btn-sm" disabled={testing} onClick={testNotify}>{testing ? <Spinner size={14} /> : <BellRing size={14} />} 发送测试通知</button></div>
          <div className="notify-log-list">
            {latestNotificationKinds.slice(0, 6).map((n) => (
              <div className="notify-log-row" key={n.id}>
                <span className={`notify-pill notify-pill--${n.status}`}>{n.status === 'sent' ? '已发送' : n.status === 'failed' ? '失败' : n.status === 'pending' ? '待处理' : n.status === 'delivered' ? '已送达' : '已留存'}</span>
                <div><strong>{n.title}</strong><em>{n.channel === 'simulated' ? '消息中心（simulated）' : n.channel} · {timeAgo(n.createdAt)}</em></div>
              </div>
            ))}
            {!latestNotificationKinds.length ? <p className="muted-text">暂无通知记录。</p> : null}
          </div>
        </section>

        <section className="panel external-watchdog-panel">
          <div className="panel-head"><div><p className="panel-kicker">FAIL-SAFE</p><h2><Terminal size={18} /> 进程外看门狗</h2></div></div>
          <p>{data.externalWatchdog?.description || '独立于 Node 进程的外部看门狗脚本，健康检查失败时通过通知通道告警并尝试重启服务。'}</p>
          <pre><code>{`HEALTH_URL=http://127.0.0.1:8787/api/health \\
RESTART_CMD="systemctl restart xingji-mall" \\
ALERT_WEBHOOK="你的通知地址" \\
bash ${data.externalWatchdog?.script || 'deploy/scripts/external-watchdog.sh'}`}</code></pre>
          <p className="muted-text">进程内看门狗负责内存、磁盘、延迟等指标；进程外看门狗负责服务进程挂掉、端口不可达等极端情况。二者互补，部署方式见 docs/DEPLOYMENT.md。</p>
        </section>
      </div>
    </div>
  );
}
