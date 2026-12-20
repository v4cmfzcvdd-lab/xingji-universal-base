import fs from 'node:fs';
import path from 'node:path';
import tls from 'node:tls';
import { execFile } from 'node:child_process';
import bcrypt from 'bcryptjs';
import { config, DEFAULT_ADMIN_PASSWORD, DEFAULT_JWT_SECRET, ROOT_DIR } from '../config.js';
import { getDb, latestBackup } from '../db.js';
import { requestMetrics, collectSystemMetrics } from './system.js';
import { hoursAgoIso, nowIso } from '../utils/time.js';
import { yuan } from '../utils/helpers.js';

const SEVERITY_ORDER = { healthy: 0, low: 1, medium: 2, high: 3, critical: 4 };
const LEVELS = ['critical', 'high', 'medium', 'low'];

function checkTlsExpiry(hostname, timeoutMs = 6000) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const socket = tls.connect({
      host: hostname, port: 443, servername: hostname, rejectUnauthorized: false,
    }, () => {
      if (settled) return;
      settled = true;
      try {
        const cert = socket.getPeerCertificate();
        const authorized = socket.authorized;
        socket.end();
        const validTo = cert?.valid_to ? new Date(cert.valid_to) : null;
        const daysLeft = validTo ? Math.floor((validTo.getTime() - Date.now()) / 86_400_000) : null;
        resolve({ authorized, daysLeft, validTo: cert?.valid_to || null, issuer: cert?.issuer?.O || cert?.issuer?.CN || '' });
      } catch (error) {
        reject(error);
      }
    });
    socket.setTimeout(timeoutMs, () => {
      if (settled) return;
      settled = true;
      socket.destroy();
      reject(new Error('TLS 检查超时'));
    });
    socket.on('error', (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    });
  });
}

function runNpmAudit() {
  return new Promise((resolve) => {
    execFile('npm', ['audit', '--json', '--omit=dev', '--audit-level=high'], {
      cwd: ROOT_DIR,
      timeout: 45_000,
      maxBuffer: 12 * 1024 * 1024,
      env: {
        ...process.env,
        npm_config_cache: path.join(config.dataDir, '.npm-cache'),
        npm_config_update_notifier: 'false',
        npm_config_fund: 'false',
      },
    }, (error, stdout) => {
      try {
        const parsed = JSON.parse(stdout);
        const v = parsed?.metadata?.vulnerabilities;
        if (!v) return resolve({ ok: false, error: error?.message || 'npm audit 未返回漏洞元数据' });
        resolve({
          ok: true,
          info: v.info || 0, low: v.low || 0, moderate: v.moderate || 0, high: v.high || 0,
          critical: v.critical || 0, total: v.total || 0,
        });
      } catch {
        resolve({ ok: false, error: error?.message?.slice(0, 160) || 'npm audit 执行失败' });
      }
    });
  });
}

function inspectWindowsEnvAcl(envPath) {
  return new Promise((resolve) => {
    execFile('icacls', [envPath], { timeout: 5000, windowsHide: true, maxBuffer: 65536 }, (error, stdout) => {
      if (error) return resolve(null);
      const text = String(stdout || '');
      // 仅当仍存在普通用户/已认证用户等非受信任主体访问 ACL 时才认为有暴露风险。
      const risky = /(AUTHENTICATED USERS|BUILTIN\\USERS|BUILTIN\\GUESTS|EVERYONE|ANONYMOUS LOGON)/i.test(text);
      resolve({ risky, text });
    });
  });
}

async function inspectEnvFilePermission(envPath) {
  if (!fs.existsSync(envPath)) return { status: 'pass', detail: '未使用 .env 文件（通过环境变量注入配置）。' };
  if (process.platform === 'win32') {
    const acl = await inspectWindowsEnvAcl(envPath);
    if (acl) {
      if (!acl.risky) return { status: 'pass', detail: '.env 文件 Windows ACL 仅允许受信任的系统/管理员主体访问。' };
      return { status: 'warn', detail: '.env 文件 Windows ACL 仍允许普通用户或已认证用户访问（例如 Authenticated Users / Users）；建议用 icacls 将其收紧为仅 Administrators 与 SYSTEM 可读写。' };
    }
  }
  try {
    const mode = fs.statSync(envPath).mode & 0o777;
    return (mode & 0o077) !== 0
      ? { status: 'warn', detail: `.env 文件权限为 ${mode.toString(8)}，同机其他用户可能读取密钥；建议执行 chmod 600 .env。` }
      : { status: 'pass', detail: '.env 文件仅当前用户可读写（600）。' };
  } catch { return { status: 'pass', detail: '无法读取 .env 权限。' }; }
}

/**
 * 每日/即时服务器安全巡检。返回持久化后的完整报告。
 */
export async function runSecurityAudit({ deep = true, triggerSource = 'manual' } = {}) {
  const db = getDb();
  const checks = [];
  const add = (id, title, status, severity, detail, data = undefined) => {
    checks.push({ id, title, status, severity, detail, ...(data ? { data } : {}) });
  };

  // 1) 运行环境与资源
  const metrics = await collectSystemMetrics();
  add('runtime', '运行环境', 'pass', 'info', `Node ${metrics.nodeVersion} · ${metrics.platform} · 进程已运行 ${Math.floor(metrics.uptimeSec / 3600)} 小时`, {
    hostname: metrics.hostname, uptimeSec: metrics.uptimeSec, systemUptimeSec: metrics.systemUptimeSec, pid: metrics.pid,
  });
  const capacity = [];
  let capacityFail = false;
  let capacityWarn = false;
  if (metrics.heapUsedPct > 93) { capacity.push(`堆内存使用率 ${metrics.heapUsedPct}%（严重）`); capacityFail = true; }
  else if (metrics.heapUsedPct > 82) { capacity.push(`堆内存使用率 ${metrics.heapUsedPct}%（偏高）`); capacityWarn = true; }
  if (metrics.rssPct > 95) { capacity.push(`常驻内存占系统 ${metrics.rssPct}%（严重）`); capacityFail = true; }
  else if (metrics.rssPct > 86) { capacity.push(`常驻内存占系统 ${metrics.rssPct}%（偏高）`); capacityWarn = true; }
  if (metrics.diskUsedPct !== null) {
    if (metrics.diskUsedPct > 93) { capacity.push(`磁盘使用率 ${metrics.diskUsedPct}%（严重）`); capacityFail = true; }
    else if (metrics.diskUsedPct > 85) { capacity.push(`磁盘使用率 ${metrics.diskUsedPct}%（偏高）`); capacityWarn = true; }
  }
  if (metrics.loadRatio > 2) { capacity.push(`1 分钟负载为 CPU 核数的 ${metrics.loadRatio} 倍`); capacityWarn = true; }
  add('capacity', '资源水位', capacityFail ? 'fail' : capacityWarn ? 'warn' : 'pass', capacityFail ? 'critical' : capacityWarn ? 'medium' : 'info',
    capacity.length ? capacity.join('；') + '。建议检查进程与磁盘占用，必要时扩容或清理。' : `内存、磁盘与负载均在安全区间（堆 ${metrics.heapUsedPct}%，磁盘 ${metrics.diskUsedPct ?? '未知'}%）。`,
    { heapUsedPct: metrics.heapUsedPct, rssPct: metrics.rssPct, diskUsedPct: metrics.diskUsedPct, loadRatio: metrics.loadRatio });

  // 2) 密钥与管理员口令
  const jwtUnsafe = config.jwtSecret === DEFAULT_JWT_SECRET || config.jwtSecret.length < 24;
  add('jwt_secret', '会话签名密钥', jwtUnsafe ? 'fail' : 'pass', jwtUnsafe ? 'critical' : 'info',
    jwtUnsafe ? 'JWT_SECRET 仍为默认值或长度不足 24 位，存在会话伪造风险。请在 .env 中设置强随机密钥并重启服务。' : 'JWT 签名密钥已自定义且长度充足。');
  const admins = db.prepare("SELECT id, username, password_hash FROM users WHERE role IN ('owner','admin') AND password_hash IS NOT NULL").all();
  const defaultAdmins = admins.filter((a) => a.password_hash && bcrypt.compareSync(DEFAULT_ADMIN_PASSWORD, a.password_hash));
  add('admin_password', '管理员口令强度', defaultAdmins.length ? 'warn' : 'pass', defaultAdmins.length ? 'high' : 'info',
    defaultAdmins.length ? `管理员账号（${defaultAdmins.map((a) => a.username).join('、')}）仍在使用公开的演示默认密码，请立即在后台修改。` : '管理员账号均已更换默认口令。');
  add('runtime_environment', '运行环境', config.env !== 'production' ? 'warn' : 'pass', config.env !== 'production' ? 'medium' : 'info',
    config.env !== 'production' ? `NODE_ENV=${config.env}：当前不是生产环境，请确认部署环境变量与演示/测试数据已隔离。` : 'NODE_ENV=production。');
  const envPermission = await inspectEnvFilePermission(path.join(ROOT_DIR, '.env'));
  add('env_exposure', '环境变量文件权限', envPermission.status, 'low', envPermission.detail);

  // 3) 对外传输安全
  let tlsData = null;
  if (!config.publicBaseUrl) {
    add('transport', 'HTTPS 与证书', 'warn', 'medium', '未配置 PUBLIC_BASE_URL，无法检查对外 HTTPS 与证书有效期；上线小程序时微信要求 HTTPS 合法域名。');
  } else {
    const url = new URL(config.publicBaseUrl);
    const localHost = ['127.0.0.1', 'localhost', '::1'].includes(url.hostname);
    if (url.protocol !== 'https:') {
      add('transport', 'HTTPS 与证书', localHost ? 'pass' : 'warn', localHost ? 'info' : 'high',
        localHost ? '当前为本地 HTTP 演示地址，仅限本机访问。' : '对外地址未启用 HTTPS，小程序与支付回调无法通过微信校验。请配置 HTTPS 反向代理。');
    } else {
      try {
        const tlsResult = await checkTlsExpiry(url.hostname);
        tlsData = tlsResult;
        const days = tlsResult.daysLeft;
        if (!tlsResult.authorized) {
          add('transport', 'HTTPS 与证书', 'warn', 'high', `TLS 证书链未通过校验（可能已过期或域名不匹配），剩余天数：${days ?? '未知'}。`, tlsResult);
        } else if (days !== null && days < 7) {
          add('transport', 'HTTPS 与证书', 'fail', 'critical', `HTTPS 证书将在 ${days} 天后过期，请立即续期。`, tlsResult);
        } else if (days !== null && days < 14) {
          add('transport', 'HTTPS 与证书', 'warn', 'high', `HTTPS 证书将在 ${days} 天后过期，请提前续期。`, tlsResult);
        } else {
          add('transport', 'HTTPS 与证书', 'pass', 'info', `HTTPS 证书有效，剩余约 ${days ?? '未知'} 天。`, tlsResult);
        }
      } catch (error) {
        add('transport', 'HTTPS 与证书', 'warn', 'medium', `HTTPS 证书检查失败：${error.message}。请确认域名解析与 443 端口可达。`);
      }
    }
  }

  // 4) 依赖漏洞（深度检查）
  if (deep && !config.ops.skipDependencyAudit) {
    const audit = await runNpmAudit();
    if (!audit.ok) {
      add('dependencies', '依赖漏洞审计', 'warn', 'medium', `npm audit 未能完成：${audit.error}。请在服务器网络可用时手动执行 npm audit。`);
    } else if (audit.critical > 0) {
      add('dependencies', '依赖漏洞审计', 'fail', 'critical', `发现 ${audit.critical} 个严重、${audit.high} 个高危依赖漏洞，请尽快执行 npm audit fix 并回归测试。`, audit);
    } else if (audit.high > 0) {
      add('dependencies', '依赖漏洞审计', 'warn', 'high', `发现 ${audit.high} 个高危依赖漏洞（总计 ${audit.total} 个）。请执行 npm audit fix；涉及破坏性升级时先评估再升级。`, audit);
    } else {
      add('dependencies', '依赖漏洞审计', 'pass', 'info', `生产依赖未发现高危漏洞（总计 ${audit.total} 个，其中中危 ${audit.moderate} / 低危 ${audit.low}）。`, audit);
    }
  } else {
    add('dependencies', '依赖漏洞审计', 'pass', 'info', deep ? '已按配置跳过依赖漏洞审计。' : '快速巡检不执行 npm audit，每日巡检会执行深度检查。');
  }

  // 5) 备份与数据完整性
  const backup = latestBackup();
  if (!backup) {
    add('backup', '数据备份', 'warn', 'high', '尚未发现任何数据库备份。请启用每日自动备份，并定期演练恢复流程。');
  } else {
    const ageHours = Number(((Date.now() - backup.mtime) / 3_600_000).toFixed(1));
    add('backup', '数据备份', ageHours > 48 ? 'warn' : 'pass', ageHours > 48 ? 'high' : 'info',
      ageHours > 48 ? `最近一次备份已是 ${ageHours} 小时前（${backup.name}），建议检查备份任务。` : `最近备份为 ${backup.name}，${ageHours} 小时前，大小 ${(backup.size / 1024).toFixed(1)} KB。`,
      { filename: backup.name, ageHours, size: backup.size });
  }
  let integrity = 'unknown';
  try {
    const result = db.pragma('quick_check');
    const first = Array.isArray(result) ? result[0] : result;
    integrity = first?.quick_check || first?.integrity_check || 'unknown';
  } catch (error) {
    integrity = `error: ${error.message}`;
  }
  add('database', '数据库完整性', integrity === 'ok' ? 'pass' : 'fail', integrity === 'ok' ? 'info' : 'critical',
    integrity === 'ok' ? `SQLite quick_check 通过，数据库大小 ${metrics.dbSizeMb} MB。` : `数据库完整性检查异常：${integrity}`);

  // 6) 访问与告警态势
  const failedLogins = db.prepare("SELECT COUNT(*) AS count FROM audit_log WHERE action = 'login_failed' AND created_at >= ?").get(hoursAgoIso(24)).count;
  add('access', '后台访问异常', failedLogins > 20 ? 'fail' : failedLogins > 5 ? 'warn' : 'pass',
    failedLogins > 20 ? 'critical' : failedLogins > 5 ? 'medium' : 'info',
    failedLogins > 0 ? `过去 24 小时有 ${failedLogins} 次管理员登录失败${failedLogins > 20 ? '，可能存在暴力破解尝试，请检查来源 IP 并考虑限制访问。' : '，请留意是否为异常来源。'}` : '过去 24 小时未发现管理员登录失败记录。');
  const openAlerts = db.prepare("SELECT COUNT(*) AS count FROM alerts WHERE status = 'open' AND severity IN ('critical','high') AND (rule_key IS NULL OR rule_key NOT LIKE 'audit:%')").get().count;
  add('alerts', '未处理安全告警', openAlerts > 0 ? 'warn' : 'pass', openAlerts > 0 ? 'high' : 'info',
    openAlerts > 0 ? `仍有 ${openAlerts} 条看门狗高危/严重告警未处理，请在「运维安全」中查看并标记处理。` : '没有未处理的看门狗高危安全告警。');
  const metricsSnapshot = requestMetrics.snapshot();
  add('traffic', '服务可用性', metricsSnapshot.errors5xx > 0 ? 'warn' : 'pass', metricsSnapshot.errors5xx > 0 ? 'medium' : 'info',
    `运行期间累计处理 ${metricsSnapshot.total} 个请求，5xx 错误 ${metricsSnapshot.errors5xx} 次，错误率 ${(metricsSnapshot.errorRate5xx * 100).toFixed(2)}%；慢请求（>2s）${metricsSnapshot.slowRequests} 次。`);

  // 汇总评分
  let score = 100;
  const counts = { critical: 0, high: 0, medium: 0, low: 0 };
  for (const item of checks) {
    if (!['warn', 'fail'].includes(item.status)) continue;
    if (LEVELS.includes(item.severity)) counts[item.severity] += 1;
  }
  score -= counts.critical * 25 + counts.high * 15 + counts.medium * 7 + counts.low * 2;
  score = Math.max(0, Math.min(100, score));
  let severity = 'healthy';
  for (const level of ['critical', 'high', 'medium', 'low']) {
    if (counts[level] > 0) { severity = level; break; }
  }
  const findings = checks.filter((c) => ['warn', 'fail'].includes(c.status));
  const issueText = findings.length
    ? `发现 ${findings.length} 项待改进（严重 ${counts.critical} / 高 ${counts.high} / 中 ${counts.medium} / 低 ${counts.low}）：${findings.slice(0, 3).map((f) => f.title).join('、')}${findings.length > 3 ? ' 等' : ''}。`
    : '未发现需要处理的风险项，继续保持。';
  const summary = `安全评分 ${score} 分。${issueText}`;

  const createdAt = nowIso();
  const metricsForStore = {
    ...metrics,
    tls: tlsData,
    requestSnapshot: metricsSnapshot,
  };
  const result = db.prepare(`
    INSERT INTO security_reports (score, severity, summary, checks_json, findings_json, metrics_json, trigger_source, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(score, severity, summary, JSON.stringify(checks), JSON.stringify(findings), JSON.stringify(metricsForStore), triggerSource, createdAt);

  // 高危/严重问题生成去重告警；当检查项恢复通过时自动关闭对应巡检告警。
  for (const check of checks) {
    const ruleKey = `audit:${check.id}`;
    const open = db.prepare("SELECT id FROM alerts WHERE rule_key = ? AND status = 'open'").get(ruleKey);
    const needsAlert = ['warn', 'fail'].includes(check.status) && ['critical', 'high'].includes(check.severity);
    if (needsAlert && !open) {
      db.prepare('INSERT INTO alerts (severity, rule_key, title, detail, source, status, created_at) VALUES (?, ?, ?, ?, ?, \'open\', ?)')
        .run(check.severity, ruleKey, `安全巡检：${check.title}`, check.detail, triggerSource, createdAt);
    } else if (!needsAlert && open) {
      db.prepare("UPDATE alerts SET status = 'resolved', resolved_at = ? WHERE id = ?").run(createdAt, open.id);
    } else if (needsAlert && open) {
      db.prepare('UPDATE alerts SET severity = ?, detail = ? WHERE id = ?').run(check.severity, check.detail, open.id);
    }
  }
  return presentSecurityReport(db.prepare('SELECT * FROM security_reports WHERE id = ?').get(result.lastInsertRowid));
}

export function presentSecurityReport(row) {
  if (!row) return null;
  const safeParse = (value, fallback) => { try { return JSON.parse(value); } catch { return fallback; } };
  return {
    id: row.id,
    score: row.score,
    severity: row.severity,
    summary: row.summary,
    checks: safeParse(row.checks_json, []),
    findings: safeParse(row.findings_json, []),
    metrics: safeParse(row.metrics_json, null),
    triggerSource: row.trigger_source,
    createdAt: row.created_at,
  };
}

export function latestSecurityReport() {
  const row = getDb().prepare('SELECT * FROM security_reports ORDER BY id DESC LIMIT 1').get();
  return presentSecurityReport(row);
}

export function listSecurityReports(limit = 10) {
  const rows = getDb().prepare('SELECT * FROM security_reports ORDER BY id DESC LIMIT ?').all(Math.min(50, Math.max(1, Number(limit) || 10)));
  return rows.map((row) => {
    const report = presentSecurityReport(row);
    // 列表不需要每条完整 metrics，减小体积。
    return { ...report, metrics: undefined };
  });
}

export function securityReportText(report) {
  if (!report) return '暂无安全巡检报告。';
  const lines = [`🛡️ 服务器安全巡检报告（${report.createdAt?.replace('T', ' ').slice(0, 16)} UTC）`, `安全评分：${report.score} / 100`, report.summary, ''];
  for (const check of report.checks) {
    const icon = check.status === 'pass' ? '✅' : check.status === 'fail' ? '⛔' : check.status === 'warn' ? '⚠️' : 'ℹ️';
    lines.push(`${icon} ${check.title}：${check.detail}`);
  }
  return lines.join('\n');
}

export function presentAlert(row) {
  if (!row) return null;
  return {
    id: row.id, severity: row.severity, ruleKey: row.rule_key, title: row.title, detail: row.detail,
    source: row.source, status: row.status, createdAt: row.created_at, resolvedAt: row.resolved_at,
  };
}

export function listAlerts({ limit = 20, status = '' } = {}) {
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 20));
  const rows = status
    ? getDb().prepare('SELECT * FROM alerts WHERE status = ? ORDER BY id DESC LIMIT ?').all(status, safeLimit)
    : getDb().prepare('SELECT * FROM alerts ORDER BY id DESC LIMIT ?').all(safeLimit);
  return rows.map(presentAlert);
}

export function resolveAlert(id, actorId = null) {
  const db = getDb();
  const row = db.prepare('SELECT * FROM alerts WHERE id = ?').get(Number(id));
  if (!row) return null;
  db.prepare("UPDATE alerts SET status = 'resolved', resolved_at = ? WHERE id = ?").run(nowIso(), Number(id));
  return presentAlert(db.prepare('SELECT * FROM alerts WHERE id = ?').get(Number(id)));
}

export { yuan };
