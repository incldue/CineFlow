'use strict';

const assert = require('node:assert');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

let cases = 0;
async function it(name, fn) {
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
  const core = await import(pathToFileURL(path.join(__dirname, '..', 'src', 'episode-label.mjs')).href);

  await it('清晰度标签不再被当成集数', () => {
    assert.strictEqual(core.looksLikeDefinitionLabel('1080P'), true);
    assert.strictEqual(core.looksLikeDefinitionLabel('720p'), true);
    assert.strictEqual(core.looksLikeDefinitionLabel('4K'), true);
    assert.strictEqual(core.looksLikeDefinitionLabel('蓝光'), true);
    assert.strictEqual(core.looksLikeDefinitionLabel('HD中字'), true);
    assert.strictEqual(core.compactEpisodeLabel('1080P', 0), '1080P');
    assert.strictEqual(core.compactEpisodeLabel('4K', 0), '4K');
    assert.strictEqual(core.compactEpisodeLabel('HD中字', 0), 'HD中字');
    assert.ok(!core.compactEpisodeLabel('1080P', 0).includes('集'));
    assert.strictEqual(core.episodeNumberFromLabel('1080P', 1), 1);
  });

  await it('显式集数标签保持原样', () => {
    assert.strictEqual(core.compactEpisodeLabel('第 1 集', 0), '第 1 集');
    assert.strictEqual(core.compactEpisodeLabel('第12集', 0), '第12集');
    assert.strictEqual(core.compactEpisodeLabel('第十二集', 0), '第十二集');
    assert.strictEqual(core.episodeNumberFromLabel('第 8 集', 1), 8);
    assert.strictEqual(core.episodeNumberFromLabel('第十二集', 1), 12);
  });

  await it('纯数字与空标签回退到集序号', () => {
    assert.strictEqual(core.compactEpisodeLabel('01', 0), '第 1 集');
    assert.strictEqual(core.compactEpisodeLabel('', 2), '第 3 集');
    assert.strictEqual(core.compactEpisodeLabel('HD', 4), 'HD');
    assert.strictEqual(core.episodeNumberFromLabel('', 6), 6);
    assert.strictEqual(core.episodeNumberFromLabel('1080P60', 2), 2);
    assert.strictEqual(core.looksLikeDefinitionLabel('第1080集'), false);
  });

  console.log('\n  ' + cases + '/3 项通过');
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
