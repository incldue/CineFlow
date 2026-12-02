const KEY = 'cineflow:subtitle:panel:v1';

export const SIZES = [0.9, 1, 1.15, 1.3, 1.5, 1.75, 2];
export const FONTS = [
  { id: 'system', label: '系统', stack: '"Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif' },
  { id: 'hei', label: '黑体', stack: '"Microsoft YaHei", "Heiti SC", "SimHei", sans-serif' },
  { id: 'song', label: '宋体', stack: '"Songti SC", "SimSun", "Noto Serif SC", serif' },
  { id: 'round', label: '圆体', stack: '"Yuanti SC", "YouYuan", "Microsoft YaHei", sans-serif' }
];
export const COLORS = ['#ffffff', '#ffe9b8', '#ffd166', '#a8e6a3', '#9ad8ff', '#c9b6ff', '#ffb3c7', '#d5dae2'];
export const STROKES = [
  { id: 'none', label: '无' },
  { id: 'shadow', label: '阴影' },
  { id: 'stroke', label: '描边' },
  { id: 'both', label: '描边+阴影' }
];
export const BGS = [
  { id: 'none', label: '无' },
  { id: 'soft', label: '半透明' },
  { id: 'solid', label: '色块' }
];

export const DEFAULTS = {
  size: 1.15,
  font: 'system',
  color: '#ffffff',
  stroke: 'both',
  bg: 'soft',
  bgOpacity: 42,
  bottom: 9,
  oneLine: true
};

const NUM = (value, min, max, fallback) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
};

export function clampSettings(input) {
  const raw = input && typeof input === 'object' ? input : {};
  const fontExists = FONTS.some((f) => f.id === raw.font);
  const strokeExists = STROKES.some((s) => s.id === raw.stroke);
  const bgExists = BGS.some((b) => b.id === raw.bg);
  return {
    size: NUM(raw.size, 0.75, 2.4, DEFAULTS.size),
    font: fontExists ? raw.font : DEFAULTS.font,
    color: /^#[0-9a-f]{6}$/i.test(String(raw.color || '')) ? String(raw.color) : DEFAULTS.color,
    stroke: strokeExists ? raw.stroke : DEFAULTS.stroke,
    bg: bgExists ? raw.bg : DEFAULTS.bg,
    bgOpacity: Math.round(NUM(raw.bgOpacity, 0, 100, DEFAULTS.bgOpacity)),
    bottom: Math.round(NUM(raw.bottom, 2, 45, DEFAULTS.bottom)),
    oneLine: raw.oneLine === undefined ? DEFAULTS.oneLine : Boolean(raw.oneLine)
  };
}

export function fontStack(id) {
  const hit = FONTS.find((f) => f.id === id);
  return (hit || FONTS[0]).stack;
}

export function bgRgba(bg, opacity) {
  const alpha = Math.round(NUM(opacity, 0, 100, DEFAULTS.bgOpacity)) / 100;
  if (bg === 'none') return 'transparent';
  if (bg === 'solid') return 'rgba(0, 0, 0, ' + alpha.toFixed(2) + ')';
  return 'rgba(8, 10, 14, ' + (alpha * 0.7).toFixed(2) + ')';
}

export function strokeShadows(stroke) {
  const list = [];
  if (stroke === 'shadow' || stroke === 'both') list.push('0 2px 6px rgba(0,0,0,0.9)');
  if (stroke === 'stroke' || stroke === 'both') {
    list.push('0 1px 0 #000', '0 -1px 0 #000', '1px 0 0 #000', '-1px 0 0 #000', '0 2px 8px rgba(0,0,0,0.75)');
  }
  return list.length ? list.join(', ') : 'none';
}

export function cssVars(settings) {
  const s = clampSettings(settings);
  return {
    '--cfsub-size': String(s.size),
    '--cfsub-font': fontStack(s.font),
    '--cfsub-color': s.color,
    '--cfsub-shadow': strokeShadows(s.stroke),
    '--cfsub-bg': bgRgba(s.bg, s.bgOpacity),
    '--cfsub-bottom': s.bottom + '%',
    '--cfsub-wrap': s.oneLine ? 'nowrap' : 'pre-wrap'
  };
}

export function fitScale(textWidth, availWidth, minScale = 0.5) {
  const text = Number(textWidth) || 0;
  const avail = Number(availWidth) || 0;
  if (text <= 0 || avail <= 0) return 1;
  if (text <= avail) return 1;
  return Math.max(minScale, Number(((avail / text) * 0.98).toFixed(3)));
}

export function fitTracking(scale) {
  const s = Number(scale) || 1;
  if (s >= 0.98) return '0';
  return (-0.02 * (1 - s)).toFixed(3) + 'em';
}

export function stepSize(current, dir) {
  const list = SIZES;
  const target = Number(current) || DEFAULTS.size;
  let nearest = 0;
  for (let i = 0; i < list.length; i += 1) {
    if (Math.abs(list[i] - target) < Math.abs(list[nearest] - target)) nearest = i;
  }
  const next = Math.min(list.length - 1, Math.max(0, nearest + (dir > 0 ? 1 : -1)));
  return list[next];
}

export function readSettings(storage) {
  try {
    const raw = storage && storage.getItem ? storage.getItem(KEY) : null;
    if (!raw) return { ...DEFAULTS };
    return clampSettings(JSON.parse(raw));
  } catch {
    return { ...DEFAULTS };
  }
}

export function writeSettings(storage, settings) {
  try {
    if (storage && storage.setItem) storage.setItem(KEY, JSON.stringify(clampSettings(settings)));
    return true;
  } catch {
    return false;
  }
}

export const STORAGE_KEY = KEY;
