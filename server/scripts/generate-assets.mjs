#!/usr/bin/env node
/**
 * 生成演示商品图与小程序 tabBar 图标。
 * 用法：npm run assets
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { SEED_PRODUCTS } from '../src/seed-data.js';
import { writeProductArtPng } from '../src/services/product-art.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..', '..');
const PRODUCT_DIR = path.join(ROOT, 'server', 'public', 'products');
const TAB_DIR = path.join(ROOT, 'miniprogram', 'assets', 'tab');

fs.mkdirSync(PRODUCT_DIR, { recursive: true });
fs.mkdirSync(TAB_DIR, { recursive: true });

for (const product of SEED_PRODUCTS) {
  const output = path.join(PRODUCT_DIR, `${product.slug}.png`);
  await writeProductArtPng(output, {
    title: product.title,
    brand: product.brand,
    category: product.category,
    spec: product.spec,
    art: {
      ...product.art,
      labelLines: product.art.labelLines,
      brand: product.brand,
      title: product.title,
    },
  });
  console.log('product ->', path.relative(ROOT, output));
}

const tabIcons = {
  home: '<path d="M6 19v-8.5L18 3l12 7.5V19a1.5 1.5 0 0 1-1.5 1.5h-6V14h-5v6.5h-6A1.5 1.5 0 0 1 6 19Z"/>',
  activity: '<rect x="5" y="9" width="26" height="19" rx="3"/><path d="M4 9h28v6H4zM18 9v19M18 9c-2.8 0-6-1.8-6-4.2C12 3.2 13.6 2 15.4 2 17.8 2 18 5.6 18 9Zm0 0c2.8 0 6-1.8 6-4.2C24 3.2 22.4 2 20.6 2 18.2 2 18 5.6 18 9Z"/>',
  cart: '<path d="M5 8h26l-3 15H8L5 8Zm6-2a7 7 0 0 1 14 0"/><circle cx="12" cy="28" r="2.2"/><circle cx="24" cy="28" r="2.2"/>',
  profile: '<circle cx="18" cy="11" r="6"/><path d="M5 32c0-6.6 5.8-11 13-11s13 4.4 13 11"/>',
};
const NORMAL = '#8B8698';
const ACTIVE = '#FF5A3C';
for (const [name, body] of Object.entries(tabIcons)) {
  for (const [suffix, color] of [['', NORMAL], ['-active', ACTIVE]]) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="81" height="81" viewBox="0 0 36 36" fill="none" stroke="${color}" stroke-width="${suffix ? 2.4 : 2.1}" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
    await sharp(Buffer.from(svg)).resize(81, 81).png().toFile(path.join(TAB_DIR, `${name}${suffix}.png`));
  }
}
console.log('tab icons ->', path.relative(ROOT, TAB_DIR));
