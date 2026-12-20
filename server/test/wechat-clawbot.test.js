import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xingji-clawbot-test-'));
process.env.NODE_ENV = 'test';
process.env.DATA_DIR = tmpDir;
process.env.JWT_SECRET = 'wechat-clawbot-test-secret-0123456789abcdef';
process.env.ADMIN_USERNAME = 'admin';
process.env.ADMIN_PASSWORD = 'Xingji@2026';
process.env.OPS_SKIP_DEPENDENCY_AUDIT = 'true';
process.env.WATCHDOG_ENABLED = 'false';

const supertest = (await import('supertest')).default;
const { initDb, getDb, getSetting, closeDb } = await import('../src/db.js');
const { seedDatabase } = await import('../src/seed.js');
const { createApp } = await import('../src/app.js');
const clawbot = await import('../src/services/wechat-clawbot.js');

async function waitFor(fn, timeout = 6000, interval = 40) {
  const started = Date.now();
  let last;
  while (Date.now() - started < timeout) {
    // eslint-disable-next-line no-await-in-loop
    last = await fn();
    if (last) return last;
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => setTimeout(resolve, interval));
  }
  throw new Error('waitFor timeout');
}

test('wechat clawbot (iLink): admin scan-QR direct binding, getupdates, reply and logout', async () => {
  initDb();
  await seedDatabase();
  const app = createApp();
  const request = supertest(app);
  const login = await request.post('/api/auth/login').send({ username: 'admin', password: 'Xingji@2026' });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const auth = { Authorization: `Bearer ${login.body.token}` };

  const calls = [];
  let qrStatusCalls = 0;
  let sendShouldFail = false;
  const jsonResponse = (data) => ({ ok: true, status: 200, text: async () => JSON.stringify(data) });
  globalThis.fetch = async (url, options = {}) => {
    const u = String(url);
    calls.push({ url: u, method: options.method || 'GET', body: options.body });
    if (u.includes('get_bot_qrcode')) return jsonResponse({ qrcode: 'qrcode-001', qrcode_img_content: 'https://wx.example/clawbot/qrcode-001' });
    if (u.includes('get_qrcode_status')) {
      qrStatusCalls += 1;
      if (qrStatusCalls === 1) return jsonResponse({ status: 'scaned' });
      return jsonResponse({
        status: 'confirmed', bot_token: 'clawbot-secret-token', ilink_bot_id: 'bot123@im.bot',
        ilink_user_id: 'user123@im.wechat', baseurl: 'https://ilinkai.weixin.qq.com',
      });
    }
    if (u.includes('getupdates')) return jsonResponse({ ret: 0, msgs: [], get_updates_buf: 'buf-1', longpolling_timeout_ms: 100 });
    if (u.includes('sendmessage')) return jsonResponse(sendShouldFail ? { ret: -1, errmsg: 'mock send failed' } : { ret: 0, message_id: 'msg-1' });
    if (u.includes('getconfig')) return jsonResponse({ ret: 0, typing_ticket: 'typing-ticket-1' });
    if (u.includes('sendtyping')) return jsonResponse({ ret: 0 });
    if (u.includes('notifystop')) return jsonResponse({ ret: 0 });
    throw new Error(`unexpected request ${u}`);
  };

  const before = await request.get('/api/admin/bot/wechat-clawbot/status').set(auth);
  assert.equal(before.status, 200);
  assert.equal(before.body.connected, false);

  // 生成二维码：返回 H5 扫码登录链接，二维码内容来自官方 iLink get_bot_qrcode。
  const qr = await request.post('/api/admin/bot/wechat-clawbot/qr').set(auth).send({});
  assert.equal(qr.status, 200, JSON.stringify(qr.body));
  assert.equal(qr.body.login.qrcodeUrl, 'https://wx.example/clawbot/qrcode-001');
  assert.equal(qr.body.login.status, 'wait');

  // 后台轮询 → 已扫码 → confirmed；管理员微信身份直接写入 bot_bindings，无需后台确认。
  const connected = await waitFor(async () => {
    const res = await request.get('/api/admin/bot/wechat-clawbot/status').set(auth);
    return res.body.connected ? res.body : null;
  });
  assert.equal(connected.botId, 'bot123@im.bot');
  assert.equal(connected.userId, 'user123@im.wechat');
  assert.equal(connected.adminName, '星集老板');
  const account = getSetting('wechat_clawbot_account');
  assert.equal(account.token, 'clawbot-secret-token');
  const binding = getDb().prepare("SELECT * FROM bot_bindings WHERE channel = 'wechat_clawbot' AND external_id = 'user123@im.wechat'").get();
  assert.ok(binding, 'scanned admin WeChat identity should be directly bound');
  assert.equal(binding.user_id, login.body.user.id);

  // 通过 iLink 入站消息 → 现有星集 AI 店长 → sendmessage 回复，并使用原 context_token。
  const result = await clawbot.processWechatClawbotInbound({
    message_type: 1, from_user_id: 'user123@im.wechat', context_token: 'ctx-1',
    item_list: [{ type: 1, text_item: { text: '帮助' } }],
  });
  assert.ok(result && result.reply);
  const sendCall = calls.find((call) => call.url.includes('/ilink/bot/sendmessage'));
  assert.ok(sendCall, 'should reply through iLink sendmessage');
  const sentBody = JSON.parse(sendCall.body);
  assert.equal(sentBody.msg.to_user_id, 'user123@im.wechat');
  assert.equal(sentBody.msg.context_token, 'ctx-1');
  assert.equal(sentBody.msg.message_type, 2);
  assert.equal(sentBody.msg.message_state, 2);
  assert.ok(sentBody.msg.item_list[0].text_item.text.includes('星集 AI 店长'));
  assert.ok(calls.some((call) => call.url.includes('/ilink/bot/getupdates')), 'monitor should start long polling after login');
  // 微信里应出现“对方正在输入…”状态，并在回复前取消。
  assert.ok(calls.some((call) => call.url.includes('/ilink/bot/getconfig')), 'should fetch typing_ticket');
  const typingBodies = calls.filter((call) => call.url.includes('/ilink/bot/sendtyping')).map((call) => JSON.parse(call.body));
  assert.ok(typingBodies.some((body) => body.status === 1 && body.typing_ticket === 'typing-ticket-1'), 'should send typing status 1');
  assert.ok(typingBodies.some((body) => body.status === 2 && body.typing_ticket === 'typing-ticket-1'), 'should cancel typing status 2');
  assert.equal(getSetting('wechat_clawbot_account').lastContextToken, 'ctx-1');

  // 未绑定的微信身份不会执行指令，只进入待确认。
  const stranger = await clawbot.processWechatClawbotInbound({
    message_type: 1, from_user_id: 'stranger@im.wechat', context_token: 'ctx-x',
    item_list: [{ type: 1, text_item: { text: '今日日报' } }],
  });
  assert.equal(stranger.bound, false);
  assert.ok(getDb().prepare("SELECT * FROM bot_pending_identities WHERE channel = 'wechat_clawbot' AND external_id = 'stranger@im.wechat'").get());
  // 未绑定用户的消息不能覆盖管理员的主动通知上下文。
  assert.equal(getSetting('wechat_clawbot_account').lastContextToken, 'ctx-1');

  // 群聊消息不触发任何指令或回复。
  const sendCountBeforeGroup = calls.filter((call) => call.url.includes('/ilink/bot/sendmessage')).length;
  const groupResult = await clawbot.processWechatClawbotInbound({
    message_type: 1, from_user_id: 'user123@im.wechat', group_id: 'group-1', context_token: 'ctx-group',
    item_list: [{ type: 1, text_item: { text: '今日日报' } }],
  });
  assert.equal(groupResult, null);
  assert.equal(calls.filter((call) => call.url.includes('/ilink/bot/sendmessage')).length, sendCountBeforeGroup);

  // iLink 返回 HTTP 200 但业务 ret 非 0 时，必须视为失败，不能误记通知 sent。
  sendShouldFail = true;
  await assert.rejects(() => clawbot.sendWechatClawbotText({
    toUserId: 'user123@im.wechat', text: 'test', contextToken: 'ctx-1',
  }), /ret=-1/);
  sendShouldFail = false;

  // 断开连接：清除账号、绑定与轮询。
  const logout = await request.post('/api/admin/bot/wechat-clawbot/logout').set(auth).send({});
  assert.equal(logout.status, 200, JSON.stringify(logout.body));
  assert.equal(logout.body.connected, false);
  assert.equal(getSetting('wechat_clawbot_account'), null);
  assert.equal(getDb().prepare("SELECT COUNT(*) AS count FROM bot_bindings WHERE channel = 'wechat_clawbot'").get().count, 0);
  clawbot.stopWechatClawbotMonitor();

  closeDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
