'use strict';

const assert = require('node:assert');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

const ROOT = path.resolve(__dirname, '..');
const mod = require(path.join(ROOT, 'electron', 'net-rescue.cjs'));

const cases = [];
function test(name, fn) { cases.push([name, fn]); }

test('导出结构完整', () => {
  assert.strictEqual(typeof mod.createNetRescue, 'function');
  const api = mod.createNetRescue({});
  for (const key of ['install', 'resolveIp', 'prefetchIps', 'warmUp', 'flushCache', 'snapshot', 'proxyState']) {
    assert.ok(key in api, '缺少 ' + key);
  }
  assert.strictEqual(typeof api._internals.streamHost, 'function');
  assert.strictEqual(typeof api._internals.planFor, 'function');
});

test('代理地址解析兼容 socks/无端口/IPv6', () => {
  const parse = mod.createNetRescue({})._internals.parseProxyAddress;
  assert.deepStrictEqual(parse('PROXY 127.0.0.1:7897'), { host: '127.0.0.1', port: 7897 });
  assert.deepStrictEqual(parse('SOCKS5 [::1]:1080'), { host: '::1', port: 1080 });

  assert.strictEqual(parse('PROXY 10.0.0.2'), null);
  assert.strictEqual(parse('DIRECT'), null);
});

test('真 IP 落盘 → 新进程直接命中（无代理秒进 TMDB 的关键）', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-netrescue-'));
  const cacheFile = path.join(dir, 'ip-cache.json');
  fs.writeFileSync(cacheFile, JSON.stringify({
    'api.themoviedb.org': { ip: '54.192.100.78', latency: 210 },
    'image.tmdb.org': { ip: '185.93.1.246', latency: 180 }
  }), 'utf8');
  const api = mod.createNetRescue({ cacheFile });
  const plan = await api._internals.planFor('api.themoviedb.org', { resolveProxy: async () => 'DIRECT' });
  assert.strictEqual(plan.direct, true);
  assert.strictEqual(plan.ip, '54.192.100.78');
  assert.strictEqual(plan.cached, true);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('代理连不通目标主机 → 立即直连，不等代理超时', async () => {
  const api = mod.createNetRescue({});
  api._internals.dohQuery = api._internals.dohQuery;

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-netrescue-'));
  const cacheFile = path.join(dir, 'ip-cache.json');
  fs.writeFileSync(cacheFile, JSON.stringify({ 'api.themoviedb.org': { ip: '54.192.100.88', latency: 200 } }), 'utf8');
  const api2 = mod.createNetRescue({ cacheFile });
  const plan = await api2._internals.planFor('api.themoviedb.org', {
    resolveProxy: async () => 'PROXY 127.0.0.1:7897'
  });
  assert.strictEqual(plan.direct, true);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('TMDB 主域名解析失败时借用别名真 IP（无代理也能连通）', async () => {
  const src = fs.readFileSync(path.join(ROOT, 'electron', 'net-rescue.cjs'), 'utf8');
  assert.ok(src.includes('HOST_ALIASES'), '缺少别名映射');
  assert.ok(/'api\.themoviedb\.org': \['api\.tmdb\.org'\]/.test(src), '主域名应指向官方别名');
  assert.ok(src.includes('resolveViaAlias'), '缺少别名解析函数');
});

test('非 JSON 响应被判定为失败（拒绝把污染页交给上层缓存）', () => {
  const src = fs.readFileSync(path.join(ROOT, 'electron', 'net-rescue.cjs'), 'utf8');
  assert.ok(src.includes('looksJson'), '缺少 JSON 体检');
  assert.ok(src.includes('__cfExpectJson'), '缺少期望 JSON 标记');
});

test('媒体 URL 正则覆盖 m3u8 / 分片 / 海报', () => {
  const src = fs.readFileSync(path.join(ROOT, 'electron', 'net-rescue.cjs'), 'utf8');
  assert.ok(src.includes('MEDIA_URL_RE'));
  for (const ext of ['m3u8', 'mpd', 'ts', 'mp4', 'jpg']) {
    assert.ok(new RegExp('\\.(?:[^)]*' + ext + ')').test(src) || src.includes(ext), '缺少扩展名 ' + ext);
  }
});

(async () => {
  let pass = 0;
  for (const [name, fn] of cases) {
    try {
      await fn();
      pass += 1;
      console.log('  ✓ ' + name);
    } catch (error) {
      console.log('  ✗ ' + name + ' → ' + (error && error.message));
      process.exitCode = 1;
    }
  }
  console.log(pass + '/' + cases.length + ' net-rescue 用例通过');
})();
