'use strict';

const assert = require('node:assert');
const { createCredentialRescue, _internals } = require('../electron/tmdb-credential-rescue.cjs');

function makeEnv(fetchImpl, clipboardText) {
  const handlers = new Map();
  const ipcMain = { handle: (n, f) => handlers.set(n, f), removeHandler: (n) => handlers.delete(n) };
  const clipboard = { readText: () => clipboardText };
  const session = { defaultSession: { fetch: fetchImpl } };
  return { ipcMain, clipboard, session, handlers };
}

const KEY = '0123456789abcdef0123456789abcdef';
const TOKEN = 'eyJhbGciOiJIUzI1NiJ9.fake.token.value';

let saved = null;
const deps = {
  readCredential: () => saved,
  saveCredential: (v) => { saved = { value: v, type: String(v).startsWith('eyJ') ? 'readToken' : 'apiKey' }; return { configured: true }; },
  clearTmdbCaches: () => {},
};

function install(fetchImpl, clipboardText) {
  const env = makeEnv(fetchImpl, clipboardText);
  const mod = createCredentialRescue({ electron: env, deps });
  mod.install();
  return env.handlers;
}

const ok = async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ images: { secure_base_url: 'https://image.tmdb.org/t/p/' } }) });
const invalid = async () => ({ ok: false, status: 401, text: async () => JSON.stringify({ status_message: 'Invalid API key' }) });
const offline = async () => { throw new Error('net::ERR_CONNECTION_RESET'); };

let passed = 0;
(async () => {
  let r = await install(ok, KEY).get('tmdbAuth:grab')();
  assert.strictEqual(r.found, true);
  assert.strictEqual(r.valid, true);
  assert.strictEqual(r.unverified, false);
  assert.strictEqual(saved.value, KEY);
  passed += 1;
  console.log('✓ 有效密钥直接落盘');

  saved = null;
  r = await install(offline, KEY).get('tmdbAuth:grab')();
  assert.strictEqual(r.valid, true);
  assert.strictEqual(r.unverified, true);
  assert.strictEqual(saved.value, KEY);
  passed += 1;
  console.log('✓ 网络失败仍然落盘（关键修复）');

  saved = null;
  r = await install(invalid, KEY).get('tmdbAuth:grab')();
  assert.strictEqual(r.valid, false);
  assert.strictEqual(saved, null);
  passed += 1;
  console.log('✓ TMDB 判无效时拒绝落盘');

  saved = null;
  r = await install(ok, TOKEN).get('tmdbAuth:grab')();
  assert.strictEqual(r.type, 'readToken');
  assert.strictEqual(saved.value, TOKEN);
  passed += 1;
  console.log('✓ Read Access Token 落盘');

  saved = null;
  r = await install(ok, '完全不是密钥的一段话').get('tmdbAuth:grab')();
  assert.strictEqual(r.found, false);
  assert.strictEqual(saved, null);
  passed += 1;
  console.log('✓ 非凭证文本被忽略');

  const handlers = install(ok, KEY);
  await handlers.get('tmdbAuth:grab')();
  const st = handlers.get('tmdbAuth:credentialState')();
  assert.strictEqual(st.configured, true);
  assert.strictEqual(st.verdict, 'valid');
  assert.ok(st.preview.includes('••••'));
  passed += 1;
  console.log('✓ 状态查询可用');

  assert.strictEqual(_internals.classify('x'), null);
  assert.strictEqual(_internals.classify(KEY).type, 'apiKey');
  passed += 1;
  console.log('✓ 分类函数');

  console.log(passed + ' 个用例通过');
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
