/**
 * 远程 MCP（Streamable HTTP）— 给支持 MCP 的客户端直接配置 URL 使用。
 * 入口：POST /mcp?token=<MCP_TOKEN> 或 Authorization: Bearer <MCP_TOKEN>。
 * 只暴露受控工具：只读经营数据 + AI 定制开发助手闭环；没有任意 shell / 任意文件写。
 * 协议：JSON-RPC 2.0，支持 initialize / ping / tools/list / tools/call（无状态）。
 */
import express from 'express';
import crypto from 'node:crypto';
import { config } from '../config.js';
import { getDb, latestBackup } from '../db.js';
import { logAudit } from '../services/audit.js';
import { getDashboardData } from '../services/reports.js';
import { listProducts } from '../services/products.js';
import { adminListOrders } from '../services/orders.js';
import { listAllActivities } from '../activities/engine.js';
import { getBotStatus } from '../services/bot.js';
import { getWechatClawbotStatus } from '../services/wechat-clawbot.js';
import { listReleases, getReleaseModeInfoSafe } from '../services/release.js';
import { latestSecurityReport, listSecurityReports, listAlerts } from '../services/ops.js';
import { listNotifications } from '../services/notifier.js';
import watchdog from '../services/watchdog.js';
import { schedulerStatus } from '../services/scheduler.js';
import {
  approvePlan, cancelTask, createTask, getAiDevStatus, getTask, listTasks,
  parseTaskId, publishTask, rollbackTask,
} from '../services/ai-dev.js';

const router = express.Router();
const TOKEN = String(config.mcp?.token || '');
const pendingApprovals = new Map();
const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

function sameToken(a, b) {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}
function providedToken(req) {
  const authorization = String(req.get('authorization') || '');
  if (authorization.slice(0, 7).toLowerCase() === 'bearer ') return authorization.slice(7).trim();
  if (req.query?.token) return String(req.query.token);
  const segment = String(req.path || '').replace(/^\//, '');
  if (segment.length < 20) return '';
  for (const ch of segment) {
    const code = ch.charCodeAt(0);
    const ok = (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95 || code === 45;
    if (!ok) return '';
  }
  return segment;
}

// CORS 只影响基于浏览器的客户端；桌面端 MCP 客户端通常不发送 Origin。
router.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Mcp-Session-Id, MCP-Protocol-Version');
  res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

router.use((req, res, next) => {
  if (!TOKEN) return res.status(503).json({ error: 'MCP 未配置：请在服务器 .env 中设置 MCP_TOKEN 并重启服务' });
  if (!sameToken(providedToken(req), TOKEN)) return res.status(401).json({ error: 'MCP token 无效' });
  next();
});

function ownerActor() {
  const row = getDb().prepare("SELECT id, username FROM users WHERE role = 'owner' ORDER BY id LIMIT 1").get();
  if (!row) throw new Error('未找到 owner 管理员账号，无法执行 AI 定制任务');
  return { id: row.id, username: row.username };
}
function ok(result) {
  let text = typeof result === 'string' ? result : JSON.stringify(result, null, 2);
  if (text.length > 70_000) text = `${text.slice(0, 70_000)}\n\n... [输出已截断；请缩小范围或在后台查看]`;
  return { content: [{ type: 'text', text }] };
}
function fail(error) {
  const code = error?.code ? ` [${error.code}]` : '';
  return { content: [{ type: 'text', text: `ERROR:${code} ${String(error?.message || error)}` }], isError: true };
}

const tools = [
  { name: 'xub_status', description: '查看星集通用行业应用底座的健康状态、版本与 AI 定制开发助手配置状态。', inputSchema: { type: 'object', properties: {}, additionalProperties: false }, annotations: { readOnlyHint: true } },
  { name: 'xub_admin_read', description: '只读查看商城后台数据。resource 可选：dashboard（经营概览）、products（商品）、orders（订单）、activities（活动）、ops（运维状态）、bot（Bot状态）、releases（小程序发布）。', inputSchema: { type: 'object', properties: { resource: { type: 'string', enum: ['dashboard','products','orders','activities','ops','bot','releases'] } }, required: ['resource'], additionalProperties: false }, annotations: { readOnlyHint: true } },
  { name: 'xub_ai_dev_status', description: '查看 AI 定制开发助手是否已配置模型、模型名、发布目标目录和任务列表。', inputSchema: { type: 'object', properties: {}, additionalProperties: false }, annotations: { readOnlyHint: true } },
  { name: 'xub_ai_dev_list_tasks', description: '列出 AI 定制开发任务（需求、状态、摘要、时间）。', inputSchema: { type: 'object', properties: {}, additionalProperties: false }, annotations: { readOnlyHint: true } },
  { name: 'xub_ai_dev_get_task', description: '读取单个 AI 定制开发任务完整信息：计划、改动文件、验证结果、diff、错误；用于轮询 approve-plan 的进度。', inputSchema: { type: 'object', properties: { id: { type: 'number' } }, required: ['id'], additionalProperties: false }, annotations: { readOnlyHint: true } },
  { name: 'xub_ai_dev_create_task', description: '提交自然语言定制需求，让真实 AI 模型生成改动计划（awaiting_plan_approval）。不改源码、不建沙箱；需人工确认计划后才能实施。', inputSchema: { type: 'object', properties: { requirement: { type: 'string', minLength: 2, maxLength: 4000, description: '要定制/修改功能的自然语言需求，包含验收标准' } }, required: ['requirement'], additionalProperties: false } },
  { name: 'xub_ai_dev_approve_plan', description: '确认已生成的计划并启动隔离实施（沙箱改代码 → npm test / build → ready_for_review）。立即返回 started；之后请每 10–20 秒调用 xub_ai_dev_get_task 直到 ready_for_review 或 failed。只有 awaiting_plan_approval 可批准。', inputSchema: { type: 'object', properties: { id: { type: 'number' } }, required: ['id'], additionalProperties: false } },
  { name: 'xub_ai_dev_cancel', description: '取消一个尚未发布的任务，不会发布。', inputSchema: { type: 'object', properties: { id: { type: 'number' } }, required: ['id'], additionalProperties: false } },
  { name: 'xub_ai_dev_publish', description: '把 ready_for_review 且验证通过的任务发布。必须显式 confirm:true；发布前备份，可回滚。', inputSchema: { type: 'object', properties: { id: { type: 'number' }, confirm: { type: 'boolean' } }, required: ['id', 'confirm'], additionalProperties: false } },
  { name: 'xub_ai_dev_rollback', description: '回滚最新已发布任务到发布前备份。必须显式 confirm:true。', inputSchema: { type: 'object', properties: { id: { type: 'number' }, confirm: { type: 'boolean' } }, required: ['id', 'confirm'], additionalProperties: false } },
];

async function adminRead(resource) {
  if (resource === 'dashboard') {
    const data = getDashboardData();
    const schedule = schedulerStatus();
    return { ...data, watchdog: watchdog.snapshot(), schedule: { timezone: schedule.timezone, jobs: schedule.jobs }, notifications: listNotifications({ limit: 6 }), mode: { env: config.env, aiConfigured: config.aiConfigured } };
  }
  if (resource === 'products') return { products: listProducts({ includeAll: true, limit: 100 }) };
  if (resource === 'orders') return { orders: adminListOrders({ limit: 50 }) };
  if (resource === 'activities') return { activities: listAllActivities() };
  if (resource === 'ops') {
    const releaseInfo = await getReleaseModeInfoSafe();
    const schedule = schedulerStatus();
    return { latestReport: latestSecurityReport(), reports: listSecurityReports(8), watchdog: watchdog.snapshot(), alerts: listAlerts({ limit: 20 }), openAlerts: listAlerts({ limit: 20, status: 'open' }), backup: latestBackup(), notifications: listNotifications({ limit: 10 }), jobs: schedule.jobs, externalWatchdog: schedule.externalWatchdog, release: releaseInfo, mode: { env: config.env, aiConfigured: config.aiConfigured } };
  }
  if (resource === 'bot') {
    const status = getBotStatus();
    const clawbot = getWechatClawbotStatus();
    status.channels.wechatClawbot = clawbot.connected;
    status.wechatClawbot = clawbot;
    return status;
  }
  if (resource === 'releases') return { releases: listReleases(15), info: await getReleaseModeInfoSafe() };
  throw new Error(`resource 必须是：dashboard, products, orders, activities, ops, bot, releases`);
}

function startApproval(id) {
  if (pendingApprovals.has(id)) return pendingApprovals.get(id);
  const actor = ownerActor();
  const promise = Promise.resolve()
    .then(() => approvePlan(parseTaskId(id), { actor, ip: 'mcp' }))
    .then((task) => ({ ok: true, task, finished: true }))
    .catch((error) => ({ ok: false, error: String(error?.message || error), code: error?.code || null, finished: true }));
  const state = { promise, startedAt: Date.now(), finished: false };
  promise.then(() => { state.finished = true; });
  pendingApprovals.set(id, state);
  promise.finally(() => { if (pendingApprovals.get(id) === state) pendingApprovals.delete(id); });
  return state;
}

async function callTool(name, args = {}) {
  if (name === 'xub_status') {
    const ai = getAiDevStatus();
    return {
      health: { status: 'ok', service: 'xingji-universal-base', version: config.appVersion, uptimeSec: Math.round(process.uptime()), db: 'ok' },
      aiDev: { configured: ai.configured, model: ai.model, targetRoot: ai.targetRoot, taskCount: ai.tasks?.length ?? 0 },
    };
  }
  if (name === 'xub_admin_read') return adminRead(String(args.resource || ''));
  if (name === 'xub_ai_dev_status') return getAiDevStatus();
  if (name === 'xub_ai_dev_list_tasks') return { tasks: listTasks() };
  if (name === 'xub_ai_dev_get_task') return { task: getTask(parseTaskId(args.id)) };
  if (name === 'xub_ai_dev_create_task') {
    return { task: await createTask({ requirement: String(args.requirement || ''), actor: ownerActor(), ip: 'mcp' }) };
  }
  if (name === 'xub_ai_dev_approve_plan') {
    const id = Number(args.id);
    const state = startApproval(id);
    const quick = await Promise.race([state.promise, new Promise((resolve) => setTimeout(() => resolve(null), 1200))]);
    if (quick) return quick;
    return { taskId: id, started: true, message: '已启动计划确认。执行可能持续数分钟；请每 10–20 秒调用 xub_ai_dev_get_task 直到 ready_for_review 或 failed。' };
  }
  if (name === 'xub_ai_dev_cancel') return { task: await cancelTask(parseTaskId(args.id), { actor: ownerActor(), ip: 'mcp' }) };
  if (name === 'xub_ai_dev_publish') {
    if (args.confirm !== true) throw Object.assign(new Error('发布必须显式传 confirm:true（请先审核 diff 与验证结果）'), { code: 'CONFIRM_REQUIRED' });
    return { task: await publishTask(parseTaskId(args.id), { confirm: true, actor: ownerActor(), ip: 'mcp' }) };
  }
  if (name === 'xub_ai_dev_rollback') {
    if (args.confirm !== true) throw Object.assign(new Error('回滚必须显式传 confirm:true'), { code: 'CONFIRM_REQUIRED' });
    return { task: await rollbackTask(parseTaskId(args.id), { confirm: true, actor: ownerActor(), ip: 'mcp' }) };
  }
  throw new Error(`未知工具：${name}`);
}

const initializeResult = (params) => ({
  protocolVersion: params?.protocolVersion || '2024-11-05',
  capabilities: { tools: { listChanged: false } },
  serverInfo: { name: 'xingji-universal-base-mcp', version: config.appVersion },
  instructions: `星集通用行业应用底座 v${config.appVersion} + AI 定制开发助手。用 xub_status 看状态，用 xub_admin_read 读经营数据，用 xub_ai_dev_* 走完需求→计划→确认→沙箱验证→确认发布→回滚。编码任务不得绕过人工确认和发布。`,
});

async function handleRpc(message) {
  const id = message.id;
  try {
    if (message.method === 'initialize') return { jsonrpc: '2.0', id, result: initializeResult(message.params) };
    if (message.method === 'ping') return { jsonrpc: '2.0', id, result: {} };
    if (message.method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools } };
    if (message.method === 'tools/call') {
      const name = message.params?.name;
      try {
        const result = await callTool(name, message.params?.arguments || {});
        try { logAudit({ actorId: ownerActor().id, actorType: 'mcp', action: 'mcp_tool_call', detail: name, ip: 'mcp' }); } catch { /* audit is best effort */ }
        return { jsonrpc: '2.0', id, result: ok(result) };
      } catch (error) {
        return { jsonrpc: '2.0', id, result: fail(error) };
      }
    }
    return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${message.method}` } };
  } catch (error) {
    return { jsonrpc: '2.0', id, error: { code: -32603, message: String(error?.message || error) } };
  }
}

// GET：健康检查 / 远程客户端的能力探测（不返回题目或密钥）
router.get('/', async (req, res) => {
  if (String(req.get('accept') || '').includes('text/event-stream')) {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: '此 MCP 端点使用 Streamable HTTP JSON 响应；请 POST JSON-RPC 请求，不提供独立 SSE 事件流。' });
  }
  return res.json({ name: '星集通用行业应用底座 MCP', version: config.appVersion, transport: 'streamable-http', protocol: 'JSON-RPC 2.0', hint: 'POST JSON-RPC 2.0 to this URL. Initialize → tools/list → tools/call.' });
});

router.post('/', async (req, res) => {
  const message = req.body;
  if (!message || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
    return res.status(400).json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid JSON-RPC request' } });
  }
  // 通知：initialize 之后客户端通常会发 notifications/initialized，不需要响应体。
  if (!hasOwn(message, 'id')) return res.status(202).end();
  const reply = await handleRpc(message);
  return res.status(200).json(reply);
});

export default router;
