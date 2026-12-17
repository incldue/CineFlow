'use strict';

const telemetry = safeRequire('./telemetry.cjs');

function safeRequire(id) {
  try {
    return require(id);
  } catch {
    return null;
  }
}

const CONTRACT = {
  'player:resolveMediaUrl': { kind: 'read', cacheTtl: 15 * 60 * 1000, negativeTtl: 45 * 1000, dedupe: true, priority: 'play' },
  'player:getMediaProxyUrl': { kind: 'read', cacheTtl: 30 * 60 * 1000, dedupe: true, priority: 'play' },
  'media:prewarm': { kind: 'write', cacheTtl: 0, dedupe: true, priority: 'play' },
  'tmdb:details': { kind: 'read', cacheTtl: 5 * 60 * 1000, dedupe: true, priority: 'detail' },
  'tmdb:initial': { kind: 'read', cacheTtl: 2 * 60 * 1000, dedupe: true, priority: 'detail' },
  'tmdb:search': { kind: 'read', cacheTtl: 60 * 1000, dedupe: true, priority: 'search' },
  'tmdb:discover': { kind: 'read', cacheTtl: 60 * 1000, dedupe: true, priority: 'search' },
  'tmdb:recommendByMovie': { kind: 'read', cacheTtl: 5 * 60 * 1000, dedupe: true, priority: 'detail' },
  'resources:findMovieFiltered': { kind: 'read', cacheTtl: 0, dedupe: true, priority: 'resources' },
  'cf:m2:movy-list': { kind: 'read', cacheTtl: 10 * 60 * 1000, dedupe: true, priority: 'play' },
  'cf:m2:movy-sources': { kind: 'read', cacheTtl: 5 * 60 * 1000, dedupe: true, priority: 'play' },
  'cf:m2:movy-probe': { kind: 'read', cacheTtl: 2 * 60 * 1000, dedupe: true, priority: 'play' },
  'cf:searchHub:status': { kind: 'read', cacheTtl: 0, dedupe: true, priority: 'search' }
};

const state = {
  installed: false,
  wrapped: [],
  cache: new Map(),
  inflight: new Map(),
  metrics: new Map(),
  retries: 0
};

function keyOf(channel, args) {
  try {
    return channel + '|' + JSON.stringify(args);
  } catch {
    return channel + '|' + String(args && args[0]);
  }
}

function bump(channel, ms, cached) {
  let row = state.metrics.get(channel);
  if (!row) {
    row = { count: 0, totalMs: 0, maxMs: 0, cached: 0, errors: 0, samples: [] };
    state.metrics.set(channel, row);
  }
  row.count += 1;
  row.totalMs += ms;
  row.maxMs = Math.max(row.maxMs, ms);
  if (cached) row.cached += 1;
  row.samples.push(ms);
  if (row.samples.length > 64) row.samples.shift();
  if (row.count % 40 === 0) {
    telemetry?.record?.('ipc.metric', {
      channel,
      count: row.count,
      avgMs: Math.round(row.totalMs / row.count),
      maxMs: Math.round(row.maxMs),
      cached: row.cached
    });
  }
}

function pct(samples, ratio) {
  if (!samples.length) return 0;
  const sorted = samples.slice().sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.round((sorted.length - 1) * ratio)));
  return Math.round(sorted[index]);
}

function pruneCache(now) {
  if (state.cache.size < 400) return;
  for (const [key, entry] of state.cache) {
    if (!entry || entry.expiresAt <= now) state.cache.delete(key);
  }
  while (state.cache.size > 300) {
    const first = state.cache.keys().next();
    if (first.done) break;
    state.cache.delete(first.value);
  }
}

function describe() {
  return Object.entries(CONTRACT).map(([channel, spec]) => {
    const row = state.metrics.get(channel);
    return {
      channel,
      kind: spec.kind,
      priority: spec.priority,
      cacheTtl: spec.cacheTtl,
      dedupe: Boolean(spec.dedupe),
      wrapped: state.wrapped.includes(channel),
      calls: row ? row.count : 0,
      avgMs: row ? Math.round(row.totalMs / row.count) : 0,
      maxMs: row ? Math.round(row.maxMs) : 0,
      p95Ms: row ? pct(row.samples, 0.95) : 0,
      cached: row ? row.cached : 0
    };
  });
}

function scheduleRetries(ipcMain) {
  if (state.retries >= 8) return;
  state.retries += 1;
  const delay = 1200 * state.retries;
  const timer = setTimeout(() => {
    try {
      state.installed = false;
      installFastIpc(ipcMain);
    } catch {
      state.installed = true;
    }
  }, delay);
  if (timer && typeof timer.unref === 'function') timer.unref();
}

function installFastIpc(ipcMain) {
  try {
    const handlers = ipcMain && ipcMain._invokeHandlers;
    if (!handlers || typeof handlers.get !== 'function') return { wrapped: 0, total: Object.keys(CONTRACT).length };
    if (state.installed) return { wrapped: state.wrapped.length, total: Object.keys(CONTRACT).length };

    for (const [channel, spec] of Object.entries(CONTRACT)) {
      if (state.wrapped.includes(channel)) continue;
      const original = handlers.get(channel);
      if (typeof original !== 'function') continue;

      handlers.set(channel, async (event, ...args) => {
        const now = Date.now();
        const key = keyOf(channel, args);
        pruneCache(now);

        if (spec.cacheTtl > 0) {
          const hit = state.cache.get(key);
          if (hit && hit.expiresAt > now) {
            bump(channel, 0, true);
            return hit.value;
          }
        }

        if (spec.dedupe) {
          const running = state.inflight.get(key);
          if (running) {
            const value = await running;
            bump(channel, 0, true);
            return value;
          }
        }

        const startedAt = Date.now();
        const run = (async () => {
          try {
            const value = await original(event, ...args);
            if (spec.cacheTtl > 0) {
              state.cache.set(key, { value, expiresAt: Date.now() + spec.cacheTtl });
            } else if (spec.negativeTtl) {
              state.cache.set(key, { value, expiresAt: Date.now() + spec.negativeTtl });
            }
            return value;
          } catch (error) {
            const row = state.metrics.get(channel);
            if (row) row.errors += 1;
            throw error;
          } finally {
            state.inflight.delete(key);
          }
        })();

        if (spec.dedupe) state.inflight.set(key, run);
        const value = await run;
        bump(channel, Date.now() - startedAt, false);
        return value;
      });
      state.wrapped.push(channel);
    }

    if (!handlers.get('cf:ipc:contract')) {
      handlers.set('cf:ipc:contract', async () => ({ channels: describe(), installedAt: Date.now() }));
    }
    if (!handlers.get('cf:ipc:flush')) {
      handlers.set('cf:ipc:flush', async () => {
        const dropped = state.cache.size;
        state.cache.clear();
        return { dropped };
      });
    }

    state.installed = true;
    scheduleRetries(ipcMain);
    return { wrapped: state.wrapped.length, total: Object.keys(CONTRACT).length };
  } catch (error) {
    return { wrapped: state.wrapped.length, total: Object.keys(CONTRACT).length, error: String(error && error.message) };
  }
}

module.exports = { installFastIpc, describe, CONTRACT, _state: state };
