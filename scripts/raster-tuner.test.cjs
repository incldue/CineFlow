'use strict';

const assert = require('node:assert');
const path = require('node:path');
const { createRasterTuner } = require('../electron/raster-tuner.cjs');

function makeWin(probeResult) {
  const state = { css: [], js: [], loadHandler: null };
  const wc = {
    isLoading: () => false,
    once: (evt, fn) => { state.loadHandler = fn; },
    on: (evt, fn) => { state.loadHandler = fn; },
    insertCSS: (css) => { state.css.push(css); return Promise.resolve('k'); },
    executeJavaScript: (code) => {
      state.js.push(code);
      if (code === createRasterTuner({})._detect) return Promise.resolve(probeResult);
      return Promise.resolve(true);
    },
  };
  return { state, win: { webContents: wc } };
}

let passed = 0;
const wait = () => new Promise((r) => setTimeout(r, 60));

(async () => {
  const soft = makeWin({ software: true, renderer: 'SwiftShader Device', dpr: 1.75 });
  createRasterTuner({ log: () => {} }).attach(soft.win);
  await wait();

  const payload = soft.state.js.find((code) => code.includes('cf-raster-degrade')) || '';
  assert.ok(payload.length > 0, '必须通过 script 注入降载样式表');
  assert.ok(payload.includes('backdrop-filter: none'), '必须摘掉 backdrop-filter');
  assert.ok(payload.includes('box-shadow: none'), '必须压掉模糊投影（实测方向键 176ms → 77ms）');
  assert.ok(payload.includes('radial-gradient'), '光斑必须换成径向渐变，不能留 blur 滤镜');
  assert.ok(!payload.includes('html.cf-sw-rast .movie-card'), '注入的 CSS 不应再带类名前缀');
  assert.ok(soft.state.js.some((code) => code.includes('cf-sw-rast')));
  passed += 1;
  console.log('✓ 软件光栅时注入降载样式表并挂类');

  const gpu = makeWin({ software: false, renderer: 'NVIDIA GeForce', dpr: 1 });
  createRasterTuner({ log: () => {} }).attach(gpu.win);
  await wait();
  assert.strictEqual(gpu.state.css.length, 0);
  assert.strictEqual(gpu.state.js.filter((code) => code.includes('cf-raster-degrade')).length, 0);
  assert.strictEqual(gpu.state.js.filter((code) => code.includes('cf-sw-rast')).length, 0);
  passed += 1;
  console.log('✓ 硬件加速时完全不介入');

  const tuner = createRasterTuner({ log: () => {} });
  const w = makeWin({ software: true, renderer: 'SwiftShader', dpr: 1 });
  tuner.attach(w.win);
  tuner.attach(w.win);
  await wait();
  assert.strictEqual(w.state.js.filter((code) => code.includes('cf-raster-degrade')).length, 1);
  passed += 1;
  console.log('✓ 同一窗口只挂一次');

  assert.ok(tuner._css.includes('html.cf-sw-rast img'));
  assert.ok(tuner._detect.includes('webgl'));
  passed += 1;
  console.log('✓ CSS 与探测脚本内容正确');

    console.log(passed + ' 个用例通过');
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
