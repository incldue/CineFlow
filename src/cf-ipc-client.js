export const CHANNELS = {
  resolveMediaUrl: 'player:resolveMediaUrl',
  mediaProxyUrl: 'player:getMediaProxyUrl',
  prewarmMedia: 'media:prewarm',
  details: 'tmdb:details',
  initial: 'tmdb:initial',
  search: 'tmdb:search',
  recommend: 'tmdb:recommendByMovie',
  resources: 'resources:findMovieFiltered',
  movyList: 'cf:m2:movy-list',
  movySources: 'cf:m2:movy-sources',
  movyProbe: 'cf:m2:movy-probe',
  contract: 'cf:ipc:contract'
};

const INFLIGHT = new Map();
const STATS = new Map();
const DEFAULT_TIMEOUT = 20000;

function stats(channel) {
  let row = STATS.get(channel);
  if (!row) {
    row = { count: 0, totalMs: 0, maxMs: 0, timeouts: 0, errors: 0 };
    STATS.set(channel, row);
  }
  return row;
}

function record(channel, ms, kind) {
  const row = stats(channel);
  row.count += 1;
  row.totalMs += ms;
  row.maxMs = Math.max(row.maxMs, ms);
  if (kind === 'timeout') row.timeouts += 1;
  if (kind === 'error') row.errors += 1;
}

function keyOf(channel, args) {
  try {
    return channel + '|' + JSON.stringify(args);
  } catch {
    return channel + '|' + String(args && args[0]);
  }
}

export function call(channel, args = [], options = {}) {
  const timeout = Number(options.timeout) > 0 ? Number(options.timeout) : DEFAULT_TIMEOUT;
  const key = options.dedupe === false ? '' : keyOf(channel, args);
  if (key) {
    const running = INFLIGHT.get(key);
    if (running) return running;
  }
  const startedAt = Date.now();
  const task = (async () => {
    let timer = 0;
    try {
      const api = options.api || window.cineflow || {};
      const fn = options.fn || api[options.method || ''];
      if (typeof fn !== 'function') throw new Error('channel unavailable: ' + channel);
      const settled = await Promise.race([
        Promise.resolve(fn(...args)),
        new Promise((_, reject) => {
          timer = window.setTimeout(() => reject(new Error('ipc timeout: ' + channel)), timeout);
        })
      ]);
      record(channel, Date.now() - startedAt, 'ok');
      return settled;
    } catch (error) {
      record(channel, Date.now() - startedAt, /timeout/.test(String(error && error.message)) ? 'timeout' : 'error');
      throw error;
    } finally {
      if (timer) window.clearTimeout(timer);
      if (key) INFLIGHT.delete(key);
    }
  })();
  if (key) INFLIGHT.set(key, task);
  return task;
}

export function snapshot() {
  const out = {};
  for (const [channel, row] of STATS) {
    out[channel] = {
      count: row.count,
      avgMs: row.count ? Math.round(row.totalMs / row.count) : 0,
      maxMs: Math.round(row.maxMs),
      timeouts: row.timeouts,
      errors: row.errors
    };
  }
  return out;
}

export function installIpcClient() {
  if (typeof window === 'undefined') return false;
  if (window.__cfIpc) return true;
  window.__cfIpc = {
    channels: CHANNELS,
    call,
    stats: snapshot,
    resolve: (url) => call(CHANNELS.resolveMediaUrl, [url], { method: 'resolveMediaUrl', api: window.cineflow }),
    proxyUrl: (url) => call(CHANNELS.mediaProxyUrl, [url], { method: 'getMediaProxyUrl', api: window.cineflow }),
    prewarm: (urls, deepCount = 1) => call(CHANNELS.prewarmMedia, [urls, deepCount], { method: 'prewarmMedia', api: window.cineflowFast, dedupe: false }),
    details: (id, options) => call(CHANNELS.details, [id, options], { method: 'getMovieDetails', api: window.cineflow })
  };
  return true;
}
