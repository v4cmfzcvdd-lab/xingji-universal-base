import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { getDb } from '../db.js';
import { logAudit } from './audit.js';
import { parseJson, randomToken, safeText, sha256, sleep } from '../utils/helpers.js';
import { nowIso } from '../utils/time.js';

const running = new Set();

function baseUrl(fallback = '') {
  return (config.publicBaseUrl || fallback || `http://${config.host}:${config.port}`).replace(/\/$/, '');
}

/**
 * 真实 CI 上传前把后台配置的小程序 API 地址写入 config.runtime.js（上传后恢复原文件），
 * 确保管理员在系统设置中填写的 HTTPS 域名进入小程序包，而不是写死在代码里。
 */
export async function withMiniRuntimeConfig(projectPath, apiBaseUrl, fn) {
  const runtimeFile = path.join(projectPath, 'config.runtime.js');
  const previous = fs.existsSync(runtimeFile) ? fs.readFileSync(runtimeFile, 'utf8') : null;
  const content = `// 由星集优选发布服务自动生成，仅本次上传有效；请勿手工提交
module.exports = ${JSON.stringify({ BASE_URL: String(apiBaseUrl || '').replace(/\/+$/, '') })};
`;
  fs.writeFileSync(runtimeFile, content, 'utf8');
  try {
    return await fn();
  } finally {
    if (previous === null) fs.rmSync(runtimeFile, { force: true });
    else fs.writeFileSync(runtimeFile, previous, 'utf8');
  }
}

function selectJob(id) {
  return getDb().prepare(`
    SELECT r.*, u1.name AS requested_by_name, u2.name AS confirmed_by_name
    FROM release_jobs r LEFT JOIN users u1 ON u1.id = r.requested_by LEFT JOIN users u2 ON u2.id = r.confirmed_by
    WHERE r.id = ?
  `).get(Number(id));
}

function selectJobByHash(hash) {
  return getDb().prepare(`
    SELECT r.*, u1.name AS requested_by_name, u2.name AS confirmed_by_name
    FROM release_jobs r LEFT JOIN users u1 ON u1.id = r.requested_by LEFT JOIN users u2 ON u2.id = r.confirmed_by
    WHERE r.token_hash = ?
  `).get(hash);
}

export function presentRelease(row) {
  if (!row) return null;
  return {
    id: row.id,
    version: row.version,
    note: row.note || '',
    status: row.status,
    stage: row.stage,
    expiresAt: row.expires_at,
    previewUrl: row.preview_url || null,
    logs: parseJson(row.logs, []) || [],
    result: parseJson(row.result, null),
    requestedBy: row.requested_by,
    requestedByName: row.requested_by_name || null,
    confirmedBy: row.confirmed_by,
    confirmedByName: row.confirmed_by_name || null,
    createdAt: row.created_at,
    confirmedAt: row.confirmed_at,
    updatedAt: row.updated_at,
    finishedAt: row.finished_at,
    mode: config.release.mode,
    expired: row.status === 'pending_confirm' && new Date(row.expires_at).getTime() < Date.now(),
  };
}

function appendLog(jobId, message, level = 'info') {
  const row = getDb().prepare('SELECT logs FROM release_jobs WHERE id = ?').get(Number(jobId));
  if (!row) return;
  const logs = parseJson(row.logs, []) || [];
  logs.push({ at: nowIso(), level, message });
  const trimmed = logs.slice(-80);
  getDb().prepare('UPDATE release_jobs SET logs = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(trimmed), nowIso(), jobId);
  // eslint-disable-next-line no-console
  console.log(`[release#${jobId}] ${message}`);
}

function updateJob(id, fields) {
  const allowed = ['status', 'stage', 'preview_url', 'result', 'confirmed_by', 'confirmed_at', 'finished_at', 'updated_at', 'expires_at'];
  const keys = Object.keys(fields).filter((key) => allowed.includes(key));
  if (!keys.length) return;
  const values = keys.map((key) => fields[key]);
  getDb().prepare(`UPDATE release_jobs SET ${keys.map((key) => `${key} = ?`).join(', ')} WHERE id = ?`).run(...values, Number(id));
}

export function createRelease({ version, note = '', requestedBy, requestBaseUrl = '' }) {
  const db = getDb();
  const cleanVersion = safeText(version, 40) || config.appVersion;
  if (!/^\d+\.\d+\.\d+([-.][0-9A-Za-z.-]+)?$/.test(cleanVersion)) {
    throw Object.assign(new Error('版本号格式应为 x.y.z，例如 1.2.0'), { status: 400 });
  }
  const cleanNote = safeText(note, 200) || `星集优选 ${cleanVersion} 发布`;
  const token = randomToken(24);
  const tokenHash = sha256(token);
  const expiresAt = new Date(Date.now() + config.release.qrTtlMinutes * 60 * 1000).toISOString();
  const now = nowIso();
  const logs = [{ at: now, level: 'info', message: `发布任务已创建（v${cleanVersion}），等待管理员扫码确认。` }];
  const inserted = db.prepare(`
    INSERT INTO release_jobs (version, note, status, stage, token_hash, expires_at, logs, requested_by, created_at, updated_at)
    VALUES (?, ?, 'pending_confirm', 'awaiting_scan', ?, ?, ?, ?, ?, ?)
  `).run(cleanVersion, cleanNote, tokenHash, expiresAt, JSON.stringify(logs), requestedBy.id, now, now);
  logAudit({ actorId: requestedBy.id, actorType: 'admin', action: 'release_create', detail: `#${inserted.lastInsertRowid} v${cleanVersion}` });
  const base = baseUrl(requestBaseUrl);
  const confirmUrl = `${base}/#/release-confirm?token=${token}`;
  return {
    job: presentRelease(selectJob(inserted.lastInsertRowid)),
    confirmToken: token,
    confirmUrl,
    qrExpiresAt: expiresAt,
    mode: config.release.mode,
    autoApprove: config.release.mode === 'mock' && config.release.autoApprove,
    instructions: config.release.mode === 'mock'
      ? '当前为模拟发布模式：扫码确认后将模拟上传与审核流程，不会向微信服务器提交任何内容。'
      : '扫码确认后将通过 miniprogram-ci 上传代码到微信；上传完成后需前往微信公众平台提交审核，审核通过即自动上线。',
  };
}

function lazyExpire(row) {
  if (row && row.status === 'pending_confirm' && new Date(row.expires_at).getTime() < Date.now()) {
    updateJob(row.id, { status: 'expired', stage: 'expired', updated_at: nowIso(), finished_at: nowIso(), result: JSON.stringify({ error: '二维码已过期，请重新创建发布任务' }) });
    return selectJob(row.id);
  }
  return row;
}

export function getRelease(id) {
  const row = selectJob(id);
  if (row && config.env !== 'test' && parseJson(row.result, null)?.mock) return null; // 历史模拟发布记录仅测试环境可见
  return presentRelease(lazyExpire(row));
}

export function listReleases(limit = 10) {
  const rows = getDb().prepare(`
    SELECT r.*, u1.name AS requested_by_name, u2.name AS confirmed_by_name
    FROM release_jobs r LEFT JOIN users u1 ON u1.id = r.requested_by LEFT JOIN users u2 ON u2.id = r.confirmed_by
    ORDER BY r.id DESC LIMIT ?
  `).all(Math.min(50, Math.max(1, Number(limit) || 10)));
  return rows
    .filter((row) => !(config.env !== 'test' && parseJson(row.result, null)?.mock))
    .map((row) => presentRelease(lazyExpire(row)));
}

/** 扫码确认页在未登录时展示的最小信息集。 */
export function publicReleasePreview(token) {
  if (!token) return null;
  const row = lazyExpire(selectJobByHash(sha256(token)));
  if (!row) return null;
  return {
    version: row.version,
    note: row.note || '',
    status: row.status,
    stage: row.stage,
    expiresAt: row.expires_at,
    requestedByName: row.requested_by_name || '管理员',
    createdAt: row.created_at,
    mode: config.release.mode,
  };
}

export function confirmRelease(token, user, requestBaseUrl = '') {
  if (!token) throw Object.assign(new Error('缺少确认令牌'), { status: 400 });
  const db = getDb();
  let row = selectJobByHash(sha256(token));
  if (!row) throw Object.assign(new Error('发布任务不存在或令牌无效'), { status: 404 });
  row = lazyExpire(row);
  if (row.status === 'expired') throw Object.assign(new Error('二维码已过期，请在后台重新创建发布任务'), { status: 410 });
  if (row.status !== 'pending_confirm') {
    return { job: presentRelease(selectJob(row.id)), alreadyConfirmed: true };
  }
  const now = nowIso();
  db.prepare(`
    UPDATE release_jobs SET status = 'queued', stage = 'scan_confirmed', confirmed_by = ?, confirmed_at = ?, updated_at = ?
    WHERE id = ? AND status = 'pending_confirm'
  `).run(user.id, now, now, row.id);
  appendLog(row.id, `管理员 ${user.name} 已扫码确认发布（${config.release.mode === 'mock' ? '模拟模式' : '微信 CI 模式'}）。`);
  logAudit({ actorId: user.id, actorType: 'admin', action: 'release_confirm', detail: `#${row.id} v${row.version}` });
  setImmediate(() => { runReleasePipeline(row.id).catch(() => {}); });
  return { job: presentRelease(selectJob(row.id)), alreadyConfirmed: false };
}

export async function runReleasePipeline(jobId) {
  if (running.has(Number(jobId))) return;
  running.add(Number(jobId));
  const id = Number(jobId);
  try {
    const row = selectJob(id);
    if (!row) return;
    updateJob(id, { status: 'running', stage: 'uploading', updated_at: nowIso() });
    appendLog(id, '开始处理发布任务…');
    if (config.release.mode === 'mock') {
      await sleep(config.release.mockUploadMs);
      const uploadedAt = nowIso();
      updateJob(id, { status: 'in_review', stage: 'reviewing', updated_at: uploadedAt, result: JSON.stringify({ mode: 'mock', mock: true, version: row.version, uploadedAt }) });
      appendLog(id, `已生成 v${row.version} 代码包并完成上传（模拟）。正在等待微信审核…`);
      if (config.release.autoApprove) {
        await sleep(config.release.mockReviewMs);
        const liveAt = nowIso();
        updateJob(id, {
          status: 'live', stage: 'live', updated_at: liveAt, finished_at: liveAt,
          result: JSON.stringify({ mode: 'mock', mock: true, version: row.version, uploadedAt, reviewedAt: liveAt, liveAt }),
        });
        appendLog(id, `微信审核通过，v${row.version} 已发布上线（模拟）。`, 'success');
      } else {
        appendLog(id, '模拟审核中。请在发布中心点击「模拟审核通过」完成上线。');
      }
      return;
    }

    // ------------------------- 真实微信 CI 上传 -------------------------
    const appId = config.release.appId;
    const privateKeyPath = config.release.privateKeyPath;
    const projectPath = config.release.projectPath;
    if (!appId) throw new Error('未配置 WECHAT_APPID，无法上传代码');
    if (!config.release.mode || config.release.mode === 'wechat-ci') {
      if (!privateKeyPath) throw new Error('未配置 WECHAT_CI_PRIVATE_KEY_PATH（微信开发者工具 → 开发设置 → 小程序代码上传密钥）');
      if (!fs.existsSync(privateKeyPath)) throw new Error(`小程序代码上传密钥不存在：${privateKeyPath}`);
      if (!fs.existsSync(path.join(projectPath, 'project.config.json'))) throw new Error(`小程序项目目录无效（缺少 project.config.json）：${projectPath}`);
      const apiBaseUrl = String(config.miniprogram?.apiBaseUrl || config.publicBaseUrl || '').replace(/\/+$/, '');
      if (!/^https:\/\//i.test(apiBaseUrl)) throw new Error('真实小程序发布需要配置 HTTPS 的「小程序 API 地址」或「对外访问地址」，否则可能把 http://127.0.0.1 发布到线上');
    }
    let ci;
    try {
      ci = await import('miniprogram-ci');
    } catch {
      throw new Error('未安装 miniprogram-ci；如需真实上传，请按 docs/WECHAT_SETUP.md 执行：npm install --no-save -w server miniprogram-ci@2.1.48');
    }
    const apiBaseUrl = String(config.miniprogram?.apiBaseUrl || config.publicBaseUrl || '').replace(/\/+$/, '');
    const uploadResult = await withMiniRuntimeConfig(projectPath, apiBaseUrl, async () => {
      const project = new ci.Project({
        appid: appId,
        type: 'miniProgram',
        projectPath,
        privateKeyPath,
        ignores: ['node_modules/**/*'],
      });
      appendLog(id, `正在通过 miniprogram-ci 上传代码（AppID ${appId.slice(0, 6)}…，版本 ${row.version}，API ${apiBaseUrl}）…`);
      return ci.upload({
        project,
        version: row.version,
        desc: row.note || `星集优选 ${row.version}`,
        setting: { es6: true, es7: true, minify: true, autoPrefixWXSS: true },
        robot: config.release.robot,
        onProgressUpdate: () => {},
      });
    });
    const uploadedAt = nowIso();
    updateJob(id, {
      status: 'awaiting_manual_review', stage: 'uploaded', updated_at: uploadedAt,
      result: JSON.stringify({
        mode: 'wechat-ci', version: row.version, uploadedAt, appId,
        uploadResult: uploadResult && typeof uploadResult === 'object' ? JSON.parse(JSON.stringify(uploadResult)) : null,
        nextSteps: [
          '登录微信公众平台（mp.weixin.qq.com）→ 管理 → 版本管理',
          '在「开发版本」中找到本次上传的版本，点击「提交审核」',
          '微信审核通过后版本会自动发布上线',
          '回到本系统发布中心，点击「标记为已上线」以更新发布状态',
        ],
      }),
    });
    appendLog(id, `代码上传成功（v${row.version}）。请到微信公众平台提交审核；审核通过后版本会自动上线，届时回到本页点击「标记为已上线」。`, 'success');
  } catch (error) {
    const row = selectJob(id);
    const now = nowIso();
    updateJob(id, {
      status: 'failed', stage: 'failed', updated_at: now, finished_at: now,
      result: JSON.stringify({ mode: config.release.mode, version: row?.version || null, error: error.message }),
    });
    appendLog(id, `发布失败：${error.message}`, 'error');
  } finally {
    running.delete(id);
  }
}

export function decideMockRelease(id, { approved, reason = '', user }) {
  if (config.release.mode !== 'mock') throw Object.assign(new Error('仅模拟发布模式支持手动审核操作'), { status: 400 });
  const row = selectJob(id);
  if (!row) throw Object.assign(new Error('发布任务不存在'), { status: 404 });
  if (row.status !== 'in_review') throw Object.assign(new Error('当前发布任务不在审核中'), { status: 400 });
  const now = nowIso();
  const result = parseJson(row.result, {}) || {};
  if (approved) {
    updateJob(id, {
      status: 'live', stage: 'live', updated_at: now, finished_at: now,
      result: JSON.stringify({ ...result, reviewedAt: now, liveAt: now }),
    });
    appendLog(id, `管理员 ${user.name} 已模拟审核通过，v${row.version} 发布上线。`, 'success');
  } else {
    updateJob(id, {
      status: 'rejected', stage: 'rejected', updated_at: now, finished_at: now,
      result: JSON.stringify({ ...result, rejectedAt: now, reason: safeText(reason, 200) || '未填写原因' }),
    });
    appendLog(id, `管理员 ${user.name} 已模拟审核驳回：${safeText(reason, 200) || '未填写原因'}`, 'error');
  }
  logAudit({ actorId: user.id, actorType: 'admin', action: approved ? 'release_mock_approve' : 'release_mock_reject', detail: `#${row.id}` });
  return presentRelease(selectJob(id));
}

export function markReleaseLive(id, user) {
  if (config.release.mode === 'mock') throw Object.assign(new Error('模拟模式请使用「模拟审核通过」'), { status: 400 });
  const row = selectJob(id);
  if (!row) throw Object.assign(new Error('发布任务不存在'), { status: 404 });
  if (!['awaiting_manual_review', 'approved'].includes(row.status)) {
    throw Object.assign(new Error('当前状态不可标记为已上线（请先确认代码已上传并审核通过）'), { status: 400 });
  }
  const now = nowIso();
  updateJob(id, { status: 'live', stage: 'live', updated_at: now, finished_at: now, result: JSON.stringify({ ...(parseJson(row.result, {}) || {}), liveAt: now, liveMarkedBy: user.name }) });
  appendLog(id, `管理员 ${user.name} 已确认 v${row.version} 审核通过并上线。`, 'success');
  logAudit({ actorId: user.id, actorType: 'admin', action: 'release_mark_live', detail: `#${row.id}` });
  return presentRelease(selectJob(id));
}

export async function releaseModeInfo() {
  return {
    mode: config.release.mode,
    autoApprove: config.release.mode === 'mock' && config.release.autoApprove,
    wechatCi: {
      appIdConfigured: Boolean(config.release.appId),
      privateKeyConfigured: Boolean(config.release.privateKeyPath),
      privateKeyExists: Boolean(config.release.privateKeyPath && fs.existsSync(config.release.privateKeyPath)),
      projectPath: config.release.projectPath,
      projectPathValid: fs.existsSync(path.join(config.release.projectPath, 'project.config.json')),
      ciInstalled: Boolean(await import('miniprogram-ci').then(() => true).catch(() => false)),
    },
    qrTtlMinutes: config.release.qrTtlMinutes,
    publicBaseUrl: config.publicBaseUrl || null,
  };
}

export async function getReleaseModeInfoSafe() {
  try { return await releaseModeInfo(); } catch (error) { return { mode: config.release.mode, error: error.message }; }
}
