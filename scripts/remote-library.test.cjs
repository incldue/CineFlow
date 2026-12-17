'use strict';

const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert');

const { parseMediaName, naturalSort } = require('../electron/remote-library.cjs');
const { createOpenlistClient } = require('../electron/openlist-adapter.cjs');
const { createWebdavClient, parseMultistatus } = require('../electron/webdav-adapter.cjs');
const { createRemoteLibrary } = require('../electron/remote-library.cjs');

let passed = 0;
function check(name, fn) {
  try {
    fn();
    passed += 1;
  } catch (error) {
    console.log('FAIL ' + name + ' · ' + (error && error.message));
    throw error;
  }
}

check('文件名解析：年份/季集/清晰度', () => {
  const a = parseMediaName('Dune.Part.Two.2024.2160p.WEB-DL.x265.mkv');
  assert.strictEqual(a.year, '2024');
  assert.strictEqual(a.ext, 'mkv');
  assert.ok(/dune/i.test(a.title));
  const b = parseMediaName('沙丘2.S02E03.1080p.mp4');
  assert.strictEqual(b.season, 2);
  assert.strictEqual(b.episode, 3);
  const c = parseMediaName('繁花 第18集.mkv');
  assert.strictEqual(c.episode, 18);
  const d = parseMediaName('Poor.Things.2023.1080p.WEBRip.mp4');
  assert.strictEqual(d.year, '2023');
  assert.ok(!/1080p/i.test(d.title));
});

check('分集自然排序', () => {
  const list = [{ name: 'e10', episode: 10 }, { name: 'e2', episode: 2 }, { name: 'e1', episode: 1 }].sort(naturalSort);
  assert.deepStrictEqual(list.map((item) => item.episode), [1, 2, 10]);
});

check('WebDAV multistatus 解析', () => {
  const xml = '<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"><d:response><d:href>/dav/Movies/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat></d:response><d:response><d:href>/dav/Movies/Dune%202024.mkv</d:href><d:propstat><d:prop><d:resourcetype/><d:getcontentlength>1024</d:getcontentlength></d:prop></d:propstat></d:response></d:multistatus>';
  const entries = parseMultistatus(xml);
  assert.strictEqual(entries.length, 2);
  assert.strictEqual(entries[0].isDir, true);
  assert.strictEqual(entries[1].size, 1024);
});

const FILES = [
  { name: '沙丘2.S01E02.1080p.mkv', is_dir: false, size: 7, parent: '/Movies/沙丘2' },
  { name: '沙丘2.S01E03.1080p.mkv', is_dir: false, size: 8, parent: '/Movies/沙丘2' },
  { name: 'Dune.Part.Two.2024.1080p.mp4', is_dir: false, size: 5, parent: '/Movies' },
  { name: 'Dune.Part.Two.2024.srt', is_dir: false, size: 1, parent: '/Movies' }
];

function respond(res, payload) {
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify(payload));
}

const server = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (chunk) => chunks.push(chunk));
  req.on('end', () => {
    const body = Buffer.concat(chunks).toString('utf8');
    let parsed = {};
    try { parsed = JSON.parse(body || '{}'); } catch { parsed = {}; }
    if (req.url === '/api/auth/login') { respond(res, { code: 200, data: { token: 'tok-1' } }); return; }
    if (req.url === '/api/fs/list') { respond(res, { code: 200, data: { content: [{ name: 'Movies', is_dir: true, size: 0 }, { name: 'readme.txt', is_dir: false, size: 3 }] } }); return; }
    if (req.url === '/api/fs/search') {
      const hit = /沙丘|dune/i.test(String(parsed.keywords || ''));
      respond(res, { code: 200, data: { content: hit ? FILES : [] } });
      return;
    }
    if (req.url === '/api/fs/get') { respond(res, { code: 200, data: { name: 'file.mp4', raw_url: 'http://127.0.0.1/file.mp4', sign: '' } }); return; }
    if (req.method === 'PROPFIND') {
      res.writeHead(207, { 'content-type': 'application/xml' });
      res.end('<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"><d:response><d:href>/dav/Movies/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat></d:response></d:multistatus>');
      return;
    }
    res.writeHead(404).end();
  });
});

async function main() {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  const httpJson = async (target, init = {}) => {
    const response = await fetch(target, init);
    const text = await response.text();
    let json = null;
    try { json = JSON.parse(text); } catch { json = null; }
    return { ok: response.ok, status: response.status, text, json, headers: response.headers };
  };

  const openClient = createOpenlistClient({ httpJson });
  const openLib = { id: 'rl_open', kind: 'openlist', baseUrl: base, root: '/', authType: 'password', username: 'u', password: 'p' };
  const listed = await openClient.list(openLib, '/');
  check('OpenList 列目录', () => {
    assert.strictEqual(listed.length, 2);
    assert.strictEqual(listed[0].isDir, true);
  });
  const found = await openClient.search(openLib, '/', '沙丘');
  check('OpenList 搜索', () => {
    assert.strictEqual(found.length, FILES.length);
    assert.ok(found.every((entry) => Boolean(entry.dir)));
  });
  const stat = await openClient.stat(openLib, '/Movies/a.mp4');
  check('OpenList 取直链', () => {
    assert.ok(/^http:\/\/127\.0\.0\.1/.test(stat.rawUrl));
  });

  const dav = createWebdavClient({ httpJson });
  const davEntries = await dav.list({ baseUrl: base, authType: 'none', username: '', password: '' }, '/dav');
  check('WebDAV 列目录', () => {
    assert.ok(davEntries.some((entry) => entry.isDir));
  });

  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-remote-'));
  const remote = createRemoteLibrary({ userDataDir, ipcMain: null, session: { fetch: (target, init) => fetch(target, init) }, log: () => {} });
  remote.attachEngine({
    compactResourceItem: (source, item) => {
      const episodes = String(item.vod_play_url).split('#').map((segment) => {
        const index = segment.lastIndexOf('$');
        return { label: index > 0 ? segment.slice(0, index) : '播放', url: index > 0 ? segment.slice(index + 1) : segment };
      });
      return {
        sourceKey: source.key,
        sourceName: source.name,
        title: item.vod_name,
        episodes: episodes.length,
        lines: [{ name: item.vod_play_from, episodes }],
        subtitles: item.subtitles || []
      };
    },
    resourceCandidateScore: (item) => (/沙丘/.test(String(item.vod_name || '')) ? 90 : 70)
  });
  await new Promise((resolve) => setTimeout(resolve, 150));

  const saved = remote._internals.sanitizeLib({ kind: 'openlist', name: '测试库', baseUrl: base, root: '/', authType: 'password', username: 'u', password: 'p' });
  remote._internals.config().libs.push(saved);
  const masked = remote._internals.maskLib(saved);
  check('凭据脱敏', () => {
    assert.ok(!('password' in masked));
    assert.strictEqual(masked.hasSecret, true);
  });
  check('resolveByApi 命中/未命中', () => {
    assert.strictEqual(remote.resolveByApi(base).id, saved.id);
    assert.strictEqual(remote.resolveByApi('https://other.example.com'), null);
  });

  const compact = await remote.searchSource({ key: 'c1', name: '远端', api: base }, { title: '沙丘2', year: '2024' }, Date.now() + 5000);
  check('远程库归一为资源条目', () => {
    assert.ok(compact && compact.title);
    assert.ok(compact.episodes >= 2);
    assert.ok(compact.lines[0].episodes.every((episode) => /^http:\/\/127\.0\.0\.1:\d+\/r\//.test(episode.url)));
  });
  check('合集命中系列分支', () => {
    assert.ok(/沙丘/.test(compact.title));
  });

  const bridged = await remote.searchSource({ key: 'c2', name: 'CMS', api: 'https://cms.example.com/api.php/provide/vod/' }, { title: '沙丘2' }, Date.now() + 5000);
  check('非远程源交回引擎', () => {
    assert.strictEqual(bridged, undefined);
  });
  const tested = await remote.testRemote({ api: base });
  check('远程库测速', () => {
    assert.strictEqual(tested.ok, true);
    assert.ok(tested.count >= 1);
  });

  try { server.closeAllConnections(); } catch {  }
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(userDataDir, { recursive: true, force: true });
  console.log(passed + ' 个用例通过');
  process.exitCode = 0;
}

main().catch((error) => {
  console.log('FAIL ' + String((error && error.message) || error));
  process.exit(1);
});
