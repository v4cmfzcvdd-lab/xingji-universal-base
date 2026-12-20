import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import bcrypt from 'bcryptjs';
import { config, ROOT_DIR, DEFAULT_ADMIN_PASSWORD } from '../config.js';
import { getDb } from '../db.js';
import { logAudit } from './audit.js';
import { nowIso } from '../utils/time.js';
import { runSecurityAudit } from './ops.js';

/**
 * 受控安全修复（仅由已绑定管理员通过运维 Agent 明确触发，不暴露给任意用户）。
 * 只执行有限的、可解释的修复：
 *   1) 仍在使用公开默认口令的管理员 → 生成新强密码
 *   2) .env 文件权限 → 收紧为仅系统/管理员可读写（Windows: icacls；POSIX: 0600）
 *   3) 重新快速巡检（清理已恢复的巡检告警由巡检自身完成）
 * 不会执行任意 shell；不修改其他业务数据。
 */

const PASSWORD_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';

function generateStrongPassword(length = 20) {
  let value = '';
  for (let i = 0; i < length; i += 1) value += PASSWORD_ALPHABET[crypto.randomInt(PASSWORD_ALPHABET.length)];
  if (!/[A-Za-z]/.test(value) || !/\d/.test(value)) return generateStrongPassword(length);
  return value;
}

function runExec(file, args, options = {}) {
  return new Promise((resolve) => {
    execFile(file, args, { timeout: 10000, windowsHide: true, maxBuffer: 256 * 1024, ...options }, (error, stdout, stderr) => {
      resolve({ error: error ? (error.message || String(error)) : null, stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}

export function changeDefaultAdminPasswords(actorId = null) {
  const db = getDb();
  const admins = db.prepare("SELECT id, username, name, password_hash FROM users WHERE role IN ('owner','admin') AND password_hash IS NOT NULL").all();
  const defaultAdmins = admins.filter((admin) => bcrypt.compareSync(DEFAULT_ADMIN_PASSWORD, admin.password_hash));
  const changes = [];
  for (const admin of defaultAdmins) {
    const password = generateStrongPassword(20);
    const hash = bcrypt.hashSync(password, 10);
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, admin.id);
    changes.push({ id: admin.id, username: admin.username, name: admin.name, password });
    logAudit({ actorId, actorType: 'bot', action: 'security_admin_password_reset', detail: `admin=${admin.username}` });
  }
  return changes;
}

/** 把 .env 的 ADMIN_PASSWORD 初始值也同步为新的强密码（只影响未来新库 seed；不会影响已有账号）。 */
export function updateEnvSeedPassword(password) {
  const envPath = path.join(ROOT_DIR, '.env');
  if (!fs.existsSync(envPath)) return false;
  try {
    let text = fs.readFileSync(envPath, 'utf8');
    if (/^ADMIN_PASSWORD=.*$/m.test(text)) text = text.replace(/^ADMIN_PASSWORD=.*$/m, `ADMIN_PASSWORD=${password}`);
    else text += `\nADMIN_PASSWORD=${password}\n`;
    fs.writeFileSync(envPath, text, { mode: 0o600 });
    return true;
  } catch { return false; }
}

/** 收紧 .env 权限：Windows 用 ACL 仅保留 Administrators + SYSTEM；Linux/macOS 用 chmod 600。 */
export async function tightenEnvPermissions() {
  const envPath = path.join(ROOT_DIR, '.env');
  if (!fs.existsSync(envPath)) return { ok: true, changed: false, detail: '未使用 .env 文件（通过环境变量注入配置）。' };
  if (process.platform === 'win32') {
    const result = await runExec('icacls', [envPath, '/inheritance:r', '/grant:r', '*S-1-5-32-544:F', '*S-1-5-18:F'], { timeout: 10000 });
    if (result.error) return { ok: false, changed: false, detail: `收紧 .env ACL 失败：${result.error}` };
    const check = await runExec('icacls', [envPath]);
    const text = check.stdout + check.stderr;
    const risky = /(AUTHENTICATED USERS|BUILTIN\\USERS|BUILTIN\\GUESTS|EVERYONE|ANONYMOUS LOGON)/i.test(text);
    return { ok: !risky, changed: true, detail: risky ? 'ACL 仍包含普通用户主体，请人工检查。' : '已移除继承 ACL，仅保留 Administrators 与 SYSTEM 可读写。' };
  }
  try {
    fs.chmodSync(envPath, 0o600);
    return { ok: true, changed: true, detail: '.env 已设置为仅当前用户可读写（600）。' };
  } catch (error) {
    return { ok: false, changed: false, detail: `chmod 600 .env 失败：${error.message}` };
  }
}

/**
 * 修复安全巡检中可由系统安全处理的项，并重新巡检。
 * 返回结果可能含新密码 — 调用方必须仅向已绑定管理员展示。
 */
export async function remediateSecurityIssues({ actorId = null } = {}) {
  const passwordChanges = changeDefaultAdminPasswords(actorId);
  if (passwordChanges.length) {
    const primary = passwordChanges.find((change) => change.username === config.adminUsername) || passwordChanges[0];
    updateEnvSeedPassword(primary.password);
  }
  const envPermission = await tightenEnvPermissions();
  const report = await runSecurityAudit({ deep: false, triggerSource: 'agent' });
  const db = getDb();
  const unresolved = db.prepare("SELECT id, severity, title, rule_key FROM alerts WHERE status = 'open' ORDER BY id").all();
  logAudit({
    actorId, actorType: 'bot', action: 'security_remediation',
    detail: `password_resets=${passwordChanges.length} env_acl=${envPermission.ok ? 'ok' : 'failed'} score=${report.score}`,
  });
  return {
    ok: true,
    passwordChanges,
    envPermission,
    report: { id: report.id, score: report.score, severity: report.severity, summary: report.summary, createdAt: report.createdAt },
    unresolvedAlerts: unresolved,
    completedAt: nowIso(),
  };
}
