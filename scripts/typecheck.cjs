'use strict';

const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const tsc = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc');
const result = spawnSync(process.execPath, [tsc, '-p', path.join(root, 'tsconfig.json')], {
  cwd: root,
  encoding: 'utf8'
});
const output = (result.stdout || '') + (result.stderr || '');
process.stdout.write(output.trim() ? output.trim() + '\n' : '');
if (result.status !== 0) {
  console.error('[typecheck] TypeScript 检查未通过');
  process.exit(result.status || 1);
}
console.log('[typecheck] 全部类型检查通过');
