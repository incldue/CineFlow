'use strict';

const ENDPOINTS = [
  ['阿里 DNS', 'https://dns.alidns.com/resolve?name=image.tmdb.org&type=A'],
  ['DNSPod', 'https://doh.pub/resolve?name=image.tmdb.org&type=A'],
  ['360', 'https://doh.360.cn/resolve?name=image.tmdb.org&type=A'],
  ['edge-smart-doh(JSON尝试)', 'https://edge.1molchuan.top/dns-query?name=image.tmdb.org&type=A'],
  ['当前默认(oaifree)', 'https://arkdo.ddd.oaifree.com/query-dns?name=image.tmdb.org&type=1']
];

const probe = async (name, url) => {
  const t = Date.now();
  try {
    const r = await fetch(url, {
      headers: { accept: 'application/dns-json', 'user-agent': 'CineFlow-DoH/3.4.6' },
      signal: AbortSignal.timeout(5000)
    });
    const text = await r.text();
    let info = text.slice(0, 80);
    try {
      const j = JSON.parse(text);
      const answers = (j.Answer || []).filter((a) => a.type === 1).map((a) => a.data);
      info = `Status=${j.Status} A记录=${answers.slice(0, 3).join(',') || '无'}`;
    } catch {  }
    console.log(`${name}: HTTP ${r.status} ${Date.now() - t}ms ${info}`);
  } catch (e) {
    console.log(`${name}: FAIL ${e.message} ${Date.now() - t}ms`);
  }
};

(async () => {
  for (const [name, url] of ENDPOINTS) await probe(name, url);
})();
