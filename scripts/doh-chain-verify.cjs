'use strict';

const https = require('node:https');
const http = require('node:http');
const dns = require('node:dns').promises;

function tlsProbe(ip, hostname, path, expectJson = true) {
  return new Promise((resolve) => {
    const t = Date.now();
    const req = https.request({
      host: ip, servername: hostname, path, method: 'GET',
      headers: { host: hostname, 'user-agent': 'CineFlow/3.4.6', ...(expectJson ? { accept: 'application/json' } : {}) },
      timeout: 6000, agent: false
    }, (res) => {
      let n = 0, head = '';
      res.on('data', (c) => { if (head.length < 120) head += c.toString('utf8'); n += c.length; if (n > 20000) req.destroy(); });
      const done = () => resolve(`HTTP${res.statusCode} ${Date.now() - t}ms ${n}B cert=OK body[0..60]=${head.replace(/\s+/g, ' ').slice(0, 60)}`);
      res.on('end', done); res.on('close', done);
    });
    req.on('error', (e) => resolve(`FAIL ${e.message} ${Date.now() - t}ms`));
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.end();
  });
}

async function ruyiDiag() {
  console.log('--- 如意资源诊断 ---');

  try {
    const r = await dns.lookup('cj.rycjapi.com', { all: true });
    console.log('[R1] 系统DNS:', JSON.stringify(r));
  } catch (e) { console.log('[R1] 系统DNS FAIL:', e.code || e.message); }

  try {
    const r = await fetch('https://dns.alidns.com/resolve?name=cj.rycjapi.com&type=A', { headers: { accept: 'application/dns-json' }, signal: AbortSignal.timeout(5000) });
    const j = await r.json();
    console.log('[R2] 阿里DoH:', JSON.stringify(j.Answer || j).slice(0, 200));
  } catch (e) { console.log('[R2] 阿里DoH FAIL:', e.message); }

  for (const url of [
    'https://cj.rycjapi.com/api.php/provide/vod/?ac=list',
    'http://cj.rycjapi.com/api.php/provide/vod/?ac=list'
  ]) {
    const t = Date.now();
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(6000), headers: { 'user-agent': 'CineFlow/3.4.6' } });
      const text = (await r.text()).slice(0, 80);
      console.log(`[R3] ${url.split('//')[0]}: OK ${r.status} ${Date.now() - t}ms ${String(text).replace(/\s+/g, ' ')}`);
    } catch (e) {
      const cause = e.cause ? ` cause=${e.cause.code || e.cause.message}` : '';
      console.log(`[R3] ${url.split('//')[0]}: FAIL ${e.message}${cause} ${Date.now() - t}ms`);
    }
  }
}

(async () => {
  console.log('--- TMDB 真实IP直连TLS+SNI（edge-smart-doh 答案） ---');
  console.log('api  @108.138.246.125:', await tlsProbe('108.138.246.125', 'api.themoviedb.org', '/3/configuration'));
  console.log('api  @108.138.246.6  :', await tlsProbe('108.138.246.6', 'api.themoviedb.org', '/3/configuration'));
  console.log('image@89.187.162.242 :', await tlsProbe('89.187.162.242', 'image.tmdb.org', '/t/p/w92/abc.jpg', false));
  console.log('');
  await ruyiDiag();
})();
