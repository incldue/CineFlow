'use strict';

const fs = require('node:fs');
const path = require('node:path');
const file = path.join(process.env.APPDATA, 'CineFlow', 'settings.json');
const settings = JSON.parse(fs.readFileSync(file, 'utf8'));
const before = Array.isArray(settings.customResourceSources) ? settings.customResourceSources.length : 0;
console.log('清理前 customSourceSources:', before);
if (before > 0) {
  settings.customResourceSources = [];
  settings.resourceConfigRevision = Date.now();
  fs.writeFileSync(file, JSON.stringify(settings, null, 2));
  console.log('已清空自定义源，其余字段保持原样');
}
const after = JSON.parse(fs.readFileSync(file, 'utf8'));
console.log('清理后 customSourceSources:', (after.customResourceSources || []).length);
console.log('resourceMode:', after.resourceMode, '| playbackMode:', after.resourcePlaybackMode, '| 代理:', after.proxy || '(默认)');
console.log('tmdbCredential 存在:', Boolean(after.tmdbCredential));
