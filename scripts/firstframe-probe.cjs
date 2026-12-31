'use strict';
/**
 * 首帧加载耗时探针（临时）
 * 用法：npx electron scripts/firstframe-probe.cjs
 */
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

const electron = require('electron');
const { app, BrowserWindow } = electron;

const userData = path.join(__dirname, '..', '.tmp-ff-userdata');
fs.mkdirSync(userData, { recursive: true });
app.setPath('userData', userData);

require('../electron/bootstrap.cjs');

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

app.whenReady().then(async () => {
  let win = null;
  for (let i = 0; i < 160 && !win; i += 1) {
    win = BrowserWindow.getAllWindows()[0] || null;
    if (!win) await wait(250);
  }
  if (!win) { console.log('[probe] 没有窗口'); app.exit(2); return; }
  await wait(1200);
  win.webContents.on('console-message', (_event, level, message) => {
    if (level >= 2) console.log('[renderer]', String(message).slice(0, 200));
  });
  const run = (js) => win.webContents.executeJavaScript(js, true);

  // 联想搜索验证：模拟输入「龙餐馆」，等待联想下拉出现
  try {
    const suggest = await run(`(async () => {
      const input = document.querySelector('#globalSearch');
      input.focus();
      input.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      input.value = '龙餐馆';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 2600));
      const hub = document.querySelector('#cf25SearchHub');
      const tmdb = document.querySelector('#cf25HubTmdb');
      const oldDropdown = document.querySelector('.cf-suggest');
      const hubOpen = hub ? !hub.classList.contains('is-hidden') : false;
      const items = tmdb ? Array.from(tmdb.querySelectorAll('.cf25-tmdb-item b')).map((b) => b.textContent) : [];
      // 空白点击退出验证：click 在 panel 本体上
      let dismissed = false;
      if (hub) {
        hub.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 500));
        dismissed = hub.classList.contains('is-hidden');
      }
      return {
        hubOpen,
        oldDropdownGone: !oldDropdown,
        tmdbVisible: tmdb ? !tmdb.classList.contains('is-hidden') : false,
        count: items.length,
        titles: items,
        innerHead: tmdb ? String(tmdb.innerHTML).slice(0, 260) : '',
        blankClickDismissed: dismissed
      };
    })()`);
    console.log('[probe] 磨砂页联想与退出:', JSON.stringify(suggest));
    await run(`const i = document.querySelector('#globalSearch'); i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true }));`);
  } catch (error) { console.log('[probe] 联想验证异常', error.message); }

  // 鼠标感应滑动守卫验证：详情页叠加时滑动必须停止
  try {
    const glideCheck = await run(`(async () => {
      let rail = null;
      for (let i = 0; i < 20; i += 1) {
        rail = Array.from(document.querySelectorAll('.content-section .movie-rail'))
          .find((r) => r.getBoundingClientRect().width > 0 && r.scrollWidth - r.clientWidth > 1) || null;
        if (rail) break;
        await new Promise((r) => setTimeout(r, 500));
      }
      if (!rail) return { note: 'no rail' };
      const rect = rail.getBoundingClientRect();
      if (rect.width <= 0) {
        const all = Array.from(document.querySelectorAll('.movie-rail')).map((r) => ({
          cls: String(r.className).slice(0, 60),
          w: Math.round(r.getBoundingClientRect().width),
          h: Math.round(r.getBoundingClientRect().height),
          parentCls: String((r.parentElement && r.parentElement.className) || '').slice(0, 50),
          scrollDelta: r.scrollWidth - r.clientWidth
        }));
        return { note: 'rail not visible', rails: all.slice(0, 8), bodyCls: String(document.body.className).slice(0, 80) };
      }
      const x = Math.round(rect.right - 40);
      const y = Math.round(rect.top + rect.height / 2);
      const move = (cx) => document.dispatchEvent(new PointerEvent('pointermove', { clientX: cx, clientY: y, pointerType: 'mouse', bubbles: true }));
      move(x);
      await new Promise((r) => setTimeout(r, 450));
      const state = rail.__cf37State || {};
      const glidingBefore = Boolean(state.gliding);
      const panel = document.querySelector('#detailPanel');
      panel.classList.add('is-open');
      await new Promise((r) => setTimeout(r, 250));
      move(x);
      await new Promise((r) => setTimeout(r, 450));
      const glidingAfter = Boolean(state.gliding);
      const blockedWorks = !glidingAfter;
      panel.classList.remove('is-open');
      return { railFound: true, glidingBefore, glidingAfter, blockedWorks };
    })()`);
    console.log('[probe] 滑动层叠守卫:', JSON.stringify(glideCheck));
  } catch (error) { console.log('[probe] 滑动守卫验证异常', error.message); }

  let resources = [];
  const titles = [['龙餐馆', ''], ['盗梦空间', '2010'], ['流浪地球2', '2023']];
  for (let attempt = 0; attempt < 3 && !resources.length; attempt += 1) {
    const pick = titles[attempt % titles.length];
    try {
      const res = await run(`window.cineflow.findMovieResources({ title: ${JSON.stringify(pick[0])}, year: ${JSON.stringify(pick[1])}, mediaType: 'movie' }, { cursor: 0, limit: 4 })`);
      resources = (res && res.resources) || [];
      console.log('[probe] 资源源返回', resources.length, '条（', pick[0], '）');
    } catch (error) { console.log('[probe] 资源查询异常', error.message); }
    if (!resources.length) await wait(2500);
  }
  if (!resources.length) {
    try {
      const titles = await run(`window.cineflow.searchMovies('龙餐馆', { enrich: false }).then((r) => (Array.isArray(r) ? r : (r && r.results) || []).slice(0, 10).map((x) => x.title || x.name || ''))`);
      console.log('[probe] TMDB 搜索「龙餐馆」返回:', JSON.stringify(titles));
    try {
      const perfInfo = await run(`(() => {
        const titlebar = document.querySelector('.titlebar');
        const hub = document.querySelector('#cf25SearchHub');
        const read = (el) => { try { return getComputedStyle(el).backdropFilter || 'none'; } catch { return '?'; } };
        const hyg = window.__cf68HygieneState || {};
        return { titlebarBlur: titlebar ? read(titlebar) : '?', hubBlur: hub ? read(hub) : '?', hygieneP95: hyg.p95, level: hyg.level };
      })()`);
      console.log('[probe] 毛玻璃降载与长任务:', JSON.stringify(perfInfo));
    } catch (error) { console.log('[probe] perf 采样失败', error.message); }
    } catch (error) { console.log('[probe] TMDB 搜索异常', error.message); }
    try {
      const posters = await run(`performance.getEntriesByType('resource').filter((e) => e.name.indexOf('image.tmdb.org') !== -1).slice(0, 8).map((e) => ({ at: Math.round(e.startTime), ms: Math.round(e.duration), size: e.transferSize }))`);
      console.log('[probe] 海报加载采样（无播放地址，仅海报）', JSON.stringify(posters));
    } catch {  }
    app.exit(3);
    return;
  }

  const pick = () => {
    for (const resource of resources) {
      for (const line of resource.lines || []) {
        for (const episode of line.episodes || []) {
          if (/\.m3u8/i.test(episode.url)) return { resource, line, episode, kind: 'hls' };
        }
      }
    }
    for (const resource of resources) {
      for (const line of resource.lines || []) {
        for (const episode of line.episodes || []) {
          return { resource, line, episode, kind: episode.kind || 'mp4' };
        }
      }
    }
    return null;
  };
  const chosen = pick();
  if (!chosen) { console.log('[probe] 没拿到可播放地址'); app.exit(3); return; }
  const url = chosen.episode.url;
  console.log('[probe] 选中源', chosen.resource.sourceName, '| 线路', chosen.line.name, '| kind', chosen.kind, '| needsResolve', chosen.episode.needsResolve, '|', url.slice(0, 90));

  console.log('[probe] opener 类型', await run('typeof window.__cineflowOpenResourcePlayer'));
  console.log('[probe] 页面标题', await run('document.title'));
  const js = `(async () => {
    try {
      if (typeof window.__cineflowOpenResourcePlayer !== 'function') {
        return { error: 'opener-missing', keys: Object.keys(window).filter((k) => /cineflow/i.test(k)).slice(0, 30) };
      }
    const url = ${JSON.stringify(url)};
    const kind = ${JSON.stringify(chosen.kind)};
    const needsResolve = ${JSON.stringify(Boolean(chosen.episode.needsResolve))};
    const startedAt = performance.now();
    const marks = {};
    const patchIpc = (name) => {
      const bridge = window.cineflow;
      const original = bridge && bridge[name];
      if (typeof original !== 'function') return;
      bridge[name] = function patched(...args) {
        const t0 = performance.now();
        const result = original.apply(this, args);
        Promise.resolve(result).catch(() => {}).finally(() => {
          marks[name + 'Ms'] = Math.round(performance.now() - t0);
          marks[name + 'End'] = Math.round(performance.now() - startedAt);
        });
        return result;
      };
    };
    patchIpc('resolveMediaUrl');
    patchIpc('getMediaProxyUrl');
    const video0 = document.querySelector('#resourcePlayer');
    if (video0) {
      video0.addEventListener('loadstart', () => { marks.loadstart = Math.round(performance.now() - startedAt); }, { once: true });
      video0.addEventListener('loadedmetadata', () => { marks.loadedmetadata = Math.round(performance.now() - startedAt); }, { once: true });
    }
    const originalErr = console.error; console.error = (...a) => { originalErr(...a); };
    window.__cineflowOpenResourcePlayer({ url, kind, needsResolve, title: '盗梦空间', sourceName: 'probe', lineName: 'probe' });
    const video = () => document.querySelector('#resourcePlayer');
    await new Promise((resolve) => {
      const timer = setInterval(() => {
        const v = video();
        if (v && v.readyState >= 2 && v.videoWidth > 0) { marks.firstFrameMs = Math.round(performance.now() - startedAt); clearInterval(timer); resolve(); }
        else if (performance.now() - startedAt > 30000) { marks.firstFrameMs = -1; clearInterval(timer); resolve(); }
      }, 20);
    });
    const entries = performance.getEntriesByType('resource')
      .filter((e) => ['m3u8', 'mpd', '.ts', 'm4s', 'mp4', '.flv', '/media?'].some((s) => e.name.indexOf(s) !== -1))
      .slice(-14)
      .map((e) => ({ at: Math.round(e.startTime - startedAt), ms: Math.round(e.duration), url: e.name.replace(/token=[^&]+/, 'token=*').slice(0, 120), size: e.transferSize }));
    const posterEntries = performance.getEntriesByType('resource')
      .filter((e) => e.name.indexOf('image.tmdb.org') !== -1)
      .slice(0, 8)
      .map((e) => ({ at: Math.round(e.startTime), ms: Math.round(e.duration), size: e.transferSize }));
    let seekResult = { ms: -3, note: 'no video' };
    try {
      const v2 = video();
      if (v2 && Number.isFinite(v2.duration) && v2.duration > 60) {
        seekResult = await new Promise((resolve) => {
          const target = Math.min(v2.duration - 5, v2.currentTime + 600);
          const t0 = performance.now();
          let done = false;
          const onSeeked = () => {
            if (done) return; done = true;
            v2.removeEventListener('seeked', onSeeked);
            resolve({ ms: Math.round(performance.now() - t0), target: Math.round(target), settled: Math.round(v2.currentTime) });
          };
          v2.addEventListener('seeked', onSeeked);
          v2.currentTime = target;
          setTimeout(() => { if (!done) { done = true; resolve({ ms: -2, timeout: true }); } }, 15000);
        });
      }
    } catch (error) {
      seekResult = { ms: -4, note: String(error && error.message) };
    }
    const v = video();
    return {
      marks,
      readyState: v ? v.readyState : -1,
      videoWidth: v ? v.videoWidth : 0,
      currentTime: v ? v.currentTime : -1,
      currentSrc: v ? String(v.currentSrc || v.src || '').slice(0, 140) : '',
      networkState: v ? v.networkState : -1,
      mediaError: v && v.error ? { code: v.error.code, message: v.error.message } : null,
      status: (document.querySelector('#playerStatus') || {}).textContent || '',
      errText: (document.querySelector('#playerError') || {}).textContent || '',
      seekResult,
      posterEntries,
      entries
    };
    } catch (error) {
      return { error: String(error && error.stack || error) };
    }
  })()`;
  try {
    const result = await run(js);
    console.log('[probe] 结果', JSON.stringify(result, null, 2));
  } catch (error) {
    console.log('[probe] 测速异常', error.message);
  }
  console.log('[probe] userData', userData);
  try {
    const metrics = app.getAppMetrics() || [];
    let total = 0;
    const byType = {};
    for (const m of metrics) {
      const ws = Number(m.memory && m.memory.workingSetSize) || 0;
      total += ws;
      byType[m.type] = (byType[m.type] || 0) + ws;
    }
    console.log('[probe] 内存采样 workingSet 总计 ' + Math.round(total / 1024) + 'MB', JSON.stringify(byType));
  } catch (error) {
    console.log('[probe] 内存采样失败', error.message);
  }
  app.exit(0);
}).catch((error) => { console.log('[probe] 失败', error && error.stack); app.exit(1); });
