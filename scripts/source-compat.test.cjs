'use strict';

const assert = require('node:assert');
const { _internals: compat } = require('../electron/source-compat.cjs');
const { _internals: engine } = require('../electron/source-engine.cjs');

let passed = 0;
function t(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  ok - ${name}`);
  } catch (error) {
    console.error(`  FAIL - ${name}`);
    console.error(error && error.stack || error);
    process.exitCode = 1;
  }
}

t('base64: TVBox 配置整包解码', () => {
  const config = JSON.stringify({ sites: [{ key: 'a', name: '源A', type: 1, api: 'https://x.example/api.php/provide/vod' }] });
  const b64 = Buffer.from(config, 'utf8').toString('base64');
  const decoded = compat.maybeBase64Decode(b64);
  assert.ok(decoded, '应识别为 base64');
  assert.deepStrictEqual(JSON.parse(decoded), JSON.parse(config));
});

t('base64: URL-safe 变体与空白', () => {
  const config = JSON.stringify({ sites: [{ name: '甲', type: 0, api: 'http://y.example/api/xml.php' }] });
  const b64 = Buffer.from(config, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_');
  const wrapped = `  \n${b64.slice(0, 40)}\n${b64.slice(40)}  \n`;
  assert.ok(compat.maybeBase64Decode(wrapped), 'URL-safe+换行应可解码');
});

t('base64: 普通 JSON / 短文本不误判', () => {
  assert.strictEqual(compat.maybeBase64Decode('{"sites":[]}'), null);
  assert.strictEqual(compat.maybeBase64Decode('名字|http://x/api'), null);
  assert.strictEqual(compat.maybeBase64Decode('aGVsbG8='), null);
});

const SAMPLE_XML = `<?xml version="1.0" encoding="utf-8"?>
<rss version="5.1">
<list page="1" pagecount="3" pagesize="20" recordcount="57">
<video>
<last>2024-05-01 10:00:00</last>
<id>101</id>
<tid>6</tid>
<name><![CDATA[流浪地球2]]></name>
<type>科幻片</type>
<pic>/upload/vod/101.jpg</pic>
<state>HD</state>
<note>HD中字</note>
<year>2023</year>
<actor><![CDATA[吴京 & 刘德华]]></actor>
<director><![CDATA[郭帆]]></director>
<dl>
<dd flag="qq$/m3u8">第01集$https://cdn.example/101/1.m3u8#第02集$https://cdn.example/101/2.m3u8</dd>
<dd flag="bd">HD$/vod/play/101.html</dd>
</dl>
<des><![CDATA[简介 & 测试]]></des>
</video>
<video>
<last>2024-05-02 08:00:00</last>
<id>102</id>
<name><![CDATA[三体]]></name>
<type>国产剧</type>
<pic>https://cdn.example/102.jpg</pic>
<note>更新至30集</note>
<year>2023</year>
<dl><dd flag="m3u8">第01集$/ts/102/1.m3u8#第02集$/ts/102/2.m3u8</dd></dl>
</video>
</list>
</rss>`;

t('XML: 结构翻译与字段映射', () => {
  assert.ok(compat.isMaccmsXmlText(SAMPLE_XML));
  const json = compat.xmlToVodJson(SAMPLE_XML, null);
  assert.strictEqual(json.code, 1);
  assert.strictEqual(json.total, 57);
  assert.strictEqual(json.pagecount, 3);
  assert.strictEqual(json.list.length, 2);
  const first = json.list[0];
  assert.strictEqual(first.vod_id, '101');
  assert.strictEqual(first.vod_name, '流浪地球2');
  assert.strictEqual(first.type_name, '科幻片');
  assert.strictEqual(first.vod_year, '2023');
  assert.strictEqual(first.vod_remarks, 'HD中字');
  assert.strictEqual(first.vod_actor, '吴京 & 刘德华');
  assert.strictEqual(first.vod_content, '简介 & 测试');
  assert.strictEqual(first.vod_time, '2024-05-01 10:00:00');

  assert.strictEqual(first.vod_play_from, 'qq$$$bd');
  assert.ok(first.vod_play_url.includes('第01集$https://cdn.example/101/1.m3u8#第02集$https://cdn.example/101/2.m3u8'));
  assert.ok(first.vod_play_url.endsWith('$$$HD$/vod/play/101.html'));
});

t('XML: flag 提取去掉 $格式后缀', () => {
  const json = compat.xmlToVodJson(SAMPLE_XML, null);
  assert.ok(json.list[0].vod_play_from.startsWith('qq$$$'));
});

t('XML: 相对 URL 按 base 补全', () => {
  const json = compat.xmlToVodJson(SAMPLE_XML, new URL('https://api.example.com/provide/vod/at/xml/'));
  const second = json.list[1];
  assert.ok(second.vod_pic.startsWith('https://cdn.example/'), '绝对 pic 不变');
  assert.ok(second.vod_play_url.includes('$https://api.example.com/ts/102/1.m3u8'), '相对集数 URL 应补全');
});

t('XML: 属性式 <video id=".."> 变体', () => {
  const xml = `<?xml version="1.0"?><list page="1" recordcount="1"><video id="55" name="属性式片名" type="动作片" year="2020" pic="/p/55.jpg" note="HD"><dl><dd flag="m3u8">正片$/v/55.m3u8</dd></dl></video></list>`;
  const json = compat.xmlToVodJson(xml, new URL('http://a.example/'));
  assert.strictEqual(json.list.length, 1);
  assert.strictEqual(json.list[0].vod_name, '属性式片名');
  assert.strictEqual(json.list[0].vod_id, '55');
  assert.strictEqual(json.list[0].type_name, '动作片');
  assert.ok(json.list[0].vod_play_url.includes('$http://a.example/v/55.m3u8'));
});

t('XML: 普通网页不误判', () => {
  assert.strictEqual(compat.isMaccmsXmlText('<!DOCTYPE html><html><body>hi</body></html>'), false);
  assert.strictEqual(compat.isMaccmsXmlText('{"code":1}'), false);
});

t('GBK: charset 声明直接解码', () => {

  const gbk = Buffer.from([0xB9, 0xFA, 0xB2, 0xFA, 0xBE, 0xE7]);
  assert.strictEqual(compat.decodeSmart(gbk, 'text/xml; charset=gb2312'), '国产剧');
});

t('GBK: 声明 utf-8 实际 GBK 的嗅探回退', () => {
  const gbk = Buffer.from([0xB9, 0xFA, 0xB2, 0xFA, 0xBE, 0xE7]);
  const decoded = compat.decodeSmart(gbk, 'application/json; charset=utf-8');
  assert.strictEqual(decoded, '国产剧', '替换符嗅探应回退 GB18030');
});

t('GBK: 真 UTF-8 中文不受影响', () => {
  const utf8 = Buffer.from('流浪地球', 'utf8');
  assert.strictEqual(compat.decodeSmart(utf8, 'application/json'), '流浪地球');
});

t('sites: type 0/1/缺type 全收，3/csp 跳过计数', () => {
  const converted = compat.convertSites([
    { key: 'a', name: 'JSON源', type: '1', api: 'https://a.example/api.php/provide/vod' },
    { key: 'b', name: 'XML源', type: 0, api: 'https://b.example/api/xml.php' },
    { name: '缺type源', api: 'https://c.example/api.php/provide/vod' },
    { key: 'd', name: '爬虫', type: 3, api: 'https://d.example/csp_AppYsV2' },
    { key: 'e', name: 'csp写法', type: 1, api: 'csp_XPath:https://e.example' },
    { key: 'f', name: '怪type', type: 9, api: 'https://f.example/api' },
    { key: 'g', name: '重复', type: 1, api: 'https://a.example/api.php/provide/vod' }
  ]);
  assert.strictEqual(converted.entries.length, 3);
  assert.strictEqual(converted.skippedSpider, 2);
  assert.strictEqual(converted.skippedOther, 1);
  assert.strictEqual(converted.sawTvBox, true);
  assert.strictEqual(converted.entries[1].api, 'https://b.example/api/xml.php');
});

t('sites: header 字段提取 UA/Referer', () => {
  const converted = compat.convertSites([
    { name: '带头', type: 1, api: 'https://h.example/api.php/provide/vod', headers: { 'User-Agent': 'okhttp/4.9', Referer: 'https://h.example/' } }
  ]);
  assert.deepStrictEqual(converted.entries[0].headers, { ua: 'okhttp/4.9', referer: 'https://h.example/' });
});

t('多仓: storeHouse 与字符串数组识别，且不与带 type 的单仓混淆', () => {
  const wh1 = { storeHouse: [{ sourceName: '仓1', sourceUrl: 'https://w1.example/1.json' }, { sourceName: '仓2', sourceUrl: 'https://w2.example/2.json' }] };
  assert.deepStrictEqual(compat.extractWarehouses(wh1), ['https://w1.example/1.json', 'https://w2.example/2.json']);
  const wh2 = ['https://a.example/1.json', 'https://b.example/2.json'];
  assert.strictEqual(compat.extractWarehouses(wh2).length, 2);
  const single = { sites: [{ name: 'x', type: 1, api: 'https://x.example/api' }], storeHouse: [{ sourceUrl: 'https://w.example/1.json' }] };
  assert.strictEqual(compat.extractWarehouses(single).length, 0, '带 type 的 sites 存在时按单仓处理');
});

t('打分: 关键档位与基线一致（完全相等=110，前缀年份=70，阈值 44）', () => {
  const titles = ['流浪地球'];
  assert.strictEqual(engine.resourceCandidateScore({ vod_name: '流浪地球' }, titles, ''), 110);
  assert.strictEqual(engine.resourceCandidateScore({ vod_name: '流浪地球2024' }, titles, ''), 70);
  assert.strictEqual(engine.resourceCandidateScore({ vod_name: '流浪地球2' }, titles, ''), 22);
  const score = engine.resourceCandidateScore({ vod_name: '流浪地球之末日危机' }, titles, '');

  assert.strictEqual(score, 62);
  assert.ok(engine.resourceCandidateScore({ vod_name: '完全无关的电影' }, titles, '') < 44, '无关标题低于阈值');
});

t('compact: 与基线结构一致（lines/episodes/kind/format）', () => {
  const source = { key: 'k1', name: '测试源' };
  const item = {
    vod_id: 1, vod_name: '测试剧集', vod_year: '2024', type_name: '国产剧', vod_remarks: '更新至12集',
    vod_play_from: '线路A$$$线路B',
    vod_play_url: '第01集$https://x/1.m3u8#第02集$https://x/2.m3u8$$$HD$https://y/a.mp4'
  };
  const compact = engine.compactResourceItem(source, item, { title: '测试剧集' });
  assert.strictEqual(compact.sourceKey, 'k1');
  assert.strictEqual(compact.isSeries, true);
  assert.strictEqual(compact.seasonEpisodeCount, 2);
  assert.strictEqual(compact.lines.length, 2);
  assert.strictEqual(compact.lines[0].episodes[0].kind, 'hls');
  assert.strictEqual(compact.lines[0].episodes[0].format, 'HLS');
  assert.strictEqual(compact.lines[1].episodes[0].kind, 'mp4');
  assert.strictEqual(compact.firstUrl, 'https://x/1.m3u8');
});

t('compact: 相对 URL 被拒（与基线 parsePlayGroups 行为一致，靠兼容层补全后可播）', () => {
  const item = { vod_name: 'X', vod_play_url: '第01集$/relative/1.m3u8' };
  const compact = engine.compactResourceItem({ key: 'k', name: 'n' }, item, { title: 'X' });
  assert.strictEqual(compact, null);
});

t('线路名: 与基线一致，不做清洗', () => {
  const item = {
    vod_name: '还原测试', vod_play_from: 'qq$/m3u8$$$kkm3u8$$$bd',
    vod_play_url: '第01集$https://x/1.m3u8$$$第01集$https://y/1.m3u8$$$HD$https://z/a.mp4'
  };
  const compact = engine.compactResourceItem({ key: 'k', name: 'n' }, item, { title: '还原测试' });
  assert.deepStrictEqual(compact.lines.map((l) => l.name), ['qq$/m3u8', 'kkm3u8', 'bd']);
});

t('AppYsV2: ext 直链 URL → /api.php/app/vod 伪 JSON 源', () => {
  const converted = compat.convertSites([
    { key: 'a', name: 'App源', type: 3, api: 'csp_AppYsV2', ext: 'http://app.example.com:8899' }
  ]);
  assert.strictEqual(converted.entries.length, 1);
  assert.strictEqual(converted.entries[0].api, 'http://app.example.com:8899/api.php/app/vod');
  assert.strictEqual(converted.convertedAppYs, 1);
  assert.strictEqual(converted.skippedSpider, 0);
});

t('AppYsV2: ext 为 JSON 配置（含 api 字段）', () => {
  const converted = compat.convertSites([
    { name: 'App源2', type: '3', api: 'csp_AppYs', ext: JSON.stringify({ api: 'https://s.example.com/api.php/app/vod' }) }
  ]);
  assert.strictEqual(converted.entries[0].api, 'https://s.example.com/api.php/app/vod', '已含端点路径时不重复追加');
});

t('AppYsV2: ext 为 base64 包裹的 JSON 配置', () => {
  const inner = JSON.stringify({ api: 'https://b.example.com/' });
  const converted = compat.convertSites([
    { name: 'App源3', type: 3, api: 'csp_AppYsV2', ext: Buffer.from(inner, 'utf8').toString('base64') }
  ]);
  assert.strictEqual(converted.entries[0].api, 'https://b.example.com/api.php/app/vod');
});

t('AppYsV2: api 本身已是 app/vod 端点直接放行；无法解析的 csp_ 仍跳过', () => {
  const converted = compat.convertSites([
    { name: '直连App', type: 3, api: 'https://x.example.com/api.php/app/vod' },
    { name: 'XPath', type: 3, api: 'csp_XPath' },
    { name: '无ext', type: 3, api: 'csp_AppYsV2' }
  ]);
  assert.strictEqual(converted.entries.length, 1);
  assert.strictEqual(converted.convertedAppYs, 1);
  assert.strictEqual(converted.skippedSpider, 2);
});

t('hot 改写: 首页轨道指纹（pageSize=18 且 pageStart=0）绝不动', () => {
  const payload = { type: 'movie', tag: '热门', pageStart: 0, pageSize: 18 };
  compat.setBrowseHint({ media: 'movie', genre: '喜剧', sort: '热度', year: '' });
  assert.deepStrictEqual(compat.rewriteHotPayload(payload), payload);
});

t('hot 改写: 片库请求 + 新鲜 hint → tag 换成所选类型', () => {
  const rewritten = compat.rewriteHotPayload({ type: 'movie', tag: '热门', pageStart: 24, pageSize: 24 });
  assert.strictEqual(rewritten.tag, '喜剧');
  const allPage1 = compat.rewriteHotPayload({ type: 'movie', tag: '热门', pageStart: 0, pageSize: 12 });
  assert.strictEqual(allPage1.tag, '喜剧', '片库第一页（pageSize 12）同样改写');
});

t('hot 改写: tag 非「热门」/ 全部分类 → 原样直通', () => {
  compat.setBrowseHint({ media: 'movie', genre: '喜剧', sort: '', year: '' });
  assert.strictEqual(compat.rewriteHotPayload({ type: 'movie', tag: '动画', pageSize: 24 }).tag, '动画', 'tag 已是具体类型不改');
  compat.setBrowseHint({ media: 'movie', genre: '', sort: '', year: '' });
  assert.strictEqual(compat.rewriteHotPayload({ type: 'movie', tag: '热门', pageSize: 24 }).tag, '热门', 'genre 为空（全部）不改');
});

t('内置源扩充: 追加三条新源（builtin 身份、计数同步、不与既有重复）', () => {
  const base = {
    sourceCount: 10, builtInSourceCount: 8, customSourceCount: 2,
    sources: [
      { key: 'c1', name: '自定义', api: 'https://custom.example/api', origin: 'custom', modes: ['stable'] },
      { key: 'dyttzy', name: '电影天堂', api: 'http://caiji.dyttzyapi.com/api.php/provide/vod', origin: 'builtin', modes: ['stable'] },
      { key: 'ruyi', name: '如意资源', api: 'https://cj.rycjapi.com/api.php/provide/vod', origin: 'builtin', modes: ['stable'] }
    ]
  };
  const enriched = compat.withExtraBuiltinSources(base);
  const added = enriched.sources.filter((s) => ['1080zyk', 'aqyzy', 'myzy'].includes(s.key));
  assert.strictEqual(added.length, 3, '三条新源全部追加');
  assert.ok(added.every((s) => s.origin === 'builtin' && s.enabled !== false));
  assert.deepStrictEqual(added.map((s) => s.name), ['1080', '爱奇艺', '猫眼']);
  assert.strictEqual(enriched.sourceCount, 13);
  assert.strictEqual(enriched.builtInSourceCount, 11);
  assert.strictEqual(enriched.sources[0].origin, 'custom', '自定义源优先顺序不变');

  const again = compat.withExtraBuiltinSources(enriched);
  assert.strictEqual(again.sources.length, enriched.sources.length);
});

t('hint 语义: 点击「喜剧」芯片后 hint.genre 应为喜剧（而非旧状态「全部」）', () => {

  const current = { media: 'all', genre: '全部', sort: '热度', year: '不限' };
  const clickedText = '喜剧';
  const next = { ...current, genre: clickedText };
  compat.setBrowseHint({ media: next.media, genre: next.genre === '全部' ? '' : next.genre, sort: next.sort, year: next.year });
  const rewritten = compat.rewriteHotPayload({ type: 'movie', tag: '热门', pageStart: 0, pageSize: 12 });
  assert.strictEqual(rewritten.tag, '喜剧', '点击后首个请求即应命中新类型');
});

let asyncPassed = 0;
const asyncCases = [];
function ta(name, fn) { asyncCases.push({ name, fn }); }

function mockSessionFetch({ httpsError, httpOk = true } = {}) {
  const calls = [];
  compat.state.originalFetch = async function mockFetch(input) {
    const urlText = typeof input === 'string' ? input : (input && input.url) || String(input);
    calls.push(urlText);
    if (/^https:/i.test(urlText)) {
      throw new Error(httpsError || 'net::ERR_CONNECTION_RESET at TLS handshake');
    }
    if (!httpOk) throw new Error('net::ERR_CONNECTION_RESET');
    return { ok: true, status: 200, headers: { get: () => 'application/json' }, text: async () => '{}' };
  };
  compat.state.fetchThis = {};
  return calls;
}

ta('http-only: 内置如意(提示域) https 请求直接走 http 双胞胎（不付 RST 往返）', async () => {
  compat.state.httpPreferredHosts.clear();
  const calls = mockSessionFetch();
  const response = await compat.compatFetch('https://cj.rycjapi.com/api.php/provide/vod/?ac=list', {});
  assert.ok(response && response.ok, 'http 双胞胎应成功');
  assert.strictEqual(calls.length, 1);
  assert.ok(calls[0].startsWith('http://cj.rycjapi.com/'), '唯一一次请求应为 http');
});

ta('http-only: 注册源主机 https RST → 重试 http 并学习，后续直走 http', async () => {
  compat.state.httpPreferredHosts.clear();
  compat.state.sourceHosts.add('api.imported.example');
  const calls = mockSessionFetch();
  const first = await compat.compatFetch('https://api.imported.example/api.php/provide/vod/?wd=x', {});
  assert.ok(first.ok);
  assert.strictEqual(calls.length, 2, '先 https 失败再 http 成功');
  assert.ok(calls[0].startsWith('https://'));
  assert.ok(calls[1].startsWith('http://'));
  const learnedUntil = compat.state.httpPreferredHosts.get('api.imported.example');
  assert.ok(learnedUntil > Date.now(), '主机应被学习');
  calls.length = 0;
  const second = await compat.compatFetch('https://api.imported.example/api.php/provide/vod/?wd=y', {});
  assert.ok(second.ok);
  assert.strictEqual(calls.length, 1);
  assert.ok(calls[0].startsWith('http://'), '学习后不再付 https 往返');
});

ta('http-only: 非提示且非注册主机 RST → 原样抛错不重试', async () => {
  compat.state.httpPreferredHosts.clear();
  const calls = mockSessionFetch();
  await assert.rejects(
    () => compat.compatFetch('https://random.example.net/api', {}),
    /ERR_CONNECTION_RESET/
  );
  assert.strictEqual(calls.length, 1, '只应有原 https 一次');
});

ta('http-only: http 双胞胎也失败 → 保留原始错误语义', async () => {
  compat.state.httpPreferredHosts.clear();
  compat.state.sourceHosts.add('api.bothdead.example');
  mockSessionFetch({ httpOk: false });
  await assert.rejects(
    () => compat.compatFetch('https://api.bothdead.example/api', {}),
    /ERR_CONNECTION_RESET at TLS handshake/
  );
});

(async () => {
  for (const { name, fn } of asyncCases) {
    try {
      await fn();
      asyncPassed += 1;
      console.log(`  ok - ${name}`);
    } catch (error) {
      console.error(`  FAIL - ${name}`);
      console.error(error && error.stack || error);
      process.exitCode = 1;
    }
  }
  console.log(`\n${passed + asyncPassed} 个用例通过${process.exitCode ? '（存在失败）' : ''}`);
})();
