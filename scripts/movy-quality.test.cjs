'use strict';

const assert = require('node:assert');
const path = require('node:path');

const { createUpstream, PROVIDER_ORDER } = require('../electron/movy-upstream.cjs');
const { createMovySources, qualityMeta } = require('../electron/movy-sources.cjs');

let cases = 0;
function it(name, fn) {
  cases += 1;
  try {
    fn();
    console.log('  ✓ ' + name);
  } catch (error) {
    console.log('  ✗ ' + name + ' → ' + (error && error.message));
    throw error;
  }
}

async function itAsync(name, fn) {
  cases += 1;
  try {
    await fn();
    console.log('  ✓ ' + name);
  } catch (error) {
    console.log('  ✗ ' + name + ' → ' + (error && error.message));
    throw error;
  }
}

(async () => {
  const noopFetch = async () => { throw new Error('offline'); };

  it('装配出 18 台服务器且顺序与官方一致', () => {
    const { providers } = createUpstream({ ofetch: noopFetch });
    assert.strictEqual(providers.length, 18, '服务器数量应为 18，实际 ' + providers.length);
    assert.deepStrictEqual(providers.map((p) => p.name), PROVIDER_ORDER);
  });

  it('每台服务器都带备注与可调用的 get', () => {
    const { providers } = createUpstream({ ofetch: noopFetch });
    for (const item of providers) {
      assert.strictEqual(typeof item.get, 'function', item.name + ' 缺少 get');
      assert.ok(item.note && item.note.length > 3, item.name + ' 缺少官方备注');
    }
    assert.ok(/4K/i.test(providers[0].note), 'Miami 应标有 4K');
    assert.ok(/German/i.test(providers.find((p) => p.name === 'Munich').note), 'Munich 应为德语');
  });

  it('画质归一化：4K 优先，未知档位不伪造高度', () => {
    assert.strictEqual(qualityMeta('2160p').height, 2160);
    assert.strictEqual(qualityMeta('4K').height, 2160);
    assert.strictEqual(qualityMeta('1080p').height, 1080);
    assert.strictEqual(qualityMeta('720p').height, 720);
    assert.strictEqual(qualityMeta('480p').height, 480);
    assert.strictEqual(qualityMeta('360').height, 360);
    assert.strictEqual(qualityMeta('Auto').height, 0);
    assert.strictEqual(qualityMeta('Auto').label, 'Auto');
    assert.strictEqual(qualityMeta('Hindi').height, 0, '非分辨率档位不能编个高度出来');
    assert.strictEqual(qualityMeta('Hindi').label, 'Hindi');
  });

  it('画质排序：2160p 在 1080p 之前', () => {
    const heights = ['480p', '1080p', '2160p', '720p'].map((q) => qualityMeta(q));
    const sorted = heights.slice().sort((a, b) => b.height - a.height).map((q) => q.label);
    assert.deepStrictEqual(sorted, ['2160p', '1080p', '720p', '480p']);
  });

  it('流媒体域名会被记住（供 Referer 注入用）', () => {
    const movy = createMovySources({ log: () => {} });
    movy.noteStreamUrl('https://moon.goldenkite.top/vd/x/index-s2160p-v1-a1.m3u8?s=abc');
    movy.noteStreamUrl('not a url');
    assert.ok(movy.streamHosts.has('moon.goldenkite.top'));
    assert.strictEqual(movy.streamHosts.size, 1);
  });

  await itAsync('服务器不可达时退化成 ok:false，不抛异常', async () => {
    const movy = createMovySources({ log: () => {}, ofetch: noopFetch });
    const result = await movy.fetchSources({ provider: 'Miami', title: 'X', tmdbId: 1 });
    assert.strictEqual(result.ok, false);
    assert.deepStrictEqual(result.sources, []);
    assert.ok(result.error, '应带上错误原因');
  });

  await itAsync('未知服务器回落到第一台，不崩', async () => {
    const movy = createMovySources({ log: () => {}, ofetch: noopFetch });
    const result = await movy.fetchSources({ provider: 'Atlantis', title: 'X', tmdbId: 1 });
    assert.strictEqual(result.ok, false);
    assert.ok(/Miami|HTTP|movy|offline|fetch/i.test(String(result.error)), '错误信息应有意义');
  });

  await itAsync('测活：全部失败时逐台给出失败结果', async () => {
    const movy = createMovySources({ log: () => {}, ofetch: noopFetch });
    const { results } = await movy.probe({ providers: ['Miami', 'Boise', 'Paris'], title: 'X', tmdbId: 1 });
    assert.strictEqual(results.length, 3);
    assert.ok(results.every((row) => row.ok === false));
  });

  await itAsync('服务器清单可离线枚举（不依赖网络）', async () => {
    const movy = createMovySources({ log: () => {}, ofetch: noopFetch });
    const { providers } = await movy.getUpstream();
    const meta = movy.providerMeta(providers);
    assert.strictEqual(meta.length, 18);
    assert.strictEqual(meta[0].name, 'Miami');
    assert.strictEqual(meta[0].mayHave4k, true);
    assert.ok(meta.every((row) => typeof row.lang === 'string'));
  });

  await itAsync('预热：默认只热头部少数几台（防上游 429）', async () => {
    const movy = createMovySources({ log: () => {}, ofetch: noopFetch });
    const seen = [];
    const { results } = await movy.warm({ title: 'X', tmdbId: 1, head: 2 }, { onResult: (row) => seen.push(row.provider) });
    assert.strictEqual(results.length, 2, '默认只热前 2 台（head 参数），实际 ' + results.length);
    assert.deepStrictEqual(seen, ['Miami', 'Boise'], '回调应按官方顺序逐台触发');
    assert.ok(results.every((row) => row.ok === false && Array.isArray(row.sources)), '失败也要给出结构完整的行');
  });

  await itAsync('预热：回调抛异常不会打断其余服务器', async () => {
    const movy = createMovySources({ log: () => {}, ofetch: noopFetch });
    let calls = 0;
    const { results } = await movy.warm({ title: 'X', tmdbId: 1, head: 2 }, { onResult: () => { calls += 1; throw new Error('renderer gone'); } });
    assert.strictEqual(results.length, 2);
    assert.strictEqual(calls, 2, '两台都应回调过');
  });

  await itAsync('上游 429 会被识别为限流（不显示成服务器挂掉）', async () => {
    const limited = async () => { const error = new Error('429 Too Many Requests'); error.status = 429; throw error; };
    const movy = createMovySources({ log: () => {}, ofetch: limited });
    const result = await movy.fetchSources({ provider: 'Miami', title: 'X', tmdbId: 1 });
    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.cooling, true, '应带 cooling 标记供界面显示「限流」');
  });

  await itAsync('磁盘长记忆：1 小时前的条目直接返回，并标记 stale', async () => {
    const os = require('node:os');
    const filesystem = require('node:fs');
    const dir = filesystem.mkdtempSync(require('node:path').join(os.tmpdir(), 'movy-cache-'));
    const cacheDir = require('node:path').join(dir, 'movy-sources');
    filesystem.mkdirSync(cacheDir, { recursive: true });
    filesystem.writeFileSync(require('node:path').join(cacheDir, 'movy-Miami-movie-7-1-1.json'), JSON.stringify({
      savedAt: Date.now() - 60 * 60 * 1000,
      data: { ok: true, provider: 'Miami', note: '', sources: [{ quality: '1080p', height: 1080, url: 'https://example.test/a.m3u8' }], subtitles: [] },
    }));
    const movy = createMovySources({ log: () => {}, ofetch: noopFetch, userDataDir: dir });
    const started = Date.now();
    const result = await movy.fetchSources({ provider: 'Miami', mediaType: 'movie', tmdbId: 7 });
    const elapsed = Date.now() - started;
    assert.strictEqual(result.ok, true, '应直接命中磁盘缓存');
    assert.strictEqual(result.cached, true);
    assert.strictEqual(result.stale, true, '超过 5 分钟要标 stale');
    assert.strictEqual(result.sources.length, 1);
    assert.ok(elapsed < 200, '命中磁盘应是毫秒级，实际 ' + elapsed + 'ms');
    filesystem.rmSync(dir, { recursive: true, force: true });
  });

  console.log('movy-quality: ' + cases + ' 个用例全部通过');
})().catch((error) => {
  console.error('FAIL', error && error.stack || error);
  process.exit(1);
});
