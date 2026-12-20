import crypto from 'node:crypto';
import express from 'express';
import rateLimit from 'express-rate-limit';
import { config } from '../config.js';
import { safeText } from '../utils/helpers.js';
import { handleBotMessage } from '../services/bot.js';
import {
  buildInboundAckXml, buildPassiveEncryptedXml, buildReplyTextXml, decryptWecomMessage, parseWecomXml,
  buildSmartBotEncryptedReply, buildSmartBotStreamReply, parseSmartBotInbound,
  sendWecomChunked, sendWecomMarkdown, verifyWecomSignature, wecomCallbackConfigured, wecomFileConfigured,
} from '../services/wecom.js';
import { logAudit } from '../services/audit.js';

const router = express.Router();
const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const xmlParser = express.text({ type: ['text/xml', 'application/xml', '*/xml'], limit: '1mb' });
const relayLimiter = rateLimit({
  windowMs: 60 * 1000, limit: 90, standardHeaders: true, legacyHeaders: false,
  message: { error: '消息过于频繁，请稍后再试' },
});
const callbackLimiter = rateLimit({
  windowMs: 60 * 1000, limit: 600, standardHeaders: true, legacyHeaders: false,
  skip: () => config.env === 'test',
  message: 'callback rate limit exceeded',
});
router.use(callbackLimiter);

function cut(text, max) {
  const s = String(text || '');
  return s.length > max ? `${s.slice(0, max - 16)}\n…（内容已截断）` : s;
}

// ---------------------------------------------------------------------------
// 企业微信「智能机器人」URL 回调（API 模式二选一，另一种是长连接）
// 官方文档：接收消息 100719、接收消息（回调）101842、加解密方案 101033。
// 关键差异（对照自建应用）：
//   - GET 校验：解密 echostr 时 receiveid 传空字符串（不是 CorpID）；
//   - POST 请求体是 JSON：{"encrypt":"..."}，不是 XML；
//   - 解密后的明文是 JSON（from.userid / chattype / msgtype / text.content 等）；
//   - 被动回复也是加密 JSON，且只支持 stream 消息：
//     外层 {encrypt, msgsignature, timestamp, nonce}，明文 {msgtype:"stream",stream:{id,finish,content}}。
//   - 5 秒内必须响应；适合快速指令。生产推荐优先使用长连接（无需公网、无 5 秒限制）。
// ---------------------------------------------------------------------------
const smartBotSeen = new Map();
const SMART_BOT_SEEN_TTL_MS = 10 * 60 * 1000;

function smartBotNonTextLabel(msgType) {
  if (msgType === 'image') return '[图片消息]';
  if (msgType === 'file') return '[文件消息]';
  if (msgType === 'video') return '[视频消息]';
  if (msgType === 'mixed') return '[图文消息]';
  if (msgType === 'voice') return '[语音消息]';
  return `[${msgType || '非文字'}消息]`;
}

function rememberSmartBotMessage(msgid, content) {
  if (!msgid) return;
  const now = Date.now();
  smartBotSeen.set(msgid, { content, expiresAt: now + SMART_BOT_SEEN_TTL_MS });
  if (smartBotSeen.size > 800) {
    for (const [key, value] of smartBotSeen) {
      if (value.expiresAt < now || smartBotSeen.size > 800) smartBotSeen.delete(key);
    }
  }
}

function cachedSmartBotReply(msgid) {
  if (!msgid) return null;
  const hit = smartBotSeen.get(msgid);
  if (!hit) return null;
  if (hit.expiresAt < Date.now()) { smartBotSeen.delete(msgid); return null; }
  return hit.content;
}

router.get('/wecom-bot', (req, res) => {
  if (!config.wecomBot.urlCallbackConfigured) return res.status(503).type('text').send('wecom intelligent bot url callback not configured');
  const signature = String(req.query.msg_signature || req.query.signature || '');
  const timestamp = String(req.query.timestamp || '');
  const nonce = String(req.query.nonce || '');
  const echostr = String(req.query.echostr || '');
  const valid = verifyWecomSignature({ token: config.wecomBot.urlToken, timestamp, nonce, encrypt: echostr, signature });
  if (!valid) return res.status(403).type('text').send('invalid signature');
  try {
    // 智能机器人：receiveid 传空字符串。
    const plain = decryptWecomMessage(echostr, { encodingAesKey: config.wecomBot.urlEncodingAesKey, receiveId: '' });
    return res.type('text').send(plain);
  } catch (error) {
    return res.status(400).type('text/plain; charset=utf-8').send('回调消息解密失败');
  }
});

router.post('/wecom-bot', asyncHandler(async (req, res) => {
  if (!config.wecomBot.urlCallbackConfigured) return res.status(503).type('text').send('wecom intelligent bot url callback not configured');
  const signature = String(req.query.msg_signature || req.query.signature || '');
  const timestamp = String(req.query.timestamp || '');
  const nonce = String(req.query.nonce || '');
  const encrypted = String(req.body?.encrypt || '');
  if (!encrypted) return res.status(400).type('text').send('missing encrypt');
  const valid = verifyWecomSignature({ token: config.wecomBot.urlToken, timestamp, nonce, encrypt: encrypted, signature });
  if (!valid) return res.status(403).type('text').send('invalid signature');

  let payload;
  try {
    const plain = decryptWecomMessage(encrypted, { encodingAesKey: config.wecomBot.urlEncodingAesKey, receiveId: '' });
    payload = JSON.parse(plain);
  } catch (error) {
    return res.status(400).type('text/plain; charset=utf-8').send('回调消息解密失败');
  }
  const incoming = parseSmartBotInbound(payload);
  if (!incoming.fromUser) return res.status(400).type('text').send('invalid message');
  if (config.wecomBot.botId && incoming.aibotid && incoming.aibotid !== config.wecomBot.botId) {
    return res.status(403).type('text').send('bot id mismatch');
  }

  let replyContent;
  const cached = cachedSmartBotReply(incoming.msgid);
  if (cached) {
    replyContent = cached;
  } else {
    try {
      if (incoming.chattype === 'group') {
        replyContent = '为了经营数据安全，请在企业微信里与「星集 AI 店长」单聊使用管理功能，群聊暂不开放指令。';
      } else {
        const text = incoming.content;
        const label = text ? '' : smartBotNonTextLabel(incoming.msgType);
        const result = await handleBotMessage({
          channel: 'wecom_bot',
          externalId: incoming.fromUser,
          text,
          meta: { chatType: incoming.chattype, rawUserId: incoming.fromUser, rawType: incoming.msgType, messageLabel: label },
        });
        replyContent = result.reply;
        logAudit({ actorType: 'bot', action: 'wecom_bot_message', detail: `from=${incoming.fromUser.slice(0, 32)} intent=${result.intent}` });
      }
    } catch (error) {
      replyContent = `处理消息时出了点问题：${cut(error.message, 200)}\n请稍后重试，或到管理后台手动操作。`;
    }
    rememberSmartBotMessage(incoming.msgid, replyContent);
  }

  const timestampNum = String(timestamp || Math.floor(Date.now() / 1000));
  const nonceStr = String(nonce || crypto.randomBytes(8).toString('hex'));
  const plaintext = buildSmartBotStreamReply({ content: String(replyContent || '').slice(0, 5500) });
  const body = buildSmartBotEncryptedReply({ plaintext, timestamp: timestampNum, nonce: nonceStr });
  return res.json(JSON.parse(body));
}));

// ---------------------------------------------------------------------------
// 企业微信自建应用回调（加密模式，可选：用于主动应用消息/兼容旧配置）
// ---------------------------------------------------------------------------
router.get('/wecom', (req, res) => {
  if (!wecomCallbackConfigured()) return res.status(503).type('text').send('wecom callback not configured');
  const signature = String(req.query.msg_signature || req.query.signature || '');
  const timestamp = String(req.query.timestamp || '');
  const nonce = String(req.query.nonce || '');
  const echostr = String(req.query.echostr || '');
  const valid = verifyWecomSignature({ token: config.wecom.token, timestamp, nonce, encrypt: echostr, signature });
  if (!valid) return res.status(403).type('text').send('invalid signature');
  try {
    const plain = decryptWecomMessage(echostr, { encodingAesKey: config.wecom.encodingAesKey, receiveId: config.wecom.corpId });
    return res.type('text').send(plain);
  } catch (error) {
    return res.status(400).type('text/plain; charset=utf-8').send('回调消息解密失败');
  }
});

router.post('/wecom', xmlParser, asyncHandler(async (req, res) => {
  if (!wecomCallbackConfigured()) return res.status(503).type('text').send('wecom callback not configured');
  const signature = String(req.query.msg_signature || req.query.signature || '');
  const timestamp = String(req.query.timestamp || '');
  const nonce = String(req.query.nonce || '');
  const outer = parseWecomXml(req.body);
  if (!outer.encrypt) return res.status(400).type('text').send('missing Encrypt');
  const valid = verifyWecomSignature({ token: config.wecom.token, timestamp, nonce, encrypt: outer.encrypt, signature });
  if (!valid) return res.status(403).type('text').send('invalid signature');

  let parsed;
  try {
    const plainXml = decryptWecomMessage(outer.encrypt, { encodingAesKey: config.wecom.encodingAesKey, receiveId: config.wecom.corpId });
    parsed = parseWecomXml(plainXml);
  } catch (error) {
    return res.status(400).type('text/plain; charset=utf-8').send('回调消息解密失败');
  }
  if (!parsed.fromUser) return res.status(400).type('text').send('invalid message');

  const isText = parsed.msgType === 'text' && parsed.content;
  if (!isText) {
    // 事件或非文字消息：先回执，再通过应用消息提示支持范围。
    if (wecomFileConfigured()) {
      res.type('application/xml').send(buildInboundAckXml(parsed));
      setImmediate(() => {
        sendWecomChunked('目前我支持文字指令（如「今日日报」「库存预警」「上架 商品名 价格 59」）。图片商品识别请在管理后台「AI 上架」或小程序管理端使用拍照上架。', { toUser: parsed.fromUser }).catch(() => {});
      });
    } else {
      res.type('application/xml').send(buildPassiveEncryptedXml({
        content: buildReplyTextXml(parsed.fromUser, parsed.toUser, '目前我支持文字指令，请输入「帮助」查看用法。'),
      }));
    }
    return;
  }

  // 已配置应用消息发送能力时走「先回执 → 异步处理 → 主动推送」，避免微信 5 秒超时。
  if (wecomFileConfigured()) {
    res.type('application/xml').send(buildInboundAckXml(parsed));
    setImmediate(async () => {
      try {
        const result = await handleBotMessage({ channel: 'wecom', externalId: parsed.fromUser, text: parsed.content });
        logAudit({ actorType: 'bot', action: 'wecom_message', detail: `from=${parsed.fromUser.slice(0, 32)} intent=${result.intent}` });
        await sendWecomChunked(result.reply, { toUser: parsed.fromUser });
      } catch (error) {
        await sendWecomMarkdown(`处理消息时出错：${cut(error.message, 200)}`, { toUser: parsed.fromUser }).catch(() => {});
      }
    });
    return;
  }

  // 仅配置了回调、未配置应用消息发送能力时，同步处理并用被动回复返回（截断到安全长度）。
  const result = await handleBotMessage({ channel: 'wecom', externalId: parsed.fromUser, text: parsed.content });
  res.type('application/xml').send(buildPassiveEncryptedXml({
    content: buildReplyTextXml(parsed.fromUser, parsed.toUser, cut(result.reply, 900)),
  }));
}));

// ---------------------------------------------------------------------------
// 通用微信 Bot 中继（个人微信桥接 / 第三方 Bot 平台）
// 请求：POST /api/bot/relay  Authorization: Bearer <BOT_RELAY_TOKEN>
// 请求体：{ "from": "老板的微信ID", "text": "今日日报" }
// 响应：{ "reply": "...", "intent": "report", "bound": true }
// ---------------------------------------------------------------------------
router.post('/relay', relayLimiter, asyncHandler(async (req, res) => {
  if (!config.bot.relayToken) {
    return res.status(503).json({ error: '未配置 BOT_RELAY_TOKEN，Bot 中继未启用' });
  }
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : String(req.headers['x-bot-token'] || '');
  if (!token || token !== config.bot.relayToken) return res.status(401).json({ error: 'Bot 中继令牌不正确' });
  const from = safeText(req.body?.from || req.body?.userId || req.body?.externalId || 'default', 80) || 'default';
  const text = safeText(req.body?.text ?? req.body?.content ?? '', 500);
  const result = await handleBotMessage({ channel: 'relay', externalId: from, text });
  return res.json(result);
}));

export default router;
