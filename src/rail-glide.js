const RAIL_SELECTOR = '.content-section .movie-rail';
const GLIDE_CLASS = 'cf37-glide';
const GLIDING_CLASS = 'cf37-gliding';
const SCAN_LIMIT = 8;

const EDGE_RATIO = 0.16;
const EDGE_MIN = 56;
const EDGE_MAX = 170;

const EDGE_SLACK = 6;

const MIN_SPEED = 240;
const MAX_SPEED = 1750;
const ACCEL_MS = 130;
const SNAP_MS = 240;
const SNAP_MS_REDUCED = 1;

const states = new Set();
let raf = 0;
let lastTs = 0;
let bound = false;
let scanTimer = 0;
const diag = { rails: 0, glides: 0, snaps: 0, writes: 0 };

function now() {
  try {
    return window.performance.now();
  } catch (error) {
    return Date.now();
  }
}

function reduced() {
  try {
    return Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  } catch (error) {
    return false;
  }
}

function blocked() {
  try {
    const body = document.body;
    if (!body) return true;
    if (body.classList.contains('is-island-dragging')) return true;
    const doc = document;
    // 任何页面层叠在首页上方时，鼠标感应滑动一律停用：
    if (doc.querySelector('#detailPanel.is-open')) return true;      // 详情页
    if (doc.querySelector('#playerModal.is-open')) return true;      // 应用内播放器
    if (doc.querySelector('#settingsModal:not(.is-hidden)')) return true; // 设置弹窗
    if (doc.querySelector('#favoritesPanel.is-open')) return true;   // 收藏面板
    if (doc.querySelector('.cf25-hub.is-open')) return true;         // 磨砂片源搜索页
    if (doc.querySelector('.cf8-sheet.is-open')) return true;        // 豆瓣详情面板
  } catch (error) {
    return true;
  }
  return false;
}

function clamp(value, min, max) {
  return value < min ? min : value > max ? max : value;
}

function pitchOf(rail) {
  try {
    const card = rail.querySelector('.movie-card');
    if (!card) return 0;
    const next = card.nextElementSibling;
    if (next) {
      const delta = next.offsetLeft - card.offsetLeft;
      if (delta > 8) return delta;
    }
    const width = card.offsetWidth;
    return width > 8 ? width + 16 : 0;
  } catch (error) {
    return 0;
  }
}

function schedule() {
  if (raf) return;
  try {
    raf = window.requestAnimationFrame(frame);
  } catch (error) {
    raf = window.setTimeout(() => frame(now()), 16);
  }
}

function stepSnap(state, ts) {
  const rail = state.rail;
  if (!rail.isConnected) return false;
  const total = reduced() ? SNAP_MS_REDUCED : SNAP_MS;
  if (!state.snapStart) state.snapStart = ts;
  const progress = total <= 0 ? 1 : Math.min(1, (ts - state.snapStart) / total);
  const eased = 1 - Math.pow(1 - progress, 3);
  const value = state.snapFrom + (state.snapTo - state.snapFrom) * eased;
  try {
    rail.scrollLeft = value;
    diag.writes += 1;
  } catch (error) {

  }
  if (progress >= 1) {
    state.snapping = false;
    state.snapStart = 0;
    try { rail.classList.remove(GLIDING_CLASS); } catch (error) {  }
    return false;
  }
  return true;
}

function stepGlide(state, dt) {
  const rail = state.rail;
  if (!rail.isConnected) return false;

  const max = Math.max(0, rail.scrollWidth - rail.clientWidth);
  const desired = state.desired;

  const blend = Math.min(1, (dt * 1000) / ACCEL_MS);
  state.velocity += (desired - state.velocity) * blend;

  if (Math.abs(state.velocity) < 3 && Math.abs(desired) < 3) {
    state.velocity = 0;
    state.gliding = false;
    return false;
  }

  let next = rail.scrollLeft + state.velocity * dt;
  if (next <= 0) { next = 0; state.velocity = 0; state.desired = 0; state.gliding = false; }
  if (next >= max) { next = max; state.velocity = 0; state.desired = 0; state.gliding = false; }

  try {
    rail.scrollLeft = next;
    diag.writes += 1;
  } catch (error) {
    state.gliding = false;
    return false;
  }

  if (!state.gliding) return false;
  return true;
}

function frame(ts) {
  raf = 0;
  const at = Number.isFinite(ts) ? ts : now();
  const dt = lastTs ? Math.min(0.064, Math.max(0.004, (at - lastTs) / 1000)) : 0.0167;
  lastTs = at;

  let busy = false;
  for (const state of states) {
    if (state.snapping) {
      if (stepSnap(state, at)) busy = true;
      continue;
    }
    if (!state.gliding) continue;
    // 滑动进行中若出现页面层叠加（详情/播放器/磨砂页等），立即完全停止
    if (blocked()) { hardStop(state); continue; }
    if (stepGlide(state, dt)) busy = true;
    else startSnap(state, false);
  }

  if (busy) {
    schedule();
  } else {
    lastTs = 0;
  }
}

function startSnap(state, force = true) {
  const rail = state.rail;
  if (!rail.isConnected) return;
  state.gliding = false;
  state.desired = 0;
  state.velocity = 0;
  if (state.snapping && !force) return;
  if (state.wheelUntil && now() < state.wheelUntil) return;

  const max = Math.max(0, rail.scrollWidth - rail.clientWidth);
  const pitch = pitchOf(rail);
  if (!pitch || max <= 1) return;

  const current = rail.scrollLeft;
  const target = clamp(Math.round(current / pitch) * pitch, 0, max);
  if (Math.abs(target - current) < 0.8) {
    try { rail.classList.remove(GLIDING_CLASS); } catch (error) {  }
    return;
  }

  state.snapFrom = current;
  state.snapTo = target;
  state.snapStart = 0;
  state.snapping = true;
  diag.snaps += 1;
  try { rail.classList.add(GLIDING_CLASS); } catch (error) {  }
  schedule();
}

function hardStop(state) {
  state.gliding = false;
  state.snapping = false;
  state.desired = 0;
  state.velocity = 0;
  try { state.rail.classList.remove(GLIDING_CLASS); } catch (error) {

  }
}

function stopGlide(state, snap = true) {
  if (!state.gliding) {
    if (snap && state.velocity) startSnap(state, false);
    return;
  }
  state.gliding = false;
  state.desired = 0;
  if (snap) startSnap(state, false);
}

function evaluate(state, event) {
  const rail = state.rail;
  if (!rail.isConnected) { states.delete(state); return; }
  if (blocked()) { hardStop(state); return; }
  if (rail.classList.contains('is-expanded')) { stopGlide(state, false); return; }
  if (state.dragUntil && now() < state.dragUntil) { stopGlide(state, false); return; }

  const rect = rail.getBoundingClientRect();
  const x = event.clientX;
  const y = event.clientY;
  const inside = x >= rect.left - EDGE_SLACK && x <= rect.right + EDGE_SLACK
    && y >= rect.top - EDGE_SLACK && y <= rect.bottom + EDGE_SLACK;

  if (!inside) {
    state.hovering = false;
    stopGlide(state, true);
    return;
  }

  state.hovering = true;

  if (state.wheelUntil && now() < state.wheelUntil) { stopGlide(state, false); return; }

  const max = Math.max(0, rail.scrollWidth - rail.clientWidth);
  if (max <= 1) return;

  const edge = clamp(rect.width * EDGE_RATIO, EDGE_MIN, EDGE_MAX);
  const fromLeft = x - rect.left;
  const fromRight = rect.right - x;

  let dir = 0;
  let depth = 0;
  if (fromLeft < edge) {
    dir = -1;
    depth = 1 - Math.max(0, fromLeft) / edge;
  } else if (fromRight < edge) {
    dir = 1;
    depth = 1 - Math.max(0, fromRight) / edge;
  }

  if (!dir || depth <= 0) { stopGlide(state, true); return; }

  if (dir < 0 && rail.scrollLeft <= 0.5) { stopGlide(state, true); return; }
  if (dir > 0 && rail.scrollLeft >= max - 0.5) { stopGlide(state, true); return; }

  const eased = depth * depth;
  state.desired = dir * (MIN_SPEED + eased * (MAX_SPEED - MIN_SPEED));

  if (state.snapping) {
    state.snapping = false;
    state.snapStart = 0;
  }
  if (!state.gliding) {
    state.gliding = true;
    diag.glides += 1;
    try { rail.classList.add(GLIDING_CLASS); } catch (error) {  }
  }
  schedule();
}

function onPointerMove(event) {
  try {
    if (event.pointerType === 'touch') return;
    for (const state of Array.from(states)) evaluate(state, event);
  } catch (error) {

  }
}

function onPointerLeave() {
  try {
    for (const state of states) {
      state.hovering = false;
      stopGlide(state, true);
    }
  } catch (error) {

  }
}

function arm(rail) {
  if (!(rail instanceof HTMLElement)) return;
  if (states.has(rail.__cf37State) && rail.__cf37State) return;

  const state = {
    rail,
    hovering: false,
    gliding: false,
    snapping: false,
    desired: 0,
    velocity: 0,
    snapFrom: 0,
    snapTo: 0,
    snapStart: 0,
    dragUntil: 0,
    wheelUntil: 0
  };

  rail.__cf37State = state;
  states.add(state);
  diag.rails += 1;

  try { rail.classList.add(GLIDE_CLASS); } catch (error) {  }

  rail.addEventListener('wheel', () => {
    state.wheelUntil = now() + 700;
    state.gliding = false;
    state.desired = 0;
    try { rail.classList.remove(GLIDING_CLASS); } catch (error) {  }
  }, { passive: true });

  rail.addEventListener('pointerdown', () => {
    state.dragUntil = now() + 600;
    state.gliding = false;
    state.desired = 0;
    state.velocity = 0;
    try { rail.classList.remove(GLIDING_CLASS); } catch (error) {  }
  }, { passive: true });

  rail.addEventListener('focusin', () => startSnap(state, true), { passive: true });
}

function scan() {
  try {
    const rails = Array.from(document.querySelectorAll(RAIL_SELECTOR)).slice(0, SCAN_LIMIT);
    for (const rail of rails) {
      if (rail.classList.contains('is-expanded')) continue;
      if (rail.closest('.cf3-page')) continue;
      if (rail.scrollWidth - rail.clientWidth <= 1 && !rail.__cf37State) continue;
      arm(rail);
    }
  } catch (error) {

  }
}

function scheduleScan() {
  if (scanTimer) return;
  scanTimer = window.setTimeout(() => {
    scanTimer = 0;
    scan();
  }, 400);
}

function bind() {
  if (bound) return true;
  try {
    scan();
    document.addEventListener('pointermove', onPointerMove, { passive: true });
    document.addEventListener('pointerleave', onPointerLeave, { passive: true });
    window.addEventListener('blur', onPointerLeave);
    window.addEventListener('resize', () => {
      for (const state of states) startSnap(state, true);
    }, { passive: true });

    const app = document.getElementById('app');
    if (app) {
      new MutationObserver(scheduleScan).observe(app, { childList: true, subtree: true });
    }
    window.setTimeout(scan, 1500);
    window.setTimeout(scan, 4200);

    window.__cf37 = {
      get glide() { return { ...diag, live: states.size }; },
      rescan: scan
    };
    bound = true;
    return true;
  } catch (error) {
    try { console.warn('[CineFlow] 栏目指针感应滑动装配失败，已跳过', error); } catch (e) {  }
    return false;
  }
}

export function initRailGlide() {
  try {
    return bind();
  } catch (error) {
    return false;
  }
}

export const __cf37GlideInternals = { EDGE_RATIO, EDGE_MIN, EDGE_MAX, MIN_SPEED, MAX_SPEED, SNAP_MS, pitchOf };
