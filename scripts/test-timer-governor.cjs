'use strict';

const path = require('node:path');
const { pathToFileURL } = require('node:url');

let failures = 0;
function ok(name, condition, detail) {
  if (condition) {
    console.log('  ✓ ' + name);
  } else {
    failures += 1;
    console.log('  ✗ ' + name + (detail === undefined ? '' : ' — ' + detail));
  }
}

async function main() {
  const timers = new Map();
  const timeouts = new Map();
  const listeners = new Map();
  const classes = new Set();
  let idSeed = 0;

  const target = new EventTarget();

  const fakeWindow = {
    setInterval: (fn, ms) => {
      idSeed += 1;
      timers.set(idSeed, { fn, ms });
      return idSeed;
    },
    clearInterval: (id) => timers.delete(id),
    setTimeout: (fn, ms) => {
      idSeed += 1;
      timeouts.set(idSeed, { fn, ms });
      return idSeed;
    },
    clearTimeout: (id) => timeouts.delete(id),
    addEventListener: (type, fn) => {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    localStorage: { getItem: () => null, setItem: () => {} }
  };

  const fakeDocument = {
    visibilityState: 'visible',
    body: { classList: { contains: (name) => classes.has(name), add: (n) => classes.add(n), remove: (n) => classes.delete(n) } },
    addEventListener: (type, fn) => {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    }
  };

  global.window = fakeWindow;
  global.document = fakeDocument;

  const mod = await import(pathToFileURL(path.join(__dirname, '..', 'src', 'timer-governor.js')).href);
  const started = mod.initTimerGovernor();
  ok('initTimerGovernor 返回 true', started === true);

  let ticks = 0;
  const id = fakeWindow.setInterval(() => {
    ticks += 1;
  }, 250);
  const entry = timers.get(id);
  ok('setInterval 被包装成可执行句柄', Boolean(entry && typeof entry.fn === 'function'));

  entry.fn();
  ok('正常状态下回调一次', ticks === 1, 'ticks=' + ticks);

  classes.add('cf33-scroll');
  entry.fn();
  ok('滚动中不回调', ticks === 1, 'ticks=' + ticks);
  classes.delete('cf33-scroll');

  classes.add('cf3-switching');
  entry.fn();
  ok('切页中不回调', ticks === 1, 'ticks=' + ticks);
  classes.delete('cf3-switching');

  entry.fn();
  ok('恢复后继续回调', ticks === 2, 'ticks=' + ticks);
  ok('定时器 id 未被重建', timers.has(id));

  fakeDocument.visibilityState = 'hidden';
  listeners.get('visibilitychange').forEach((fn) => fn());
  entry.fn();
  ok('页面隐藏时不回调', ticks === 2, 'ticks=' + ticks);

  fakeDocument.visibilityState = 'visible';
  listeners.get('visibilitychange').forEach((fn) => fn());
  entry.fn();
  ok('页面恢复后回调', ticks === 3, 'ticks=' + ticks);

  listeners.get('blur').forEach((fn) => fn());
  entry.fn();
  ok('失焦宽限期内仍回调', ticks === 4, 'ticks=' + ticks);

  const pendingTimeouts = [...timeouts.values()].filter((item) => item.ms === 1500);
  ok('失焦排了一个 1500ms 的宽限定时器', pendingTimeouts.length === 1, 'count=' + pendingTimeouts.length);
  pendingTimeouts.forEach((item) => item.fn());
  entry.fn();
  ok('宽限期结束后不再回调', ticks === 4, 'ticks=' + ticks);

  listeners.get('focus').forEach((fn) => fn());
  entry.fn();
  ok('重新聚焦立即恢复', ticks === 5, 'ticks=' + ticks);

  const diag = global.window.__cf34 && global.window.__cf34.governor;
  ok('暴露 window.__cf34.governor', Boolean(diag && typeof diag.skipped === 'number'));
  ok('跳过次数被记录', diag.skipped >= 4, 'skipped=' + (diag && diag.skipped));

  ok('重复初始化返回 false', mod.initTimerGovernor() === false);

  console.log(failures === 0 ? '\n' + (failures === 0 ? '全部通过' : '') : '');
  if (failures === 0) console.log('timer-governor：13 个用例全部通过');
  process.exitCode = failures ? 1 : 0;
}

main().catch((error) => {
  console.error('测试异常：', error);
  process.exitCode = 1;
});
