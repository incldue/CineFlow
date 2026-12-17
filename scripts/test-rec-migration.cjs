'use strict';
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createRecommenderCore } = require('../electron/recommender.cjs');

const ENGINE = path.join(__dirname, '..', 'electron', 'rec-engine', 'dist', 'engine.js');
const CONFIG = path.join(__dirname, '..', 'electron', 'rec-engine', 'config', 'weights.json');

function seedLegacyDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-rec-mig-'));
  const now = Date.now();
  const items = [
    { id: 'movie:603', title: '黑客帝国', genres: [], extra: { posterPath: '/m.jpg', genreIds: '28,878' } },
    { id: 'movie:496243', title: '寄生虫', genres: [], extra: { posterPath: '/p.jpg', genreIds: '35,18,53' } },
    { id: 'tv:1396', title: '绝命毒师', genres: [], extra: { genreIds: '18,80' } },
    { id: 'movie:999', title: '无类型条目', genres: [], extra: { posterPath: '/x.jpg' } },
    { id: 'movie:27205', title: '盗梦空间', genres: [], extra: { genreIds: '28,878,12' }, releaseDate: '2010-07-16' },
    { id: 'movie:157336', title: '星际穿越', genres: [], extra: { genreIds: '12,18,878' }, releaseDate: '2014-11-05' },
    { id: 'movie:155', title: '蝙蝠侠：黑暗骑士', genres: [], extra: { genreIds: '28,80,18' }, releaseDate: '2008-07-16' },
    { id: 'tv:1399', title: '权力的游戏', genres: [], extra: { genreIds: '10765,18' } },
    { id: 'tv:66732', title: '怪奇物语', genres: [], extra: { genreIds: '9648,10765' } },
  ];
  fs.writeFileSync(path.join(dir, 'items.json'), JSON.stringify({ items }), 'utf8');
  const events = [
    { userId: 'cineflow-local', itemId: 'movie:603', type: 'play', ts: now - 3600_000 },
    { userId: 'cineflow-local', itemId: 'movie:496243', type: 'like', ts: now - 1800_000 },
    { userId: 'cineflow-local', itemId: 'tv:1396', type: 'click', ts: now - 600_000 },
  ];
  fs.writeFileSync(path.join(dir, 'events.jsonl'), events.map((e) => JSON.stringify(e)).join('\n') + '\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'onboarding.json'), JSON.stringify({ 'cineflow-local': ['剧情', '犯罪'] }), 'utf8');
  return dir;
}

(async () => {
  const dir = seedLegacyDir();
  const core = await createRecommenderCore({ dataDir: dir, engineEntry: ENGINE, configPath: CONFIG, log: () => {} });

  const after = JSON.parse(fs.readFileSync(path.join(dir, 'items.json'), 'utf8')).items;
  const byId = new Map(after.map((it) => [it.id, it]));
  assert.deepStrictEqual(byId.get('movie:603').genres, ['动作', '科幻'], '迁移应补全电影类型名');
  assert.deepStrictEqual(byId.get('movie:496243').genres, ['喜剧', '剧情', '惊悚']);
  assert.deepStrictEqual(byId.get('tv:1396').genres, ['剧情', '犯罪'], '剧集走剧集类型表');
  assert.deepStrictEqual(byId.get('movie:999').genres, [], '无来源条目不臆造型' + '类型');

  const schema = JSON.parse(fs.readFileSync(path.join(dir, 'catalog-schema.json'), 'utf8'));
  assert.strictEqual(schema.version, 2);
  assert.strictEqual(schema.repaired, 8);
  assert.ok(fs.existsSync(path.join(dir, 'artifacts', 'tfidf.bin')), '工件必须重建');
  assert.ok(fs.existsSync(path.join(dir, 'artifacts', 'itemcf.bin')));

  core.upsertCards([{ id: 603, mediaType: 'movie', title: '黑客帝国', genreIds: [28, 878] }]);
  const afterUpsert = JSON.parse(fs.readFileSync(path.join(dir, 'items.json'), 'utf8')).items;
  const m = afterUpsert.find((it) => it.id === 'movie:603');
  assert.deepStrictEqual(m.genres, ['动作', '科幻']);
  assert.strictEqual(m.extra.posterPath, '/m.jpg', '薄卡片不得覆盖封面');
  assert.strictEqual(m.extra.genreIds, '28,878');

  core.upsertCards([{ id: 496243, mediaType: 'movie', title: '寄生虫' }]);
  const afterThin = JSON.parse(fs.readFileSync(path.join(dir, 'items.json'), 'utf8')).items;
  assert.deepStrictEqual(afterThin.find((it) => it.id === 'movie:496243').genres, ['喜剧', '剧情', '惊悚']);

  const home = await core.home({ size: 6 });
  assert.ok(Array.isArray(home.cards), 'home 必须返回卡片数组');
  assert.ok(home.cards.length > 0, 'home 不应为空（trending/tag 至少一路有货）');
  for (const card of home.cards) {
    assert.ok(Number.isFinite(card.id), '卡片 id 必须是数字');
    assert.ok(Array.isArray(card.genreIds), '卡片必须回带 genreIds');
  }

  const sim = await core.similar('movie:603', { size: 4 });
  assert.ok(Array.isArray(sim.cards));

  const core2 = await createRecommenderCore({ dataDir: dir, engineEntry: ENGINE, configPath: CONFIG, log: () => {} });
  assert.strictEqual(core2.status().migration.skipped, true, '第二次启动必须跳过迁移');
  assert.strictEqual(core2.status().items, afterThin.length);

  fs.rmSync(dir, { recursive: true, force: true });
  console.log('推荐系统迁移 / 合并 / 端到端测试：全部通过');
})().catch((err) => {
  console.error('FAILED:', err && err.stack || err);
  process.exit(1);
});
