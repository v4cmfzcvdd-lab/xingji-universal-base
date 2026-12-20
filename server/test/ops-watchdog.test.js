import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xingji-ops-test-'));
process.env.NODE_ENV = 'test';
process.env.DATA_DIR = tmpDir;
process.env.JWT_SECRET = 'ops-test-secret-0123456789abcdef';
process.env.OPS_SKIP_DEPENDENCY_AUDIT = 'true';
process.env.SEED_DEMO = 'true';
process.env.DEMO_MODE = 'true';
process.env.WATCHDOG_ENABLED = 'false';
process.env.BOT_WEBHOOK_URL = '';
process.env.WECOM_CORP_ID = '';

const { initDb, getDb, backupDatabase, closeDb } = await import('../src/db.js');
const { seedDatabase } = await import('../src/seed.js');
const {
  buildThresholds, evaluateWatchdogMetrics, Watchdog,
} = await import('../src/services/watchdog.js');
const { runSecurityAudit, presentSecurityReport } = await import('../src/services/ops.js');

initDb();
await seedDatabase();
const db = getDb();

const thresholds = buildThresholds();
const baseMetrics = {
  heapUsedPct: 40, rssPct: 20, diskUsedPct: 40, eventLoopLagMs: 5, dbOk: true,
  requests: { windowTotal: 10, recentErrorRate5xx: 0 },
};

test('watchdog rule evaluation covers healthy, warning and critical thresholds', () => {
  assert.deepEqual(evaluateWatchdogMetrics(baseMetrics, thresholds), []);

  const warn = evaluateWatchdogMetrics({ ...baseMetrics, heapUsedPct: 90, diskUsedPct: 86 }, thresholds);
  assert.ok(warn.some((v) => v.rule === 'heap' && v.severity === 'warning'));
  assert.ok(warn.some((v) => v.rule === 'disk' && v.severity === 'warning'));

  const critical = evaluateWatchdogMetrics({
    ...baseMetrics, heapUsedPct: 97, rssPct: 97, diskUsedPct: 95, eventLoopLagMs: 1500, dbOk: false,
  }, thresholds);
  for (const rule of ['heap', 'rss', 'disk', 'event_loop', 'database']) {
    assert.ok(critical.some((v) => v.rule === rule && v.severity === 'critical'), `missing critical rule ${rule}`);
  }

  const errorRate = evaluateWatchdogMetrics({
    ...baseMetrics, requests: { windowTotal: 30, recentErrorRate5xx: 0.25 },
  }, thresholds);
  assert.ok(errorRate.some((v) => v.rule === 'error_rate' && v.severity === 'critical'));

  // 低流量窗口不应因单次 5xx 触发错误率告警
  const lowTraffic = evaluateWatchdogMetrics({
    ...baseMetrics, requests: { windowTotal: 3, recentErrorRate5xx: 1 },
  }, thresholds);
  assert.equal(lowTraffic.some((v) => v.rule === 'error_rate'), false);
});

test('watchdog persists alert, notifies with cooldown, de-duplicates and auto-recovers', async () => {
  let now = 1_700_000_000_000;
  let current = { ...baseMetrics, heapUsedPct: 91 };
  const sent = [];
  const watchdog = new Watchdog({
    intervalMs: 1000, consecutiveRequired: 2, cooldownMs: 5000,
    thresholds, clock: () => now,
    metricsProvider: async () => current,
    notifier: { notifyOwner: async (payload) => { sent.push(payload); return { id: sent.length, status: 'simulated' }; } },
  });

  // 第 1 次：未达到连续次数，不告警
  await watchdog.tick();
  assert.equal(sent.length, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM alerts WHERE rule_key = 'watchdog:heap'").get().c, 0);

  // 第 2 次：连续 2 次超过阈值 → 告警 + 通知
  now += 1000;
  await watchdog.tick();
  assert.equal(sent.length, 1);
  assert.match(sent[0].title, /看门狗预警/);
  assert.match(sent[0].title, /堆内存/);
  const alert = db.prepare("SELECT * FROM alerts WHERE rule_key = 'watchdog:heap' ORDER BY id DESC LIMIT 1").get();
  assert.equal(alert.status, 'open');
  assert.equal(alert.severity, 'warning');
  assert.equal(alert.source, 'watchdog');
  assert.equal(watchdog.snapshot().status, 'warning');
  assert.equal(watchdog.snapshot().openAlerts.length, 1);

  // 冷却期内继续超阈值：不重复推送
  now += 1000;
  await watchdog.tick();
  assert.equal(sent.length, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM alerts WHERE rule_key = 'watchdog:heap' AND status = 'open'").get().c, 1);

  // 冷却期满：提醒一次
  now += 6000;
  await watchdog.tick();
  assert.equal(sent.length, 2);
  assert.match(sent[1].title, /看门狗预警/);

  // 升级为严重：立即通知并更新告警级别
  current = { ...baseMetrics, heapUsedPct: 98 };
  now += 1000;
  await watchdog.tick();
  assert.equal(sent.length, 3);
  assert.match(sent[2].title, /严重/);
  const escalated = db.prepare("SELECT * FROM alerts WHERE rule_key = 'watchdog:heap' ORDER BY id DESC LIMIT 1").get();
  assert.equal(escalated.severity, 'critical');

  // 指标恢复：自动关闭告警并发送恢复通知
  current = { ...baseMetrics };
  now += 1000;
  await watchdog.tick();
  assert.equal(sent.length, 4);
  assert.match(sent[3].title, /恢复通知/);
  const recovered = db.prepare("SELECT * FROM alerts WHERE rule_key = 'watchdog:heap' ORDER BY id DESC LIMIT 1").get();
  assert.equal(recovered.status, 'resolved');
  assert.ok(recovered.resolved_at);
  assert.equal(watchdog.snapshot().status, 'healthy');
  assert.equal(watchdog.snapshot().openAlerts.length, 0);
});

test('daily security audit scores, persists and auto-manages alerts', async () => {
  // 无备份状态下的巡检应提示备份风险
  const first = await runSecurityAudit({ deep: false, triggerSource: 'test' });
  assert.ok(first.score >= 0 && first.score <= 100);
  assert.equal(first.triggerSource, 'test');
  const firstChecks = Object.fromEntries(first.checks.map((c) => [c.id, c]));
  assert.equal(firstChecks.jwt_secret.status, 'pass');
  assert.equal(firstChecks.admin_password.status, 'warn');
  assert.equal(firstChecks.admin_password.severity, 'high');
  assert.equal(firstChecks.backup.status, 'warn');
  assert.equal(firstChecks.dependencies.status, 'pass');
  assert.match(firstChecks.dependencies.detail, /快速巡检/);
  assert.equal(firstChecks.database.status, 'pass');
  // 高危项生成去重告警
  const adminAlert = db.prepare("SELECT * FROM alerts WHERE rule_key = 'audit:admin_password' AND status = 'open'").get();
  assert.ok(adminAlert);
  assert.equal(adminAlert.severity, 'high');

  // 备份后巡检，备份项通过
  const backup = await backupDatabase('test');
  assert.equal(backup.ok, true);
  const second = await runSecurityAudit({ deep: false, triggerSource: 'test' });
  const secondChecks = Object.fromEntries(second.checks.map((c) => [c.id, c]));
  assert.equal(secondChecks.backup.status, 'pass');
  assert.match(secondChecks.traffic.detail, /累计处理 \d+ 个请求/);
  assert.doesNotMatch(second.summary, /undefined/);

  // 报告持久化且可读
  const row = db.prepare('SELECT * FROM security_reports WHERE id = ?').get(second.id);
  const present = presentSecurityReport(row);
  assert.equal(present.score, second.score);
  assert.ok(Array.isArray(present.checks));
  assert.ok(present.metrics.requests);
  // 重复巡检不应重复创建未处理告警
  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM alerts WHERE rule_key = 'audit:admin_password' AND status = 'open'").get().c, 1);

  // 测试结束关闭数据库（便于清理临时文件）
  closeDb();
});
