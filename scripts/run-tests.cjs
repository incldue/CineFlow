'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const dir = __dirname;
const testFiles = fs.readdirSync(dir)
  .filter((name) => name.endsWith('.test.cjs'))
  .sort();

let failed = 0;
const results = [];

for (const name of testFiles) {
  const startedAt = Date.now();
  const result = spawnSync(process.execPath, [path.join(dir, name)], { encoding: 'utf8', timeout: 120000 });
  const ok = result.status === 0;
  if (!ok) failed += 1;
  results.push({ name, ok, ms: Date.now() - startedAt });
  const lastLine = (result.stdout || '').trim().split(/\r?\n/).filter(Boolean).pop() || '';
  console.log(`${ok ? '✓' : '✗'} ${name} (${result.status === null ? '超时' : result.status === 0 ? '通过' : `退出码 ${result.status}`}) ${lastLine.includes('个用例') ? '· ' + lastLine.trim() : ''}`);
  if (!ok) {
    const output = `${result.stdout || ''}\n${result.stderr || ''}`;
    const failLines = output.split(/\r?\n/).filter((line) => /FAIL|Error/i.test(line)).slice(0, 8);
    for (const line of failLines) console.log('   ' + line.trim().slice(0, 160));
  }
}

console.log(`\n${results.filter((r) => r.ok).length}/${results.length} 个测试文件通过`);
process.exitCode = failed ? 1 : 0;
