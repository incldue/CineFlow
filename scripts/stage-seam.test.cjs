'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const base = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(base, 'src', 'stage-seam.js'), 'utf8');

let passed = 0;

assert.ok(src.includes('export function initStageSeam'), '必须导出 initStageSeam');
assert.ok(src.includes('--cf3-seam-top'), '必须用 CSS 变量承载对齐值');
assert.ok(src.includes('!important'), '必须用 !important 压过基线内联 style.top');
assert.ok(src.includes('html[') && src.includes('data-cf-seam'), '覆盖必须带属性开关，未测量时不得生效');
passed += 1;
console.log('✓ 覆盖方式正确（变量 + !important + 属性开关）');

assert.ok(src.includes('offsetParent'), '必须从定位父级的内边盒顶边反推，不能读舞台自身 top');
assert.ok(src.includes('borderTopWidth'), '必须扣掉父级上边框');
assert.ok(src.includes('scrollTop'), '必须考虑父级滚动偏移');
passed += 1;
console.log('✓ 采用绝对量法，无自引用');

assert.ok(!/observer\.observe\(document\.documentElement/.test(src.replace(/\/\*[\s\S]*?\*\//g, '')), '不能观察 documentElement 的 style（会与自身写入形成闭环）');
assert.ok(src.includes('lastRun'), '必须有去抖');
assert.ok(src.includes('MIN_GAP_PX') || src.includes('Math.abs(current - rounded) < 0.05'), '必须在对齐后停止写入');
passed += 1;
console.log('✓ 无闭环、有去抖、对齐后不再写');

assert.ok(src.includes('MAX_SANE_TOP'), '必须有合理性上限，量到异常值时退回基线');
assert.ok(src.includes('display') || src.includes('height < 1'), '必须跳过不可见状态（灵动岛模式）');
assert.ok(src.includes('ResizeObserver'), '顶栏尺寸变化必须能重测');
assert.ok(src.includes('try {') && src.includes('catch'), '必须整体可失败');
passed += 1;
console.log('✓ 有合理性护栏、不可见跳过、可整体失败');

const boot = fs.readFileSync(path.join(base, 'src', 'incremental-pages.js'), 'utf8');
assert.ok(boot.includes('initStageSeam'), '必须在增量入口装配');
assert.ok(boot.indexOf('initStageSeam()') > boot.indexOf('initSessionHygiene()'), '装配顺序：先保活后对齐');
passed += 1;
console.log('✓ 已装配到增量入口');

console.log(passed + ' 个用例通过');
