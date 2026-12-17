'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const rescue = fs.readFileSync(path.join(root, 'electron', 'net-rescue.cjs'), 'utf8');
const engine = fs.readFileSync(path.join(root, 'electron', 'source-engine.cjs'), 'utf8');
const library = fs.readFileSync(path.join(root, 'src', 'library-page.js'), 'utf8');

let pass = 0;
function ok(name, fn) {
  fn();
  pass += 1;
  console.log('  ✓ ' + name);
}

const handler = engine.slice(engine.indexOf('async function testSourceHandler'), engine.indexOf('function scheduleSourceWarmup'));

ok('测速处理器回到原始超时预算（本轮回退）', () => {
  assert.ok(handler.includes('PER_REQUEST_TIMEOUT_MS'));
  assert.ok(!handler.includes('SPEED_TIMEOUT_MS'));
  assert.ok(!handler.includes('__cfSpeedTest'));
});

ok('net-rescue 不再有未定义函数引用', () => {
  assert.ok(!/\bviaIp\(/.test(rescue));
});

ok('直连守卫按预算触发，避免 Chromium 30s 超时', () => {
  assert.ok(rescue.includes('CONNECT_GUARD_MS'));
  assert.ok(rescue.includes('CF_CONNECT_GUARD'));
  assert.ok(/Promise\.race\(\[original\(input, init\)/.test(rescue));
});

ok('兜底走多候选 IP：DoH + 系统 DNS + 缓存，逐个试', () => {
  assert.ok(rescue.includes('async function rescueByHost'));
  assert.ok(rescue.includes('function candidateIps'));
  assert.ok(rescue.includes('function systemIps'));
  assert.ok(rescue.includes('resolve4(host)'));
  const calls = (rescue.match(/rescueByHost\(host, urlObj, init\)/g) || []).length;
  assert.ok(calls >= 3, '三条失败路径都要接兜底，实际 ' + calls);
});

ok('超时映射为可读错误，不再直接抛 net:: 原文', () => {
  assert.ok(rescue.includes('CF_CONNECT_BLOCKED'));
  assert.ok(/连接超时/.test(rescue));
});

ok('片库分页允许连续空页，不因重复即终止', () => {
  assert.ok(library.includes('EMPTY_PAGE_TOLERANCE'));
  assert.ok(library.includes('emptyStreak'));
  assert.ok(!/if \(!reset && !added\) hasMore = false;/.test(library));
});

console.log('speed-test-path: ' + pass + ' 个用例通过');
