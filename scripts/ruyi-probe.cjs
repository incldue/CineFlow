'use strict';
const test = async (url) => {
  const t = Date.now();
  try {
    const r = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 CineFlow/3.2.0' } });
    const b = await r.text();
    let info = '';
    try { info = 'list=' + (JSON.parse(b).list?.length || 0); } catch { info = b.startsWith('<') ? 'XML' : 'parse-fail'; }
    console.log(new URL(url).host, r.status, b.length + 'B', (Date.now() - t) + 'ms', info);
  } catch (e) {
    console.log(new URL(url).host, 'FAIL', e.message, (Date.now() - t) + 'ms');
  }
};
(async () => {
  await test('https://cj.rycjapi.com/api.php/provide/vod?ac=videolist&wd=' + encodeURIComponent('庆余年'));
  await test('https://cj.rycjapi.com/api.php/provide/vod?ac=videolist&wd=' + encodeURIComponent('流浪地球'));
  await test('https://cj.rycjapi.com/api.php/provide/vod?ac=list');
})();
