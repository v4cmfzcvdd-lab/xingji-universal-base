import express from 'express';
import multer from 'multer';
import rateLimit from 'express-rate-limit';
import bcrypt from 'bcryptjs';
import { config } from '../config.js';
import { getDb, latestBackup, backupDatabase } from '../db.js';
import { adminRequired, authRequired } from '../auth.js';
import { logAudit } from '../services/audit.js';
import { safeText, toInt } from '../utils/helpers.js';
import {
  archiveProduct, deleteProduct, createProduct, listProducts, updateProduct,
} from '../services/products.js';
import { generateListingDraft } from '../services/ai-listing.js';
import { comparePlatformPrices } from '../services/price-compare.js';
import {
  advanceQueueForActivity, createActivity, getAdminActivity, listAllActivities, listPlugins, updateActivity,
} from '../activities/engine.js';
import { adminListOrders } from '../services/orders.js';
import {
  bindIdentityByAdmin, dismissPendingIdentityByAdmin, getBotStatus, handleBotMessage, unbindIdentityByAdmin,
} from '../services/bot.js';
import {
  latestSecurityReport, listAlerts, listSecurityReports, resolveAlert, runSecurityAudit, securityReportText,
} from '../services/ops.js';
import {
  getWechatClawbotStatus, logoutWechatClawbot, startWechatClawbotLogin, submitWechatClawbotVerifyCode,
} from '../services/wechat-clawbot.js';
import watchdog from '../services/watchdog.js';
import { schedulerStatus } from '../services/scheduler.js';
import { listNotifications, notifyOwner } from '../services/notifier.js';
import { generateDailyReport, getDashboardData } from '../services/reports.js';
import {
  confirmRelease, createRelease, decideMockRelease, getRelease, getReleaseModeInfoSafe, listReleases, markReleaseLive,
} from '../services/release.js';
import { getAdminSettings, saveAppSettings } from '../services/app-settings.js';

const router = express.Router();
const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => {
    if (!file.mimetype || !file.mimetype.startsWith('image/')) return cb(Object.assign(new Error('仅支持上传图片文件'), { status: 400 }));
    return cb(null, true);
  },
});

const listingLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 80, standardHeaders: true, legacyHeaders: false,
  message: { error: 'AI 上架请求过于频繁，请稍后再试' },
});

const adminLimiter = rateLimit({
  windowMs: 60 * 1000, limit: 600, standardHeaders: true, legacyHeaders: false,
  skip: () => config.env === 'test',
  message: { error: '请求过于频繁，请稍后再试' },
});
router.use(adminLimiter);
router.use(authRequired, adminRequired);

function viewer(req) {
  return { actorId: req.user.id, actorType: 'admin', ip: req.ip || '' };
}

function requestBaseUrl(req) {
  return config.publicBaseUrl || `${req.protocol}://${req.get('host')}`;
}

// ---------------------------------------------------------------------------
// 仪表盘
// ---------------------------------------------------------------------------
router.get('/dashboard', (req, res) => {
  const data = getDashboardData();
  const schedule = schedulerStatus();
  res.json({
    ...data,
    watchdog: watchdog.snapshot(),
    schedule: { timezone: schedule.timezone, jobs: schedule.jobs },
    notifications: listNotifications({ limit: 6 }),
    mode: { env: config.env, aiConfigured: config.aiConfigured },
  });
});

// ---------------------------------------------------------------------------
// AI 上架与比价
// ---------------------------------------------------------------------------
router.post('/ai/listing/draft', listingLimiter, upload.single('image'), asyncHandler(async (req, res) => {
  const body = req.body || {};
  const flag = body.withComparison;
  const withComparison = !['false', '0', 'off', 'no'].includes(String(flag ?? 'true').toLowerCase());
  const result = await generateListingDraft({
    barcode: safeText(body.barcode, 120),
    hintName: safeText(body.hintName, 120),
    note: safeText(body.note, 300),
    imageFile: req.file || null,
    withComparison,
  });
  logAudit({ ...viewer(req), action: 'ai_listing_draft', detail: `${result.draft.title} · ${result.draft.aiMeta.provider} · barcode=${safeText(body.barcode, 40)}` });
  res.json(result);
}));

router.post('/ai/listing/compare', asyncHandler(async (req, res) => {
  const body = req.body || {};
  const title = safeText(body.title, 80);
  if (!title) return res.status(400).json({ error: '请先填写商品标题' });
  const comparison = await comparePlatformPrices({
    title, brand: safeText(body.brand, 80), model: safeText(body.model, 80),
    spec: safeText(body.spec, 120), barcode: safeText(body.barcode, 40), category: safeText(body.category, 20),
    priceCents: Math.max(0, toInt(body.priceCents, 0)),
    marketPriceCents: Math.max(0, toInt(body.marketPriceCents, 0)),
  });
  return res.json({ comparison });
}));

// ---------------------------------------------------------------------------
// 商品管理
// ---------------------------------------------------------------------------
router.get('/products', (req, res) => {
  const products = listProducts({
    includeAll: true,
    category: safeText(req.query.category, 20),
    q: safeText(req.query.q, 40),
    sort: safeText(req.query.sort, 20) || 'new',
    limit: toInt(req.query.limit, 100),
  });
  res.json({ products });
});

router.post('/products', (req, res, next) => {
  try {
    const product = createProduct(req.body || {});
    logAudit({ ...viewer(req), action: 'product_create', detail: `#${product.id} ${product.title} ¥${(product.priceCents / 100).toFixed(2)} status=${product.status}` });
    res.status(201).json({ product });
  } catch (error) { next(error); }
});

router.put('/products/:id', (req, res, next) => {
  try {
    const product = updateProduct(req.params.id, req.body || {});
    if (!product) return res.status(404).json({ error: '商品不存在' });
    logAudit({ ...viewer(req), action: 'product_update', detail: `#${product.id} ${product.title} status=${product.status} price=${(product.priceCents / 100).toFixed(2)} stock=${product.stock}` });
    return res.json({ product });
  } catch (error) { return next(error); }
});

router.delete('/products/:id', (req, res, next) => {
  try {
    const product = archiveProduct(req.params.id);
    if (!product) return res.status(404).json({ error: '商品不存在' });
    logAudit({ ...viewer(req), action: 'product_archive', detail: `#${product.id} ${product.title}` });
    return res.json({ product });
  } catch (error) { return next(error); }
});

// 永久删除商品（需要管理员二次确认；历史订单 items 快照保留，删除记录写审计）。
router.delete('/products/:id/permanent', (req, res, next) => {
  try {
    const deleted = deleteProduct(req.params.id);
    if (!deleted) return res.status(404).json({ error: '商品不存在' });
    logAudit({ ...viewer(req), action: 'product_delete', detail: `#${deleted.product.id} ${deleted.product.title} historicalOrders=${deleted.orderRefs}` });
    return res.json({ ok: true, deleted: true, product: deleted.product, orderRefs: deleted.orderRefs });
  } catch (error) { return next(error); }
});

// ---------------------------------------------------------------------------
// 活动中心
// ---------------------------------------------------------------------------
router.get('/activity-types', (req, res) => {
  res.json({ types: listPlugins() });
});

router.get('/activities', (req, res) => {
  res.json({ activities: listAllActivities() });
});

router.post('/activities', (req, res, next) => {
  try {
    const activity = createActivity(req.body || {});
    logAudit({ ...viewer(req), action: 'activity_create', detail: `#${activity.id} ${activity.name} (${activity.type})` });
    res.status(201).json({ activity });
  } catch (error) { next(error); }
});

router.put('/activities/:id', (req, res, next) => {
  try {
    const activity = updateActivity(req.params.id, req.body || {});
    if (!activity) return res.status(404).json({ error: '活动不存在' });
    logAudit({ ...viewer(req), action: 'activity_update', detail: `#${activity.id} ${activity.name} status=${activity.status}` });
    return res.json({ activity });
  } catch (error) { return next(error); }
});

router.post('/activities/:id/queue/advance', (req, res, next) => {
  try {
    const result = advanceQueueForActivity(req.params.id);
    logAudit({ ...viewer(req), action: 'activity_queue_advance', detail: `#${req.params.id} served=${result.served?.number ?? 'none'}` });
    res.json(result);
  } catch (error) { next(error); }
});

// ---------------------------------------------------------------------------
// 订单
// ---------------------------------------------------------------------------
router.get('/orders', (req, res) => {
  res.json({ orders: adminListOrders({ limit: toInt(req.query.limit, 50), status: safeText(req.query.status, 20) }) });
});

// ---------------------------------------------------------------------------
// 系统设置（所有运行/业务/集成参数都在后台配置，数据库值优先于环境变量）
// ---------------------------------------------------------------------------
router.get('/settings', (req, res) => {
  res.json(getAdminSettings());
});

router.post('/settings', asyncHandler(async (req, res) => {
  const result = await saveAppSettings({
    values: req.body?.values && typeof req.body.values === 'object' ? req.body.values : {},
    secrets: req.body?.secrets && typeof req.body.secrets === 'object' ? req.body.secrets : {},
    adminUser: req.user,
    ip: req.ip || '',
  });
  res.json({ ok: true, ...result });
}));

// ---------------------------------------------------------------------------
// Bot 助理
// ---------------------------------------------------------------------------
router.post('/bot/simulate', asyncHandler(async (req, res) => {
  if (config.env !== 'test') return res.status(410).json({ error: '后台 Bot 模拟器已停用，请使用真实微信/企业微信通道' });
  const text = safeText(req.body?.text, 500);
  if (!text) return res.status(400).json({ error: '请输入指令' });
  const result = await handleBotMessage({ channel: 'simulator', externalId: `admin:${req.user.id}`, text, actor: req.user });
  return res.json(result);
}));

// 演示/联调：模拟一个尚未绑定的微信/企微身份发来消息，记录待确认身份，
// 管理员随后在后台「微信身份绑定」中确认。该接口不调用任何微信接口。
router.post('/bot/simulate-inbound', asyncHandler(async (req, res) => {
  if (config.env !== 'test') return res.status(410).json({ error: '演示身份模拟接口已停用' });
  const channel = safeText(req.body?.channel || 'wecom_bot', 24) || 'wecom_bot';
  if (!['wecom_bot', 'wecom', 'relay'].includes(channel)) return res.status(400).json({ error: '仅支持模拟 wecom_bot / wecom / relay 身份' });
  const externalId = safeText(req.body?.externalId || 'demo-owner', 128) || 'demo-owner';
  const text = safeText(req.body?.text ?? '帮助', 500) || '帮助';
  const result = await handleBotMessage({ channel, externalId, text, meta: { rawType: 'text', messageLabel: text } });
  logAudit({ ...viewer(req), action: 'bot_simulate_inbound', detail: `${channel}:${externalId} intent=${result.intent}` });
  return res.json({ ok: true, channel, externalId, result });
}));

// 身份绑定：只接受已经由官方回调记录过的发送者身份，由当前登录管理员确认。
// 企业微信智能机器人没有「对话内绑定码」；官方只把 from.userid 作为身份交给机器人。
router.post('/bot/bind', asyncHandler(async (req, res) => {
  const binding = bindIdentityByAdmin({
    channel: safeText(req.body?.channel, 30),
    externalId: safeText(req.body?.externalId, 160),
    adminUser: req.user,
  });
  res.json({ ok: true, binding });
}));

router.post('/bot/unbind', asyncHandler(async (req, res) => {
  const result = unbindIdentityByAdmin({
    channel: safeText(req.body?.channel, 30),
    externalId: safeText(req.body?.externalId, 160),
    adminUser: req.user,
  });
  res.json({ ok: true, ...result });
}));

router.post('/bot/pending/dismiss', asyncHandler(async (req, res) => {
  const result = dismissPendingIdentityByAdmin({
    channel: safeText(req.body?.channel, 30),
    externalId: safeText(req.body?.externalId, 160),
    adminUser: req.user,
  });
  res.json({ ok: true, ...result });
}));

router.get('/bot/status', (req, res) => {
  const status = getBotStatus();
  const clawbot = getWechatClawbotStatus();
  status.channels.wechatClawbot = clawbot.connected;
  status.wechatClawbot = clawbot;
  res.json(status);
});

// 微信 ClawBot（微信个人号官方 Bot/iLink）：管理员扫码直接绑定自己的微信身份。
router.post('/bot/wechat-clawbot/qr', asyncHandler(async (req, res) => {
  const status = await startWechatClawbotLogin(req.user);
  logAudit({ ...viewer(req), action: 'wechat_clawbot_qr_start', detail: `admin=${req.user.id}` });
  res.json({ ok: true, ...status });
}));

router.get('/bot/wechat-clawbot/status', (req, res) => {
  res.json(getWechatClawbotStatus());
});

router.post('/bot/wechat-clawbot/verify-code', asyncHandler(async (req, res) => {
  const status = await submitWechatClawbotVerifyCode(safeText(req.body?.code, 12));
  res.json({ ok: true, ...status });
}));

router.post('/bot/wechat-clawbot/logout', asyncHandler(async (req, res) => {
  const status = await logoutWechatClawbot(req.user);
  res.json({ ok: true, ...status });
}));


// ---------------------------------------------------------------------------
// 运维安全
// ---------------------------------------------------------------------------
router.get('/ops/status', asyncHandler(async (req, res) => {
  const releaseInfo = await getReleaseModeInfoSafe();
  const schedule = schedulerStatus();
  res.json({
    latestReport: latestSecurityReport(),
    reports: listSecurityReports(8),
    watchdog: watchdog.snapshot(),
    alerts: listAlerts({ limit: 20 }),
    openAlerts: listAlerts({ limit: 20, status: 'open' }),
    backup: latestBackup(),
    notifications: listNotifications({ limit: 10 }),
    jobs: schedule.jobs,
    externalWatchdog: schedule.externalWatchdog,
    release: releaseInfo,
    mode: {
      env: config.env, aiConfigured: config.aiConfigured,
      wecomSend: config.wecomConfigured, webhook: Boolean(config.bot.webhookUrl),
    },
  });
}));

router.post('/ops/audit', asyncHandler(async (req, res) => {
  const deep = req.body?.deep !== false;
  const report = await runSecurityAudit({ deep, triggerSource: 'manual' });
  logAudit({ ...viewer(req), action: 'ops_audit', detail: `score=${report.score} severity=${report.severity} deep=${deep}` });
  let notification = null;
  if (['critical', 'high'].includes(report.severity)) {
    notification = await notifyOwner({
      kind: 'security_alert',
      title: `【手动安全巡检】发现${report.severity === 'critical' ? '严重' : '高风险'}项 · 评分 ${report.score}`,
      content: `${report.summary}\n\n${report.findings.slice(0, 4).map((f) => `- ${f.title}：${f.detail}`).join('\n')}`,
    });
  }
  res.json({ report, alerts: listAlerts({ limit: 20, status: 'open' }), notification });
}));

router.post('/ops/report/send', asyncHandler(async (req, res) => {
  const report = generateDailyReport();
  const notification = await notifyOwner({ kind: 'daily_report', title: report.title, content: report.content });
  logAudit({ ...viewer(req), action: 'daily_report_send', detail: `channel=${notification.channel} status=${notification.status}` });
  res.json({
    report: { title: report.title, content: report.content, generatedAt: report.generatedAt },
    notification,
  });
}));

router.post('/ops/backup', asyncHandler(async (req, res) => {
  const result = await backupDatabase('manual');
  logAudit({ ...viewer(req), action: 'ops_backup', detail: result.ok ? result.filename : result.error });
  res.json({ backup: result, latest: latestBackup() });
}));

router.post('/ops/notifications/test', asyncHandler(async (req, res) => {
  const notification = await notifyOwner({
    kind: 'test',
    title: '【测试】星集优选通知通道',
    content: '这是一条来自管理后台的测试消息。收到说明你的微信 ClawBot（或企业微信/Webhook）通知通道已打通。',
  });
  logAudit({ ...viewer(req), action: 'notify_channel_test', detail: `channel=${notification.channel} status=${notification.status}` });
  res.json({ notification });
}));

router.post('/alerts/:id/resolve', (req, res) => {
  const alert = resolveAlert(req.params.id, req.user.id);
  if (!alert) return res.status(404).json({ error: '告警不存在' });
  logAudit({ ...viewer(req), action: 'alert_resolve', detail: `#${alert.id}` });
  return res.json({ alert });
});

// ---------------------------------------------------------------------------
// 小程序发布中心
// ---------------------------------------------------------------------------
router.get('/releases', asyncHandler(async (req, res) => {
  res.json({ releases: listReleases(15), info: await getReleaseModeInfoSafe() });
}));

router.get('/releases/:id', (req, res) => {
  const job = getRelease(req.params.id);
  if (!job) return res.status(404).json({ error: '发布任务不存在' });
  return res.json({ release: job });
});

router.post('/releases', (req, res, next) => {
  try {
    const result = createRelease({
      version: req.body?.version, note: req.body?.note, requestedBy: req.user, requestBaseUrl: requestBaseUrl(req),
    });
    res.status(201).json(result);
  } catch (error) { next(error); }
});

router.post('/releases/:id/mock-decision', (req, res, next) => {
  try {
    const release = decideMockRelease(req.params.id, {
      approved: Boolean(req.body?.approved), reason: safeText(req.body?.reason, 200), user: req.user,
    });
    res.json({ release });
  } catch (error) { next(error); }
});

router.post('/releases/:id/mark-live', (req, res, next) => {
  try {
    const release = markReleaseLive(req.params.id, req.user);
    res.json({ release });
  } catch (error) { next(error); }
});

// ---------------------------------------------------------------------------
// 账号安全
// ---------------------------------------------------------------------------
router.post('/account/password', asyncHandler(async (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (typeof currentPassword !== 'string' || typeof newPassword !== 'string') {
    return res.status(400).json({ error: '请填写当前密码与新密码' });
  }
  const row = getDb().prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  const ok = row?.password_hash && await bcrypt.compare(currentPassword, row.password_hash);
  if (!ok) return res.status(400).json({ error: '当前密码不正确' });
  if (newPassword.length < 10 || newPassword.length > 72 || !/[A-Za-z]/.test(newPassword) || !/\d/.test(newPassword)) {
    return res.status(400).json({ error: '新密码需为 10-72 位，且同时包含字母和数字' });
  }
  if (newPassword === currentPassword) return res.status(400).json({ error: '新密码不能与当前密码相同' });
  const hash = await bcrypt.hash(newPassword, 10);
  getDb().prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, req.user.id);
  logAudit({ ...viewer(req), action: 'admin_password_change', detail: 'admin password updated' });
  return res.json({ ok: true, message: '密码已更新，请妥善保管新密码' });
}));

export default router;
