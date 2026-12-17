'use strict';

const { _internals: compat } = require('../electron/source-compat.cjs');
const { _internals: engine } = require('../electron/source-engine.cjs');

compat.state.originalFetch = globalThis.fetch;
compat.state.session = globalThis;

const SAMPLES = [
  { name: '电影天堂JSON(基线内置)', api: 'http://caiji.dyttzyapi.com/api.php/provide/vod' },
  { name: '电影天堂XML(同站XML方言)', api: 'http://caiji.dyttzyapi.com/api.php/provide/vod/at/xml/' },
  { name: '非凡资源JSON(基线内置)', api: 'http://ffzy5.tv/api.php/provide/vod' },
  { name: '量子资源XML(基线full档)', api: 'https://cj.lziapi.com/api.php/provide/vod/at/xml/' },
  { name: '乐播XML(18.json导入源)', api: 'https://lbapi9.com/api.php/provide/vod/at/xml/' }
];
const QUERY = { title: '流浪地球', mediaType: 'movie', year: '2019' };

const fetchJson = async (api, params, timeoutMs = 8000) => {
  const url = new URL(api);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { accept: 'application/json, text/plain, */*', 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 CineFlow/3.2.0' }
    });
    const buffer = await response.arrayBuffer();
    const text = compat.decodeSmart(buffer, response.headers.get('content-type') || '');
    const type = response.ok ? (compat.isMaccmsXmlText(text) ? 'xml' : 'json') : `HTTP ${response.status}`;
    return { type, status: response.status, ms: Date.now() - timerStart(url), text };
  } catch (error) {
    return { type: 'error', error: error.message };
  } finally {
    clearTimeout(timer);
  }
};
const t0 = new Map();
const timerStart = (url) => {
  if (!t0.has(url.toString())) t0.set(url.toString(), Date.now());
  return t0.get(url.toString());
};

async function main() {
  console.log('== 1) 配置导入 v2 ==');
  for (const configUrl of ['http://8.129.22.85/Jiang.json', 'https://tv.xn--9swa.com/18.json']) {
    const started = Date.now();
    const result = await compat.translateImportPayload(configUrl).catch((error) => ({ error: error.message }));
    if (result.passthrough) {
      console.log(`  ${configUrl} → 未识别为 TVBox 结构（${Date.now() - started}ms）`);
    } else if (result.entries) {
      console.log(`  ${configUrl} → ${result.note}（${Date.now() - started}ms）`);
      console.log(`    抽样: ${result.entries.slice(0, 3).map((e) => `${e.name}|${e.api}`).join(' ; ')}`);
    } else {
      console.log(`  ${configUrl} → 失败: ${result.error}`);
    }
  }

  console.log('\n== 2) 抽样源全链路（搜片→翻译→打分→compact）==');
  const jobs = SAMPLES.map(async (source) => {
    const started = Date.now();
    const search = await fetchJson(source.api, { ac: 'videolist', wd: QUERY.title });
    if (search.type === 'error') return { ...source, verdict: `请求失败: ${search.error}`, ms: Date.now() - started };
    if (search.type.startsWith('HTTP')) return { ...source, verdict: search.type, ms: Date.now() - started };
    let list = [];
    if (search.type === 'xml') {
      const json = compat.xmlToVodJson(search.text, new URL(source.api));
      list = json.list;
    } else {
      try { list = JSON.parse(search.text.replace(/^\uFEFF/, '').trim()).list || []; } catch { list = []; }
    }
    const titles = engine.uniqueResourceQueries(QUERY);
    const candidates = list
      .map((item) => ({ item, score: engine.resourceCandidateScore(item, titles, '2019') }))
      .filter((e) => e.score >= 44)
      .sort((a, b) => b.score - a.score)
      .slice(0, 4);
    for (const { item } of candidates) {
      if (!engine.parsePlayGroups(item).length && item.vod_id) {
        const detail = await fetchJson(source.api, { ac: 'detail', ids: item.vod_id });
        const detailItem = detail.type === 'xml'
          ? compat.xmlToVodJson(detail.text, new URL(source.api)).list[0]
          : (() => { try { return JSON.parse(detail.text).list[0]; } catch { return null; } })();
        if (detailItem) Object.assign(item, detailItem);
      }
      const compact = engine.compactResourceItem({ key: source.name, name: source.name }, item, QUERY);
      if (compact) {
        return {
          ...source,
          verdict: `OK · 响应=${search.type} · 候选=${candidates.length} · 线路=${compact.playGroupCount} · 集数=${compact.episodeCount} · 首链=${compact.firstUrl.slice(0, 48)}`,
          ms: Date.now() - started
        };
      }
    }
    return { ...source, verdict: `响应=${search.type} · list=${list.length} · 命中候选=0（该源无此片，属正常负结果）`, ms: Date.now() - started };
  });

  const results = await Promise.all(jobs.map((job) => job.catch((e) => ({ verdict: `异常: ${e.message}`, ms: -1 }))));
  for (const r of results) console.log(`  ${r.name}: ${r.verdict}（${r.ms}ms）`);

  const latencies = results.map((r) => r.ms).filter((ms) => ms >= 0);
  if (latencies.length) {
    console.log(`\n== 3) 回显模型对比（同一样本的延迟数据） ==`);
    console.log(`  聚合引擎（并发取首结果）: 首结果 ≈ ${Math.min(...latencies)}ms`);
    console.log(`  基线模型（先等前4源再等其余全部）: ≈ ${Math.max(...latencies)}ms`);
  }
}

main().catch((error) => {
  console.error('验证脚本异常:', error);
  process.exitCode = 1;
});
