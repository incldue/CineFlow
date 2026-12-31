import './cfplayer-more.css';
import { cyclePlayerEnhanceMode, getPlayerEnhanceLabel } from './player-enhance.js';

const SPEEDS = [1, 1.25, 1.5, 1.75, 2, 0.75];
const POLL_MS = 250;

function fmt(rate) {
  const value = Number(rate) || 1;
  return '×' + (Number.isInteger(value) ? value.toFixed(1) : String(value));
}

function visibleRect(video) {
  if (!video.isConnected) return null;
  const rect = video.getBoundingClientRect();
  if (rect.width < 320 || rect.height < 180) return null;
  if (rect.bottom < 120 || rect.right < 120) return null;
  if (rect.top > window.innerHeight - 80) return null;
  const style = window.getComputedStyle(video);
  if (style.display === 'none' || style.visibility === 'hidden') return null;
  if (Number(style.opacity) < 0.05 && rect.width < 500) return null;
  return rect;
}

function largestVideo() {
  let best = null;
  let bestArea = 0;
  let bestRect = null;
  const list = document.querySelectorAll('#playerModal video, #playerStage video, video');
  for (const video of list) {
    const rect = visibleRect(video);
    if (!rect) continue;
    const area = rect.width * rect.height;
    if (area > bestArea) {
      bestArea = area;
      best = video;
      bestRect = rect;
    }
  }
  return bestRect ? { video: best, rect: bestRect } : null;
}

export function initPlayerMore() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  if (window.__cfPlayerMore) return true;

  let menu = null;
  let hotspot = null;
  let anchor = { x: 0, y: 0 };
  let timer = 0;
  let host = null;
  let externalSupported = null;

  const modalOpen = () => {
    const modal = document.querySelector('#playerModal');
    return !!modal && (modal.classList.contains('is-open') || modal.classList.contains('is-closing'));
  };
  const playerOn = () => modalOpen() || !!document.fullscreenElement;

  function item(label, hint, run) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'cfpm-item';
    row.innerHTML = '<span>' + label + '</span><em>' + hint + '</em>';
    row.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      close();
      try {
        run();
      } catch {}
    });
    return row;
  }

  function activeVideo() {
    return largestVideo()?.video || null;
  }

  function ensureMenu() {
    if (menu && document.body.contains(menu) && menu.parentNode === host) return menu;
    if (!host) host = document.body;
    menu = document.createElement('div');
    menu.className = 'cfpm-menu is-hidden';
    menu.addEventListener('click', (event) => event.stopPropagation());
    host.appendChild(menu);
    return menu;
  }

  function render() {
    const node = ensureMenu();
    const el = activeVideo();
    const rate = el ? el.playbackRate || 1 : 1;
    node.innerHTML = '';
    const external = window.cineflowExternal;
    if (external && externalSupported === true) {
      node.appendChild(item('外部播放', '', async () => {
        const video = activeVideo();
        const url = (video && (video.currentSrc || video.src)) || '';
        if (!url) return;
        await external.open({ url: url, title: document.querySelector('#playerTitle')?.textContent || '' });
      }));
    }
    node.appendChild(item('画中画', '', async () => {
      const v = activeVideo();
      if (!v) return;
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else await v.requestPictureInPicture();
    }));
    node.appendChild(item('倍速', fmt(rate), () => {
      const v = activeVideo();
      if (!v) return;
      const index = SPEEDS.indexOf(v.playbackRate);
      v.playbackRate = SPEEDS[(index + 1) % SPEEDS.length];
    }));
    node.appendChild(item('字幕', '', () => {
      document.querySelector('.cf-sub-btn')?.click();
    }));
    node.appendChild(item('画质增强', getPlayerEnhanceLabel(), () => {
      cyclePlayerEnhanceMode();
    }));
    node.appendChild(item('全屏', '', () => {
      const stage = document.querySelector('#playerStage');
      if (document.fullscreenElement) document.exitFullscreen();
      else (stage || activeVideo())?.requestFullscreen?.();
    }));
    node.appendChild(item('下一集', '', () => {
      const next = document.querySelector('#playerEpisodeList .player-episode-button.is-active')?.nextElementSibling;
      if (next && next.matches('.player-episode-button')) next.click();
    }));
    node.appendChild(item('关闭播放', '', () => {
      document.querySelector('#playerStopBtn')?.click();
    }));
    return node;
  }

  function place() {
    if (!menu || menu.classList.contains('is-hidden')) return;
    const width = 156;
    const left = Math.round(Math.min(Math.max(8, anchor.x - width + 18), window.innerWidth - width - 8));
    const top = Math.round(Math.min(Math.max(8, anchor.y - 8 - menu.offsetHeight), window.innerHeight - menu.offsetHeight - 8));
    menu.style.width = width + 'px';
    menu.style.left = left + 'px';
    menu.style.top = top + 'px';
  }

  function open(x, y) {
    anchor = { x, y };
    render();
    menu.classList.remove('is-hidden');
    place();
  }

  function close() {
    if (menu) menu.classList.add('is-hidden');
  }

  function syncHost() {
    const full = document.fullscreenElement;
    const next = full || document.body;
    if (next === host && hotspot && menu && hotspot.parentNode === host && menu.parentNode === host) return;
    host = next;
    try {
      if (hotspot) host.appendChild(hotspot);
      if (menu) host.appendChild(menu);
    } catch {}
  }

  function ensureHotspot() {
    if (hotspot && hotspot.parentNode === host) return hotspot;
    hotspot = document.createElement('button');
    hotspot.type = 'button';
    hotspot.className = 'cfpm-hotspot is-hidden';
    hotspot.setAttribute('aria-label', '播放选项');
    hotspot.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const box = hotspot.getBoundingClientRect();
      if (menu && !menu.classList.contains('is-hidden')) close();
      else open(box.right, box.top + 2);
    });
    host.appendChild(hotspot);
    return hotspot;
  }

  function placeHotspot() {
    syncHost();
    const node = ensureHotspot();
    const found = largestVideo();
    if (!found) {
      node.classList.add('is-hidden');
      return;
    }
    const rect = found.rect;
    const width = 44;
    const height = 34;
    node.style.width = width + 'px';
    node.style.height = height + 'px';
    node.style.left = Math.round(rect.right - width - 4) + 'px';
    node.style.top = Math.round(rect.bottom - height - 4) + 'px';
    node.classList.remove('is-hidden');
    window.__cfPlayerMoreTarget = { tag: found.video.id || found.video.className, right: Math.round(rect.right), bottom: Math.round(rect.bottom) };
  }

  function onDocClick(event) {
    if (!menu || menu.classList.contains('is-hidden')) return;
    if (menu.contains(event.target) || (hotspot && hotspot.contains(event.target))) return;
    close();
  }

  host = document.body;
  document.addEventListener('click', onDocClick, true);
  document.addEventListener('fullscreenchange', () => {
    close();
    host = document.fullscreenElement || document.body;
    placeHotspot();
  });
  window.addEventListener('resize', () => {
    close();
    placeHotspot();
  });

  function probeExternal() {
    const external = window.cineflowExternal;
    if (!external || typeof external.state !== 'function') {
      externalSupported = false;
      return;
    }
    external.state()
      .then((state) => { externalSupported = Boolean(state && state.supported); })
      .catch(() => { externalSupported = false; });
  }

  probeExternal();
  ensureMenu();
  placeHotspot();
  timer = window.setInterval(placeHotspot, POLL_MS);

  window.__cfPlayerMore = {
    open,
    close,
    menu: () => menu,
    hotspot: () => hotspot,
    place: placeHotspot,
    video: () => activeVideo(),
    external: () => externalSupported,
    stop() {
      window.clearInterval(timer);
      close();
      document.removeEventListener('click', onDocClick, true);
    }
  };
  return true;
}
