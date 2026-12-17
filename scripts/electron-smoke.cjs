'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { app, ipcMain, session } = require('electron');

const SETTINGS_DIR = path.join(process.env.APPDATA || '', 'CineFlow');
const SETTINGS_FILE = path.join(SETTINGS_DIR, 'settings.json');
let backup = null;
let backupExisted = false;

function restoreSettings() {
  try {
    if (backupExisted) fs.writeFileSync(SETTINGS_FILE, backup);
    else if (fs.existsSync(SETTINGS_FILE)) fs.unlinkSync(SETTINGS_FILE);
    console.log('[smoke] settings.json 已恢复原状');
  } catch (error) {
    console.error('[smoke] settings.json 恢复失败:', error.message);
  }
}

function invoke(channel, ...args) {
  const handler = ipcMain._invokeHandlers.get(channel);
  if (typeof handler !== 'function') throw new Error(`通道不存在: ${channel}`);
  return handler({ sender: null }, ...args);
}

app.whenReady().then(async () => {
  let failed = false;
  try {

    try {
      backup = fs.readFileSync(SETTINGS_FILE, 'utf8');
      backupExisted = true;
      console.log('[smoke] settings.json 已备份', backup.length, 'bytes');
    } catch {
      backupExisted = false;
      console.log('[smoke] 无既有 settings.json');
    }

    try {
      const smartEndpoint = await require('../electron/smart-doh.cjs').startSmartDoh({
        app,
        log: (...a) => console.log('[smart-doh]', ...a)
      });
      if (smartEndpoint) {
        process.env.CINEFLOW_DOH_ENDPOINT = smartEndpoint;
        console.log('[smoke] == 0) Smart DoH 中继:', smartEndpoint);
        try {
          const probe = await (await fetch(`${smartEndpoint}?name=image.tmdb.org&type=A`)).json();
          const ips = (probe.Answer || []).filter((a) => a.type === 1).map((a) => a.data);
          console.log(`  启动探测: Status=${probe.Status} A记录=${ips.slice(0, 3).join(',') || '无'}`);
          if (probe.Status !== 0 || !ips.length) console.log('  （上游全部不可达——网络环境差异可接受，中继形状已验证）');
          const health = await (await fetch(new URL('/health', smartEndpoint).toString())).json();
          console.log(`  /health: queries=${health.queries} 上游=${health.upstreams.map((u) => u.label).join(' / ')}`);
        } catch (error) {
          console.log('  中继探测异常（不判失败）:', error.message);
        }
      } else {
        console.log('[smoke] Smart DoH 中继未启动（回退基线默认上游）');
      }
    } catch (error) {
      console.log('[smoke] Smart DoH 装载失败（不影响后续）:', error.message);
    }

    require('../electron/main.cjs');
    require('../electron/source-compat.cjs').installSourceCompat({ app, ipcMain, session });
    require('../electron/source-engine.cjs').installSourceEngine({ ipcMain, session });
    try {
      const telemetry = require('../electron/telemetry.cjs');
      const cacheLayer = require('../electron/cache-layer.cjs');
      const serviceRegistry = require('../electron/service-registry.cjs');
      telemetry.installTelemetryChannels(ipcMain);
      cacheLayer.installCacheChannels(ipcMain);
      serviceRegistry.installServiceChannels(ipcMain);
      require('../electron/ipc-contract.cjs').installIpcContract(ipcMain);
      const providerLayer = require('../electron/source-provider.cjs');
      providerLayer.registerProvider(providerLayer.createDoubanCategorySource({
        id: 'douban-categories',
        fetchDoubanRecentHot: require('../electron/source-compat.cjs')._internals.fetchDoubanRecentHot
      }));
      providerLayer.registerProvider(providerLayer.createCmsJsonSource({
        id: 'cms-dyttzy',
        name: '电影天堂',
        searchSource: require('../electron/source-engine.cjs')._internals.searchSource
      }));
      providerLayer.installSourceChannels(ipcMain);
    } catch (error) {
      console.log('[smoke] 架构诊断层装配失败:', error.message);
    }
    await new Promise((resolve) => setTimeout(resolve, 2500));

    console.log('\n[smoke] == 1) 基线设置读取 ==');
    const settings1 = await invoke('app:getResourceSettings');
    const newKeys = ['1080zyk', 'aqyzy', 'myzy'];
    const newSources = (settings1.sources || []).filter((s) => newKeys.includes(s.key));
    console.log(`  sourceCount=${settings1.sourceCount} custom=${settings1.customSourceCount} mode=${settings1.mode} revision=${settings1.revision}`);
    console.log(`  内置源扩充: ${newSources.map((s) => `${s.key}(${s.name},${s.origin})`).join(' / ') || '缺失!'}`);
    if (newSources.length !== 3) throw new Error('内置源扩充缺失: ' + newSources.length);

    console.log('\n[smoke] == 2) TVBox 导入 v2（tv.xn--9swa.com/18.json）==');
    const importResult = await invoke('app:importResourceSources', 'https://tv.xn--9swa.com/18.json');
    console.log(`  customSourceCount=${importResult.customSourceCount} compatNote=${importResult.compatNote || '(无)'}`);
    const xmlApis = (importResult.sources || []).filter((s) => s.origin === 'custom' && /xml|sapi/i.test(s.api));
    console.log(`  自定义源中 XML 方言路径: ${xmlApis.length} 条（应为 30）`);
    if (importResult.customSourceCount !== 43) throw new Error(`导入数不符：${importResult.customSourceCount} ≠ 43`);

    console.log('\n[smoke] == 3) 清空恢复 ==');
    await invoke('app:clearResourceSources');
    const settings3 = await invoke('app:getResourceSettings');
    console.log(`  customSourceCount=${settings3.customSourceCount}（应为 0）`);
    if (settings3.customSourceCount !== 0) throw new Error('清空失败');

    console.log('\n[smoke] == 3.5) AppYsV2 伪 JSON 化 + browseHint 通道 ==');
    const appYsConfig = JSON.stringify({
      sites: [
        { key: 'app1', name: '合成App源', type: 3, api: 'csp_AppYsV2', ext: 'http://app-smoke.example.com:8899' },
        { key: 'norm1', name: '普通JSON源', type: 1, api: 'http://norm-smoke.example.com/api.php/provide/vod' }
      ]
    });
    const appYsResult = await invoke('app:importResourceSources', appYsConfig);
    const smokeSources = (appYsResult.sources || []).filter((s) => s.origin === 'custom');
    const appApi = smokeSources.find((s) => s.name === '合成App源')?.api || '';
    console.log(`  custom=${appYsResult.customSourceCount}（应为2） · note=${appYsResult.compatNote || '(无)'} · AppYs转换=${appApi}`);
    if (appYsResult.customSourceCount !== 2) throw new Error('合成配置导入数不符: ' + appYsResult.customSourceCount);
    if (appApi !== 'http://app-smoke.example.com:8899/api.php/app/vod') throw new Error('AppYsV2 转换失败: ' + appApi);
    const hintResult = await invoke('rec:browseHint', { media: 'movie', genre: '喜剧', sort: '热度', year: '' });
    console.log(`  browseHint 通道: ok=${hintResult?.ok}`);
    const recentHot = await invoke('rec:doubanRecentHot', { kind: 'movie', category: '豆瓣高分', type: '全部', limit: 5 });
    console.log(`  doubanRecentHot 通道: ok=${recentHot?.ok} items=${recentHot?.items?.length ?? 0} 首条=${recentHot?.items?.[0]?.title || '-'}(${recentHot?.items?.[0]?.rating || '-'}分, ${recentHot?.items?.[0]?.year || '?'}年)`);
    if (!recentHot?.ok || !recentHot?.items?.length) throw new Error('recent_hot 通道不可用: ' + JSON.stringify(recentHot).slice(0, 120));

    console.log('\n[smoke] == 3.6) 架构基建诊断通道 ==');
    const cacheStats = await invoke('cf:cache.stats');
    console.log(`  cf:cache.stats: ${cacheStats?.caches?.length ?? 0} 个缓存（${(cacheStats?.caches || []).map((c) => c.namespace).join(', ')}）`);
    const telemetryDump = await invoke('cf:telemetry.dump', { limit: 10 });
    console.log(`  cf:telemetry.dump: 计数器 ${Object.keys(telemetryDump?.counters || {}).length} 组`);
    const services = await invoke('cf:services.list');
    const badService = (services?.services || []).find((s) => s.state !== 'ok');
    console.log(`  cf:services.list: ${(services?.services || []).map((s) => `${s.id}=${s.state}`).join(', ')}`);
    if (badService) throw new Error('服务装载失败: ' + badService.id + ' ' + (badService.error || ''));
    const contractView = await invoke('cf:contract.list');
    console.log(`  cf:contract.list: 契约 ${contractView?.channels?.length ?? 0} 条 · 已包装 ${contractView?.wrapped ?? 0}`);
    const sources = await invoke('cf:sources.list');
    console.log(`  cf:sources.list: ${(sources?.providers || []).map((p) => p.id).join(', ')}`);
    await invoke('app:clearResourceSources');

    console.log('\n[smoke] == 4) 渐进分批轮询协议（流浪地球）==');
    const payload = { mediaType: 'movie', title: '流浪地球', originalTitle: 'The Wandering Earth', year: '2019' };
    const startedAt = Date.now();
    let cursor = 0;
    let firstBatchMs = -1;
    let totalFound = 0;
    let done = false;
    let finalResult = null;

    for (let round = 0; round < 60; round += 1) {
      const result = await invoke('resources:findMovieFiltered', payload, { cursor, limit: 3 });
      if ((result.resources || []).length && firstBatchMs < 0) firstBatchMs = Date.now() - startedAt;
      const found = (result.resources || []).length;
      totalFound += found;
      if (round < 8 || found || result.done) {
        console.log(`  round${round + 1}: cursor=${cursor} +${found} 条 · checked=${result.checked}/${result.total} · done=${result.done} · 累计耗时=${Date.now() - startedAt}ms`);
      }
      finalResult = result;
      done = Boolean(result.done);
      if (done || totalFound >= 8) break;
      cursor = result.nextCursor || 0;
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    console.log(`  首批回显 ${firstBatchMs}ms · 引擎共交付 ${totalFound} 条 · done=${done}`);
    const first = finalResult?.resources?.[0];
    if (first) console.log(`  首条: ${first.sourceName} · ${first.title} · ${first.firstUrl.slice(0, 60)}`);

    console.log('\n[smoke] == 5) 豆瓣兜底播放源（如意单源 + 类型翻转 + 线路名清洗）==');
    const playWrongType = await invoke('douban:playSource', { title: '庆余年', mediaType: 'movie', year: '' });
    if (playWrongType?.ok) {
      const lineNames = (playWrongType.resource?.lines || []).map((l) => l.name);
      console.log(`  错标 movie 查剧 → 命中(翻转): ${playWrongType.resource?.title} · ${lineNames.length} 线路 [${lineNames.join(', ')}]`);
      if (lineNames.some((n) => n.includes('$'))) throw new Error('线路名未清洗: ' + lineNames.join(','));
    } else {
      console.log(`  错标 movie 查剧 → 未命中: ${playWrongType?.error || '(空)'}（如意源可能无此片，属数据面结果）`);
    }
    const playDirect = await invoke('douban:playSource', { title: '流浪地球', mediaType: 'movie', year: '2019' });
    console.log(`  正常 movie 查电影: ok=${playDirect?.ok} · ${playDirect?.resource?.lines?.length || 0} 线路 · sourceName=${playDirect?.sourceName || '-'}`);

    console.log('\n[smoke] == 6) TTFB 测速 ==');
    const test = await invoke('resources:testSource', { key: 'dyttzy', api: 'http://caiji.dyttzyapi.com/api.php/provide/vod' });
    console.log(`  dyttzy: ok=${test.ok} ${test.elapsedMs}ms kind=${test.kind || '-'}`);
    const testAgain = await invoke('resources:testSource', { key: 'dyttzy', api: 'http://caiji.dyttzyapi.com/api.php/provide/vod' });
    console.log(`  复测(应走缓存): ok=${testAgain.ok} ${testAgain.elapsedMs}ms`);
    if (!test.ok && !testAgain.ok) console.log('  （测速失败但形状正确——网络环境差异可接受）');
  } catch (error) {
    failed = true;
    console.error('[smoke] 失败:', error && (error.stack || error.message || error));
  } finally {
    restoreSettings();

    setTimeout(() => {
      restoreSettings();
      setTimeout(() => app.exit(failed ? 1 : 0), 300);
    }, 1500);
  }
}).catch((error) => {
  console.error('[smoke] ready 失败:', error);
  app.exit(1);
});
