#!/usr/bin/env node
/**
 * 星集通用行业应用底座 v0.1.1 — 供支持 MCP 的客户端使用的 stdio 桥接
 *
 * 只使用 Node 内置能力（无第三方依赖）；通过 HTTP(S) 调用远程底座的管理员 API，
 * 把「只读经营数据 + AI 定制开发助手闭环」暴露成 MCP 工具。
 * 远程部署请经 HTTPS 反向代理访问，并把 XUB_BASE_URL 设为该 HTTPS 地址。
 *
 * 配置：
 *   XUB_BASE_URL   默认 http://127.0.0.1:8787
 *   XUB_USERNAME   默认 admin
 *   XUB_PASSWORD   必填（或读取本地配置文件，见 XUB_MCP_CONFIG）
 *   XUB_MCP_CONFIG 可选，指定含 baseUrl/username/password 的本地 JSON 文件
 *
 * 不带 XUB_MCP_CONFIG 时，会依次尝试本目录下被 .gitignore 忽略的 .tiandan-secret.json
 * 与 xub-mcp.secret.json。请勿把任何真实凭据提交到仓库。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

function readConfig() {
  const candidates = [
    process.env.XUB_MCP_CONFIG,
    path.join(HERE, '.tiandan-secret.json'),
    path.join(HERE, 'xub-mcp.secret.json'),
  ].filter(Boolean);
  for (const file of candidates) {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* try next */ }
  }
  return {};
}
const localConfig = readConfig();
const BASE_URL = String(process.env.XUB_BASE_URL || localConfig.baseUrl || 'http://127.0.0.1:8787').replace(/\/+$/, '');
const USERNAME = String(process.env.XUB_USERNAME || localConfig.username || 'admin');
const PASSWORD = String(process.env.XUB_PASSWORD || localConfig.password || '');

let token = null;
let loginPromise = null;
let pendingApprovals = new Map();

async function httpJson(method, pathname, body, { timeoutMs = 40_000, auth = true } = {}) {
  const headers = { Accept: 'application/json' };
  if (auth) headers.Authorization = `Bearer ${token || ''}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response;
  let text = '';
  try {
    response = await fetch(`${BASE_URL}${pathname}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: controller.signal });
    text = await response.text();
  } catch (error) {
    if (error?.name === 'AbortError') throw new Error(`调用远程接口超时（${Math.round(timeoutMs / 1000)}s）：${method} ${pathname}`);
    throw new Error(`连接远程底座失败：${error?.message || error}`);
  } finally {
    clearTimeout(timer);
  }
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (!response.ok) {
    const message = data?.error || data?.message || text.slice(0, 500) || `HTTP ${response.status}`;
    const err = new Error(`HTTP ${response.status}${data?.code ? ' ' + data.code : ''}: ${message}`);
    err.status = response.status;
    err.data = data;
    throw err;
  }
  return data;
}

async function login() {
  if (token) return token;
  if (!PASSWORD) throw new Error('MCP 未配置管理员密码：请设置 XUB_PASSWORD，或用 XUB_MCP_CONFIG 指向本地配置文件');
  if (loginPromise) return loginPromise;
  loginPromise = (async () => {
    const data = await httpJson('POST', '/api/auth/login', { username: USERNAME, password: PASSWORD }, { auth: false, timeoutMs: 20_000 });
    if (!data?.token) throw new Error('远程管理员登录失败：未返回 token');
    token = data.token;
    return token;
  })();
  try { return await loginPromise; } finally { loginPromise = null; }
}

async function apiJson(method, pathname, body, opts = {}) {
  await login();
  try {
    return await httpJson(method, pathname, body, opts);
  } catch (error) {
    if (error?.status === 401) {
      token = null;
      await login();
      return httpJson(method, pathname, body, opts);
    }
    throw error;
  }
}

function ok(result) {
  let text = typeof result === 'string' ? result : JSON.stringify(result, null, 2);
  if (text.length > 70_000) text = `${text.slice(0, 70_000)}\n\n... [输出已截断；完整内容请在后台查看或缩小查询范围]`;
  return { content: [{ type: 'text', text }] };
}
function fail(message) { return { content: [{ type: 'text', text: `ERROR: ${message}` }], isError: true }; }

const ADMIN_READ = {
  dashboard: '/api/admin/dashboard',
  products: '/api/admin/products',
  orders: '/api/admin/orders',
  activities: '/api/admin/activities',
  ops: '/api/admin/ops/status',
  bot: '/api/admin/bot/status',
  releases: '/api/admin/releases',
};

const tools = [
  {
    name: 'xub_status',
    description: '查看星集通用行业应用底座的健康状态、版本与 AI 定制开发助手配置状态。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'xub_admin_read',
    description: '只读查看商城后台数据。resource 可选：dashboard（经营概览）、products（商品）、orders（订单）、activities（活动）、ops（运维状态）、bot（Bot状态）、releases（小程序发布）。',
    inputSchema: {
      type: 'object',
      properties: { resource: { type: 'string', enum: Object.keys(ADMIN_READ), description: '要查看的后台数据类别' } },
      required: ['resource'], additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'xub_ai_dev_status',
    description: '查看 AI 定制开发助手是否已配置模型、模型名、发布目标目录和任务列表。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'xub_ai_dev_list_tasks',
    description: '列出 AI 定制开发任务（需求、状态、摘要、时间），用于找到草稿或追踪任务。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'xub_ai_dev_get_task',
    description: '读取单个 AI 定制开发任务完整信息：计划、改动文件、验证结果、diff、错误；用于轮询 approve-plan 的进度。',
    inputSchema: { type: 'object', properties: { id: { type: 'number', description: '任务 ID' } }, required: ['id'], additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'xub_ai_dev_create_task',
    description: '提交自然语言定制需求，让真实 AI 模型生成改动计划（状态 awaiting_plan_approval）。不改源码、不建沙箱；创建后需人工确认计划才能实施。',
    inputSchema: {
      type: 'object',
      properties: { requirement: { type: 'string', minLength: 2, maxLength: 4000, description: '要定制/修改功能的自然语言需求，包含验收标准' } },
      required: ['requirement'], additionalProperties: false,
    },
  },
  {
    name: 'xub_ai_dev_approve_plan',
    description: '确认已生成的计划并启动隔离实施（沙箱改代码 → npm test / build → ready_for_review）。会立即返回 started；请每 10–20 秒调用 xub_ai_dev_get_task 直到 ready_for_review 或 failed。只有 awaiting_plan_approval 可批准。',
    inputSchema: { type: 'object', properties: { id: { type: 'number', description: '任务 ID' } }, required: ['id'], additionalProperties: false },
  },
  {
    name: 'xub_ai_dev_cancel',
    description: '取消一个尚未发布的任务（awaiting_plan_approval / ready_for_review 等），不会发布。',
    inputSchema: { type: 'object', properties: { id: { type: 'number' } }, required: ['id'], additionalProperties: false },
  },
  {
    name: 'xub_ai_dev_publish',
    description: '把已经 ready_for_review 且验证通过的任务发布到项目源码。必须显式传 confirm:true；发布前备份，可回滚。',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'number' }, confirm: { type: 'boolean', description: '必须为 true，表示已审核 diff 并确认发布' } },
      required: ['id', 'confirm'], additionalProperties: false,
    },
  },
  {
    name: 'xub_ai_dev_rollback',
    description: '回滚最新已发布任务到发布前备份。必须显式传 confirm:true；需人工确认。',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'number' }, confirm: { type: 'boolean', description: '必须为 true，表示确认回滚' } },
      required: ['id', 'confirm'], additionalProperties: false,
    },
  },
];

function startApprove(id) {
  const existing = pendingApprovals.get(id);
  if (existing) return existing;
  const promise = apiJson('POST', `/api/admin/ai-dev/tasks/${id}/approve-plan`, {}, { timeoutMs: 20 * 60 * 1000 })
    .then((data) => ({ ok: true, ...data, finished: true }))
    .catch((error) => ({ ok: false, error: String(error.message || error), finished: true }));
  const state = { promise, startedAt: Date.now(), finished: false };
  promise.then(() => { state.finished = true; });
  pendingApprovals.set(id, state);
  promise.finally(() => { if (pendingApprovals.get(id) === state) pendingApprovals.delete(id); });
  return state;
}

async function callTool(name, args = {}) {
  if (name === 'xub_status') {
    const health = await httpJson('GET', '/api/health', undefined, { auth: false, timeoutMs: 15_000 });
    let ai = null; let authError = '';
    try { const s = await apiJson('GET', '/api/admin/ai-dev/status'); ai = { configured: s.configured, model: s.model, targetRoot: s.targetRoot, taskCount: s.tasks?.length ?? null }; }
    catch (error) { authError = error.message; }
    return { health, aiDev: ai, authError: authError || undefined };
  }
  if (name === 'xub_admin_read') {
    const p = ADMIN_READ[args.resource];
    if (!p) throw new Error(`resource 必须是：${Object.keys(ADMIN_READ).join(', ')}`);
    return apiJson('GET', p);
  }
  if (name === 'xub_ai_dev_status') return apiJson('GET', '/api/admin/ai-dev/status');
  if (name === 'xub_ai_dev_list_tasks') return apiJson('GET', '/api/admin/ai-dev/tasks');
  if (name === 'xub_ai_dev_get_task') return apiJson('GET', `/api/admin/ai-dev/tasks/${encodeURIComponent(Number(args.id))}`);
  if (name === 'xub_ai_dev_create_task') {
    const requirement = String(args.requirement || '').trim();
    if (!requirement) throw new Error('requirement 不能为空');
    return apiJson('POST', '/api/admin/ai-dev/tasks', { requirement }, { timeoutMs: 5 * 60 * 1000 });
  }
  if (name === 'xub_ai_dev_approve_plan') {
    const id = Number(args.id);
    const state = startApprove(id);
    const quick = await Promise.race([
      state.promise,
      new Promise((resolve) => setTimeout(() => resolve(null), 1200)),
    ]);
    if (quick) return quick;
    return {
      taskId: id,
      started: true,
      message: '已启动计划确认。执行可能持续数分钟；请每 10–20 秒调用 xub_ai_dev_get_task 直到 status 为 ready_for_review 或 failed。',
    };
  }
  if (name === 'xub_ai_dev_cancel') return apiJson('POST', `/api/admin/ai-dev/tasks/${encodeURIComponent(Number(args.id))}/cancel`, {});
  if (name === 'xub_ai_dev_publish') {
    if (args.confirm !== true) throw new Error('发布必须显式传 confirm:true（请先审核 diff 与验证结果）');
    return apiJson('POST', `/api/admin/ai-dev/tasks/${encodeURIComponent(Number(args.id))}/publish`, { confirm: true }, { timeoutMs: 60_000 });
  }
  if (name === 'xub_ai_dev_rollback') {
    if (args.confirm !== true) throw new Error('回滚必须显式传 confirm:true');
    return apiJson('POST', `/api/admin/ai-dev/tasks/${encodeURIComponent(Number(args.id))}/rollback`, { confirm: true }, { timeoutMs: 60_000 });
  }
  throw new Error(`未知工具：${name}`);
}

function send(message) { process.stdout.write(`${JSON.stringify(message)}\n`); }

async function handleMessage(message) {
  if (!message || message.jsonrpc !== '2.0') return;
  const isRequest = Object.prototype.hasOwnProperty.call(message, 'id');
  if (!isRequest) return; // notification (initialized / cancelled / ...)
  const { id, method, params } = message;
  try {
    if (method === 'initialize') {
      send({ jsonrpc: '2.0', id, result: {
        protocolVersion: params?.protocolVersion || '2024-11-05',
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'xingji-universal-base-mcp', version: '0.1.1' },
        instructions: '星集通用行业应用底座 v0.1.1 + AI 定制开发助手。用 xub_status 看状态，用 xub_admin_read 读经营数据，用 xub_ai_dev_* 走完需求→计划→确认→沙箱验证→确认发布→回滚。编码任务不得绕过人工确认和发布。',
      } });
      return;
    }
    if (method === 'ping') { send({ jsonrpc: '2.0', id, result: {} }); return; }
    if (method === 'tools/list') { send({ jsonrpc: '2.0', id, result: { tools } }); return; }
    if (method === 'tools/call') {
      const name = params?.name;
      const args = params?.arguments || {};
      try {
        const result = await callTool(name, args);
        send({ jsonrpc: '2.0', id, result: ok(result) });
      } catch (error) {
        send({ jsonrpc: '2.0', id, result: fail(String(error?.message || error)) });
      }
      return;
    }
    send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } });
  } catch (error) {
    send({ jsonrpc: '2.0', id, error: { code: -32603, message: String(error?.message || error) } });
  }
}

let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  let idx;
  while ((idx = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, idx).trim();
    buffer = buffer.slice(idx + 1);
    if (!line) continue;
    let msg;
    try { msg = JSON.parse(line); } catch { continue; }
    void handleMessage(msg);
  }
});
process.stdin.on('end', () => { /* let pending tool calls finish */ });
