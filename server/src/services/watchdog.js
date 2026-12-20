import { config } from '../config.js';
import { getDb } from '../db.js';
import { nowIso } from '../utils/time.js';
import { collectSystemMetrics } from './system.js';
import { notifyOwner } from './notifier.js';

const SEVERITY_RANK = { warning: 1, critical: 2 };

export function buildThresholds(overrides = {}) {
  return {
    heapWarnPct: 88, heapCriticalPct: 96,
    rssWarnPct: 88, rssCriticalPct: 96,
    diskWarnPct: 85, diskCriticalPct: 93,
    eventLoopWarnMs: 300, eventLoopCriticalMs: 1000,
    ...overrides,
  };
}

/** 纯函数：把实时指标映射为违规列表，便于单测与审计。 */
export function evaluateWatchdogMetrics(metrics, thresholds = buildThresholds()) {
  const violations = [];
  const push = (rule, severity, title, value, threshold, detail) => {
    violations.push({ rule, severity, title, value, threshold, detail });
  };
  const heap = Number(metrics.heapUsedPct) || 0;
  if (heap > thresholds.heapCriticalPct) push('heap', 'critical', '堆内存使用率过高', heap, thresholds.heapCriticalPct, `堆内存使用率 ${heap}%，超过严重阈值 ${thresholds.heapCriticalPct}%，服务可能随时 OOM。建议立即检查内存泄漏、重启进程或扩容。`);
  else if (heap > thresholds.heapWarnPct) push('heap', 'warning', '堆内存使用率偏高', heap, thresholds.heapWarnPct, `堆内存使用率 ${heap}%，超过预警阈值 ${thresholds.heapWarnPct}%。请关注内存趋势，排查异常缓存或长任务。`);
  const rss = Number(metrics.rssPct) || 0;
  if (rss > thresholds.rssCriticalPct) push('rss', 'critical', '常驻内存占用过高', rss, thresholds.rssCriticalPct, `常驻内存占系统内存 ${rss}%，超过严重阈值 ${thresholds.rssCriticalPct}%。建议检查进程占用并考虑重启或扩容。`);
  else if (rss > thresholds.rssWarnPct) push('rss', 'warning', '常驻内存占用偏高', rss, thresholds.rssWarnPct, `常驻内存占系统内存 ${rss}%，超过预警阈值 ${thresholds.rssWarnPct}%。`);
  if (metrics.diskUsedPct !== null && metrics.diskUsedPct !== undefined) {
    const disk = Number(metrics.diskUsedPct) || 0;
    if (disk > thresholds.diskCriticalPct) push('disk', 'critical', '磁盘空间即将耗尽', disk, thresholds.diskCriticalPct, `磁盘使用率 ${disk}%，超过严重阈值 ${thresholds.diskCriticalPct}%。请立即清理日志/旧备份或扩容磁盘，避免数据库写入失败。`);
    else if (disk > thresholds.diskWarnPct) push('disk', 'warning', '磁盘使用率偏高', disk, thresholds.diskWarnPct, `磁盘使用率 ${disk}%，超过预警阈值 ${thresholds.diskWarnPct}%。建议检查日志与备份占用。`);
  }
  const lag = Number(metrics.eventLoopLagMs) || 0;
  if (lag > thresholds.eventLoopCriticalMs) push('event_loop', 'critical', '事件循环严重阻塞', lag, thresholds.eventLoopCriticalMs, `事件循环延迟 ${lag}ms，超过严重阈值 ${thresholds.eventLoopCriticalMs}ms，接口响应可能明显变慢。请排查同步计算或阻塞 IO。`);
  else if (lag > thresholds.eventLoopWarnMs) push('event_loop', 'warning', '事件循环延迟偏高', lag, thresholds.eventLoopWarnMs, `事件循环延迟 ${lag}ms，超过预警阈值 ${thresholds.eventLoopWarnMs}ms。请关注 CPU 与同步任务。`);
  if (metrics.dbOk === false) push('database', 'critical', '数据库连接异常', 0, 1, '数据库健康检查失败，商城读写可能不可用。请立即检查磁盘、进程与数据库文件。');
  const windowTotal = Number(metrics.requests?.windowTotal) || 0;
  const errorRate = Number(metrics.requests?.recentErrorRate5xx) || 0;
  if (windowTotal >= 20 && errorRate > 0.2) {
    push('error_rate', 'critical', '5xx 错误率异常', Number((errorRate * 100).toFixed(1)), 20, `最近窗口 5xx 错误率 ${(errorRate * 100).toFixed(1)}%（${windowTotal} 个请求），超过 20% 严重阈值。请检查服务日志与依赖状态。`);
  }
  return violations;
}

export class Watchdog {
  constructor(options = {}) {
    this.thresholds = buildThresholds({ ...config.watchdog, ...(options.thresholds || {}) });
    this.intervalMs = options.intervalMs || config.watchdog.intervalMs;
    this.consecutiveRequired = options.consecutiveRequired || config.watchdog.consecutive;
    this.cooldownMs = options.cooldownMs || config.watchdog.cooldownMs;
    this.metricsProvider = options.metricsProvider || null;
    this.notifier = options.notifier || { notifyOwner };
    this.clock = options.clock || (() => Date.now());
    this.timer = null;
    this.startedAt = null;
    this.lastTickAt = null;
    this.lastCheckAt = null;
    this.eventLoopLagMs = 0;
    this.metrics = null;
    this.consecutive = new Map();
    this.openAlerts = new Map();
    this.lastResult = null;
    this.tickInProgress = false;
  }

  start() {
    if (this.timer) return;
    this.hydrateOpenAlertsFromDb();
    this.startedAt = nowIso();
    this.timer = setInterval(() => { this.tick().catch(() => {}); }, this.intervalMs);
    if (typeof this.timer.unref === 'function') this.timer.unref();
    this.tick().catch(() => {});
  }

  /** 服务重启后从数据库恢复仍在 open 的看门狗告警，避免旧告警永不自动恢复/重复创建。 */
  hydrateOpenAlertsFromDb() {
    try {
      const rows = getDb().prepare("SELECT id, rule_key, severity FROM alerts WHERE source = 'watchdog' AND status = 'open'").all();
      const now = this.clock();
      for (const row of rows) {
        if (row.rule_key && row.rule_key.startsWith('watchdog:')) {
          this.openAlerts.set(row.rule_key, { alertId: row.id, severity: row.severity, lastNotifiedAt: now });
        }
      }
    } catch { /* DB 尚未初始化时忽略；首次 tick 仍正常创建告警 */ }
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.startedAt = null;
  }

  /**
   * 后台「系统设置」修改看门狗阈值/间隔/连续次数/冷却时间后热应用。
   * 是否启用由调度器根据 config.watchdog.enabled 调用 start/stop 控制。
   */
  applyConfig() {
    const wasRunning = Boolean(this.timer);
    this.thresholds = buildThresholds({ ...config.watchdog });
    this.intervalMs = config.watchdog.intervalMs;
    this.consecutiveRequired = config.watchdog.consecutive;
    this.cooldownMs = config.watchdog.cooldownMs;
    if (wasRunning) {
      clearInterval(this.timer);
      this.timer = setInterval(() => { this.tick().catch(() => {}); }, this.intervalMs);
      if (typeof this.timer.unref === 'function') this.timer.unref();
    }
  }

  async getMetrics() {
    if (this.metricsProvider) return this.metricsProvider();
    const base = await collectSystemMetrics();
    return { ...base, eventLoopLagMs: this.eventLoopLagMs };
  }

  async raiseOrUpdateAlert(violation, metrics, { sendNotification = true } = {}) {
    const db = getDb();
    const ruleKey = `watchdog:${violation.rule}`;
    const existing = this.openAlerts.get(ruleKey);
    const now = this.clock();
    const nowText = new Date(now).toISOString();
    let alertId = existing?.alertId || null;
    let escalated = false;
    let reminded = false;

    if (!alertId) {
      const inserted = db.prepare(`
        INSERT INTO alerts (severity, rule_key, title, detail, source, status, created_at)
        VALUES (?, ?, ?, ?, 'watchdog', 'open', ?)
      `).run(violation.severity, ruleKey, `看门狗预警：${violation.title}`, violation.detail, nowText);
      alertId = Number(inserted.lastInsertRowid);
      this.openAlerts.set(ruleKey, { alertId, severity: violation.severity, lastNotifiedAt: now });
    } else if (SEVERITY_RANK[violation.severity] > SEVERITY_RANK[existing.severity]) {
      db.prepare('UPDATE alerts SET severity = ?, title = ?, detail = ? WHERE id = ?')
        .run(violation.severity, `看门狗预警：${violation.title}`, violation.detail, alertId);
      existing.severity = violation.severity;
      existing.lastNotifiedAt = now;
      escalated = true;
    } else if (now - (existing.lastNotifiedAt || 0) >= this.cooldownMs) {
      existing.lastNotifiedAt = now;
      reminded = true;
    }

    if (sendNotification && (!existing || escalated || reminded || !existing.lastNotifiedAt)) {
      // 首次创建、级别升级或冷却期满时通知老板；同一告警不会在冷却期内重复轰炸。
      if (!existing || escalated || reminded) {
        try {
          await this.notifier.notifyOwner({
            kind: 'watchdog_alert',
            title: `【看门狗${violation.severity === 'critical' ? '严重' : ''}预警】${violation.title}`,
            content: `${violation.detail}\n\n当前值：${violation.value} / 阈值：${violation.threshold}\n检测时间：${nowText}\n\n回复「服务器状态」可查看实时指标，「安全巡检」可查看完整安全报告。`,
          });
        } catch { /* 通知失败不应影响看门狗主循环，通知表会记录 failed */ }
        if (existing && !escalated && !reminded) existing.lastNotifiedAt = now;
      }
    }
    return { alertId, ruleKey, severity: violation.severity, escalated, reminded };
  }

  async tick() {
    if (this.tickInProgress) return this.lastResult;
    this.tickInProgress = true;
    try {
      const now = this.clock();
      if (this.lastTickAt !== null) {
        const drift = now - this.lastTickAt - this.intervalMs;
        // 只把「本应按时触发却迟到」的间隔记为事件循环延迟；手动调用或长暂停不误报。
        if (drift > 0 && drift < Math.max(5000, this.intervalMs * 4)) {
          this.eventLoopLagMs = Number((this.eventLoopLagMs * 0.5 + drift * 0.5).toFixed(1));
        } else if (drift <= 0) {
          this.eventLoopLagMs = Number((this.eventLoopLagMs * 0.7).toFixed(1));
        }
      }
      this.lastTickAt = now;
      const metrics = await this.getMetrics();
      this.metrics = metrics;
      this.lastCheckAt = nowIso();
      const violations = evaluateWatchdogMetrics(metrics, this.thresholds);
      const violationRules = new Set(violations.map((v) => v.rule));

      for (const violation of violations) {
        const count = (this.consecutive.get(violation.rule) || 0) + 1;
        this.consecutive.set(violation.rule, count);
        if (count >= this.consecutiveRequired) {
          await this.raiseOrUpdateAlert(violation, metrics);
        }
      }
      // 恢复：连续未触发规则达到条件后自动关闭告警并通知已恢复。
      for (const [rule, count] of [...this.consecutive.entries()]) {
        if (!violationRules.has(rule)) this.consecutive.set(rule, 0);
        else if (count === 0) this.consecutive.delete(rule);
      }
      for (const [ruleKey, info] of [...this.openAlerts.entries()]) {
        const rule = ruleKey.replace('watchdog:', '');
        if ((this.consecutive.get(rule) || 0) === 0) {
          try {
            getDb().prepare("UPDATE alerts SET status = 'resolved', resolved_at = ? WHERE id = ? AND status = 'open'").run(nowIso(), info.alertId);
            this.openAlerts.delete(ruleKey);
            await this.notifier.notifyOwner({
              kind: 'watchdog_recovery',
              title: `【看门狗恢复通知】${ruleLabels[rule] || rule} 已恢复正常`,
              content: `检测时间：${nowIso()}\n相关指标已回落到安全阈值内，告警已自动关闭。`,
            }).catch(() => {});
          } catch { /* ignore */ }
        }
      }

      const critical = violations.some((v) => v.severity === 'critical');
      const status = critical ? 'critical' : violations.length ? 'warning' : 'healthy';
      this.lastResult = { status, violations, checkedAt: nowIso() };
      return this.lastResult;
    } finally {
      this.tickInProgress = false;
    }
  }

  snapshot() {
    const openAlerts = [...this.openAlerts.entries()].map(([ruleKey, info]) => ({ ruleKey, ...info }));
    return {
      running: Boolean(this.timer),
      status: this.lastResult?.status || 'unknown',
      startedAt: this.startedAt,
      lastCheckAt: this.lastCheckAt,
      intervalMs: this.intervalMs,
      eventLoopLagMs: this.eventLoopLagMs,
      consecutiveRequired: this.consecutiveRequired,
      cooldownMs: this.cooldownMs,
      thresholds: {
        heapWarnPct: this.thresholds.heapWarnPct, heapCriticalPct: this.thresholds.heapCriticalPct,
        rssWarnPct: this.thresholds.rssWarnPct, rssCriticalPct: this.thresholds.rssCriticalPct,
        diskWarnPct: this.thresholds.diskWarnPct, diskCriticalPct: this.thresholds.diskCriticalPct,
        eventLoopWarnMs: this.thresholds.eventLoopWarnMs, eventLoopCriticalMs: this.thresholds.eventLoopCriticalMs,
      },
      metrics: this.metrics,
      violations: this.lastResult?.violations || [],
      openAlerts,
    };
  }
}

const ruleLabels = {
  heap: '堆内存', rss: '常驻内存', disk: '磁盘空间',
  event_loop: '事件循环延迟', database: '数据库连接', error_rate: 'HTTP 5xx 错误率',
};

const watchdog = new Watchdog();

export default watchdog;
