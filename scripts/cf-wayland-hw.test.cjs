'use strict';

const assert = require('node:assert');

const mod = require('../electron/cf-wayland-hw.cjs');

let pass = 0;
function ok(name, fn) {
  fn();
  pass += 1;
  console.log('  ✓ ' + name);
}

const base = { platform: 'linux', env: {}, wayland: true, nvidia: false, dmabuf: true, desktop: 'auto', vaapi: true };

ok('非 Linux 不干预', () => {
  const verdict = mod.plan({ ...base, platform: 'win32' });
  assert.equal(verdict.apply, false);
  assert.deepEqual(verdict.flags, []);
});

ok('Wayland 自动模式使用 ozone hint 并开启 VAAPI', () => {
  const verdict = mod.plan(base);
  assert.equal(verdict.apply, true);
  assert.ok(verdict.flags.includes('--ozone-platform-hint=auto'));
  const enable = verdict.flags.find((flag) => flag.startsWith('--enable-features='));
  assert.ok(enable.includes('VaapiVideoDecodeLinuxGL'));
  assert.ok(enable.includes('AcceleratedVideoDecodeLinuxGL'));
  assert.ok(enable.includes('WaylandWindowDecorations'));
  assert.equal(verdict.env.ELECTRON_OZONE_PLATFORM_HINT, 'auto');
});

ok('强制 wayland 档位切换到 ozone-platform=wayland', () => {
  const verdict = mod.plan({ ...base, desktop: 'wayland' });
  assert.ok(verdict.flags.includes('--ozone-platform=wayland'));
  const enable = verdict.flags.find((flag) => flag.startsWith('--enable-features='));
  assert.ok(enable.includes('UseOzonePlatform'));
});

ok('x11 档位走 ozone-platform=x11', () => {
  const verdict = mod.plan({ ...base, wayland: false, desktop: 'x11' });
  assert.ok(verdict.flags.includes('--ozone-platform=x11'));
});

ok('Wayland + NVIDIA 交回 GPU 守卫处理', () => {
  const verdict = mod.plan({ ...base, nvidia: true });
  assert.equal(verdict.apply, false);
  assert.ok(verdict.reason.includes('NVIDIA'));
});

ok('NVIDIA 前提下手动 wayland 仍然编排', () => {
  const verdict = mod.plan({ ...base, nvidia: true, desktop: 'wayland' });
  assert.equal(verdict.apply, true);
});

ok('关闭 VAAPI 时去掉解码特性', () => {
  const verdict = mod.plan({ ...base, vaapi: false });
  const enable = verdict.flags.find((flag) => flag.startsWith('--enable-features=')) || '';
  assert.ok(!enable.includes('VaapiVideoDecodeLinuxGL'));
  assert.ok(!enable.includes('AcceleratedVideoDecodeLinuxGL'));
});

ok('无 renderD 节点时不加 DRM syncobj 与 zero-copy', () => {
  const verdict = mod.plan({ ...base, dmabuf: false });
  const enable = verdict.flags.find((flag) => flag.startsWith('--enable-features=')) || '';
  assert.ok(!enable.includes('WaylandLinuxDrmSyncobj'));
  assert.ok(!verdict.flags.includes('--enable-zero-copy'));
});

ok('有 renderD 节点时加 zero-copy', () => {
  const verdict = mod.plan(base);
  assert.ok(verdict.flags.includes('--enable-zero-copy'));
});

ok('环境变量 CINEFLOW_WAYLAND 优先于设置', () => {
  const verdict = mod.plan({ ...base, env: { CINEFLOW_WAYLAND: 'x11' }, desktop: 'wayland' });
  assert.ok(verdict.flags.includes('--ozone-platform=x11'));
});

ok('环境变量 CINEFLOW_WAYLAND_HW=0 关闭硬件编排', () => {
  const verdict = mod.plan({ ...base, env: { CINEFLOW_WAYLAND_HW: '0' } });
  assert.ok(verdict.flags.includes('--disable-gpu'));
  assert.equal(verdict.features.length, 0);
});

ok('状态读写与非法档位回退 auto', () => {
  const os = require('node:os');
  const path = require('node:path');
  const fs = require('node:fs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-wayland-'));
  assert.equal(mod.writeState(dir, { desktop: 'wayland', vaapi: true }), true);
  assert.equal(mod.readState(dir).desktop, 'wayland');
  mod.writeState(dir, { desktop: 'bogus', vaapi: false });
  const back = mod.readState(dir);
  assert.equal(back.desktop, 'auto');
  assert.equal(back.vaapi, false);
  fs.rmSync(dir, { recursive: true, force: true });
});

ok('会话判定：WAYLAND_DISPLAY 兜底', () => {
  assert.equal(mod.isWayland({ XDG_SESSION_TYPE: 'wayland' }), true);
  assert.equal(mod.isWayland({ WAYLAND_DISPLAY: 'wayland-0' }), true);
  assert.equal(mod.isWayland({ XDG_SESSION_TYPE: 'x11' }), false);
  assert.equal(mod.isWayland({}), false);
});

console.log('cf-wayland-hw: ' + pass + ' 个用例全部通过');
