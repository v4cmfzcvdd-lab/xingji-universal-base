import AiBot from '@wecom/aibot-node-sdk';
import { config } from '../config.js';
import { getDb } from '../db.js';
import { logAudit } from './audit.js';
import { nowIso } from '../utils/time.js';

const { WSClient, generateReqId } = AiBot;

// 官方文档：企业微信智能机器人长连接（wss://openws.work.weixin.qq.com），
// BotID + Secret 订阅；回调消息中的 from.userid 是平台给出的身份，
// 超管创建的机器人返回明文 userid，成员创建的返回加密 open_userid。
// 这里只负责「长连接通道」本身；身份绑定与指令处理在 services/bot.js。
const state = {
  status: 'disabled', // disabled | connecting | reconnecting | connected | authenticated | disconnected | error | stopped
  authenticated: false,
  lastError: null,
  startedAt: null,
  authenticatedAt: null,
  lastMessageAt: null,
  lastInboundFrom: null,
  messagesHandled: 0,
};

let client = null;
const seenMessageIds = new Map();
const MAX_SEEN_IDS = 1000;

export function getWecomBotConnectionSnapshot() {
  return {
    enabled: config.wecomBot.longConnectionConfigured,
    botId: config.wecomBot.botId ? config.wecomBot.botId : null,
    wsUrl: config.wecomBot.wsUrl || 'wss://openws.work.weixin.qq.com',
    status: state.status,
    authenticated: state.authenticated,
    wsConnected: Boolean(client && client.isConnected),
    startedAt: state.startedAt,
    authenticatedAt: state.authenticatedAt,
    lastMessageAt: state.lastMessageAt,
    lastInboundFrom: state.lastInboundFrom,
    messagesHandled: state.messagesHandled,
    lastError: state.lastError,
  };
}

function errorMessage(error) {
  return String(error?.message || error || 'unknown error').slice(0, 300);
}

function rememberMessageId(msgid) {
  if (!msgid) return false;
  if (seenMessageIds.has(msgid)) return true;
  seenMessageIds.set(msgid, Date.now());
  if (seenMessageIds.size > MAX_SEEN_IDS) {
    const first = seenMessageIds.keys().next().value;
    seenMessageIds.delete(first);
  }
  return false;
}

function extractText(body) {
  if (body.msgtype === 'text') return String(body.text?.content || '');
  if (body.msgtype === 'voice') return String(body.voice?.content || '');
  if (body.msgtype === 'mixed') {
    const items = Array.isArray(body.mixed?.msg_item) ? body.mixed.msg_item : [];
    return items.filter((item) => item.msgtype === 'text').map((item) => String(item.text?.content || '')).join('\n');
  }
  return '';
}

async function replyStream(frame, content) {
  if (!client) return;
  const text = String(content || '（无回复内容）').slice(0, 5500);
  const streamId = generateReqId('stream');
  try {
    await client.replyStream(frame, streamId, text, true);
  } catch (error) {
    state.lastError = errorMessage(error);
    console.error('[wecom-bot] 回复消息失败：', state.lastError);
  }
}

async function onMessageFrame(frame) {
  const body = frame?.body || {};
  if (body.aibotid && config.wecomBot.botId && body.aibotid !== config.wecomBot.botId) return;
  const fromUser = String(body.from?.userid || '').trim();
  if (!fromUser) return;
  if (rememberMessageId(String(body.msgid || ''))) return;

  state.lastMessageAt = nowIso();
  state.lastInboundFrom = fromUser;
  state.messagesHandled += 1;

  // 经营数据只在老板单聊中使用；群里其他人可能看到报表，因此群聊不开放指令。
  if (String(body.chattype || 'single') === 'group') {
    await replyStream(frame, '为了经营数据安全，请在企业微信里与「星集 AI 店长」单聊使用管理功能，群聊暂不开放指令。');
    return;
  }

  const msgType = String(body.msgtype || '');
  const text = extractText(body);
  let label = '';
  if (!text) {
    label = msgType === 'image' ? '[图片消息]' : msgType === 'file' ? '[文件消息]' : msgType === 'video' ? '[视频消息]' : `[${msgType || '非文字'}消息]`;
  }

  try {
    // 延迟加载，避免 bot.js ↔ wecom-bot.js 的静态循环依赖。
    const { handleBotMessage } = await import('./bot.js');
    const result = await handleBotMessage({
      channel: 'wecom_bot',
      externalId: fromUser,
      text,
      meta: { chatType: 'single', rawUserId: fromUser, rawType: msgType, messageLabel: label },
    });
    logAudit({
      actorType: 'bot', action: 'wecom_bot_message',
      detail: `from=${fromUser.slice(0, 32)} intent=${result.intent}`,
    });
    await replyStream(frame, result.reply);
  } catch (error) {
    state.lastError = errorMessage(error);
    console.error('[wecom-bot] 处理消息失败：', state.lastError);
    await replyStream(frame, `处理消息时出了点问题：${errorMessage(error)}\n请稍后重试，或到管理后台手动操作。`);
  }
}

/**
 * 启动企业微信智能机器人长连接（仅配置了 WECOM_BOT_MODE=long_connection 且
 * WECOM_BOT_ID / WECOM_BOT_SECRET 时生效）。单实例运行：同一 BotID 只允许一条长连接，
 * 新连接认证成功后会踢掉旧连接，因此只能在当前进程内启动一次。
 */
export function startWecomBotLongConnection() {
  if (!config.wecomBot.longConnectionConfigured) {
    state.status = 'disabled';
    return false;
  }
  if (client) return true;

  state.status = 'connecting';
  state.authenticated = false;
  state.lastError = null;
  state.startedAt = nowIso();
  state.authenticatedAt = null;

  try {
    const options = {
      botId: config.wecomBot.botId,
      secret: config.wecomBot.secret,
      maxReconnectAttempts: -1,
      logger: {
        debug() {},
        info() {},
        warn(message) { console.warn('[wecom-bot]', errorMessage(message)); },
        error(message) { console.error('[wecom-bot]', errorMessage(message)); },
      },
    };
    if (config.wecomBot.wsUrl) options.wsUrl = config.wecomBot.wsUrl;
    client = new WSClient(options);

    client.on('connected', () => {
      if (state.status !== 'authenticated') state.status = 'connected';
    });
    client.on('authenticated', () => {
      state.status = 'authenticated';
      state.authenticated = true;
      state.authenticatedAt = nowIso();
      state.lastError = null;
      console.log(`[wecom-bot] 智能机器人长连接已认证（BotID=${config.wecomBot.botId}）`);
    });
    client.on('reconnecting', (attempt) => {
      state.authenticated = false;
      state.status = 'reconnecting';
      state.lastError = `连接断开，正在重连（第 ${attempt} 次）`;
    });
    client.on('disconnected', (reason) => {
      state.authenticated = false;
      state.status = 'disconnected';
      state.lastError = errorMessage(reason || '连接断开');
    });
    client.on('error', (error) => {
      state.authenticated = false;
      state.status = 'error';
      state.lastError = errorMessage(error);
      console.error('[wecom-bot] 连接异常：', state.lastError);
    });
    client.on('message', (frame) => {
      onMessageFrame(frame).catch((error) => {
        state.lastError = errorMessage(error);
        console.error('[wecom-bot] 消息帧处理失败：', state.lastError);
      });
    });

    client.connect();
    return true;
  } catch (error) {
    state.status = 'error';
    state.lastError = errorMessage(error);
    client = null;
    console.error('[wecom-bot] 启动长连接失败：', state.lastError);
    return false;
  }
}

export function stopWecomBotLongConnection() {
  if (!client) {
    if (state.status !== 'disabled') state.status = 'stopped';
    return;
  }
  try { client.disconnect(); } catch { /* ignore */ }
  client = null;
  state.status = 'stopped';
  state.authenticated = false;
}

export function resolveWecomBotOwnerTarget() {
  // 优先用已经与机器人对话过的官方身份（单聊 chatid = 回调里的 from.userid）。
  const row = getDb().prepare("SELECT external_id FROM bot_bindings WHERE channel = 'wecom_bot' ORDER BY created_at DESC LIMIT 1").get();
  if (row?.external_id) return row.external_id;
  return config.wecomBot.ownerOpenUserId || config.wecomBot.ownerUserId || '';
}

function splitByBytes(text, maxBytes = 3400) {
  const chunks = [];
  let current = '';
  for (const char of String(text || '')) {
    if (Buffer.byteLength(current + char, 'utf8') > maxBytes) {
      chunks.push(current);
      current = '';
    }
    current += char;
  }
  if (current) chunks.push(current);
  return chunks;
}

/**
 * 通过智能机器人长连接主动推送（aibot_send_msg / SDK sendMessage）。
 * 官方限制：老板必须先在该单聊会话里给机器人发送过消息，之后才能主动推送；
 * 未对话过或连接未认证时 SDK 会返回错误，由调用方回退到 Webhook / 应用消息。
 */
export async function sendWecomBotProactive({ title = '', content = '' }) {
  if (!config.wecomBot.longConnectionConfigured) throw new Error('未配置企业微信智能机器人长连接');
  if (!client || !state.authenticated || !client.isConnected) throw new Error('智能机器人长连接尚未认证或已断开');
  const target = resolveWecomBotOwnerTarget();
  if (!target) throw new Error('尚未绑定老板的企业微信身份，无法主动推送');
  const text = title ? `**${title}**\n${content}` : String(content || '');
  const chunks = splitByBytes(text, 3400);
  for (const chunk of chunks) {
    // eslint-disable-next-line no-await-in-loop
    await client.sendMessage(target, { msgtype: 'markdown', markdown: { content: chunk } });
  }
  return { target, chunks: chunks.length };
}
