import crypto from 'node:crypto';
import { config } from '../config.js';
import { getSetting, setSetting } from '../db.js';
import { nowIso } from '../utils/time.js';
import { logAudit } from './audit.js';

/**
 * 管理后台「系统设置」中心。
 *
 * 设计要点：
 *  - 所有运行/业务/集成参数在后台维护，写入 settings 表（key = app_settings）；
 *  - 环境变量只作为首次启动的默认值（env fallback），数据库值优先；
 *  - 只有进程启动级参数（NODE_ENV / PORT / HOST / DATA_DIR / DB_PATH /
 *    初始管理员与初始 JWT 密钥等）仍必须由 .env 提供；它们决定进程如何启动。
 *  - 密钥字段只写不读：后台 GET 只返回是否已配置及来源，不返回明文。
 *  - 保存后热应用到运行时；微信 Bot 长连接会根据凭据变化自动重连；定时任务与
 *    看门狗通过 reloadSchedulerSettings() 重载；JWT 密钥修改会使现有会话失效。
 */
const SETTING_KEY = 'app_settings';
export const BOOTSTRAP_NOTE = '环境变量仅作为首次启动的默认值；本页保存后写入数据库并优先于环境变量。进程启动级参数（NODE_ENV、PORT、HOST、DATA_DIR、DB_PATH、初始管理员账号/密码）仍需在部署环境中设置，不能热修改。';

const GROUP_DEFS = [
  { key: 'store', label: '基础与运营', description: '运费、包邮门槛、消费积分与对外访问地址；保存后结算与商城展示立即生效。' },
  { key: 'ai', label: 'AI 与比价', description: 'OpenAI 兼容大模型（含视觉）与授权比价 API；API Key 均只写不读。未配置 AI Key 时生产环境 AI 上架不可用；未配置比价 API 时生产环境不会返回任何比价行情。' },
  { key: 'miniprogram', label: '小程序与发布', description: '小程序 AppID/Secret、CI 上传密钥路径与项目目录；生产固定使用微信 CI 真实上传。' },
  { key: 'pay', label: '微信登录与支付', description: '公众号 AppID/Secret（H5 微信内 OAuth 登录）、微信支付 APIv3 商户号/证书/公钥/回调地址。' },
  { key: 'bot', label: '企业微信 Bot 与通知', description: '企业微信智能机器人、自建应用、中继与通知 Webhook；长连接参数变更后自动重连。' },
  { key: 'security', label: '安全与访问', description: 'JWT 签名密钥与有效期、跨域白名单。修改 JWT 密钥会使现有登录立即失效。' },
  { key: 'ops', label: '运维、定时与看门狗', description: '每日巡检/日报/备份时间、看门狗阈值与依赖审计开关；保存后调度自动重载。' },
];

/**
 * 字段定义。path 同时是保存在 app_settings JSON 中的 key、也是 config 中的路径。
 * type: string | textarea | number | boolean | select | secret | list
 * validator: url | wsUrl | jwtExpires | origins | 其他由 type 决定
 */
export const SETTING_FIELDS = [
  // ---------------------------- 基础与运营 ----------------------------
  { path: 'shippingFeeCents', group: 'store', label: '运费（分）', type: 'number', min: 0, max: 100000000, step: 1, unit: '分', help: '订单未达到包邮门槛时收取的运费；H5 与小程序从 /api/meta 实时读取。' },
  { path: 'freeShippingThresholdCents', group: 'store', label: '包邮门槛（分）', type: 'number', min: 0, max: 100000000, step: 1, unit: '分', help: '商品小计达到该金额免运费；0 表示全部包邮。' },
  { path: 'pointsPerYuan', group: 'store', label: '消费积分（积分/元）', type: 'number', min: 0, max: 100, step: 1, unit: '积分/元', help: '订单支付成功后，按「实付金额（元）× 该值，向下取整」发放积分；0 表示不发放。' },
  { path: 'publicBaseUrl', group: 'store', label: '对外访问地址（PUBLIC_BASE_URL）', type: 'string', validator: 'url', placeholder: 'https://mall.example.com', help: '公网 HTTPS 域名：用于公众号 OAuth 回调、微信支付回调兜底地址、发布二维码/分享/邀请链接、看门狗外部访问检查，以及小程序 API 地址的默认回退。' },

  // ---------------------------- AI 与比价 ----------------------------
  { path: 'ai.apiKey', group: 'ai', label: 'AI API Key', type: 'secret', help: 'OpenAI 兼容接口密钥。生产环境必须配置真实模型 Key；留空时 AI 上架/Bot 自由问答不可用（测试环境保留本地规则生成夹具）。' },
  { path: 'ai.baseUrl', group: 'ai', label: 'AI Base URL', type: 'string', validator: 'url', required: true, placeholder: 'https://api.openai.com/v1', help: 'OpenAI 兼容 Chat Completions 接口根地址。' },
  { path: 'ai.model', group: 'ai', label: '文本模型', type: 'string', required: true, help: '用于生成商品文案、Bot 自由问答的模型名。' },
  { path: 'ai.visionModel', group: 'ai', label: '视觉模型', type: 'string', required: true, help: '照片上架识别图片时使用的视觉模型名；可与文本模型相同。' },
  { path: 'ai.timeoutMs', group: 'ai', label: 'AI 超时（毫秒）', type: 'number', min: 1000, max: 180000, step: 1000, unit: 'ms', help: '调用大模型的超时时间，默认 120000ms；视觉识别图片较慢，建议不少于 120000ms。超时/失败会报错且不保存草稿。' },
  { path: 'priceSourceLabel', group: 'ai', label: '比价来源标识', type: 'string', help: '商品详情与后台比价弹窗显示的来源标签；请填写实际授权数据源名称（如「XX 授权比价」）。' },
  { path: 'priceCompare.endpoint', group: 'ai', label: '授权比价 API 地址', type: 'string', validator: 'url', placeholder: 'https://price.example.com/v1/quotes', help: 'POST JSON：{title, category, priceCents, marketPriceCents}，Authorization: Bearer <API Key>；返回 JSON 数组或 {quotes:[{platform, shopName, priceCents, shippingCents, rating, sales, url}]}。接入后生产环境的多平台比价使用此真实数据源；详细契约见 docs/WECHAT_PAY_SETUP.md。' },
  { path: 'priceCompare.apiKey', group: 'ai', label: '授权比价 API Key', type: 'secret', help: '以 Bearer Token 方式发送给上面的授权比价接口；只写不读。数据源不需要鉴权时可留空。' },
  { path: 'priceCompare.timeoutMs', group: 'ai', label: '比价 API 超时（毫秒）', type: 'number', min: 1000, max: 60000, step: 500, unit: 'ms', help: '调用授权比价 API 的超时时间；超时不会中断 AI 上架，只会在该草稿上提示比价失败。' },

  // ---------------------------- 小程序与发布 ----------------------------
  { path: 'miniprogram.apiBaseUrl', group: 'miniprogram', label: '小程序 API 地址（HTTPS）', type: 'string', validator: 'url', placeholder: 'https://mall.example.com', help: '小程序请求后端的公网 HTTPS 地址；真实 CI 发布时自动写入 miniprogram/config.runtime.js。留空则回退到「对外访问地址」；生产真实发布要求 HTTPS。' },
  { path: 'wechat.appId', group: 'miniprogram', label: '小程序 AppID', type: 'string', help: '微信公众平台 → 开发设置 → AppID。用于小程序登录 jscode2session 与 CI 上传（与发布服务的 AppID 同步）。' },
  { path: 'wechat.appSecret', group: 'miniprogram', label: '小程序 AppSecret', type: 'secret', help: '用于 wx.login 的 jscode2session 换取 openid；仅后台保存，不回显。' },
  { path: 'release.privateKeyPath', group: 'miniprogram', label: 'CI 上传密钥路径', type: 'string', placeholder: '/etc/xingji/private.wx.key', help: '服务器上小程序代码上传密钥文件的路径（不要放在公开目录；权限 600）。' },
  { path: 'release.projectPath', group: 'miniprogram', label: '小程序项目目录', type: 'string', required: true, help: '服务器上的 miniprogram 目录绝对路径或相对仓库根目录的路径（需包含 project.config.json 与 config.runtime.js）。' },
  { path: 'release.qrTtlMinutes', group: 'miniprogram', label: '发布二维码有效期（分钟）', type: 'number', min: 1, max: 1440, step: 1, unit: '分钟' },
  { path: 'release.robot', group: 'miniprogram', label: 'CI 上传机器人编号', type: 'number', min: 1, max: 30, step: 1 },

  // ---------------------------- 微信登录与支付 ----------------------------
  { path: 'wechatOfficial.appId', group: 'pay', label: '公众号 AppID', type: 'string', help: '已认证服务号/公众号 AppID，用于 H5 微信内 OAuth 登录与 JSAPI 支付；网页授权域名需配置为当前 H5 域名。' },
  { path: 'wechatOfficial.appSecret', group: 'pay', label: '公众号 AppSecret', type: 'secret', help: '用于公众号 OAuth 换取 openid；仅后台保存。' },
  { path: 'pay.mchId', group: 'pay', label: '微信支付商户号（mchid）', type: 'string' },
  { path: 'pay.apiV3Key', group: 'pay', label: 'APIv3 密钥', type: 'secret', help: '商户平台设置的 32 位 APIv3 密钥，用于回调解密与验签。' },
  { path: 'pay.merchantSerialNo', group: 'pay', label: '商户证书序列号', type: 'string', help: '商户平台 API 证书的序列号（不是证书内容）。' },
  { path: 'pay.merchantPrivateKey', group: 'pay', label: '商户 API 私钥（PEM）', type: 'secret', multiline: true, help: '商户 API 证书对应的私钥 PEM（apiclient_key.pem 内容），仅后台保存。' },
  { path: 'pay.wechatPayPublicKeyId', group: 'pay', label: '微信支付公钥 ID（可选）', type: 'string', help: '使用微信支付公钥模式时填写 PUB_KEY_ID_...；用于校验回调的 Wechatpay-Serial。' },
  { path: 'pay.wechatPayPublicKey', group: 'pay', label: '微信支付公钥 / 平台证书（PEM）', type: 'secret', multiline: true, help: '从商户平台下载的微信支付公钥 PEM；如使用平台证书模式，也可填平台证书 PEM。用于验证支付回调签名。' },
  { path: 'pay.notifyUrl', group: 'pay', label: '支付回调地址（可选）', type: 'string', validator: 'url', placeholder: 'https://mall.example.com/api/payments/wechat/notify', help: '留空时使用「对外访问地址 + /api/payments/wechat/notify」；必须公网 HTTPS 且备案域名与商户平台配置一致。' },

  // ---------------------------- 微信 Bot ----------------------------
  { path: 'wecomBot.mode', group: 'bot', label: '智能机器人接入模式', type: 'select', options: [{ value: 'none', label: '关闭' }, { value: 'long_connection', label: '长连接（推荐，无需公网）' }, { value: 'url_callback', label: 'URL 回调（需公网 HTTPS）' }], help: '官方 API 模式二选一；保存后长连接会自动按新凭据重连（同一 BotID 同时只能一条连接）。' },
  { path: 'wecomBot.botId', group: 'bot', label: 'BotID', type: 'string', help: '企微管理后台 → 智能专区 → 智能机器人 → 详情 → API 模式 → 长连接。' },
  { path: 'wecomBot.secret', group: 'bot', label: 'Bot Secret（长连接）', type: 'secret' },
  { path: 'wecomBot.wsUrl', group: 'bot', label: '长连接地址', type: 'string', validator: 'wsUrl', placeholder: 'wss://openws.work.weixin.qq.com', help: '公有云留空即使用官方默认地址；私有化部署才需修改。' },
  { path: 'wecomBot.urlToken', group: 'bot', label: 'URL 回调 Token', type: 'secret', help: '智能机器人 URL 回调专用 Token（不是自建应用的 WECOM_TOKEN）。' },
  { path: 'wecomBot.urlEncodingAesKey', group: 'bot', label: 'URL 回调 EncodingAESKey', type: 'secret', help: '43 位 EncodingAESKey；智能机器人回调 receiveid 为空字符串。' },
  { path: 'wecomBot.ownerUserId', group: 'bot', label: '老板明文 userid（自动授权，可选）', type: 'string', help: '超管创建的机器人 from.userid 为明文；填写后该身份首次发消息自动授权。' },
  { path: 'wecomBot.ownerOpenUserId', group: 'bot', label: '老板 open_userid（自动授权，可选）', type: 'string', help: '成员创建的机器人返回加密 open_userid；直接填官方返回值即可自动授权。' },
  { path: 'wecom.corpId', group: 'bot', label: '企业 ID / CorpID', type: 'string', help: '自建应用（可选）与智能机器人加密 userid 转换均使用。' },
  { path: 'wecom.agentId', group: 'bot', label: '自建应用 AgentId', type: 'string', help: '可选：用于自建应用主动消息与 open_userid → userid 转换（需成员在应用可见范围）。' },
  { path: 'wecom.secret', group: 'bot', label: '自建应用 Secret', type: 'secret' },
  { path: 'wecom.token', group: 'bot', label: '自建应用回调 Token', type: 'secret', help: '仅 /api/bot/wecom（XML 回调）使用；与智能机器人 Token 不通用。' },
  { path: 'wecom.encodingAesKey', group: 'bot', label: '自建应用 EncodingAESKey', type: 'secret' },
  { path: 'wecom.toUser', group: 'bot', label: '主动消息接收人', type: 'string', placeholder: '@all', help: '企业微信应用消息接收人，多个用 | 分隔；@all 表示应用可见范围全部。' },
  { path: 'bot.relayToken', group: 'bot', label: 'Bot 中继 Token', type: 'secret', help: 'POST /api/bot/relay 的 Bearer Token；留空则中继入口关闭。' },
  { path: 'bot.relayOwnerId', group: 'bot', label: '中继老板身份（自动授权，可选）', type: 'string', help: '中继桥接侧提供的老板稳定 ID（from 值）；填写后自动授权。' },
  { path: 'bot.webhookUrl', group: 'bot', label: '通知 Webhook 地址', type: 'secret', validator: 'url', help: '通用通知 Webhook（企业微信群机器人等）；URL 含密钥，按密文保存。' },
  { path: 'bot.webhookToken', group: 'bot', label: '通知 Webhook Token', type: 'secret', help: '可选：以 Authorization: Bearer 形式发送给 Webhook。' },

  // ---------------------------- 安全与访问 ----------------------------
  { path: 'jwtSecret', group: 'security', label: 'JWT 签名密钥', type: 'secret', help: '修改后现有登录会话立即失效，需要重新登录。留空保存会回退到部署环境中的 JWT_SECRET。' },
  { path: 'jwtExpiresIn', group: 'security', label: '登录有效期', type: 'string', validator: 'jwtExpires', required: true, placeholder: '30d', help: 'jsonwebtoken 过期时间格式，如 30d、12h、3600（秒）。' },
  { path: 'corsOrigins', group: 'security', label: '跨域白名单（CORS_ORIGINS）', type: 'list', restart: true, placeholder: 'https://h5.example.com, https://m.example.com', help: '逗号分隔的允许来源；留空不开 CORS；* 表示任意来源。修改后需重启 Node 进程生效。' },

  // ---------------------------- 运维、定时与看门狗 ----------------------------
  { path: 'ops.skipDependencyAudit', group: 'ops', label: '跳过深度巡检依赖审计', type: 'boolean', help: '开启后深度巡检不执行 npm audit（离线环境可用；不建议长期开启）。' },
  { path: 'ops.auditHour', group: 'ops', label: '每日巡检 小时', type: 'number', min: 0, max: 23, step: 1 },
  { path: 'ops.auditMinute', group: 'ops', label: '每日巡检 分钟', type: 'number', min: 0, max: 59, step: 1 },
  { path: 'ops.reportHour', group: 'ops', label: '每日经营日报 小时', type: 'number', min: 0, max: 23, step: 1 },
  { path: 'ops.reportMinute', group: 'ops', label: '每日经营日报 分钟', type: 'number', min: 0, max: 59, step: 1 },
  { path: 'ops.backupHour', group: 'ops', label: '每日备份 小时', type: 'number', min: 0, max: 23, step: 1 },
  { path: 'ops.backupMinute', group: 'ops', label: '每日备份 分钟', type: 'number', min: 0, max: 59, step: 1 },
  { path: 'ops.publicDomain', group: 'ops', label: '公开域名（证书检查）', type: 'string', placeholder: 'mall.example.com', help: '安全巡检检查 TLS 证书域名时使用；留空则从对外访问地址推导。' },
  { path: 'watchdog.enabled', group: 'ops', label: '启用实时看门狗', type: 'boolean' },
  { path: 'watchdog.intervalMs', group: 'ops', label: '看门狗采样间隔（毫秒）', type: 'number', min: 5000, max: 3600000, step: 1000, unit: 'ms' },
  { path: 'watchdog.consecutive', group: 'ops', label: '连续超阈值次数', type: 'number', min: 1, max: 100, step: 1, help: '连续多少次采样超阈值才告警，避免瞬时毛刺。' },
  { path: 'watchdog.cooldownMs', group: 'ops', label: '告警冷却时间（毫秒）', type: 'number', min: 0, max: 86400000, step: 1000, unit: 'ms' },
  { path: 'watchdog.heapWarnPct', group: 'ops', label: '堆内存 预警阈值（%）', type: 'number', min: 1, max: 100, step: 1 },
  { path: 'watchdog.heapCriticalPct', group: 'ops', label: '堆内存 严重阈值（%）', type: 'number', min: 1, max: 100, step: 1 },
  { path: 'watchdog.rssWarnPct', group: 'ops', label: '常驻内存 预警阈值（%）', type: 'number', min: 1, max: 100, step: 1 },
  { path: 'watchdog.rssCriticalPct', group: 'ops', label: '常驻内存 严重阈值（%）', type: 'number', min: 1, max: 100, step: 1 },
  { path: 'watchdog.diskWarnPct', group: 'ops', label: '磁盘 预警阈值（%）', type: 'number', min: 1, max: 100, step: 1 },
  { path: 'watchdog.diskCriticalPct', group: 'ops', label: '磁盘 严重阈值（%）', type: 'number', min: 1, max: 100, step: 1 },
  { path: 'watchdog.eventLoopWarnMs', group: 'ops', label: '事件循环 预警阈值（毫秒）', type: 'number', min: 1, max: 600000, step: 1 },
  { path: 'watchdog.eventLoopCriticalMs', group: 'ops', label: '事件循环 严重阈值（毫秒）', type: 'number', min: 1, max: 600000, step: 1 },
];

const FIELD_BY_PATH = new Map(SETTING_FIELDS.map((field) => [field.path, field]));
const SECRET_PATHS = new Set(SETTING_FIELDS.filter((f) => f.type === 'secret').map((f) => f.path));

function getPath(object, path) {
  return path.split('.').reduce((target, key) => (target === null || target === undefined ? undefined : target[key]), object);
}
function setPath(object, path, value) {
  const keys = path.split('.');
  let target = object;
  for (let i = 0; i < keys.length - 1; i += 1) {
    if (target[keys[i]] === null || typeof target[keys[i]] !== 'object') target[keys[i]] = {};
    target = target[keys[i]];
  }
  target[keys[keys.length - 1]] = value;
}
function cloneValue(value) {
  return Array.isArray(value) ? [...value] : value;
}
function parseList(value) {
  const raw = Array.isArray(value) ? value : String(value ?? '').split(/[,\n]/);
  return raw.map((item) => String(item).trim()).filter(Boolean);
}

// 启动时捕获 .env / 默认值作为 baseline；此后每次应用都用 baseline + 数据库覆盖值重建。
const BASELINE = new Map();
for (const field of SETTING_FIELDS) BASELINE.set(field.path, cloneValue(getPath(config, field.path)));

export function getBootstrapNote() {
  return BOOTSTRAP_NOTE;
}

export function getSettingGroups() {
  return GROUP_DEFS.map((group) => ({
    ...group,
    fields: SETTING_FIELDS.filter((field) => field.group === group.key),
  }));
}

function syncDerivedConfig() {
  const bot = config.wecomBot;
  bot.longConnectionConfigured = bot.mode === 'long_connection' && Boolean(bot.botId && bot.secret);
  bot.urlCallbackConfigured = bot.mode === 'url_callback' && Boolean(bot.urlToken && bot.urlEncodingAesKey);
  config.aiConfigured = Boolean(config.ai.apiKey);
  config.wechatOfficialConfigured = Boolean(config.wechatOfficial.appId && config.wechatOfficial.appSecret);
  config.wechatPayConfigured = Boolean(config.pay.mchId && config.pay.apiV3Key && config.pay.merchantSerialNo && config.pay.merchantPrivateKey && config.pay.wechatPayPublicKey);
  config.wecomConfigured = Boolean(config.wecom.corpId && config.wecom.agentId && config.wecom.secret);
  config.botCallbackConfigured = Boolean(config.wecom.token && config.wecom.encodingAesKey && config.wecom.corpId);
  // 生产环境不再提供模拟发布：仅 NODE_ENV=test 的自动化测试允许 mock。
  if (config.env !== 'test') config.release.mode = 'wechat-ci';
  // 小程序 AppID 统一由 wechat.appId 控制，发布服务同步使用。
  config.release.appId = config.wechat.appId || '';
}

function applyOverridesToConfig(overrides) {
  for (const field of SETTING_FIELDS) {
    setPath(config, field.path, cloneValue(BASELINE.get(field.path)));
  }
  for (const field of SETTING_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(overrides, field.path)) continue;
    const raw = overrides[field.path];
    setPath(config, field.path, field.type === 'list' ? parseList(raw) : raw);
  }
  syncDerivedConfig();
}

function readOverrides() {
  const stored = getSetting(SETTING_KEY, {});
  return stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
}

// 读取的是 config 当前值，因此读取前应保证已 load（createApp 会调用）。
export function loadAppSettings() {
  try {
    applyOverridesToConfig(readOverrides());
  } catch (error) {
    // 某些脚本/测试可能在数据库建表前调用 createApp；此时无需应用覆盖值。
    if (!/no such table/i.test(String(error.message || ''))) throw error;
  }
}

function secretSource(path) {
  const overrides = readOverrides();
  if (Object.prototype.hasOwnProperty.call(overrides, path)) return 'admin';
  return BASELINE.get(path) ? 'env' : 'none';
}

export function getAdminSettings() {
  const overrides = readOverrides();
  const values = {};
  const secrets = {};
  for (const field of SETTING_FIELDS) {
    if (field.type === 'secret') {
      secrets[field.path] = {
        configured: Boolean(getPath(config, field.path)),
        source: Object.prototype.hasOwnProperty.call(overrides, field.path) ? 'admin' : (BASELINE.get(field.path) ? 'env' : 'none'),
      };
      continue;
    }
    const value = getPath(config, field.path);
    values[field.path] = field.type === 'list' ? parseList(value).join(', ') : (value === undefined || value === null ? '' : value);
  }
  return {
    groups: getSettingGroups(),
    fields: SETTING_FIELDS,
    values,
    secrets,
    bootstrapNote: BOOTSTRAP_NOTE,
    secretPaths: [...SECRET_PATHS],
    updatedAt: nowIso(),
  };
}

function badRequest(message) {
  return Object.assign(new Error(message), { status: 400 });
}

function normalizeNumber(field, raw) {
  if (raw === '' || raw === null || raw === undefined || typeof raw === 'boolean') throw badRequest(`「${field.label}」需要填写数字`);
  const value = Number(raw);
  if (!Number.isFinite(value) || !Number.isInteger(value)) throw badRequest(`「${field.label}」需要填写整数`);
  if (field.min !== undefined && value < field.min) throw badRequest(`「${field.label}」不能小于 ${field.min}`);
  if (field.max !== undefined && value > field.max) throw badRequest(`「${field.label}」不能大于 ${field.max}`);
  return value;
}

function normalizeBoolean(field, raw) {
  if (typeof raw !== 'boolean') throw badRequest(`「${field.label}」必须是开启/关闭状态`);
  return raw;
}

function normalizeSelect(field, raw) {
  const value = String(raw ?? '');
  if (!field.options?.some((option) => option.value === value)) throw badRequest(`「${field.label}」的取值不合法`);
  return value;
}

function validateSecretFormat(field, value) {
  if (!value) return;
  if (field.path === 'pay.apiV3Key' && value.length !== 32) {
    throw badRequest('「APIv3 密钥」必须为 32 位字符');
  }
  if (field.path === 'pay.merchantPrivateKey') {
    try { crypto.createPrivateKey(value.replace(/\\n/g, '\n')); } catch {
      throw badRequest('「商户 API 私钥（PEM）」格式不正确：请粘贴 apiclient_key.pem 的完整 PEM 内容');
    }
  }
  if (field.path === 'pay.wechatPayPublicKey') {
    const pem = value.replace(/\\n/g, '\n');
    let ok = false;
    try { crypto.createPublicKey(pem); ok = true; } catch {
      try { new crypto.X509Certificate(pem); ok = true; } catch { ok = false; }
    }
    if (!ok) throw badRequest('「微信支付公钥 / 平台证书（PEM）」格式不正确：请粘贴完整公钥或证书 PEM');
  }
}

function normalizeString(field, raw, { secret = false } = {}) {
  let value = raw === null || raw === undefined ? '' : String(raw);
  if (secret) {
    value = value.trim();
    if (!field.multiline && /[\r\n]/.test(value)) throw badRequest(`「${field.label}」不能包含换行`);
    validateSecretFormat(field, value);
  } else {
    value = value.trim();
  }
  if (field.required && !value) throw badRequest(`「${field.label}」不能为空`);
  if (value.length > 8192) throw badRequest(`「${field.label}」过长`);
  if (value && (field.validator === 'url') && !/^https?:\/\/[^\s]+$/i.test(value)) throw badRequest(`「${field.label}」必须是 http(s):// 开头的地址`);
  if (value && (field.validator === 'wsUrl') && !/^wss?:\/\/[^\s]+$/i.test(value)) throw badRequest(`「${field.label}」必须是 ws(s):// 开头的地址`);
  if (!secret) {
    if (field.validator === 'jwtExpires' && !/^\d+(?:\.\d+)?(?:\s*(?:ms|s|m|h|d|w|y))?$/i.test(value)) throw badRequest(`「${field.label}」格式应类似 30d、12h 或 3600`);
    if (['publicBaseUrl', 'miniprogram.apiBaseUrl', 'ai.baseUrl', 'priceCompare.endpoint', 'wecomBot.wsUrl', 'bot.webhookUrl'].includes(field.path) && value) value = value.replace(/\/+$/, '');
    if (field.path === 'corsOrigins') {
      const origins = parseList(value);
      for (const origin of origins) {
        if (origin !== '*' && !/^https?:\/\/[^\s]+$/i.test(origin)) throw badRequest(`「${field.label}」包含非法来源：${origin}`);
      }
      return origins.join(',');
    }
  }
  return value;
}

function normalizeField(field, raw) {
  switch (field.type) {
    case 'number': return normalizeNumber(field, raw);
    case 'boolean': return normalizeBoolean(field, raw);
    case 'select': return normalizeSelect(field, raw);
    case 'list': return normalizeString(field, Array.isArray(raw) ? raw.join(',') : raw);
    case 'secret': return normalizeString(field, raw, { secret: true });
    default: return normalizeString(field, raw);
  }
}

function validateCrossFields(candidate) {
  const pairs = [
    ['watchdog.heapWarnPct', 'watchdog.heapCriticalPct', '堆内存'],
    ['watchdog.rssWarnPct', 'watchdog.rssCriticalPct', '常驻内存'],
    ['watchdog.diskWarnPct', 'watchdog.diskCriticalPct', '磁盘'],
    ['watchdog.eventLoopWarnMs', 'watchdog.eventLoopCriticalMs', '事件循环'],
  ];
  const effective = (path) => {
    if (Object.prototype.hasOwnProperty.call(candidate, path)) {
      const field = FIELD_BY_PATH.get(path);
      return field?.type === 'list' ? parseList(candidate[path]) : candidate[path];
    }
    return getPath(config, path);
  };
  for (const [warnPath, criticalPath, label] of pairs) {
    const warn = Number(effective(warnPath));
    const critical = Number(effective(criticalPath));
    if (Number.isFinite(warn) && Number.isFinite(critical) && warn >= critical) {
      throw badRequest(`看门狗「${label}」阈值需要满足：预警阈值 < 严重阈值`);
    }
  }
}

function botFingerprint() {
  return JSON.stringify([config.wecomBot.mode, config.wecomBot.botId, config.wecomBot.secret, config.wecomBot.wsUrl]);
}

function buildWarnings() {
  const warnings = [];
  if (config.wecomBot.mode === 'long_connection' && !config.wecomBot.longConnectionConfigured) warnings.push('智能机器人选择了长连接模式，但 BotID / Bot Secret 未填写完整，长连接不会启动。');
  if (config.wecomBot.mode === 'url_callback' && !config.wecomBot.urlCallbackConfigured) warnings.push('智能机器人选择了 URL 回调模式，但 Token / EncodingAESKey 未填写完整，/api/bot/wecom-bot 将返回未配置。');
  if (!config.wechat.appId || !config.release.privateKeyPath) warnings.push('真实小程序发布需要小程序 AppID 与 CI 上传密钥路径；未配置时上传会失败。');
  if (config.env !== 'test' && config.release.mode === 'wechat-ci' && !/^https:\/\//i.test(String(config.miniprogram?.apiBaseUrl || config.publicBaseUrl || ''))) warnings.push('真实小程序发布需要配置 HTTPS 的小程序 API 地址或对外访问地址；否则不会上传，避免把 http://127.0.0.1 的配置发布到线上。');
  if (!config.ai.apiKey) warnings.push('未配置 AI API Key：AI 上架与 Bot 自由问答不可用（必须配置真实大模型）。');
  if (!config.wechatOfficialConfigured) warnings.push('未配置公众号 AppID/Secret：H5 微信内 OAuth 登录与 H5 支付不可用。');
  if (!config.wechatPayConfigured) warnings.push('微信支付 APIv3 参数不完整：小程序与 H5 的真实微信支付不可用。');
  if (config.env !== 'test' && !/^https:\/\//i.test(String(config.publicBaseUrl || ''))) warnings.push('对外访问地址（PUBLIC_BASE_URL）未配置为 HTTPS 公网域名：公众号 OAuth 回调/支付回调/二维码与分享链接在生产环境可能不可用。');
  if (config.env !== 'test' && config.pay.notifyUrl && !/^https:\/\//i.test(config.pay.notifyUrl)) warnings.push('支付回调地址应为 HTTPS 公网地址。');
  if (config.env !== 'test' && !config.priceCompare?.endpoint) warnings.push('未配置授权比价 API：生产环境不会生成多平台比价数据（不会伪造行情）；请在「系统设置 → AI 与比价」填写接口地址与 Key。');
  return warnings;
}

/**
 * 保存后台设置。values 提交非密钥字段（只需提交要修改的或全部；未知字段会 400），
 * secrets 仅提交要设置的密钥字段；secrets[path] = '' 表示清除后台覆盖、回退到环境变量。
 */
export async function saveAppSettings({ values = {}, secrets = {}, adminUser = null, ip = '' } = {}) {
  const overrides = readOverrides();
  const before = {};
  for (const field of SETTING_FIELDS) before[field.path] = cloneValue(getPath(config, field.path));
  const beforeBotFingerprint = botFingerprint();
  const changed = [];

  if (values !== null && typeof values !== 'object') throw badRequest('values 必须是对象');
  if (secrets !== null && typeof secrets !== 'object') throw badRequest('secrets 必须是对象');

  for (const [path, raw] of Object.entries(values || {})) {
    const field = FIELD_BY_PATH.get(path);
    if (!field) throw badRequest(`未知设置项：${path}`);
    if (field.type === 'secret') throw badRequest(`「${field.label}」是密钥项，请通过 secrets 提交`);
    const normalized = normalizeField(field, raw);
    overrides[path] = normalized;
    if (JSON.stringify(before[path]) !== JSON.stringify(normalized)) changed.push(field);
  }
  for (const [path, raw] of Object.entries(secrets || {})) {
    const field = FIELD_BY_PATH.get(path);
    if (!field || field.type !== 'secret') throw badRequest(`未知密钥项：${path}`);
    if (raw === '' || raw === null || raw === undefined) {
      if (Object.prototype.hasOwnProperty.call(overrides, path)) {
        delete overrides[path];
        changed.push(field);
      }
      continue;
    }
    const normalized = normalizeField(field, raw);
    overrides[path] = normalized;
    if (String(before[path] || '') !== String(normalized)) changed.push(field);
  }

  validateCrossFields(overrides);

  setSetting(SETTING_KEY, overrides);
  applyOverridesToConfig(overrides);

  if (botFingerprint() !== beforeBotFingerprint) {
    try {
      const { stopWecomBotLongConnection, startWecomBotLongConnection, getWecomBotConnectionSnapshot } = await import('./wecom-bot.js');
      stopWecomBotLongConnection();
      if (config.wecomBot.longConnectionConfigured) startWecomBotLongConnection();
      const snapshot = getWecomBotConnectionSnapshot();
      if (config.wecomBot.longConnectionConfigured && snapshot.status === 'error') {
        // 连接错误由 wecom-bot 服务异步写入状态，这里仅提示配置已应用。
      }
    } catch (error) {
      console.warn('[settings] 重新配置智能机器人长连接失败：', error.message);
    }
  }
  try {
    const { reloadSchedulerSettings } = await import('./scheduler.js');
    reloadSchedulerSettings();
  } catch (error) {
    console.warn('[settings] 重新加载定时任务/看门狗失败：', error.message);
  }

  const labels = [...new Set(changed.map((field) => field.label))];
  if (labels.length) {
    logAudit({
      actorId: adminUser?.id || null, actorType: 'admin', action: 'settings_update',
      detail: `fields=${labels.slice(0, 40).join('、')}`, ip,
    });
  }

  const warnings = buildWarnings();
  const restartRequired = [...new Set(changed.filter((field) => field.restart).map((field) => field.label))];
  return { ...getAdminSettings(), warnings, restartRequired, changedFields: labels };
}

export const appSettingsInternals = { FIELD_BY_PATH, BASELINE, parseList, normalizeField };
