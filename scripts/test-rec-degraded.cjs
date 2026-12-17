'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ENGINE = path.join(__dirname, '..', 'electron', 'rec-engine', 'dist', 'engine.js');
const CONFIG = path.join(__dirname, '..', 'electron', 'rec-engine', 'config', 'weights.json');

const realMkdir = fs.mkdirSync;
fs.mkdirSync = function patchedMkdir(target, options) {
  if (typeof target === 'string' && path.basename(target) === 'artifacts') {
    const err = new Error("EPERM: operation not permitted, mkdir '" + target + "'");
    err.code = 'EPERM';
    throw err;
  }
  return realMkdir.call(fs, target, options);
};

const { createRecommenderCore } = require('../electron/recommender.cjs');

function seed(dir) {
  const now = Date.now();
  const items = [
    { id: 'movie:603', title: '黑客帝国', genres: [], extra: { posterPath: '/m.jpg', genreIds: '28,878' } },
    { id: 'movie:496243', title: '寄生虫', genres: [], extra: { posterPath: '/p.jpg', genreIds: '35,18,53' } },
    { id: 'movie:27205', title: '盗梦空间', genres: [], extra: { genreIds: '28,878,12' } },
    { id: 'tv:1396', title: '绝命毒师', genres: [], extra: { genreIds: '18,80' } },
  ];
  fs.writeFileSync(path.join(dir, 'items.json'), JSON.stringify({ items }), 'utf8');
  const events = [
    { userId: 'cineflow-local', itemId: 'movie:603', type: 'play', ts: now - 3600_000 },
    { userId: 'cineflow-local', itemId: 'movie:496243', type: 'like', ts: now - 1800_000 },
    { userId: 'cineflow-local', itemId: 'tv:1396', type: 'click', ts: now - 600_000 },
  ];
  fs.writeFileSync(path.join(dir, 'events.jsonl'), events.map((e) => JSON.stringify(e)).join('\n') + '\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'onboarding.json'), JSON.stringify({ 'cineflow-local': ['剧情', '犯罪'] }), 'utf8');
}

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-rec-degraded-'));
  seed(dir);
  const logs = [];
  const core = await createRecommenderCore({
    dataDir: dir,
    engineEntry: ENGINE,
    configPath: CONFIG,
    log: (...a) => logs.push(a.join(' ')),
  });

  const st = core.status();
  assert.strictEqual(st.degraded, true, '应标记为降级模式');
  assert.strictEqual(st.items, 4, '物料必须全部载入');
  assert.ok(logs.some((l) => l.includes('降级为纯内存模式')), '应记录降级日志: ' + logs.join(' | '));

  const home = await core.home({ size: 8 });
  assert.ok(home.cards.length > 0, '降级模式下首页推荐不得为空');
  assert.ok(home.cards.every((c) => Number.isFinite(Number(c.id))), '卡片 id 必须是数字');

  const sim = await core.similar('movie:603', { size: 4 });
  assert.ok(Array.isArray(sim.cards), '相似推荐不得崩');

  const after = JSON.parse(fs.readFileSync(path.join(dir, 'items.json'), 'utf8')).items;
  const byId = new Map(after.map((it) => [it.id, it]));
  assert.deepStrictEqual(byId.get('movie:603').genres, ['动作', '科幻'], '降级模式下类型补全仍须落盘');

  fs.mkdirSync = realMkdir;
  console.log('degraded mode: OK');
  console.log('  status.degraded =', st.degraded, '| items =', st.items, '| events =', st.events);
  console.log('  home.cards =', home.cards.length, '| coldTier =', home.coldTier);
  console.log('  genres repaired while degraded =', byId.get('movie:603').genres.join('/'));
  fs.rmSync(dir, { recursive: true, force: true });
  process.exit(0);
})().catch((e) => {
  fs.mkdirSync = realMkdir;
  console.error('FAILED:', e && e.stack || e);
  process.exit(1);
});
