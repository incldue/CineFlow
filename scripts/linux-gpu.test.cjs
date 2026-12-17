'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert');

const guard = require('../electron/linux-gpu-guard.cjs');

let passed = 0;
function check(name, fn) {
  try { fn(); passed += 1; } catch (error) { console.log('FAIL ' + name + ' · ' + (error && error.message)); throw error; }
}

check('非 Linux 不干预', () => {
  const v = guard.decide({ platform: 'win32', env: {}, wayland: true, nvidia: true, mode: 'off' });
  assert.strictEqual(v.disable, false);
});

check('Wayland + NVIDIA 自动关闭', () => {
  const v = guard.decide({ platform: 'linux', env: {}, wayland: true, nvidia: true, mode: 'auto' });
  assert.strictEqual(v.disable, true);
});

check('Wayland 非 NVIDIA 保持开启', () => {
  const v = guard.decide({ platform: 'linux', env: {}, wayland: true, nvidia: false, mode: 'auto' });
  assert.strictEqual(v.disable, false);
});

check('X11 保持开启', () => {
  const v = guard.decide({ platform: 'linux', env: {}, wayland: false, nvidia: true, mode: 'auto' });
  assert.strictEqual(v.disable, false);
});

check('手动关闭优先于自动判定', () => {
  const v = guard.decide({ platform: 'linux', env: {}, wayland: false, nvidia: false, mode: 'off' });
  assert.strictEqual(v.disable, true);
});

check('手动开启覆盖 Wayland + NVIDIA', () => {
  const v = guard.decide({ platform: 'linux', env: {}, wayland: true, nvidia: true, mode: 'on' });
  assert.strictEqual(v.disable, false);
});

check('环境变量优先级最高', () => {
  assert.strictEqual(guard.decide({ platform: 'linux', env: { CINEFLOW_KEEP_GPU: '1' }, wayland: true, nvidia: true, mode: 'off' }).disable, false);
  assert.strictEqual(guard.decide({ platform: 'linux', env: { CINEFLOW_DISABLE_GPU: '1' }, wayland: false, nvidia: false, mode: 'on' }).disable, true);
});

check('Wayland 会话识别', () => {
  assert.strictEqual(guard.isWayland({ XDG_SESSION_TYPE: 'wayland' }), true);
  assert.strictEqual(guard.isWayland({ WAYLAND_DISPLAY: 'wayland-0' }), true);
  assert.strictEqual(guard.isWayland({ XDG_SESSION_TYPE: 'x11' }), false);
});

check('状态读写往返', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-gpu-'));
  assert.strictEqual(guard.readState(dir).mode, 'auto');
  assert.strictEqual(guard.writeState(dir, { mode: 'off' }), true);
  assert.strictEqual(guard.readState(dir).mode, 'off');
  assert.strictEqual(guard.writeState(path.join(dir, 'missing', 'deep'), { mode: 'on' }), true);
  fs.rmSync(dir, { recursive: true, force: true });
});

console.log(passed + ' 个用例通过');
