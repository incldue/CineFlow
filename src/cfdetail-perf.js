import './cfdetail-perf.css';

const POLL_MS = 250;
const WARM_TTL_MS = 5 * 60 * 1000;

export function initDetailPerf() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  if (window.__cfDetailPerf) return true;

  let open = false;
  let openedAt = 0;
  let warmedKey = '';
  let touched = new WeakSet();
  let timer = 0;
  let lastWarm = null;

  const panel = () => document.querySelector('#detailPanel');
  const content = () => document.querySelector('#detailContent');

  function imageMode() {
    const root = content();
    if (!root) return;
    const images = root.querySelectorAll('img');
    let index = 0;
    for (const img of images) {
      index += 1;
      if (touched.has(img)) continue;
      touched.add(img);
      if (index > 2) {
        img.loading = 'lazy';
        img.fetchPriority = 'low';
      } else {
        img.loading = 'eager';
        img.fetchPriority = 'high';
      }
      img.decoding = 'async';
    }
  }

  function detailPayload() {
    const root = content();
    if (!root) return null;
    const holder = root.querySelector('[data-movie-id]');
    const idText = holder?.dataset?.movieId || root.dataset?.movieId || '';
    const id = Number(idText);
    if (!Number.isFinite(id) || id <= 0) return null;
    const mediaType = (holder?.dataset?.mediaType || root.dataset?.mediaType) === 'tv' ? 'tv' : 'movie';
    const title = (root.querySelector('.detail-title, h2, h3')?.textContent || '').trim();
    if (!title) return null;
    const meta = (root.querySelector('.detail-meta, .detail-subtitle, p')?.textContent || '').trim();
    const yearMatch = meta.match(/(19|20)\d{2}/);
    return {
      id,
      mediaType,
      title,
      originalTitle: title,
      releaseDate: yearMatch ? yearMatch[0] + '-01-01' : '',
      year: yearMatch ? yearMatch[0] : ''
    };
  }

  function warmResources() {
    const api = window.cineflow;
    if (!api || typeof api.findMovieResources !== 'function') return;
    const payload = detailPayload();
    if (!payload) return;
    const key = payload.id + ':' + payload.mediaType;
    if (key === warmedKey) return;
    warmedKey = key;
    lastWarm = { key: key, payload: payload, at: 0, ok: false };
    window.setTimeout(() => {
      try {
        const run = api.findMovieResources(payload, { cursor: 0, limit: 6 });
        if (run && typeof run.catch === 'function') run.catch(() => {});
        lastWarm.at = Date.now();
      } catch {}
    }, 120);
  }

  function tick() {
    const node = panel();
    const isOpen = !!node && node.classList.contains('is-open');
    if (isOpen && !open) {
      open = true;
      openedAt = Date.now();
      warmedKey = '';
      imageMode();
      warmResources();
      return;
    }
    if (!isOpen) {
      open = false;
      return;
    }
    if (Date.now() - openedAt < 1500) imageMode();
  }

  tick();
  timer = window.setInterval(tick, POLL_MS);

  window.__cfDetailPerf = {
    stop() {
      window.clearInterval(timer);
    },
    warm: warmResources,
    lastWarm: () => lastWarm,
    payload: detailPayload
  };
  return true;
}
