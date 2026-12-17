'use strict';

const assert = require('assert');
const flush = () => new Promise((r) => setImmediate(r));
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'src', 'search-workbench.js');

let passed = 0, failed = 0;
async function check(name, fn) {
  try { await fn(); passed += 1; console.log('  ✓ ' + name); }
  catch (e) { failed += 1; console.log('  ✗ ' + name + ' → ' + (e && e.message)); }
}

class ClassList {
  constructor(el) { this.el = el; }
  get _set() { return this.el._classes; }
  add(...names) { names.forEach((n) => this.el._classes.add(n)); }
  remove(...names) { names.forEach((n) => this.el._classes.delete(n)); }
  contains(n) { return this.el._classes.has(n); }
}

class El {
  constructor(tag, doc) {
    this.tagName = String(tag || 'div').toUpperCase();
    this.ownerDocument = doc;
    this._classes = new Set();
    this._attrs = new Map();
    this._children = [];
    this._parent = null;
    this.style = { setProperty() {} };
    const attrsRef = this._attrs;
    this.dataset = new Proxy({}, {
      get(_t, prop) {
        if (typeof prop !== 'string') return undefined;
        const key = 'data-' + prop.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());
        const v = attrsRef.get(key);
        return v === undefined ? undefined : v;
      },
      set(_t, prop, value) {
        const key = 'data-' + String(prop).replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());
        attrsRef.set(key, String(value));
        return true;
      },
      has(_t, prop) {
        const key = 'data-' + String(prop).replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());
        return attrsRef.has(key);
      }
    });
    this._html = '';
    this._listeners = new Map();
    this.value = '';
    this.textContent = '';
  }
  get classList() { return new ClassList(this); }
  set className(v) { this._classes = new Set(String(v).split(/\s+/).filter(Boolean)); }
  get className() { return [...this._classes].join(' '); }
  set id(v) { this.setAttribute('id', v); }
  get id() { return this.getAttribute('id') || ''; }
  setAttribute(k, v) { this._attrs.set(k, String(v)); }
  getAttribute(k) { return this._attrs.has(k) ? this._attrs.get(k) : null; }
  removeAttribute(k) { this._attrs.delete(k); }
  set innerHTML(v) {
    this._html = String(v);
    this._children = [];

    const re = /<(\w+)([^>]*)>/g;
    let m;
    while ((m = re.exec(this._html))) {
      const node = new El(m[1], this.ownerDocument);
      const attrs = m[2] || '';
      const idm = attrs.match(/id="([^"]+)"/);
      if (idm) node.setAttribute('id', idm[1]);
      const clm = attrs.match(/class="([^"]+)"/);
      if (clm) node.className = clm[1];
      const dm = attrs.match(/data-([\w-]+)="([^"]*)"/g) || [];
      for (const d of dm) {
        const mm = d.match(/data-([\w-]+)="([^"]*)"/);
        if (mm) node.setAttribute('data-' + mm[1], mm[2]);
      }
      node._parent = this;
      this._children.push(node);
    }
  }
  get innerHTML() { return this._html; }
  appendChild(child) { child._parent = this; this._children.push(child); return child; }
  insertAdjacentElement(_pos, node) { node._parent = this._parent; if (this._parent) this._parent._children.push(node); return node; }
  addEventListener(type, fn) { if (!this._listeners.has(type)) this._listeners.set(type, []); this._listeners.get(type).push(fn); }
  removeEventListener(type, fn) {
    const arr = this._listeners.get(type) || [];
    const i = arr.indexOf(fn); if (i >= 0) arr.splice(i, 1);
  }
  dispatchEvent(event) {
    event.target = event.target || this;
    const fire = (list, capture) => (list || []).forEach((fn) => { if (Boolean(event._capture) === capture) fn.call(this, event); });
    fire(this._listeners.get(event.type || 'click'), true);
    fire(this._listeners.get(event.type || 'click'), false);
    return true;
  }
  querySelector(sel) { const r = this.querySelectorAll(sel); return r[0] || null; }
  querySelectorAll(sel) {
    const out = [];
    const parts = String(sel).trim().split(/\s+/);
    const match = (node, token) => {

      const atoms = token.match(/^[a-zA-Z][\w-]*|#[\w-]+|\.[\w-]+|\[[^\]]+\]/g) || [];
      if (!atoms.length) return false;
      for (const atom of atoms) {
        if (atom.startsWith('#')) { if (node.getAttribute('id') !== atom.slice(1)) return false; }
        else if (atom.startsWith('.')) { if (!node.classList.contains(atom.slice(1))) return false; }
        else if (atom.startsWith('[')) {
          const m = atom.match(/^\[([\w-]+)(?:="([^"]*)")?\]$/);
          if (!m) return false;
          const v = node.getAttribute(m[1]);
          if (m[2] === undefined ? v === null : v !== m[2]) return false;
        } else if (node.tagName !== atom.toUpperCase()) return false;
      }
      return true;
    };
    const walk = (node, rest) => {
      if (!rest.length) return;
      const [head, ...tail] = rest;
      for (const child of node._children) {
        if (match(child, head)) {
          if (!tail.length) out.push(child);
          else walk(child, tail);
        }
        walk(child, rest);
      }
    };
    walk(this, parts);
    return out;
  }
  closest(sel) {
    let node = this;
    const tokens = String(sel).split(',').map((s) => s.trim());
    while (node) {
      for (const t of tokens) {
        const first = t.split(/\s+/).pop();
        if (first.startsWith('[')) {
          const m = first.match(/^\[([\w-]+)(?:="([^"]*)")?\]$/);
          if (m) {
            const v = node.getAttribute(m[1]);
            if (m[2] === undefined ? v !== null : v === m[2]) return node;
          }
        } else if (first.startsWith('.')) {
          if (node.classList.contains(first.slice(1))) return node;
        } else if (first.startsWith('#')) {
          if (node.getAttribute('id') === first.slice(1)) return node;
        } else if (node.tagName === first.toUpperCase()) return node;
      }
      node = node._parent;
    }
    return null;
  }
  focus() { this.ownerDocument.activeElement = this; }
  blur() { if (this.ownerDocument.activeElement === this) this.ownerDocument.activeElement = null; }
  select() {}
  contains() { return false; }
  getBoundingClientRect() { return { width: 100, height: 100, left: 0, top: 0 }; }
}

class Ev {
  constructor(type, init) { Object.assign(this, init || {}); this.type = type; this._capture = Boolean((init || {}).capture); this.defaultPrevented = false; }
  preventDefault() { this.defaultPrevented = true; }
  stopPropagation() { this._stopped = true; }
  stopImmediatePropagation() { this._stopped = true; }
}

function makeEnv({ settings, startImpl, history, deferLongTimers = false }) {
  const doc = {
    documentElement: null,
    body: null,
    activeElement: null,
    _listeners: new Map(),
    createElement(tag) { return new El(tag, doc); },
    getElementById(id) { return doc.querySelector('#' + id); },
    querySelector(sel) { return doc.__root.querySelector(sel); },
    querySelectorAll(sel) { return doc.__root.querySelectorAll(sel); },
    addEventListener(type, fn, capture) { if (!doc._listeners.has(type)) doc._listeners.set(type, []); doc._listeners.get(type).push({ fn, capture: Boolean(capture) }); },
    removeEventListener() {}
  };
  const root = new El('body', doc);
  doc.__root = root;
  doc.body = root;
  doc.documentElement = new El('html', doc);
  doc.documentElement.dataset = {};

  const appShell = new El('main', doc); appShell.className = 'app-shell';
  const searchSection = new El('section', doc); searchSection.setAttribute('id', 'searchSection');
  const searchTitle = new El('h2', doc); searchTitle.setAttribute('id', 'searchTitle');
  const searchRail = new El('div', doc); searchRail.setAttribute('id', 'searchRail');
  const searchInput = new El('input', doc); searchInput.setAttribute('id', 'globalSearch');
  const settingsBtn = new El('button', doc); settingsBtn.setAttribute('id', 'settingsBtn');
  appShell.appendChild(searchSection);
  root.appendChild(appShell);
  searchSection.appendChild(searchTitle);
  searchSection.appendChild(searchInput);
  searchSection.appendChild(searchRail);
  root.appendChild(settingsBtn);

  const detailPanel = new El('aside', doc); detailPanel.className = 'detail-panel'; detailPanel.setAttribute('id', 'detailPanel');
  root.appendChild(detailPanel);

  const longTimers = [];
  const winListeners = new Map();
  const observerFns = [];
  const progressHandlers = [];

  const env = {
    document: doc,
    __root: root,
    searchSection, searchTitle, searchRail, searchInput, settingsBtn, detailPanel,
    MutationObserver: class { constructor(fn) { observerFns.push(fn); this.fn = fn; } observe() {} disconnect() {} },
    requestAnimationFrame: (fn) => { fn(); return 1; },
    setTimeout: (fn, ms) => {
      if (deferLongTimers && Number(ms) >= 100) { longTimers.push(fn); return longTimers.length; }
      fn();
      return 1;
    },
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    localStorage: {
      _v: history ? JSON.stringify(history) : null,
      getItem() { return this._v; },
      setItem(_k, v) { this._v = v; },
      removeItem() { this._v = null; }
    }
  };

  env.window = {
    addEventListener(type, fn, capture) { if (!winListeners.has(type)) winListeners.set(type, []); winListeners.get(type).push({ fn, capture: Boolean(capture) }); },
    removeEventListener() {},
    localStorage: env.localStorage,
    setTimeout: env.setTimeout,
    clearTimeout: env.clearTimeout,
    requestAnimationFrame: env.requestAnimationFrame,
    matchMedia: () => ({ matches: false })
  };
  env.__fire = (type, event) => {
    event.target = event.target || env.searchInput;
    (winListeners.get(type) || []).forEach(({ fn }) => fn(event));
    (doc._listeners.get(type) || []).forEach(({ fn }) => fn(event));
  };
  env.__progress = (payload) => progressHandlers.forEach((fn) => fn(payload));
  env.__observerFns = observerFns;
  env.__longTimers = longTimers;

  env.cineflowSearchHub = {
    start: startImpl || (async () => ({ ok: true, searchId: 1, total: 2, sources: [
      { sourceId: 'a', name: '甲源', phase: 'waiting', latencyMs: null, count: 0, error: null },
      { sourceId: 'b', name: '乙源', phase: 'waiting', latencyMs: null, count: 0, error: null }
    ] })),
    cancel: async () => ({ ok: true }),
    status: async () => ({ installed: true }),
    onProgress: (fn) => { progressHandlers.push(fn); return () => {}; }
  };
  env.window.cineflowSearchHub = env.cineflowSearchHub;
  env.window.cineflow = { findMovieResources: async () => ({ resources: [] }) };
  env.__playerCalls = [];
  env.window.__cineflowOpenResourcePlayer = (payload) => { env.__playerCalls.push(payload); };

  return env;
}

function loadModule(env) {
  const code = fs.readFileSync(SRC, 'utf8');

  const patched = code
    .replace(/^import\s+.*from\s+['"].*['"];?\s*$/gm, '')
    .replace(/export function initSearchWorkbench/, 'function initSearchWorkbench')
    .replace(/export function inspectSearchWorkbench/, 'function inspectSearchWorkbench')
    + '\nmodule.exports = { initSearchWorkbench, inspectSearchWorkbench };\n';
  const sandbox = {
    module: { exports: {} },
    exports: {},
    console,
    document: env.document,
    window: env.window,
    localStorage: env.localStorage,
    MutationObserver: env.MutationObserver,
    requestAnimationFrame: env.requestAnimationFrame,
    setTimeout: env.setTimeout,
    clearTimeout: env.clearTimeout,
    KeyboardEvent: Ev,
    MouseEvent: Ev,
    Event: Ev,
    Element: El,
    Node: El,

    openDoubanSheet: env.__openDoubanSheet || (() => {}),
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  new vm.Script(patched, { filename: 'search-workbench.cjs' }).runInContext(sandbox);
  return sandbox.module.exports;
}

(async function main() {
  console.log('搜索页工作台 · 渲染层测试\n');

  await check('装配：面板插到 #searchSection 之后，默认 is-hidden', async () => {
    const env = makeEnv({});
    const { initSearchWorkbench, inspectSearchWorkbench: inspect } = loadModule(env);
    const ok = initSearchWorkbench({ api: env.window.cineflow, state: {}, escapeHtml: (s) => String(s == null ? '' : s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;') });
    assert.strictEqual(ok, true, '装配应返回 true');
    const panel = env.document.getElementById('cf25SearchHub');
    assert.ok(panel, '面板应存在');
    assert.ok(panel.classList.contains('is-hidden'), '默认应隐藏');
    assert.strictEqual(env.document.documentElement.dataset.cf25Workbench, '1');
  });

  await check('零触碰：基线 #searchTitle / #globalSearch / #searchRail 属性未被改写', async () => {
    const env = makeEnv({ history: [{ term: '寄生虫' }, { term: '教父' }] });
    env.searchTitle.textContent = '搜索推荐';
    const { initSearchWorkbench } = loadModule(env);
    initSearchWorkbench({ api: env.window.cineflow, state: {}, escapeHtml: (s) => String(s == null ? '' : s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;') });
    assert.strictEqual(env.searchTitle.textContent, '搜索推荐', '#searchTitle 不应被改写');
    assert.strictEqual(env.searchInput.value, '', '输入框不应被赋值');
    assert.strictEqual(env.searchRail.innerHTML, '', '#searchRail 不应被写入');
  });

  await check('空查询聚焦：出历史词 chip，不出分组', async () => {
    const env = makeEnv({ history: [{ term: '寄生虫' }, { term: '教父' }] });
    const { initSearchWorkbench } = loadModule(env);
    initSearchWorkbench({ api: env.window.cineflow, state: {}, escapeHtml: (s) => String(s == null ? '' : s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;') });
    env.__fire('focusin', new Ev('focusin', { target: env.searchInput }));
    await flush();
    const panel = env.document.getElementById('cf25SearchHub');
    assert.strictEqual(panel.classList.contains('is-hidden'), false, '应显示');
    assert.ok(panel.innerHTML);
    const historyEl = panel.querySelector('#cf25HubHistory');
    assert.ok(historyEl, '历史容器存在');
    assert.strictEqual(historyEl.classList.contains('is-hidden'), false, '有历史时应展开');
    const chips = historyEl.querySelectorAll('.cf25-history-chip');
    assert.strictEqual(chips.length, 2, '两个历史词，实际 ' + chips.length);
  });

  await check('Enter 触发：调用 cf:searchHub:start，逐源条铺出等待态', async () => {
    let started = null;
    const env = makeEnv({});
    env.cineflowSearchHub.start = async (payload) => {
      started = payload;
      return { ok: true, searchId: payload.searchId, total: 2, sources: [
        { sourceId: 'a', name: '甲源', phase: 'waiting', latencyMs: null, count: 0, error: null },
        { sourceId: 'b', name: '乙源', phase: 'waiting', latencyMs: null, count: 0, error: null }
      ] };
    };
    env.window.cineflowSearchHub = env.cineflowSearchHub;
    const { initSearchWorkbench } = loadModule(env);
    initSearchWorkbench({ api: env.window.cineflow, state: {}, escapeHtml: (s) => String(s == null ? '' : s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;') });
    env.searchInput.value = '寄生虫';
    env.__fire('keydown', new Ev('keydown', { key: 'Enter', target: env.searchInput }));
    await flush();
    assert.ok(started, '应调用 start');
    assert.strictEqual(started.query, '寄生虫');
    assert.ok(started.searchId > 0, 'searchId 应递增');
    const panel = env.document.getElementById('cf25SearchHub');
    const sources = panel.querySelectorAll('.cf25-source');
    assert.strictEqual(sources.length, 2, '两个逐源胶囊，实际 ' + sources.length);
    assert.ok(panel.querySelector('#cf25HubSkeleton').classList.contains('is-hidden') === false, '骨架应显示');
  });

  await check('进度事件：源完成 → 分组归并 + chip 渲染 + 延迟色阶', async () => {
    const env = makeEnv({});
    let sid = 0;
    env.cineflowSearchHub.start = async (payload) => { sid = payload.searchId; return { ok: true, searchId: sid, total: 2, sources: [
      { sourceId: 'a', name: '甲源', phase: 'waiting', latencyMs: null, count: 0, error: null },
      { sourceId: 'b', name: '乙源', phase: 'waiting', latencyMs: null, count: 0, error: null }
    ] }; };
    const { initSearchWorkbench } = loadModule(env);
    initSearchWorkbench({ api: env.window.cineflow, state: {}, escapeHtml: (s) => String(s == null ? '' : s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;') });
    env.searchInput.value = '寄生虫';
    env.__fire('keydown', new Ev('keydown', { key: 'Enter', target: env.searchInput }));
    await flush();

    env.__progress({ searchId: sid, phase: 'source',
      source: { sourceId: 'a', name: '甲源', phase: 'done', latencyMs: 320, count: 1, error: null },
      hits: [{ sourceKey: 'a', sourceName: '甲源', vodId: '1', title: '寄生虫', norm: '寄生虫', year: '2019', type: '电影', poster: '', latencyMs: 320 }] });
    env.__progress({ searchId: sid, phase: 'source',
      source: { sourceId: 'b', name: '乙源', phase: 'done', latencyMs: 1500, count: 1, error: null },
      hits: [{ sourceKey: 'b', sourceName: '乙源', vodId: '2', title: '寄生虫', norm: '寄生虫', year: '2019', type: '电影', poster: '', latencyMs: 1500 }] });
    env.__progress({ searchId: sid, phase: 'done', totalHits: 2,
      sources: [
        { sourceId: 'a', name: '甲源', phase: 'done', latencyMs: 320, count: 1, error: null },
        { sourceId: 'b', name: '乙源', phase: 'done', latencyMs: 1500, count: 1, error: null }
      ] });

    const panel = env.document.getElementById('cf25SearchHub');
    const groups = panel.querySelectorAll('.cf25-group');
    assert.strictEqual(groups.length, 1, '同名同年应归并为 1 组，实际 ' + groups.length);
    const chips = panel.querySelectorAll('.cf25-chip[data-cf25-play]');
    assert.strictEqual(chips.length, 2, '两个源 chip，实际 ' + chips.length);
    const fast = panel.querySelectorAll('.cf25-dot.is-fast');
    const mid = panel.querySelectorAll('.cf25-dot.is-mid');
    assert.ok(fast.length >= 1, '320ms 应判为 fast');
    assert.ok(mid.length >= 1, '1500ms 应判为 mid');
    assert.ok(panel.querySelector('#cf25HubSkeleton').classList.contains('is-hidden'), '完成后骨架应收起');
    assert.ok(panel.querySelector('#cf25HubEmpty').classList.contains('is-hidden'), '有结果时不应出空态');
  });

  await check('失败隔离：failed 源显示「超时」，其余照常', async () => {
    const env = makeEnv({});
    let sid = 0;
    env.cineflowSearchHub.start = async (payload) => { sid = payload.searchId; return { ok: true, searchId: sid, total: 2, sources: [
      { sourceId: 'a', name: '甲源', phase: 'waiting', latencyMs: null, count: 0, error: null },
      { sourceId: 'b', name: '乙源', phase: 'waiting', latencyMs: null, count: 0, error: null }
    ] }; };
    const { initSearchWorkbench } = loadModule(env);
    initSearchWorkbench({ api: env.window.cineflow, state: {}, escapeHtml: (s) => String(s == null ? '' : s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;') });
    env.searchInput.value = '教父';
    env.__fire('keydown', new Ev('keydown', { key: 'Enter', target: env.searchInput }));
    await flush();
    env.__progress({ searchId: sid, phase: 'source',
      source: { sourceId: 'b', name: '乙源', phase: 'failed', latencyMs: 3200, count: 0, error: '超时' }, hits: [] });
    const panel = env.document.getElementById('cf25SearchHub');
    const failed = panel.querySelectorAll('.cf25-source.is-failed');
    assert.strictEqual(failed.length, 1, '应有 1 个 failed 源，实际 ' + failed.length);
  });

  await check('无片源：reason=no-sources → 空态 + 去添加片源按钮', async () => {
    const env = makeEnv({});
    env.cineflowSearchHub.start = async () => ({ ok: true, searchId: 0, total: 0, sources: [], reason: 'no-sources' });
    const { initSearchWorkbench } = loadModule(env);
    initSearchWorkbench({ api: env.window.cineflow, state: {}, escapeHtml: (s) => String(s == null ? '' : s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;') });
    env.searchInput.value = '寄生虫';
    env.__fire('keydown', new Ev('keydown', { key: 'Enter', target: env.searchInput }));
    await flush();
    const panel = env.document.getElementById('cf25SearchHub');
    const empty = panel.querySelector('#cf25HubEmpty');
    assert.ok(empty, '空态容器存在');
    assert.strictEqual(empty.classList.contains('is-hidden'), false, '空态应显示');
    const action = panel.querySelector('#cf25HubEmptyAction');
    assert.ok(action, '行动按钮存在');
    assert.strictEqual(action.getAttribute('data-cf25-action'), 'settings', '应指向设置');
  });

  await check('清空输入：面板立即收起', async () => {
    const env = makeEnv({});
    let sid = 0;
    env.cineflowSearchHub.start = async (payload) => { sid = payload.searchId; return { ok: true, searchId: sid, total: 1, sources: [{ sourceId: 'a', name: '甲源', phase: 'waiting', latencyMs: null, count: 0, error: null }] }; };
    const { initSearchWorkbench } = loadModule(env);
    initSearchWorkbench({ api: env.window.cineflow, state: {}, escapeHtml: (s) => String(s == null ? '' : s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;') });
    env.searchInput.value = '寄生虫';
    env.__fire('keydown', new Ev('keydown', { key: 'Enter', target: env.searchInput }));
    await flush();
    const panel = env.document.getElementById('cf25SearchHub');
    assert.strictEqual(panel.classList.contains('is-hidden'), false, '应有内容');
    env.searchInput.value = '';
    env.__fire('input', new Ev('input', { target: env.searchInput }));
    await flush();
    assert.strictEqual(panel.classList.contains('is-hidden'), true, '清空后应收起');
  });

  await check('Escape：收起面板', async () => {
    const env = makeEnv({});
    const { initSearchWorkbench } = loadModule(env);
    initSearchWorkbench({ api: env.window.cineflow, state: {}, escapeHtml: (s) => String(s == null ? '' : s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;') });
    env.__fire('focusin', new Ev('focusin', { target: env.searchInput }));
    await flush();
    const panel = env.document.getElementById('cf25SearchHub');
    assert.strictEqual(panel.classList.contains('is-hidden'), false);
    env.__fire('keydown', new Ev('keydown', { key: 'Escape', target: env.searchInput }));
    await flush();
    assert.strictEqual(panel.classList.contains('is-hidden'), true, 'Escape 后应收起');
  });

  await check('点击搜索框：pointerdown 即展开搜索页（不等 Enter）', async () => {
    const env = makeEnv({});
    const { initSearchWorkbench } = loadModule(env);
    initSearchWorkbench({ api: env.window.cineflow, state: {}, escapeHtml: (s) => String(s == null ? '' : s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;') });
    const panel = env.document.getElementById('cf25SearchHub');
    assert.strictEqual(panel.classList.contains('is-hidden'), true, '初始应收起');
    env.__fire('pointerdown', new Ev('pointerdown', { target: env.searchInput }));
    await flush();
    assert.strictEqual(panel.classList.contains('is-hidden'), false, '点击搜索框后应展开');
    assert.strictEqual(panel.querySelectorAll('.cf25-group').length, 0, '不应有分组');
  });

  await check('无输入点击搜索页任意处：收起并让搜索框失焦', async () => {
    const env = makeEnv({});
    const { initSearchWorkbench } = loadModule(env);
    initSearchWorkbench({ api: env.window.cineflow, state: {}, escapeHtml: (s) => String(s == null ? '' : s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;') });
    const panel = env.document.getElementById('cf25SearchHub');
    env.__fire('pointerdown', new Ev('pointerdown', { target: env.searchInput }));
    await flush();
    assert.strictEqual(panel.classList.contains('is-hidden'), false, '先展开');
    panel.dispatchEvent(new Ev('click', { target: panel }));
    await new Promise((r) => setTimeout(r, 260));
    assert.strictEqual(panel.classList.contains('is-hidden'), true, '点空白处应收起');
    assert.strictEqual(env.searchInput.value, '', '不应用点空白改写输入');
  });

  await check('有查询词时点空白：不误伤收起', async () => {
    const env = makeEnv({});
    const { initSearchWorkbench } = loadModule(env);
    initSearchWorkbench({ api: env.window.cineflow, state: {}, escapeHtml: (s) => String(s == null ? '' : s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;') });
    const panel = env.document.getElementById('cf25SearchHub');
    env.searchInput.value = '寄生虫';
    env.__fire('pointerdown', new Ev('pointerdown', { target: env.searchInput }));
    await flush();
    panel.dispatchEvent(new Ev('click', { target: panel }));
    await new Promise((r) => setTimeout(r, 260));
    assert.strictEqual(panel.classList.contains('is-hidden'), false, '有词时不应收起');
  });

  await check('海报：file:// origin 下必须走 image 中转，不直接引用远程地址', async () => {
    const env = makeEnv({});
    const calls = [];
    env.cineflowSearchHub.image = async (payload) => {
      calls.push(payload.url);
      return { ok: true, dataUrl: 'data:image/jpeg;base64,AAAA' };
    };
    env.window.cineflowSearchHub = env.cineflowSearchHub;
    let sid = 0;
    env.cineflowSearchHub.start = async (payload) => { sid = payload.searchId; return { ok: true, searchId: sid, total: 1, sources: [
      { sourceId: 'a', name: '甲源', phase: 'waiting', latencyMs: null, count: 0, error: null }
    ] }; };
    const { initSearchWorkbench } = loadModule(env);
    initSearchWorkbench({ api: env.window.cineflow, state: {}, escapeHtml: (s) => String(s == null ? '' : s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;') });
    env.searchInput.value = '寄生虫';
    env.__fire('keydown', new Ev('keydown', { key: 'Enter', target: env.searchInput }));
    await flush();
    env.__progress({ searchId: sid, phase: 'source',
      source: { sourceId: 'a', name: '甲源', phase: 'done', latencyMs: 320, count: 1, error: null },
      hits: [{ sourceKey: 'a', sourceName: '甲源', vodId: '1', title: '寄生虫', norm: '寄生虫', year: '2019', type: '电影', poster: 'https://img.example.com/p.jpg', latencyMs: 320 }] });
    await flush();
    await new Promise((r) => setTimeout(r, 120));
    const img = env.document.getElementById('cf25SearchHub').querySelector('img.cf25-poster-img');
    assert.ok(img, '应渲染海报 img');
    assert.strictEqual(img.getAttribute('data-cf25-img'), 'https://img.example.com/p.jpg', '远程地址存 data 属性');
    assert.ok(calls.length >= 1, '应调用主进程 image 中转，实际 ' + calls.length);
    assert.strictEqual(img.getAttribute('src'), 'data:image/jpeg;base64,AAAA', 'src 应是中转回来的 data URL');
  });

  await check('相关（TMDB 命中）：搜索页不收起，侧栏详情压在搜索页之上并带抬升类', async () => {
    let opened = null;
    const env = makeEnv({ deferLongTimers: true });
    env.window.__cineflowOpenDetails = (id, movie) => { opened = { id, movie }; env.detailPanel.classList.add('is-open'); };
    env.window.cineflow.searchMovies = async () => ([
      { id: 496243, title: '寄生虫', mediaType: 'movie', releaseDate: '2019-05-30', posterPath: '/x.jpg' }
    ]);
    env.window.cineflow.getMovieDetails = async () => ({ id: 496243, title: '寄生虫', overview: '', mediaType: 'movie' });
    let sid = 0;
    env.cineflowSearchHub.start = async (payload) => { sid = payload.searchId; return { ok: true, searchId: sid, total: 1, sources: [
      { sourceId: 'a', name: '甲源', phase: 'waiting', latencyMs: null, count: 0, error: null }
    ] }; };
    env.window.cineflowSearchHub = env.cineflowSearchHub;
    const { initSearchWorkbench } = loadModule(env);
    initSearchWorkbench({ api: env.window.cineflow, state: {}, escapeHtml: (s) => String(s == null ? '' : s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;') });
    env.searchInput.value = '寄生虫';
    env.__fire('keydown', new Ev('keydown', { key: 'Enter', target: env.searchInput }));
    await flush();
    env.__progress({ searchId: sid, phase: 'source',
      source: { sourceId: 'a', name: '甲源', phase: 'done', latencyMs: 320, count: 1, error: null },
      hits: [{ sourceKey: 'a', sourceName: '甲源', vodId: '1', title: '寄生虫', norm: '寄生虫', year: '2019', type: '电影', poster: '', latencyMs: 320 }] });
    await flush();
    const panel = env.document.getElementById('cf25SearchHub');
    const btn = panel.querySelector('.cf25-related');
    assert.ok(btn, '应有相关按钮');
    panel.dispatchEvent(new Ev('click', { target: btn }));
    await new Promise((r) => setTimeout(r, 60));
    assert.strictEqual(panel.classList.contains('is-hidden'), false, '搜索页不应收起');
    assert.ok(opened, '应调用 __cineflowOpenDetails');
    assert.strictEqual(opened.id, 496243, '应传 TMDB 的 movie.id，实际 ' + opened.id);
    assert.strictEqual(opened.movie.title, '寄生虫');
    assert.strictEqual(env.document.body.classList.contains('cf25-detail-lift'), true, '应加层级抬升类');
  });

  await check('相关（TMDB 未命中）：复用豆瓣兜底详情卡，搜索页不收起', async () => {
    const doubanCalls = [];
    const env = makeEnv({ deferLongTimers: true });
    env.__openDoubanSheet = (item) => doubanCalls.push(item);
    env.window.cineflow.searchMovies = async () => { throw new Error('TMDB credential is missing.'); };
    let sid = 0;
    env.cineflowSearchHub.start = async (payload) => { sid = payload.searchId; return { ok: true, searchId: sid, total: 1, sources: [
      { sourceId: 'a', name: '甲源', phase: 'waiting', latencyMs: null, count: 0, error: null }
    ] }; };
    env.window.cineflowSearchHub = env.cineflowSearchHub;
    const { initSearchWorkbench } = loadModule(env);
    initSearchWorkbench({ api: env.window.cineflow, state: {}, escapeHtml: (s) => String(s == null ? '' : s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;') });
    env.searchInput.value = '寄生虫';
    env.__fire('keydown', new Ev('keydown', { key: 'Enter', target: env.searchInput }));
    await flush();
    env.__progress({ searchId: sid, phase: 'source',
      source: { sourceId: 'a', name: '甲源', phase: 'done', latencyMs: 320, count: 1, error: null },
      hits: [{ sourceKey: 'a', sourceName: '甲源', vodId: '77', title: '寄生虫', norm: '寄生虫', year: '2019', type: '电影', poster: '', latencyMs: 320 }] });
    await flush();
    const panel = env.document.getElementById('cf25SearchHub');
    const btn = panel.querySelector('.cf25-related');
    panel.dispatchEvent(new Ev('click', { target: btn }));
    await new Promise((r) => setTimeout(r, 80));
    assert.strictEqual(panel.classList.contains('is-hidden'), false, '搜索页不应收起');
    assert.strictEqual(doubanCalls.length, 1, '应打开豆瓣兜底卡，实际 ' + doubanCalls.length);
    assert.strictEqual(doubanCalls[0].title, '寄生虫');
    assert.strictEqual(env.document.body.classList.contains('cf25-detail-lift'), false, '豆瓣路径不加侧栏抬升类');
  });

  await check('海报去重：重渲染不重复消耗预算，同 URL 只解析一次', async () => {
    const env = makeEnv({});
    const calls = [];
    env.cineflowSearchHub.image = async (payload) => { calls.push(payload.url); return { ok: true, dataUrl: 'data:image/jpeg;base64,AAAA' }; };
    env.window.cineflowSearchHub = env.cineflowSearchHub;
    let sid = 0;
    env.cineflowSearchHub.start = async (payload) => { sid = payload.searchId; return { ok: true, searchId: sid, total: 2, sources: [
      { sourceId: 'a', name: '甲源', phase: 'waiting', latencyMs: null, count: 0, error: null },
      { sourceId: 'b', name: '乙源', phase: 'waiting', latencyMs: null, count: 0, error: null }
    ] }; };
    const { initSearchWorkbench } = loadModule(env);
    initSearchWorkbench({ api: env.window.cineflow, state: {}, escapeHtml: (s) => String(s == null ? '' : s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;') });
    env.searchInput.value = '寄生虫';
    env.__fire('keydown', new Ev('keydown', { key: 'Enter', target: env.searchInput }));
    await flush();
    const hit = { sourceKey: 'a', sourceName: '甲源', vodId: '1', title: '寄生虫', norm: '寄生虫', year: '2019', type: '电影', poster: 'https://img.example.com/p.jpg', latencyMs: 320 };

    env.__progress({ searchId: sid, phase: 'source', source: { sourceId: 'a', name: '甲源', phase: 'done', latencyMs: 320, count: 1, error: null }, hits: [hit] });
    await flush();
    env.__progress({ searchId: sid, phase: 'source', source: { sourceId: 'b', name: '乙源', phase: 'done', latencyMs: 500, count: 1, error: null }, hits: [Object.assign({}, hit, { sourceKey: 'b', sourceName: '乙源' })] });
    await flush();
    await new Promise((r) => setTimeout(r, 120));
    assert.strictEqual(calls.length, 1, '同 URL 只应请求一次，实际 ' + calls.length);
    const imgs = env.document.getElementById('cf25SearchHub').querySelectorAll('img.cf25-poster-img');
    assert.ok(imgs.length >= 1, '应渲染海报');
    assert.strictEqual(imgs[0].getAttribute('src'), 'data:image/jpeg;base64,AAAA', '重渲染后的节点也应回填');
  });

  await check('展示口径：同片不同版本合并成一行，脏片名不再原样上屏', async () => {
    const env = makeEnv({});
    let sid = 0;
    env.cineflowSearchHub.start = async (payload) => { sid = payload.searchId; return { ok: true, searchId: sid, total: 5, sources: [
      { sourceId: 'a', name: '甲源', phase: 'waiting', latencyMs: null, count: 0, error: null }
    ] }; };
    env.window.cineflowSearchHub = env.cineflowSearchHub;
    const { initSearchWorkbench, inspectSearchWorkbench: inspect } = loadModule(env);
    initSearchWorkbench({ api: env.window.cineflow, state: {}, escapeHtml: (s) => String(s == null ? '' : s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;') });
    env.searchInput.value = '寄生虫';
    env.__fire('keydown', new Ev('keydown', { key: 'Enter', target: env.searchInput }));
    await flush();
    const mk = (title, norm, year, type, id) => ({ sourceKey: 'a', sourceName: '甲源', vodId: id, title, norm, year, type, poster: '', latencyMs: 300 });
    env.__progress({ searchId: sid, phase: 'source',
      source: { sourceId: 'a', name: '甲源', phase: 'done', latencyMs: 300, count: 5, error: null },
      hits: [
        mk('寄生虫', '寄生虫', '2019', '剧情片', '1'),
        mk('寄生虫国语', '寄生虫国语', '2019', '剧情片', '2'),
        mk('寄生虫保姆', '寄生虫保姆', '2025', '短剧', '3'),
        mk('寄生虫保姆', '寄生虫保姆', '', '爽文短剧', '4'),
        mk('甲$乙', '甲乙', '2024', '短剧', '5')
      ] });
    await flush();
    const view = inspect().viewGroups;
    const titles = view.map((group) => group.title);
    assert.strictEqual(JSON.stringify(titles), JSON.stringify(['寄生虫', '寄生虫保姆', '甲']), '实际 ' + JSON.stringify(titles));

    assert.strictEqual(view[0].hits, 2, '寄生虫应合并为 2 个片源，实际 ' + view[0].hits);

    assert.strictEqual(view[2].base, '甲', '多片名拼接应只留首段，实际 ' + view[2].base);

    const totalHits = inspect().groups.reduce((sum, group) => sum + group.hits, 0);
    assert.strictEqual(totalHits, 5, '片源口径不得丢命中，实际 ' + totalHits);

    assert.ok(view.length < inspect().groups.length, '展示行数应少于片源行数');

    const chip = env.document.getElementById('cf25SearchHub').querySelectorAll('.cf25-chip')[0];
    assert.ok(chip.getAttribute('data-cf25-key').startsWith('v:'), 'chip 应带展示口径 key');
  });

  await check('展示口径：年份不同的续集不会被合并成一行', async () => {
    const env = makeEnv({});
    let sid = 0;
    env.cineflowSearchHub.start = async (payload) => { sid = payload.searchId; return { ok: true, searchId: sid, total: 2, sources: [
      { sourceId: 'a', name: '甲源', phase: 'waiting', latencyMs: null, count: 0, error: null }
    ] }; };
    env.window.cineflowSearchHub = env.cineflowSearchHub;
    const { initSearchWorkbench, inspectSearchWorkbench: inspect } = loadModule(env);
    initSearchWorkbench({ api: env.window.cineflow, state: {}, escapeHtml: (s) => String(s == null ? '' : s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;') });
    env.searchInput.value = '流浪地球';
    env.__fire('keydown', new Ev('keydown', { key: 'Enter', target: env.searchInput }));
    await flush();
    const mk = (title, norm, year, id) => ({ sourceKey: 'a', sourceName: '甲源', vodId: id, title, norm, year, type: '科幻片', poster: '', latencyMs: 300 });
    env.__progress({ searchId: sid, phase: 'source',
      source: { sourceId: 'a', name: '甲源', phase: 'done', latencyMs: 300, count: 2, error: null },
      hits: [mk('流浪地球', '流浪地球', '2019', '1'), mk('流浪地球', '流浪地球', '2025', '2')] });
    await flush();
    const rows = env.document.getElementById('cf25SearchHub').querySelectorAll('.cf25-group');
    assert.strictEqual(rows.length, 2, '两年份应各自成行，实际 ' + rows.length);
    const years = inspect().viewGroups.map((group) => group.year);
    assert.strictEqual(JSON.stringify(years.slice().sort()), JSON.stringify(['2019', '2025']), '实际 ' + JSON.stringify(years));
  });

  await check('安全渲染：片名里的尖括号被转义', async () => {
    const env = makeEnv({});
    let sid = 0;
    env.cineflowSearchHub.start = async (payload) => { sid = payload.searchId; return { ok: true, searchId: sid, total: 1, sources: [{ sourceId: 'a', name: '甲源', phase: 'waiting', latencyMs: null, count: 0, error: null }] }; };
    const { initSearchWorkbench } = loadModule(env);
    initSearchWorkbench({ api: env.window.cineflow, state: {}, escapeHtml: (s) => String(s == null ? '' : s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;') });
    env.searchInput.value = 'x';
    env.__fire('keydown', new Ev('keydown', { key: 'Enter', target: env.searchInput }));
    await flush();
    env.__progress({ searchId: sid, phase: 'source',
      source: { sourceId: 'a', name: '甲源', phase: 'done', latencyMs: 200, count: 1, error: null },
      hits: [{ sourceKey: 'a', sourceName: '甲源', vodId: '9', title: '<img src=x onerror=alert(1)>', norm: 'x', year: '', type: '', poster: '', latencyMs: 200 }] });
    const panel = env.document.getElementById('cf25SearchHub');
    const groups = panel.querySelector('#cf25HubGroups');
    const html = String(groups && groups.innerHTML || '');
    assert.ok(html.length > 0, '分组应已渲染');
    assert.ok(!/<img src=x onerror/.test(html), '原始 HTML 不应出现');
    assert.ok(/&lt;img/.test(html), '应被转义');
  });

  console.log('\n结果：' + passed + ' 通过 / ' + failed + ' 失败\n');
  process.exit(failed ? 1 : 0);
})();
