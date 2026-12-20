/**
 * AI 定制开发助手路由（挂在 /api/admin/ai-dev）。
 * 复用后台鉴权：authRequired + adminRequired（demo 只读账号不能 POST）。
 * 契约详见 services/ai-dev.js 与 docs（任务状态机、{task} 返回结构）。
 */
import express from 'express';
import rateLimit from 'express-rate-limit';
import { authRequired, adminRequired } from '../auth.js';
import { config } from '../config.js';
import {
  approvePlan, cancelTask, createTask, getAiDevStatus, getTask, listTasks, parseTaskId,
  publishTask, redactSecrets, rollbackTask,
} from '../services/ai-dev.js';

const router = express.Router();

router.use(authRequired, adminRequired);

// 计划生成与实施都会调用真实模型，做一层频率限制（自动化测试环境跳过，避免影响测试）。
const aiDevLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 120,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => config.env === 'test',
  message: { error: 'AI 定制开发助手请求过于频繁，请稍后再试', code: 'RATE_LIMITED' },
});

const wrap = (fn) => async (req, res, next) => {
  try { await fn(req, res, next); } catch (error) { next(error); }
};

router.get('/status', (req, res) => {
  res.json(getAiDevStatus());
});

router.get('/tasks', (req, res) => {
  res.json({ tasks: listTasks() });
});

router.get('/tasks/:id', wrap(async (req, res) => {
  res.json({ task: getTask(parseTaskId(req.params.id)) });
}));

router.post('/tasks', aiDevLimiter, wrap(async (req, res) => {
  const task = await createTask({
    requirement: req.body?.requirement,
    actor: req.user,
    ip: req.ip || '',
  });
  res.status(201).json({ task });
}));

// 同步长请求：创建沙箱 → 模型工具循环 → npm test / npm run build → 返回最终 task。
// 期间任务状态会落库为 implementing → validating，前端可轮询 GET /status 或 /tasks。
router.post('/tasks/:id/approve-plan', aiDevLimiter, wrap(async (req, res) => {
  const task = await approvePlan(parseTaskId(req.params.id), { actor: req.user, ip: req.ip || '' });
  res.json({ task });
}));

const cancelHandler = wrap(async (req, res) => {
  const task = await cancelTask(parseTaskId(req.params.id), { actor: req.user, ip: req.ip || '' });
  res.json({ task });
});
router.post('/tasks/:id/cancel', aiDevLimiter, cancelHandler);
router.post('/tasks/:id/reject', aiDevLimiter, cancelHandler);

router.post('/tasks/:id/publish', aiDevLimiter, wrap(async (req, res) => {
  const task = await publishTask(parseTaskId(req.params.id), {
    confirm: req.body?.confirm,
    actor: req.user,
    ip: req.ip || '',
  });
  res.json({ task });
}));

router.post('/tasks/:id/rollback', aiDevLimiter, wrap(async (req, res) => {
  const task = await rollbackTask(parseTaskId(req.params.id), {
    confirm: req.body?.confirm,
    actor: req.user,
    ip: req.ip || '',
  });
  res.json({ task });
}));

// 本路由的受控错误（aiDevError：带 status/code/expose）把明确中文信息 + code 返回前端；
// 未预期错误只回通用 500，并在服务端日志脱敏后记录。
// eslint-disable-next-line no-unused-vars
router.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error?.expose && Number.isFinite(Number(error.status))) {
    const status = Number(error.status);
    const body = { error: redactSecrets(error.message || '请求失败') };
    if (error.code) body.code = error.code;
    if (status >= 500) {
      // eslint-disable-next-line no-console
      console.error(`[ai-dev] ${req.method} ${req.originalUrl} -> ${status}: ${redactSecrets(error.message || '')}`);
    }
    return res.status(status).json(body);
  }
  // eslint-disable-next-line no-console
  console.error(`[ai-dev] ${req.method} ${req.originalUrl} 未预期错误: ${redactSecrets(error?.message || String(error))}`);
  return res.status(500).json({ error: 'AI 定制开发助手内部错误，请稍后重试' });
});

export default router;
