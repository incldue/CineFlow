'use strict';

const fs = require('node:fs');

for (const name of ['CineFlow 3.4.8.exe', 'CineFlow-3.4.8-Setup.exe', 'CineFlow-3.4.8-win-x64-portable.zip']) {
  const p = 'release/' + name;
  if (!fs.existsSync(p)) { console.log('(缺)' + name); continue; }
  const st = fs.statSync(p);
  console.log(name, Math.round(st.size / 1024 / 1024 * 10) / 10 + 'MB', st.mtime.toISOString().slice(0, 16).replace('T', ' '));
}

const ASAR = 'release/win-unpacked/resources/app.asar';
const st = fs.statSync(ASAR);
console.log('win-unpacked/app.asar', Math.round(st.size / 1024 / 1024 * 10) / 10 + 'MB', st.mtime.toISOString().slice(0, 16).replace('T', ' '), '\n');

const fd = fs.openSync(ASAR, 'r');
const sizeBuf = Buffer.alloc(16);
fs.readSync(fd, sizeBuf, 0, 16, 0);

const headerSize = sizeBuf.readUInt32LE(4);
const headerBuf = Buffer.alloc(sizeBuf.readUInt32LE(12));
fs.readSync(fd, headerBuf, 0, headerBuf.length, 16);
const header = JSON.parse(headerBuf.toString('utf8'));
const baseOffset = 8 + headerSize;

function listFiles(node, prefix = '') {
  const out = [];
  for (const [name, child] of Object.entries(node.files || {})) {
    const rel = prefix ? `${prefix}/${name}` : name;
    if (child.files) out.push(...listFiles(child, rel));
    else out.push({ rel, offset: child.offset, size: child.size });
  }
  return out;
}

const all = listFiles(header);
const electronFiles = all.filter((f) => f.rel.startsWith('electron/')).map((f) => f.rel);
console.log('-- asar electron/ 关键文件 --');
console.log(electronFiles.filter((f) => /bootstrap|source-compat|source-engine|rec-inject|rec-preload|recommender|main\.cjs|preload\.cjs|builtin|settings-guard|tmdb-resilience|segment-cache|cache-layer|telemetry|service-registry|ipc-contract|source-provider|resolver-v2|premium-ui|smart-doh/.test(f)).join('\n'));

const cache = new Map();
function readAsarFile(rel) {
  if (cache.has(rel)) return cache.get(rel);
  const entry = all.find((f) => f.rel === rel);
  if (!entry) throw new Error('asar 内不存在: ' + rel);
  const buf = Buffer.alloc(entry.size);
  fs.readSync(fd, buf, 0, entry.size, baseOffset + Number(entry.offset));
  const text = buf.toString('utf8');
  cache.set(rel, text);
  return text;
}

const bootstrap = readAsarFile('electron/bootstrap.cjs');
const compatIn = readAsarFile('electron/source-compat.cjs');
const engineIn = readAsarFile('electron/source-engine.cjs');
const injectIn = readAsarFile('electron/rec-inject.js');
const mainIn = readAsarFile('electron/main.cjs');
const preloadIn = readAsarFile('electron/preload.cjs');

const checks = [
  ['asar 内有 source-compat.cjs（导入v2+fetch兼容层）', compatIn.includes('installSourceCompat') && compatIn.includes('hostHeaders')],
  ['asar 内有 source-engine.cjs（聚合引擎）', engineIn.includes('installSourceEngine') && engineIn.includes('PER_SOURCE_BUDGET_MS = 5000')],
  ['bootstrap 已接线 compat', bootstrap.includes("require('./source-compat.cjs')")],
  ['bootstrap 已接线 engine', bootstrap.includes("require('./source-engine.cjs')")],
  ['rec-inject 含起播预热扩展', injectIn.includes('__cfPrewarmV2') && injectIn.includes('起播预热扩展')],
  ['main.cjs 未接兼容层（零触碰）', !mainIn.includes('source-compat') && !mainIn.includes('source-engine')],
  ['main.cjs 无内置密钥残留', !mainIn.includes('builtin-credential')],
  ['preload 完好（tmdbAuth 桥在）', preloadIn.includes('tmdbAuth:start')],
  ['架构基建：settings 备份（只备份不找回）在包内', all.find((f) => f.rel === 'electron/settings-guard.cjs') && readAsarFile('electron/settings-guard.cjs').includes('backupSettings')],
  ['架构基建：TMDB 韧性层（被动模式）在包内', all.find((f) => f.rel === 'electron/tmdb-resilience.cjs') && readAsarFile('electron/tmdb-resilience.cjs').includes('被动模式')],
  ['架构基建：分片磁盘缓存在包内', all.find((f) => f.rel === 'electron/segment-cache.cjs') && readAsarFile('electron/segment-cache.cjs').includes('cf9-seg-cache')],
  ['体验层 premium-ui 在包内', readAsarFile('electron/premium-ui.js').includes('__cfPremiumV1')],
  ['Smart DoH 中继在包内且接线上游链', readAsarFile('electron/smart-doh.cjs').includes('edge.1molchuan.top') && readAsarFile('electron/smart-doh.cjs').includes('dns.alidns.com')],
  ['bootstrap 在 require main.cjs 前注入 Smart DoH env', (() => { const stripped = bootstrap.split(/\r?\n/).filter((line) => !/^\s*\/\//.test(line)).join('\n'); const i = stripped.indexOf("require('./smart-doh.cjs')"); const m = stripped.indexOf("require('./main.cjs')"); return i > -1 && m > i; })()],
  ['compat 层 http-only 自适应回退在包内', compatIn.includes('HTTP_ONLY_HINT_HOSTS') && compatIn.includes('cj.rycjapi.com')]
];
fs.closeSync(fd);
let failed = 0;
for (const [label, ok] of checks) {
  console.log((ok ? '  ok - ' : '  FAIL - ') + label);
  if (!ok) failed += 1;
}
console.log(`\n${checks.length - failed}/${checks.length} 通过`);
process.exitCode = failed ? 1 : 0;
