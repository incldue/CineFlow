'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const CONFIG_FILE = 'cineflow-external-player.json';

const KNOWN_PLAYERS = [
  { id: 'mpv', name: 'mpv', command: 'mpv', args: ['--force-window=yes', '--keep-open=yes', '{url}'], mediaOnly: true },
  { id: 'vlc', name: 'VLC', command: 'vlc', args: ['--started-from-file', '{url}'], mediaOnly: true },
  { id: 'celluloid', name: 'Celluloid', command: 'celluloid', args: ['{url}'], mediaOnly: true },
  { id: 'haruna', name: 'Haruna', command: 'haruna', args: ['{url}'], mediaOnly: true },
  { id: 'smplayer', name: 'SMPlayer', command: 'smplayer', args: ['{url}'], mediaOnly: true },
  { id: 'totem', name: 'Totem', command: 'totem', args: ['{url}'], mediaOnly: true },
  { id: 'ffplay', name: 'ffplay', command: 'ffplay', args: ['-autoexit', '{url}'], mediaOnly: true },
  { id: 'xdg-open', name: '系统默认（浏览器）', command: 'xdg-open', args: ['{url}'], mediaOnly: false }
];

const MEDIA_PATTERN = /\.(mp4|m4v|mkv|webm|mov|avi|flv|ts|m3u8|mpd)(\?|#|$)/i;

function isMediaUrl(url) {
  return MEDIA_PATTERN.test(String(url || ''));
}

function readConfig(userDataDir) {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(userDataDir || '', CONFIG_FILE), 'utf8'));
    const playerId = String(parsed && parsed.playerId || '').trim();
    const command = String(parsed && parsed.command || '').trim();
    const args = Array.isArray(parsed && parsed.args) ? parsed.args.map((item) => String(item)) : null;
    const mediaOnly = parsed && parsed.mediaOnly === false ? false : true;
    if (!playerId && !command) return { playerId: '', command: '', args: null, mediaOnly };
    return { playerId, command, args, mediaOnly };
  } catch {
    return { playerId: '', command: '', args: null, mediaOnly: true };
  }
}

function writeConfig(userDataDir, config) {
  try {
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.writeFileSync(
      path.join(userDataDir, CONFIG_FILE),
      JSON.stringify({ playerId: config.playerId || '', command: config.command || '', args: config.args || null, mediaOnly: config.mediaOnly !== false, updatedAt: Date.now() }, null, 2),
      'utf8'
    );
    return true;
  } catch {
    return false;
  }
}

function pathDirs(env = process.env) {
  return String(env.PATH || '').split(path.delimiter).filter(Boolean);
}

function findExecutable(command, { env = process.env, fsRef = fs } = {}) {
  const name = String(command || '').trim();
  if (!name) return '';
  if (name.includes(path.sep)) {
    try {
      fsRef.accessSync(name, fs.constants.X_OK);
      return name;
    } catch {
      return '';
    }
  }
  for (const dir of pathDirs(env)) {
    const candidate = path.join(dir, name);
    try {
      fsRef.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch {}
  }
  return '';
}

function detectPlayers(options = {}) {
  const { env = process.env, fsRef = fs } = options;
  const found = [];
  for (const player of KNOWN_PLAYERS) {
    if (player.id === 'xdg-open') {
      const bin = findExecutable('xdg-open', { env, fsRef });
      if (bin) found.push({ ...player, path: bin });
      continue;
    }
    const bin = findExecutable(player.command, { env, fsRef });
    if (bin) found.push({ ...player, path: bin });
  }
  return found;
}

function resolveTarget(config, detected) {
  const list = Array.isArray(detected) ? detected : [];
  const wanted = String(config && (config.playerId || config.command) || '').trim();
  if (wanted) {
    const exact = list.find((item) => item.id === wanted || item.command === wanted || item.path === wanted);
    if (exact) return { player: exact, source: 'config' };
    if (config && config.command) return { player: { id: config.playerId || config.command, name: config.command, command: config.command, args: config.args || ['{url}'], path: config.command }, source: 'config-custom' };
  }
  const preferred = list.find((item) => item.id !== 'xdg-open');
  if (preferred) return { player: preferred, source: 'auto' };
  const fallback = list.find((item) => item.id === 'xdg-open');
  if (fallback) return { player: fallback, source: 'browser' };
  return { player: null, source: 'none' };
}

function buildArgs(player, url, title) {
  const template = Array.isArray(player && player.args) && player.args.length ? player.args : ['{url}'];
  return template.map((item) => String(item).replace(/\{url\}/g, String(url || '')).replace(/\{title\}/g, String(title || '')));
}

function spawnPlayer(player, url, title, options = {}) {
  const spawnFn = options.spawn || spawn;
  if (!player || !url) return { ok: false, error: '缺少播放器或地址' };
  const command = String(player.path || player.command || '').trim();
  if (!command) return { ok: false, error: '播放器命令为空' };
  const args = buildArgs(player, url, title);
  try {
    const child = spawnFn(command, args, { detached: true, stdio: 'ignore' });
    if (child && typeof child.unref === 'function') child.unref();
    if (child && typeof child.on === 'function') child.on('error', () => {});
    return { ok: true, command, args };
  } catch (error) {
    return { ok: false, error: String((error && error.message) || error), command, args };
  }
}

function createExternalPlayer({ userDataDir, platform = process.platform, env = process.env, spawnFn = spawn, log = () => {} } = {}) {
  const state = { lastOpen: null, opens: 0 };

  const stateOf = () => {
    const config = readConfig(userDataDir);
    const detected = platform === 'linux' ? detectPlayers({ env }) : [];
    const target = resolveTarget(config, detected);
    return {
      supported: platform === 'linux',
      platform,
      config,
      detected: detected.map((item) => ({ id: item.id, name: item.name, command: item.command, path: item.path })),
      active: target.player ? { id: target.player.id, name: target.player.name, command: target.player.command } : null,
      source: target.source,
      opens: state.opens,
      lastOpen: state.lastOpen
    };
  };

  const open = ({ url, title } = {}) => {
    const target = String(url || '');
    if (!/^https?:\/\//i.test(target)) return { ok: false, error: '地址不合法', handled: false };
    const config = readConfig(userDataDir);
    const detected = platform === 'linux' ? detectPlayers({ env }) : [];
    const resolved = resolveTarget(config, detected);
    if (!resolved.player) return { ok: false, error: '未找到可用的外部播放器', handled: false };
    if (config.mediaOnly !== false && !isMediaUrl(target) && resolved.player.id !== 'xdg-open') {
      return { ok: false, error: '非媒体地址，保持浏览器打开', handled: false, skipped: true };
    }
    const result = spawnPlayer(resolved.player, target, title, { spawn: spawnFn });
    state.opens += 1;
    state.lastOpen = { at: Date.now(), url: target.slice(0, 200), player: resolved.player.id, ok: result.ok, source: resolved.source };
    log('外部播放 ' + (result.ok ? '已唤起 ' : '失败 ') + resolved.player.id + ' ← ' + target.slice(0, 80));
    return { ...result, handled: result.ok, player: resolved.player.id, source: resolved.source };
  };

  const install = (ipcMain) => {
    try {
      const handlers = ipcMain && ipcMain._invokeHandlers;
      if (!handlers || typeof handlers.set !== 'function') return { wrapped: false };
      const original = handlers.get('shell:openExternal');
      if (typeof original === 'function' && !original.__cfExternalWrapped) {
        const wrapped = async (event, url) => {
          const target = String(url || '');
          if (platform !== 'linux') return original(event, url);
          const attempt = open({ url: target, title: '' });
          if (attempt.handled) return { opened: 'external-player', player: attempt.player, command: attempt.command, source: attempt.source };
          return original(event, url);
        };
        wrapped.__cfExternalWrapped = true;
        handlers.set('shell:openExternal', wrapped);
      }
      if (!handlers.get('cf:external:state')) {
        handlers.set('cf:external:state', async () => stateOf());
      }
      if (!handlers.get('cf:external:set')) {
        handlers.set('cf:external:set', async (_event, payload = {}) => {
          const next = {
            playerId: String(payload.playerId || '').trim(),
            command: String(payload.command || '').trim(),
            args: Array.isArray(payload.args) ? payload.args.map((item) => String(item)) : null,
            mediaOnly: payload.mediaOnly !== false
          };
          const saved = writeConfig(userDataDir, next);
          return { ok: saved, state: stateOf() };
        });
      }
      if (!handlers.get('cf:external:open')) {
        handlers.set('cf:external:open', async (_event, payload = {}) => open(payload || {}));
      }
      return { wrapped: true };
    } catch (error) {
      return { wrapped: false, error: String((error && error.message) || error) };
    }
  };

  return { install, open, state: stateOf, detect: () => detectPlayers({ env }) };
}

module.exports = { createExternalPlayer, detectPlayers, resolveTarget, buildArgs, spawnPlayer, isMediaUrl, readConfig, writeConfig, findExecutable, KNOWN_PLAYERS, CONFIG_FILE };
