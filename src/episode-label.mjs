// 选集标签解析：把“第 1 集”这类集数标签与“1080P / 4K / 蓝光”这类清晰度标签分开，
// 避免清晰度被当成集数显示成“第 1080 集”。

const DEFINITION_LABEL_RE = /^(?:(?:2160|1440|1080|720|576|480|360|240)\s*[pPiI]|uhd|fhd|hd|sd|bd|web-?dl|hdtv|4k|2k|8k|蓝光|超清|高清|标清|原画)(?![a-z])/i;
const EXPLICIT_EPISODE_RE = /第\s*[\d一二三四五六七八九十百千万两]+\s*[集话話期]/;

export function looksLikeDefinitionLabel(label = '') {
  const text = String(label || '').trim();
  if (!text) return false;
  if (EXPLICIT_EPISODE_RE.test(text)) return false;
  return DEFINITION_LABEL_RE.test(text);
}

export function episodeNumberFromLabel(label = '', fallback = 1) {
  const text = String(label || '');
  if (looksLikeDefinitionLabel(text)) return fallback;
  const numeric = text.match(/(?:第\s*)?(\d{1,4})\s*(?:集|话|話|期)?/);
  if (numeric) return Number(numeric[1]);
  const cn = text.match(/第([一二三四五六七八九十百千万两]+)[集话話期]/);
  if (!cn) return fallback;
  const digits = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  const value = cn[1];
  if (value === '十') return 10;
  if (value.includes('十')) {
    const [tenPart, onePart] = value.split('十');
    return (tenPart ? digits[tenPart] || 1 : 1) * 10 + (onePart ? digits[onePart] || 0 : 0);
  }
  return digits[value] || fallback;
}

export function compactEpisodeLabel(label = '', index = 0) {
  const text = String(label || '').trim();
  if (/第.+[集话話期]/.test(text)) return text;
  if (looksLikeDefinitionLabel(text)) return text;
  return `第 ${episodeNumberFromLabel(text, index + 1)} 集`;
}
