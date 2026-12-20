import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xingji-ai-price-test-'));
process.env.NODE_ENV = 'test';
process.env.DATA_DIR = tmpDir;
process.env.JWT_SECRET = 'ai-price-test-secret-0123456789abcdef';
process.env.ADMIN_USERNAME = 'admin';
process.env.ADMIN_PASSWORD = 'Xingji@2026';
process.env.AI_API_KEY = 'test-key';
process.env.AI_BASE_URL = 'https://ai.test/v1';
process.env.AI_MODEL = 'test-text-model';
process.env.AI_VISION_MODEL = 'test-vision-model';
process.env.WATCHDOG_ENABLED = 'false';

const { initDb, closeDb } = await import('../src/db.js');
const { seedDatabase } = await import('../src/seed.js');
const { generateListingDraft } = await import('../src/services/ai-listing.js');

test('AI listing price sanity: MacBook Air returned as ¥79.99 is auto-corrected to ¥7999', async () => {
  initDb();
  await seedDatabase();
  globalThis.fetch = async (url) => {
    if (String(url).endsWith('/chat/completions')) {
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
        title: '星集优选·苹果 MacBook Air 13英寸 笔记本电脑', subtitle: '轻薄本', brand: 'Apple', category: '数码配件', spec: '13英寸',
        description: '轻薄便携的苹果笔记本电脑。', tags: ['MacBook Air'], priceCents: 7999, marketPriceCents: 10999,
      }) } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    throw new Error(`unexpected fetch ${url}`);
  };
  const { draft } = await generateListingDraft({ hintName: '苹果 MacBook Air 13英寸 笔记本电脑', withComparison: false });
  assert.equal(draft.priceCents, 799900);
  assert.equal(draft.marketPriceCents, 1099900);
  assert.ok(draft.aiMeta.warnings.some((w) => w.includes('价格单位')));
  closeDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
