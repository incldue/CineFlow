import './player-fullscreen-bar.css';
import {
  FSB_HIDE_DELAY_MS,
  FSB_IDLE_CLASS,
  FSB_READY_CLASS,
  clamp,
  formatClock,
  progressPercent,
  seekSeconds,
  shouldAutoHide
} from './player-fullscreen-core.mjs';

const BAR_ID = 'cf-fullscreen-bar';
const ENTRY_ID = 'cf-fsb-toggle';
const SEEK_MAX = 1000;

const ICONS = {
  play: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M8 5v14l11-7z" fill="currentColor"/></svg>',
  pause: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M6 5h4v14H6zM14 5h4v14h-4z" fill="currentColor"/></svg>',
  volume: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4zm12.5 3a4.5 4.5 0 0 0-2.5-4.03v8.06A4.5 4.5 0 0 0 16.5 12z" fill="currentColor"/></svg>',
  mute: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4zm14.6 3 2.2-2.2-1.4-1.4-2.2 2.2-2.2-2.2-1.4 1.4 2.2 2.2-2.2 2.2 1.4 1.4 2.2-2.2 2.2 2.2 1.4-1.4-2.2-2.2z" fill="currentColor"/></svg>',
  more: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><circle cx="5" cy="12" r="1.8" fill="currentColor"/><circle cx="12" cy="12" r="1.8" fill="currentColor"/><circle cx="19" cy="12" r="1.8" fill="currentColor"/></svg>',
  exit: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>'
};

const runtime = {
  started: false,
  active: false,
  stage: null,
  bar: null,
  video: null,
  controlsBefore: true,
  idle: false,
  dragging: false,
  hovering: false,
  pendingSeek: null,
  hideTimer: 0,
  raf: 0,
  lastPaint: ''
};

function stageElement() {
  return document.querySelector('#playerStage');
}

function videoElement() {
  return document.querySelector('#resourcePlayer') || document.querySelector('#playerStage video');
}

function fullscreenElement() {
  return document.fullscreenElement || document.webkitFullscreenElement || null;
}

function playerMenuOpen() {
  const menu = window.__cfPlayerMore?.menu?.();
  return !!(menu && !menu.classList.contains('is-hidden'));
}

function paintTime(video) {
  if (!runtime.bar) return;
  const time = runtime.bar.querySelector('[data-fsb="time"]');
  const duration = video && Number.isFinite(video.duration) ? video.duration : 0;
  const current = video && Number.isFinite(video.currentTime) ? video.currentTime : 0;
  const text = formatClock(current) + ' / ' + formatClock(duration);
  if (time && time.textContent !== text) time.textContent = text;
}

function paintProgress(video) {
  if (!runtime.bar) return;
  const seek = runtime.bar.querySelector('[data-fsb="seek"]');
  if (!seek) return;
  const duration = video && Number.isFinite(video.duration) ? video.duration : 0;
  const current = video && Number.isFinite(video.currentTime) ? video.currentTime : 0;
  // 拖动中用滑块值；松手后到 seeked 前用目标时间，避免进度条先跳回旧位置再等待
  const displayTime = runtime.dragging
    ? null
    : (runtime.pendingSeek != null && Number.isFinite(runtime.pendingSeek) ? runtime.pendingSeek : current);
  const pct = runtime.dragging ? Number(seek.value) / SEEK_MAX * 100 : progressPercent(displayTime, duration);
  if (pct !== runtime.lastPaint) {
    seek.style.setProperty('--cf-fsb-pct', pct.toFixed(2) + '%');
    runtime.lastPaint = pct;
  }
  if (!runtime.dragging) {
    const value = Math.round(pct * SEEK_MAX / 100);
    if (Number(seek.value) !== value) seek.value = String(value);
  }
  seek.disabled = !(duration > 0);
}

function paint() {
  const video = runtime.video || videoElement();
  if (!video) return;
  paintProgress(video);
  paintTime(video);
}

function syncPlayState() {
  if (!runtime.bar) return;
  const video = runtime.video;
  const playing = !!(video && !video.paused && !video.ended);
  const toggle = runtime.bar.querySelector('[data-fsb="toggle"]');
  if (toggle) {
    const next = playing ? 'pause' : 'play';
    if (toggle.dataset.state !== next) {
      toggle.dataset.state = next;
      toggle.innerHTML = playing ? ICONS.pause : ICONS.play;
      toggle.setAttribute('aria-label', playing ? '暂停' : '播放');
    }
  }
  const mute = runtime.bar.querySelector('[data-fsb="mute"]');
  if (mute && video) {
    const next = video.muted || video.volume === 0 ? 'mute' : 'volume';
    if (mute.dataset.state !== next) {
      mute.dataset.state = next;
      mute.innerHTML = next === 'mute' ? ICONS.mute : ICONS.volume;
      mute.setAttribute('aria-label', next === 'mute' ? '取消静音' : '静音');
    }
  }
}

function scheduleHide() {
  window.clearTimeout(runtime.hideTimer);
  const video = runtime.video;
  const paused = !video || video.paused || video.ended;
  if (!shouldAutoHide({ paused, dragging: runtime.dragging, menuOpen: playerMenuOpen(), hovering: runtime.hovering })) return;
  runtime.hideTimer = window.setTimeout(() => {
    runtime.idle = true;
    runtime.stage?.classList.add(FSB_IDLE_CLASS);
  }, FSB_HIDE_DELAY_MS);
}

function wake() {
  if (!runtime.active) return;
  window.clearTimeout(runtime.hideTimer);
  if (runtime.idle) {
    runtime.idle = false;
    runtime.stage?.classList.remove(FSB_IDLE_CLASS);
  }
  scheduleHide();
}

function togglePlay(video) {
  const target = video || runtime.video || videoElement();
  if (!target) return;
  if (target.paused || target.ended) {
    const played = target.play?.();
    if (played && typeof played.catch === 'function') played.catch(() => {});
  } else {
    target.pause?.();
  }
}

function seekBy(seconds) {
  const video = runtime.video;
  if (!video || !Number.isFinite(video.duration)) return;
  video.currentTime = clamp((Number(video.currentTime) || 0) + seconds, 0, Math.max(0, video.duration - 0.05));
}

function openMore(button) {
  const api = window.__cfPlayerMore;
  if (!api || typeof api.open !== 'function') return;
  const rect = button.getBoundingClientRect();
  api.open(rect.right - 8, rect.top - 6);
}

function commitSeek(seek) {
  const video = runtime.video;
  if (!video || !seek) return;
  const target = seekSeconds(seek.value, video.duration);
  if (Number.isFinite(target) && target >= 0) {
    runtime.pendingSeek = target;
    try { video.currentTime = target; } catch { }
  }
  runtime.lastPaint = -1;
  paint();
}

function ensureBar() {
  const stage = stageElement();
  if (!stage) return null;
  let bar = stage.querySelector('#' + BAR_ID);
  if (!bar) {
    bar = document.createElement('div');
    bar.id = BAR_ID;
    bar.className = 'cf-fsb';
    bar.hidden = true;
    bar.setAttribute('role', 'group');
    bar.setAttribute('aria-label', '全屏播放控制');
    bar.innerHTML = '<div class="cf-fsb-progress"><input class="cf-fsb-range" data-fsb="seek" type="range" min="0" max="' + SEEK_MAX + '" step="1" value="0" aria-label="播放进度" /></div>'
      + '<div class="cf-fsb-row">'
      + '<button type="button" class="cf-fsb-btn" data-fsb="toggle" aria-label="播放">' + ICONS.play + '</button>'
      + '<span class="cf-fsb-time" data-fsb="time">0:00 / 0:00</span>'
      + '<span class="cf-fsb-grow"></span>'
      + '<button type="button" class="cf-fsb-btn" data-fsb="mute" aria-label="静音">' + ICONS.volume + '</button>'
      + '<button type="button" class="cf-fsb-btn" data-fsb="more" aria-label="更多">' + ICONS.more + '</button>'
      + '<button type="button" class="cf-fsb-btn" data-fsb="exit" aria-label="退出全屏">' + ICONS.exit + '</button>'
      + '</div>';
    const seek = bar.querySelector('[data-fsb="seek"]');
    bar.addEventListener('click', (event) => {
      const button = event.target.closest?.('[data-fsb]');
      if (!button || button === seek) return;
      const action = button.getAttribute('data-fsb');
      if (action === 'toggle') togglePlay();
      if (action === 'mute' && runtime.video) runtime.video.muted = !runtime.video.muted;
      if (action === 'exit') document.exitFullscreen?.();
      if (action === 'more') openMore(button);
      wake();
    });
    bar.addEventListener('pointerenter', () => {
      runtime.hovering = true;
      wake();
    });
    bar.addEventListener('pointerleave', () => {
      runtime.hovering = false;
      wake();
    });
    seek.addEventListener('pointerdown', () => {
      runtime.dragging = true;
      wake();
    });
    seek.addEventListener('input', () => {
      const video = runtime.video;
      const duration = video && Number.isFinite(video.duration) ? video.duration : 0;
      const pct = Number(seek.value) / SEEK_MAX * 100;
      seek.style.setProperty('--cf-fsb-pct', pct.toFixed(2) + '%');
      runtime.lastPaint = pct;
      const videoTime = video ? formatClock(seekSeconds(seek.value, duration)) : '0:00';
      const time = bar.querySelector('[data-fsb="time"]');
      if (time && video) time.textContent = videoTime + ' / ' + formatClock(duration);
    });
    seek.addEventListener('change', () => {
      commitSeek(seek);
      runtime.dragging = false;
      wake();
    });
    seek.addEventListener('pointerup', () => {
      if (!runtime.dragging) return;
      runtime.dragging = false;
      wake();
    });
    stage.appendChild(bar);
  }
  return bar;
}

function ensureEntry() {
  const actions = document.querySelector('#playerModal .player-actions');
  if (!actions) return null;
  let button = actions.querySelector('#' + ENTRY_ID);
  if (!button) {
    button = document.createElement('button');
    button.id = ENTRY_ID;
    button.type = 'button';
    button.className = 'secondary-button cf-fsb-entry';
    button.textContent = '全屏';
    button.addEventListener('click', () => {
      if (fullscreenElement()) document.exitFullscreen?.();
      else (stageElement() || videoElement())?.requestFullscreen?.();
    });
    const primary = actions.querySelector('.primary-button');
    if (primary) actions.insertBefore(button, primary);
    else actions.appendChild(button);
  }
  const label = fullscreenElement() ? '退出全屏' : '全屏';
  if (button.textContent !== label) button.textContent = label;
  return button;
}

const boundVideos = new WeakSet();

function bindVideo(video) {
  if (!video) return;
  runtime.video = video;
  if (boundVideos.has(video)) return;
  boundVideos.add(video);
  const sync = () => {
    // seek 完成（seeking 结束）后回退到真实 currentTime 显示
    if (runtime.pendingSeek != null && !video.seeking) runtime.pendingSeek = null;
    syncPlayState();
    paint();
  };
  ['play', 'pause', 'ended', 'durationchange', 'loadedmetadata', 'volumechange', 'ratechange', 'seeked'].forEach((name) => {
    video.addEventListener(name, sync);
  });
  video.addEventListener('timeupdate', () => { if (!runtime.dragging) paint(); });
}

function startLoop() {
  if (runtime.raf) return;
  const loop = () => {
    if (!runtime.active) { runtime.raf = 0; return; }
    paint();
    runtime.raf = window.requestAnimationFrame(loop);
  };
  runtime.raf = window.requestAnimationFrame(loop);
}

function stopLoop() {
  if (runtime.raf) window.cancelAnimationFrame(runtime.raf);
  runtime.raf = 0;
}

function onStageActivity() {
  wake();
}

function onStageClick(event) {
  if (!runtime.active) return;
  if (runtime.bar && runtime.bar.contains(event.target)) return;
  const target = event.target;
  const stage = runtime.stage;
  const video = runtime.video;
  if (target === video || target === stage) {
    togglePlay(video);
    wake();
  }
}

function attach() {
  const stage = stageElement();
  const video = videoElement();
  if (!stage || !video) return false;
  const bar = ensureBar();
  if (!bar) return false;
  runtime.stage = stage;
  runtime.active = true;
  runtime.idle = false;
  runtime.lastPaint = -1;
  runtime.bar = bar;
  runtime.controlsBefore = video.controls;
  video.controls = false;
  runtime.bar.hidden = false;
  stage.classList.add(FSB_READY_CLASS);
  stage.classList.remove(FSB_IDLE_CLASS);
  bindVideo(video);
  syncPlayState();
  paint();
  startLoop();
  wake();
  return true;
}

function detach() {
  runtime.active = false;
  runtime.idle = false;
  runtime.dragging = false;
  runtime.hovering = false;
  window.clearTimeout(runtime.hideTimer);
  stopLoop();
  const stage = runtime.stage;
  const bar = runtime.bar;
  const video = runtime.video;
  if (bar) bar.hidden = true;
  stage?.classList.remove(FSB_READY_CLASS, FSB_IDLE_CLASS);
  if (video) {
    try { video.controls = runtime.controlsBefore !== false; } catch { }
  }
  runtime.video = null;
  runtime.bar = bar;
  ensureEntry();
}

function sync() {
  const fsEl = fullscreenElement();
  const stage = stageElement();
  const video = videoElement();
  // 只有 #playerStage 全屏才接管控制条；video 自身全屏保持原生控件，避免二次全屏失败
  const active = !!fsEl && !!stage && fsEl === stage;
  if (active && !runtime.active) attach();
  else if (!active && runtime.active) detach();
  else if (runtime.active) {
    if (runtime.stage !== stage) runtime.stage = stage;
    if (video && video !== runtime.video) bindVideo(video);
    syncPlayState();
    paint();
    wake();
  }
  ensureEntry();
}

function onKeydown(event) {
  if (!runtime.active) return;
  const tag = String(event.target?.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
  const video = runtime.video;
  if (!video) return;
  if (event.code === 'Space') {
    if (tag === 'button') return;
    event.preventDefault();
    togglePlay(video);
    wake();
  } else if (event.code === 'ArrowLeft' || event.code === 'ArrowRight') {
    event.preventDefault();
    seekBy(event.code === 'ArrowLeft' ? -5 : 5);
    wake();
  } else if (event.code === 'ArrowUp' || event.code === 'ArrowDown') {
    event.preventDefault();
    video.volume = clamp((Number(video.volume) || 0) + (event.code === 'ArrowUp' ? 0.1 : -0.1), 0, 1);
    wake();
  } else if (event.code === 'KeyM') {
    video.muted = !video.muted;
    wake();
  } else if (event.code === 'KeyF') {
    event.preventDefault();
    document.exitFullscreen?.();
  }
}

function onDoubleClick(event) {
  if (!runtime.active) return;
  if (runtime.bar && runtime.bar.contains(event.target)) return;
  const target = event.target;
  if (target !== runtime.video && target !== runtime.stage) return;
  document.exitFullscreen?.();
}

export function initPlayerFullscreenBar() {
  try {
    if (typeof window === 'undefined' || typeof document === 'undefined') return false;
    if (runtime.started) return true;
    runtime.started = true;
    document.addEventListener('fullscreenchange', sync);
    document.addEventListener('webkitfullscreenchange', sync);
    document.addEventListener('keydown', onKeydown, true);
    const stage = stageElement();
    stage?.addEventListener('pointermove', onStageActivity, { passive: true });
    stage?.addEventListener('pointerdown', onStageActivity, { passive: true });
    stage?.addEventListener('click', onStageClick);
    stage?.addEventListener('dblclick', onDoubleClick);
    sync();
    ensureEntry();
    runtime.stage = stage;
    const observer = new MutationObserver(() => { ensureEntry(); if (runtime.active) syncPlayState(); });
    const modal = document.querySelector('#playerModal');
    if (modal) observer.observe(modal, { childList: true, subtree: true });
    window.__cfFullscreenBar = { sync, wake, active: () => runtime.active, bar: () => runtime.bar };
    return true;
  } catch (error) {
    return false;
  }
}
