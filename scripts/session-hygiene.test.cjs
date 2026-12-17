'use strict';

const assert = require('node:assert');
const path = require('node:path');

let passed = 0;
const base = path.join(__dirname, '..');

(async () => {

  const src = require('node:fs').readFileSync(path.join(base, 'src', 'session-hygiene.js'), 'utf8');
  assert.ok(src.includes('export function initSessionHygiene'), '必须导出 initSessionHygiene');
  assert.ok(src.includes('cf-adaptive-lite'), '自适应降级类必须存在');
  assert.ok(src.includes('cf33-dormant'), '必须复用休眠类做图片回收');
  assert.ok(src.includes('data-cf-stash'), '休眠页图片必须可还原（stash 属性）');
  assert.ok(src.includes('#playerModal'), '播放器资源归还要认播放器面板');
  assert.ok(src.includes('__cf68HygieneForce'), '必须给主进程留强制回收入口');
  passed += 1;
  console.log('✓ 渲染层保活模块结构正确');

  assert.ok(src.includes('warmingUp'), '必须有启动期豁免');
  assert.ok(src.includes('splash-active'), '启动期判定要认 splash-active');
  passed += 1;
  console.log('✓ 启动期豁免存在');

  assert.ok(src.includes('LITE_EXIT_STREAK'), '必须能自动解除降级');
  assert.ok(src.includes('DENSITY_WINDOW_MS'), '必须有密度门槛，避免零散长任务永久降级');
  passed += 1;
  console.log('✓ 降级可恢复且带密度门槛');

  const { createMemoryGovernor } = require(path.join(base, 'electron', 'memory-governor.cjs'));
  assert.strictEqual(typeof createMemoryGovernor, 'function');
  const gov = createMemoryGovernor({ log: () => {} });
  assert.strictEqual(typeof gov.start, 'function');
  assert.ok(gov.stats && typeof gov.stats.samples === 'number');
  assert.strictEqual(gov.level, 'ok');
  process.env.CINEFLOW_MEMORY_GOVERNOR = '0';
  assert.strictEqual(createMemoryGovernor({ log: () => {} }).start({}, null), false);
  delete process.env.CINEFLOW_MEMORY_GOVERNOR;
  passed += 1;
  console.log('✓ 内存总督可创建、可被环境变量关闭');

  const govSrc = require('node:fs').readFileSync(path.join(base, 'electron', 'memory-governor.cjs'), 'utf8');
  assert.ok(govSrc.includes('700 * 1024 * 1024'), 'warn 阈值应为 700MB');
  assert.ok(govSrc.includes('1100 * 1024 * 1024'), 'critical 阈值应为 1100MB');
  assert.ok(govSrc.includes('SAMPLE_MS = 20000'), '采样间隔应为 20s');
  assert.ok(govSrc.includes('hiddenEverywhere'), '清缓存必须在没人看的时候');
  passed += 1;
  console.log('✓ 内存分级阈值与守护条件正确');

  const boot = require('node:fs').readFileSync(path.join(base, 'electron', 'bootstrap.cjs'), 'utf8');
  assert.ok(boot.includes('memory-governor.cjs'), 'bootstrap 必须装配内存总督');
  assert.ok(boot.includes('governor.start'), 'bootstrap 必须启动总督');
  const idxReady = boot.indexOf('governor.start');
  assert.ok(idxReady > 0, '启动点必须存在');
  passed += 1;
  console.log('✓ bootstrap 装配内存总督');

  console.log(passed + ' 个用例通过');
})().catch((error) => {
  console.error('FAIL', error && error.message);
  process.exit(1);
});
