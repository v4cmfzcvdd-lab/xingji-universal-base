import { config } from '../config.js';
import { backupDatabase, latestBackup } from '../db.js';
import { nextDailyRun, nowIso } from '../utils/time.js';
import { notifyOwner } from './notifier.js';
import { latestSecurityReport, runSecurityAudit, securityReportText } from './ops.js';
import { generateDailyReport } from './reports.js';
import watchdog from './watchdog.js';

const jobs = {
  backup: { label: '每日数据库备份', time: { hour: config.ops.backupHour, minute: config.ops.backupMinute }, nextRun: null, lastRunAt: null, lastStatus: null, lastError: null, timer: null, handler: null },
  audit: { label: '每日安全巡检', time: { hour: config.ops.auditHour, minute: config.ops.auditMinute }, nextRun: null, lastRunAt: null, lastStatus: null, lastError: null, timer: null, handler: null },
  report: { label: 'AI 经营日报', time: { hour: config.ops.reportHour, minute: config.ops.reportMinute }, nextRun: null, lastRunAt: null, lastStatus: null, lastError: null, timer: null, handler: null },
};
let started = false;

function syncJobsFromConfig() {
  jobs.backup.time = { hour: config.ops.backupHour, minute: config.ops.backupMinute };
  jobs.audit.time = { hour: config.ops.auditHour, minute: config.ops.auditMinute };
  jobs.report.time = { hour: config.ops.reportHour, minute: config.ops.reportMinute };
}

function scheduleJob(key) {
  const job = jobs[key];
  if (job.timer) clearTimeout(job.timer);
  const next = nextDailyRun(job.time, new Date());
  job.nextRun = next.toISOString();
  const delay = Math.max(1000, next.getTime() - Date.now());
  job.timer = setTimeout(async () => {
    try {
      job.lastError = null;
      const summary = await job.handler();
      job.lastRunAt = nowIso();
      job.lastStatus = 'succeeded';
      job.lastSummary = summary;
    } catch (error) {
      job.lastRunAt = nowIso();
      job.lastStatus = 'failed';
      job.lastError = error.message;
    } finally {
      if (started) scheduleJob(key);
    }
  }, delay);
  if (typeof job.timer.unref === 'function') job.timer.unref();
}

async function runDailyBackup() {
  const result = await backupDatabase('daily');
  if (!result.ok) throw new Error(result.error || '备份失败');
  return { filename: result.filename, size: result.size };
}

async function runDailyAudit() {
  const report = await runSecurityAudit({ deep: true, triggerSource: 'schedule' });
  if (['critical', 'high'].includes(report.severity)) {
    await notifyOwner({
      kind: 'security_alert',
      title: `【安全巡检提醒】评分 ${report.score} 分，发现${report.severity === 'critical' ? '严重' : '高风险'}项`,
      content: `${report.summary}\n\n可在后台「运维安全」查看完整报告并处理；回复「安全巡检」可随时复查。`,
    });
  }
  return { reportId: report.id, score: report.score, severity: report.severity };
}

async function runDailyReport() {
  const report = generateDailyReport();
  await notifyOwner({ kind: 'daily_report', title: report.title, content: report.content });
  const security = latestSecurityReport();
  return { title: report.title, content: report.content, securityScore: security?.score ?? null, securitySummary: security?.summary || '' };
}

const handlers = {
  backup: runDailyBackup,
  audit: runDailyAudit,
  report: runDailyReport,
};

async function startupTasks() {
  try {
    if (!latestBackup()) await backupDatabase('startup');
    if (!latestSecurityReport()) {
      await runSecurityAudit({ deep: false, triggerSource: 'startup' });
    }
  } catch { /* 启动任务不阻断主服务 */ }
}

/**
 * 后台「系统设置」保存后重载定时任务与看门狗配置（时间、阈值、间隔）。
 * 调度器尚未启动（如测试环境）时只同步配置与看门狗快照，不启动定时器。
 */
export function reloadSchedulerSettings() {
  syncJobsFromConfig();
  watchdog.applyConfig();
  if (!started) return;
  if (config.watchdog.enabled) watchdog.start(); else watchdog.stop();
  for (const key of Object.keys(jobs)) {
    jobs[key].handler = handlers[key];
    scheduleJob(key);
  }
}

export function startScheduler() {
  if (started) return;
  syncJobsFromConfig();
  watchdog.applyConfig();
  started = true;
  if (config.watchdog.enabled) watchdog.start();
  for (const key of Object.keys(jobs)) {
    jobs[key].handler = handlers[key];
    scheduleJob(key);
  }
  const timer = setTimeout(() => { startupTasks(); }, 1500);
  if (typeof timer.unref === 'function') timer.unref();
}

export function stopScheduler() {
  started = false;
  watchdog.stop();
  for (const job of Object.values(jobs)) {
    if (job.timer) clearTimeout(job.timer);
    job.timer = null;
    job.nextRun = null;
  }
}

export function schedulerStatus() {
  const safeJobs = Object.fromEntries(Object.entries(jobs).map(([key, job]) => [key, {
    key,
    label: job.label,
    time: `${String(job.time.hour).padStart(2, '0')}:${String(job.time.minute).padStart(2, '0')}`,
    nextRunAt: job.nextRun,
    nextRunAtShanghai: job.nextRun ? new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(job.nextRun)) : null,
    lastRunAt: job.lastRunAt,
    lastStatus: job.lastStatus,
    lastError: job.lastError,
    lastSummary: job.lastSummary ? (
      key === 'report' ? { title: job.lastSummary.title, securityScore: job.lastSummary.securityScore }
        : key === 'audit' ? job.lastSummary : job.lastSummary
    ) : null,
  }]));
  return {
    started,
    timezone: 'Asia/Shanghai',
    jobs: safeJobs,
    watchdogEnabled: config.watchdog.enabled,
    externalWatchdog: {
      script: 'deploy/scripts/external-watchdog.sh',
      description: '独立于 Node 进程的外部看门狗脚本：健康检查失败达到阈值后告警并尝试重启服务。',
    },
    dailyReportNow: generateDailyReportSafe(),
  };
}

function generateDailyReportSafe() {
  try {
    const report = generateDailyReport();
    return { title: report.title, content: report.content, generatedAt: report.generatedAt };
  } catch (error) {
    return { title: '日报生成失败', content: error.message, generatedAt: nowIso() };
  }
}

export function sendReportNow() {
  return runDailyReport();
}

export { runDailyAudit };
