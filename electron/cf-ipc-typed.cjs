'use strict';

const telemetry = require('./telemetry.cjs');

function loadSchema(log) {
  try {
    const schema = require('../shared/ipc-schema.cjs');
    if (schema && schema.channelSchemas) return schema;
    log('契约产物缺少 channelSchemas，类型校验降级为关闭');
    return null;
  } catch (error) {
    log('契约产物加载失败（类型校验关闭）: ' + String((error && error.message) || error));
    return null;
  }
}

function createTypedIpc({ ipcMain, log = () => {}, mode: forced } = {}) {
  const schema = loadSchema(log);
  const mode = schema ? schema.resolveMode(forced || process.env.CINEFLOW_IPC_VALIDATION) : 'off';
  const stats = { calls: 0, argFailures: 0, resultFailures: 0, lastIssues: [] };
  const byChannel = new Map();
  let wrapped = 0;

  const note = (channel, kind, issues) => {
    stats.lastIssues = issues.map((item) => channel + ' ' + kind + ' ' + item.path + ': ' + item.message);
    try {
      telemetry.record('ipc.contract.' + kind, { channel, issues: issues.slice(0, 4), mode });
    } catch {  }
  };

  const install = () => {
    if (!schema) return { installed: false, channels: 0 };
    const handlers = ipcMain && ipcMain._invokeHandlers;
    if (!handlers || typeof handlers.set !== 'function') {
      log('ipcMain 内部表不可用，类型校验未安装');
      return { installed: false, channels: 0 };
    }
    for (const channel of schema.CHANNEL_NAMES) {
      const original = handlers.get(channel);
      if (typeof original !== 'function' || original.__cfTyped) continue;
      const wrappedHandler = async (event, ...args) => {
        stats.calls += 1;
        const argCheck = schema.checkArgs(channel, args);
        if (!argCheck.ok) {
          stats.argFailures += 1;
          note(channel, 'args', argCheck.issues);
          if (mode === 'strict') {
            return { ok: false, error: 'IPC_ARGS_INVALID', channel, issues: argCheck.issues };
          }
        }
        const result = await original(event, ...args);
        const resultCheck = schema.checkResult(channel, result);
        if (!resultCheck.ok) {
          stats.resultFailures += 1;
          note(channel, 'result', resultCheck.issues);
          if (mode === 'strict') {
            throw new Error('IPC_RESULT_INVALID ' + channel + ' ' + resultCheck.issues.map((i) => i.path).join(','));
          }
        }
        return result;
      };
      wrappedHandler.__cfTyped = true;
      handlers.set(channel, wrappedHandler);
      byChannel.set(channel, true);
      wrapped += 1;
    }
    if (!handlers.get('cf:ipc:schema')) {
      handlers.set('cf:ipc:schema', async () => ({
        mode,
        channels: schema.describeChannels(),
        covered: byChannel.size,
        total: schema.CHANNEL_NAMES.length,
        stats: { ...stats }
      }));
    }
    if (!handlers.get('cf:ipc:check')) {
      handlers.set('cf:ipc:check', async (_event, payload = {}) => {
        const channel = String(payload.channel || '');
        if (!schema.channelSchemas[channel]) return { ok: false, issues: [{ path: 'channel', message: 'unknown channel' }] };
        if (payload.kind === 'result') return schema.checkResult(channel, payload.value);
        return schema.checkArgs(channel, Array.isArray(payload.args) ? payload.args : []);
      });
    }
    log('类型化 IPC 已安装 mode=' + mode + ' 通道=' + byChannel.size + '/' + schema.CHANNEL_NAMES.length);
    return { installed: true, channels: byChannel.size, mode, total: schema.CHANNEL_NAMES.length };
  };

  return { install, mode, stats, byChannel, schema };
}

module.exports = { createTypedIpc };
