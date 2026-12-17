'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const file = path.join(root, '.github', 'workflows', 'build-mac.yml');
const source = fs.readFileSync(file, 'utf8');

let yaml = null;
try { yaml = require('js-yaml'); } catch {  }
const doc = yaml ? yaml.load(source) : null;

let pass = 0;
function ok(name, fn) {
  fn();
  pass += 1;
  console.log('  ✓ ' + name);
}

ok('工作流 YAML 可解析，仍只有 build-mac 一个作业（与 PR #4 一致）', () => {
  assert.ok(doc, '缺少 js-yaml，无法解析');
  assert.deepStrictEqual(Object.keys(doc.jobs), ['build-mac']);
});

ok('运行器保持 macos-latest（PR #4 原样）', () => {
  assert.strictEqual(doc.jobs['build-mac']['runs-on'], 'macos-latest');
});

ok('触发方式：workflow_dispatch + v* / V* tag（V4.0.3 这类大写 tag 也要触发）', () => {
  assert.ok(doc.on && doc.on.workflow_dispatch !== undefined);
  assert.deepStrictEqual(doc.on.push.tags, ['v*', 'V*']);
});

ok('手动运行可以指定 release_tag 并上传到已有 Release', () => {
  const inputs = doc.on.workflow_dispatch.inputs || {};
  assert.ok(inputs.release_tag, '缺少 release_tag 输入');
  const release = doc.jobs['build-mac'].steps.find((s) => String(s.uses || '').includes('action-gh-release'));
  assert.ok(release, '缺少 Release 发布步骤');
  assert.strictEqual(release.if, "startsWith(github.ref, 'refs/tags/') || inputs.release_tag != ''");
  assert.strictEqual(release.with.tag_name, '${{ inputs.release_tag || github.ref_name }}');
});

ok('CI 不做签名/公证（CSC_IDENTITY_AUTO_DISCOVERY=false）', () => {
  const build = doc.jobs['build-mac'].steps.find((s) => s.name.startsWith('Build macOS app'));
  assert.ok(build, '缺少 macOS 打包步骤');
  assert.strictEqual(build.env.CSC_IDENTITY_AUTO_DISCOVERY, 'false');
  assert.ok(build.run.includes('electron-builder --mac --publish never'));
});

ok('产物上传与 Release 发布：tag 或指定 release_tag 才发布', () => {
  const steps = doc.jobs['build-mac'].steps;
  const upload = steps.find((s) => s.uses === 'actions/upload-artifact@v4');
  assert.ok(upload);
  assert.strictEqual(upload.with.name, 'CineFlow-mac');
  const release = steps.find((s) => s.uses === 'softprops/action-gh-release@v2');
  assert.ok(release);
  assert.strictEqual(release.if, "startsWith(github.ref, 'refs/tags/') || inputs.release_tag != ''");
});

ok('构建链路完整：checkout → node → npm ci → build → package', () => {
  const steps = doc.jobs['build-mac'].steps.map((s) => s.name);
  for (const name of ['Checkout', 'Setup Node.js', 'Install dependencies', 'Build renderer']) {
    assert.ok(steps.includes(name), '缺少步骤：' + name);
  }
});

ok('package.json 的 mac 块与 PR #4 一致', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const expected = {
    icon: 'build/icon.icns',
    category: 'public.app-category.entertainment',
    hardenedRuntime: false,
    gatekeeperAssess: false,
    target: [
      { target: 'dmg', arch: ['arm64', 'x64'] },
      { target: 'zip', arch: ['arm64', 'x64'] }
    ],
    artifactName: 'CineFlow-${version}-${arch}.${ext}'
  };
  assert.deepStrictEqual(pkg.build.mac, expected);
  assert.deepStrictEqual(pkg.build.dmg, { window: { width: 540, height: 380 } });
  assert.strictEqual(pkg.build.afterPack, undefined, 'afterPack 不在 PR #4 里');
  assert.strictEqual(pkg.scripts['verify:mac'], undefined, 'verify:mac 不在 PR #4 里');
  assert.strictEqual(pkg.scripts['build:mac'], 'npm run build && electron-builder --mac --publish never');
});

ok('mac 签名链产物已移除（entitlements / after-pack / verify 脚本）', () => {
  for (const rel of ['build/entitlements.mac.plist', 'scripts/mac-after-pack.cjs', 'scripts/verify-mac-artifact.cjs']) {
    assert.ok(!fs.existsSync(path.join(root, rel)), '仍存在：' + rel);
  }
});

ok('index.html 的自定义源占位符与 PR #4 一致（含 TVBox 配置）', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.ok(html.includes('支持 TVBox 配置 / JSON 数组、单行 name|api|modes|note，或直接粘贴配置 URL'));
});

ok('没有引入 preflight / 自托管分支等 PR 之外的结构', () => {
  assert.ok(!source.includes('preflight'));
  assert.ok(!source.includes('self-hosted'));
  assert.ok(!source.includes('timeout-minutes'));
});

console.log('mac-workflow: ' + pass + ' 个用例通过');
