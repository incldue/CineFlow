// 全屏控制条的纯逻辑，方便脱离 DOM 做回归测试。

export const FSB_HIDE_DELAY_MS = 2800;
export const FSB_READY_CLASS = 'cf-fsb-active';
export const FSB_IDLE_CLASS = 'cf-fsb-idle';

export function clamp(value, min, max) {
  const num = Number(value);
  if (!Number.isFinite(num)) return min;
  return Math.min(max, Math.max(min, num));
}

export function formatClock(seconds) {
  const total = Number.isFinite(Number(seconds)) && Number(seconds) > 0 ? Math.floor(Number(seconds)) : 0;
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = total % 60;
  if (hours > 0) return hours + ':' + String(minutes).padStart(2, '0') + ':' + String(rest).padStart(2, '0');
  return minutes + ':' + String(rest).padStart(2, '0');
}

export function progressPercent(current, duration) {
  const total = Number(duration);
  if (!Number.isFinite(total) || total <= 0) return 0;
  return clamp((Number(current) || 0) / total, 0, 1) * 100;
}

export function seekSeconds(value, duration) {
  const total = Number(duration);
  if (!Number.isFinite(total) || total <= 0) return 0;
  return clamp((Number(value) || 0) / 1000, 0, 1) * total;
}

export function shouldAutoHide({ paused = false, dragging = false, menuOpen = false, hovering = false } = {}) {
  return !(paused || dragging || menuOpen || hovering);
}
