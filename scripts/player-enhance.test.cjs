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

function memoryStorage() {
  const store = new Map();
  return {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => { store.set(key, String(value)); },
    removeItem: (key) => { store.delete(key); }
  };
}

(async () => {
  const core = await import(pathToFileURL(path.join(__dirname, '..', 'src', 'player-enhance-core.mjs')).href);

  await it('三档滤镜常量与 libvio 数值完全一致', () => {
    assert.deepStrictEqual(core.MODES, ['off', 'hd', 'vivid']);
    assert.deepStrictEqual(core.ENHANCE_FILTERS.hd.kernel, [0, -0.18, 0, -0.18, 1.72, -0.18, 0, -0.18, 0]);
    assert.deepStrictEqual(core.ENHANCE_FILTERS.vivid.kernel, [0, -0.32, 0, -0.32, 2.28, -0.32, 0, -0.32, 0]);
    assert.strictEqual(core.ENHANCE_FILTERS.off.kernel, null);
    assert.strictEqual(core.ENHANCE_FILTERS.hd.css, 'contrast(1.04) saturate(1.06)');
    assert.strictEqual(core.ENHANCE_FILTERS.vivid.css, 'contrast(1.07) saturate(1.11)');
    assert.strictEqual(core.ENHANCE_FILTERS.hd.fallbackCss, 'contrast(1.05) saturate(1.07) brightness(1.01)');
    assert.strictEqual(core.ENHANCE_FILTERS.vivid.fallbackCss, 'contrast(1.09) saturate(1.13) brightness(1.02)');
  });

  await it('持久化：默认原画，非法值回落 off', () => {
    const storage = memoryStorage();
    assert.strictEqual(core.readMode(storage), 'off');
    core.writeMode(storage, 'vivid');
    assert.strictEqual(core.readMode(storage), 'vivid');
    storage.setItem(core.STORAGE_KEY, 'ultra');
    assert.strictEqual(core.readMode(storage), 'off');
    storage.setItem(core.STORAGE_KEY, '');
    assert.strictEqual(core.readMode(storage), 'off');
    assert.strictEqual(core.normalizeMode(undefined), 'off');
    assert.strictEqual(core.normalizeMode(42), 'off');
  });

  await it('循环顺序：off → hd → vivid → off', () => {
    assert.strictEqual(core.nextMode('off'), 'hd');
    assert.strictEqual(core.nextMode('hd'), 'vivid');
    assert.strictEqual(core.nextMode('vivid'), 'off');
    assert.strictEqual(core.nextMode('bogus'), 'hd');
  });

  await it('SVG 卷积核与唯一 ID 注入，包含两档滤镜', () => {
    const markup = core.buildSvgFilterMarkup();
    assert.ok(markup.includes('id="cf-player-enhance-hd"'));
    assert.ok(markup.includes('id="cf-player-enhance-vivid"'));
    assert.ok(markup.includes('kernelMatrix="0 -0.18 0 -0.18 1.72 -0.18 0 -0.18 0"'));
    assert.ok(markup.includes('kernelMatrix="0 -0.32 0 -0.32 2.28 -0.32 0 -0.32 0"'));
    assert.ok(markup.includes('feConvolveMatrix'));
  });

  await it('CSS 滤镜串带 SVG 引用，降级走纯 CSS', () => {
    assert.strictEqual(core.cssFilterFor('off'), 'none');
    assert.strictEqual(core.cssFilterFor('hd', true), 'contrast(1.04) saturate(1.06) url(#cf-player-enhance-hd)');
    assert.strictEqual(core.cssFilterFor('vivid', true), 'contrast(1.07) saturate(1.11) url(#cf-player-enhance-vivid)');
    assert.strictEqual(core.cssFilterFor('hd', false), 'contrast(1.05) saturate(1.07) brightness(1.01)');
    assert.strictEqual(core.cssFilterFor('vivid', false), 'contrast(1.09) saturate(1.13) brightness(1.02)');
  });

  await it('新增 CSS 独立加载，且只作用于 #resourcePlayer', () => {
    const root = path.join(__dirname, '..');
    const js = fs.readFileSync(path.join(root, 'src', 'player-enhance.js'), 'utf8');
    const css = fs.readFileSync(path.join(root, 'src', 'player-enhance.css'), 'utf8');
    assert.ok(js.startsWith("import './player-enhance.css';"));
    assert.ok(css.includes('#resourcePlayer.cf-pe-hd'));
    assert.ok(css.includes('#resourcePlayer.cf-pe-vivid'));
    assert.ok(css.includes('#resourcePlayer.cf-pe-hd-fallback'));
    assert.ok(!/#resourcePlayer\s*\{[^}]*filter/i.test(css), '基础类不能动原播放器');
    assert.ok(css.includes('.cf-pe-group'));
    assert.ok(css.includes('.cf-pe-btn'));
    assert.ok(css.includes('aria-pressed'));
  });

  await it('#playerStage 内注入 SVG，不替换原生 video，不新增 artplayer 依赖', () => {
    const root = path.join(__dirname, '..');
    const js = fs.readFileSync(path.join(root, 'src', 'player-enhance.js'), 'utf8');
    const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    assert.ok(js.includes("querySelector('#playerStage')"));
    assert.ok(js.includes('stage.insertBefore'));
    assert.ok(html.includes('<video id="resourcePlayer"'));
    assert.ok(html.includes('<div id="playerStage"'));
    assert.ok(!JSON.stringify(pkg.dependencies || {}).includes('artplayer'));
    assert.ok(!JSON.stringify(pkg.devDependencies || {}).includes('artplayer'));
  });

  await it('菜单项“画质增强”显示当前模式并循环切换', () => {
    const root = path.join(__dirname, '..');
    const menu = fs.readFileSync(path.join(root, 'src', 'cfplayer-more.js'), 'utf8');
    const pages = fs.readFileSync(path.join(root, 'src', 'incremental-pages.js'), 'utf8');
    assert.ok(menu.includes("item('画质增强', getPlayerEnhanceLabel()"));
    assert.ok(menu.includes('cyclePlayerEnhanceMode()'));
    assert.ok(pages.includes('initPlayerEnhance'));
  });

  await it('按钮使用 aria-pressed 三态且不新增全局快捷键', () => {
    const root = path.join(__dirname, '..');
    const js = fs.readFileSync(path.join(root, 'src', 'player-enhance.js'), 'utf8');
    assert.ok(js.includes("setAttribute('aria-pressed'"));
    assert.ok(js.includes("for (const mode of MODES)"));
    assert.ok(!/addEventListener\('keydown'/.test(js));
  });

  console.log('player-enhance: ' + cases + ' 个用例通过');
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
