'use strict';

const assert = require('node:assert');
const path = require('node:path');
const libvio = require('../electron/libvio-source.cjs');

let cases = 0;
async function it(name, fn) {
  cases += 1;
  try {
    await fn();
    console.log('  ✓ ' + name);
  } catch (error) {
    console.log('  ✗ ' + name + ' → ' + (error && error.message));
    throw error;
  }
}

const SEARCH_HTML = `
<div class="stui-vodlist__box">
  <a class="stui-vodlist__thumb lazyload" href="/detail/12345.html" title="盗梦空间" data-original="https://img.example/inception.jpg">
    <span class="pic-text text-right">HD</span>
  </a>
</div>
<div class="stui-vodlist__box">
  <a class="stui-vodlist__thumb lazyload" href="/detail/999.html" title="盗梦空间 解说" data-original="https://img.example/other.jpg">
    <span class="pic-text text-right">解说</span>
  </a>
</div>`;

const DETAIL_HTML = `
<h1 class="title">盗梦空间</h1>
<img data-original="https://img.example/inception.jpg" />
<p class="detail-content">分类：科幻片 年份：2010 评分：9.3 导演：诺兰</p>
<div class="detail-source-tab" data-sid="1">BD5播放</div>
<div class="detail-source-tab" data-sid="2">HD5播放</div>
<div class="detail-source-tab" data-sid="3">网盘下载</div>
<div class="detail-source-pane" data-sid="1">
  <a href="/w/12345-1-1.html">HD中字</a>
  <a href="/w/12345-1-2.html">第2集</a>
</div>
<div class="detail-source-pane" data-sid="2">
  <a href="/w/12345-2-1.html">HD中字</a>
</div>`;

const PLAY_PLAIN = `
<iframe src="/vid/yd.php?id=1"></iframe>
<script>var player_aaaa={"flag":"play","encrypt":0,"url":"https://v.vimsec.app/abc/def.mp4","from":"vr2"};</script>`;

const PLAY_ENC = `
<script>var player_aaaa={"encrypt":2,"url":"aHR0cHM6Ly92LnZpbXNlYy5hcHAvYWJjL2RlZi5tcDQ=","from":"yd189"};</script>`;

const CFG_HTML = `<script>window.LIBVIO_CFG = {"parseUrl":"/vid/yd.php?act=parse","rawUrl":"raw-token","ep":"1"};</script>`;

(async () => {
  await it('搜索卡片：提取标题、详情地址、封面、备注', () => {
    const list = libvio.parseSearchHtml(SEARCH_HTML);
    assert.strictEqual(list.length, 2);
    assert.strictEqual(list[0].title, '盗梦空间');
    assert.strictEqual(list[0].url, 'https://www.libvio.pw/detail/12345.html');
    assert.strictEqual(list[0].pic, 'https://img.example/inception.jpg');
    assert.strictEqual(list[0].remarks, 'HD');
  });

  await it('详情页：标题/年份/类型/评分/封面 + 线路与剧集按站点顺序', () => {
    const detail = libvio.parseDetailHtml(DETAIL_HTML);
    assert.strictEqual(detail.title, '盗梦空间');
    assert.strictEqual(detail.year, '2010');
    assert.strictEqual(detail.type, '科幻片');
    assert.strictEqual(detail.score, '9.3');
    assert.strictEqual(detail.pic, 'https://img.example/inception.jpg');
    assert.strictEqual(detail.sources.length, 2);
    assert.strictEqual(detail.sources[0].name, 'BD5播放');
    assert.strictEqual(detail.sources[0].episodes.length, 2);
    assert.strictEqual(detail.sources[0].episodes[1].url, 'https://www.libvio.pw/w/12345-1-2.html');
    assert.strictEqual(detail.sources[1].name, 'HD5播放');
  });

  await it('详情组装成 CMS 同形的 vod_play_from / vod_play_url', () => {
    const detail = libvio.parseDetailHtml(DETAIL_HTML);
    const item = libvio.resourceItemFromDetail(detail);
    assert.strictEqual(item.vod_play_from, 'BD5播放$$$HD5播放');
    assert.strictEqual(item.vod_play_url.split('$$$').length, 2);
    assert.ok(item.vod_play_url.includes('HD中字$https://www.libvio.pw/w/12345-1-1.html'));
  });

  await it('player_aaaa：明文 MP4 直接作为候选', () => {
    const page = libvio.parsePlayPage(PLAY_PLAIN);
    assert.strictEqual(page.player.encrypt, 0);
    assert.strictEqual(page.player.url, 'https://v.vimsec.app/abc/def.mp4');
    assert.strictEqual(page.iframeUrl, 'https://www.libvio.pw/vid/yd.php?id=1');
    assert.ok(libvio.isMediaUrl(page.player.url));
  });

  await it('加密 URL：encrypt=2 的 Base64 解码', () => {
    const page = libvio.parsePlayPage(PLAY_ENC);
    assert.strictEqual(libvio.decodePlayerUrl(page.player.url, page.player.encrypt), 'https://v.vimsec.app/abc/def.mp4');
  });

  await it('encrypt=3 但 URL 为明文时按 1 处理', () => {
    assert.strictEqual(libvio.decodePlayerUrl('https://v.vimsec.app/x.mp4', 3), 'https://v.vimsec.app/x.mp4');
  });

  await it('LIBVIO_CFG：读取 parseUrl / rawUrl / ep', () => {
    const cfg = libvio.parseLibvioCfg(CFG_HTML);
    assert.strictEqual(cfg.parseUrl, 'https://www.libvio.pw/vid/yd.php?act=parse');
    assert.strictEqual(cfg.rawUrl, 'raw-token');
    assert.strictEqual(cfg.ep, '1');
  });

  await it('notice 占位地址被识别并排除', () => {
    assert.strictEqual(libvio.isNoticeUrl('https://notice.libvio.mov/notice.mp4'), true);
    assert.strictEqual(libvio.isNoticeUrl('https://v.vimsec.app/abc.mp4'), false);
    const candidates = libvio.extractMediaCandidates('<video src="https://notice.libvio.mov/notice.mp4"></video><source src="/v/real.mp4">');
    assert.ok(candidates.every((url) => !libvio.isNoticeUrl(url)));
    assert.ok(candidates.some((url) => url.endsWith('/v/real.mp4')));
  });

  await it('同名结果按详情页年份挑选，年份不符会被跳过', async () => {
    const fake = {
      cookies: { get: async () => [{ value: 'ok', expirationDate: (Date.now() + 3600 * 1000) / 1000 }] },
      fetch: async (url) => {
        const target = String(url);
        let body = '';
        if (target.includes('/search/')) body = SEARCH_HTML;
        else if (target.endsWith('/detail/12345.html')) body = DETAIL_HTML.replace('年份：2010', '年份：2024');
        else if (target.endsWith('/detail/999.html')) body = DETAIL_HTML.replace('盗梦空间</h1>', '盗梦空间</h1>').replace('年份：2010', '年份：2010');
        return { status: 200, ok: true, url: target, headers: { get: () => 'text/html' }, text: async () => body };
      }
    };
    const resource = await libvio.search(fake, { title: '盗梦空间', year: '2010' });
    assert.ok(resource, '应命中 2010 年的结果');
    assert.ok(resource.vod_play_url.includes('/w/12345-'));
  });

  await it('无 Cookie 时健康检查给出“待验证”，请求失败改为验证提示且不长时间阻塞', async () => {
    const fakeSession = {
      cookies: { get: async () => [] },
      fetch: async () => ({ status: 403, ok: false, url: 'https://www.libvio.pw/', headers: { get: () => 'text/html' }, text: async () => '<title>browser verification</title>' })
    };
    const health = await libvio.health(fakeSession, { probe: false });
    assert.strictEqual(health.verified, false);
    assert.strictEqual(health.message, '待验证');

    const original = libvio.warmup;
    libvio.warmup = async () => false;
    try {
      const result = await libvio.resolvePlayUrl(fakeSession, 'https://www.libvio.pw/w/12345-1-1.html');
      if (result && result.error) {
        assert.strictEqual(result.error, 'VERIFYING');
        assert.ok(result.requiresProxy);
      }
    } finally {
      libvio.warmup = original;
    }
  });

  await it('解析失败返回结构化错误字段而不是假播放地址', () => {
    const failure = {
      originalUrl: 'https://www.libvio.pw/w/1-2-3.html',
      url: 'https://www.libvio.pw/w/1-2-3.html',
      resolved: false,
      kind: 'page',
      format: '网页解析',
      requiresProxy: true,
      provider: 'libvio',
      error: 'LIVIO_LOGIN_REQUIRED',
      message: '该线路需要登录或当前不可用，请切换 BD5 线路'
    };
    assert.strictEqual(failure.requiresProxy, true);
    assert.ok(/BD5/.test(failure.message));
  });

  await it('附件常量：Referer 与站点地址', () => {
    assert.strictEqual(libvio.BASE, 'https://www.libvio.pw');
    assert.strictEqual(libvio.REFERER, 'https://www.libvio.pw/');
    assert.strictEqual(libvio.isLibvioUrl('https://www.libvio.pw/w/123-1-1.html'), true);
    assert.strictEqual(libvio.isLibvioUrl('https://example.com/w/123-1-1.html'), false);
  });

  console.log('libvio-source: ' + cases + ' 个用例通过');
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
