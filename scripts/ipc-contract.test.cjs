'use strict';

const assert = require('node:assert');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const built = path.join(root, 'shared', 'ipc-schema.cjs');
if (!require('node:fs').existsSync(built)) {
  const build = spawnSync(process.execPath, [path.join(root, 'scripts', 'build-ipc-schema.cjs')], { encoding: 'utf8' });
  if (build.status !== 0) {
    console.error(build.stdout, build.stderr);
    process.exit(1);
  }
}

const schema = require(built);
const { createTypedIpc } = require(path.join(root, 'electron', 'cf-ipc-typed.cjs'));
const core = require(path.join(root, 'electron', 'cf-ipc-core.cjs'));

let pass = 0;
function ok(name, fn) {
  fn();
  pass += 1;
  console.log('  ✓ ' + name);
}

const validResolve = {
  originalUrl: 'https://a/b',
  url: 'https://a/b.mp4',
  resolved: true,
  kind: 'mp4',
  format: 'MP4',
  contentType: 'video/mp4'
};

ok('通道数量与结构完整', () => {
  assert.equal(schema.CHANNEL_NAMES.length, 13);
  for (const name of schema.CHANNEL_NAMES) {
    const spec = schema.channelSchemas[name];
    assert.ok(spec.api && spec.method, name + ' 缺少桥接方法');
    assert.ok(spec.args && spec.result, name + ' 缺少 schema');
  }
});

ok('与主进程缓存契约零漂移', () => {
  const contractKeys = Object.keys(core.CONTRACT).sort();
  assert.deepEqual([...schema.CHANNEL_NAMES].sort(), contractKeys);
});

ok('参数校验：正常值通过', () => {
  assert.equal(schema.checkArgs('player:resolveMediaUrl', ['https://a/b']).ok, true);
  assert.equal(schema.checkArgs('media:prewarm', [{ urls: ['a'], deepCount: 2 }]).ok, true);
});

ok('参数校验：类型错误拦截', () => {
  const bad = schema.checkArgs('player:resolveMediaUrl', [123]);
  assert.equal(bad.ok, false);
  assert.ok(bad.issues.length > 0 && bad.issues[0].path.includes('0'));
});

ok('参数校验：越界拦截', () => {
  const bad = schema.checkArgs('media:prewarm', [{ urls: new Array(20).fill('u') }]);
  assert.equal(bad.ok, false);
});

ok('返回值校验：正常与异常', () => {
  assert.equal(schema.checkResult('player:resolveMediaUrl', validResolve).ok, true);
  assert.equal(schema.checkResult('player:getMediaProxyUrl', 'http://127.0.0.1/media').ok, true);
  const bad = schema.checkResult('player:resolveMediaUrl', { url: 1 });
  assert.equal(bad.ok, false);
  assert.ok(bad.issues.some((item) => item.path === 'url'));
});

function fakeMain(handlers) {
  return { _invokeHandlers: new Map(Object.entries(handlers)) };
}

ok('strict 模式：参数非法不进入原处理器', async () => {
  let called = 0;
  const fake = fakeMain({ 'player:resolveMediaUrl': async () => { called += 1; return validResolve; } });
  const typed = createTypedIpc({ ipcMain: fake, mode: 'strict', log: () => {} });
  assert.equal(typed.install().installed, true);
  const handler = fake._invokeHandlers.get('player:resolveMediaUrl');
  const result = await handler({}, 42);
  assert.equal(called, 0);
  assert.equal(result.error, 'IPC_ARGS_INVALID');
});

ok('strict 模式：返回值非法抛错', async () => {
  const fake = fakeMain({ 'player:resolveMediaUrl': async () => ({ url: 5 }) });
  createTypedIpc({ ipcMain: fake, mode: 'strict', log: () => {} }).install();
  const handler = fake._invokeHandlers.get('player:resolveMediaUrl');
  await assert.rejects(() => handler({}, 'https://a/b'), /IPC_RESULT_INVALID/);
});

ok('warn 模式：记录但不阻断', async () => {
  const fake = fakeMain({ 'player:getMediaProxyUrl': async () => 123 });
  const typed = createTypedIpc({ ipcMain: fake, mode: 'warn', log: () => {} });
  typed.install();
  const handler = fake._invokeHandlers.get('player:getMediaProxyUrl');
  const result = await handler({}, 'https://a/b');
  assert.equal(result, 123);
  assert.equal(typed.stats.resultFailures, 1);
  assert.ok(typed.stats.lastIssues[0].includes('player:getMediaProxyUrl'));
});

ok('自省通道返回模式与通道表', async () => {
  const fake = fakeMain({ 'player:getMediaProxyUrl': async () => 'x' });
  createTypedIpc({ ipcMain: fake, mode: 'warn', log: () => {} }).install();
  const info = await fake._invokeHandlers.get('cf:ipc:schema')({});
  assert.equal(info.mode, 'warn');
  assert.equal(info.channels.length, 13);
  const check = await fake._invokeHandlers.get('cf:ipc:check')({}, { channel: 'player:getMediaProxyUrl', args: [5] });
  assert.equal(check.ok, false);
});

ok('重复安装不嵌套包装', () => {
  const fake = fakeMain({ 'player:getMediaProxyUrl': async () => 'x' });
  createTypedIpc({ ipcMain: fake, mode: 'warn', log: () => {} }).install();
  const first = fake._invokeHandlers.get('player:getMediaProxyUrl');
  createTypedIpc({ ipcMain: fake, mode: 'warn', log: () => {} }).install();
  assert.equal(fake._invokeHandlers.get('player:getMediaProxyUrl'), first);
});

const run = async () => {
  console.log('ipc-contract: ' + pass + ' 个同步用例通过');
};

run();
