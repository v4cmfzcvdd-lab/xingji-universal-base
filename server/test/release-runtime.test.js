import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { withMiniRuntimeConfig } from '../src/services/release.js';

test('mini program release injects admin API URL and restores runtime config', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xingji-mini-runtime-'));
  const runtimeFile = path.join(dir, 'config.runtime.js');
  const original = "module.exports = {\n  BASE_URL: '',\n};\n";
  fs.writeFileSync(runtimeFile, original, 'utf8');
  let observed = '';
  await withMiniRuntimeConfig(dir, 'https://mall.example.com/', async () => {
    observed = fs.readFileSync(runtimeFile, 'utf8');
  });
  assert.match(observed, /BASE_URL":"https:\/\/mall\.example\.com"/);
  assert.equal(fs.readFileSync(runtimeFile, 'utf8'), original, 'runtime file must be restored after upload');

  // 没有 runtime 文件时：上传期间生成，结束后清理
  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'xingji-mini-runtime2-'));
  const runtimeFile2 = path.join(dir2, 'config.runtime.js');
  let existed = false;
  await withMiniRuntimeConfig(dir2, 'https://api.example.com', async () => {
    existed = fs.existsSync(runtimeFile2);
    assert.match(fs.readFileSync(runtimeFile2, 'utf8'), /https:\/\/api\.example\.com/);
  });
  assert.equal(existed, true);
  assert.equal(fs.existsSync(runtimeFile2), false);

  // 失败时也必须恢复
  const dir3 = fs.mkdtempSync(path.join(os.tmpdir(), 'xingji-mini-runtime3-'));
  const runtimeFile3 = path.join(dir3, 'config.runtime.js');
  fs.writeFileSync(runtimeFile3, original, 'utf8');
  await assert.rejects(withMiniRuntimeConfig(dir3, 'https://mall.example.com', async () => { throw new Error('upload failed'); }), /upload failed/);
  assert.equal(fs.readFileSync(runtimeFile3, 'utf8'), original);
});
