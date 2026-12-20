import crypto from 'node:crypto';
import { getDb, getSetting, setSetting, deleteSetting } from '../db.js';
import { handleBotMessage } from './bot.js';
import { logAudit } from './audit.js';
import { nowIso } from '../utils/time.js';

/**
 * 微信 ClawBot（微信个人号官方 Bot，腾讯 iLink 协议）。
 *
 * 与「企业微信 Bot」、以及「微信对话开放平台 Bot」都不同：微信 ClawBot 是微信插件里
 * 的「微信 ClawBot / 连接 OpenClaw」功能，底层为腾讯 iLink 协议
 * (https://ilinkai.weixin.qq.com)。它不需要 APPID/Token/AESKey：调用 get_bot_qrcode
 * 生成二维码 → 微信扫码确认 → 服务端拿到 bot_token 与 ilink_user_id → 管理员身份
 * 自动写入 bot_bindings(channel=wechat_clawbot) → 启动 getupdates 长轮询。
 *
 * 协议和请求头字段参照腾讯官方 OpenClaw 插件 @tencent-weixin/openclaw-weixin@2.4.10。
 * 本文件独立实现，不依赖本机 OpenClaw 网关，也不占用 OpenClaw 的账号状态。
 */

const ILINK_BASE_URL = 'https://ilinkai.weixin.qq.com/';
const CLAWBOT_CDN_BASE_URL = 'https://novac2c.cdn.weixin.qq.com/c2c';
const MAX_CLAWBOT_IMAGE_BYTES = 20 * 1024 * 1024;
const ACCOUNT_KEY = 'wechat_clawbot_account';
const LOGIN_TTL_MS = 5 * 60 * 1000;
const LONG_POLL_TIMEOUT_MS = 40 * 1000;
const CHANNEL_VERSION = '2.4.10';
const ILINK_APP_ID = 'bot';
const ILINK_CLIENT_VERSION = (2 << 16) | (4 << 8) | 10; // 2.4.10 -> 132106
const BASE_INFO = { channel_version: CHANNEL_VERSION, bot_agent: 'OpenClaw' };

let loginSession = null;
let loginLoopGeneration = 0;
let monitorAbort = null;
let monitorToken = '';

function normalizeBaseUrl(value) {
  let text = String(value || ILINK_BASE_URL).trim();
  if (!/^https?:\/\//i.test(text)) text = `https://${text}`;
  return text.endsWith('/') ? text : `${text}/`;
}

function randomWechatUin() {
  const value = crypto.randomBytes(4).readUInt32BE(0);
  return Buffer.from(String(value), 'utf8').toString('base64');
}

function isAbort(error) {
  return error && (error.name === 'AbortError' || error.code === 'ILINK_TIMEOUT');
}

function ilinkHeaders(token) {
  return {
    'Content-Type': 'application/json',
    AuthorizationType: 'ilink_bot_token',
    'X-WECHAT-UIN': randomWechatUin(),
    'iLink-App-Id': ILINK_APP_ID,
    'iLink-App-ClientVersion': String(ILINK_CLIENT_VERSION),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

async function ilinkRequest(path, { method = 'POST', token = '', body, timeoutMs = 20 * 1000, signal, baseUrl = ILINK_BASE_URL } = {}) {
  const controller = new AbortController();
  let timedOut = false;
  const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
  const onAbort = () => controller.abort();
  if (signal) signal.addEventListener('abort', onAbort, { once: true });
  try {
    const response = await fetch(`${normalizeBaseUrl(baseUrl)}${String(path).replace(/^\//, '')}`, {
      method,
      headers: ilinkHeaders(token),
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await response.text();
    let data;
    try { data = JSON.parse(text); } catch { throw new Error(`微信 ClawBot 接口返回异常（HTTP ${response.status}）`); }
    if (!response.ok) throw new Error(`微信 ClawBot 接口 HTTP ${response.status}：${data?.errmsg || data?.msg || '请求失败'}`);
    return data;
  } catch (error) {
    if (timedOut || (signal && signal.aborted)) {
      const abortError = new Error('微信 ClawBot 请求超时');
      abortError.name = 'AbortError';
      abortError.code = 'ILINK_TIMEOUT';
      throw abortError;
    }
    throw error;
  } finally {
    clearTimeout(timeout);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

function sleep(ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) { resolve(); return; }
    let timer;
    const onAbort = () => { clearTimeout(timer); resolve(); };
    timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function getWechatClawbotAccount() {
  const account = getSetting(ACCOUNT_KEY, null);
  return account && account.token ? account : null;
}

function publicLoginView() {
  if (!loginSession) return null;
  const { qrcode, pendingVerifyCode, ...safe } = loginSession;
  return { ...safe };
}

export function getWechatClawbotStatus() {
  const account = getWechatClawbotAccount();
  return {
    connected: Boolean(account),
    botId: account?.botId || null,
    userId: account?.userId || null,
    adminUserId: account?.adminUserId || null,
    adminName: account?.adminName || null,
    connectedAt: account?.connectedAt || null,
    login: publicLoginView(),
  };
}

function upsertClawbotBinding(externalId, adminUserId) {
  const db = getDb();
  const now = nowIso();
  // 一个微信 ClawBot 账号只有一个扫码管理员；切换管理员后旧身份立即失效。
  db.prepare("DELETE FROM bot_bindings WHERE channel = 'wechat_clawbot'").run();
  db.prepare(`INSERT INTO bot_bindings (channel, external_id, user_id, created_at) VALUES (?, ?, ?, ?)`)
    .run('wechat_clawbot', externalId, adminUserId, now);
}

async function completeClawbotLogin(statusResponse, session, startMonitor) {
  if (!statusResponse.bot_token || !statusResponse.ilink_bot_id) throw new Error('微信 ClawBot 登录确认但服务器未返回 bot_token / ilink_bot_id');
  const userId = statusResponse.ilink_user_id || '';
  const baseUrl = normalizeBaseUrl(statusResponse.baseurl || session.currentBaseUrl || ILINK_BASE_URL);
  const account = {
    token: statusResponse.bot_token,
    botId: statusResponse.ilink_bot_id,
    userId,
    baseUrl,
    adminUserId: session.adminUserId,
    adminName: session.adminName || '',
    connectedAt: nowIso(),
    getUpdatesBuf: '',
  };
  setSetting(ACCOUNT_KEY, account);
  if (userId) upsertClawbotBinding(userId, session.adminUserId);
  logAudit({
    actorId: session.adminUserId, actorType: 'admin', action: 'wechat_clawbot_connect',
    detail: `bot=${statusResponse.ilink_bot_id} user=${userId ? userId.slice(0, 24) : 'missing'}`,
  });
  loginSession.status = 'confirmed';
  loginSession.message = '已连接微信 ClawBot，当前管理员微信身份已直接绑定。';
  loginSession.completedAt = nowIso();
  if (startMonitor) startWechatClawbotMonitor();
}

async function fetchClawbotQrStatus(baseUrl, qrcode, verifyCode) {
  let path = `ilink/bot/get_qrcode_status?qrcode=${encodeURIComponent(qrcode)}`;
  if (verifyCode) path += `&verify_code=${encodeURIComponent(verifyCode)}`;
  return ilinkRequest(path, { method: 'GET', timeoutMs: LONG_POLL_TIMEOUT_MS, baseUrl });
}

function startClawbotLoginLoop(generation, startMonitor) {
  const loop = async () => {
    let failures = 0;
    while (loginSession && loginSession.generation === generation) {
      try {
        const statusResponse = await fetchClawbotQrStatus(loginSession.currentBaseUrl, loginSession.qrcode, loginSession.pendingVerifyCode);
        if (!loginSession || loginSession.generation !== generation) return;
        failures = 0;
        const status = String(statusResponse.status || 'wait');
        if (status === 'scaned_but_redirect') {
          if (statusResponse.redirect_host) loginSession.currentBaseUrl = normalizeBaseUrl(`https://${statusResponse.redirect_host}`);
          continue;
        }
        if (status === 'need_verifycode') {
          loginSession.status = 'need_verifycode';
          loginSession.message = '请输入手机微信里显示的数字验证码';
          return;
        }
        if (status === 'verify_code_blocked') {
          loginSession.status = 'verify_code_blocked';
          loginSession.message = '验证码多次错误，请重新生成二维码后再试';
          return;
        }
        if (status === 'expired') {
          loginSession.status = 'expired';
          loginSession.message = '二维码已过期，请重新生成';
          return;
        }
        if (status === 'binded_redirect') {
          loginSession.status = 'binded_redirect';
          loginSession.message = '该微信 ClawBot 已绑定过，无需重复连接';
          return;
        }
        if (status === 'confirmed') {
          await completeClawbotLogin(statusResponse, loginSession, startMonitor);
          return;
        }
        loginSession.status = status;
        loginSession.message = status === 'scaned' ? '已扫码，请在微信中确认登录' : '请用管理员微信扫描二维码';
      } catch (error) {
        if (!loginSession || loginSession.generation !== generation) return;
        if (isAbort(error)) continue; // 35 秒长轮询超时是正常情况，继续下一次等待扫码
        failures += 1;
        loginSession.message = failures > 3 ? '等待扫码超时，正在重试…' : '等待微信扫码…';
        await sleep(failures > 3 ? 4000 : 1000);
      }
    }
  };
  void loop();
}

export async function startWechatClawbotLogin(adminUser, { startMonitor = true } = {}) {
  if (!adminUser || !adminUser.id) throw new Error('需要管理员登录');
  if (loginSession && ['wait', 'scaned'].includes(loginSession.status) && Date.now() - loginSession.startedAt < LOGIN_TTL_MS) {
    return getWechatClawbotStatus();
  }
  loginLoopGeneration += 1;
  const generation = loginLoopGeneration;
  const existing = getWechatClawbotAccount();
  const qr = await ilinkRequest('ilink/bot/get_bot_qrcode?bot_type=3', {
    method: 'POST',
    body: { local_token_list: existing?.token ? [existing.token] : [] },
    timeoutMs: 20000,
  });
  if (!qr || !qr.qrcode || !qr.qrcode_img_content) throw new Error('微信 ClawBot 二维码获取失败：返回缺少 qrcode 字段');
  loginSession = {
    generation,
    qrcode: qr.qrcode,
    qrcodeUrl: qr.qrcode_img_content,
    status: 'wait',
    message: '请用管理员微信扫描二维码',
    startedAt: Date.now(),
    expiresAt: Date.now() + LOGIN_TTL_MS,
    adminUserId: adminUser.id,
    adminName: adminUser.name || adminUser.username || '',
    pendingVerifyCode: '',
    currentBaseUrl: ILINK_BASE_URL,
  };
  startClawbotLoginLoop(generation, startMonitor);
  return getWechatClawbotStatus();
}

export async function submitWechatClawbotVerifyCode(code) {
  if (!loginSession || loginSession.status !== 'need_verifycode') throw new Error('当前没有需要输入验证码的登录');
  const value = String(code || '').trim();
  if (!/^\d{4,8}$/.test(value)) throw new Error('请输入手机微信显示的数字验证码');
  loginSession.pendingVerifyCode = value;
  loginSession.status = 'wait';
  loginSession.message = '验证码已提交，等待微信确认';
  loginLoopGeneration += 1;
  const generation = loginLoopGeneration;
  loginSession.generation = generation;
  startClawbotLoginLoop(generation, true);
  return getWechatClawbotStatus();
}

function updateClawbotBuf(token, buf) {
  const account = getWechatClawbotAccount();
  if (!account || account.token !== token) return;
  setSetting(ACCOUNT_KEY, { ...account, getUpdatesBuf: buf });
}

function rememberClawbotContext(token, userId) {
  if (!token || !userId) return null;
  const account = getWechatClawbotAccount();
  // 只有已绑定管理员本人的消息才能刷新全局主动通知上下文，防止陌生人消息覆盖。
  if (!account || account.userId !== userId) return null;
  const next = { ...account, lastContextToken: String(token), lastMessageAt: nowIso() };
  setSetting(ACCOUNT_KEY, next);
  return next;
}

function parseClawbotImageAesKey(aesKeyBase64) {
  const decoded = Buffer.from(String(aesKeyBase64 || ''), 'base64');
  if (decoded.length === 16) return decoded;
  if (decoded.length === 32 && /^[0-9a-fA-F]{32}$/.test(decoded.toString('ascii'))) {
    return Buffer.from(decoded.toString('ascii'), 'hex');
  }
  throw new Error('图片 aes_key 格式无效');
}

function sniffClawbotImageMime(buffer) {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buffer.length >= 12 && buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  if (buffer.length >= 3 && buffer.subarray(0, 3).toString('ascii') === 'GIF') return 'image/gif';
  return 'image/jpeg';
}

/** 下载并解密 iLink 图片消息（AES-128-ECB；media.aes_key 可为 base64 raw16 或 base64(hex32)）。 */
export async function downloadWechatClawbotImageItem(imageItem) {
  const img = imageItem || {};
  const media = img.media || {};
  if (!media.encrypt_query_param && !media.full_url) throw new Error('图片消息缺少下载参数');
  let aesKeyBase64 = '';
  if (img.aeskey && /^[0-9a-fA-F]{32}$/.test(String(img.aeskey))) aesKeyBase64 = Buffer.from(String(img.aeskey), 'hex').toString('base64');
  else if (media.aes_key) aesKeyBase64 = String(media.aes_key);
  const url = media.full_url || `${CLAWBOT_CDN_BASE_URL}/download?encrypted_query_param=${encodeURIComponent(media.encrypt_query_param || '')}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`图片下载失败（HTTP ${response.status}）`);
  const encrypted = Buffer.from(await response.arrayBuffer());
  if (!encrypted.length) throw new Error('图片内容为空');
  if (encrypted.length > MAX_CLAWBOT_IMAGE_BYTES) throw new Error('图片超过 20MB 限制');
  let buffer = encrypted;
  if (aesKeyBase64) {
    const decipher = crypto.createDecipheriv('aes-128-ecb', parseClawbotImageAesKey(aesKeyBase64), null);
    buffer = Buffer.concat([decipher.update(encrypted), decipher.final()]);
  }
  return { buffer, mimetype: sniffClawbotImageMime(buffer) };
}

// iLink 的“对方正在输入”状态：getconfig 拿 typing_ticket → sendtyping status 1 开始 / 2 结束。
// 官方 OpenClaw 插件每 5 秒续发一次 typing，避免较长的 Agent 思考期间提示消失。
const typingTickets = new Map();

async function getClawbotTypingTicket(account, userId, contextToken) {
  const key = `${account.token}|${userId}`;
  const cached = typingTickets.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.ticket;
  try {
    const response = await ilinkRequest('ilink/bot/getconfig', {
      token: account.token,
      body: { ilink_user_id: userId, context_token: contextToken || undefined, base_info: BASE_INFO },
      timeoutMs: 8000,
      baseUrl: account.baseUrl,
    });
    if (response.ret !== undefined && response.ret !== 0) return cached?.ticket || '';
    const ticket = response.typing_ticket || '';
    if (ticket) typingTickets.set(key, { ticket, expiresAt: Date.now() + 6 * 60 * 60 * 1000 });
    return ticket || cached?.ticket || '';
  } catch {
    return cached?.ticket || '';
  }
}

async function sendClawbotTyping(account, userId, ticket, status) {
  try {
    await ilinkRequest('ilink/bot/sendtyping', {
      token: account.token,
      body: { ilink_user_id: userId, typing_ticket: ticket, status, base_info: BASE_INFO },
      timeoutMs: 8000,
      baseUrl: account.baseUrl,
    });
  } catch { /* 输入状态失败不应影响正常回复 */ }
}

async function beginClawbotTyping(account, userId, contextToken) {
  const ticket = await getClawbotTypingTicket(account, userId, contextToken);
  if (!ticket) return null;
  await sendClawbotTyping(account, userId, ticket, 1);
  const timer = setInterval(() => { void sendClawbotTyping(account, userId, ticket, 1); }, 5000);
  if (typeof timer.unref === 'function') timer.unref();
  return async () => {
    clearInterval(timer);
    await sendClawbotTyping(account, userId, ticket, 2);
  };
}

function splitReply(text, size = 1800) {
  const s = String(text || '').trim() || '（空回复）';
  const chunks = [];
  for (let i = 0; i < s.length; i += size) chunks.push(s.slice(i, i + size));
  return chunks;
}

export async function sendWechatClawbotText({ toUserId, text, contextToken = '', account = null }) {
  const active = account || getWechatClawbotAccount();
  if (!active?.token || !toUserId) throw new Error('微信 ClawBot 尚未连接，无法发送消息');
  // iLink 回复需要带上用户最近一条消息的 context_token；主动告警没有新消息时沿用最近一次上下文。
  const context = contextToken || active.lastContextToken || '';
  const chunks = splitReply(text);
  const results = [];
  for (const chunk of chunks) {
    const body = {
      msg: {
        from_user_id: '',
        to_user_id: toUserId,
        client_id: `xingji-clawbot:${Date.now()}-${crypto.randomBytes(4).toString('hex')}`,
        message_type: 2,
        message_state: 2,
        item_list: [{ type: 1, text_item: { text: chunk } }],
        ...(context ? { context_token: context } : {}),
      },
      base_info: BASE_INFO,
    };
    const response = await ilinkRequest('ilink/bot/sendmessage', { token: active.token, body, timeoutMs: 20000, baseUrl: active.baseUrl });
    if (response.ret !== undefined && Number(response.ret) !== 0) {
      throw new Error(`微信 ClawBot 发送失败：ret=${response.ret} ${response.errmsg || response.msg || ''}`.trim());
    }
    if (response.errcode !== undefined && Number(response.errcode) !== 0) {
      throw new Error(`微信 ClawBot 发送失败：errcode=${response.errcode} ${response.errmsg || response.msg || ''}`.trim());
    }
    results.push(response);
  }
  return results;
}

/** 处理一条 iLink 入站消息：交给现有星集 AI 店长逻辑，并回复微信 ClawBot。 */
export async function processWechatClawbotInbound(msg) {
  if (!msg || Number(msg.message_type) !== 1 || !msg.from_user_id) return null;
  // 与企微一致：只处理单聊，群聊消息直接忽略（防止群里触发管理写操作）。
  if (msg.group_id) return null;
  rememberClawbotContext(msg.context_token, msg.from_user_id);
  let text = (msg.item_list || [])
    .filter((item) => Number(item.type) === 1 && item.text_item?.text)
    .map((item) => String(item.text_item.text))
    .join('\n')
    .trim();
  // 部分语音消息会带 iLink 的转写文字 voice_item.text；有的话直接当文字处理，避免误报“只支持文字指令”。
  if (!text) {
    text = (msg.item_list || [])
      .filter((item) => Number(item.type) === 3 && item.voice_item?.text)
      .map((item) => String(item.voice_item.text))
      .join('\n')
      .trim();
  }
  const imageItem = (msg.item_list || []).find((item) => Number(item.type) === 2 && item.image_item);
  if (!text && !imageItem) {
    const itemTypes = [...new Set((msg.item_list || []).map((item) => Number(item.type)).filter(Number.isFinite))];
    let reply;
    if (itemTypes.includes(3)) reply = '收到语音消息。当前我不能直接听语音，请把内容打成文字发给我，或直接发商品照片。';
    else if (itemTypes.includes(4)) reply = '我收到了文件。目前暂时不能直接处理文件，请把商品信息打成文字，或发商品照片。';
    else if (itemTypes.includes(5)) reply = '我收到了视频。目前暂时不能直接处理视频，请发商品照片或文字说明。';
    else if (!itemTypes.length) reply = '这条消息里没有可读取的文字或图片，请重新发送文字或商品照片。';
    else reply = `收到暂不支持的消息类型（type=${itemTypes.join(',')}）。目前支持文字问答和商品照片上架，请用文字或照片发送。`;
    console.warn('[wechat-clawbot] unsupported message item types:', itemTypes.join(',') || '(empty)', 'message_type=', msg.message_type);
    logAudit({ actorId: null, actorType: 'wechat_clawbot', action: 'wechat_clawbot_unsupported_message', detail: `types=${itemTypes.join(',') || 'empty'}` });
    await sendWechatClawbotText({ toUserId: msg.from_user_id, text: reply, contextToken: msg.context_token || '' });
    return { skipped: true, unsupportedTypes: itemTypes };
  }
  const account = getWechatClawbotAccount();
  let stopTyping = null;
  if (account) {
    try { stopTyping = await beginClawbotTyping(account, msg.from_user_id, msg.context_token || ''); } catch { /* 忽略 */ }
  }
  try {
    let imageFile = null;
    if (imageItem) {
      try {
        imageFile = await downloadWechatClawbotImageItem(imageItem.image_item);
      } catch (error) {
        console.error('[wechat-clawbot] image download failed:', error?.message || error);
        await sendWechatClawbotText({
          toUserId: msg.from_user_id,
          text: `图片接收失败：${error?.message || '未知错误'}\n请重新发一次商品照片，或稍后重试。`,
          contextToken: msg.context_token || '',
        });
        return { skipped: true, imageError: error?.message || 'image download failed' };
      }
    }
    const result = await handleBotMessage({
      channel: 'wechat_clawbot',
      externalId: msg.from_user_id,
      text,
      imageFile,
      meta: { rawUserId: msg.from_user_id, chatType: msg.group_id ? 'group' : 'single', rawType: imageFile ? 'image' : 'text', messageLabel: imageFile ? '[图片]' : '' },
    });
    if (stopTyping) { const stop = stopTyping; stopTyping = null; await stop(); }
    await sendWechatClawbotText({ toUserId: msg.from_user_id, text: result.reply, contextToken: msg.context_token || '' });
    return result;
  } finally {
    if (stopTyping) await stopTyping();
  }
}

/** 启动/重启 iLink getupdates 长轮询。可由服务启动时或扫码登录成功后调用。 */
export function startWechatClawbotMonitor() {
  const account = getWechatClawbotAccount();
  if (!account) return false;
  if (monitorAbort && monitorToken === account.token) return true;
  if (monitorAbort) { try { monitorAbort.abort(); } catch { /* ignore */ } }
  monitorAbort = new AbortController();
  monitorToken = account.token;
  const signal = monitorAbort.signal;
  void (async () => {
    let failures = 0;
    while (!signal.aborted) {
      const current = getWechatClawbotAccount();
      if (!current?.token) break;
      const buf = current.getUpdatesBuf || '';
      try {
        const response = await ilinkRequest('ilink/bot/getupdates', {
          token: current.token,
          body: { get_updates_buf: buf, base_info: BASE_INFO },
          timeoutMs: LONG_POLL_TIMEOUT_MS,
          signal,
          baseUrl: current.baseUrl,
        });
        if (signal.aborted) break;
        if (response.errcode === -14 || response.ret === -14) {
          // 会话过期（官方插件同样会暂停一段时间）。保留账号，稍后自动重试。
          await sleep(30000, signal);
          continue;
        }
        if (response.errcode && response.errcode !== 0) throw new Error(response.errmsg || `errcode=${response.errcode}`);
        if (response.ret !== undefined && Number(response.ret) !== 0) throw new Error(response.errmsg || `ret=${response.ret}`);
        failures = 0;
        if (response.get_updates_buf !== undefined) updateClawbotBuf(current.token, String(response.get_updates_buf || ''));
        const messages = Array.isArray(response.msgs) ? response.msgs : [];
        for (const message of messages) {
          try { await processWechatClawbotInbound(message); } catch (error) { console.error('[wechat-clawbot] message handling failed:', error?.message || error); }
        }
        // 正常情况下 getupdates 会 hold 35 秒；若对端立即返回空，避免空转。
        if (!messages.length) await sleep(300, signal);
      } catch (error) {
        if (signal.aborted) break;
        if (isAbort(error)) continue;
        failures += 1;
        console.error('[wechat-clawbot] getupdates failed:', error?.message || error);
        await sleep(failures > 3 ? 30000 : 2000, signal);
      }
    }
    if (monitorAbort?.signal === signal) { monitorAbort = null; monitorToken = ''; }
  })();
  return true;
}

export function stopWechatClawbotMonitor() {
  if (monitorAbort) { try { monitorAbort.abort(); } catch { /* ignore */ } }
  monitorAbort = null;
  monitorToken = '';
}

export async function logoutWechatClawbot(adminUser = null) {
  loginLoopGeneration += 1;
  loginSession = null;
  const account = getWechatClawbotAccount();
  stopWechatClawbotMonitor();
  if (account?.token) {
    try {
      await ilinkRequest('ilink/bot/msg/notifystop', {
        token: account.token,
        body: { base_info: BASE_INFO },
        timeoutMs: 5000,
        baseUrl: account.baseUrl,
      });
    } catch { /* 通知失败不阻塞退出 */ }
  }
  deleteSetting(ACCOUNT_KEY);
  getDb().prepare("DELETE FROM bot_bindings WHERE channel = 'wechat_clawbot'").run();
  if (adminUser) {
    logAudit({ actorId: adminUser.id, actorType: 'admin', action: 'wechat_clawbot_disconnect', detail: 'logout' });
  }
  return getWechatClawbotStatus();
}
