'use strict';
const { app, session } = require('electron');

app.whenReady().then(async () => {
  const url = 'https://tv.xn--9swa.com/18.json';
  const probe = async (label) => {
    const started = Date.now();
    try {
      const response = await session.defaultSession.fetch(url, { cache: 'no-store' });
      const buffer = await response.arrayBuffer();
      console.log(`${label}: HTTP ${response.status} ${buffer.byteLength}B ${Date.now() - started}ms`);
    } catch (error) {
      console.log(`${label}: FAIL ${error.message} ${Date.now() - started}ms`);
    }
  };

  require('../electron/main.cjs');
  await new Promise((resolve) => setTimeout(resolve, 3000));
  console.log('resolveProxy(after main.cjs):', await session.defaultSession.resolveProxy(url));
  await probe('A1 裸基线上下文');

  require('../electron/source-compat.cjs').installSourceCompat({ app, ipcMain: require('electron').ipcMain, session });
  await probe('B1 compat 叠加后');

  app.exit(0);
}).catch((e) => { console.error(e); app.exit(1); });
