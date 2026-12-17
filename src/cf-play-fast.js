import { installIpcClient } from './cf-ipc-client.js';

const WRAP_POLL_MS = 800;
const WARM_HOSTS = new Set();

function safe(fn, label) {
  try {
    return fn();
  } catch (error) {
    return null;
  }
}

export function initPlayFast() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  if (window.__cfPlayFast) return true;
  installIpcClient();

  const state = { wrapped: false, warmed: 0, lastUrl: '' };
  let timer = 0;

  function warm(url) {
    const text = String(url || '').trim();
    if (!/^https?:\/\//i.test(text)) return;
    if (state.lastUrl === text) return;
    state.lastUrl = text;
    state.warmed += 1;
    safe(() => window.__cfIpc.resolve(text).catch(() => null));
    safe(() => window.__cfIpc.prewarm([text], 1).catch(() => null));
    try {
      const host = new URL(text).host;
      if (host && !WARM_HOSTS.has(host)) WARM_HOSTS.add(host);
    } catch {}
  }

  function wrapOpen() {
    try {
      const original = window.__cineflowOpenResourcePlayer;
      if (typeof original !== 'function') return false;
      if (original.__cfFastWrapped) {
        state.wrapped = true;
        return true;
      }
      const wrapped = function (payload, ...rest) {
        safe(() => warm(payload && payload.url));
        return original.call(this, payload, ...rest);
      };
      wrapped.__cfFastWrapped = true;
      window.__cineflowOpenResourcePlayer = wrapped;
      state.wrapped = window.__cineflowOpenResourcePlayer === wrapped;
      return state.wrapped;
    } catch {
      return false;
    }
  }

  function nudgeFirstFrame() {
    const modal = document.querySelector('#playerModal');
    if (!modal || !modal.classList.contains('is-open')) return;
    const video = document.querySelector('#resourcePlayer');
    if (!video) return;
    if (video.preload !== 'auto') video.preload = 'auto';
  }

  function tick() {
    wrapOpen();
    nudgeFirstFrame();
  }

  tick();
  timer = window.setInterval(tick, WRAP_POLL_MS);

  window.__cfPlayFast = {
    warm,
    state: () => ({ wrapped: state.wrapped, warmed: state.warmed, lastUrl: state.lastUrl, hosts: [...WARM_HOSTS] }),
    stop() {
      window.clearInterval(timer);
    }
  };
  return true;
}
