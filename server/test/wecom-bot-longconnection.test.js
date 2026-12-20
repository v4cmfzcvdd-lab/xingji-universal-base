import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { WebSocketServer } from 'ws';

// 本地模拟企业微信智能机器人长连接服务端：
// 验证订阅（BotID + Secret）→ 下发 aibot_msg_callback → 客户端回复
// aibot_respond_msg（stream）→ 身份待确认 → 管理员确认后正常回答。
// 这里不访问真实企业微信；真实凭证与真实长连接需在部署环境联调。
function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

const port = await getFreePort();
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xingji-bot-ws-test-'));

process.env.NODE_ENV = 'test';
process.env.DATA_DIR = tmpDir;
process.env.JWT_SECRET = 'wecom-bot-ws-test-secret-0123456789';
process.env.OPS_SKIP_DEPENDENCY_AUDIT = 'true';
process.env.WATCHDOG_ENABLED = 'false';
process.env.SEED_DEMO = 'true';
process.env.DEMO_MODE = 'true';
process.env.BOT_RELAY_TOKEN = '';
process.env.WECOM_BOT_MODE = 'long_connection';
process.env.WECOM_BOT_ID = 'bot-ws-test';
process.env.WECOM_BOT_SECRET = 'test-bot-secret';
process.env.WECOM_BOT_WS_URL = `ws://127.0.0.1:${port}`;
// 本文件只验证智能机器人长连接；关闭自建应用 / URL 回调通道。
process.env.WECOM_CORP_ID = '';
process.env.WECOM_AGENT_ID = '';
process.env.WECOM_SECRET = '';
process.env.WECOM_TOKEN = '';
process.env.WECOM_ENCODING_AES_KEY = '';
process.env.WECOM_BOT_TOKEN = '';
process.env.WECOM_BOT_ENCODING_AES_KEY = '';

const { initDb, getDb } = await import('../src/db.js');
const { seedDatabase } = await import('../src/seed.js');
const { bindIdentityByAdmin, getBotStatus } = await import('../src/services/bot.js');
const {
  startWecomBotLongConnection, stopWecomBotLongConnection, getWecomBotConnectionSnapshot,
} = await import('../src/services/wecom-bot.js');

initDb();
await seedDatabase();

const replies = [];
let serverSocket = null;
const wss = new WebSocketServer({ port, host: '127.0.0.1' });
wss.on('connection', (socket) => {
  serverSocket = socket;
  socket.on('message', (raw) => {
    let frame;
    try { frame = JSON.parse(String(raw)); } catch { return; }
    if (!frame || !frame.cmd || !frame.headers?.req_id) return;
    if (frame.cmd === 'aibot_subscribe') {
      assert.equal(frame.body?.bot_id, 'bot-ws-test');
      assert.equal(frame.body?.secret, 'test-bot-secret');
      socket.send(JSON.stringify({ headers: { req_id: frame.headers.req_id }, errcode: 0, errmsg: 'ok' }));
      return;
    }
    if (frame.cmd === 'aibot_respond_msg') {
      replies.push(frame);
      socket.send(JSON.stringify({ headers: { req_id: frame.headers.req_id }, errcode: 0, errmsg: 'ok' }));
      return;
    }
    if (frame.cmd === 'ping') {
      socket.send(JSON.stringify({ headers: { req_id: frame.headers.req_id }, errcode: 0, errmsg: 'ok' }));
    }
  });
});
await new Promise((resolve) => { if (wss.address()) resolve(); else wss.once('listening', resolve); });

async function waitFor(fn, { timeout = 8000, interval = 30 } = {}) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    // eslint-disable-next-line no-await-in-loop
    const value = await fn();
    if (value) return value;
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => setTimeout(resolve, interval));
  }
  throw new Error('waitFor timeout');
}

function sendCallback(reqId, msgid, userid, content) {
  assert.ok(serverSocket, 'long connection should be established');
  serverSocket.send(JSON.stringify({
    cmd: 'aibot_msg_callback',
    headers: { req_id: reqId },
    body: {
      msgid, aibotid: 'bot-ws-test', chattype: 'single', from: { userid },
      msgtype: 'text', text: { content }, create_time: Math.floor(Date.now() / 1000),
    },
  }));
}

test('WeCom intelligent bot long connection: subscribe, stream reply, pending identity, admin confirm', { timeout: 20000 }, async () => {
  try {
    assert.equal(startWecomBotLongConnection(), true);
    await waitFor(() => getWecomBotConnectionSnapshot().authenticated === true);
    const snapshot = getWecomBotConnectionSnapshot();
    assert.equal(snapshot.enabled, true);
    assert.equal(snapshot.botId, 'bot-ws-test');
    assert.equal(snapshot.status, 'authenticated');
    assert.equal(getBotStatus().channels.wecomBotLongConnection, true);

    // 1) 未授权的官方身份发送消息：记录待确认身份，回复管理员确认指引（无绑定码）
    sendCallback('cb-1', 'ws-msg-1', 'boss-ws', '库存预警');
    const first = await waitFor(() => replies.find((r) => r.headers.req_id === 'cb-1'));
    assert.equal(first.cmd, 'aibot_respond_msg');
    assert.equal(first.body.msgtype, 'stream');
    assert.equal(first.body.stream.finish, true);
    assert.match(first.body.stream.content, /管理员会在后台确认/);
    assert.doesNotMatch(first.body.stream.content, /绑定码|绑定 123456/);

    const pending = getBotStatus().pendingIdentities.find((p) => p.channel === 'wecom_bot' && p.externalId === 'boss-ws');
    assert.ok(pending, 'intelligent bot sender identity should be recorded as pending');
    assert.equal(pending.userId, 'boss-ws');
    assert.equal(pending.messageCount, 1);
    assert.match(pending.lastText, /库存预警/);

    // 2) 管理员在后台确认绑定后，同一官方身份可正常执行查询
    const admin = getDb().prepare("SELECT * FROM users WHERE role = 'owner' LIMIT 1").get();
    assert.ok(admin);
    const binding = bindIdentityByAdmin({ channel: 'wecom_bot', externalId: 'boss-ws', adminUser: admin });
    assert.equal(binding.externalId, 'boss-ws');
    sendCallback('cb-2', 'ws-msg-2', 'boss-ws', '库存预警');
    const second = await waitFor(() => replies.find((r) => r.headers.req_id === 'cb-2'));
    assert.equal(second.body.msgtype, 'stream');
    assert.match(second.body.stream.content, /库存概览/);
    assert.equal(getWecomBotConnectionSnapshot().messagesHandled, 2);

    // 3) 重复 msgid 不重复处理（企业微信可能重试推送）
    sendCallback('cb-3', 'ws-msg-2', 'boss-ws', '库存预警');
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.ok(!replies.some((r) => r.headers.req_id === 'cb-3'), 'duplicate msgid should be ignored');
  } finally {
    stopWecomBotLongConnection();
    for (const client of wss.clients) client.terminate();
    await new Promise((resolve) => wss.close(resolve));
  }
});
