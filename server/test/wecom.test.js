import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xingji-wecom-test-'));
const encodingAesKey = crypto.randomBytes(32).toString('base64').replace(/=+$/, '').slice(0, 43);
const smartBotAesKey = crypto.randomBytes(32).toString('base64').replace(/=+$/, '').slice(0, 43);
process.env.NODE_ENV = 'test';
process.env.DATA_DIR = tmpDir;
process.env.JWT_SECRET = 'wecom-test-secret-0123456789abcdef';
process.env.OPS_SKIP_DEPENDENCY_AUDIT = 'true';
process.env.WATCHDOG_ENABLED = 'false';
process.env.SEED_DEMO = 'true';
process.env.DEMO_MODE = 'true';
process.env.WECOM_CORP_ID = 'ww-test-corp';
process.env.WECOM_AGENT_ID = '1000002';
process.env.WECOM_SECRET = 'test-wecom-secret';
process.env.WECOM_TOKEN = 'testtoken';
process.env.WECOM_ENCODING_AES_KEY = encodingAesKey;
process.env.WECOM_TO_USER = 'boss';
// 企业微信智能机器人（区别于上面的自建应用）：URL 回调模式，receiveid 为空。
process.env.WECOM_BOT_MODE = 'url_callback';
process.env.WECOM_BOT_ID = 'bot-test';
process.env.WECOM_BOT_TOKEN = 'test-bot-token';
process.env.WECOM_BOT_ENCODING_AES_KEY = smartBotAesKey;
process.env.BOT_RELAY_TOKEN = '';

const supertest = (await import('supertest')).default;
const { initDb, getDb } = await import('../src/db.js');
const { seedDatabase } = await import('../src/seed.js');
const { createApp } = await import('../src/app.js');
const {
  encryptWecomMessage, decryptWecomMessage, signatureFor, verifyWecomSignature, parseWecomXml,
  buildPlainTextReply,
} = await import('../src/services/wecom.js');
const { handleBotMessage, getBotStatus } = await import('../src/services/bot.js');
const { config } = await import('../src/config.js');

initDb();
await seedDatabase();
const app = createApp();
const request = supertest(app);
const corpId = 'ww-test-corp';

function buildInboundMessageXml({ from, content, msgType = 'text', encrypted, toUser = corpId, agentId = '1000002' }) {
  const inner = `<xml><ToUserName><![CDATA[${toUser}]]></ToUserName><FromUserName><![CDATA[${from}]]></FromUserName><CreateTime>${Math.floor(Date.now() / 1000)}</CreateTime><MsgType><![CDATA[${msgType}]]></MsgType><Content><![CDATA[${content}]]></Content><MsgId>${Date.now()}</MsgId><AgentID>${agentId}</AgentID></xml>`;
  const enc = encrypted || encryptWecomMessage(inner, { encodingAesKey, receiveId: corpId });
  return {
    inner,
    encrypt: enc,
    outer: `<xml><ToUserName><![CDATA[${toUser}]]></ToUserName><FromUserName><![CDATA[${from}]]></FromUserName><CreateTime>${Math.floor(Date.now() / 1000)}</CreateTime><MsgType><![CDATA[text]]></MsgType><Content><![CDATA[${enc}]]></Content><MsgId>${Date.now()}</MsgId><AgentID>${agentId}</AgentID><Encrypt><![CDATA[${enc}]]></Encrypt></xml>`,
  };
}

function signedQuery(encrypt, timestamp = '1700000000', nonce = 'nonce123', token = 'testtoken') {
  const msgSignature = signatureFor({ token, timestamp, nonce, encrypt });
  return { msg_signature: msgSignature, timestamp, nonce };
}

function encryptSmartBotPayload(payload) {
  return encryptWecomMessage(JSON.stringify(payload), { encodingAesKey: smartBotAesKey, receiveId: '' });
}

function smartBotQuery(encrypt, timestamp = '1700000100', nonce = 'smart-nonce') {
  return signedQuery(encrypt, timestamp, nonce, 'test-bot-token');
}

async function adminAuth() {
  const login = await request.post('/api/auth/login').send({ username: config.adminUsername, password: config.adminPassword });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  return { Authorization: `Bearer ${login.body.token}` };
}

test('WeCom AES crypto and signature round-trip', () => {
  const payload = '你好，星集优选 🤖\n<b>不应被 HTML 转义</b> & "quotes"';
  const encrypted = encryptWecomMessage(payload, { encodingAesKey, receiveId: corpId });
  assert.notEqual(encrypted, payload);
  const decrypted = decryptWecomMessage(encrypted, { encodingAesKey, receiveId: corpId });
  assert.equal(decrypted, payload);

  assert.throws(() => decryptWecomMessage(encrypted, { encodingAesKey, receiveId: 'ww-other-corp' }), /ReceiveId/);
  assert.throws(() => decryptWecomMessage('broken-base64', { encodingAesKey, receiveId: corpId }));

  const signature = signatureFor({ token: 'testtoken', timestamp: '1700000000', nonce: 'abc', encrypt: encrypted });
  assert.match(signature, /^[0-9a-f]{40}$/);
  assert.equal(verifyWecomSignature({ token: 'testtoken', timestamp: '1700000000', nonce: 'abc', encrypt: encrypted, signature }), true);
  assert.equal(verifyWecomSignature({ token: 'testtoken', timestamp: '1700000000', nonce: 'abc', encrypt: encrypted, signature: '0'.repeat(40) }), false);
  assert.equal(verifyWecomSignature({ token: 'testtoken', timestamp: '1700000001', nonce: 'abc', encrypt: encrypted, signature }), false);
});

test('WeCom XML parsing handles CDATA, plain values and encrypted envelopes', () => {
  const xml = `<xml><ToUserName><![CDATA[ww-test-corp]]></ToUserName><FromUserName><![CDATA[boss]]></FromUserName><CreateTime>1700000000</CreateTime><MsgType><![CDATA[text]]></MsgType><Content><![CDATA[今日日报 <重要>]]></Content><MsgId>123</MsgId><AgentID>1000002</AgentID></xml>`;
  const parsed = parseWecomXml(xml);
  assert.equal(parsed.toUser, 'ww-test-corp');
  assert.equal(parsed.fromUser, 'boss');
  assert.equal(parsed.msgType, 'text');
  assert.equal(parsed.content, '今日日报 <重要>');
  assert.equal(parsed.agentId, '1000002');

  const reply = buildPlainTextReply({ toUser: 'boss', fromUser: corpId, content: 'a]]>b & <c>' });
  assert.match(reply, /a\]\]\]\]><!\[CDATA\[>b & <c>/);
});

test('WeCom callback URL verification decrypts echostr and rejects bad signatures', async () => {
  const echostrPlain = encryptWecomMessage('echo-12345', { encodingAesKey, receiveId: corpId });
  const query = signedQuery(echostrPlain);
  const ok = await request.get('/api/bot/wecom').query({ ...query, echostr: echostrPlain });
  assert.equal(ok.status, 200);
  assert.equal(ok.text, 'echo-12345');

  const bad = await request.get('/api/bot/wecom').query({ ...query, echostr: echostrPlain, msg_signature: 'f'.repeat(40) });
  assert.equal(bad.status, 403);
});

test('WeCom callback inbound text is decrypted, acked and answered via app message API', async () => {
  const originalFetch = globalThis.fetch;
  const apiCalls = [];
  globalThis.fetch = async (url, options = {}) => {
    apiCalls.push({ url: String(url), body: options.body ? JSON.parse(options.body) : null });
    if (String(url).includes('/gettoken')) {
      return new Response(JSON.stringify({ errcode: 0, errmsg: 'ok', access_token: 'fake-access-token', expires_in: 7200 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (String(url).includes('/message/send')) {
      return new Response(JSON.stringify({ errcode: 0, errmsg: 'ok' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  try {
    // 1) 未授权身份发消息：先收到加密回执，再由应用消息收到「等待管理员在后台确认」的引导；
    //    平台给出的官方身份被记录为待确认身份，不在对话内下发/校验任何绑定码。
    const first = buildInboundMessageXml({ from: 'boss-wecom', content: '帮助' });
    const firstQuery = signedQuery(first.encrypt);
    const res1 = await request.post('/api/bot/wecom').query(firstQuery).set('Content-Type', 'text/xml').send(first.outer);
    assert.equal(res1.status, 200, res1.text);
    assert.match(res1.text, /<Encrypt><!\[CDATA\[/);
    assert.match(res1.text, /<MsgSignature>/);
    await new Promise((resolve) => setTimeout(resolve, 250));
    const sends = apiCalls.filter((c) => c.url.includes('/message/send'));
    assert.ok(sends.length >= 1, 'expected async reply through message/send');
    assert.equal(sends[0].body.touser, 'boss-wecom');
    assert.match(sends[0].body.markdown.content, /管理员.*后台确认|管理员会在后台确认/);
    assert.doesNotMatch(sends[0].body.markdown.content, /绑定码|绑定 123456/);
    const pending = getBotStatus().pendingIdentities.find((p) => p.channel === 'wecom' && p.externalId === 'boss-wecom');
    assert.ok(pending, 'official sender id should be recorded as pending');
    assert.equal(pending.messageCount, 1);

    // 2) 管理员在后台确认绑定（官方身份来自回调，管理员只做授权确认），再发消息应收到正常指令响应
    const adminHeaders = await adminAuth();
    const bindRes = await request.post('/api/admin/bot/bind').set(adminHeaders).send({ channel: 'wecom', externalId: 'boss-wecom' });
    assert.equal(bindRes.status, 200, JSON.stringify(bindRes.body));
    assert.equal(bindRes.body.binding.externalId, 'boss-wecom');
    apiCalls.length = 0;
    const second = buildInboundMessageXml({ from: 'boss-wecom', content: '库存预警' });
    const res2 = await request.post('/api/bot/wecom').query(signedQuery(second.encrypt)).set('Content-Type', 'text/xml').send(second.outer);
    assert.equal(res2.status, 200);
    await new Promise((resolve) => setTimeout(resolve, 250));
    const stockSends = apiCalls.filter((c) => c.url.includes('/message/send'));
    assert.ok(stockSends.length >= 1);
    assert.match(stockSends[0].body.markdown.content, /库存概览/);

    // 3) 错误签名被拒绝，不触发任何业务处理
    apiCalls.length = 0;
    const third = buildInboundMessageXml({ from: 'boss-wecom', content: '今日日报' });
    const badRes = await request.post('/api/bot/wecom').query({ ...signedQuery(third.encrypt), msg_signature: 'a'.repeat(40) }).set('Content-Type', 'text/xml').send(third.outer);
    assert.equal(badRes.status, 403);
    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.equal(apiCalls.length, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('WeCom intelligent bot URL callback verification uses empty receiveid and rejects bad signatures', async () => {
  const echostrPlain = encryptWecomMessage('smart-echo-123', { encodingAesKey: smartBotAesKey, receiveId: '' });
  const query = signedQuery(echostrPlain, '1700000000', 'botnonce', 'test-bot-token');
  const ok = await request.get('/api/bot/wecom-bot').query({ ...query, echostr: echostrPlain });
  assert.equal(ok.status, 200);
  assert.equal(ok.text, 'smart-echo-123');

  const bad = await request.get('/api/bot/wecom-bot').query({ ...query, echostr: echostrPlain, msg_signature: 'f'.repeat(40) });
  assert.equal(bad.status, 403);

  // 智能机器人 URL 回调独立于自建应用回调；智能机器人模式下不启动长连接。
  const status = getBotStatus();
  assert.equal(status.channels.wecomBotUrlCallback, true);
  assert.equal(status.channels.wecomBotLongConnection, false);
});

test('WeCom intelligent bot URL callback: encrypted JSON stream reply and admin-confirmed identity binding', async () => {
  const inbound = (msgid, content) => ({
    msgid, aibotid: 'bot-test', chattype: 'single', from: { userid: 'boss-smart' },
    msgtype: 'text', text: { content }, create_time: Math.floor(Date.now() / 1000),
  });
  const post = async (payload, { badSignature = false } = {}) => {
    const encrypted = encryptSmartBotPayload(payload);
    const query = smartBotQuery(encrypted);
    const res = await request.post('/api/bot/wecom-bot')
      .query(badSignature ? { ...query, msg_signature: 'a'.repeat(40) } : query)
      .send({ encrypt: encrypted });
    return { res, query };
  };

  // 1) 未授权身份：官方加密 JSON 回调 → 加密 JSON stream 被动回复；身份进入待确认列表。
  const first = await post(inbound('smart-msg-1', '库存预警'));
  assert.equal(first.res.status, 200, first.res.text);
  assert.match(first.res.headers['content-type'], /application\/json/);
  const outer = first.res.body;
  assert.ok(outer.encrypt && outer.msgsignature, 'reply must be encrypted JSON envelope');
  assert.equal(outer.nonce, first.query.nonce);
  assert.equal(verifyWecomSignature({
    token: 'test-bot-token', timestamp: first.query.timestamp, nonce: first.query.nonce,
    encrypt: outer.encrypt, signature: outer.msgsignature,
  }), true);
  const reply = JSON.parse(decryptWecomMessage(outer.encrypt, { encodingAesKey: smartBotAesKey, receiveId: '' }));
  assert.equal(reply.msgtype, 'stream', 'passive reply for intelligent bot must be a stream message');
  assert.equal(reply.stream.finish, true);
  assert.match(reply.stream.content, /管理员会在后台确认/);
  assert.doesNotMatch(reply.stream.content, /绑定码|绑定 123456/);

  const pending = getBotStatus().pendingIdentities.find((p) => p.channel === 'wecom_bot' && p.externalId === 'boss-smart');
  assert.ok(pending, 'official sender id must be recorded as pending identity');
  assert.equal(pending.messageCount, 1);
  assert.match(pending.lastText, /库存预警/);

  // 2) 错误签名直接拒绝，不进入业务、不改变待确认身份；
  const bad = await post(inbound('smart-msg-bad', '今日日报'), { badSignature: true });
  assert.equal(bad.res.status, 403);
  const pendingAfterBad = getBotStatus().pendingIdentities.find((p) => p.channel === 'wecom_bot' && p.externalId === 'boss-smart');
  assert.equal(pendingAfterBad.messageCount, 1);

  // 3) 管理员在后台确认绑定（身份来源是官方回调，不能凭空绑定一个未出现过的 ID）。
  const adminHeaders = await adminAuth();
  const bind = await request.post('/api/admin/bot/bind').set(adminHeaders).send({ channel: 'wecom_bot', externalId: 'boss-smart' });
  assert.equal(bind.status, 200, JSON.stringify(bind.body));
  assert.equal(bind.body.binding.channel, 'wecom_bot');
  assert.equal(bind.body.binding.externalId, 'boss-smart');

  // 4) 绑定后同一身份发送指令，收到加密 stream 业务回复。
  const second = await post(inbound('smart-msg-2', '库存预警'));
  assert.equal(second.res.status, 200, second.res.text);
  const reply2 = JSON.parse(decryptWecomMessage(second.res.body.encrypt, { encodingAesKey: smartBotAesKey, receiveId: '' }));
  assert.equal(reply2.msgtype, 'stream');
  assert.match(reply2.stream.content, /库存概览/);

  const status = getBotStatus();
  assert.equal(status.wecomBot.mode, 'url_callback');
  assert.equal(status.wecomBot.longConnection.enabled, false);
  assert.ok(status.bindings.some((b) => b.channel === 'wecom_bot' && b.externalId === 'boss-smart'));
});
