'use strict';

const assert = require('node:assert');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

let passed = 0;
function t(name, fn) {
  try {
    fn();
    passed += 1;
    console.log('  ok - ' + name);
  } catch (error) {
    console.error('  FAIL - ' + name);
    console.error(error && error.stack || error);
    process.exitCode = 1;
  }
}

(async () => {
  const mod = await import(pathToFileURL(path.join(__dirname, '..', 'src', 'cfsub-model.js')).href);

  t('默认值: 字号 1.15 / 锁一行 / 底部 9%', () => {
    const s = mod.clampSettings({});
    assert.strictEqual(s.size, mod.DEFAULTS.size);
    assert.strictEqual(s.oneLine, true);
    assert.strictEqual(s.bottom, 9);
  });

  t('越界值被夹住: 字号 0.1 -> 0.75, 5 -> 2.4, 透明度 300 -> 100, 位置 0 -> 2', () => {
    const s = mod.clampSettings({ size: 0.1, bgOpacity: 300, bottom: 0 });
    assert.strictEqual(s.size, 0.75);
    assert.strictEqual(s.bgOpacity, 100);
    assert.strictEqual(s.bottom, 2);
    assert.strictEqual(mod.clampSettings({ size: 5 }).size, 2.4);
  });

  t('非法枚举回落默认: font/stroke/bg/color', () => {
    const s = mod.clampSettings({ font: 'comic', stroke: 'x', bg: 'y', color: 'red' });
    assert.strictEqual(s.font, mod.DEFAULTS.font);
    assert.strictEqual(s.stroke, mod.DEFAULTS.stroke);
    assert.strictEqual(s.bg, mod.DEFAULTS.bg);
    assert.strictEqual(s.color, mod.DEFAULTS.color);
  });

  t('cssVars: 字号/字体/颜色/单行变量齐全', () => {
    const vars = mod.cssVars({ size: 1.5, font: 'song', color: '#9ad8ff', oneLine: true, bg: 'solid', bgOpacity: 60 });
    assert.strictEqual(vars['--cfsub-size'], '1.5');
    assert.ok(vars['--cfsub-font'].includes('SimSun'));
    assert.strictEqual(vars['--cfsub-color'], '#9ad8ff');
    assert.strictEqual(vars['--cfsub-wrap'], 'nowrap');
    assert.strictEqual(vars['--cfsub-bg'], 'rgba(0, 0, 0, 0.60)');
  });

  t('cssVars: 允许换行 -> pre-wrap; 无背景 -> transparent', () => {
    const vars = mod.cssVars({ oneLine: false, bg: 'none' });
    assert.strictEqual(vars['--cfsub-wrap'], 'pre-wrap');
    assert.strictEqual(vars['--cfsub-bg'], 'transparent');
  });

  t('描边: 无 -> none; 描边 -> 四向偏移; 描边+阴影 -> 同时存在', () => {
    assert.strictEqual(mod.cssVars({ stroke: 'none' })['--cfsub-shadow'], 'none');
    const stroke = mod.cssVars({ stroke: 'stroke' })['--cfsub-shadow'];
    assert.ok(stroke.includes('0 1px 0 #000') && stroke.includes('-1px 0 0 #000'));
    const both = mod.cssVars({ stroke: 'both' })['--cfsub-shadow'];
    assert.ok(both.includes('0 2px 6px') && both.includes('0 -1px 0 #000'));
  });

  t('fitScale: 不超宽保持 1, 超宽按比例缩, 最低 0.5', () => {
    assert.strictEqual(mod.fitScale(400, 800), 1);
    assert.strictEqual(mod.fitScale(0, 800), 1);
    assert.strictEqual(mod.fitScale(1000, 500), 0.5);
    assert.ok(Math.abs(mod.fitScale(1000, 900) - 0.882) < 0.002);
    assert.ok(mod.fitScale(1600, 500) >= 0.5);
  });

  t('fitScale: 一行约束示例（1280 宽画面 86% 可用, 30 字 44px）', () => {
    const avail = 1280 * 0.86 - 24;
    const wide = 30 * 44;
    const scale = mod.fitScale(wide, avail);
    assert.ok(scale < 1 && scale >= 0.5, '应缩小到一行 ' + scale);
    assert.ok(wide * scale <= avail, '缩小后应落在可用宽度内');
  });

  t('stepSize: 档位跳跃与边界', () => {
    assert.strictEqual(mod.stepSize(1.15, 1), 1.3);
    assert.strictEqual(mod.stepSize(1.15, -1), 1);
    assert.strictEqual(mod.stepSize(2.2, 1), 2);
    assert.strictEqual(mod.stepSize(0.5, -1), 0.9);
  });

  t('读写: 坏 JSON / 无 storage / 抛异常都不崩', () => {
    const memory = new Map();
    const fake = {
      getItem: (k) => (memory.has(k) ? memory.get(k) : null),
      setItem: (k, v) => memory.set(k, v)
    };
    assert.strictEqual(mod.writeSettings(fake, { size: 1.3 }), true);
    assert.strictEqual(mod.readSettings(fake).size, 1.3);
    memory.set(mod.STORAGE_KEY, '{broken');
    assert.strictEqual(mod.readSettings(fake).size, mod.DEFAULTS.size);
    assert.strictEqual(mod.readSettings(null).oneLine, true);
    const denied = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } };
    assert.strictEqual(mod.writeSettings(denied, { size: 2 }), false);
    assert.strictEqual(mod.readSettings(denied).size, mod.DEFAULTS.size);
  });

  console.log('\n' + passed + ' 个用例通过');
})();
