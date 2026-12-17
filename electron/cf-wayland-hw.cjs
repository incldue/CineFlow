'use strict';

const fs = require('node:fs');
const path = require('node:path');

const STATE_FILE = 'cineflow-wayland.json';

const PROFILES = {
  auto: { ozone: null, features: ['VaapiVideoDecodeLinuxGL', 'AcceleratedVideoDecodeLinuxGL', 'WaylandWindowDecorations'] },
  wayland: { ozone: 'wayland', features: ['UseOzonePlatform', 'VaapiVideoDecodeLinuxGL', 'AcceleratedVideoDecodeLinuxGL', 'WaylandWindowDecorations', 'WaylandLinuxDrmSyncobj'] },
  x11: { ozone: 'x11', features: ['VaapiVideoDecodeLinuxGL', 'AcceleratedVideoDecodeLinuxGL'] }
};

function readState(userDataDir) {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(userDataDir || '', STATE_FILE), 'utf8'));
    const desktop = String(parsed && parsed.desktop || '');
    const vaapi = parsed && parsed.vaapi === false ? false : true;
    if (PROFILES[desktop]) return { desktop, vaapi };
  } catch {}
  return { desktop: 'auto', vaapi: true };
}

function writeState(userDataDir, state) {
  try {
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.writeFileSync(path.join(userDataDir, STATE_FILE), JSON.stringify({ desktop: PROFILES[state.desktop] ? state.desktop : 'auto', vaapi: state.vaapi !== false, updatedAt: Date.now() }, null, 2), 'utf8');
    return true;
  } catch {
    return false;
  }
}

function isWayland(env = process.env) {
  const session = String(env.XDG_SESSION_TYPE || '').toLowerCase();
  if (session === 'wayland') return true;
  if (session === 'x11') return false;
  return Boolean(env.WAYLAND_DISPLAY);
}

function hasNvidiaDriver(fsRef = fs) {
  try {
    if (fsRef.existsSync('/proc/driver/nvidia/version')) return true;
  } catch {}
  try {
    if (fsRef.existsSync('/sys/module/nvidia')) return true;
  } catch {}
  try {
    const modules = fsRef.readFileSync('/proc/modules', 'utf8');
    if (/^nvidia(_drm|_modeset)?\s/m.test(modules)) return true;
  } catch {}
  return false;
}

function supportsDmabuf(env = process.env, fsRef = fs) {
  if (String(env.CINEFLOW_WAYLAND_DMABUF || '') === '0') return false;
  try {
    if (fsRef.existsSync('/dev/dri/renderD128')) return true;
  } catch {}
  try {
    const cards = fsRef.readdirSync('/dev/dri');
    return cards.some((name) => /^renderD\d+$/.test(name));
  } catch {}
  return false;
}

function plan({ platform = process.platform, env = process.env, wayland = false, nvidia = false, dmabuf = false, desktop = 'auto', vaapi = true } = {}) {
  if (platform !== 'linux') return { apply: false, reason: '非 Linux，不干预', flags: [], features: [], env: {} };
  const override = String(env.CINEFLOW_WAYLAND || '').toLowerCase();
  const forced = override === 'wayland' ? 'wayland' : override === 'x11' ? 'x11' : desktop;
  const profile = PROFILES[forced] || PROFILES.auto;
  const flags = [];
  const notes = [];
  if (profile.ozone) {
    flags.push('--ozone-platform=' + profile.ozone);
    notes.push('ozone=' + profile.ozone);
  } else {
    flags.push('--ozone-platform-hint=auto');
    notes.push('ozone=auto');
  }
  if (wayland && nvidia && forced !== 'wayland') {
    return {
      apply: false,
      reason: 'Wayland + NVIDIA：交给硬件加速守卫关闭 GPU，避免合成撕裂',
      flags: ['--ozone-platform-hint=auto'],
      features: [],
      env: { ELECTRON_OZONE_PLATFORM_HINT: 'auto' },
      notes
    };
  }
  const features = [];
  for (const feature of profile.features) {
    if (!vaapi && /^Vaapi|^AcceleratedVideoDecode/.test(feature)) continue;
    if (feature === 'WaylandLinuxDrmSyncobj' && !dmabuf) continue;
    features.push(feature);
  }
  if (features.length) flags.push('--enable-features=' + features.join(','));
  if (wayland && dmabuf && vaapi) flags.push('--enable-zero-copy');
  if (String(env.CINEFLOW_WAYLAND_HW || '') === '0') {
    flags.length = 0;
    features.length = 0;
    flags.push('--disable-gpu');
    notes.push('env 强制关闭');
  }
  return {
    apply: true,
    reason: 'Wayland 硬件加速编排 · ' + (forced === 'auto' ? (wayland ? '会话 Wayland' : '会话 X11') : '手动 ' + forced),
    flags,
    features,
    env: wayland ? { ELECTRON_OZONE_PLATFORM_HINT: forced === 'x11' ? 'x11' : 'auto' } : {},
    notes
  };
}

let lastState = { supported: false, applied: false, desktop: 'auto', wayland: false, nvidia: false, dmabuf: false, vaapi: true, flags: [], reason: '' };

function install({ app, userDataDir, platform = process.platform, env = process.env, log = () => {} } = {}) {
  if (platform !== 'linux') return { applied: false, supported: false };
  const stored = readState(userDataDir);
  const wayland = isWayland(env);
  const nvidia = hasNvidiaDriver();
  const dmabuf = supportsDmabuf(env);
  const verdict = plan({ platform, env, wayland, nvidia, dmabuf, desktop: stored.desktop, vaapi: stored.vaapi });
  lastState = {
    supported: true,
    applied: verdict.apply,
    desktop: stored.desktop,
    wayland,
    nvidia,
    dmabuf,
    vaapi: stored.vaapi,
    flags: verdict.flags,
    reason: verdict.reason
  };
  if (!verdict.apply) {
    log('Wayland 编排未启用 · ' + verdict.reason);
    return lastState;
  }
  try {
    const cl = app && app.commandLine;
    if (cl && typeof cl.appendSwitch === 'function') {
      for (const flag of verdict.flags) {
        const body = flag.replace(/^--/, '');
        const index = body.indexOf('=');
        if (index > 0) cl.appendSwitch(body.slice(0, index), body.slice(index + 1));
        else cl.appendSwitch(body);
      }
    }
    for (const [key, value] of Object.entries(verdict.env || {})) {
      if (!env[key]) env[key] = value;
      try {
        process.env[key] = process.env[key] || value;
      } catch {}
    }
    log('Wayland 硬件加速已编排 · ' + verdict.flags.join(' ') + ' · ' + verdict.reason);
    return lastState;
  } catch (error) {
    lastState.applied = false;
    log('Wayland 编排失败 · ' + String((error && error.message) || error));
    return lastState;
  }
}

function registerIpc({ ipcMain, userDataDir, platform = process.platform, log = () => {} } = {}) {
  try {
    const handlers = ipcMain && ipcMain._invokeHandlers;
    if (!handlers || typeof handlers.set !== 'function') return false;
    const snapshot = () => {
      const stored = readState(userDataDir);
      const wayland = platform === 'linux' ? isWayland(process.env) : false;
      return {
        supported: platform === 'linux',
        desktop: stored.desktop,
        vaapi: stored.vaapi,
        wayland,
        nvidia: platform === 'linux' ? hasNvidiaDriver() : false,
        dmabuf: platform === 'linux' ? supportsDmabuf() : false,
        applied: lastState.applied,
        flags: lastState.flags,
        reason: lastState.reason,
        requiresRestart: true
      };
    };
    if (!handlers.get('cf:wayland:state')) handlers.set('cf:wayland:state', async () => snapshot());
    if (!handlers.get('cf:wayland:set')) {
      handlers.set('cf:wayland:set', async (_event, payload = {}) => {
        const ok = writeState(userDataDir, { desktop: String(payload.desktop || 'auto'), vaapi: payload.vaapi !== false });
        log('Wayland 设置已保存 · 重启生效');
        return { ok, state: snapshot() };
      });
    }
    return true;
  } catch {
    return false;
  }
}

module.exports = { install, registerIpc, plan, readState, writeState, isWayland, hasNvidiaDriver, supportsDmabuf, PROFILES, _last: () => lastState };
