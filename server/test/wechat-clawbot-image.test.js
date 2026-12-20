import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import sharp from 'sharp';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xingji-clawbot-image-test-'));
process.env.NODE_ENV = 'test';
process.env.DATA_DIR = tmpDir;
process.env.JWT_SECRET = 'clawbot-image-test-secret-0123456789abcdef';
process.env.ADMIN_USERNAME = 'admin';
process.env.ADMIN_PASSWORD = 'Xingji@2026';
process.env.AI_API_KEY = 'test-image-key';
process.env.AI_BASE_URL = 'https://ai.test/v1';
process.env.AI_MODEL = 'test-text-model';
process.env.AI_VISION_MODEL = 'test-vision-model';
process.env.OPS_SKIP_DEPENDENCY_AUDIT = 'true';
process.env.WATCHDOG_ENABLED = 'false';

const { initDb, getDb, getSetting, setSetting, closeDb } = await import('../src/db.js');
const { seedDatabase } = await import('../src/seed.js');
const { processWechatClawbotInbound } = await import('../src/services/wechat-clawbot.js');
const { handleBotMessage } = await import('../src/services/bot.js');

test('wechat clawbot image: download/decrypt CDN image, draft without price, confirm price to publish', async () => {
  initDb();
  await seedDatabase();
  const db = getDb();
  db.prepare("INSERT INTO bot_bindings (channel, external_id, user_id, created_at) VALUES ('wechat_clawbot', 'admin@im.wechat', 1, ?)").run(new Date().toISOString());
  setSetting('wechat_clawbot_account', {
    token: 'test-token', botId: 'bot@im.bot', userId: 'admin@im.wechat', baseUrl: 'https://ilinkai.weixin.qq.com/',
    adminUserId: 1, adminName: '星集老板', connectedAt: new Date().toISOString(), getUpdatesBuf: '', lastContextToken: 'ctx-image',
  });

  const sourceImage = await sharp({ create: { width: 40, height: 40, channels: 3, background: { r: 180, g: 120, b: 90 } } }).jpeg().toBuffer();
  const aesKey = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv('aes-128-ecb', aesKey, null);
  const encrypted = Buffer.concat([cipher.update(sourceImage), cipher.final()]);

  const calls = [];
  const jsonResponse = (data) => ({ ok: true, status: 200, json: async () => data, text: async () => JSON.stringify(data) });
  globalThis.fetch = async (url, options = {}) => {
    const u = String(url);
    calls.push({ url: u, body: options.body });
    if (u === 'https://cdn.test/photo.jpg') return new Response(encrypted, { status: 200 });
    if (u.endsWith('/chat/completions')) {
      const body = JSON.parse(options.body || '{}');
      assert.equal(body.model, 'test-vision-model');
      const userContent = body.messages?.[1]?.content;
      assert.ok(Array.isArray(userContent));
      assert.ok(userContent.some((part) => part.type === 'image_url' && String(part.image_url?.url).startsWith('data:image/jpeg;base64,')));
      const content = JSON.stringify({
        title: '山茶花清润护手霜 50ml', subtitle: '植物清香 · 轻盈不粘', brand: '本草集', category: '美妆个护', spec: '50ml',
        description: '测试用 AI 从照片识别生成的手部护理产品。', tags: ['护手霜', '山茶花'], priceCents: 6900, marketPriceCents: 9900,
      });
      return jsonResponse({ choices: [{ message: { content } }] });
    }
    if (u.includes('/ilink/bot/getconfig')) return jsonResponse({ ret: 0, typing_ticket: 'typing-ticket-image' });
    if (u.includes('/ilink/bot/sendtyping')) return jsonResponse({ ret: 0 });
    if (u.includes('/ilink/bot/sendmessage')) return jsonResponse({ ret: 0, message_id: 'msg-image' });
    throw new Error(`unexpected fetch ${u}`);
  };

  const result = await processWechatClawbotInbound({
    message_type: 1, from_user_id: 'admin@im.wechat', context_token: 'ctx-image',
    item_list: [
      { type: 1, text_item: { text: '帮我上架这个商品' } },
      { type: 2, image_item: { aeskey: aesKey.toString('hex'), media: { full_url: 'https://cdn.test/photo.jpg' } } },
    ],
  });
  // 未在消息中给价格：只保存草稿，不发布，防止 AI 猜测价直接成为售价。
  assert.equal(result.intent, 'listing_pending');
  assert.ok(result.product, 'should create a product draft');
  assert.equal(result.product.title, '山茶花清润护手霜 50ml');
  assert.equal(result.product.status, 'draft');
  assert.equal(result.product.priceCents, 6900);
  assert.equal(result.product.marketPriceCents, 0);
  assert.ok(result.product.image.startsWith('/uploads/ai-'));
  assert.ok(result.reply.includes('暂未上架'));
  assert.ok(result.reply.includes('确认上架'));
  assert.ok(result.reply.includes('不会乱猜价格'));
  assert.ok(!result.reply.includes('AI 参考价'));
  assert.ok(calls.some((call) => call.url === 'https://cdn.test/photo.jpg'));
  assert.ok(calls.some((call) => call.url.includes('/ilink/bot/sendmessage')));
  assert.ok(db.prepare("SELECT id FROM audit_log WHERE action = 'bot_product_draft_from_image'").get());

  // 确认时才按用户给的价格上架，并清除待确认状态。
  const confirmed = await handleBotMessage({ channel: 'wechat_clawbot', externalId: 'admin@im.wechat', text: '确认上架 69 库存 12' });
  assert.equal(confirmed.intent, 'listing');
  assert.ok(confirmed.reply.includes('已按你确认的价格上架'));
  const publishedRow = db.prepare('SELECT status, price_cents, market_price_cents, stock FROM products WHERE id = ?').get(result.product.id);
  assert.equal(publishedRow.status, 'published');
  assert.equal(publishedRow.price_cents, 6900);
  assert.equal(publishedRow.market_price_cents, 0);
  assert.equal(publishedRow.stock, 12);
  assert.equal(getSetting('bot_pending_image_listing:1'), null);
  assert.ok(db.prepare("SELECT id FROM audit_log WHERE action = 'bot_listing_confirm'").get());

  // 首条消息里就带明确价格：可以直接上架，无需再次确认。
  const withPrice = await processWechatClawbotInbound({
    message_type: 1, from_user_id: 'admin@im.wechat', context_token: 'ctx-image-price',
    item_list: [
      { type: 1, text_item: { text: '上架这个商品 价格 129 库存 5' } },
      { type: 2, image_item: { aeskey: aesKey.toString('hex'), media: { full_url: 'https://cdn.test/photo.jpg' } } },
    ],
  });
  assert.equal(withPrice.intent, 'listing');
  assert.equal(withPrice.product.status, 'published');
  assert.equal(withPrice.product.priceCents, 12900);
  assert.equal(withPrice.product.stock, 5);
  assert.ok(withPrice.reply.includes('已从照片识别商品并上架'));

  // 纯文字「帮我上架这个商品」不再凭空生成商品，而是提示把照片一起发来。
  const vague = await handleBotMessage({ channel: 'wechat_clawbot', externalId: 'admin@im.wechat', text: '帮我上架这个商品' });
  assert.ok(vague.reply.includes('照片'));

  closeDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
