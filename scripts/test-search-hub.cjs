'use strict';

const path = require('path');
const assert = require('assert');

const ROOT = path.join(__dirname, '..');
const hubPath = path.join(ROOT, 'electron', 'search-hub.cjs');

let passed = 0;
let failed = 0;

function check(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => { passed += 1; console.log('  ✓ ' + name); })
    .catch((error) => { failed += 1; console.log('  ✗ ' + name + ' → ' + (error && error.message)); });
}

const SETTINGS = {
  enabled: true,
  mode: 'full',
  revision: 7,
  sources: [
    { key: 'a', name: '甲源', api: 'https://a.example/api.php/provide/vod', modes: ['full'], enabled: true },
    { key: 'b', name: '乙源', api: 'https://b.example/api.php/provide/vod', modes: ['full'], enabled: true },
    { key: 'c', name: '丙源', api: 'https://c.example/api.php/provide/vod', modes: ['full'], enabled: true }
  ]
};

function makeItem(name, year, id) {
  return { vod_id: id, vod_name: name, vod_year: String(year || ''), type_name: '电影', vod_remarks: 'HD', vod_pic: '' };
}

function makeHarness({ routes, settings = SETTINGS, timeoutNever = [] } = {}) {
  const calls = [];
  const ipcMain = {
    handlers: new Map(),
    _invokeHandlers: new Map(),
    handle(channel, fn) { this.handlers.set(channel, fn); this._invokeHandlers.set(channel, fn); }
  };
  const fakeFetch = (url, init) => {
    calls.push(url);
    const host = new URL(url).hostname;
    const key = host.split('.')[0];
    if (timeoutNever.includes(key)) {
      return new Promise((_resolve, reject) => {
        const onAbort = () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
        if (init && init.signal) init.signal.addEventListener('abort', onAbort);
      });
    }
    const route = routes[key];
    if (typeof route === 'function') return route(url);
    if (route === 'http500') return Promise.resolve({ ok: false, status: 500, text: async () => '' });
    const list = Array.isArray(route) ? route : [];
    return Promise.resolve({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ code: 1, list })
    });
  };
  const session = { defaultSession: { fetch: fakeFetch } };
  const settingsGetter = async () => settings;
  ipcMain._invokeHandlers.set('app:getResourceSettings', settingsGetter);
  return { ipcMain, session, calls };
}

function makeSender() {
  const events = [];
  return {
    events,
    isDestroyed: () => false,
    send(channel, payload) { events.push({ channel, payload }); }
  };
}

(async function main() {
  console.log('搜索页片源中枢 · 测试\n');

  const freshHub = () => {
    delete require.cache[require.resolve(hubPath)];

    for (const key of Object.keys(require.cache)) {
      if (key.includes(path.join('electron', 'source-engine.cjs'))
        || key.includes(path.join('electron', 'cache-layer.cjs'))
        || key.includes(path.join('electron', 'telemetry.cjs'))) {
        delete require.cache[key];
      }
    }
    return require(hubPath);
  };

  await check('逐源并发：3 源 → 每源一条 source 事件 + 一条 done', async () => {
    const hub = freshHub();
    const harness = makeHarness({
      routes: {
        a: [makeItem('寄生虫', 2019, 1)],
        b: [makeItem('寄生虫', 2019, 2)],
        c: [makeItem('寄生虫', 2019, 3)]
      }
    });
    assert.ok(hub.installSearchHub({ ipcMain: harness.ipcMain, session: harness.session }), '安装应成功');
    const sender = makeSender();
    const start = harness.ipcMain.handlers.get('cf:searchHub:start');
    const result = await start({ sender }, { searchId: 1, query: '寄生虫' });
    assert.strictEqual(result.ok, true);
    assert.strictEqual(result.total, 3);

    for (let i = 0; i < 120 && !sender.events.some((e) => e.payload.phase === 'done'); i += 1) {
      await new Promise((r) => setTimeout(r, 20));
    }
    const sourceEvents = sender.events.filter((e) => e.payload.phase === 'source');
    const doneEvents = sender.events.filter((e) => e.payload.phase === 'done');
    assert.strictEqual(doneEvents.length, 1, 'done 事件应只有一条');
    assert.ok(sourceEvents.length >= 3, '每源至少一条 source 事件，实际 ' + sourceEvents.length);
    const phases = new Set(sourceEvents.map((e) => e.payload.source.phase));
    assert.ok([...phases].every((p) => ['loading', 'done', 'failed'].includes(p)), '状态非法: ' + [...phases]);
    assert.strictEqual(doneEvents[0].payload.totalHits, 3, '三源各一条命中');
  });

  await check('失败隔离：一源 HTTP 500 → 该源 failed，其余 done', async () => {
    const hub = freshHub();
    const harness = makeHarness({
      routes: {
        a: [makeItem('教父', 1972, 11)],
        b: 'http500',
        c: [makeItem('教父', 1972, 13)]
      }
    });
    hub.installSearchHub({ ipcMain: harness.ipcMain, session: harness.session });
    const sender = makeSender();
    const start = harness.ipcMain.handlers.get('cf:searchHub:start');
    await start({ sender }, { searchId: 2, query: '教父' });
    for (let i = 0; i < 120 && !sender.events.some((e) => e.payload.phase === 'done'); i += 1) {
      await new Promise((r) => setTimeout(r, 20));
    }
    const done = sender.events.find((e) => e.payload.phase === 'done').payload;
    const byId = Object.fromEntries(done.sources.map((s) => [s.sourceId, s]));
    assert.strictEqual(byId.b.phase, 'failed', 'HTTP 500 的源应 failed');
    assert.strictEqual(byId.a.phase, 'done');
    assert.strictEqual(byId.c.phase, 'done');
    assert.ok(done.totalHits >= 2, '健康源命中保留');
  });

  await check('分组归并：多形态片名归一到同一 key，不同年份分开', async () => {
    const hub = freshHub();
    const items = [
      makeItem('寄生虫', 2019, 21),
      makeItem('寄生虫 (2019)', 2019, 22),
      makeItem('寄生蟲【中字】', 2019, 23),
      makeItem('寄生虫', 2006, 24)
    ];
    const hits = hub._internals.pickHits(
      { key: 'a', name: '甲源' },
      items,
      '寄生虫',
      120
    );
    const norms = hits.map((h) => h.norm).filter((n) => n !== '寄生虫');
    console.log('    norms =', JSON.stringify([...new Set(hits.map((h) => h.norm))]));

    const y2019 = hits.filter((h) => h.year === '2019').map((h) => h.norm);
    assert.strictEqual(new Set(y2019).size, 1, '三种写法应归一为同一个 norm，实际 ' + JSON.stringify([...new Set(y2019)]));
    assert.ok(hits.every((h) => h.latencyMs === 120), '延迟应透传');
    assert.deepStrictEqual(norms, [], '所有条目 norm 都应是「寄生虫」');
  });

  await check('噪声过滤：解说/预告 与 无关片名 不入分组', async () => {
    const hub = freshHub();
    const items = [
      makeItem('寄生虫', 2019, 31),
      makeItem('寄生虫解说', 2019, 32),
      makeItem('寄生虫预告片', 2019, 33),
      makeItem('完全无关的另一部电影', 2021, 34)
    ];
    const hits = hub._internals.pickHits({ key: 'a', name: '甲源' }, items, '寄生虫', 90);
    const titles = hits.map((h) => h.title);
    console.log('    kept =', JSON.stringify(titles));
    assert.ok(titles.includes('寄生虫'), '正片应保留');
    assert.ok(!titles.includes('寄生虫解说'), '解说应被扣分淘汰');
    assert.ok(!titles.includes('完全无关的另一部电影'), '无关片名应淘汰');
  });

  await check('超时：永不回应的源按预算判 failed 且原因为「超时」', async () => {
    const hub = freshHub();
    const harness = makeHarness({
      routes: { a: [makeItem('卧虎藏龙', 2000, 41)], b: [makeItem('卧虎藏龙', 2000, 42)] },
      timeoutNever: ['c']
    });
    hub.installSearchHub({ ipcMain: harness.ipcMain, session: harness.session });
    const sender = makeSender();
    const start = harness.ipcMain.handlers.get('cf:searchHub:start');
    const startedAt = Date.now();
    await start({ sender }, { searchId: 3, query: '卧虎藏龙' });
    for (let i = 0; i < 400 && !sender.events.some((e) => e.payload.phase === 'done'); i += 1) {
      await new Promise((r) => setTimeout(r, 20));
    }
    const elapsed = Date.now() - startedAt;
    const done = sender.events.find((e) => e.payload.phase === 'done');
    assert.ok(done, '应在预算内收口，实际耗时 ' + elapsed + 'ms');
    const c = done.payload.sources.find((s) => s.sourceId === 'c');
    assert.strictEqual(c.phase, 'failed');
    assert.strictEqual(c.error, '超时');
    assert.ok(elapsed < 6200, '不应超过单源预算太多（5s 预算 + 余量），实际 ' + elapsed + 'ms');
  });

  await check('取消：cancel 后旧 searchId 的事件全部被丢弃', async () => {
    const hub = freshHub();
    const harness = makeHarness({
      routes: { a: [makeItem('海上钢琴师', 1998, 51)], b: [makeItem('海上钢琴师', 1998, 52)], c: [makeItem('海上钢琴师', 1998, 53)] }
    });
    hub.installSearchHub({ ipcMain: harness.ipcMain, session: harness.session });
    const sender = makeSender();
    const start = harness.ipcMain.handlers.get('cf:searchHub:start');
    const cancel = harness.ipcMain.handlers.get('cf:searchHub:cancel');
    await start({ sender }, { searchId: 4, query: '海上钢琴师' });
    await cancel({}, { searchId: 4 });
    sender.events.length = 0;
    await new Promise((r) => setTimeout(r, 400));
    assert.strictEqual(sender.events.length, 0, '取消后不应再有任何事件，实际 ' + sender.events.length);
  });

  await check('缓存：同参第二次搜索命中缓存，不再发起网络请求', async () => {
    const hub = freshHub();
    const harness = makeHarness({
      routes: { a: [makeItem('千与千寻', 2001, 61)], b: [makeItem('千与千寻', 2001, 62)], c: [] }
    });
    hub.installSearchHub({ ipcMain: harness.ipcMain, session: harness.session });
    const sender = makeSender();
    const start = harness.ipcMain.handlers.get('cf:searchHub:start');
    await start({ sender }, { searchId: 5, query: '千与千寻' });
    for (let i = 0; i < 120 && !sender.events.some((e) => e.payload.phase === 'done'); i += 1) {
      await new Promise((r) => setTimeout(r, 20));
    }
    const firstRound = harness.calls.length;
    assert.ok(firstRound > 0, '首轮应有网络请求');

    const sender2 = makeSender();
    await start({ sender: sender2 }, { searchId: 6, query: '千与千寻' });
    for (let i = 0; i < 60 && !sender2.events.some((e) => e.payload.phase === 'done'); i += 1) {
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.strictEqual(harness.calls.length, firstRound, '第二轮不应再发请求');
    const done = sender2.events.find((e) => e.payload.phase === 'done');
    assert.strictEqual(done.payload.cached, true, 'done 事件应标记 cached');
  });

  await check('空源：enabled=false → reason=disabled，无源 → reason=no-sources', async () => {
    const hub = freshHub();
    const off = makeHarness({ routes: {}, settings: { ...SETTINGS, enabled: false } });
    hub.installSearchHub({ ipcMain: off.ipcMain, session: off.session });
    const start1 = off.ipcMain.handlers.get('cf:searchHub:start');
    const r1 = await start1({ sender: makeSender() }, { searchId: 7, query: 'x' });
    assert.strictEqual(r1.reason, 'disabled');

    const hub2 = freshHub();
    const empty = makeHarness({ routes: {}, settings: { ...SETTINGS, sources: [] } });
    hub2.installSearchHub({ ipcMain: empty.ipcMain, session: empty.session });
    const start2 = empty.ipcMain.handlers.get('cf:searchHub:start');
    const r2 = await start2({ sender: makeSender() }, { searchId: 8, query: 'x' });
    assert.strictEqual(r2.reason, 'no-sources');
  });

  await check('URL 构造：ac=videolist + wd=关键词 正确编码', async () => {
    const hub = freshHub();
    const url = hub._internals.buildSearchUrl('https://x.example/api.php/provide/vod', '流浪地球 2');
    const parsed = new URL(url);
    assert.strictEqual(parsed.searchParams.get('ac'), 'videolist');
    assert.strictEqual(parsed.searchParams.get('wd'), '流浪地球 2');
  });

  await check('降级：没有 app:getResourceSettings 通道 → no-settings 且不抛错', async () => {
    const hub = freshHub();
    const ipcMain = { handlers: new Map(), _invokeHandlers: new Map(), handle(c, f) { this.handlers.set(c, f); this._invokeHandlers.set(c, f); } };
    hub.installSearchHub({ ipcMain, session: { defaultSession: { fetch: async () => ({ ok: true, status: 200, text: async () => '{"list":[]}' }) } } });
    const start = ipcMain.handlers.get('cf:searchHub:start');
    const result = await start({ sender: makeSender() }, { searchId: 9, query: 'x' });
    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.error, 'no-settings');
  });

  console.log('\n结果：' + passed + ' 通过 / ' + failed + ' 失败\n');
  process.exit(failed ? 1 : 0);
})();
