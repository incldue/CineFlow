'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const stylesDir = path.join(root, 'src', 'styles');
const original = fs.readFileSync(path.join(root, 'src', 'styles.css'), 'utf8');
const manifest = ["01-foundation","02-titlebar-search","03-detail-shell","04-app-surface","05-home-rails","06-island-drag","07-detail-resources","08-library-sections","09-search-sources","10-posters-skeleton"];

let pass = 0;
function ok(name, fn) {
  fn();
  pass += 1;
  console.log('  ✓ ' + name);
}

const read = (name) => fs.readFileSync(path.join(stylesDir, name + '.css'), 'utf8');

ok('模块数量与命名受控', () => {
  const files = fs.readdirSync(stylesDir).filter((f) => f.endsWith('.css') && f !== 'index.css').sort();
  assert.deepEqual(files.map((f) => f.replace(/\.css$/, '')), manifest);
});

ok('按序拼接与原 styles.css 逐字节一致', () => {
  const joined = manifest.map(read).join('');
  assert.equal(joined.length, original.length, '拼接长度必须与原文件一致');
  assert.equal(joined, original);
});

ok('清单按原文顺序导入', () => {
  const index = fs.readFileSync(path.join(stylesDir, 'index.css'), 'utf8');
  const imports = [...index.matchAll(/@import '(\.\/[^']+\.css)';/g)].map((m) => m[1]);
  assert.deepEqual(imports, manifest.map((name) => './' + name + '.css'));
});

ok('渲染入口只引清单，不再直接引整份样式', () => {
  const renderer = fs.readFileSync(path.join(root, 'src', 'renderer.js'), 'utf8');
  assert.ok(renderer.includes("import './styles/index.css';"));
  assert.ok(!renderer.includes("import './styles.css';"));
});

ok('每个模块单独可解析（花括号配平）', () => {
  for (const name of manifest) {
    const text = read(name);
    const open = (text.match(/\{/g) || []).length;
    const close = (text.match(/\}/g) || []).length;
    assert.equal(open, close, name + ' 花括号不配平');
  }
});

console.log('styles-split: ' + pass + ' 个用例通过');
