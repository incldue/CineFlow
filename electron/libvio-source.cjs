'use strict';

// LibVIO 站点适配：搜索 / 详情 / 播放地址解析 / 浏览器验证会话 / 预热。
// 所有站点细节（地址、选择器、超时）都集中在这里，其它模块只通过导出函数使用。

const BASE = 'https://www.libvio.pw';
const ORIGIN = BASE;
const REFERER = BASE + '/';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const COOKIE_NAME = '__cdn_verified';
const LIBVIO_HOST_RE = /(^|\.)libvio\.(?:pw|mov|com|tv|cc|net)$/i;
const NOTICE_RE = /notice\.libvio|notice\.mp4|\/notice(?:[\/?#]|$)/i;
const MEDIA_EXT_RE = /\.(?:mp4|m4v|webm|mov|mkv|flv|ts|m3u8|mpd)(?:$|[?#])/i;

const TTL = { search: 5 * 60 * 1000, detail: 30 * 60 * 1000, play: 2 * 60 * 1000, negative: 20 * 1000 };
const TIMEOUT = { page: 8000, api: 8000, probe: 6000, verify: 32000 };
const VERIFY_POLL_MS = 500;
const VERIFY_FRESH_MS = 5 * 60 * 1000;

class LibvioError extends Error {
  constructor(code, message) {
    super(message || code);
    this.code = code;
  }
}

/* ------------------------------ 纯解析函数 ------------------------------ */

function decodeEntities(value) {
  return String(value || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_m, code) => { try { return String.fromCharCode(Number(code)); } catch { return ''; } })
    .trim();
}

function stripTags(value) {
  return decodeEntities(String(value || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' '));
}

function isHttpUrl(value) {
  return /^https?:\/\//i.test(String(value || '').trim());
}

function isLibvioUrl(value) {
  try { return LIBVIO_HOST_RE.test(new URL(String(value)).hostname); } catch { return false; }
}

function isNoticeUrl(value) {
  return NOTICE_RE.test(String(value || ''));
}

function isMediaUrl(value) {
  return isHttpUrl(value) && MEDIA_EXT_RE.test(String(value));
}

function absoluteUrl(value, base = BASE) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  try { return new URL(raw, base.endsWith('/') ? base : base + '/').toString(); } catch { return ''; }
}

function extractJsonObject(text, fromIndex) {
  const source = String(text || '');
  const start = source.indexOf('{', fromIndex);
  if (start < 0) return '';
  let depth = 0;
  let quote = '';
  let escaped = false;
  for (let i = start; i < source.length; i += 1) {
    const ch = source[i];
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (ch === '\\') { escaped = true; continue; }
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  return '';
}

function parseLooseObject(raw) {
  const text = String(raw || '');
  const out = {};
  const re = /["']?([A-Za-z_][\w]*)["']?\s*:\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|(-?\d+(?:\.\d+)?|true|false|null))/g;
  let m;
  while ((m = re.exec(text))) {
    const key = m[1];
    let value;
    if (m[2] !== undefined) value = m[2];
    else if (m[3] !== undefined) value = m[3];
    else {
      const lit = m[4];
      value = lit === 'true' ? true : lit === 'false' ? false : lit === 'null' ? null : Number(lit);
    }
    out[key] = value;
  }
  return out;
}

function parseJsonLike(raw) {
  const text = String(raw || '').trim();
  if (!text) return null;
  try { return JSON.parse(text); } catch { return parseLooseObject(text); }
}

function parseSearchHtml(html, base = BASE) {
  const results = [];
  const seen = new Set();
  const anchorRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = anchorRe.exec(String(html || '')))) {
    const attrs = m[1] || '';
    const inner = m[2] || '';
    const hrefMatch = attrs.match(/href=["']([^"']*\/detail\/(\d+)\.html[^"']*)["']/i);
    if (!hrefMatch) continue;
    const id = hrefMatch[2];
    if (seen.has(id)) continue;
    seen.add(id);
    const titleAttr = attrs.match(/title=["']([^"']+)["']/i);
    const imageAttr = (attrs + inner).match(/(?:data-original|data-src)="([^"]+)"|src="([^"]+\.(?:jpg|jpeg|png|webp)[^"]*)"/i);
    const remarksMatch = inner.match(/<span[^>]*class=["'][^"']*pic-text[^"']*["'][^>]*>([\s\S]*?)<\/span>/i);
    const text = stripTags(inner);
    results.push({
      id,
      url: absoluteUrl(hrefMatch[1], base),
      title: decodeEntities(titleAttr ? titleAttr[1] : text),
      pic: imageAttr ? absoluteUrl(imageAttr[1] || imageAttr[2], base) : '',
      remarks: remarksMatch ? stripTags(remarksMatch[1]) : ''
    });
  }
  return results;
}

function scanBlocks(html, pattern) {
  const source = String(html || '');
  const re = new RegExp('<([a-z0-9]+)\\b[^>]*' + pattern + '[^>]*>', 'gi');
  const starts = [];
  let m;
  while ((m = re.exec(source))) {
    starts.push({ index: m.index, end: m.index + m[0].length, tag: m[1].toLowerCase(), open: m[0] });
  }
  return starts.map((item, index) => {
    const next = starts[index + 1];
    const limit = next ? next.index : source.length;
    const closeRe = new RegExp('</' + item.tag + '>', 'gi');
    closeRe.lastIndex = item.end;
    const closeMatch = closeRe.exec(source);
    const end = closeMatch && closeMatch.index < limit ? closeMatch.index : limit;
    return {
      attrs: item.open,
      inner: source.slice(item.end, end),
      index: item.index
    };
  });
}

function attrValue(attrs, name) {
  const re = new RegExp(name + "\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)')", 'i');
  const m = String(attrs || '').match(re);
  return m ? (m[1] !== undefined ? m[1] : m[2]) : '';
}

function extractMetaContent(html, name) {
  const source = String(html || '');
  const re = /<meta\b[^>]*>/gi;
  let m;
  while ((m = re.exec(source))) {
    const tag = m[0];
    const key = attrValue(tag, 'property') || attrValue(tag, 'name');
    if (String(key || '').toLowerCase() !== String(name).toLowerCase()) continue;
    return attrValue(tag, 'content');
  }
  return '';
}

function parseDetailHtml(html, base = BASE) {
  const source = String(html || '');
  const h1 = source.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
  const title = stripTags(h1 ? h1[1] : (extractMetaContent(source, 'og:title') || extractMetaContent(source, 'title') || (source.match(/<title>([\s\S]*?)<\/title>/i) || [])[1] || ''));
  const picRaw = extractMetaContent(source, 'og:image')
    || attrValue((source.match(/<img\b[^>]*(?:data-original|data-src)[^>]*>/i) || [''])[0], 'data-original')
    || attrValue((source.match(/<img\b[^>]*(?:data-original|data-src)[^>]*>/i) || [''])[0], 'data-src');
  const contentBlock = scanBlocks(source, "class=[\"'][^\"']*detail-content[^\"']*[\"']")[0];
  const infoText = stripTags(contentBlock ? contentBlock.inner : '');
  const fullText = stripTags(source);
  const pick = (label) => {
    const m = fullText.match(new RegExp(label + '[\\s:：]*([^\\s<>/|]{1,24})'));
    return m ? m[1] : '';
  };
  const yearMatch = fullText.match(/(?:年份|上映|release)[\s:：]*((?:19|20)\d{2})/i) || fullText.match(/\b((?:19|20)\d{2})\b/);
  const typeMatch = infoText.match(/(?:分类|类型|类别)[\s:：]*([^\s]{1,20})/) || fullText.match(/(?:分类|类型|类别)[\s:：]*([^\s<>/|]{1,20})/);
  const scoreMatch = fullText.match(/(?:豆瓣|评分|score)[\s:：]*([0-9]+(?:\.[0-9]+)?)/i);
  const description = stripTags(extractMetaContent(source, 'description') || extractMetaContent(source, 'og:description') || pick('简介')).slice(0, 300);

  const tabs = scanBlocks(source, "class=[\"'][^\"']*detail-source-tab[^\"']*[\"']");
  const panes = scanBlocks(source, "class=[\"'][^\"']*detail-source-pane[^\"']*[\"']");
  const labelBySid = new Map();
  for (const tab of tabs) {
    const sid = attrValue(tab.attrs, 'data-sid');
    const label = stripTags(tab.inner).replace(/\s+/g, ' ');
    if (sid && label) labelBySid.set(String(sid), label);
  }

  const sources = [];
  for (const pane of panes) {
    const sid = String(attrValue(pane.attrs, 'data-sid') || '');
    if (!sid) continue;
    const episodes = [];
    const linkRe = /<a\b[^>]*href=["']([^"']*\/w\/(\d+)-(\d+)-(\d+)\.html)[^"']*["'][^>]*>([\s\S]*?)<\/a>/gi;
    let lm;
    while ((lm = linkRe.exec(pane.inner))) {
      const label = stripTags(lm[5]) || ('第' + (episodes.length + 1) + '集');
      episodes.push({
        label,
        url: absoluteUrl(lm[1], base),
        sid: lm[3],
        nid: lm[4]
      });
    }
    if (!episodes.length) continue;
    sources.push({
      sid,
      name: labelBySid.get(sid) || ('线路 ' + sid),
      episodes
    });
  }

  return {
    title,
    year: yearMatch ? yearMatch[1] : '',
    type: typeMatch ? String(typeMatch[1]).trim() : '',
    score: scoreMatch ? scoreMatch[1] : '',
    description,
    pic: picRaw ? absoluteUrl(picRaw, base) : '',
    sources
  };
}

function parsePlayerAaaa(html) {
  const source = String(html || '');
  const index = source.indexOf('player_aaaa');
  if (index < 0) return null;
  const brace = source.indexOf('{', index);
  if (brace < 0) return null;
  const raw = extractJsonObject(source, brace);
  if (!raw) return null;
  return parseJsonLike(raw);
}

function extractMediaCandidates(html, base = BASE) {
  const source = String(html || '');
  const found = [];
  const push = (value) => {
    const url = absoluteUrl(String(value || '').replace(/\\\//g, '/'), base);
    if (!isHttpUrl(url) || isNoticeUrl(url)) return;
    if (!MEDIA_EXT_RE.test(url)) return;
    if (!found.includes(url)) found.push(url);
  };
  const attrRe = /(?:src|data-src|data-url|video-url)=["']([^"']+)["']/gi;
  let m;
  while ((m = attrRe.exec(source))) push(m[1]);
  const rawRe = /https?:\/\/[^\s"'<>\\]+?\.(?:mp4|m3u8|flv|mpd|webm)(?:\?[^\s"'<>\\]*)?/gi;
  while ((m = rawRe.exec(source))) push(m[0]);
  const slashRe = /\\\/([^"'\s<>]+?\.(?:mp4|m3u8|flv|mpd|webm)(?:\?[^"'\s<>]*)?)/gi;
  while ((m = slashRe.exec(source))) push(/^https?:/i.test(m[1]) ? m[1] : ('https://' + m[1]));
  return found;
}

function parsePlayPage(html, base = BASE) {
  const source = String(html || '');
  const player = parsePlayerAaaa(source);
  const iframeMatch = source.match(/<iframe\b[^>]*src=["']([^"']+)["']/i);
  const iframeUrl = iframeMatch ? absoluteUrl(iframeMatch[1], base) : '';
  return {
    player,
    iframeUrl,
    cfg: parseLibvioCfg(source) || (player && player.LIBVIO_CFG) || null,
    candidates: extractMediaCandidates(source, base)
  };
}

function parseLibvioCfg(html) {
  const source = String(html || '');
  const index = source.indexOf('LIBVIO_CFG');
  if (index < 0) return null;
  const brace = source.indexOf('{', index);
  if (brace < 0) return null;
  const raw = extractJsonObject(source, brace);
  if (!raw) return null;
  const parsed = parseJsonLike(raw);
  if (!parsed) return null;
  const cfg = {
    parseUrl: absoluteUrl(parsed.parseUrl || parsed.parse_url || '', BASE),
    rawUrl: String(parsed.rawUrl || parsed.raw_url || parsed.url || ''),
    ep: parsed.ep !== undefined ? parsed.ep : (parsed.episode !== undefined ? parsed.episode : '')
  };
  return cfg.parseUrl || cfg.rawUrl ? cfg : null;
}

function base64Decode(value) {
  try { return Buffer.from(String(value || ''), 'base64').toString('utf8'); } catch { return ''; }
}

function unescapeOnce(value) {
  try { return unescape(String(value || '')); } catch { return String(value || ''); }
}

function decodePlayerUrl(rawUrl, encrypt) {
  const raw = String(rawUrl || '').trim();
  if (!raw) return '';
  const mode = Number(encrypt) || 0;
  const attempts = [];
  if (mode === 2) {
    attempts.push(raw, base64Decode(raw), unescapeOnce(base64Decode(raw)), base64Decode(unescapeOnce(raw)));
  } else if (mode === 1 || mode === 3) {
    attempts.push(unescapeOnce(raw), base64Decode(unescapeOnce(raw)), base64Decode(raw), raw);
  } else {
    attempts.push(raw);
  }
  for (const item of attempts) {
    const value = String(item || '').trim();
    if (isHttpUrl(value)) return value;
  }
  if (mode === 2) {
    const once = base64Decode(raw);
    if (isHttpUrl(once)) return once;
  }
  return '';
}

function mediaKindOf(url) {
  const text = String(url || '').toLowerCase();
  if (/\.m3u8(?:$|[?#])/.test(text)) return 'hls';
  if (/\.mpd(?:$|[?#])/.test(text)) return 'dash';
  if (/\.flv(?:$|[?#])/.test(text)) return 'flv';
  if (/\.mp4(?:$|[?#])/.test(text)) return 'mp4';
  if (/\.webm(?:$|[?#])/.test(text)) return 'webm';
  // 带签名的 CDN 地址经常把文件名放在查询串里（如 filename="Inception.mp4"）
  if (/\.m3u8/i.test(text)) return 'hls';
  if (/\.flv/i.test(text)) return 'flv';
  if (/\.mp4/i.test(text)) return 'mp4';
  if (/\.webm/i.test(text)) return 'webm';
  return 'native';
}

// 带签名的地址（X-Amz-Date + X-Amz-Expires）按真实过期时间做短缓存
function signedUrlExpiresAt(url) {
  try {
    const parsed = new URL(String(url));
    const expires = Number(parsed.searchParams.get('X-Amz-Expires') || 0);
    if (!expires) return 0;
    const dateText = String(parsed.searchParams.get('X-Amz-Date') || '');
    const match = dateText.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
    if (!match) return 0;
    const start = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5]), Number(match[6]));
    return start + expires * 1000;
  } catch { return 0; }
}

function cacheTtlFor(url) {
  const expiresAt = signedUrlExpiresAt(url);
  if (!expiresAt) return TTL.play;
  const remain = expiresAt - Date.now() - 30000;
  return remain > 5000 ? Math.min(TTL.play, remain) : 0;
}

function mediaFormatLabel(kind) {
  switch (kind) {
    case 'hls': return 'HLS';
    case 'dash': return 'DASH';
    case 'flv': return 'FLV';
    case 'mp4': return 'MP4';
    case 'webm': return 'WebM';
    default: return '直连';
  }
}

/* ------------------------------ 会话验证 ------------------------------ */

const state = {
  verifiedUntil: 0,
  verifying: null,
  lastFailureAt: 0,
  failures: 0,
  queue: Promise.resolve(),
  searchCache: new Map(),
  detailCache: new Map(),
  playCache: new Map(),
  inflight: new Map()
};

function moduleOf(session) {
  return session && session.defaultSession ? session.defaultSession : session;
}

function isLibvioHost(url) {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return LIBVIO_HOST_RE.test(host);
  } catch { return false; }
}

async function readVerifiedCookie(session) {
  try {
    const ses = moduleOf(session);
    const list = await ses.cookies.get({ url: BASE + '/', name: COOKIE_NAME });
    const cookie = Array.isArray(list) ? list[0] : null;
    if (!cookie) return null;
    const expiresAt = cookie.expirationDate ? Number(cookie.expirationDate) * 1000 : 0;
    if (expiresAt && expiresAt <= Date.now()) return null;
    return { value: cookie.value, expiresAt };
  } catch { return null; }
}

async function ensureVerified(session, options = {}) {
  const cookie = await readVerifiedCookie(session);
  if (cookie) {
    const until = cookie.expiresAt || (Date.now() + VERIFY_FRESH_MS);
    state.verifiedUntil = until;
    if (!options.force && until - Date.now() > VERIFY_FRESH_MS) return true;
    if (!options.force && options.allowNearExpiry) return true;
  } else if (!options.force) {
    state.verifiedUntil = 0;
  }
  if (state.verifying) return state.verifying.catch(() => false);
  const retryGate = state.lastFailureAt ? state.lastFailureAt + Math.min(120000, 5000 * Math.pow(2, Math.max(0, state.failures - 1))) : 0;
  if (!options.force && retryGate > Date.now()) return false;
  state.verifying = enqueueVerify(session).finally(() => { state.verifying = null; });
  return state.verifying;
}

function enqueueVerify(session) {
  const run = () => runVerifyWindow(session);
  state.queue = state.queue.then(run, run);
  return state.queue;
}

async function runVerifyWindow(session) {
  let win = null;
  let blockDownload = null;
  const ses = moduleOf(session);
  try {
    const { BrowserWindow } = require('electron');
    if (!BrowserWindow) return false;
    win = new BrowserWindow({
      show: false,
      skipTaskbar: true,
      focusable: false,
      width: 1280,
      height: 800,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        backgroundThrottling: false,
        session: ses,
        webSecurity: true
      }
    });
    win.setMenuBarVisibility?.(false);
    const contents = win.webContents;
    contents.setWindowOpenHandler?.(() => ({ action: 'deny' }));
    const guard = (event, url) => { if (!isLibvioHost(url)) event.preventDefault(); };
    contents.on('will-navigate', guard);
    contents.on('will-redirect', guard);
    blockDownload = (event, _item, webContents) => {
      if (webContents === contents) event.preventDefault();
    };
    ses.on('will-download', blockDownload);
    contents.on('did-fail-load', () => { /* 轮询继续，失败由超时兜底 */ });

    contents.loadURL(BASE + '/').catch(() => {});
    const deadline = Date.now() + TIMEOUT.verify;
    while (Date.now() < deadline) {
      const cookie = await readVerifiedCookie(ses);
      if (cookie) {
        state.verifiedUntil = cookie.expiresAt || (Date.now() + 30 * 60 * 1000);
        state.failures = 0;
        state.lastFailureAt = 0;
        return true;
      }
      await new Promise((resolve) => setTimeout(resolve, VERIFY_POLL_MS));
    }
    state.failures += 1;
    state.lastFailureAt = Date.now();
    return false;
  } catch {
    state.failures += 1;
    state.lastFailureAt = Date.now();
    return false;
  } finally {
    try { if (blockDownload) ses.removeListener('will-download', blockDownload); } catch {  }
    try { if (win && !win.isDestroyed()) win.destroy(); } catch {  }
  }
}

/* ------------------------------ 网络请求 ------------------------------ */

function makeError(code, message) {
  return new LibvioError(code, message);
}

async function requestText(session, url, options = {}) {
  const ses = moduleOf(session);
  const controller = new AbortController();
  const timeoutMs = Number(options.timeoutMs || TIMEOUT.page);
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await ses.fetch(url, {
      method: options.method || 'GET',
      redirect: 'follow',
      signal: controller.signal,
      credentials: 'include',
      cache: 'no-store',
      headers: {
        accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
        'accept-language': 'zh-CN,zh;q=0.9,en;q=0.6',
        'user-agent': UA,
        referer: options.referer || REFERER,
        ...(options.body ? { 'content-type': 'application/json; charset=utf-8' } : {}),
        ...(options.headers || {})
      },
      body: options.body
    });
    const finalUrl = response.url || url;
    const text = await response.text();
    if (response.status === 401 || response.status === 403 || /browser verification|just a moment|cf-browser-verification/i.test(text.slice(0, 4000))) {
      state.verifiedUntil = 0;
      warmup(session).catch(() => {});
      throw makeError('VERIFYING', 'LibVIO 正在完成浏览器验证，请稍后重试');
    }
    if (!response.ok) {
      throw makeError('HTTP_ERROR', 'LibVIO 请求失败（HTTP ' + response.status + '）');
    }
    if (!isLibvioHost(finalUrl)) {
      throw makeError('REDIRECT', 'LibVIO 页面被重定向到站外');
    }
    return { text, url: finalUrl, status: response.status };
  } catch (error) {
    if (error && error.code) throw error;
    if (error && error.name === 'AbortError') throw makeError('TIMEOUT', 'LibVIO 请求超时');
    throw makeError('NETWORK', 'LibVIO 请求失败：' + ((error && error.message) || '网络异常'));
  } finally {
    clearTimeout(timer);
  }
}

function cacheGet(map, key) {
  const hit = map.get(key);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) { map.delete(key); return null; }
  return hit.value;
}

function cacheSet(map, key, value, ttl) {
  map.set(key, { value, expiresAt: Date.now() + ttl });
  if (map.size > 120) {
    const first = map.keys().next().value;
    if (first !== undefined) map.delete(first);
  }
}

async function withInflight(key, run) {
  if (state.inflight.has(key)) return state.inflight.get(key);
  const promise = run().finally(() => state.inflight.delete(key));
  state.inflight.set(key, promise);
  return promise;
}

/* ------------------------------ 搜索与详情 ------------------------------ */

function normalizeTitle(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/&amp;/g, '&')
    .replace(/[（(][^）)]*?[）)]/g, '')
    .replace(/第[一二三四五六七八九十0-9]+季/g, '')
    .replace(/[\s·・:：,，.。!！?？'"“”‘’《》〈〉\-—_/\\|]+/g, '')
    .trim();
}

function titlesMatch(candidate, payload) {
  const got = normalizeTitle(candidate);
  if (!got) return false;
  const wants = [payload.title, payload.originalTitle, payload.name].map(normalizeTitle).filter(Boolean);
  if (!wants.length) return true;
  return wants.some((want) => got === want || got.startsWith(want) || want.startsWith(got));
}

function yearMatches(detailYear, payload) {
  const want = String(payload.year || payload.releaseDate || '').match(/\d{4}/)?.[0] || '';
  const got = String(detailYear || '').match(/\d{4}/)?.[0] || '';
  if (!want || !got) return true;
  return Math.abs(Number(want) - Number(got)) <= 1;
}

function resourceItemFromDetail(detail) {
  const from = [];
  const urls = [];
  for (const source of detail.sources) {
    from.push(source.name);
    urls.push(source.episodes.map((ep) => ep.label + '$' + ep.url).join('#'));
  }
  if (!from.length) return null;
  return {
    vod_name: detail.title,
    vod_year: detail.year,
    type_name: detail.type,
    vod_pic: detail.pic,
    vod_remarks: detail.score ? ('评分 ' + detail.score) : '',
    vod_play_from: from.join('$$$'),
    vod_play_url: urls.join('$$$')
  };
}

async function fetchDetail(session, url) {
  const cached = cacheGet(state.detailCache, url);
  if (cached) return cached;
  return withInflight('detail:' + url, async () => {
    const { text } = await requestText(session, url, { timeoutMs: TIMEOUT.page });
    const detail = parseDetailHtml(text, url);
    cacheSet(state.detailCache, url, detail, TTL.detail);
    return detail;
  });
}

const SEARCH_INTERVAL_MS = Number(process.env.LIVIO_SEARCH_INTERVAL_MS || 5600);
let searchChain = Promise.resolve();
let lastSearchAt = 0;

function waitMs(ms) {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, Math.max(0, ms));
    if (timer && typeof timer.unref === 'function') timer.unref();
  });
}

function isRateLimitPage(html) {
  return /请不要频繁操作|搜索时间间隔/.test(String(html || '')) && !/\/detail\//.test(String(html || ''));
}

// 站点搜索限流：两次搜索请求至少间隔 5 秒，这里串行排队并保证间隔。
function fetchSearchHtml(session, url) {
  const run = async () => {
    const gap = lastSearchAt ? lastSearchAt + SEARCH_INTERVAL_MS - Date.now() : 0;
    if (gap > 0) await waitMs(gap + 250);
    lastSearchAt = Date.now();
    const result = await requestText(session, url, { timeoutMs: TIMEOUT.page });
    if (isRateLimitPage(result.text)) {
      await waitMs(SEARCH_INTERVAL_MS + 400);
      lastSearchAt = Date.now();
      return requestText(session, url, { timeoutMs: TIMEOUT.page });
    }
    return result;
  };
  const next = searchChain.then(run, run);
  searchChain = next.catch(() => {});
  return next;
}

async function search(session, payload = {}) {
  const queries = [];
  for (const value of [payload.title, payload.originalTitle, payload.name]) {
    const q = String(value || '').trim();
    if (q.length >= 1 && !queries.includes(q)) queries.push(q);
  }
  if (!queries.length) return null;

  for (const query of queries) {
    const searchUrl = BASE + '/search/-------------.html?wd=' + encodeURIComponent(query);
    let html;
    try {
      const cached = cacheGet(state.searchCache, searchUrl);
      if (cached) html = cached;
      else {
        html = (await fetchSearchHtml(session, searchUrl)).text;
        cacheSet(state.searchCache, searchUrl, html, TTL.search);
      }
    } catch (error) {
      if (process.env.LIBVIO_DEBUG) console.log('[libvio] search error', query, error && error.code, error && error.message);
      if (error && error.code === 'VERIFYING') return { pending: true, message: error.message };
      continue;
    }
    const results = parseSearchHtml(html, BASE);
    if (process.env.LIBVIO_DEBUG) console.log('[libvio] search', query, 'results', results.length, results.slice(0, 3).map((r) => r.title), 'rateLimited', isRateLimitPage(html));
    const ordered = results
      .filter((item) => titlesMatch(item.title, payload))
      .slice(0, 8);
    for (const item of ordered) {
      let detail;
      try { detail = await fetchDetail(session, item.url); } catch (error) {
        if (process.env.LIBVIO_DEBUG) console.log('[libvio] detail error', item.url, error && error.code, error && error.message);
        continue;
      }
      if (process.env.LIBVIO_DEBUG) console.log('[libvio] detail', item.url, detail.title, detail.year, detail.sources.length);
      if (!titlesMatch(detail.title, payload)) continue;
      if (!yearMatches(detail.year, payload)) continue;
      const resource = resourceItemFromDetail(detail);
      if (resource) return resource;
    }
  }
  return null;
}

/* ------------------------------ 播放地址解析 ------------------------------ */

function failurePayload(originalUrl, code, message) {
  return {
    originalUrl,
    url: originalUrl,
    resolved: false,
    kind: 'page',
    format: '网页解析',
    contentType: '',
    requiresProxy: true,
    provider: 'libvio',
    error: code,
    message
  };
}

function registerHosts(urls) {
  try {
    const compat = require('./source-compat.cjs')._internals;
    if (!compat || typeof compat.registerMediaHost !== 'function') return;
    for (const url of urls) {
      if (!isHttpUrl(url)) continue;
      compat.registerMediaHost(url, REFERER);
    }
  } catch {  }
}

async function probeCandidate(session, url) {
  if (!isHttpUrl(url) || isNoticeUrl(url)) return false;
  const ses = moduleOf(session);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT.probe);
  try {
    const response = await ses.fetch(url, {
      method: 'GET',
      headers: {
        range: 'bytes=0-1023',
        'user-agent': UA,
        referer: REFERER,
        accept: '*/*'
      },
      credentials: 'include',
      redirect: 'follow',
      signal: controller.signal
    });
    const type = String(response.headers.get('content-type') || '').toLowerCase();
    const status = response.status;
    try { await response.body?.cancel?.(); } catch {  }
    if (status === 403 || status === 404 || status === 410) return false;
    if (type.includes('text/html') || type.includes('application/xhtml')) return false;
    if (status === 200 || status === 206) return true;
    return isMediaUrl(url);
  } catch (error) {
    if (error && error.name === 'AbortError') return true; // 超时不误判失效
    return isMediaUrl(url);
  } finally {
    clearTimeout(timer);
  }
}

async function resolveEncryptedViaYd(session, pageUrl, cfg) {
  if (!cfg || !cfg.parseUrl || !cfg.rawUrl) return '';
  const { text } = await requestText(session, cfg.parseUrl, {
    method: 'POST',
    referer: pageUrl,
    timeoutMs: TIMEOUT.api,
    body: JSON.stringify({ url: cfg.rawUrl, ep: cfg.ep })
  });
  const trimmed = String(text || '').trim();
  if (!trimmed) return '';
  const parsed = parseJsonLike(trimmed);
  const pick = (value) => {
    if (typeof value === 'string') return value;
    if (value && typeof value === 'object') {
      for (const key of ['url', 'parse', 'data', 'playUrl', 'play_url', 'result']) {
        const found = pick(value[key]);
        if (found) return found;
      }
    }
    return '';
  };
  let found = pick(parsed);
  if (!found) {
    const rawMatch = trimmed.match(/https?:\/\/[^\s"'<>\\]+/);
    if (rawMatch) found = rawMatch[0];
  }
  const url = absoluteUrl(String(found || '').replace(/\\\//g, '/'), pageUrl);
  if (!url || isNoticeUrl(url)) return '';
  if (!isMediaUrl(url) && !/m3u8|\.mp4/i.test(url)) return '';
  return url;
}

async function resolvePlayUrl(session, rawUrl) {
  const originalUrl = String(rawUrl || '').trim();
  if (!isLibvioUrl(originalUrl)) {
    return failurePayload(originalUrl, 'INVALID_URL', '不是 LibVIO 播放页链接');
  }
  const cached = cacheGet(state.playCache, originalUrl);
  if (cached) return cached;

  return withInflight('play:' + originalUrl, async () => {
    let page;
    try {
      page = await requestText(session, originalUrl, { timeoutMs: TIMEOUT.page });
    } catch (error) {
      return failurePayload(originalUrl, (error && error.code) || 'NETWORK', (error && error.message) || 'LibVIO 页面请求失败');
    }

    const parsed = parsePlayPage(page.text, page.url);
    const player = parsed.player || {};
    const encrypt = player.encrypt !== undefined ? Number(player.encrypt) : 0;
    const decoded = decodePlayerUrl(player.url || player.url_encrypt || '', encrypt);
    const candidates = [];

    const addCandidate = (url) => {
      const value = absoluteUrl(String(url || ''), page.url);
      if (!isHttpUrl(value) || isNoticeUrl(value)) return;
      if (!candidates.includes(value)) candidates.push(value);
    };
    addCandidate(decoded);
    for (const item of parsed.candidates || []) addCandidate(item);

    let ydCfg = parsed.cfg;
    const looksEncrypted = !isMediaUrl(decoded) || /yd\.php|\/vid\//i.test(decoded);
    if (!ydCfg && (looksEncrypted || singleLineFrom(player))) {
      // 站点把 yd189 / vr2 的 iframe 地址写在 /static/player/<from>.js 里，页面本身没有 iframe 标签
      let iframe = parsed.iframeUrl || (isMediaUrl(decoded) ? '' : decoded);
      if (!iframe && player.url) {
        const from = String(player.from || '').toLowerCase();
        if (/^[a-z0-9_]+$/i.test(from)) {
          if (from === 'yd189' || from.startsWith('yd')) {
            const qs = new URLSearchParams({
              url: String(player.url || ''),
              next: String(player.url_next || ''),
              id: String(player.id || ''),
              nid: String(player.nid || '')
            });
            iframe = BASE + '/vid/yd.php?' + qs.toString();
          } else if (from === 'vr2') {
            const qs = new URLSearchParams({
              url: String(player.url || ''),
              next: String(player.url_next || ''),
              id: String(player.id || ''),
              nid: String(player.nid || '')
            });
            iframe = BASE + '/vid/plyr/vr2.php?' + qs.toString();
          }
        }
      }
      if (iframe && isLibvioHost(iframe) && !isMediaUrl(iframe)) {
        try {
          const framePage = await requestText(session, iframe, { timeoutMs: TIMEOUT.api, referer: page.url });
          ydCfg = parseLibvioCfg(framePage.text);
          if (!ydCfg) for (const item of extractMediaCandidates(framePage.text, framePage.url)) addCandidate(item);
        } catch (error) {
          if (error && error.code === 'VERIFYING') return failurePayload(originalUrl, 'VERIFYING', error.message);
        }
      }
    }

    if (process.env.LIBVIO_DEBUG) console.log('[libvio] play', originalUrl, 'from', player.from, 'encrypt', encrypt, 'decoded', String(decoded).slice(0, 80), 'cfg', !!ydCfg, 'candidates', candidates.length);
    if (ydCfg) {
      try {
        const ydUrl = await resolveEncryptedViaYd(session, page.url, ydCfg);
        if (process.env.LIBVIO_DEBUG) console.log('[libvio] yd parse result', String(ydUrl).slice(0, 120));
        if (ydUrl) addCandidate(ydUrl);
      } catch (error) {
        if (error && error.code === 'VERIFYING') return failurePayload(originalUrl, 'VERIFYING', error.message);
      }
    }

    // 已知明文 MP4 直接验证
    for (const candidate of candidates) {
      const ok = await probeCandidate(session, candidate);
      if (!ok) continue;
      registerHosts([candidate]);
      const kind = mediaKindOf(candidate);
      const result = {
        originalUrl,
        url: candidate,
        resolved: true,
        kind,
        format: mediaFormatLabel(kind),
        contentType: kind === 'mp4' ? 'video/mp4' : '',
        requiresProxy: true,
        provider: 'libvio',
        headers: { referer: REFERER, origin: ORIGIN },
        candidates: candidates.slice(0, 6)
      };
      const ttl = cacheTtlFor(candidate);
      if (ttl > 0) cacheSet(state.playCache, originalUrl, result, ttl);
      return result;
    }

    const message = candidates.length
      ? '该线路需要登录或当前不可用，请切换 BD5 线路'
      : '该线路暂未解析到可播放地址，请切换 BD5 线路';
    const failure = failurePayload(originalUrl, candidates.length ? 'LIVIO_LOGIN_REQUIRED' : 'LIVIO_NO_MEDIA', message);
    cacheSet(state.playCache, originalUrl, failure, TTL.negative);
    return failure;
  });
}

function singleLineFrom(player) {
  const from = String(player.from || player.flag || '').toLowerCase();
  return from.includes('yd') || from.includes('hd5');
}

/* ------------------------------ 健康检查 / 预热 ------------------------------ */

async function health(session, options = {}) {
  const startedAt = Date.now();
  const cookie = await readVerifiedCookie(session);
  const verified = !!cookie;
  const verifying = !!state.verifying;
  const result = {
    ok: verified,
    verified,
    verifying,
    cookieExpiresAt: cookie && cookie.expiresAt ? cookie.expiresAt : 0,
    message: verified ? '已验证' : (verifying ? '验证中' : '待验证')
  };
  if (verified && options.probe !== false) {
    try {
      const ses = moduleOf(session);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const response = await ses.fetch(BASE + '/', {
        method: 'GET',
        headers: { 'user-agent': UA, referer: REFERER, range: 'bytes=0-2047' },
        credentials: 'include',
        redirect: 'follow',
        signal: controller.signal,
        cache: 'no-store'
      });
      clearTimeout(timer);
      try { await response.body?.cancel?.(); } catch {  }
      result.ok = response.status < 500;
      result.status = response.status;
    } catch (error) {
      result.ok = false;
      result.error = (error && error.name === 'AbortError') ? '探测超时' : '探测失败';
    }
  }
  result.elapsedMs = Date.now() - startedAt;
  return result;
}

function warmup(session) {
  const ses = moduleOf(session);
  if (!ses) return Promise.resolve(false);
  return ensureVerified(ses).catch(() => false);
}

function invalidate() {
  state.verifiedUntil = 0;
}

module.exports = {
  BASE,
  ORIGIN,
  REFERER,
  UA,
  COOKIE_NAME,
  TTL,
  SEARCH_INTERVAL_MS,
  isRateLimitPage,
  LibvioError,
  isLibvioUrl,
  isNoticeUrl,
  isMediaUrl,
  isHttpUrl,
  absoluteUrl,
  decodeEntities,
  stripTags,
  decodePlayerUrl,
  mediaKindOf,
  signedUrlExpiresAt,
  cacheTtlFor,
  mediaFormatLabel,
  parseSearchHtml,
  parseDetailHtml,
  parsePlayPage,
  parseLibvioCfg,
  parsePlayerAaaa,
  extractMediaCandidates,
  resourceItemFromDetail,
  normalizeTitle,
  search,
  resolvePlayUrl,
  health,
  warmup,
  ensureVerified,
  readVerifiedCookie,
  invalidate
};
