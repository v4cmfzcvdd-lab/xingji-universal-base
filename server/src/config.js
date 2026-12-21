import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const ROOT_DIR = path.resolve(__dirname, '..', '..');
export const SERVER_DIR = path.resolve(__dirname, '..');
dotenv.config({ path: path.join(ROOT_DIR, '.env') });

const bool = (value, fallback = false) => {
  if (value === undefined || value === null || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).toLowerCase());
};
const num = (value, fallback) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};
const nonNegNum = (value, fallback) => {
  if (value === undefined || value === null || value === '') return fallback;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};
const list = (value) => String(value || '')
  .split(',')
  .map((item) => item.trim())
  .filter(Boolean);

export const DEFAULT_ADMIN_USERNAME = 'admin';
export const DEFAULT_ADMIN_PASSWORD = 'Xingji@2026';
export const DEFAULT_JWT_SECRET = 'xingji-dev-secret-change-me-in-production';
export const APP_VERSION = '0.1.1';

const dataDir = path.resolve(ROOT_DIR, process.env.DATA_DIR || 'data');

export const config = {
  env: process.env.NODE_ENV || 'development',
  isProd: process.env.NODE_ENV === 'production',
  port: num(process.env.PORT, 8787),
  host: process.env.HOST || '127.0.0.1',
  appVersion: APP_VERSION,
  publicBaseUrl: (process.env.PUBLIC_BASE_URL || '').replace(/\/$/, ''),
  // 小程序请求后端的 API 地址；真实 CI 发布时会写入 miniprogram/config.runtime.js。
  miniprogram: {
    apiBaseUrl: (process.env.MINIPROGRAM_API_BASE_URL || '').replace(/\/$/, ''),
  },
  corsOrigins: list(process.env.CORS_ORIGINS),
  shippingFeeCents: nonNegNum(process.env.SHIPPING_FEE_CENTS, 800),
  freeShippingThresholdCents: nonNegNum(process.env.FREE_SHIPPING_THRESHOLD_CENTS, 9900),
  // 消费积分规则：每实付 1 元获得多少积分（可在后台「系统设置」中修改）。
  pointsPerYuan: Number.isFinite(Number(process.env.POINTS_PER_YUAN)) && process.env.POINTS_PER_YUAN !== '' && process.env.POINTS_PER_YUAN !== undefined
    ? Math.max(0, Number(process.env.POINTS_PER_YUAN)) : 1,
  dataDir,
  dbPath: process.env.DB_PATH || path.join(dataDir, 'xingji.db'),
  uploadDir: path.join(dataDir, 'uploads'),
  backupDir: path.join(dataDir, 'backups'),
  webDist: path.join(ROOT_DIR, 'web', 'dist'),
  publicDir: path.join(SERVER_DIR, 'public'),
  jwtSecret: process.env.JWT_SECRET || DEFAULT_JWT_SECRET,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '30d',
  adminUsername: process.env.ADMIN_USERNAME || DEFAULT_ADMIN_USERNAME,
  adminPassword: process.env.ADMIN_PASSWORD || DEFAULT_ADMIN_PASSWORD,
  adminName: process.env.ADMIN_NAME || '星集老板',
  // 仅用于自动化测试/首次测试数据；生产默认不写入任何演示数据。
  seedDemo: bool(process.env.SEED_DEMO, false),
  // 临时 H5 预览/演示入口：开启后普通浏览器可自动以游客身份进入商城（正式上线前应关闭）。
  h5GuestAccess: bool(process.env.H5_GUEST_ACCESS, false),
  ai: {
    apiKey: process.env.AI_API_KEY || '',
    baseUrl: (process.env.AI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, ''),
    model: process.env.AI_MODEL || 'gpt-4o-mini',
    visionModel: process.env.AI_VISION_MODEL || process.env.AI_MODEL || 'gpt-4o-mini',
    timeoutMs: num(process.env.AI_TIMEOUT_MS, 120000),
  },
  // AI 定制开发助手：默认发布目标为项目根目录；AI_DEV_ROOT_DIR（或 AI_DEV_ROOT）可覆盖（测试指向临时项目）。
  // 仅允许 NODE_ENV=test 且显式开启 AI_DEV_STUB=1 时使用本地 mock 模型验证工具循环。
  aiDev: {
    rootDir: path.resolve(ROOT_DIR, process.env.AI_DEV_ROOT_DIR || process.env.AI_DEV_ROOT || '.'),
    maxSteps: Math.max(1, Math.min(60, num(process.env.AI_DEV_MAX_STEPS, 24))),
    implementTimeoutMs: Math.max(10_000, num(process.env.AI_DEV_IMPLEMENT_TIMEOUT_MS, 15 * 60 * 1000)),
    testTimeoutMs: num(process.env.AI_DEV_TEST_TIMEOUT_MS, 10 * 60 * 1000),
    buildTimeoutMs: num(process.env.AI_DEV_BUILD_TIMEOUT_MS, 10 * 60 * 1000),
    outputLimit: Math.max(2000, Math.min(200000, num(process.env.AI_DEV_OUTPUT_LIMIT, 20000))),
    maxFileBytes: Math.max(4096, Math.min(2 * 1024 * 1024, num(process.env.AI_DEV_MAX_FILE_BYTES, 512 * 1024))),
    stub: bool(process.env.AI_DEV_STUB, false),
  },
  priceSourceLabel: process.env.PRICE_SOURCE_LABEL || '多平台比价',
  // 远程 MCP（供支持 MCP 的客户端接入）：用独立随机 token 通过 HTTPS 访问；未配置则拒绝所有调用。
  mcp: { token: process.env.MCP_TOKEN || '' },
  // 授权比价 API（由用户在后台填写；接口契约见 docs/WECHAT_PAY_SETUP.md 与 price-compare.js）
  priceCompare: {
    endpoint: (process.env.PRICE_COMPARE_ENDPOINT || '').replace(/\/+$/, ''),
    apiKey: process.env.PRICE_COMPARE_API_KEY || '',
    timeoutMs: num(process.env.PRICE_COMPARE_TIMEOUT_MS, 10000),
  },
  wecom: {
    corpId: process.env.WECOM_CORP_ID || '',
    agentId: process.env.WECOM_AGENT_ID || '',
    secret: process.env.WECOM_SECRET || '',
    token: process.env.WECOM_TOKEN || '',
    encodingAesKey: process.env.WECOM_ENCODING_AES_KEY || '',
    toUser: process.env.WECOM_TO_USER || '@all',
  },
  // 企业微信「智能机器人」（官方 Bot，区别于上面的自建应用）。
  // 官方只支持两种 API 模式二选一：长连接（BotID + Secret）或接收消息 URL 回调（Token + EncodingAESKey）。
  wecomBot: (() => {
    const botId = process.env.WECOM_BOT_ID || '';
    const secret = process.env.WECOM_BOT_SECRET || '';
    const urlToken = process.env.WECOM_BOT_TOKEN || '';
    const urlEncodingAesKey = process.env.WECOM_BOT_ENCODING_AES_KEY || '';
    const requestedMode = String(process.env.WECOM_BOT_MODE || '').trim().toLowerCase();
    let mode = 'none';
    if (requestedMode === 'disabled' || requestedMode === 'none' || requestedMode === 'off') mode = 'none';
    else if (requestedMode === 'long_connection' || requestedMode === 'url_callback') mode = requestedMode;
    else if (botId && secret) mode = 'long_connection';
    else if (urlToken && urlEncodingAesKey) mode = 'url_callback';
    return {
      mode,
      botId,
      secret,
      urlToken,
      urlEncodingAesKey,
      wsUrl: process.env.WECOM_BOT_WS_URL || '',
      // 可选：老板在企业微信通讯录里的明文 userid；或智能机器人返回的加密 open_userid。
      ownerUserId: process.env.WECOM_OWNER_USERID || '',
      ownerOpenUserId: process.env.WECOM_OWNER_OPEN_USERID || '',
      longConnectionConfigured: mode === 'long_connection' && Boolean(botId && secret),
      urlCallbackConfigured: mode === 'url_callback' && Boolean(urlToken && urlEncodingAesKey),
    };
  })(),
  wechat: {
    appId: process.env.WECHAT_APPID || '',
    appSecret: process.env.WECHAT_APP_SECRET || '',
  },
  // 公众号（H5 微信内登录与 JSAPI 支付）
  wechatOfficial: {
    appId: process.env.WECHAT_OFFICIAL_APPID || '',
    appSecret: process.env.WECHAT_OFFICIAL_APPSECRET || '',
  },
  // 微信支付 APIv3（JSAPI：小程序与 H5 微信内）
  pay: {
    mchId: process.env.WECHAT_PAY_MCHID || '',
    apiV3Key: process.env.WECHAT_PAY_APIV3_KEY || '',
    merchantSerialNo: process.env.WECHAT_PAY_MERCHANT_SERIAL_NO || '',
    merchantPrivateKey: process.env.WECHAT_PAY_MERCHANT_PRIVATE_KEY || '',
    wechatPayPublicKeyId: process.env.WECHAT_PAY_PUBLIC_KEY_ID || '',
    wechatPayPublicKey: process.env.WECHAT_PAY_PUBLIC_KEY || '',
    notifyUrl: process.env.WECHAT_PAY_NOTIFY_URL || '',
  },
  bot: {
    relayToken: process.env.BOT_RELAY_TOKEN || '',
    relayOwnerId: process.env.BOT_RELAY_OWNER_ID || '',
    webhookUrl: process.env.BOT_WEBHOOK_URL || '',
    webhookToken: process.env.BOT_WEBHOOK_TOKEN || '',
  },
  release: {
    // 生产固定走微信 CI 上传；仅 NODE_ENV=test 的自动化测试允许 mock。
    mode: process.env.RELEASE_MODE || 'wechat-ci',
    autoApprove: bool(process.env.RELEASE_AUTO_APPROVE, true),
    appId: process.env.WECHAT_APPID || '',
    privateKeyPath: process.env.WECHAT_CI_PRIVATE_KEY_PATH || '',
    projectPath: process.env.WECHAT_CI_PROJECT_PATH || path.join(ROOT_DIR, 'miniprogram'),
    qrTtlMinutes: num(process.env.RELEASE_QR_TTL_MINUTES, 15),
    robot: num(process.env.WECHAT_CI_ROBOT, 1),
    mockUploadMs: nonNegNum(process.env.RELEASE_MOCK_UPLOAD_MS, 1200),
    mockReviewMs: nonNegNum(process.env.RELEASE_MOCK_REVIEW_MS, 2200),
  },
  watchdog: {
    enabled: bool(process.env.WATCHDOG_ENABLED, true),
    intervalMs: num(process.env.WATCHDOG_INTERVAL_MS, 15000),
    consecutive: num(process.env.WATCHDOG_CONSECUTIVE, 2),
    cooldownMs: num(process.env.WATCHDOG_COOLDOWN_MS, 15 * 60 * 1000),
    heapWarnPct: num(process.env.WATCHDOG_HEAP_WARN_PCT, 88),
    heapCriticalPct: num(process.env.WATCHDOG_HEAP_CRITICAL_PCT, 96),
    rssWarnPct: num(process.env.WATCHDOG_RSS_WARN_PCT, 88),
    rssCriticalPct: num(process.env.WATCHDOG_RSS_CRITICAL_PCT, 96),
    diskWarnPct: num(process.env.WATCHDOG_DISK_WARN_PCT, 85),
    diskCriticalPct: num(process.env.WATCHDOG_DISK_CRITICAL_PCT, 93),
    eventLoopWarnMs: num(process.env.WATCHDOG_EVENT_LOOP_WARN_MS, 300),
    eventLoopCriticalMs: num(process.env.WATCHDOG_EVENT_LOOP_CRITICAL_MS, 1000),
  },
  ops: {
    skipDependencyAudit: bool(process.env.OPS_SKIP_DEPENDENCY_AUDIT, false),
    auditHour: nonNegNum(process.env.OPS_AUDIT_HOUR, 8),
    auditMinute: nonNegNum(process.env.OPS_AUDIT_MINUTE, 30),
    reportHour: nonNegNum(process.env.OPS_REPORT_HOUR, 9),
    reportMinute: nonNegNum(process.env.OPS_REPORT_MINUTE, 0),
    backupHour: nonNegNum(process.env.OPS_BACKUP_HOUR, 3),
    backupMinute: nonNegNum(process.env.OPS_BACKUP_MINUTE, 30),
    publicDomain: process.env.PUBLIC_DOMAIN || '',
    timezone: 'Asia/Shanghai',
  },
  wecomConfigured: Boolean(process.env.WECOM_CORP_ID && process.env.WECOM_AGENT_ID && process.env.WECOM_SECRET),
  botCallbackConfigured: Boolean(process.env.WECOM_TOKEN && process.env.WECOM_ENCODING_AES_KEY && process.env.WECOM_CORP_ID),
  aiConfigured: Boolean(process.env.AI_API_KEY),
  wechatOfficialConfigured: Boolean(process.env.WECHAT_OFFICIAL_APPID && process.env.WECHAT_OFFICIAL_APPSECRET),
  wechatPayConfigured: Boolean(process.env.WECHAT_PAY_MCHID && process.env.WECHAT_PAY_APIV3_KEY && process.env.WECHAT_PAY_MERCHANT_SERIAL_NO && process.env.WECHAT_PAY_MERCHANT_PRIVATE_KEY && process.env.WECHAT_PAY_PUBLIC_KEY),
};
