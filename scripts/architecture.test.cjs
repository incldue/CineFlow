'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const cacheLayer = require('../electron/cache-layer.cjs');
const contract = require('../electron/ipc-contract.cjs');
const telemetry = require('../electron/telemetry.cjs');
const serviceRegistry = require('../electron/service-registry.cjs');
const providerLayer = require('../electron/source-provider.cjs');
const resolverV2 = require('../electron/resolver-v2.cjs');
const segmentCache = require('../electron/segment-cache.cjs');
const tmdbResilience = require('../electron/tmdb-resilience.cjs');

const queue = [];
let passed = 0;
function t(name, fn) { queue.push({ name, fn }); }
const busyWait = (ms) => { const until = Date.now() + ms; while (Date.now() < until) {  } };
const keyOfForTest = (url) => crypto.createHash('sha1').update(`${url}|`).digest('hex');
const tmpDir = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));

t('缓存: TTL 过期与未命中统计', () => {
  const cache = cacheLayer.createCache({ namespace: 'test.ttl', ttlMs: 30, max: 10 });
  cache.set('k', 'v');
  assert.strictEqual(cache.get('k')?.value, 'v');
  busyWait(40);
  assert.strictEqual(cache.get('k'), undefined);
  assert.strictEqual(cache.stats.misses, 1);
  assert.strictEqual(cache.stats.hits, 1);
  cacheLayer._registry.delete('test.ttl');
});

t('缓存: 逐条 TTL 覆盖默认值', () => {
  const cache = cacheLayer.createCache({ namespace: 'test.override', ttlMs: 60000, max: 10 });
  cache.set('long', 'a');
  cache.set('short', 'b', 20);
  busyWait(40);
  assert.strictEqual(cache.get('long')?.value, 'a');
  assert.strictEqual(cache.get('short'), undefined);
  cacheLayer._registry.delete('test.override');
});

t('缓存: LRU 容量淘汰与触碰续命', () => {
  const cache = cacheLayer.createCache({ namespace: 'test.lru', max: 2 });
  cache.set('a', 1);
  cache.set('b', 2);
  cache.get('a');
  cache.set('c', 3);
  assert.ok(cache.has('a'));
  assert.ok(!cache.has('b'));
  assert.ok(cache.has('c'));
  assert.strictEqual(cache.stats.evictions, 1);
  cacheLayer._registry.delete('test.lru');
});

t('缓存: stale-while-revalidate', () => {
  const cache = cacheLayer.createCache({ namespace: 'test.stale', ttlMs: 20, stale: true });
  cache.set('k', 'v');
  busyWait(40);
  const hit = cache.get('k');
  assert.strictEqual(hit?.value, 'v');
  assert.strictEqual(hit?.stale, true);
  cacheLayer._registry.delete('test.stale');
});

t('缓存: sweep 清理过期条目', () => {
  const cache = cacheLayer.createCache({ namespace: 'test.sweep', ttlMs: 20 });
  cache.set('x', 1);
  busyWait(40);
  assert.strictEqual(cache.sweep(), 1);
  cacheLayer._registry.delete('test.sweep');
});

t('契约: 违规与通过判定', () => {
  assert.strictEqual(contract.validators['resources:findMovieFiltered']({ title: 'x' }, { cursor: 0, limit: 3 }), null);
  assert.ok(contract.validators['resources:findMovieFiltered']({ title: 'x' }, { cursor: 'abc' }));
  assert.ok(contract.validators['resources:testSource']({}));
  assert.strictEqual(contract.validators['resources:testSource']({ key: 'k' }), null);
  assert.ok(contract.validators['douban:playSource']({}));
  assert.strictEqual(contract.validators['douban:playSource']({ title: '片名' }), null);
});

t('契约: 自省视图', () => {
  const view = contract.contractView();
  assert.ok(view.length >= 8);
  assert.ok(view.every((entry) => entry.enforced === false), 'log-only 不拦截');
});

t('遥测: 环形缓冲 / 计数器 / 计时器', () => {
  telemetry.record('arch.test.event', { a: 1 }, 12);
  telemetry.count('arch.test.counter', 2);
  const done = telemetry.timer('arch.test.timer');
  done({ ok: true });
  const view = telemetry.dump(10);
  assert.ok(view.counters['arch.test.event'] >= 1);
  assert.ok(view.counters['arch.test.counter'] >= 2);
  const timerEvent = view.recent.find((e) => e.name === 'arch.test.timer');
  assert.ok(timerEvent && typeof timerEvent.ms === 'number' && timerEvent.ms >= 0);
});

t('注册表: 依赖顺序与失败隔离', () => {
  const calls = [];
  serviceRegistry.registerService('arch.a', () => calls.push('a'));
  serviceRegistry.registerService('arch.b', () => calls.push('b'), { deps: ['arch.a'] });
  serviceRegistry.registerService('arch.c', () => { throw new Error('boom'); }, { deps: ['arch.a'] });
  serviceRegistry.registerService('arch.d', () => calls.push('d'), { deps: ['arch.c'] });
  const results = serviceRegistry.installServices();
  const byId = Object.fromEntries(results.map((r) => [r.id, r.state]));
  assert.strictEqual(byId['arch.a'], 'ok');
  assert.strictEqual(byId['arch.b'], 'ok');
  assert.strictEqual(byId['arch.c'], 'failed');
  assert.strictEqual(byId['arch.d'], 'failed', '依赖失败 → 跳过');
  assert.deepStrictEqual(calls, ['a', 'b']);
  assert.strictEqual(serviceRegistry.isHealthy('arch.b'), true);
  assert.strictEqual(serviceRegistry.isHealthy('arch.c'), false);
});

t('Source: 注册 / 列表', () => {
  providerLayer.registerProvider({
    id: 'arch.douban-mock',
    kind: 'browse',
    description: 'mock',
    async search() { return { ok: true, items: [{ id: '1', title: 'mock 片' }], total: 1 }; }
  });
  providerLayer.registerProvider(providerLayer.createDoubanCategorySource({
    id: 'arch.douban-real',
    fetchDoubanRecentHot: async () => ({ ok: true, items: [], total: 0 })
  }));
  const list = providerLayer.listProviders();
  assert.ok(list.some((p) => p.id === 'arch.douban-mock'));
  assert.ok(list.some((p) => p.id === 'arch.douban-real' && p.capabilities.categories === true));
});

t('Source: searchAll 汇聚', async () => {
  const results = await providerLayer.searchAll({ title: 'x' }, { limit: 5 });
  assert.ok(results.some((r) => r.id === 'arch.douban-mock' && r.result?.ok));
});

t('解析v2: 全形态 m3u8 提取（含转义变体）', () => {
  const html = 'var url="https:\\/\\/cdn.example.com\\/vod\\/a.m3u8"; var b=\'http://cdn.example.com/x.mp4?token=1\';';
  const urls = resolverV2.extractMediaUrls(html);
  assert.ok(urls.includes('https://cdn.example.com/vod/a.m3u8'), '转义斜杠应解包');
  assert.ok(urls.includes('http://cdn.example.com/x.mp4?token=1'));
});

t('解析v2: player_data JSON 内嵌提取', () => {
  const html = 'var player_data = {"url":"https://cdn.example.com/hd/ep1.m3u8","from":"qq"};';
  const urls = resolverV2.extractMediaUrls(html);
  assert.ok(urls.includes('https://cdn.example.com/hd/ep1.m3u8'));
});

t('解析v2: 普通网页不误报', () => {
  const urls = resolverV2.extractMediaUrls('<html><body><h1>首页</h1><a href="/about">关于</a></body></html>');
  assert.strictEqual(urls.length, 0);
});

t('分片缓存: 写穿/命中/键含 Range', async () => {
  const dir = tmpDir('cf9-seg-');
  assert.strictEqual(segmentCache.init({ app: { getPath: () => dir }, maxBytes: 1024 * 512 }), true);
  const url = 'https://cdn.example.com/vod/ep1.ts';
  assert.strictEqual(await segmentCache.serve(url, {}), null);
  assert.strictEqual(segmentCache.shouldCache('video/mp2t', url), true);
  segmentCache.store(url, {}, 'video/mp2t', Buffer.from('0123456789abcdef'));
  const hit = await segmentCache.serve(url, {});
  assert.ok(hit, '应命中磁盘缓存');
  assert.strictEqual(hit.from, 'disk');
  assert.strictEqual(await segmentCache.serve(url, { range: 'bytes=100-' }), null, 'Range 并入键');
  assert.strictEqual(segmentCache.shouldCache('application/json', url), false);
  fs.rmSync(dir, { recursive: true, force: true });
});

t('分片缓存: LRU 容量淘汰', () => {
  const dir = tmpDir('cf9-seg2-');
  segmentCache.init({ app: { getPath: () => dir }, maxBytes: 1024 * 1024 });
  segmentCache._state.totalBytes = 0;
  segmentCache._state.index.clear();
  const big = Buffer.alloc(400 * 1024, 7);
  segmentCache.store('https://a.example/1.ts', {}, 'video/mp2t', big);
  segmentCache.store('https://a.example/2.ts', {}, 'video/mp2t', big);
  segmentCache.store('https://a.example/3.ts', {}, 'video/mp2t', big);
  assert.ok(segmentCache._state.totalBytes <= 1024 * 1024);
  assert.strictEqual(segmentCache._state.index.size, 2, '应只保留最新两片');
  assert.strictEqual(segmentCache._state.index.has(keyOfForTest('https://a.example/1.ts')), false, '最旧被淘汰');
  assert.strictEqual(segmentCache._state.index.has(keyOfForTest('https://a.example/3.ts')), true, '最新保留');
  fs.rmSync(dir, { recursive: true, force: true });
});

t('TMDB: isTmdbApiGet 与端点重写', () => {
  const url = tmdbResilience._internals.isTmdbApiGet('https://api.themoviedb.org/3/movie/550?x=1');
  assert.ok(url instanceof URL && url.hostname === 'api.themoviedb.org');
  assert.strictEqual(tmdbResilience._internals.isTmdbApiGet('https://api.tmdb.org/3/x'), null);
  assert.strictEqual(
    tmdbResilience._internals.rewriteToOrigin('https://api.themoviedb.org/3/x?y=1', 'https://mirror.example.com:8443'),
    'https://mirror.example.com:8443/3/x?y=1'
  );
});

t('TMDB: 被动模式默认零干预（失败直抛，3.4.4 同行为）', async () => {
  const internals = tmdbResilience._internals;
  internals.state.mirrors = ['https://api.tmdb.org'];
  internals.state.stickyOrigin = '';
  internals.state.active = false;
  internals.state.downstream = async () => { throw new Error('DoH 死路'); };
  await assert.rejects(
    () => internals.tmdbFetchWithFailover(new URL('https://api.themoviedb.org/3/x'), {}),
    /DoH 死路/
  );
  internals.state.downstream = null;
});

t('TMDB: 激活后 下层失败 → 镜像回退 + sticky 记忆', async () => {
  const internals = tmdbResilience._internals;
  internals.state.mirrors = ['https://api.tmdb.org'];
  internals.state.stickyOrigin = '';
  internals.state.active = true;
  let calls = [];
  internals.state.downstream = async (input) => {
    const target = String(input);
    calls.push(target);
    if (target.startsWith('https://api.tmdb.org/')) return { ok: true, status: 200 };
    throw new Error('DoH 死路');
  };
  const result = await internals.tmdbFetchWithFailover(new URL('https://api.themoviedb.org/3/search?x=1'), {});
  assert.strictEqual(result.ok, true);
  assert.strictEqual(internals.state.stickyOrigin, 'https://api.tmdb.org');
  calls = [];
  await internals.tmdbFetchWithFailover(new URL('https://api.themoviedb.org/3/x2'), {});
  assert.ok(calls.every((c) => String(c).startsWith('https://api.tmdb.org/')), 'sticky 后应直连记忆端点');
  internals.state.active = false;
  internals.state.stickyOrigin = '';
  internals.state.downstream = null;
});

t('TMDB: 激活后 sticky 生效保持；sticky 失效且默认链恢复 → 清零', async () => {
  const internals = tmdbResilience._internals;
  internals.state.mirrors = ['https://api.tmdb.org'];
  internals.state.stickyOrigin = 'https://api.tmdb.org';
  internals.state.active = true;
  internals.state.downstream = async () => ({ ok: true, status: 200 });
  let result = await internals.tmdbFetchWithFailover(new URL('https://api.themoviedb.org/3/y'), {});
  assert.strictEqual(result.ok, true);
  assert.strictEqual(internals.state.stickyOrigin, 'https://api.tmdb.org', 'sticky 正常时保持');
  internals.state.downstream = async (input) => {
    if (String(input).startsWith('https://api.tmdb.org/')) throw new Error('mirror dead');
    return { ok: true, status: 200 };
  };
  result = await internals.tmdbFetchWithFailover(new URL('https://api.themoviedb.org/3/z'), {});
  assert.strictEqual(result.ok, true);
  assert.strictEqual(internals.state.stickyOrigin, '', '默认链恢复后 sticky 清零');
  internals.state.active = false;
  internals.state.downstream = null;
});

t('TMDB: 激活后镜像全灭 → 自动回到被动', async () => {
  const internals = tmdbResilience._internals;
  internals.state.mirrors = ['https://api.tmdb.org'];
  internals.state.stickyOrigin = '';
  internals.state.active = true;
  internals.state.downstream = async () => { throw new Error('全灭'); };
  await assert.rejects(
    () => internals.tmdbFetchWithFailover(new URL('https://api.themoviedb.org/3/x'), {}),
    /全灭/
  );
  assert.strictEqual(internals.state.active, false, '镜像全灭 → 回被动');
  internals.state.downstream = null;
});

const settingsGuard = require('../electron/settings-guard.cjs');

t('备份: 滚动保留 5 份', () => {
  const dir = tmpDir('cf9-guard-');
  const app = { getPath: () => dir };
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ tmdbCredential: { type: 'apiKey', value: 'k1' }, proxy: 'system' }));
  for (let i = 0; i < 7; i += 1) settingsGuard.backupSettings({ app, log: () => {} });
  const backups = settingsGuard._internals.listBackups(path.join(dir, 'settings-backups'));
  assert.ok(backups.length <= 5, `应保留 5 份，实际 ${backups.length}`);
  fs.rmSync(dir, { recursive: true, force: true });
});

t('备份: 用户清除密钥后【绝不复活】（v1 自动找回教训的回归锁）', () => {
  const dir = tmpDir('cf9-guard2-');
  const app = { getPath: () => dir };

  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ tmdbCredential: { type: 'apiKey', value: 'OLD' }, proxy: 'system' }));
  settingsGuard.backupSettings({ app, log: () => {} });

  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ proxy: 'system' }));
  settingsGuard.backupSettings({ app, log: () => {} });
  const current = JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'));
  assert.strictEqual('tmdbCredential' in current, false, '清除后不得被备份复活');
  fs.rmSync(dir, { recursive: true, force: true });
});

(async () => {
  for (const { name, fn } of queue) {
    try {
      await fn();
      passed += 1;
      console.log('  ok - ' + name);
    } catch (error) {
      process.exitCode = 1;
      console.error('  FAIL - ' + name);
      console.error(String(error && error.message || error).slice(0, 220));
    }
  }
  console.log(`\n${passed} 个用例通过${process.exitCode ? '（存在失败）' : ''}`);
})();
