'use strict';
const APIS = [
  ['1080', 'https://api.1080zyku.com/inc/apijson.php/'],
  ['爱奇艺', 'https://iqiyizyapi.com/api.php/provide/vod/'],
  ['猫眼', 'https://api.maoyanapi.top/api.php/provide/vod/']
];

const probe = async (name, base) => {
  const t = Date.now();
  try {
    const url = `${base.replace(/\/+$/, '')}?ac=videolist&wd=${encodeURIComponent('流浪地球')}`;
    const r = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 CineFlow/3.2.0', accept: 'application/json, text/plain, */*' } });
    const text = await r.text();
    let info;
    try {
      const j = JSON.parse(text.trim().replace(/^\uFEFF/, ''));
      const list = Array.isArray(j.list) ? j.list : [];
      const first = list[0] || {};
      info = `list=${list.length} 首条=${first.vod_name || '?'} 线路=${String(first.vod_play_url || '').includes('$') ? '有' : '无'}`;
    } catch {
      info = text.trimStart().startsWith('<') ? 'XML响应' : `非JSON(${text.slice(0, 40)})`;
    }
    console.log(`${name}: HTTP ${r.status} ${Date.now() - t}ms ${info}`);
  } catch (e) {
    console.log(`${name}: FAIL ${e.message} ${Date.now() - t}ms`);
  }
};

(async () => {
  for (const [name, base] of APIS) await probe(name, base);
})();
