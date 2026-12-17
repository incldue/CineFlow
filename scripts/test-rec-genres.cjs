'use strict';
const assert = require('node:assert');
const { genreNamesFromIds, genreNameOf } = require('../electron/rec-genres.cjs');
const { cardToItemMeta, itemToCard } = require('../electron/recommender.cjs');

assert.deepStrictEqual(genreNamesFromIds([18, 10749, 35], 'movie'), ['剧情', '爱情', '喜剧']);
assert.deepStrictEqual(genreNamesFromIds([10759, 10765], 'tv'), ['动作冒险', '科幻奇幻']);
assert.deepStrictEqual(genreNamesFromIds([], 'movie'), []);
assert.deepStrictEqual(genreNamesFromIds('18,10749', 'movie'), ['剧情', '爱情']);
assert.strictEqual(genreNameOf(28, 'movie'), '动作');
assert.strictEqual(genreNameOf(999999, 'movie'), '');

const thin = cardToItemMeta({ id: 603, mediaType: 'movie', title: '黑客帝国', genreIds: [28, 878] });
assert.deepStrictEqual(thin.genres, ['动作', '科幻'], 'genreIds 必须解析成类型名');
assert.strictEqual(thin.extra.genreIds, '28,878');

const rich = cardToItemMeta({ id: 603, mediaType: 'movie', title: '黑客帝国', genres: ['科幻', '冒险'], genreIds: [878, 28] });
assert.deepStrictEqual(rich.genres, ['科幻', '冒险', '动作']);

const tv = cardToItemMeta({ id: 1396, mediaType: 'tv', title: '绝命毒师', genreIds: [18, 80] });
assert.deepStrictEqual(tv.genres, ['剧情', '犯罪']);

const back = itemToCard({ ...rich, rating: 8.7, extra: { ...rich.extra, genreIds: '878,28' } });
assert.deepStrictEqual(back.genreIds, [878, 28]);

const { __test__ } = require('../electron/recommender.cjs');
if (__test__ && __test__.mergeItemMeta) {
  const prev = { id: 'movie:603', title: '黑客帝国', genres: ['动作', '科幻'], overview: '母体', rating: 8.7, extra: { posterPath: '/a.jpg', genreIds: '28,878' } };
  const next = { id: 'movie:603', title: '黑客帝国', genres: [], extra: {} };
  const merged = __test__.mergeItemMeta(prev, next);
  assert.deepStrictEqual(merged.genres, ['动作', '科幻'], '薄卡片不得清空类型');
  assert.strictEqual(merged.overview, '母体');
  assert.strictEqual(merged.rating, 8.7);
  assert.strictEqual(merged.extra.posterPath, '/a.jpg');
  assert.strictEqual(merged.extra.genreIds, '28,878');
}

console.log('rec-genres / recommender 映射与合并测试：全部通过');
