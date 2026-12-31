import './player-enhance.css';
import {
  ENHANCE_FILTERS,
  MODES,
  buildSvgFilterMarkup,
  cssFilterFor,
  modeLabel,
  nextMode,
  normalizeMode,
  readMode,
  supportsSvgFilters,
  writeMode
} from './player-enhance-core.mjs';

const SVG_HOST_ID = 'cf-player-enhance-svg';
const SYNC_MS = 400;

const runtime = {
  mode: 'off',
  svg: false,
  started: false,
  timer: 0,
  group: null,
  listeners: []
};

function safeStorage() {
  try { return window.localStorage; } catch { return null; }
}

function playerVideo() {
  return document.querySelector('#resourcePlayer');
}

function stageHost() {
  return document.querySelector('#playerStage');
}

function modalOpen() {
  const modal = document.querySelector('#playerModal');
  return !!modal && (modal.classList.contains('is-open') || modal.classList.contains('is-closing'));
}

function ensureSvgDefs() {
  const stage = stageHost();
  if (!stage) return false;
  let existing = stage.querySelector('#' + SVG_HOST_ID);
  if (existing) return true;
  const holder = document.createElement('div');
  holder.innerHTML = buildSvgFilterMarkup();
  const svg = holder.firstElementChild;
  if (!svg) return false;
  stage.insertBefore(svg, stage.firstChild);
  return true;
}

function applyFilters() {
  const video = playerVideo();
  if (!video) return;
  video.classList.remove('cf-pe-hd', 'cf-pe-vivid', 'cf-pe-hd-fallback', 'cf-pe-vivid-fallback');
  const mode = runtime.mode;
  if (mode === 'off') return;
  const useSvg = runtime.svg && ensureSvgDefs();
  video.classList.add(useSvg ? ('cf-pe-' + mode) : ('cf-pe-' + mode + '-fallback'));
}

function updateButtons() {
  if (!runtime.group) return;
  for (const button of runtime.group.querySelectorAll('[data-pe-mode]')) {
    const pressed = button.getAttribute('data-pe-mode') === runtime.mode;
    button.setAttribute('aria-pressed', pressed ? 'true' : 'false');
  }
  runtime.group.setAttribute('data-mode', runtime.mode);
}

function ensureGroup() {
  const actions = document.querySelector('#playerModal .player-actions');
  if (!actions) return null;
  let group = actions.querySelector('.cf-pe-group');
  if (!group) {
    group = document.createElement('div');
    group.className = 'cf-pe-group';
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', '画质增强');
    for (const mode of MODES) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'cf-pe-btn';
      button.setAttribute('data-pe-mode', mode);
      button.setAttribute('aria-pressed', mode === runtime.mode ? 'true' : 'false');
      button.title = ENHANCE_FILTERS[mode].hint;
      button.textContent = ENHANCE_FILTERS[mode].label;
      button.addEventListener('click', () => setPlayerEnhanceMode(mode));
      group.appendChild(button);
    }
    actions.insertBefore(group, actions.firstChild);
  }
  runtime.group = group;
  return group;
}

export function getPlayerEnhanceMode() {
  return runtime.mode;
}

export function getPlayerEnhanceLabel() {
  return modeLabel(runtime.mode);
}

export function setPlayerEnhanceMode(value, options = {}) {
  runtime.mode = normalizeMode(value);
  if (options.persist !== false) writeMode(safeStorage(), runtime.mode);
  applyFilters();
  updateButtons();
  return runtime.mode;
}

export function cyclePlayerEnhanceMode() {
  return setPlayerEnhanceMode(nextMode(runtime.mode));
}

export function syncPlayerEnhance() {
  if (!modalOpen()) return;
  ensureGroup();
  updateButtons();
  const video = playerVideo();
  if (!video) return;
  const expected = runtime.mode === 'off' ? [] : (runtime.svg ? ['cf-pe-' + runtime.mode] : ['cf-pe-' + runtime.mode + '-fallback']);
  const missing = expected.some((name) => !video.classList.contains(name));
  const stray = ['cf-pe-hd', 'cf-pe-vivid', 'cf-pe-hd-fallback', 'cf-pe-vivid-fallback']
    .some((name) => !expected.includes(name) && video.classList.contains(name));
  if (missing || stray) applyFilters();
  if (runtime.mode !== 'off' && runtime.svg && !stageHost()?.querySelector('#' + SVG_HOST_ID)) applyFilters();
}

function cleanupListeners() {
  for (const off of runtime.listeners) {
    try { off(); } catch {}
  }
  runtime.listeners = [];
}

export function initPlayerEnhance() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  if (runtime.started) return true;
  runtime.started = true;
  runtime.svg = supportsSvgFilters(document);
  runtime.mode = readMode(safeStorage());

  const video = playerVideo();
  if (video) {
    for (const eventName of ['loadstart', 'loadedmetadata', 'emptied', 'playing']) {
      const handler = () => { applyFilters(); };
      video.addEventListener(eventName, handler);
      runtime.listeners.push(() => video.removeEventListener(eventName, handler));
    }
  }

  const onUnload = () => {
    clearInterval(runtime.timer);
    cleanupListeners();
  };
  window.addEventListener('beforeunload', onUnload);
  runtime.listeners.push(() => window.removeEventListener('beforeunload', onUnload));

  runtime.timer = window.setInterval(syncPlayerEnhance, SYNC_MS);
  if (runtime.timer && typeof runtime.timer.unref === 'function') runtime.timer.unref();

  ensureGroup();
  updateButtons();
  applyFilters();
  return true;
}

export const PLAYER_ENHANCE_CSS_FILTER = cssFilterFor;
