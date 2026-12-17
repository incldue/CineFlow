'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const mod = require('../electron/cf-external-player.cjs');

let pass = 0;
function ok(name, fn) {
  fn();
  pass += 1;
  console.log('  ✓ ' + name);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-ext-'));
const binDir = path.join(tmp, 'bin');
fs.mkdirSync(binDir, { recursive: true });
for (const name of ['mpv', 'vlc']) {
  fs.writeFileSync(path.join(binDir, name), '#!/bin/sh\nexit 0\n');
  fs.chmodSync(path.join(binDir, name), 0o755);
}
const env = { PATH: binDir };

ok('媒体地址识别', () => {
  assert.equal(mod.isMediaUrl('https://a/b.m3u8?x=1'), true);
  assert.equal(mod.isMediaUrl('https://a/b.mp4'), true);
  assert.equal(mod.isMediaUrl('https://a/page.html'), false);
});

ok('PATH 中检出的播放器带绝对路径', () => {
  const list = mod.detectPlayers({ env });
  const ids = list.map((item) => item.id);
  assert.ok(ids.includes('mpv'), '应检出 mpv');
  assert.ok(ids.includes('vlc'), '应检出 vlc');
  const mpv = list.find((item) => item.id === 'mpv');
  assert.equal(mpv.path, path.join(binDir, 'mpv'));
});

ok('auto 优先选真实播放器而不是 xdg-open', () => {
  const list = mod.detectPlayers({ env });
  const target = mod.resolveTarget({ mediaOnly: true }, list);
  assert.equal(target.source, 'auto');
  assert.equal(target.player.id, 'mpv');
});

ok('配置指定 vlc 生效', () => {
  const list = mod.detectPlayers({ env });
  const target = mod.resolveTarget({ playerId: 'vlc' }, list);
  assert.equal(target.source, 'config');
  assert.equal(target.player.id, 'vlc');
});

ok('配置不存在时回落自动', () => {
  const target = mod.resolveTarget({ playerId: 'nope' }, mod.detectPlayers({ env }));
  assert.equal(target.player.id, 'mpv');
});

ok('无任何播放器时回落到浏览器', () => {
  const bare = path.join(tmp, 'empty');
  fs.mkdirSync(bare, { recursive: true });
  fs.writeFileSync(path.join(bare, 'xdg-open'), '#!/bin/sh\n');
  fs.chmodSync(path.join(bare, 'xdg-open'), 0o755);
  const target = mod.resolveTarget({}, mod.detectPlayers({ env: { PATH: bare } }));
  assert.equal(target.source, 'browser');
  assert.equal(target.player.id, 'xdg-open');
});

ok('参数模板替换 {url} 与 {title}', () => {
  const args = mod.buildArgs({ args: ['--flag', '{url}', '{title}'] }, 'https://a/b.mp4', '片名');
  assert.deepEqual(args, ['--flag', 'https://a/b.mp4', '片名']);
});

ok('spawn 收到 detached 与 args', () => {
  let captured = null;
  const spawnFn = (cmd, args, opts) => {
    captured = { cmd, args, opts };
    return { unref() {}, on() {} };
  };
  const result = mod.spawnPlayer({ id: 'mpv', command: 'mpv', args: ['{url}'] }, 'https://a/b.mp4', 't', { spawn: spawnFn });
  assert.equal(result.ok, true);
  assert.equal(captured.cmd, 'mpv');
  assert.deepEqual(captured.args, ['https://a/b.mp4']);
  assert.equal(captured.opts.detached, true);
  assert.equal(captured.opts.stdio, 'ignore');
});

ok('open 走配置播放器并记录状态', () => {
  let captured = null;
  const player = mod.createExternalPlayer({ userDataDir: tmp, platform: 'linux', env, spawnFn: (cmd, args) => { captured = { cmd, args }; return { unref() {}, on() {} }; } });
  const result = player.open({ url: 'https://a/b.mkv', title: '片子' });
  assert.equal(result.handled, true);
  assert.equal(result.player, 'mpv');
  assert.equal(captured.cmd, path.join(binDir, 'mpv'));
  const state = player.state();
  assert.equal(state.supported, true);
  assert.equal(state.opens, 1);
  assert.ok(state.detected.length >= 2);
});

ok('非媒体地址且配置为仅媒体时不拦截', () => {
  const player = mod.createExternalPlayer({ userDataDir: tmp, platform: 'linux', env, spawnFn: () => ({ unref() {}, on() {} }) });
  const result = player.open({ url: 'https://a/page.html' });
  assert.equal(result.handled, false);
  assert.equal(result.skipped, true);
});

ok('非 Linux 平台不接管', () => {
  const player = mod.createExternalPlayer({ userDataDir: tmp, platform: 'win32', env });
  assert.equal(player.state().supported, false);
  const result = player.open({ url: 'https://a/b.mp4' });
  assert.equal(result.handled, false);
});

ok('设置写入后可读回', () => {
  mod.writeConfig(tmp, { playerId: 'vlc', args: ['--started-from-file', '{url}'], mediaOnly: true });
  const back = mod.readConfig(tmp);
  assert.equal(back.playerId, 'vlc');
  assert.deepEqual(back.args, ['--started-from-file', '{url}']);
  mod.writeConfig(tmp, { playerId: '' });
});

ok('非法地址直接拒绝', () => {
  const player = mod.createExternalPlayer({ userDataDir: tmp, platform: 'linux', env, spawnFn: () => ({ unref() {}, on() {} }) });
  const result = player.open({ url: 'file:///etc/passwd' });
  assert.equal(result.ok, false);
  assert.equal(result.handled, false);
});

console.log('cf-external-player: ' + pass + ' 个用例全部通过');
fs.rmSync(tmp, { recursive: true, force: true });
