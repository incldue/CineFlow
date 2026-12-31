// 画质增强纯逻辑：模式常量、滤镜定义、持久化归一、能力判断。

export const STORAGE_KEY = 'cineflow:player-enhance:v1';
export const MODES = ['off', 'hd', 'vivid'];
export const DEFAULT_MODE = 'off';

export const ENHANCE_FILTERS = {
  off: {
    label: '原画',
    kernel: null,
    css: '',
    fallbackCss: 'none',
    hint: '不叠加任何滤镜'
  },
  hd: {
    label: '超清',
    kernel: [0, -0.18, 0, -0.18, 1.72, -0.18, 0, -0.18, 0],
    css: 'contrast(1.04) saturate(1.06)',
    fallbackCss: 'contrast(1.05) saturate(1.07) brightness(1.01)',
    hint: '轻微锐化 + 对比度'
  },
  vivid: {
    label: '锐利',
    kernel: [0, -0.32, 0, -0.32, 2.28, -0.32, 0, -0.32, 0],
    css: 'contrast(1.07) saturate(1.11)',
    fallbackCss: 'contrast(1.09) saturate(1.13) brightness(1.02)',
    hint: '锐利模式会增加 GPU 合成开销，卡顿时请切回原画'
  }
};

export const FILTER_IDS = {
  hd: 'cf-player-enhance-hd',
  vivid: 'cf-player-enhance-vivid'
};

export function normalizeMode(value) {
  const text = String(value === undefined || value === null ? '' : value).trim().toLowerCase();
  return MODES.includes(text) ? text : DEFAULT_MODE;
}

export function nextMode(current) {
  const index = MODES.indexOf(normalizeMode(current));
  return MODES[(index + 1) % MODES.length];
}

export function modeLabel(mode) {
  return ENHANCE_FILTERS[normalizeMode(mode)].label;
}

export function readMode(storage) {
  try {
    const raw = storage && typeof storage.getItem === 'function' ? storage.getItem(STORAGE_KEY) : '';
    return normalizeMode(raw);
  } catch {
    return DEFAULT_MODE;
  }
}

export function writeMode(storage, mode) {
  const normalized = normalizeMode(mode);
  try {
    if (storage && typeof storage.setItem === 'function') storage.setItem(STORAGE_KEY, normalized);
  } catch {}
  return normalized;
}

export function cssFilterFor(mode, useSvg = true) {
  const meta = ENHANCE_FILTERS[normalizeMode(mode)];
  if (!meta.css) return 'none';
  const id = FILTER_IDS[normalizeMode(mode)];
  return useSvg && id ? meta.css + ' url(#' + id + ')' : meta.fallbackCss;
}

export function supportsSvgFilters(doc) {
  try {
    const view = doc && doc.defaultView ? doc.defaultView : (typeof window !== 'undefined' ? window : null);
    if (!view) return false;
    return typeof view.SVGFEConvolveMatrixElement !== 'undefined' || typeof view.SVGElement !== 'undefined';
  } catch {
    return false;
  }
}

export function buildSvgFilterMarkup() {
  const filters = ['hd', 'vivid'].map((mode) => {
    const kernel = ENHANCE_FILTERS[mode].kernel.join(' ');
    return '<filter id="' + FILTER_IDS[mode] + '" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">'
      + '<feConvolveMatrix order="3" kernelMatrix="' + kernel + '" preserveAlpha="true" edgeMode="duplicate"/>'
      + '</filter>';
  }).join('');
  return '<svg id="cf-player-enhance-svg" aria-hidden="true" focusable="false" width="0" height="0" style="position:absolute;width:0;height:0;overflow:hidden">'
    + '<defs>' + filters + '</defs></svg>';
}
