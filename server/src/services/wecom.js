import crypto from 'node:crypto';
import { config } from '../config.js';
import { xmlEscape } from '../utils/helpers.js';

const API_BASE = 'https://qyapi.weixin.qq.com/cgi-bin';

export function wecomFileConfigured() {
  return Boolean(config.wecom.corpId && config.wecom.agentId && config.wecom.secret);
}

export function wecomCallbackConfigured() {
  return Boolean(config.wecom.corpId && config.wecom.token && config.wecom.encodingAesKey);
}

export function signatureFor({ token, timestamp, nonce, encrypt }) {
  return crypto.createHash('sha1').update([token, timestamp, nonce, encrypt].map(String).sort().join('')).digest('hex');
}

export function verifyWecomSignature({ token, timestamp, nonce, encrypt, signature }) {
  if (!token || !signature) return false;
  const expected = signatureFor({ token, timestamp, nonce, encrypt });
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(String(signature).toLowerCase(), 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function aesKey(encodingAesKey) {
  return Buffer.from(`${encodingAesKey}=`, 'base64');
}

export function encryptWecomMessage(plainText, { encodingAesKey, receiveId, random16 } = {}) {
  const key = aesKey(encodingAesKey);
  const iv = key.subarray(0, 16);
  const msg = Buffer.from(String(plainText), 'utf8');
  const receiver = Buffer.from(String(receiveId || ''), 'utf8');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(msg.length, 0);
  const body = Buffer.concat([random16 || crypto.randomBytes(16), len, msg, receiver]);
  const padLen = 32 - (body.length % 32 || 32);
  const pad = padLen === 0 ? 32 : padLen;
  const padded = Buffer.concat([body, Buffer.alloc(pad, pad)]);
  const cipher = crypto.createCipheriv('aes-256-cbc', key, iv);
  cipher.setAutoPadding(false);
  const encrypted = Buffer.concat([cipher.update(padded), cipher.final()]);
  return encrypted.toString('base64');
}

export function decryptWecomMessage(encryptedText, { encodingAesKey, receiveId } = {}) {
  const key = aesKey(encodingAesKey);
  const iv = key.subarray(0, 16);
  const decipher = crypto.createDecipheriv('aes-256-cbc', key, iv);
  decipher.setAutoPadding(false);
  const decrypted = Buffer.concat([decipher.update(Buffer.from(String(encryptedText), 'base64')), decipher.final()]);
  const pad = decrypted[decrypted.length - 1];
  if (pad < 1 || pad > 32) throw new Error('企微消息解密失败：填充不合法');
  const unpadded = decrypted.subarray(0, decrypted.length - pad);
  const msgLen = unpadded.readUInt32BE(16);
  const msg = unpadded.subarray(20, 20 + msgLen).toString('utf8');
  const receiver = unpadded.subarray(20 + msgLen).toString('utf8');
  if (receiveId && receiver !== String(receiveId)) throw new Error('企微消息解密失败：ReceiveId 不匹配');
  return msg;
}

export function parseWecomXml(xml) {
  const text = String(xml || '');
  const read = (tag) => {
    const cdata = new RegExp(`<${tag}>\\s*<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>\\s*</${tag}>`, 'i').exec(text);
    if (cdata) return cdata[1];
    const plain = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'i').exec(text);
    return plain ? plain[1] : '';
  };
  return {
    toUser: read('ToUserName'),
    fromUser: read('FromUserName'),
    createTime: read('CreateTime'),
    msgType: read('MsgType'),
    content: read('Content'),
    msgId: read('MsgId'),
    agentId: read('AgentID'),
    event: read('Event'),
    encrypt: read('Encrypt'),
  };
}

/**
 * 企业微信被动回复：外层仅包含加密信封四个字段；
 * 内层明文消息由 encryptWecomMessage 加密后放入 Encrypt。
 */
export function buildPassiveEncryptedXml({ content, timestamp = Math.floor(Date.now() / 1000), nonce = crypto.randomBytes(6).toString('hex') }) {
  const encrypted = encryptWecomMessage(content, {
    encodingAesKey: config.wecom.encodingAesKey,
    receiveId: config.wecom.corpId,
  });
  const signature = signatureFor({ token: config.wecom.token, timestamp, nonce, encrypt: encrypted });
  return `<xml>
<Encrypt><![CDATA[${encrypted}]]></Encrypt>
<MsgSignature><![CDATA[${signature}]]></MsgSignature>
<TimeStamp>${timestamp}</TimeStamp>
<Nonce><![CDATA[${nonce}]]></Nonce>
</xml>`;
}

let tokenCache = { token: '', expiresAt: 0 };

export async function getWecomAccessToken({ force = false } = {}) {
  if (!wecomFileConfigured()) throw new Error('企业微信应用未配置（WECOM_CORP_ID / WECOM_AGENT_ID / WECOM_SECRET）');
  if (!force && tokenCache.token && tokenCache.expiresAt > Date.now() + 60_000) return tokenCache.token;
  const url = `${API_BASE}/gettoken?corpid=${encodeURIComponent(config.wecom.corpId)}&corpsecret=${encodeURIComponent(config.wecom.secret)}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload || payload.errcode !== 0 || !payload.access_token) {
    throw new Error(`获取企业微信 access_token 失败：${payload?.errmsg || response.status}`);
  }
  tokenCache = { token: payload.access_token, expiresAt: Date.now() + (Number(payload.expires_in) || 7200) * 1000 };
  return tokenCache.token;
}

export async function sendWecomMarkdown(content, { toUser = config.wecom.toUser, agentId = config.wecom.agentId } = {}) {
  const token = await getWecomAccessToken();
  const body = {
    touser: toUser || '@all',
    msgtype: 'markdown',
    agentid: Number(agentId),
    markdown: { content: String(content).slice(0, 3800) },
  };
  const response = await fetch(`${API_BASE}/message/send?access_token=${encodeURIComponent(token)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload || payload.errcode !== 0) {
    if (payload?.errcode === 40014 || payload?.errcode === 42001) tokenCache = { token: '', expiresAt: 0 };
    throw new Error(`企业微信发送失败：${payload?.errmsg || response.status}`);
  }
  return payload;
}

/** 企业微信 markdown 单条上限约 4096 字节，按 UTF-8 字节数切分后逐条发送。 */
export async function sendWecomChunked(content, { toUser = config.wecom.toUser, maxBytes = 3400 } = {}) {
  const text = String(content || '');
  const chunks = [];
  let current = '';
  const byteLength = (value) => Buffer.byteLength(value, 'utf8');
  for (const line of text.split('\n')) {
    const candidate = current ? `${current}\n${line}` : line;
    if (byteLength(candidate) <= maxBytes) {
      current = candidate;
      continue;
    }
    if (current) { chunks.push(current); current = ''; }
    if (byteLength(line) <= maxBytes) {
      current = line;
    } else {
      let piece = '';
      for (const char of line) {
        if (byteLength(piece + char) > maxBytes) { chunks.push(piece); piece = ''; }
        piece += char;
      }
      current = piece;
    }
  }
  if (current) chunks.push(current);
  const results = [];
  for (const chunk of chunks) {
    // eslint-disable-next-line no-await-in-loop
    results.push(await sendWecomMarkdown(chunk, { toUser }));
  }
  return results;
}

export async function sendWecomText(content, options = {}) {
  const token = await getWecomAccessToken();
  const body = {
    touser: options.toUser || config.wecom.toUser || '@all',
    msgtype: 'text',
    agentid: Number(options.agentId || config.wecom.agentId),
    text: { content: String(content).slice(0, 1800) },
  };
  const response = await fetch(`${API_BASE}/message/send?access_token=${encodeURIComponent(token)}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload || payload.errcode !== 0) throw new Error(`企业微信发送失败：${payload?.errmsg || response.status}`);
  return payload;
}

export function buildInboundAckXml(parsed) {
  const plain = buildReplyTextXml(parsed.fromUser, parsed.toUser, '收到，正在为你处理，请稍候…');
  return buildPassiveEncryptedXml({ content: plain });
}

/** 构造一条明文文本消息 XML，用于加密后作为被动回复的正文。 */
export function buildPlainTextReply({ toUser, fromUser, content }) {
  return buildReplyTextXml(toUser, fromUser, content);
}

export function buildReplyTextXml(toUser, fromUser, content) {
  return `<xml>
<ToUserName><![CDATA[${toUser}]]></ToUserName>
<FromUserName><![CDATA[${fromUser}]]></FromUserName>
<CreateTime>${Math.floor(Date.now() / 1000)}</CreateTime>
<MsgType><![CDATA[text]]></MsgType>
<Content><![CDATA[${String(content).replace(/]]>/g, ']]]]><![CDATA[>')}]]></Content>
</xml>`;
}

export function xmlEscapeText(text) {
  return xmlEscape(text);
}

// ---------------------------------------------------------------------------
// 企业微信「智能机器人」URL 回调（JSON + 加密，REceiveId 为空）
// 文档：接收消息 100719 / 长连接 101463 / 回调和回复的加解密方案 101033 / 接收消息 101842。
// 注意：智能机器人的 receiveid 传空字符串，不是自建应用的 CorpID；
// 入站与被动回复都是 JSON，且被动回复只支持 stream 消息（不能回普通 text）。
// ---------------------------------------------------------------------------

/** 用智能机器人 URL 回调的 Token + EncodingAESKey 加密并封装被动回复（stream 消息）。 */
export function buildSmartBotEncryptedReply({ plaintext, timestamp, nonce }) {
  const encrypted = encryptWecomMessage(plaintext, {
    encodingAesKey: config.wecomBot.urlEncodingAesKey,
    receiveId: '',
  });
  const msgsignature = signatureFor({
    token: config.wecomBot.urlToken,
    timestamp: String(timestamp),
    nonce: String(nonce),
    encrypt: encrypted,
  });
  return JSON.stringify({
    encrypt: encrypted,
    msgsignature,
    timestamp: Number(timestamp),
    nonce: String(nonce),
  });
}

/** 构造智能机器人 URL 回调的 stream 被动回复明文（finish=true 即最终回复）。 */
export function buildSmartBotStreamReply({ content, streamId }) {
  return JSON.stringify({
    msgtype: 'stream',
    stream: {
      id: String(streamId || randomStreamId()),
      finish: true,
      content: String(content || ''),
    },
  });
}

function randomStreamId() {
  return `stream_${crypto.randomBytes(8).toString('hex')}`;
}

/** 从智能机器人回调中提取发送者身份与文本（入站 JSON 已解密）。 */
export function parseSmartBotInbound(payload) {
  const body = payload && typeof payload === 'object' ? payload : {};
  const chatType = String(body.chattype || 'single');
  const from = body.from && typeof body.from === 'object' ? body.from : {};
  const content = body.msgtype === 'text'
    ? String(body.text?.content || '')
    : body.msgtype === 'voice' ? String(body.voice?.content || '')
      : body.msgtype === 'mixed'
        ? (Array.isArray(body.mixed?.msg_item) ? body.mixed.msg_item : [])
          .filter((item) => item.msgtype === 'text').map((item) => String(item.text?.content || '')).join('\n')
        : '';
  return {
    msgid: String(body.msgid || ''),
    aibotid: String(body.aibotid || ''),
    chatid: String(body.chatid || ''),
    chattype: chatType,
    fromUser: String(from.userid || ''),
    msgType: String(body.msgtype || ''),
    content,
  };
}

// 自建应用与智能机器人的对接：把智能机器人回调里的加密 userid（open_userid）转换成明文 userid。
// 文档 101521：POST /cgi-bin/batch/openuserid_to_userid?access_token=ACCESS_TOKEN
// 请求体 { open_userid_list: [...] }；返回 userid_list / invalid_open_userid_list。
// access_token 必须是自建应用的 token，且成员在该自建应用可见范围内。
const openUserMapCache = new Map();

export async function resolveOpenUserIdToUserId(openUserId) {
  const open = String(openUserId || '').trim();
  if (!open) return null;
  if (!/^wo[A-Za-z0-9_-]+/.test(open)) return open; // 明文 userid 原样返回
  const cached = openUserMapCache.get(open);
  if (cached && cached.expiresAt > Date.now()) return cached.userid;
  if (!wecomFileConfigured()) return null;
  const token = await getWecomAccessToken();
  const response = await fetch(`${API_BASE}/batch/openuserid_to_userid?access_token=${encodeURIComponent(token)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ open_userid_list: [open] }),
    signal: AbortSignal.timeout(10_000),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload || payload.errcode !== 0) {
    const errcode = payload?.errcode;
    if (errcode === 40014 || errcode === 42001) tokenCache = { token: '', expiresAt: 0 };
    throw new Error(`智能机器人 userid 转换失败：${payload?.errmsg || response.status}`);
  }
  const mapped = (Array.isArray(payload.userid_list) ? payload.userid_list : [])
    .find((item) => item && item.open_userid === open);
  const userid = mapped?.userid || null;
  openUserMapCache.set(open, { userid, expiresAt: Date.now() + 10 * 60 * 1000 });
  return userid;
}
