'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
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

const root = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

(async () => {
  const core = await import(pathToFileURL(path.join(root, 'src', 'player-fullscreen-core.mjs')).href);

  await it('时间与进度换算', () => {
    assert.strictEqual(core.formatClock(0), '0:00');
    assert.strictEqual(core.formatClock(59.9), '0:59');
    assert.strictEqual(core.formatClock(61), '1:01');
    assert.strictEqual(core.formatClock(3661), '1:01:01');
    assert.strictEqual(core.formatClock(NaN), '0:00');
    assert.strictEqual(core.formatClock(-5), '0:00');
    assert.strictEqual(core.progressPercent(50, 100), 50);
    assert.strictEqual(core.progressPercent(120, 100), 100);
    assert.strictEqual(core.progressPercent(50, 0), 0);
    assert.strictEqual(core.progressPercent(NaN, 100), 0);
    assert.strictEqual(core.seekSeconds(500, 200), 100);
    assert.strictEqual(core.seekSeconds(0, 200), 0);
    assert.strictEqual(core.seekSeconds(1000, 200), 200);
    assert.strictEqual(core.seekSeconds(500, NaN), 0);
    assert.strictEqual(core.clamp(5, 0, 1), 1);
    assert.strictEqual(core.clamp('x', 0, 1), 0);
  });

  await it('自动隐藏条件：播放中才隐藏，暂停/拖动/菜单/悬停保持显示', () => {
    assert.strictEqual(core.FSB_HIDE_DELAY_MS, 2800);
    assert.strictEqual(core.shouldAutoHide({}), true);
    assert.strictEqual(core.shouldAutoHide({ paused: true }), false);
    assert.strictEqual(core.shouldAutoHide({ dragging: true }), false);
    assert.strictEqual(core.shouldAutoHide({ menuOpen: true }), false);
    assert.strictEqual(core.shouldAutoHide({ hovering: true }), false);
  });

  await it('全屏时接管原生控件：只创建一个进度条、单一定时器、原生控件关闭', () => {
    const source = read('src/player-fullscreen-bar.js');
    assert.ok(source.includes("stage.querySelector('#' + BAR_ID)"));
    assert.ok(source.includes('video.controls = false'));
    assert.ok(source.includes("window.setTimeout(() => {"));
    assert.ok(source.includes('FSB_IDLE_CLASS'));
    assert.ok(source.includes("fullscreenchange"));
    assert.ok(source.includes("data-fsb=\"seek\""));
    assert.ok(source.includes('requestAnimationFrame'));
    assert.ok(!source.match(/setInterval\(/), '不允许轮询重建进度条');
  });

  await it('全屏进度条样式与原生控件兜底', () => {
    const css = read('src/player-fullscreen-bar.css');
    assert.ok(css.includes('#cf-fullscreen-bar[hidden]'));
    assert.ok(css.includes('cf-fsb-idle'));
    assert.ok(css.includes('--cf-fsb-pct'));
    assert.ok(css.includes('::-webkit-media-controls-fullscreen-button'));
    assert.ok(css.includes('#playerStage.cf-fsb-active .cfpm-hotspot'));
  });

  await it('入口：播放器操作栏和初始化都挂上了全屏控制条', () => {
    const page = read('src/incremental-pages.js');
    assert.ok(page.includes("import { initPlayerFullscreenBar } from './player-fullscreen-bar.js';"));
    assert.ok(page.includes('initPlayerFullscreenBar();'));
    const renderer = read('src/renderer.js');
    assert.ok(renderer.includes("from './episode-label.mjs'"));
    assert.ok(!renderer.includes('function compactEpisodeLabel('), '渲染层不应再保留旧实现');
    const douban = read('src/douban-fallback.js');
    assert.ok(douban.includes('looksLikeDefinitionLabel'));
  });

  console.log('\n  ' + cases + '/5 项通过');
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
