'use strict';

const path = require('node:path');
const { pathToFileURL } = require('node:url');

let failures = 0;
function ok(name, condition, detail) {
  if (condition) console.log('  ✓ ' + name);
  else {
    failures += 1;
    console.log('  ✗ ' + name + (detail === undefined ? '' : ' — ' + detail));
  }
}

class FakeElement {
  constructor(tag, className, parent) {
    this.tagName = tag.toUpperCase();
    this.nodeType = 1;
    this.className = className || '';
    this.id = '';
    this.dataset = {};
    this.isConnected = true;
    this.parentElement = parent || null;
    this.children = [];
    if (parent) parent.children.push(this);
  }
  matches(selector) {
    const wanted = selector.split(',').map((item) => item.trim()).filter(Boolean);
    return wanted.some((item) => item.startsWith('.') && (' ' + this.className + ' ').includes(' ' + item.slice(1) + ' '));
  }
  querySelectorAll(selector) {
    const found = [];
    const walk = (node) => {
      node.children.forEach((child) => {
        if (child.matches(selector)) found.push(child);
        walk(child);
      });
    };
    walk(this);
    return found;
  }
}

async function main() {
  const timeouts = new Map();
  const observers = [];
  let seed = 0;

  global.window = {
    setTimeout: (fn, ms) => {
      seed += 1;
      timeouts.set(seed, { fn, ms });
      return seed;
    },
    clearTimeout: (id) => timeouts.delete(id),
    requestAnimationFrame: (fn) => { fn(); return 0; },
    localStorage: { getItem: () => null, setItem: () => {} },
    addEventListener: () => {}
  };

  const bodyEl = new FakeElement('body', '');
  global.document = {
    body: bodyEl,
    querySelectorAll: () => [],
    createElement: (tag) => new FakeElement(tag, ''),
    addEventListener: () => {}
  };

  global.Element = FakeElement;

  global.MutationObserver = class {
    constructor(callback) {
      this.callback = callback;
      observers.push(callback);
    }
    observe() {}
    disconnect() {}
  };

  const emit = (records) => observers.forEach((cb) => cb(records));
  const flushStarts = (ms) => {
    const due = [...timeouts.entries()].filter(([, item]) => item.ms === ms);
    due.forEach(([id, item]) => {
      timeouts.delete(id);
      item.fn();
    });
    return due.length;
  };

  const mod = await import(pathToFileURL(path.join(__dirname, '..', 'src', 'progress-gate.js')).href);
  ok('initProgressGate 返回 true', mod.initProgressGate() === true);
  ok('重复初始化返回 false', mod.initProgressGate() === false);

  const diag = global.window.__cf34 && global.window.__cf34.gate;
  ok('暴露 window.__cf34.gate', Boolean(diag));

  const quickHost = new FakeElement('section', 'cf25-results');
  const quickSkeleton = new FakeElement('div', 'cf25-skeleton', quickHost);
  emit([{ type: 'childList', addedNodes: [quickSkeleton], removedNodes: [] }]);
  ok('插入时标记为 armed', quickSkeleton.dataset.cf34Gate === 'armed', quickSkeleton.dataset.cf34Gate);
  ok('排了一个 100ms 的观察定时器', timeouts.size >= 1, 'count=' + timeouts.size);

  emit([{ type: 'childList', addedNodes: [], removedNodes: [quickSkeleton] }]);
  ok('100ms 内被移除记为秒回', diag.suppressed === 1, 'suppressed=' + diag.suppressed);
  ok('容器进入 fast 名单', diag.fastSites === 1, 'fastSites=' + diag.fastSites);

  const secondSkeleton = new FakeElement('div', 'cf25-skeleton', quickHost);
  const before = timeouts.size;
  emit([{ type: 'childList', addedNodes: [secondSkeleton], removedNodes: [] }]);
  ok('fast 容器内直接标 fast', secondSkeleton.dataset.cf34Gate === 'fast', secondSkeleton.dataset.cf34Gate);
  ok('fast 容器不再排新定时器', timeouts.size <= before, 'before=' + before + ' after=' + timeouts.size);

  const slowHost = new FakeElement('section', 'detail-body');
  const slowSkeleton = new FakeElement('div', 'skeleton-detail', slowHost);
  emit([{ type: 'childList', addedNodes: [slowSkeleton], removedNodes: [] }]);
  ok('慢容器标记为 armed', slowSkeleton.dataset.cf34Gate === 'armed', slowSkeleton.dataset.cf34Gate);

  const fired = flushStarts(100);
  ok('到点触发了一次 100ms 判定', fired === 1, 'fired=' + fired);
  ok('仍在文档中 → 标记 shown', slowSkeleton.dataset.cf34Gate === 'shown', slowSkeleton.dataset.cf34Gate);
  ok('慢请求不计入秒回', diag.suppressed === 1, 'suppressed=' + diag.suppressed);

  const wrapHost = new FakeElement('section', 'rail-host');
  const wrapper = new FakeElement('div', 'wrapper', wrapHost);
  const nested = new FakeElement('div', 'cf25-skeleton-row', wrapper);
  emit([{ type: 'childList', addedNodes: [wrapper], removedNodes: [] }]);
  ok('嵌套骨架屏被扫到', Boolean(nested.dataset.cf34Gate), nested.dataset.cf34Gate);

  console.log(failures === 0 ? 'progress-gate：13 个用例全部通过' : '');
  process.exitCode = failures ? 1 : 0;
}

main().catch((error) => {
  console.error('测试异常：', error);
  process.exitCode = 1;
});