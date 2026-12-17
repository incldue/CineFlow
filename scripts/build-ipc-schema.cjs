'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { buildSync } = require('esbuild');

const root = path.resolve(__dirname, '..');
const entry = path.join(root, 'shared', 'ipc-schema.ts');
const outfile = path.join(root, 'shared', 'ipc-schema.cjs');

function main() {
  if (!fs.existsSync(entry)) {
    console.error('[ipc-schema] 缺少 shared/ipc-schema.ts');
    process.exit(1);
  }
  buildSync({
    entryPoints: [entry],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    external: ['zod'],
    logLevel: 'warning'
  });
  const size = fs.statSync(outfile).size;
  console.log('[ipc-schema] 已生成 shared/ipc-schema.cjs (' + Math.round(size / 1024) + 'KB)');
}

main();
