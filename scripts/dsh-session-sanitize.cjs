#!/usr/bin/env node
'use strict';

/**
 * DSH 会话日志 NUL 清理工具
 *
 * 背景：DSH 把会话记录存成「拼接的独立 zstd 帧」容器
 *   <dshHome>/sessions/<workspace>/session-<id>/session.v4.jsonl.zstd
 * 每帧解压后是一批 JSONL 行。历史会话里曾把 PowerShell *> 重定向产生的
 * UTF-16LE 日志文本原样读进工具结果，于是 JSONL 字符串里留下了 U+0000 字符，
 * 一旦切换到会校验 NUL 的第三方 API 就会 400：
 *   "Prompt text cannot contain a NUL (U+0000) character."
 *
 * 本脚本做的事：扫描帧 -> 逐帧解压 -> 逐行 JSON 解析 -> 递归去掉所有字符串
 * 值与键中的 U+0000 -> 重新序列化 -> 按原帧/原行分组重新压缩 -> 备份后原子替换。
 * 不改任何 seq、不删任何行，只去掉不可见的 NUL 字符。
 *
 * 用法：
 *   node scripts/dsh-session-sanitize.cjs                      # dry-run：只看
 *   node scripts/dsh-session-sanitize.cjs --apply              # 清理全部含 NUL 的会话
 *   node scripts/dsh-session-sanitize.cjs --session <id> --apply
 *   node scripts/dsh-session-sanitize.cjs --restore <id>
 *   node scripts/dsh-session-sanitize.cjs --all --apply
 *
 * 注意：正在被 DSH 使用的会话不能在运行中改写 —— 先用 --session 处理已关闭的会话，
 * 当前会话请退出 DSH 后再用 scripts/dsh-session-sanitize.cmd（或命令行 --all --apply）。
 */

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const zlib = require('node:zlib');

const ZSTD_MAGIC = 0xfd2fb528;
const SESSION_FILE = 'session.v4.jsonl.zstd';
const SESSIONS_ROOT = path.resolve(
  process.env.DSH_HOME ? path.join(process.env.DSH_HOME, 'sessions') : path.join(os.homedir(), '.dsh', 'sessions')
);

if (typeof zlib.zstdDecompressSync !== 'function' || typeof zlib.zstdCompressSync !== 'function') {
  console.error('需要 Node 24+ 的 zlib zstd 支持（zstdCompressSync / zstdDecompressSync 不可用）');
  process.exit(2);
}

const CHECKSUM_PARAMS = (() => {
  try {
    const flag = zlib.constants.ZSTD_c_checksumFlag;
    if (flag === undefined) return undefined;
    return { params: { [flag]: 1 } };
  } catch { return undefined; }
})();

function compressFrame(text) {
  const buf = Buffer.from(text, 'utf8');
  if (!CHECKSUM_PARAMS) return zlib.zstdCompressSync(buf);
  try { return zlib.zstdCompressSync(buf, CHECKSUM_PARAMS); }
  catch { return zlib.zstdCompressSync(buf); }
}

/** 按 zstd 帧头计算每帧 [start, end)。EOF 落在帧中间时返回 tornStart。 */
function scanFrames(buffer) {
  const frames = [];
  let offset = 0;
  while (offset < buffer.length) {
    const start = offset;
    if (buffer.length - offset < 4) return { frames, tornStart: start };
    if (buffer.readUInt32LE(offset) !== ZSTD_MAGIC) {
      throw new Error('invalid frame magic at byte ' + offset);
    }
    offset += 4;
    if (offset === buffer.length) return { frames, tornStart: start };
    const descriptor = buffer.readUInt8(offset);
    offset += 1;
    if ((descriptor & 24) !== 0) throw new Error('reserved frame-header bit at byte ' + (offset - 1));
    const contentSizeFlag = descriptor >>> 6;
    const singleSegment = (descriptor & 32) !== 0;
    const checksum = (descriptor & 4) !== 0;
    const dictionaryFlag = descriptor & 3;
    const dictionaryBytes = dictionaryFlag === 3 ? 4 : dictionaryFlag;
    const contentSizeBytes = contentSizeFlag === 0 ? (singleSegment ? 1 : 0) : 1 << contentSizeFlag;
    const headerRest = (singleSegment ? 0 : 1) + dictionaryBytes + contentSizeBytes;
    if (buffer.length - offset < headerRest) return { frames, tornStart: start };
    offset += headerRest;
    for (;;) {
      if (offset + 3 > buffer.length) return { frames, tornStart: start };
      const block = buffer.readUIntLE(offset, 3);
      offset += 3;
      const last = block & 1;
      const type = (block >>> 1) & 3;
      const size = block >>> 3;
      if (type === 3) throw new Error('reserved block type at byte ' + (offset - 3));
      offset += type === 1 ? 1 : size;
      if (offset > buffer.length) return { frames, tornStart: start };
      if (last) break;
    }
    if (checksum) {
      if (offset + 4 > buffer.length) return { frames, tornStart: start };
      offset += 4;
    }
    frames.push({ start, end: offset });
  }
  return { frames, tornStart: null };
}

function countNulInValue(value) {
  let n = 0;
  const walk = (v) => {
    if (typeof v === 'string') {
      for (let i = 0; i < v.length; i += 1) if (v.charCodeAt(i) === 0) n += 1;
    } else if (Array.isArray(v)) {
      for (const item of v) walk(item);
    } else if (v && typeof v === 'object') {
      for (const key of Object.keys(v)) { walk(key); walk(v[key]); }
    }
  };
  walk(value);
  return n;
}

function stripNul(value) {
  if (typeof value === 'string') {
    if (value.indexOf('\u0000') === -1) return value;
    let out = '';
    for (let i = 0; i < value.length; i += 1) if (value.charCodeAt(i) !== 0) out += value[i];
    return out;
  }
  if (Array.isArray(value)) return value.map(stripNul);
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value)) out[stripNul(key)] = stripNul(value[key]);
    return out;
  }
  return value;
}

function frameHasNul(text) {
  return /\\u0000/.test(text);
}

/** 解出整份会话：返回每帧明文、疑似含 NUL 的帧索引、真实 NUL 数 */
function readSession(file) {
  const raw = fs.readFileSync(file);
  const { frames, tornStart } = scanFrames(raw);
  const plains = new Array(frames.length);
  const dirty = [];
  let rows = 0;
  let nuls = 0;
  let badLines = 0;
  for (let i = 0; i < frames.length; i += 1) {
    const frame = frames[i];
    const text = zlib.zstdDecompressSync(raw.subarray(frame.start, frame.end)).toString('utf8');
    plains[i] = text;
    const candidate = frameHasNul(text);
    for (const line of text.split('\n')) {
      if (!line) continue;
      rows += 1;
      if (!candidate) continue;
      try { nuls += countNulInValue(JSON.parse(line)); }
      catch { badLines += 1; nuls += (line.match(/\\u0000/g) || []).length; }
    }
    if (candidate) dirty.push(i);
  }
  const torn = tornStart === null ? Buffer.alloc(0) : raw.subarray(tornStart);
  return { raw, frames, plains, dirty, rows, nuls, badLines, torn };
}

function sanitizeSession(file) {
  const info = readSession(file);
  if (info.nuls === 0) return { changed: false, ...info };
  const dirty = new Set(info.dirty);
  const parts = [];
  let rowsAfter = 0;
  let remaining = 0;
  for (let i = 0; i < info.plains.length; i += 1) {
    const text = info.plains[i];
    if (!dirty.has(i)) {
      const frame = info.frames[i];
      parts.push(info.raw.subarray(frame.start, frame.end));
      for (const line of text.split('\n')) if (line) rowsAfter += 1;
      continue;
    }
    const out = [];
    for (const line of text.split('\n')) {
      if (!line) continue;
      let value;
      try { value = JSON.parse(line); } catch { value = null; }
      if (value === null) out.push(line.replace(/\u0000/g, ''));
      else out.push(JSON.stringify(stripNul(value)));
      rowsAfter += 1;
    }
    const joined = out.length ? out.join('\n') + '\n' : '';
    const comp = compressFrame(joined);
    // 单帧自检：解压回来必须不再含 NUL
    const back = zlib.zstdDecompressSync(comp).toString('utf8');
    for (const line of back.split('\n')) {
      if (!line) continue;
      remaining += countNulInValue(JSON.parse(line));
    }
    parts.push(comp);
  }
  const payload = Buffer.concat([...parts, ...(info.torn.length ? [info.torn] : [])]);
  if (remaining !== 0) throw new Error('写前自检失败：仍有 ' + remaining + ' 个 NUL');
  if (rowsAfter !== info.rows) throw new Error('写前自检失败：行数 ' + rowsAfter + ' != ' + info.rows);

  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 15);
  const backup = file + '.bak-' + stamp;
  fs.copyFileSync(file, backup);
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, payload);
  try { fs.renameSync(tmp, file); }
  catch { fs.copyFileSync(tmp, file); fs.rmSync(tmp, { force: true }); }
  return { changed: true, backup, before: info.nuls, after: 0, rows: info.rows, frames: info.frames.length };
}

function restoreSession(file) {
  const dir = path.dirname(file);
  const base = path.basename(file);
  const list = fs.readdirSync(dir).filter((n) => n.startsWith(base + '.bak-')).sort();
  if (!list.length) throw new Error('没有备份可还原：' + file);
  const src = path.join(dir, list[list.length - 1]);
  fs.copyFileSync(src, file);
  return src;
}

function listSessions() {
  if (!fs.existsSync(SESSIONS_ROOT)) return [];
  const out = [];
  for (const workspace of fs.readdirSync(SESSIONS_ROOT)) {
    const wsDir = path.join(SESSIONS_ROOT, workspace);
    if (!fs.statSync(wsDir).isDirectory()) continue;
    for (const session of fs.readdirSync(wsDir)) {
      const file = path.join(wsDir, session, SESSION_FILE);
      if (fs.existsSync(file)) out.push({ id: session, workspace, file });
    }
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

function sessionCwd(file) {
  try {
    const raw = fs.readFileSync(file);
    const { frames } = scanFrames(raw);
    if (!frames.length) return '';
    const first = zlib.zstdDecompressSync(raw.subarray(frames[0].start, frames[0].end)).toString('utf8').split('\n')[0];
    const row = JSON.parse(first);
    return String((row && row.cwd) || '');
  } catch { return ''; }
}

function main() {
  const argv = process.argv.slice(2);
  const apply = argv.includes('--apply');
  const all = argv.includes('--all');
  const pick = (name) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : null;
  };
  const sessionArg = pick('--session');
  const restoreArg = pick('--restore');
  const excludeArg = pick('--exclude');
  const excluded = new Set(String(excludeArg || '').split(',').map((s) => s.trim()).filter(Boolean));

  const cwd = process.cwd();
  let sessions = listSessions().map((s) => ({ ...s, cwd: sessionCwd(s.file) }));
  if (!all && !sessionArg && !restoreArg) {
    const mine = sessions.filter((s) => s.cwd && path.resolve(s.cwd) === path.resolve(cwd));
    if (mine.length) sessions = mine;
  }
  if (sessionArg) sessions = sessions.filter((s) => s.id === sessionArg || s.id.startsWith(sessionArg) || (sessionArg.startsWith('session-') && s.id.startsWith(sessionArg)));
  if (!sessions.length) { console.log('没有找到匹配的会话。'); return; }

  if (restoreArg) {
    for (const s of sessions) { const bak = restoreSession(s.file); console.log('已还原', s.id, '<-', path.basename(bak)); }
    return;
  }

  // 正在被本进程所属 DSH 使用的会话不能改写：--apply 时自动跳过，并提示退出后再跑。
  const activeId = String(process.env.DSH_SESSION_ID || '');
  if (apply && activeId) excluded.add(activeId);

  let totalNul = 0; let changed = 0; let skipped = 0;
  for (const s of sessions) {
    if (apply && Array.from(excluded).some((x) => s.id === x || s.id.startsWith(x))) {
      skipped += 1;
      console.log('[skip-active] ' + s.id + '（正在被 DSH 使用，退出 DSH 后再跑一次本脚本）');
      continue;
    }
    const info = readSession(s.file);
    totalNul += info.nuls;
    const size = fs.statSync(s.file).size;
    console.log((apply ? '[apply] ' : '[dry-run] ') + s.id + '  frames=' + info.frames.length + '  rows=' + info.rows + '  NUL=' + info.nuls + '  badLines=' + info.badLines + '  bytes=' + size);
    if (apply && info.nuls > 0) {
      try {
        const res = sanitizeSession(s.file);
        if (res.changed) { changed += 1; console.log('    -> 已清理 ' + res.before + ' 个 NUL，备份：' + path.basename(res.backup)); }
      } catch (error) {
        console.log('    -> 失败（可能正在被 DSH 使用）：' + (error && error.message));
      }
    }
  }
  console.log('合计：会话 ' + sessions.length + '，NUL ' + totalNul + '，已清理 ' + changed + (skipped ? '，跳过活跃会话 ' + skipped : ''));
  if (!apply && totalNul > 0) console.log('加 --apply 才会写入（写入前会备份 .bak-<时间戳>）。');
}

main();
