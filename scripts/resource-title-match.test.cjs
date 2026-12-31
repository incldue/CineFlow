'use strict';

const assert = require('node:assert');
const path = require('node:path');
const { verdictTitle, filterResources } = require(path.join(__dirname, '..', 'electron', 'resource-type-filter.cjs'));

let pass = 0;
function ok(name, fn) {
  fn();
  pass += 1;
  console.log('  ✓ ' + name);
}

const t = (resource, payload) => verdictTitle(resource, payload);

ok('搜「龙餐馆」命中《欢迎来到龙餐馆》（包含命中）', () => {
  const v = t({ title: '欢迎来到龙餐馆' }, { title: '龙餐馆', mediaType: 'movie' });
  assert.equal(v.ok, true, v.reason);
  assert.equal(v.reason, '标题包含目标');
});

ok('搜「欢迎来到龙餐馆」仍拒绝《龙餐馆》（另一部影片）', () => {
  const v = t({ title: '龙餐馆' }, { title: '欢迎来到龙餐馆', mediaType: 'movie' });
  assert.equal(v.ok, false, v.reason);
});

ok('资源标题是目标前缀且缺字仍拒（标题少了）', () => {
  const v = t({ title: '欢迎来到' }, { title: '欢迎来到龙餐馆', mediaType: 'movie' });
  assert.equal(v.ok, false, v.reason);
  assert.match(v.reason, /标题少了/);
});

ok('精确命中不变', () => {
  assert.equal(t({ title: '龙餐馆' }, { title: '龙餐馆', mediaType: 'movie' }).ok, true);
});

ok('同名带年份仍命中', () => {
  const v = t({ title: '龙餐馆 2023' }, { title: '龙餐馆', year: '2023', mediaType: 'movie' });
  assert.equal(v.ok, true, v.reason);
});

ok('包含命中时年份冲突仍被 filterResources 拒（续集兜底）', () => {
  const result = filterResources(
    [{ title: '欢迎来到龙餐馆', year: '2012', type: '电影', remarks: 'HD', episodeCount: 1, seasonEpisodeCount: 1 }],
    { title: '龙餐馆', year: '2010', mediaType: 'movie' }
  );
  assert.equal(result.resources.length, 0);
  assert.match(result.dropped[0]?.reason || '', /年份/);
});

ok('包含命中 + 类型不符仍被拒（短剧等过滤不变）', () => {
  const result = filterResources(
    [{ title: '欢迎来到龙餐馆短剧', year: '2023', type: '短剧', remarks: '全20集', episodeCount: 20, seasonEpisodeCount: 20 }],
    { title: '龙餐馆', year: '2023', mediaType: 'movie' }
  );
  assert.equal(result.resources.length, 0);
});

ok('包含命中 + 类型年份匹配通过', () => {
  const result = filterResources(
    [{ title: '欢迎来到龙餐馆', year: '2010', type: '电影', remarks: 'HD高清', episodeCount: 1, seasonEpisodeCount: 1 }],
    { title: '龙餐馆', year: '2010', mediaType: 'movie' }
  );
  assert.equal(result.resources.length, 1);
});

ok('无关标题仍拒', () => {
  const v = t({ title: '流浪地球' }, { title: '龙餐馆', mediaType: 'movie' });
  assert.equal(v.ok, false, v.reason);
  assert.match(v.reason, /标题不是本片/);
});

ok('非正片内容（解说/预告）仍拒，过滤词不变', () => {
  const result = filterResources(
    [{ title: '龙餐馆预告片', year: '2023', type: '电影', remarks: 'HD', episodeCount: 1, seasonEpisodeCount: 1 }],
    { title: '龙餐馆', year: '2023', mediaType: 'movie' }
  );
  assert.equal(result.resources.length, 0);
  assert.match(result.dropped[0]?.reason || '', /非正片/);
});

console.log(`resource-title-match: ${pass} 个用例通过`);
