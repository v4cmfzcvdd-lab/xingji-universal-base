import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// 生产模式验证：未配置 AI 或模型失败时必须报错，不允许回退到本地规则伪造成 AI 结果。
process.env.NODE_ENV = 'production';
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'xingji-ai-prod-test-'));
process.env.AI_API_KEY = '';
process.env.OPS_SKIP_DEPENDENCY_AUDIT = 'true';
process.env.WATCHDOG_ENABLED = 'false';

const { config } = await import('../src/config.js');
const { initDb } = await import('../src/db.js');
const { generateListingDraft } = await import('../src/services/ai-listing.js');
initDb();

const originalFetch = globalThis.fetch;

test('production AI listing requires a configured AI key (no local fallback)', async () => {
  config.ai.apiKey = '';
  config.aiConfigured = false;
  await assert.rejects(
    generateListingDraft({ hintName: '燕麦拿铁', withComparison: false }),
    (error) => error.code === 'AI_NOT_CONFIGURED' && error.status === 503,
  );
});

test('production AI listing calls the configured model and labels the provider', async () => {
  config.ai.apiKey = 'test-ai-key';
  config.ai.baseUrl = 'https://ai.example.test/v1';
  config.ai.model = 'test-text-model';
  config.aiConfigured = true;
  let captured = null;
  globalThis.fetch = async (url, options = {}) => {
    captured = { url: String(url), options };
    return new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify({
        title: '星集燕麦拿铁 6 瓶装', subtitle: '顺滑燕麦香', brand: '星集', category: '食品饮料', spec: '250ml*6',
        description: '真实大模型生成的商品描述', tags: ['燕麦拿铁', '即饮'], priceCents: 3990, marketPriceCents: 4990,
        badge: '新品',
      }) } }],
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  try {
    const result = await generateListingDraft({ hintName: '燕麦拿铁 6瓶', withComparison: false });
    assert.equal(result.draft.aiMeta.provider, 'openai-compatible');
    assert.equal(result.draft.aiMeta.model, 'test-text-model');
    assert.equal(result.draft.title, '星集燕麦拿铁 6 瓶装');
    assert.equal(result.comparison, null);
    assert.equal(captured.url, 'https://ai.example.test/v1/chat/completions');
    assert.equal(captured.options.headers.Authorization, 'Bearer test-ai-key');
    const body = JSON.parse(captured.options.body);
    assert.equal(body.model, 'test-text-model');
    assert.ok(Array.isArray(body.messages) && body.messages.length >= 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('production AI model failure throws, does not return local template as AI', async () => {
  config.ai.apiKey = 'test-ai-key';
  config.aiConfigured = true;
  globalThis.fetch = async () => new Response(JSON.stringify({ error: { message: 'quota exceeded' } }), { status: 500, headers: { 'Content-Type': 'application/json' } });
  try {
    await assert.rejects(
      generateListingDraft({ hintName: '燕麦拿铁', withComparison: false }),
      (error) => error.code === 'AI_GENERATION_FAILED' && error.status === 502,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
