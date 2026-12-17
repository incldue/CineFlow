'use strict';

const https = require('node:https');
const { execSync } = require('node:child_process');

let proxy = '(无)';
try {
  const out = execSync('reg query "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings" /v ProxyServer 2>nul').toString();
  const m = out.match(/ProxyServer\s+REG_SZ\s+(\S+)/);
  if (m) proxy = m[1];
} catch {  }
console.log('[1] 系统代理:', proxy);

function proxiedGet(proxyStr, url, headers = {}) {
  return new Promise((resolve, reject) => {
    let host = proxyStr, port = 80;
    if (proxyStr.startsWith('http://')) proxyStr = proxyStr.slice(7);
    const at = proxyStr.lastIndexOf(':');
    if (at > 0) { host = proxyStr.slice(0, at); port = Number(proxyStr.slice(at + 1)) || 80; }
    const target = new URL(url);
    const req = https.request({
      host, port, method: 'CONNECT', path: `${target.hostname}:443`, timeout: 5000
    });
    req.on('connect', (res, socket) => {
      const inner = https.get({
        host: target.hostname, path: target.pathname + target.search, socket,
        agent: false, headers: { ...headers, host: target.hostname }, timeout: 6000
      }, (r) => {
        let t = ''; r.setEncoding('utf8');
        r.on('data', (c) => t += c);
        r.on('end', () => resolve({ status: r.statusCode, text: t }));
      });
      inner.on('error', reject);
    });
    req.on('error', reject);
    req.setTimeout(5000, () => req.destroy(new Error('CONNECT timeout')));
    req.end();
  });
}

async function groundTruth() {
  for (const host of ['image.tmdb.org', 'api.themoviedb.org']) {
    const url = `https://dns.google/resolve?name=${host}&type=A`;
    try {
      const r = await proxiedGet(proxy, url, { accept: 'application/dns-json' });
      const j = JSON.parse(r.text);
      const ips = (j.Answer || []).filter((a) => a.type === 1).map((a) => a.data);
      console.log(`[2] ${host} 真实IP(经代理dns.google): ${ips.join(', ') || '无'}`);
    } catch (e) {
      console.log(`[2] ${host} 真实IP查询失败: ${e.message}`);
    }
  }
}

function buildDnsQuery(name, type = 1) {
  const labels = name.split('.');
  let len = 12 + 1 + labels.reduce((s, l) => s + l.length + 1, 0) + 4;

  len = 12 + 4 + labels.reduce((s, l) => s + 1 + Buffer.byteLength(l), 0) + 1;
  const buf = Buffer.alloc(len);
  buf.writeUInt16BE(0x1234, 0);
  buf.writeUInt16BE(0x0100, 2);
  buf.writeUInt16BE(1, 4);
  let off = 12;
  for (const l of labels) {
    buf.writeUInt8(Buffer.byteLength(l), off++);
    buf.write(l, off); off += Buffer.byteLength(l);
  }
  buf.writeUInt8(0, off++);
  buf.writeUInt16BE(type, off); off += 2;
  buf.writeUInt16BE(1, off);
  return buf;
}

function parseDnsAnswer(buf) {
  const qd = buf.readUInt16BE(4);
  let off = 12;
  for (let i = 0; i < qd; i++) {
    while (off < buf.length) {
      const len = buf.readUInt8(off++);
      if (len === 0) break;
      off += len;
    }
    off += 4;
  }
  const recs = [];
  const ancount = buf.readUInt16BE(6);
  for (let i = 0; i < ancount && off < buf.length; i++) {

    while (off < buf.length) {
      const len = buf.readUInt8(off);
      if (len === 0) { off += 1; break; }
      if ((len & 0xc0) === 0xc0) { off += 2; break; }
      off += 1 + len;
    }
    const type = buf.readUInt16BE(off); off += 2;
    off += 2;
    const ttl = buf.readUInt32BE(off); off += 4;
    const rdlen = buf.readUInt16BE(off); off += 2;
    const rd = buf.subarray(off, off + rdlen); off += rdlen;
    if (type === 1 && rdlen === 4) {
      recs.push({ type: 'A', ttl, data: Array.from(rd).join('.') });
    } else if (type === 28 && rdlen === 16) {
      const seg = [];
      for (let s = 0; s < 16; s += 2) seg.push(rd.readUInt16BE(s).toString(16));
      recs.push({ type: 'AAAA', ttl, data: seg.join(':') });
    } else if (type === 5) {
      recs.push({ type: 'CNAME', ttl, data: '(跳过)' });
    } else {
      const httpsR = type === 64 ? ' [HTTPS记录]' : '';
      recs.push({ type: `TYPE${type}${httpsR}`, ttl, data: `len=${rdlen}` });
    }
  }
  return { status: buf.readUInt16BE(2) & 0xf, recs };
}

async function edgeSmartDoh(host) {
  const q = buildDnsQuery(host, 1).toString('base64url');
    const url = `https://dns.google/resolve?name=${host}&type=A`;
  const t = Date.now();
  try {
    const r = await fetch(url, {
      headers: { accept: 'application/dns-message', 'user-agent': 'CineFlow-DoH/3.4.6' },
      signal: AbortSignal.timeout(6000)
    });
    const buf = Buffer.from(await r.arrayBuffer());
    const { status, recs } = parseDnsAnswer(buf);
    const summary = recs.map((x) => `${x.type}:${x.data}(ttl${x.ttl})`).slice(0, 6).join(' ');
    console.log(`[3] edge-smart-doh ${host}: HTTP${r.status} ${Date.now() - t}ms rcode=${status} ${summary || '(空)'}`);
  } catch (e) {
    console.log(`[3] edge-smart-doh ${host}: FAIL ${e.message} ${Date.now() - t}ms`);
  }
}

function tlsProbe(ip, hostname, path) {
  return new Promise((resolve) => {
    const t = Date.now();
    const req = https.request({
      host: ip, servername: hostname, path, method: 'GET',
      headers: { host: hostname, 'user-agent': 'CineFlow/3.4.6', accept: 'application/json' },
      timeout: 5000, agent: false,
      rejectUnauthorized: true
    }, (res) => {
      let n = 0; res.on('data', (c) => { n += c.length; if (n > 3000) req.destroy(); });
      res.on('end', () => resolve(`HTTP${res.statusCode} ${Date.now() - t}ms ${n}B`));
      res.on('close', () => resolve(`HTTP${res.statusCode} ${Date.now() - t}ms ~${n}B`));
    });
    req.on('error', (e) => resolve(`FAIL ${e.message} ${Date.now() - t}ms`));
    req.on('timeout', () => { req.destroy(new Error('timeout')); });
    req.end();
  });
}

async function ruyiProbe() {
  const t = Date.now();
  try {
    const r = await fetch('https://cj.rycjapi.com/api.php/provide/vod/?ac=list', {
      signal: AbortSignal.timeout(6000), headers: { 'user-agent': 'CineFlow/3.4.6' }
    });
    const text = (await r.text()).slice(0, 100);
    console.log(`[5] 如意API直连: HTTP${r.status} ${Date.now() - t}ms ${text.replace(/\s+/g, ' ')}`);
  } catch (e) {
    console.log(`[5] 如意API直连: FAIL ${e.message} ${Date.now() - t}ms`);
  }
}

(async () => {
  await groundTruth();
  await edgeSmartDoh('image.tmdb.org');
  await edgeSmartDoh('api.themoviedb.org');

  console.log('[4] 直连TLS+SNI测试（候选=Cloudflare官方边缘 104.16.58.1 / 162.159.140.226(SNI api.themoviedb.org)）:');
  console.log('    api:', await tlsProbe('104.16.58.1', 'api.themoviedb.org', '/3/configuration'));
  console.log('    api:', await tlsProbe('162.159.140.226', 'api.themoviedb.org', '/3/configuration'));
  await ruyiProbe();
})();
