'use strict';
const HEADERS = {
  'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 14_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/14.0 Mobile/15E148 Safari/604.1',
  referer: 'https://m.douban.com/',
  'x-requested-with': 'XMLHttpRequest',
  accept: 'application/json, text/plain, */*',
  'accept-language': 'zh-CN,zh;q=0.9'
};

const probe = async (label, kind, params) => {
  const qs = new URLSearchParams({ start: '0', limit: '5', ...params }).toString();
  const url = `https://m.douban.com/rexxar/api/v2/subject/recent_hot/${kind}?${qs}`;
  const t = Date.now();
  try {
    const r = await fetch(url, { headers: HEADERS });
    const text = await r.text();
    let info;
    try {
      const j = JSON.parse(text);
      const items = Array.isArray(j.items) ? j.items : [];
      const first = items[0] || {};
      info = `items=${items.length} total=${j.total} 首条=${first.title} rating=${first.rating?.value ?? '-'} keys=[${Object.keys(first).join(',')}]`;
    } catch {
      info = `非JSON: ${text.slice(0, 60)}`;
    }
    console.log(`${label}: HTTP ${r.status} ${Date.now() - t}ms ${info}`);
  } catch (e) {
    console.log(`${label}: FAIL ${e.message}`);
  }
};

(async () => {
  await probe('电影·热门·全部', 'movie', { category: '热门', type: '全部' });
  await probe('电影·最新', 'movie', { category: '最新', type: '全部' });
  await probe('电影·豆瓣高分', 'movie', { category: '豆瓣高分', type: '全部' });
  await probe('电影·冷门佳片', 'movie', { category: '冷门佳片', type: '全部' });
  await probe('电影·热门·华语', 'movie', { category: '热门', type: '华语' });
  await probe('电视·综合', 'tv', { category: 'tv', type: 'tv' });
  await probe('电视·国产剧', 'tv', { category: 'tv', type: 'tv_domestic' });
  await probe('电视·欧美剧', 'tv', { category: 'tv', type: 'tv_american' });
  await probe('综艺·国内', 'tv', { category: 'show', type: 'show_domestic' });
})();
