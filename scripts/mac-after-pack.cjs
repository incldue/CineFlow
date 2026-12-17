'use strict';

const path = require('node:path');
const { execFileSync } = require('node:child_process');

function run(command, args) {
  return execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function hasDeveloperIdentity() {
  return Boolean(process.env.CSC_LINK || process.env.CSC_NAME || process.env.CSC_KEY_PASSWORD);
}

module.exports = async function macAfterPack(context) {
  if (context.electronPlatformName !== 'darwin') return;
  const productName = context.packager.appInfo.productFilename;
  const appPath = path.join(context.appOutDir, productName + '.app');

  if (hasDeveloperIdentity()) {
    const verify = run('codesign', ['--verify', '--deep', '--strict', appPath]);
    console.log('[mac-after-pack] Developer ID 签名已生效', verify || 'ok');
    return;
  }

  console.log('[mac-after-pack] 未配置开发者证书，执行 ad-hoc 签名（避免 arm64 报“文件已损坏”）');
  run('codesign', ['--force', '--deep', '--sign', '-', appPath]);
  const info = run('codesign', ['--verify', '--deep', '--strict', '--verbose=2', appPath]);
  console.log('[mac-after-pack] ad-hoc 签名校验通过', info || 'ok');
};
