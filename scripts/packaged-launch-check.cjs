'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const EXE = path.join(__dirname, '..', 'release', 'win-unpacked', 'CineFlow.exe');
const SETTINGS_FILE = path.join(process.env.APPDATA || '', 'CineFlow', 'settings.json');
const RUN_MS = 22000;

let backup = null;
let backupExisted = false;
function backupSettings() {
  try {
    backup = fs.readFileSync(SETTINGS_FILE, 'utf8');
    backupExisted = true;
  } catch { backupExisted = false; }
}
function restoreSettings() {
  try {
    if (backupExisted) fs.writeFileSync(SETTINGS_FILE, backup);
    else if (fs.existsSync(SETTINGS_FILE)) fs.unlinkSync(SETTINGS_FILE);
    console.log('[pack-smoke] settings.json 已恢复原状');
  } catch (error) { console.error('[pack-smoke] settings 恢复失败:', error.message); }
}

if (!fs.existsSync(EXE)) {
  console.error('[pack-smoke] 找不到 ' + EXE);
  process.exit(1);
}

backupSettings();
const child = spawn(EXE, ['--enable-logging'], { stdio: ['ignore', 'pipe', 'pipe'] });
let output = '';
child.stdout.on('data', (c) => { output += c.toString(); });
child.stderr.on('data', (c) => { output += c.toString(); });
console.log('[pack-smoke] 已拉起', EXE, 'pid=' + child.pid);

const kill = () => {
  try { child.kill(); } catch {  }
  setTimeout(() => {
    try { process.kill(child.pid, 'SIGKILL'); } catch {  }
  }, 1500).unref?.();
};

const timer = setTimeout(() => {
  kill();
  setTimeout(() => finish(), 800);
}, RUN_MS);
timer.unref?.();

let finished = false;
function finish() {
  if (finished) return;
  finished = true;
  clearTimeout(timer);
  restoreSettings();
  setTimeout(restoreSettings, 1200);

  const lines = output.split(/\r?\n/);
  const errors = lines.filter((l) => /装载失败|Uncaught|TypeError|ReferenceError|Cannot find module/i.test(l));
  const relayOk = /中继就绪 http:\/\/127\.0\.0\.1:\d+\/resolve/.test(output);
  const relayChain = /edge-smart-doh → alidns → arkdo/.test(output);
  const services = (lines.filter((l) => /服务就绪:/.test(l)).map((l) => (l.match(/服务就绪: (\S+)/) || [])[1])).filter(Boolean);
  const crashed = /A JavaScript error occurred|Fatal error/i.test(output);

  console.log('\n[pack-smoke] == 结果 ==');
  console.log('  Smart DoH 中继就绪:', relayOk ? 'ok' : 'FAIL');
  console.log('  上游链 edge→alidns→arkdo:', relayChain ? 'ok' : 'FAIL');
  console.log('  服务就绪:', services.length ? services.join(', ') : '(无)');
  console.log('  崩溃/异常栈:', errors.length ? errors.slice(0, 5).join(' | ') : '无');
  console.log('  致命错误:', crashed ? '有!' : '无');

  const failed = !relayOk || services.length < 6 || crashed || errors.length > 0;
  console.log('[pack-smoke]', failed ? '存在失败项' : '全部通过');
  process.exitCode = failed ? 1 : 0;
  setTimeout(() => process.exit(failed ? 1 : 0), 1600);
}

child.on('exit', (code) => {
  console.log('[pack-smoke] 进程提前退出 code=' + code);
  finish();
});
