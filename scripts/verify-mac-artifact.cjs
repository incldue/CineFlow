'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const releaseDir = path.join(root, 'release');

function run(command, args) {
  try {
    const out = execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    return { ok: true, out: String(out).trim() };
  } catch (error) {
    return { ok: false, out: String((error && (error.stdout || error.message)) || error).trim() };
  }
}

function findApp(dir) {
  const stack = [dir];
  while (stack.length) {
    const current = stack.pop();
    let entries = [];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory() && entry.name.endsWith('.app')) return full;
      if (entry.isDirectory()) stack.push(full);
    }
  }
  return '';
}

function main() {
  if (process.platform !== 'darwin') {
    console.log('[verify-mac] 当前不是 macOS，跳过（需在 mac 构建机上执行）');
    return;
  }
  const candidates = fs.existsSync(releaseDir) ? fs.readdirSync(releaseDir).filter((name) => /\.(dmg|zip)$/i.test(name)) : [];
  if (!candidates.length) {
    console.error('[verify-mac] release/ 下没有 dmg/zip 产物');
    process.exit(1);
  }
  const app = findApp(releaseDir) || findApp(path.join(releaseDir, 'mac'));
  if (!app) {
    console.error('[verify-mac] 未找到解包后的 .app，先执行 electron-builder --mac dir 再校验');
    process.exit(1);
  }
  const signature = run('codesign', ['--verify', '--deep', '--strict', '--verbose=2', app]);
  const identity = run('codesign', ['-dv', '--verbose=4', app]);
  const gatekeeper = run('spctl', ['-a', '-vvv', '--type', 'execute', app]);
  const stapled = run('xcrun', ['stapler', 'validate', app]);
  const lines = [
    ['签名校验', signature.ok, signature.out.split('\n').slice(-1)[0] || ''],
    ['签名主体', identity.ok, (identity.out.match(/Authority=([^\n]+)/) || [])[1] || 'ad-hoc 或未签名'],
    ['Gatekeeper', gatekeeper.ok, gatekeeper.out.split('\n').slice(-1)[0] || ''],
    ['公证票据', stapled.ok, stapled.out.split('\n').slice(-1)[0] || '']
  ];
  let failed = 0;
  for (const [label, ok, detail] of lines) {
    if (!ok) failed += 1;
    console.log((ok ? '✓ ' : '✗ ') + label + '  ' + String(detail).slice(0, 140));
  }
  console.log('[verify-mac] 产物: ' + candidates.join(', '));
  if (failed) {
    console.error('[verify-mac] 存在未通过项，分发前必须修复');
    process.exit(1);
  }
  console.log('[verify-mac] 全部通过');
}

main();
