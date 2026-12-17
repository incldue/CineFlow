'use strict';

const assert = require('node:assert');
const http = require('node:http');
const { startSmartDoh, _internals } = require('../electron/smart-doh.cjs');

let passed = 0;
const cases = [];
function t(name, fn) { cases.push({ name, fn }); }

function craftDnsResponse({ rcode = 0, answers = [] }) {
  const name = 'api.themoviedb.org';
  const labels = name.split('.').map((l) => {
    const b = Buffer.from(l);
    return Buffer.concat([Buffer.from([b.length]), b]);
  });
  const qname = Buffer.concat([...labels, Buffer.from([0])]);
  const header = Buffer.alloc(12);
  header.writeUInt16BE(0x1cf0, 0);
  header.writeUInt16BE(0x8180 | (rcode & 0x0f), 2);
  header.writeUInt16BE(1, 4);
  header.writeUInt16BE(answers.length, 6);
  const qtail = Buffer.from([0, 1, 0, 1]);
  const ans = answers.map((a) => {
    const rd = Buffer.from(a.data);
    const head = Buffer.alloc(12);
    head.writeUInt16BE(0xc00c, 0);
    head.writeUInt16BE(a.type, 2);
    head.writeUInt16BE(1, 4);
    head.writeUInt32BE(a.ttl, 6);
    head.writeUInt16BE(rd.length, 10);
    return Buffer.concat([head, rd]);
  });
  return Buffer.concat([header, qname, qtail, ...ans]);
}

function listen(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
}

function close(server) {
  return new Promise((resolve) => server.close(() => resolve()));
}

t('wireformat: buildDnsQuery 结构（长度/头/问题数）', () => {
  const q = _internals.buildDnsQuery('image.tmdb.org', 1);
  assert.ok(q.length > 17, '应含头部+qname+4字节尾');
  assert.strictEqual(q.readUInt16BE(4), 1, 'QDCOUNT=1');
  assert.ok(q.includes(Buffer.from('image')), 'qname 编码包含标签');
});

t('wireformat: parseDnsMessage 解 A/AAAA/rcode（含 CNAME 指针跳跃）', () => {
  const ok = _internals.parseDnsMessage(craftDnsResponse({ answers: [
    { type: 5, ttl: 57, data: [] },
    { type: 1, ttl: 32, data: [89, 187, 162, 242] }
  ] }));
  assert.strictEqual(ok.rcode, 0);
  const a = ok.answers.filter((x) => x.type === 1);
  assert.strictEqual(a.length, 1);
  assert.strictEqual(a[0].data, '89.187.162.242');
  const nx = _internals.parseDnsMessage(craftDnsResponse({ rcode: 3, answers: [] }));
  assert.strictEqual(nx.rcode, 3, 'NXDOMAIN rcode 透传');
  assert.strictEqual(_internals.parseDnsMessage(Buffer.from('short')), null, '畸形报文返回 null');
});

const servers = [];
t('中继: JSON 上游回答 + 缓存命中（二次查询不打上游）', async () => {
  let hits = 0;
  const up = http.createServer((req, res) => {
    hits += 1;
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ Status: 0, Answer: [{ name: 'api.themoviedb.org.', type: 1, TTL: 60, data: '108.138.246.125' }] }));
  });
  const port = await listen(up); servers.push(up);
  const endpoint = await startSmartDoh({
    log: () => {},
    upstreams: [_internals.createUpstream({ url: `http://127.0.0.1:${port}/resolve`, mode: 'json', label: 'fake-json' })]
  });
  assert.ok(/http:\/\/127\.0\.0\.1:\d+\/resolve/.test(endpoint), '应返回本地端点');
  const r1 = await (await fetch(`${endpoint}?name=api.themoviedb.org&type=A`)).json();
  assert.strictEqual(r1.Status, 0);
  assert.strictEqual(r1.Answer[0].data, '108.138.246.125');
  const r2 = await (await fetch(`${endpoint}?name=api.themoviedb.org&type=A`)).json();
  assert.strictEqual(r2.Answer[0].data, '108.138.246.125');
  assert.strictEqual(hits, 1, '第二次应命中中继缓存');
});

t('中继: wireformat 上游（edge-smart-doh 协议形态）', async () => {
  const up = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/dns-message' });
    res.end(craftDnsResponse({ answers: [{ type: 1, ttl: 37, data: [108, 138, 246, 6] }] }));
  });
  const port = await listen(up); servers.push(up);
  const endpoint = await startSmartDoh({
    log: () => {},
    upstreams: [_internals.createUpstream({ url: `http://127.0.0.1:${port}/dns-query`, mode: 'wire', label: 'fake-wire' })]
  });
  const r = await (await fetch(`${endpoint}?name=api.themoviedb.org&type=A`)).json();
  assert.strictEqual(r.Status, 0);
  assert.strictEqual(r.Answer[0].data, '108.138.246.6');
  assert.strictEqual(r.Answer[0].TTL, 37);
});

t('中继: 首上游失败自动轮换到次上游', async () => {
  let badHits = 0; let goodHits = 0;
  const bad = http.createServer((req, res) => { badHits += 1; res.writeHead(500).end(); });
  const good = http.createServer((req, res) => {
    goodHits += 1;
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ Status: 0, Answer: [{ name: 'x.', type: 1, TTL: 60, data: '9.9.9.9' }] }));
  });
  const bp = await listen(bad); const gp = await listen(good); servers.push(bad, good);
  const endpoint = await startSmartDoh({
    log: () => {},
    upstreams: [
      _internals.createUpstream({ url: `http://127.0.0.1:${bp}/resolve`, mode: 'json', label: 'bad' }),
      _internals.createUpstream({ url: `http://127.0.0.1:${gp}/resolve`, mode: 'json', label: 'good' })
    ]
  });
  const r = await (await fetch(`${endpoint}?name=rotate.test&type=A`)).json();
  assert.strictEqual(r.Status, 0);
  assert.strictEqual(r.Answer[0].data, '9.9.9.9');
  assert.strictEqual(badHits, 1);
  assert.strictEqual(goodHits, 1);
});

t('中继: 连续 3 败熔断后不再打该上游（/health 可见）', async () => {
  let badHits = 0;
  const bad = http.createServer((req, res) => { badHits += 1; res.writeHead(500).end(); });
  const good = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ Status: 0, Answer: [{ name: 'y.', type: 1, TTL: 60, data: '8.8.8.8' }] }));
  });
  const bp = await listen(bad); const gp = await listen(good); servers.push(bad, good);
  const endpoint = await startSmartDoh({
    log: () => {},
    upstreams: [
      _internals.createUpstream({ url: `http://127.0.0.1:${bp}/resolve`, mode: 'json', label: 'bad' }),
      _internals.createUpstream({ url: `http://127.0.0.1:${gp}/resolve`, mode: 'json', label: 'good' }),
    ]
  });
  const origin = new URL(endpoint).origin;
  for (let i = 0; i < 4; i += 1) {
    const r = await (await fetch(`${endpoint}?name=cb-${i}.test&type=A`)).json();
    assert.strictEqual(r.Status, 0, `第 ${i + 1} 次仍应成功`);
  }
  assert.strictEqual(badHits, 3, '3 败后熔断，第 4 次不再打坏上游');
  const health = await (await fetch(`${origin}/health`)).json();
  assert.ok(health.ok);
  const broken = health.upstreams.find((u) => u.label === 'bad');
  assert.ok(broken && broken.brokenUntil > 0, '/health 应显示熔断剩余毫秒');
});

t('中继: 全部上游失败 → 502 + Status 2', async () => {
  const bad = http.createServer((req, res) => res.writeHead(500).end());
  const bp = await listen(bad); servers.push(bad);
  const endpoint = await startSmartDoh({
    log: () => {},
    upstreams: [_internals.createUpstream({ url: `http://127.0.0.1:${bp}/resolve`, mode: 'json', label: 'bad' })]
  });
  const res = await fetch(`${endpoint}?name=dead.test&type=A`);
  assert.strictEqual(res.status, 502);
  const body = await res.json();
  assert.strictEqual(body.Status, 2);
});

t('中继: 非法 name → 400 + Status 1', async () => {
  const good = http.createServer((req, res) => res.writeHead(500).end());
  const gp = await listen(good); servers.push(good);
  const endpoint = await startSmartDoh({
    log: () => {},
    upstreams: [_internals.createUpstream({ url: `http://127.0.0.1:${gp}/resolve`, mode: 'json', label: 'bad' })]
  });
  const res = await fetch(`${endpoint}?name=${encodeURIComponent('a b/c')}&type=A`);
  assert.strictEqual(res.status, 400);
});

t('默认上游链: edge-smart-doh 排首位（wire 模式）+ arkdo 兜底在列', () => {
  const upstreams = _internals.defaultUpstreams();
  assert.strictEqual(upstreams[0].mode, 'wire');
  assert.ok(upstreams[0].url.includes('edge.1molchuan.top'), 'edge-smart-doh 公开实例应为首选');
  assert.ok(upstreams.some((u) => u.url.includes('arkdo.ddd.oaifree.com')), '3.4.4 默认上游保留为兜底');
  assert.ok(upstreams.some((u) => u.url.includes('dns.alidns.com')), '国内秒级上游在列');
});

(async () => {
  for (const { name, fn } of cases) {
    try {
      await fn();
      passed += 1;
      console.log(`  ok - ${name}`);
    } catch (error) {
      console.error(`  FAIL - ${name}`);
      console.error(error && error.stack || error);
      process.exitCode = 1;
    }
  }
  await Promise.all(servers.map(close));
  console.log(`\n${passed} 个用例通过${process.exitCode ? '（存在失败）' : ''}`);
})();
