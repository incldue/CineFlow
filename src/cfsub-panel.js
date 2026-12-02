import './cfsub-panel.css';
import {
  BGS,
  COLORS,
  DEFAULTS,
  FONTS,
  SIZES,
  STORAGE_KEY,
  STROKES,
  clampSettings,
  cssVars,
  fitScale,
  fitTracking,
  readSettings,
  stepSize,
  writeSettings
} from './cfsub-model.js';

const BLOCK = 'cfsub-block';
const POLL_MS = 400;

function seg(items, current, attr) {
  return items.map((item) => {
    const id = typeof item === 'string' ? item : item.id;
    const label = typeof item === 'string' ? item : item.label;
    return '<button type="button" class="cfsub-seg' + (id === current ? ' is-active' : '') +
      '" data-' + attr + '="' + id + '">' + label + '</button>';
  }).join('');
}

function swatches(current) {
  return COLORS.map((color) => '<button type="button" class="cfsub-swatch' + (color === current ? ' is-active' : '') +
    '" data-cfsub-color="' + color + '" style="--cfsub-swatch:' + color + '"></button>').join('');
}

export function initCfsubPanel() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  if (window.__cfSubPanel) return true;

  const storage = (() => {
    try {
      return window.localStorage;
    } catch {
      return null;
    }
  })();

  let settings = readSettings(storage);
  let overlay = null;
  let panel = null;
  let block = null;
  let lastText = '';
  let lastAvail = -1;
  let lastFit = '1';
  let timer = 0;

  function html() {
    const sizeText = String(Math.round(settings.size * 100) / 100);
    return [
      '<div class="cfsub-head"><strong>字幕设置</strong><em>' + sizeText + '×</em>' +
        '<button type="button" class="cfsub-reset" data-cfsub-act="reset">恢复默认</button></div>',
      '<div class="cfsub-row cfsub-row-wide"><span class="cfsub-label">字号</span>',
      '<input type="range" class="cfsub-range" min="0.75" max="2.4" step="0.05" value="' + settings.size + '" data-cfsub-size />',
      '<button type="button" class="cfsub-abtn" data-cfsub-act="size-">A-</button>',
      '<button type="button" class="cfsub-abtn" data-cfsub-act="size+">A+</button></div>',
      '<div class="cfsub-row cfsub-row-wide"><span class="cfsub-label">字体</span><div class="cfsub-segs">' + seg(FONTS, settings.font, 'cfsub-font') + '</div></div>',
      '<div class="cfsub-row"><span class="cfsub-label">颜色</span><div class="cfsub-swatches">' + swatches(settings.color) + '</div></div>',
      '<div class="cfsub-row"><span class="cfsub-label">描边</span><div class="cfsub-segs">' + seg(STROKES, settings.stroke, 'cfsub-stroke') + '</div></div>',
      '<div class="cfsub-row cfsub-row-wide"><span class="cfsub-label">背景</span><div class="cfsub-segs">' + seg(BGS, settings.bg, 'cfsub-bg') + '</div>' +
        '<input type="range" class="cfsub-range" min="0" max="100" step="5" value="' + settings.bgOpacity + '" data-cfsub-alpha /></div>',
      '<div class="cfsub-row"><span class="cfsub-label">位置</span><input type="range" class="cfsub-range" min="2" max="45" step="1" value="' + settings.bottom + '" data-cfsub-bottom /></div>',
      '<div class="cfsub-row"><span class="cfsub-label">换行</span><div class="cfsub-segs">' +
        '<button type="button" class="cfsub-seg' + (settings.oneLine ? ' is-active' : '') + '" data-cfsub-oneline="1">一行</button>' +
        '<button type="button" class="cfsub-seg' + (!settings.oneLine ? ' is-active' : '') + '" data-cfsub-oneline="0">换行</button></div></div>',

    ].join('');
  }

  function paint() {
    if (!overlay || !overlay.isConnected) return;
    const vars = cssVars(settings);
    Object.keys(vars).forEach((key) => overlay.style.setProperty(key, vars[key]));
    fit(true);
  }

  function fit(force) {
    if (!overlay || !overlay.isConnected) return;
    const line = overlay.querySelector('.cf-sub-primary');
    if (!line) return;
    const avail = overlay.clientWidth - 18;
    const text = (line.textContent || '').trim();
    if (!force && text === lastText && Math.abs(avail - lastAvail) < 2) return;
    lastAvail = avail;
    const applied = Number(overlay.style.getPropertyValue('--cfsub-fit')) || 1;
    if (avail <= 40 || !text || !settings.oneLine) {
      if (applied !== 1) {
        overlay.style.setProperty('--cfsub-fit', '1');
        overlay.style.setProperty('--cfsub-track', '0');
      }
      lastText = text;
      return;
    }
    const width = line.scrollWidth;
    let next = applied;
    if (width > avail + 1) {
      next = Math.max(0.5, applied * (avail / width) * 0.995);
    } else if (applied < 1 && width < avail * 0.9) {
      next = Math.min(1, applied * Math.min(1.6, (avail * 0.94) / Math.max(width, 1)));
    }
    next = Math.round(next * 1000) / 1000;
    if (Math.abs(next - applied) < 0.005) {
      lastText = text;
      return;
    }
    overlay.style.setProperty('--cfsub-fit', String(next));
    overlay.style.setProperty('--cfsub-track', fitTracking(next));
    lastText = text;
  }

  function save() {
    settings = clampSettings(settings);
    writeSettings(storage, settings);
    paint();
    if (block && block.isConnected) block.innerHTML = html();
    document.dispatchEvent(new CustomEvent('cfsub:change', { detail: { ...settings } }));
  }

  function onClick(event) {
    const target = event.target && event.target.closest ? event.target.closest('button') : null;
    if (!target || !block || !block.contains(target)) return;
    if (target.dataset.cfsubColor) settings.color = target.dataset.cfsubColor;
    else if (target.dataset.cfsubFont) settings.font = target.dataset.cfsubFont;
    else if (target.dataset.cfsubStroke) settings.stroke = target.dataset.cfsubStroke;
    else if (target.dataset.cfsubBg) settings.bg = target.dataset.cfsubBg;
    else if (target.dataset.cfsubOneline) settings.oneLine = target.dataset.cfsubOneline === '1';
    else if (target.dataset.cfsubAct === 'size+') settings.size = stepSize(settings.size, 1);
    else if (target.dataset.cfsubAct === 'size-') settings.size = stepSize(settings.size, -1);
    else if (target.dataset.cfsubAct === 'reset') settings = { ...DEFAULTS };
    else return;
    event.preventDefault();
    event.stopPropagation();
    save();
  }

  function onInput(event) {
    const target = event.target;
    if (!target || !block || !block.contains(target)) return;
    if (target.matches('[data-cfsub-size]')) settings.size = clampSettings({ ...settings, size: target.value }).size;
    else if (target.matches('[data-cfsub-alpha]')) settings.bgOpacity = clampSettings({ ...settings, bgOpacity: target.value }).bgOpacity;
    else if (target.matches('[data-cfsub-bottom]')) settings.bottom = clampSettings({ ...settings, bottom: target.value }).bottom;
    else return;
    save();
  }

  function mounted() {
    const nextOverlay = document.querySelector('.cf-sub-overlay');
    if (nextOverlay !== overlay) {
      overlay = nextOverlay;
      lastText = '';
      lastFit = '1';
      if (overlay) paint();
    } else {
      fit(false);
    }
    const nextPanel = document.querySelector('.cf-sub-panel');
    if (nextPanel !== panel) {
      panel = nextPanel;
      block = null;
    }
    if (panel && panel.isConnected) {
      const existing = panel.querySelector('.' + BLOCK);
      if (!existing) {
        block = document.createElement('div');
        block.className = BLOCK;
        block.innerHTML = html();
        panel.appendChild(block);
      } else {
        block = existing;
      }
    }
  }

  document.addEventListener('click', onClick, true);
  document.addEventListener('input', onInput, true);
  document.addEventListener('fullscreenchange', () => fit(true));

  mounted();
  timer = window.setInterval(mounted, POLL_MS);

  window.__cfSubPanel = {
    get settings() {
      return { ...settings };
    },
    apply(next) {
      settings = clampSettings({ ...settings, ...(next || {}) });
      save();
      return { ...settings };
    },
    reset() {
      settings = { ...DEFAULTS };
      save();
      return { ...settings };
    },
    refit() {
      fit(true);
    },
    cssVars: () => cssVars(settings),
    stop() {
      window.clearInterval(timer);
    },
    storageKey: STORAGE_KEY
  };

  return true;
}
