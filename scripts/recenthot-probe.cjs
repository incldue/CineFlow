'use strict';

const HEADERS = {
  'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
  referer: 'https://m.douban.com/',
  origin: 'https://m.douban.com',
  'x-requested-with': 'XMLHttpRequest',
  accept: 'application/json, text/plain, */*',
  'accept-language': 'zh-CN,zh;q=0.9'
};

const probe = async (kind, tag) => {
  const url = `https://m.douban.com/rexxar/api/v2/subject/recent_hot/${kind}?tag=${encodeURIComponent(tag)}&start=0&limit=8`;
  const t = Date.now();
  try {
    const r = await fetch(url, { headers: HEADERS });
    const text = await r.text();
    let info = text.slice(0, 80);
    try {
      const j = JSON.parse(text);
      const items = Array.isArray(j.items) ? j.items : [];
      const first = items[0] || {};
      info = `items=${items.length} total=${j.total} 首条: id=${first.id ?? '(无)'} uri=${first.uri} title=${first.title} rating=${JSON.stringify(first.rating)} year=${first.year} pic=${first.pic ? '有' : '无'}`;
    } catch {  }
    console.log(`[${kind}] tag=${tag}: HTTP ${r.status} ${Date.now() - t}ms ${info}`);
  } catch (e) {
    console.log(`[${kind}] tag=${tag}: FAIL ${e.message} ${Date.now() - t}ms`);
  }
};

(async () => {
  await probe('movie', '热门');
  await probe('movie', '最新');
  await probe('movie', '豆瓣高分');
  await probe('movie', '冷门佳片');
  await probe('movie', '华语');
  await probe('tv', '综合');
  await probe('tv', '国产剧');
  await probe('tv', '欧美剧');
  await probe('tv', '综艺');
})();
