import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xingji-image-studio-test-'));
process.env.NODE_ENV = 'test';
process.env.DATA_DIR = tmpDir;
process.env.JWT_SECRET = 'image-studio-test-secret-0123456789abcdef';
process.env.ADMIN_USERNAME = 'admin';
process.env.ADMIN_PASSWORD = 'Xingji@2026';
process.env.AI_API_KEY = 'test-image-studio-key';
process.env.AI_BASE_URL = 'https://ai.test/v1';
process.env.AI_MODEL = 'test-text-model';
process.env.AI_VISION_MODEL = 'test-vision-model';
process.env.WATCHDOG_ENABLED = 'false';

const { initDb, closeDb } = await import('../src/db.js');
const { config } = await import('../src/config.js');
const { createProduct, getProductRow } = await import('../src/services/products.js');
const { runProductImageStudio, IMAGE_EDIT_MODEL } = await import('../src/services/image-studio.js');

test('image studio: AI retouch + three locally-typeset detail images attached to product', async () => {
  initDb();
  fs.mkdirSync(config.uploadDir, { recursive: true });
  const source = await sharp({ create: { width: 300, height: 600, channels: 3, background: { r: 220, g: 50, b: 50 } } }).jpeg().toBuffer();
  const sourceName = 'studio-source-test.jpg';
  fs.writeFileSync(path.join(config.uploadDir, sourceName), source);
  const created = createProduct({
    title: '得力白板笔 红色', subtitle: '书写顺滑，手感舒适', brand: '得力', category: '家居生活', spec: '红色',
    description: '适合办公、学习、会议使用。', image: `/uploads/${sourceName}`, images: [`/uploads/${sourceName}`],
    priceCents: 19900, stock: 60, status: 'draft', tags: ['白板笔', '红色', '办公文具'],
    detailDesign: {
      theme: { primary: '#E65343', accent: '#FFC766', dark: '#261F1C', soft: '#FFF5EF' },
      sellingPoints: [
        { title: '书写顺滑', desc: '书写流畅，字迹清晰，办公学习都顺手。' },
        { title: '握感舒适', desc: '笔身握持稳定，日常书写更省力。' },
        { title: '红色醒目', desc: '红色笔迹在白板上清晰易辨。' },
      ],
      sections: [{ type: 'faq', title: '常见问题', items: [{ q: '适用场景？', a: '适合办公、学习、会议等场景。' }] }],
    },
  });
  const dbRow = getProductRow(created.id);

  const generated = await sharp({ create: { width: 768, height: 1360, channels: 3, background: { r: 250, g: 250, b: 250 } } }).jpeg().toBuffer();
  let capturedBody = null;
  globalThis.fetch = async (url, options = {}) => {
    const u = String(url);
    if (u.endsWith('/images/generations')) {
      capturedBody = JSON.parse(options.body || '{}');
      return new Response(JSON.stringify({ images: [{ url: 'https://cdn.test/generated.jpg' }] }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (u === 'https://cdn.test/generated.jpg') return new Response(generated, { status: 200 });
    throw new Error(`unexpected fetch ${u}`);
  };

  const result = await runProductImageStudio(created.id);
  assert.equal(capturedBody.model, IMAGE_EDIT_MODEL);
  assert.ok(String(capturedBody.image).startsWith('data:image/jpeg;base64,'));
  assert.equal(result.detailImages.length, 3);
  assert.equal(result.product.images.length, 4);
  assert.equal(result.product.image, result.mainImage);
  assert.ok(result.detailImages.every((url) => fs.existsSync(path.join(config.uploadDir, path.basename(url)))));
  const imageSections = result.product.detailDesign.sections.filter((section) => section.type === 'image');
  assert.equal(imageSections.length, 3);
  assert.deepEqual(imageSections.map((section) => section.image), result.detailImages);
  assert.equal(result.product.status, 'draft', 'studio must not change status or price');
  assert.equal(result.product.priceCents, dbRow.price_cents);
  assert.equal(result.product.aiMeta.studio.model, IMAGE_EDIT_MODEL);
  const detailBuffer = fs.readFileSync(path.join(config.uploadDir, path.basename(result.detailImages[0])));
  assert.equal((await sharp(detailBuffer).metadata()).width, 1080);

  closeDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
