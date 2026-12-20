import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xingji-ops-agent-test-'));
process.env.NODE_ENV = 'test';
process.env.DATA_DIR = tmpDir;
process.env.JWT_SECRET = 'ops-agent-test-secret-0123456789abcdef';
process.env.ADMIN_USERNAME = 'admin';
process.env.ADMIN_PASSWORD = 'Xingji@2026';
process.env.AI_API_KEY = 'test-ai-key';
process.env.AI_BASE_URL = 'https://ai.test/v1';
process.env.AI_MODEL = 'test-model';
process.env.AI_TIMEOUT_MS = '20000';
process.env.OPS_SKIP_DEPENDENCY_AUDIT = 'true';
process.env.WATCHDOG_ENABLED = 'false';

const { initDb, getDb, setSetting, closeDb } = await import('../src/db.js');
const { seedDatabase } = await import('../src/seed.js');
const { askOpsAgent, executeTool, clearOpsAgentHistory } = await import('../src/services/ops-agent.js');
const { notifyOwner } = await import('../src/services/notifier.js');
const { handleBotMessage } = await import('../src/services/bot.js');

test('built-in ops agent: function-calling tools, alert action and ClawBot proactive notification', async () => {
  initDb();
  await seedDatabase();
  const db = getDb();
  const inserted = db.prepare(`
    INSERT INTO alerts (severity, rule_key, title, detail, source, status, created_at)
    VALUES ('critical', 'watchdog:disk', '看门狗预警：磁盘空间即将耗尽', '磁盘使用率 95%', 'watchdog', 'open', ?)
  `).run(new Date().toISOString());
  const alertId = Number(inserted.lastInsertRowid);

  let chatCalls = 0;
  const calls = [];
  const respond = (data) => ({ ok: true, status: 200, text: async () => JSON.stringify(data) });
  globalThis.fetch = async (url, options = {}) => {
    const u = String(url);
    let body = {};
    try { body = options.body ? JSON.parse(options.body) : {}; } catch { body = {}; }
    calls.push({ url: u, body });
    if (u.endsWith('/chat/completions')) {
      chatCalls += 1;
      if (chatCalls === 1) {
        return respond({ choices: [{ message: { role: 'assistant', content: null, tool_calls: [
          { id: 'call_overview', type: 'function', function: { name: 'get_business_overview', arguments: '{}' } },
          { id: 'call_resolve', type: 'function', function: { name: 'resolve_alert', arguments: JSON.stringify({ id: alertId }) } },
        ] } }] });
      }
      return respond({ choices: [{ message: { role: 'assistant', content: '今天经营正常，告警 #' + alertId + ' 已处理。' } }] });
    }
    if (u.includes('/ilink/bot/sendmessage')) return respond({ ret: 0, message_id: 'notif-1' });
    throw new Error(`unexpected request ${u}`);
  };

  const answer = await askOpsAgent({
    question: '今天生意怎么样？顺便把那个磁盘告警处理掉',
    user: { id: 1, name: '星集老板', role: 'owner' },
    channel: 'wechat_clawbot', externalId: 'admin@im.wechat',
  });
  assert.ok(answer && answer.includes('经营正常'));
  assert.equal(chatCalls, 2, 'should call model, execute tools, then call model for final answer');
  const firstChat = calls.find((c) => c.url.endsWith('/chat/completions'));
  assert.equal(firstChat.body.model, 'test-model');
  assert.ok(firstChat.body.tools.some((tool) => tool.function.name === 'get_business_overview'));
  assert.ok(firstChat.body.tools.some((tool) => tool.function.name === 'get_server_status'));
  const secondChat = calls.filter((c) => c.url.endsWith('/chat/completions'))[1];
  const toolMessages = secondChat.body.messages.filter((m) => m.role === 'tool');
  assert.equal(toolMessages.length, 2);
  assert.ok(toolMessages[0].content.includes('dayKey'));
  assert.equal(db.prepare('SELECT status FROM alerts WHERE id = ?').get(alertId).status, 'resolved');

  // Agent 只读工具可直接检查：服务器实时状态 + 安全巡检结果。
  const server = await executeTool('get_server_status', {}, { user: { id: 1 } });
  assert.ok(server && Object.prototype.hasOwnProperty.call(server, 'status'));
  assert.ok(Array.isArray(server.violations));

  // 内置 Agent 的每次工具调用写入审计。
  const audit = db.prepare("SELECT COUNT(*) AS count FROM audit_log WHERE action = 'bot_agent_tool'").get();
  assert.ok(audit.count >= 2);

  // 通过微信 ClawBot 的真实入口：已绑定管理员发送未命中固定意图的问题时，走内置 Agent。
  db.prepare("INSERT INTO bot_bindings (channel, external_id, user_id, created_at) VALUES ('wechat_clawbot', 'admin@im.wechat', 1, ?)")
    .run(new Date().toISOString());
  const viaBot = await handleBotMessage({ channel: 'wechat_clawbot', externalId: 'admin@im.wechat', text: '有什么需要我处理的？' });
  assert.equal(viaBot.intent, 'agent');
  assert.equal(viaBot.reply, '今天经营正常，告警 #' + alertId + ' 已处理。');

  // 看门狗/安全告警：notifyOwner 优先使用已扫码绑定的微信 ClawBot 主动发送。
  setSetting('wechat_clawbot_account', {
    token: 'test-clawbot-token', botId: 'bot@im.bot', userId: 'admin@im.wechat',
    baseUrl: 'https://ilinkai.weixin.qq.com/', adminUserId: 1, adminName: '星集老板',
    connectedAt: new Date().toISOString(), getUpdatesBuf: '',
  });
  const notified = await notifyOwner({
    kind: 'watchdog_alert', title: '【看门狗严重预警】磁盘空间即将耗尽', content: '磁盘使用率 95%，请立即处理。',
  });
  assert.equal(notified.channel, 'wechat_clawbot');
  assert.equal(notified.status, 'sent');
  const sendCall = calls.find((c) => c.url.includes('/ilink/bot/sendmessage'));
  assert.ok(sendCall, 'proactive notification should call ClawBot sendmessage');
  assert.equal(sendCall.body.msg.to_user_id, 'admin@im.wechat');
  assert.ok(sendCall.body.msg.item_list[0].text_item.text.includes('看门狗严重预警'));
  assert.equal(db.prepare("SELECT channel FROM notifications WHERE kind = 'watchdog_alert' ORDER BY id DESC LIMIT 1").get().channel, 'wechat_clawbot');

  clearOpsAgentHistory();
  closeDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
