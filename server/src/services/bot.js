import { config } from '../config.js';
import { getDb, getSetting, setSetting, deleteSetting } from '../db.js';
import { safeText, toInt, truncate } from '../utils/helpers.js';
import { nowIso } from '../utils/time.js';
import { logAudit } from './audit.js';
import { generateListingDraft } from './ai-listing.js';
import { createProduct, listProducts, updateProduct } from './products.js';
import { listUserOrders, adminListOrders, presentOrder } from './orders.js';
import { generateDailyReport, businessMetrics, buildInsights, money } from './reports.js';
import {
  latestSecurityReport, listAlerts, resolveAlert, runSecurityAudit, securityReportText,
} from './ops.js';
import { listNotifications, notifyOwner } from './notifier.js';
import watchdog from './watchdog.js';
import {
  getAdminActivity, listAllActivities, updateActivity,
} from '../activities/engine.js';
import {
  resolveOpenUserIdToUserId, wecomCallbackConfigured, wecomFileConfigured,
} from './wecom.js';
import { getWecomBotConnectionSnapshot } from './wecom-bot.js';
import { askOpsAgent } from './ops-agent.js';
import { remediateSecurityIssues } from './security-remediation.js';
import { runProductImageStudio } from './image-studio.js';
import { withChatModelOptions } from '../utils/ai-request.js';

const ADMIN_ROLES = new Set(['owner', 'admin']);
const BINDABLE_CHANNELS = new Set(['wecom_bot', 'wecom', 'relay', 'wechat_clawbot']);
const CHANNEL_NAMES = {
  wecom_bot: '企业微信智能机器人',
  wecom: '企业微信自建应用',
  relay: 'Bot 中继',
  wechat_clawbot: '微信 ClawBot',
  simulator: '后台模拟器',
};

function cut(text, max = 3200) {
  const s = String(text || '');
  return s.length > max ? `${s.slice(0, max - 20)}\n…（内容较长已截断）` : s;
}

export function helpText() {
  return [
    '🤖 我是星集 AI 店长，全天候帮你盯店。你可以直接对我说：',
    '',
    '📊 **经营**：「今日日报」「经营数据」「订单」「会员」',
    '📸 **拍照上架**：直接发商品照片，再说「上架这个商品」（可加「价格 129 库存 50」）',
    '🎨 **修图/详情图**：拍照后说「修图，并做3张详情图」',
    '📦 **商品**：「库存预警」「上架 白桃乌龙冷泡茶 价格 49.9 库存 80」',
    '　　　　　「调价 山茶花精华油 到 119」',
    '🎯 **活动**：「活动效果」「暂停活动 大转盘」「开启活动 推三返一」',
    '🛡️ **安全**：「服务器状态」「安全巡检」「查看告警」',
    '🔧 **安全修复**：「修复安全巡检」自动处理可修复的安全提醒并回复新密码（仅管理员）',
    '',
    '也可以直接用一句话问我，比如「今天生意怎么样？」「有什么需要我处理的？」',
  ].join('\n');
}

// ---------------------------------------------------------------------------
// 身份绑定
//
// 企业微信智能机器人不会下发「绑定码」之类的能力；平台在每次回调/长连接消息里
// 通过签名保证 from.userid 的真实性（超管创建的机器人是明文 userid，成员创建的
// 是加密 open_userid）。因此本系统的绑定流程是：
//   1) 老板先用微信/企业微信给机器人发一条消息；
//   2) 服务端把平台给出的官方身份暂存为「待确认身份」；
//   3) 管理员在后台「Bot 助理 → 微信身份绑定」中确认后，才允许该身份执行业务指令。
// 也支持通过环境变量预先授权老板的 userid / open_userid（WECOM_OWNER_USERID /
// WECOM_OWNER_OPEN_USERID / BOT_RELAY_OWNER_ID）。
// ---------------------------------------------------------------------------

export function getBinding(channel, externalId) {
  const row = getDb().prepare(`
    SELECT b.channel, b.external_id, b.user_id, b.created_at, u.name, u.role, u.username
    FROM bot_bindings b JOIN users u ON u.id = b.user_id
    WHERE b.channel = ? AND b.external_id = ?
  `).get(channel, externalId);
  return row || null;
}

export function listBindings() {
  return getDb().prepare(`
    SELECT b.channel, b.external_id, b.created_at, u.id AS user_id, u.name, u.role, u.username
    FROM bot_bindings b JOIN users u ON u.id = b.user_id ORDER BY b.created_at DESC
  `).all().map((row) => ({
    channel: row.channel, externalId: row.external_id, userId: row.user_id, name: row.name,
    role: row.role, username: row.username || null, createdAt: row.created_at,
  }));
}

export function listPendingIdentities({ limit = 12 } = {}) {
  return getDb().prepare(`
    SELECT channel, external_id, userid, chat_type, last_text, message_count, first_seen_at, last_seen_at
    FROM bot_pending_identities ORDER BY last_seen_at DESC LIMIT ?
  `).all(Math.max(1, Math.min(50, Number(limit) || 12))).map((row) => ({
    channel: row.channel,
    channelName: CHANNEL_NAMES[row.channel] || row.channel,
    externalId: row.external_id,
    userId: row.userid || null,
    chatType: row.chat_type || null,
    lastText: row.last_text || '',
    messageCount: row.message_count,
    firstSeenAt: row.first_seen_at,
    lastSeenAt: row.last_seen_at,
  }));
}

export function recordPendingIdentity({ channel, externalId, rawUserId = null, chatType = null, text = '', messageLabel = '' }) {
  if (!BINDABLE_CHANNELS.has(channel) || !externalId) return;
  const preview = truncate(messageLabel || text || '（非文字消息）', 120);
  const now = nowIso();
  getDb().prepare(`
    INSERT INTO bot_pending_identities (channel, external_id, userid, chat_type, last_text, message_count, first_seen_at, last_seen_at)
    VALUES (?, ?, ?, ?, ?, 1, ?, ?)
    ON CONFLICT(channel, external_id) DO UPDATE SET
      userid = COALESCE(excluded.userid, bot_pending_identities.userid),
      chat_type = COALESCE(excluded.chat_type, bot_pending_identities.chat_type),
      last_text = excluded.last_text,
      message_count = bot_pending_identities.message_count + 1,
      last_seen_at = excluded.last_seen_at
  `).run(channel, externalId, rawUserId || null, chatType || null, preview, now, now);
  // 待确认记录只保留最近 7 天，避免机器人可见范围内无关成员的消息无限堆积。
  const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  getDb().prepare('DELETE FROM bot_pending_identities WHERE last_seen_at < ?').run(cutoff);
}

function deletePendingIdentity(channel, externalId) {
  getDb().prepare('DELETE FROM bot_pending_identities WHERE channel = ? AND external_id = ?').run(channel, externalId);
}

function upsertBinding(channel, externalId, userId) {
  getDb().prepare(`
    INSERT INTO bot_bindings (channel, external_id, user_id, created_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(channel, external_id) DO UPDATE SET user_id = excluded.user_id, created_at = excluded.created_at
  `).run(channel, externalId, userId, nowIso());
}

function findPrimaryAdmin() {
  return getDb().prepare("SELECT * FROM users WHERE role IN ('owner','admin') ORDER BY CASE role WHEN 'owner' THEN 0 ELSE 1 END, id ASC LIMIT 1").get() || null;
}

/**
 * 管理员在后台确认绑定一个「待确认身份」。身份必须已经由官方回调记录过，
 * 避免管理员手输错误 ID 导致后续消息无法匹配。
 */
export function bindIdentityByAdmin({ channel, externalId, adminUser }) {
  if (!BINDABLE_CHANNELS.has(channel)) {
    const error = new Error('该通道不支持身份绑定（企微智能机器人 / 自建应用 / Bot 中继）'); error.status = 400; throw error;
  }
  const external = String(externalId || '').trim();
  if (!external || external.length > 128) { const error = new Error('身份标识不合法'); error.status = 400; throw error; }
  const pending = getDb().prepare('SELECT * FROM bot_pending_identities WHERE channel = ? AND external_id = ?').get(channel, external);
  if (!pending) {
    const error = new Error('没有找到这个待确认身份。请让该微信/企业微信账号先给机器人发送一条消息，刷新页面后再确认。');
    error.status = 404; throw error;
  }
  upsertBinding(channel, external, adminUser.id);
  deletePendingIdentity(channel, external);
  logAudit({ actorId: adminUser.id, actorType: 'admin', action: 'bot_bind', detail: `${channel}:${external}` });
  return {
    channel, externalId: external, userId: adminUser.id, name: adminUser.name, role: adminUser.role,
    username: adminUser.username || null, createdAt: nowIso(),
    convertedUserId: pending.userid || null,
  };
}

export function unbindIdentityByAdmin({ channel, externalId, adminUser }) {
  if (!BINDABLE_CHANNELS.has(channel)) { const error = new Error('该通道不支持解绑'); error.status = 400; throw error; }
  const external = String(externalId || '').trim();
  const result = getDb().prepare('DELETE FROM bot_bindings WHERE channel = ? AND external_id = ?').run(channel, external);
  if (result.changes) logAudit({ actorId: adminUser.id, actorType: 'admin', action: 'bot_unbind', detail: `${channel}:${external}` });
  return { removed: result.changes > 0 };
}

/**
 * 环境变量预授权的老板身份（可选）。智能机器人若由成员创建，from.userid 为
 * 加密 open_userid；配置了自建应用（WECOM_CORP_ID / AGENT_ID / SECRET）时，
 * 可用官方 batch/openuserid_to_userid 接口尝试转换为明文 userid 后再比对。
 */
async function resolveConfiguredOwner(channel, externalId) {
  const ownerAdmin = findPrimaryAdmin();
  if (!ownerAdmin) return null;

  if (channel === 'relay') {
    return config.bot.relayOwnerId && externalId === config.bot.relayOwnerId ? ownerAdmin : null;
  }
  if (channel !== 'wecom_bot' && channel !== 'wecom') return null;

  if (config.wecomBot.ownerOpenUserId && externalId === config.wecomBot.ownerOpenUserId) return ownerAdmin;
  if (!config.wecomBot.ownerUserId) return null;
  if (externalId === config.wecomBot.ownerUserId) return ownerAdmin;

  if (channel === 'wecom_bot' && wecomFileConfigured()) {
    try {
      const mapped = await resolveOpenUserIdToUserId(externalId);
      if (mapped && mapped === config.wecomBot.ownerUserId) return ownerAdmin;
    } catch (error) {
      // 转换失败不阻断消息；管理员仍可在后台手动确认这个官方身份。
      console.warn('[bot] 智能机器人 open_userid 转换失败：', error.message);
    }
  }
  return null;
}

export function dismissPendingIdentityByAdmin({ channel, externalId, adminUser }) {
  if (!BINDABLE_CHANNELS.has(channel)) { const error = new Error('该通道不支持忽略身份'); error.status = 400; throw error; }
  const external = String(externalId || '').trim();
  const result = getDb().prepare('DELETE FROM bot_pending_identities WHERE channel = ? AND external_id = ?').run(channel, external);
  if (result.changes) logAudit({ actorId: adminUser.id, actorType: 'admin', action: 'bot_pending_dismiss', detail: `${channel}:${external}` });
  return { removed: result.changes > 0 };
}

function unboundReply(channel) {
  const where = CHANNEL_NAMES[channel] || channel;
  return [
    '🔐 你的身份还没有得到商城后台授权。',
    `已记录你通过「${where}」发来的官方身份，管理员会在后台确认；确认后发送「帮助」即可开始使用。`,
  ].join('\n');
}

// ---------------------------------------------------------------------------
// 指令解析
// ---------------------------------------------------------------------------

function parseListingCommand(text) {
  let rest = text.replace(/^(请|麻烦|帮我)?\s*(上架|新增商品|添加商品|录入商品|发布商品|新品上架)\s*/, '').replace(/^(一个|一款|一件)\s*/, '').trim();
  let priceYuan = null;
  let stock = null;
  const priceMatch = rest.match(/(?:价格|售价|定价)\s*[:：]?\s*[¥￥]?\s*(\d+(?:\.\d+)?)/);
  if (priceMatch) {
    priceYuan = Number(priceMatch[1]);
    rest = rest.replace(priceMatch[0], ' ');
  }
  const stockMatch = rest.match(/库存\s*[:：]?\s*(\d+)/);
  if (stockMatch) {
    stock = Number(stockMatch[1]);
    rest = rest.replace(stockMatch[0], ' ');
  }
  const name = rest.replace(/[，,]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!name) return null;
  return {
    hintName: name,
    priceYuan: Number.isFinite(priceYuan) && priceYuan > 0 ? priceYuan : null,
    stock: Number.isFinite(stock) && stock >= 0 ? stock : null,
  };
}

const PENDING_LISTING_PREFIX = 'bot_pending_image_listing:';

function pendingListingKey(user) {
  return `${PENDING_LISTING_PREFIX}${user.id}`;
}

function rememberPendingListing(user, product, aiPriceCents) {
  setSetting(pendingListingKey(user), { productId: product.id, aiPriceCents, createdAt: nowIso() });
}

function pendingListingReply(product) {
  return [
    '🔎 **已识别商品并生成草稿，暂未上架**',
    `- 草稿：#${product.id} ${product.title}`,
    `- 分类：${product.category}${product.brand ? ` · ${product.brand}` : ''}`,
    `- 库存：${product.stock} 件（可改）`,
    '',
    '我不知道这个商品的准确售价，不会乱猜价格。',
    '请把你的实际售价发给我，例如：「确认上架 24.65 库存 10」（库存可省略）。',
    '收到价格后我再确认发布；不想上架可回复「取消上架」。确认前商品不会在商城展示。',
  ].join('\n');
}

/** 解析「确认上架 24.65 库存 10」；返回 null 表示这不是确认指令。 */
function parsePendingListingConfirmation(text) {
  const input = String(text || '').trim();
  if (!input) return null;
  let rest = null;
  const prefix = input.match(/^(确认上架|确认发布|上架确认|确认)\s*/);
  if (prefix) rest = input.slice(prefix[0].length);
  else if (/^(按|就按|价格|售价)\s*/.test(input)) rest = input.replace(/^(按|就按|价格|售价)\s*/, '');
  else if (/^[¥￥]?\s*\d/.test(input)) rest = input;
  else if (/^上架\s*[¥￥]?\s*\d/.test(input)) rest = input.replace(/^上架\s*/, '');
  else return null;
  const priceMatch = rest.match(/[¥￥]?\s*(\d+(?:\.\d+)?)/);
  if (!priceMatch) return { needsPrice: true };
  const stockMatch = rest.match(/库存\s*[:：]?\s*(\d+)/);
  return { priceYuan: Number(priceMatch[1]), stock: stockMatch ? Number(stockMatch[1]) : null };
}

/**
 * 微信 ClawBot 图片上架：下载后的图片交给现有 AI 智能上架流程（ai-listing.js），
 * 生成标题/卖点/详情页/价格区间后，由已绑定管理员直接确认上架。
 * 所有需要人工确认的价格/库存，可在回复后继续用文字指令调整。
 */
async function handleImageListing(imageFile, user, caption = '') {
  const text = String(caption || '').trim();
  const wantsListing = !text || /(上架|新增|添加|录入|发布|这个商品|这个宝贝|这件商品)/.test(text);
  if (!wantsListing) {
    return { reply: '收到商品图片。如果要上架，请发「上架这个商品」，也可以补充「价格 129 库存 50」让我按你的价格上架。', intent: 'image', bound: true };
  }
  let priceYuan = null;
  let stock = null;
  const priceMatch = text.match(/(?:价格|售价|定价)\s*[:：]?\s*[¥￥]?\s*(\d+(?:\.\d+)?)/);
  if (priceMatch) priceYuan = Number(priceMatch[1]);
  const stockMatch = text.match(/库存\s*[:：]?\s*(\d+)/);
  if (stockMatch) stock = Number(stockMatch[1]);
  if (priceYuan !== null && (!Number.isFinite(priceYuan) || priceYuan < 0.01 || priceYuan > 999999)) {
    return { reply: '价格需在 0.01 至 999999 元之间。', intent: 'listing', bound: true };
  }
  let result;
  try {
    result = await generateListingDraft({
      hintName: '',
      note: `用户通过微信发送商品照片并要求上架。${text}`.slice(0, 300),
      imageFile,
      withComparison: false,
    });
  } catch (error) {
    const timedOut = error?.name === 'TimeoutError' || /aborted due to timeout|timeout/i.test(String(error?.message || ''));
    if (timedOut) {
      return { reply: `AI 视觉模型响应超时（已等待 ${Math.round((config.ai.timeoutMs || 120000) / 1000)} 秒），本次没有保存任何草稿。请稍后再发一次商品照片重试。`, intent: 'listing_error', bound: true };
    }
    return { reply: `AI 上架失败：${error.message || '未知错误'}\n请检查 AI 视觉模型配置后重试，或到后台「AI 智能上架」补充商品资料。`, intent: 'listing_error', bound: true };
  }
  const draft = result.draft;
  if (!draft || String(draft.title || '').includes('请补充标题')) {
    return { reply: '我收到了图片，但没能识别出具体的商品。请换一张清晰、正面、包装文字可读的商品照片，或补充商品名称后再试。', intent: 'listing', bound: true };
  }
  const hasExplicitPrice = priceYuan !== null;
  const finalPriceCents = hasExplicitPrice ? Math.round(priceYuan * 100) : draft.priceCents;
  const finalDesign = {
    ...draft.detailDesign,
    hero: { ...draft.detailDesign?.hero, highlight: `到手价 ¥${(finalPriceCents / 100).toFixed(2).replace(/\.00$/, '')}` },
  };
  const product = createProduct({
    title: draft.title, subtitle: draft.subtitle, brand: draft.brand, category: draft.category, spec: draft.spec,
    description: draft.description, image: draft.image, images: draft.images, tags: draft.tags,
    priceCents: finalPriceCents, marketPriceCents: 0, costCents: draft.costCents,
    stock: stock !== null ? stock : draft.stock, status: hasExplicitPrice ? 'published' : 'draft', detailDesign: finalDesign,
    aiMeta: draft.aiMeta, comparison: result.comparison || null, barcode: draft.barcode || '',
  });
  if (!hasExplicitPrice) {
    rememberPendingListing(user, product, draft.priceCents);
    logAudit({ actorId: user.id, actorType: 'bot', action: 'bot_product_draft_from_image', detail: `#${product.id} ${product.title} aiRef=${(draft.priceCents / 100).toFixed(2)}` });
    return { reply: pendingListingReply(product), intent: 'listing_pending', product, bound: true };
  }
  logAudit({ actorId: user.id, actorType: 'bot', action: 'bot_product_create_from_image', detail: `#${product.id} ${product.title} ¥${(product.priceCents / 100).toFixed(2)}` });
  return {
    reply: [
      '✅ **已从照片识别商品并上架**',
      `- 商品：#${product.id} ${product.title}`,
      `- 分类：${product.category}${product.brand ? ` · ${product.brand}` : ''}`,
      `- 售价：${money(product.priceCents)}（按你指定的价格）`,
      `- 库存：${product.stock} 件`,
      '- 详情页：已由 AI 根据照片生成并发布',
      '',
      '可在 H5 商城查看；如需调整，可继续发「调价 商品名 到 新价格」或「上架 商品名 价格 ... 库存 ...」。',
    ].join('\n'),
    intent: 'listing', product, bound: true,
  };
}

function parsePriceCommand(text) {
  let rest = text.replace(/^(请|麻烦|帮我)?\s*(把)?\s*(调价|改价|降价|涨价|调整价格|修改价格)\s*/, '').trim();
  // 支持「调价 山茶花精华油 到 119」「把山茶花精华油价格改为 119」
  rest = rest.replace(/^把\s*/, '');
  const match = rest.match(/^(.*?)\s*(?:的)?(?:价格|售价|价钱)?\s*(?:改为|改成|调到|调为|到|为)?\s*[¥￥]?\s*(\d+(?:\.\d+)?)\s*(?:元|块)?$/);
  if (!match) return null;
  const keyword = match[1].replace(/[，,]/g, ' ').trim();
  const priceYuan = Number(match[2]);
  if (!keyword || !Number.isFinite(priceYuan) || priceYuan <= 0) return null;
  return { keyword, priceYuan };
}

function parseActivityCommand(text) {
  const lower = text.trim();
  const pause = /^(请|麻烦|帮我)?\s*(暂停|关闭|下线|停用|关掉|停止)\s*(活动)?/.exec(lower);
  const start = /^(请|麻烦|帮我)?\s*(开启|启用|上线|恢复|开放|打开)\s*(活动)?/.exec(lower);
  const prefix = pause || start;
  if (!prefix) return null;
  const target = lower.slice(prefix[0].length).replace(/^[「《"']|[」》"']$/g, '').trim();
  return { action: pause ? 'pause' : 'start', target };
}

function findActivityByHint(target, action) {
  const all = listAllActivities();
  if (!target) return { all, matches: [] };
  const aliases = [
    [/转盘|大转盘/, 'wheel'], [/抽奖|刮刮乐|盲盒/, 'lottery'], [/排队|取号|叫号/, 'queue'],
    [/推三返一|邀请|返现|裂变|拉新/, 'referral'],
  ];
  const typeHints = aliases.filter(([pattern]) => pattern.test(target)).map(([, type]) => type);
  let matches = all.filter((a) => a.name.includes(target) || (target.length >= 2 && a.name.includes(target.replace(/活动/g, ''))));
  if (!matches.length) {
    for (const type of typeHints) {
      const byType = all.filter((a) => a.type === type);
      matches = matches.concat(byType);
    }
  }
  // 去重
  matches = [...new Map(matches.map((m) => [m.id, m])).values()];
  if (action === 'pause') {
    const preferred = matches.filter((a) => a.status === 'active');
    if (preferred.length) matches = preferred;
  } else {
    const preferred = matches.filter((a) => a.status !== 'active');
    if (preferred.length) matches = preferred;
  }
  return { all, matches };
}

function formatActivityList(activities) {
  return activities.map((a) => `#${a.id} ${a.emoji} ${a.name}（${a.status === 'active' ? '进行中' : a.status === 'paused' ? '已暂停' : '已结束'}）· 今日参与 ${a.stats.todayParticipations} 人次`).join('\n');
}

function formatProductSearch(keyword) {
  const db = getDb();
  return db.prepare(`
    SELECT * FROM products WHERE status != 'archived' AND (title LIKE ? OR brand LIKE ? OR sku LIKE ?) ORDER BY id DESC LIMIT 8
  `).all(`%${keyword}%`, `%${keyword}%`, `%${keyword}%`);
}

function formatStockReply() {
  const db = getDb();
  const products = db.prepare("SELECT id, title, stock, sales FROM products WHERE status = 'published' ORDER BY id ASC").all();
  const low = products.filter((p) => p.stock > 0 && p.stock <= 10);
  const out = products.filter((p) => p.stock === 0).length;
  const totalStock = products.reduce((sum, p) => sum + (Number(p.stock) || 0), 0);
  const drafts = db.prepare("SELECT COUNT(*) AS count FROM products WHERE status = 'draft'").get().count;
  const lines = [`📦 **库存概览 · 已上架商品库存清单**：共 ${products.length} 款，总库存 ${totalStock} 件；其中库存 ≤10 的 ${low.length} 款，售罄 ${out} 款。`];
  if (!products.length) {
    lines.push('目前没有已上架商品。');
  } else {
    lines.push('');
    for (const p of products) {
      const flag = p.stock === 0 ? '（售罄）' : p.stock <= 10 ? '（低库存）' : '';
      lines.push(`- #${p.id} ${truncate(p.title, 30)}：库存 ${p.stock} 件${flag}`);
    }
  }
  if (drafts > 0) lines.push('', `另有 ${drafts} 款草稿未上架，未计入以上库存清单。`);
  lines.push('', '可以对我说：「上架 商品名 价格 59 库存 80」快速上架新品，或到后台 AI 上架页拍照识别。');
  return lines.join('\n');
}

function formatOrderReply() {
  const recent = adminListOrders({ limit: 6 });
  const metrics = businessMetrics();
  const lines = [
    `🧾 **订单概览**：今日已支付 ${metrics.today.orders} 笔 / ${money(metrics.today.gmvCents)}；待支付订单 ${metrics.totals.pendingOrders} 笔。`,
    '',
  ];
  if (!recent.length) lines.push('还没有订单记录。');
  for (const o of recent.slice(0, 5)) {
    lines.push(`- ${o.orderNo.slice(-12)} · ${o.userName || '会员'} · ${money(o.totalCents)} · ${o.status === 'paid' ? '已支付' : o.status === 'pending' ? '待支付' : o.status}`);
  }
  return lines.join('\n');
}

function formatMemberReply() {
  const m = businessMetrics();
  const topReferrers = getDb().prepare(`
    SELECT u.name, COUNT(c.id) AS qualified FROM users c JOIN users u ON u.id = c.referred_by
    WHERE c.first_paid_at IS NOT NULL GROUP BY u.id ORDER BY qualified DESC LIMIT 3
  `).all();
  const lines = [
    `👥 **会员概览**：会员总数 ${m.totals.members} 人；今日新增 ${m.today.newMembers} 人；今日访客 ${m.today.visitors} 人。`,
    `今日活动参与 ${m.today.activityParticipations} 人次。`,
  ];
  if (topReferrers.length) lines.push(`邀请达人：${topReferrers.map((r) => `${r.name}（${r.qualified} 位好友完成首单）`).join('、')}`);
  return lines.join('\n');
}

function formatServerStatusReply() {
  const snap = watchdog.snapshot();
  const m = snap.metrics || {};
  const icon = snap.status === 'critical' ? '🔴' : snap.status === 'warning' ? '🟠' : '🟢';
  const lines = [
    `${icon} **服务器实时状态**：${snap.status === 'critical' ? '严重异常' : snap.status === 'warning' ? '存在预警' : snap.status === 'unknown' ? '看门狗启动中' : '运行正常'}`,
    `- 堆内存：${m.heapUsedPct ?? '—'}%｜常驻内存：${m.rssMb ?? '—'} MB（系统占用 ${m.rssPct ?? '—'}%）`,
    `- 磁盘使用率：${m.diskUsedPct ?? '—'}%｜事件循环延迟：${snap.eventLoopLagMs ?? 0} ms`,
    `- 数据库：${m.dbOk === false ? '❌ 异常' : '✅ 正常'}｜5xx 错误：${m.requests?.errors5xx ?? 0} 次`,
    `- 看门狗：${snap.running ? '运行中' : '未启动'}，每 ${Math.round((snap.intervalMs || 15000) / 1000)} 秒巡检；连续 ${snap.consecutiveRequired} 次超阈值触发告警`,
    `- 最近检查：${snap.lastCheckAt || '刚刚启动，等待首次检查'}`,
  ];
  if (snap.violations?.length) {
    lines.push('');
    lines.push('**当前异常**');
    for (const v of snap.violations) lines.push(`- ${v.severity === 'critical' ? '🔴' : '🟠'} ${v.title}：${v.detail}`);
  }
  const openAlerts = listAlerts({ limit: 5, status: 'open' });
  if (openAlerts.length) {
    lines.push('');
    lines.push(`**未处理告警 ${openAlerts.length} 条**`);
    for (const a of openAlerts.slice(0, 3)) lines.push(`- #${a.id} ${a.title}（${a.severity === 'critical' ? '严重' : a.severity === 'high' ? '高' : a.severity}）`);
    lines.push('回复「处理告警 编号」可标记为已处理。');
  }
  lines.push('');
  lines.push('发送「安全巡检」可立即执行一次安全体检。');
  return lines.join('\n');
}

async function handleInquiry(intent, user) {
  if (intent === 'help' || intent === 'greeting') return { reply: helpText(), intent: 'help' };
  if (intent === 'report') {
    const report = generateDailyReport();
    logAudit({ actorId: user.id, actorType: 'bot', action: 'bot_report_query', detail: 'daily_report' });
    return { reply: cut(report.content, 3500), intent: 'report' };
  }
  if (intent === 'server') return { reply: formatServerStatusReply(), intent: 'server' };
  if (intent === 'security') {
    const report = await runSecurityAudit({ deep: false, triggerSource: 'bot' });
    logAudit({ actorId: user.id, actorType: 'bot', action: 'bot_security_audit', detail: `score=${report.score}` });
    const text = securityReportText(report);
    return {
      reply: cut(`${text}\n\n💡 以上为快速巡检。每日自动巡检会包含 npm audit 深度依赖检查；如需立即深度检查，可在后台点击「立即巡检」。`, 3600),
      intent: 'security', report,
    };
  }
  if (intent === 'alerts') {
    const alerts = listAlerts({ limit: 8, status: 'open' });
    if (!alerts.length) return { reply: '✅ 当前没有未处理的告警。', intent: 'alerts' };
    const lines = ['🚨 **未处理告警**', ...alerts.map((a) => `- #${a.id} [${a.severity === 'critical' ? '严重' : a.severity === 'high' ? '高' : a.severity === 'medium' ? '中' : '低'}] ${a.title}`), '', '回复「处理告警 编号」可标记为已处理，例如「处理告警 3」。'];
    return { reply: lines.join('\n'), intent: 'alerts' };
  }
  if (intent === 'inventory') return { reply: formatStockReply(), intent: 'inventory' };
  if (intent === 'orders') return { reply: formatOrderReply(), intent: 'orders' };
  if (intent === 'members') return { reply: formatMemberReply(), intent: 'members' };
  if (intent === 'activities') {
    const activities = listAllActivities();
    if (!activities.length) return { reply: '当前还没有创建活动。可在后台「活动中心」选择玩法模板创建。', intent: 'activities' };
    const lines = [
      '🎯 **活动效果**',
      ...activities.map((a) => `- #${a.id} ${a.emoji} ${a.name}（${a.status === 'active' ? '进行中' : a.status === 'paused' ? '已暂停' : '已结束'}）· 今日 ${a.stats.todayParticipations} 人次 / 累计 ${a.stats.totalParticipations} 人次 / 参与用户 ${a.stats.uniqueParticipants} 人`),
      '',
      '可以对我说「暂停活动 大转盘」「开启活动 推三返一」来调整活动状态。',
    ];
    return { reply: lines.join('\n'), intent: 'activities' };
  }
  return null;
}

async function handleAction(kind, text, user) {
  if (kind === 'listing') {
    const parsed = parseListingCommand(text);
    if (!parsed) return { reply: '上架格式：上架 商品名称 价格 59.9 库存 80\n例如：上架 白桃乌龙冷泡茶 价格 49.9 库存 80\n库存可省略；请带上实际售价，不带价格会先存为草稿待你确认。', intent: 'listing' };
    if (/^(这个商品|这个|这件|这个宝贝|这件商品|它|图片|照片|此商品)$/.test(parsed.hintName)) return { reply: '收到。请把商品照片一起发来，我会用 AI 识别照片里的商品并生成详情页后上架；也可以写明「上架 商品名称 价格 59.9 库存 80」。', intent: 'listing' };
    if (parsed.priceYuan !== null && (parsed.priceYuan < 0.01 || parsed.priceYuan > 999999)) return { reply: '价格需在 0.01 至 999999 元之间。', intent: 'listing' };
    const { draft, comparison } = await generateListingDraft({ hintName: parsed.hintName, withComparison: true });
    if (draft.title.includes('请补充标题')) return { reply: '没能识别商品名称，请换个更明确的名称再试，例如「上架 白桃乌龙冷泡茶 价格 49.9」。', intent: 'listing' };
    const finalPriceCents = parsed.priceYuan !== null ? Math.round(parsed.priceYuan * 100) : draft.priceCents;
    const finalDesign = {
      ...draft.detailDesign,
      hero: { ...draft.detailDesign.hero, highlight: `到手价 ¥${(finalPriceCents / 100).toFixed(2).replace(/\.00$/, '')}` },
    };
    const product = createProduct({
      title: draft.title, subtitle: draft.subtitle, brand: draft.brand, category: draft.category, spec: draft.spec,
      description: draft.description, image: draft.image, images: draft.images, tags: draft.tags,
      priceCents: finalPriceCents,
      marketPriceCents: 0,
      costCents: draft.costCents,
      stock: parsed.stock !== null ? parsed.stock : draft.stock,
      status: parsed.priceYuan !== null ? 'published' : 'draft', detailDesign: finalDesign, aiMeta: draft.aiMeta, comparison,
      barcode: draft.barcode || '',
    });
    if (parsed.priceYuan === null) {
      rememberPendingListing(user, product, draft.priceCents);
      logAudit({ actorId: user.id, actorType: 'bot', action: 'bot_product_draft', detail: `#${product.id} ${product.title} aiRef=${(draft.priceCents / 100).toFixed(2)}` });
      return { reply: pendingListingReply(product), intent: 'listing_pending', product };
    }
    logAudit({ actorId: user.id, actorType: 'bot', action: 'bot_product_create', detail: `#${product.id} ${product.title} ¥${(product.priceCents / 100).toFixed(2)}` });
    const compare = comparison?.summary
      ? `${comparison.summary.platformCount} 家平台参考价 ${money(comparison.summary.lowestCents)}–${money(comparison.summary.highestCents)}，比价建议价 ${money(comparison.summary.suggestedPriceCents)}`
      : '未启用比价';
    return {
      reply: [
        '✅ **商品已上架**',
        `- 商品：#${product.id} ${product.title}`,
        `- 分类：${product.category}${product.brand ? ` · ${product.brand}` : ''}`,
        `- 售价：${money(product.priceCents)}${parsed.priceYuan !== null ? '（按你的指定价）' : '（采用 AI 建议价）'}`,
        `- 库存：${product.stock} 件`,
        `- 详情页：AI 已生成并发布`,
        `- 比价：${compare}`,
        '',
        '可在 H5 商城或小程序商品页查看；如需调整，发送「调价 商品名 到 新价格」。',
      ].join('\n'),
      intent: 'listing', product,
    };
  }
  if (kind === 'price') {
    const parsed = parsePriceCommand(text);
    if (!parsed) return { reply: '调价格式：调价 商品名 到 新价格\n例如：调价 山茶花精华油 到 119', intent: 'price' };
    if (parsed.priceYuan < 0.01 || parsed.priceYuan > 999999) return { reply: '价格需在 0.01 至 999999 元之间。', intent: 'price' };
    const rows = formatProductSearch(parsed.keyword);
    if (!rows.length) return { reply: `没有找到名称包含「${parsed.keyword}」的商品。发送「库存预警」可查看商品列表。`, intent: 'price' };
    const candidates = rows.filter((r) => r.status !== 'archived');
    if (candidates.length > 1) {
      const exact = candidates.filter((r) => r.title === parsed.keyword);
      if (exact.length !== 1) {
        return {
          reply: `找到 ${candidates.length} 个相似商品，请说得更精确一些：\n${candidates.slice(0, 6).map((p) => `- #${p.id} ${p.title}（现价 ${money(p.price_cents)}）`).join('\n')}\n\n例如：调价 ${candidates[0].title.slice(0, 10)} 到 ${parsed.priceYuan}`,
          intent: 'price',
        };
      }
      candidates.splice(0, candidates.length, exact[0]);
    }
    const target = candidates[0];
    const updated = updateProduct(target.id, { priceCents: Math.round(parsed.priceYuan * 100) });
    logAudit({ actorId: user.id, actorType: 'bot', action: 'bot_product_price', detail: `#${target.id} ${target.title}: ${target.price_cents} -> ${updated.priceCents}` });
    return {
      reply: `✅ **调价成功**\n- 商品：#${updated.id} ${updated.title}\n- 原价：${money(target.price_cents)} → 新价：${money(updated.priceCents)}\n- 商城已即时生效。`,
      intent: 'price', product: updated,
    };
  }
  if (kind === 'activity') {
    const parsed = parseActivityCommand(text);
    if (!parsed) return { reply: '活动指令格式：暂停活动 大转盘 / 开启活动 大转盘', intent: 'activity' };
    if (!parsed.target) {
      return { reply: `请告诉我活动名称，例如「${parsed.action === 'pause' ? '暂停' : '开启'}活动 大转盘」。\n\n当前活动：\n${formatActivityList(listAllActivities())}`, intent: 'activity' };
    }
    const { all, matches } = findActivityByHint(parsed.target, parsed.action);
    if (!matches.length) {
      return {
        reply: `没有找到匹配「${parsed.target}」的${parsed.action === 'pause' ? '进行中' : '可开启'}活动。\n\n当前活动：\n${formatActivityList(all)}`,
        intent: 'activity',
      };
    }
    if (matches.length > 1) {
      return { reply: `找到多个相似活动，请更精确一些：\n${matches.map((a) => `- #${a.id} ${a.name}（${a.status}）`).join('\n')}`, intent: 'activity' };
    }
    const target = matches[0];
    const nextStatus = parsed.action === 'pause' ? 'paused' : 'active';
    if (target.status === nextStatus) {
      return { reply: `活动「${target.name}」当前已经是「${nextStatus === 'active' ? '进行中' : '已暂停'}」状态，无需调整。`, intent: 'activity' };
    }
    const updated = updateActivity(target.id, { status: nextStatus });
    logAudit({ actorId: user.id, actorType: 'bot', action: 'bot_activity_status', detail: `#${target.id} ${target.name}: ${target.status} -> ${nextStatus}` });
    return {
      reply: `✅ 活动「${updated.name}」已${nextStatus === 'active' ? '开启' : '暂停'}，当前状态：${nextStatus === 'active' ? '进行中' : '已暂停'}。\n- 今日参与 ${updated.stats.todayParticipations} 人次，累计 ${updated.stats.totalParticipations} 人次。`,
      intent: 'activity', activity: updated,
    };
  }
  if (kind === 'resolve_alert') {
    const id = toInt((text.match(/(\d+)/) || [])[1], 0);
    if (!id) return { reply: '告警处理格式：处理告警 编号，例如「处理告警 3」。', intent: 'resolve_alert' };
    const resolved = resolveAlert(id, user.id);
    if (!resolved) return { reply: `没有找到编号为 #${id} 的告警。`, intent: 'resolve_alert' };
    logAudit({ actorId: user.id, actorType: 'bot', action: 'bot_alert_resolve', detail: `#${id}` });
    return { reply: `✅ 告警 #${id}「${resolved.title}」已标记为已处理。`, intent: 'resolve_alert' };
  }
  return null;
}

async function askModelForChat(question, user) {
  if (!config.aiConfigured) return null;
  const metrics = businessMetrics();
  const report = latestSecurityReport();
  const context = [
    `当前时间：${new Date().toISOString()}`,
    `今日成交额：${money(metrics.today.gmvCents)}，订单：${metrics.today.orders} 笔，访客：${metrics.today.visitors}，新增会员：${metrics.today.newMembers}`,
    `待支付订单：${metrics.totals.pendingOrders}，低库存商品：${metrics.totals.lowStock}，待寄出实物奖品：${metrics.totals.pendingShipments}`,
    `活动今日参与：${metrics.today.activityParticipations} 人次`,
    report ? `最新安全评分：${report.score}，${report.summary}` : '暂无安全报告',
    `管理员：${user.name}`,
  ].join('\n');
  const response = await fetch(`${config.ai.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.ai.apiKey}` },
    body: JSON.stringify(withChatModelOptions({
      model: config.ai.model,
      temperature: 0.3,
      messages: [
        { role: 'system', content: '你是「星集优选」商城的 AI 店长，正在通过微信向老板汇报。回答要简洁、具体、可执行（200 字以内），只使用给定数据，不要编造数字。涉及改价、上架、开关活动等操作时，提醒老板使用固定指令格式或后台操作，不要假装已经执行。' },
        { role: 'user', content: `经营数据：\n${context}\n\n老板的问题：${question}` },
      ],
    })),
    signal: AbortSignal.timeout(Math.min(config.ai.timeoutMs, 15000)),
  });
  if (!response.ok) return null;
  const payload = await response.json().catch(() => null);
  const answer = payload?.choices?.[0]?.message?.content;
  return typeof answer === 'string' && answer.trim() ? answer.trim().slice(0, 1200) : null;
}

/**
 * 入口：处理一条来自微信/企微/中继/后台模拟器的消息。
 * actor 存在时（后台模拟器）直接使用该管理员身份，不需要绑定。
 * meta 可携带 chatType / rawUserId / messageLabel（如「[图片消息]」），用于记录待确认身份与非文字消息。
 */
/** 仅匹配极短、明确的常用查询；其它自然语言交给 ops Agent，不要用关键词截断长句。 */
function classifyQuickQuery(text) {
  const t = String(text || '').trim().replace(/\s+/g, '').replace(/[?？!！。.~～]+$/g, '');
  if (!t) return 'unknown';
  if (/^(帮助|菜单|help|\?|？|怎么用)$/i.test(t)) return 'help';
  if (/^(你好|您好|hi|hello|在吗|在不在|嗨|哈喽|早上好|晚上好)$/i.test(t)) return 'greeting';
  if (/^(服务器状态|服务器|看门狗|实时状态|运行状态|系统状态|服务状态)$/.test(t)) return 'server';
  if (/^(安全巡检|巡检|安全检查|安全报告|安全吗|安全检查一下)$/.test(t)) return 'security';
  if (/^(库存预警|库存概览|库存清单|库存明细|库存情况|库存多少|查看库存|库存)$/.test(t)) return 'inventory';
  if (/^(告警|查看告警|未处理告警|预警|报警)$/.test(t)) return 'alerts';
  if (/^(订单|今日订单|待支付订单|查看订单|最近订单)$/.test(t)) return 'orders';
  if (/^(会员|会员数|用户|粉丝|拉新|会员情况)$/.test(t)) return 'members';
  if (/^(活动|活动效果|活动数据|活动列表|活动情况|活动中心)$/.test(t)) return 'activities';
  if (/^(日报|今日日报|经营日报|经营数据|经营情况|经营概况|经营|运营|运营数据|数据|业绩|生意|昨天|昨日|汇总|汇报|简报)$/.test(t)) return 'report';
  if (/^(今天|今日)?(生意|经营|运营|业绩|数据)(怎么样|如何|情况|情况如何|还好吗)?$/.test(t)) return 'report';
  return 'unknown';
}

export async function handleBotMessage({ channel = 'relay', externalId = '', text = '', actor = null, meta = {}, imageFile = null }) {
  const cleanText = safeText(text, 500);
  let user = actor;
  if (!user) {
    const binding = getBinding(channel, externalId);
    if (binding) {
      user = getDb().prepare('SELECT * FROM users WHERE id = ?').get(binding.user_id);
      if (!user || !ADMIN_ROLES.has(user.role)) {
        return { reply: '当前绑定的账号没有商城管理权限，请联系超级管理员。', intent: 'forbidden', bound: false };
      }
    } else {
      const configured = await resolveConfiguredOwner(channel, externalId);
      if (configured) {
        upsertBinding(channel, externalId, configured.id);
        deletePendingIdentity(channel, externalId);
        logAudit({ actorId: configured.id, actorType: 'bot', action: 'bot_bind_auto', detail: `${channel}:${externalId}` });
        user = configured;
      } else {
        // 平台签名保证的官方身份：先暂存，等待管理员在后台确认（不在对话内使用任何绑定码）。
        recordPendingIdentity({
          channel,
          externalId,
          rawUserId: meta?.rawUserId || (channel === 'wecom_bot' ? externalId : null),
          chatType: meta?.chatType || null,
          text: cleanText,
          messageLabel: meta?.messageLabel || '',
        });
        return { reply: unboundReply(channel), intent: 'unbound', bound: false };
      }
    }
  }
  if (!cleanText && !imageFile) return { reply: '我目前可以处理文字指令。\n\n' + helpText(), intent: 'help', bound: true };

  logAudit({ actorId: user.id, actorType: 'bot', action: 'bot_message', detail: `${channel}:${imageFile ? '[图片] ' : ''}${truncate(cleanText || meta?.messageLabel || 'non-text', 80)}` });

  if (imageFile) return { ...(await handleImageListing(imageFile, user, cleanText)), bound: true };

  const txt = cleanText.trim();
  let intent = 'unknown';
  try {
    // 0) 待确认的图片/文字上架草稿：未确认价格前不发布，避免 AI 猜价直接变成售价。
    const pendingListing = getSetting(pendingListingKey(user));
    if (pendingListing && typeof pendingListing === 'object' && pendingListing.productId) {
      if (/^(取消上架|取消发布|不上架了?|不要上架|取消草稿|取消)$/.test(txt)) {
        const pendingProduct = getDb().prepare('SELECT id, title, status FROM products WHERE id = ?').get(pendingListing.productId);
        if (pendingProduct && pendingProduct.status === 'draft') updateProduct(pendingProduct.id, { status: 'archived' });
        deleteSetting(pendingListingKey(user));
        logAudit({ actorId: user.id, actorType: 'bot', action: 'bot_listing_cancel', detail: `#${pendingListing.productId}` });
        return { reply: `已取消本次上架${pendingProduct ? `，草稿 #${pendingProduct.id} 已归档。` : '。'}`, intent: 'listing_cancel', bound: true };
      }
      const confirmation = parsePendingListingConfirmation(txt);
      if (confirmation) {
        if (confirmation.needsPrice) return { reply: '请带上你确认的实际售价，例如：确认上架 24.65 库存 10。未核实的 AI 参考价不会直接上架。', intent: 'listing_pending', bound: true };
        if (!Number.isFinite(confirmation.priceYuan) || confirmation.priceYuan < 0.01 || confirmation.priceYuan > 999999) return { reply: '价格需在 0.01 至 999999 元之间。', intent: 'listing_pending', bound: true };
        const pendingProduct = getDb().prepare('SELECT * FROM products WHERE id = ?').get(pendingListing.productId);
        if (!pendingProduct || pendingProduct.status !== 'draft') {
          deleteSetting(pendingListingKey(user));
          return { reply: '这条上架草稿已不存在或已处理，请重新发送商品照片。', intent: 'listing_pending', bound: true };
        }
        let pendingDesign = null;
        try { pendingDesign = pendingProduct.detail_design ? JSON.parse(pendingProduct.detail_design) : null; } catch { /* ignore */ }
        if (pendingDesign?.hero) {
          pendingDesign.hero = { ...pendingDesign.hero, highlight: `到手价 ¥${confirmation.priceYuan.toFixed(2).replace(/\.00$/, '')}` };
        }
        const published = updateProduct(pendingProduct.id, {
          priceCents: Math.round(confirmation.priceYuan * 100), marketPriceCents: 0,
          ...(confirmation.stock !== null ? { stock: confirmation.stock } : {}),
          status: 'published', ...(pendingDesign ? { detailDesign: pendingDesign } : {}),
        });
        deleteSetting(pendingListingKey(user));
        logAudit({ actorId: user.id, actorType: 'bot', action: 'bot_listing_confirm', detail: `#${pendingProduct.id} ${pendingProduct.title} ¥${confirmation.priceYuan.toFixed(2)}` });
        return {
          reply: [
            '✅ **已按你确认的价格上架**',
            `- 商品：#${published.id} ${published.title}`,
            `- 售价：${money(published.priceCents)}（你确认的售价）`,
            `- 库存：${published.stock} 件`,
            '- 上架后 H5 商城即可查看；如需调整，发送「调价 商品名 到 新价格」。',
          ].join('\n'),
          intent: 'listing', product: published, bound: true,
        };
      }
    }

    // 0b) 商品图片工作室：精修照片 + 生成 3 张带准确中文文案的详情图（需要存在待确认草稿）。
    if (/(修图|精修|详情图|重新做图|重新修图|做图)/.test(txt)) {
      if (!pendingListing?.productId) return { reply: '请先发送商品照片，我会生成上架草稿；然后再说「修图，做3张详情图」。', intent: 'image_studio', bound: true };
      try {
        const studio = await runProductImageStudio(pendingListing.productId);
        logAudit({ actorId: user.id, actorType: 'bot', action: 'bot_image_studio', detail: `#${pendingListing.productId} main=${studio.mainImage} details=${studio.detailImages.length}` });
        const base = String(config.publicBaseUrl || '').replace(/\/$/, '');
        const link = (p) => /^https?:\/\//.test(p) ? p : `${base}${p}`;
        return {
          reply: [
            '✅ 已修好商品主图，并做好 3 张详情图（已附到草稿，仍未上架）。',
            `- 主图精修：${link(studio.mainImage)}`,
            ...studio.detailImages.map((url, i) => `- 详情图 ${i + 1}：${link(url)}`),
            '',
            '图片已写入商品草稿的图库和详情区。',
            '售价还没确认：回复「确认上架 你的售价 库存 10」后才发布；回复「取消上架」可取消。',
          ].join('\n'),
          intent: 'image_studio', bound: true,
        };
      } catch (error) {
        return { reply: `修图/生成详情图失败：${error.message || '未知错误'}。本次没有修改商品。`, intent: 'image_studio_error', bound: true };
      }
    }

    // 1) 明确指令类优先
    if (/^(请|麻烦|帮我)?\s*(上架|新增商品|添加商品|录入商品|发布商品|新品上架)/.test(txt)) {
      return { ...(await handleAction('listing', txt, user)), bound: true };
    }
    if (/^(请|麻烦|帮我)?\s*(把)?\s*(调价|改价|降价|涨价|调整价格|修改价格)/.test(txt)) {
      return { ...(await handleAction('price', txt, user)), bound: true };
    }
    if (/^(请|麻烦|帮我)?\s*(暂停|关闭|下线|停用|关掉|停止|开启|启用|上线|恢复|开放|打开)\s*(活动)?/.test(txt) && !/(服务器|巡检|看门狗)/.test(txt)) {
      return { ...(await handleAction('activity', txt, user)), bound: true };
    }
    if (/^处理告警\s*\d+/.test(txt) || /^告警\s*#?\d+\s*处理$/.test(txt)) {
      return { ...(await handleAction('resolve_alert', txt, user)), bound: true };
    }

    // 1b) 受控安全修复：必须是明确的修复动作指令，避免“怎么处理安全巡检问题”之类的询问被误当作授权。
    const secFixText = txt.replace(/^(请|麻烦|帮我|你)\s*/, '');
    const secFixIntent = /^(修复|解决|处理|修好|清理|修|处理掉)\s*(一下)?\s*(安全(巡检|检查|问题|隐患|提醒|告警)|这些安全(问题|提醒)|巡检问题)/.test(secFixText)
      || /^安全(巡检|检查|问题|隐患|提醒|告警)(报告)?\s*(都|全部|一起)?\s*(修复|解决|处理|修好|清理|修)/.test(secFixText)
      || /^把?\s*(这些)?安全(问题|隐患|提醒|巡检|告警)(报告)?\s*(都|全部|一起)?\s*(修复|解决|处理|修好|清理|修)/.test(secFixText);
    if (secFixIntent) {
      const fixed = await remediateSecurityIssues({ actorId: user.id });
      logAudit({ actorId: user.id, actorType: 'bot', action: 'bot_security_fix', detail: `score=${fixed.report.score} passwords=${fixed.passwordChanges.length}` });
      const lines = ['✅ 已按你的要求修复安全提醒，并完成一次新的快速巡检。'];
      if (fixed.passwordChanges.length) {
        for (const change of fixed.passwordChanges) lines.push(`- 管理员「${change.username}」已更换新密码：\`${change.password}\``);
        lines.push('  请立即保存新密码，并尽快用新密码登录后台；旧默认密码已失效。');
      } else {
        lines.push('- 管理员密码：已不是默认口令，无需重置。');
      }
      lines.push(`- .env 权限：${fixed.envPermission.detail}`);
      lines.push(`- 最新安全评分：${fixed.report.score}/100 · ${fixed.report.summary}`);
      if (fixed.unresolvedAlerts?.length) {
        lines.push(`- 仍有 ${fixed.unresolvedAlerts.length} 条未处理告警：${fixed.unresolvedAlerts.map((a) => `#${a.id} ${a.title}`).join('；')}`);
      } else {
        lines.push('- 暂无未处理安全告警。');
      }
      return { reply: lines.join('\n'), intent: 'security_fix', bound: true, securityFix: { score: fixed.report.score, changedPasswords: fixed.passwordChanges.length } };
    }

    // 2) 只把很短的常用指令走固定快路径；长句/自然语言交给 Agent，避免「库存」等关键词把问题截胡。
    intent = classifyQuickQuery(txt);

    if (intent !== 'unknown') {
      const result = await handleInquiry(intent, user);
      if (result) return { ...result, bound: true };
    }

    // 3) 系统内置运维 Agent（OpenAI 兼容 function calling，工具只读本系统数据）
    try {
      const answer = await askOpsAgent({
        question: txt, user, channel, externalId: externalId || (actor ? `admin:${user.id}` : ''),
      });
      if (answer) {
        logAudit({ actorId: user.id, actorType: 'bot', action: 'bot_agent_chat', detail: truncate(txt, 80) });
        return { reply: answer, intent: 'agent', bound: true };
      }
    } catch (error) {
      console.error('[ops-agent] chat failed:', error?.message || error);
    }

    // 3b) 大模型自由问答（兼容不支持 tools 的模型 / Agent 调用失败时兜底）
    try {
      const answer = await askModelForChat(txt, user);
      if (answer) {
        logAudit({ actorId: user.id, actorType: 'bot', action: 'bot_ai_chat', detail: truncate(txt, 80) });
        return { reply: answer, intent: 'chat', bound: true };
      }
    } catch { /* fallthrough */ }
    return {
      reply: `我还没完全理解「${truncate(txt, 30)}」。\n\n${helpText()}`,
      intent: 'unknown', bound: true,
    };
  } catch (error) {
    return {
      reply: `处理时出了点问题：${error.message || '未知错误'}\n请稍后重试，或到后台手动操作。`,
      intent: 'error', bound: true,
    };
  }
}

export function getBotStatus() {
  const botMeta = config.wecomBot;
  return {
    channels: {
      wecomBotLongConnection: botMeta.longConnectionConfigured,
      wecomBotUrlCallback: botMeta.urlCallbackConfigured,
      wecomBot: botMeta.longConnectionConfigured || botMeta.urlCallbackConfigured,
      wecomCallback: wecomCallbackConfigured(),
      wecomSend: wecomFileConfigured(),
      relay: Boolean(config.bot.relayToken),
      webhook: Boolean(config.bot.webhookUrl),
      aiChat: config.aiConfigured,
    },
    wecomBot: {
      mode: botMeta.mode,
      configured: botMeta.longConnectionConfigured || botMeta.urlCallbackConfigured,
      longConnection: getWecomBotConnectionSnapshot(),
      urlCallbackPath: '/api/bot/wecom-bot',
      ownerUserIdConfigured: Boolean(botMeta.ownerUserId),
      ownerOpenUserIdConfigured: Boolean(botMeta.ownerOpenUserId),
      helperAppConfigured: wecomFileConfigured(),
    },
    relayOwnerConfigured: Boolean(config.bot.relayOwnerId),
    opsAgent: {
      configured: Boolean(config.aiConfigured),
      model: config.ai.model || '',
      toolCount: 11,
    },
    pendingIdentities: listPendingIdentities({ limit: 15 }),
    bindings: listBindings(),
    recentNotifications: listNotifications({ limit: 12 }),
    publicBaseUrl: config.publicBaseUrl || null,
    simulatorAvailable: config.env === 'test',
    webhookHint: '智能机器人（推荐）：企微后台配置「长连接」BotID/Secret（无需公网），或配置 URL 回调 /api/bot/wecom-bot（Token/EncodingAESKey）；自建应用（可选，用于主动应用消息）：/api/bot/wecom；通用中继：POST /api/bot/relay（BOT_RELAY_TOKEN）。',
  };
}
