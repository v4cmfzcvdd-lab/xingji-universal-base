import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xingji-clawbot-unsupported-test-'));
process.env.NODE_ENV = 'test';
process.env.DATA_DIR = tmpDir;
process.env.JWT_SECRET = 'clawbot-unsupported-test-secret-0123456789abcdef';
process.env.WATCHDOG_ENABLED = 'false';
const { initDb, getDb, setSetting, closeDb } = await import('../src/db.js');
const { processWechatClawbotInbound } = await import('../src/services/wechat-clawbot.js');

test('wechat clawbot non-text fallback names unsupported item type and logs audit', async () => {
  initDb();
  setSetting('wechat_clawbot_account', {
    token: 'test-token', botId: 'bot@im.bot', userId: 'admin@im.wechat', baseUrl: 'https://ilinkai.weixin.qq.com/',
    adminUserId: 1, adminName: '星集老板', connectedAt: new Date().toISOString(), getUpdatesBuf: '', lastContextToken: 'ctx-file',
  });
  const sent = [];
  const jsonResponse = (data) => ({ ok: true, status: 200, json: async () => data, text: async () => JSON.stringify(data) });
  globalThis.fetch = async (url, options = {}) => {
    const u = String(url);
    if (u.includes('/ilink/bot/getconfig')) return jsonResponse({ ret: 0, typing_ticket: 'typing-ticket-unsupported' });
    if (u.includes('/ilink/bot/sendtyping')) return jsonResponse({ ret: 0 });
    if (u.includes('/ilink/bot/sendmessage')) {
      sent.push(JSON.parse(options.body || '{}').msg.item_list[0].text_item.text);
      return jsonResponse({ ret: 0, message_id: 'm' });
    }
    throw new Error(`unexpected fetch ${u}`);
  };
  const result = await processWechatClawbotInbound({
    message_type: 1, from_user_id: 'admin@im.wechat', context_token: 'ctx-file',
    item_list: [{ type: 4, file_item: { file_name: 'spec.pdf', media: { full_url: 'https://cdn.test/file' } } }],
  });
  assert.equal(result.skipped, true);
  assert.ok(sent.join('').includes('文件'));
  assert.ok(!sent.join('').includes('我目前支持文字指令'));
  assert.ok(getDb().prepare("SELECT id FROM audit_log WHERE action = 'wechat_clawbot_unsupported_message'").get());
  closeDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
