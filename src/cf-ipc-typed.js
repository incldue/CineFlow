import { channelSchemas, checkArgs, checkResult, describeChannels, resolveMode } from '../shared/ipc-schema.ts';

const MODE = resolveMode(window.cineflowTypedMode || 'warn');
const stats = { calls: 0, argFailures: 0, resultFailures: 0, lastIssues: [], byChannel: {} };

function bridgeFor(spec) {
  try {
    return window[spec.api] || null;
  } catch {
    return null;
  }
}

function note(channel, kind, issues) {
  stats.lastIssues = issues.map((item) => channel + ' ' + kind + ' ' + item.path + ': ' + item.message);
  if (MODE !== 'off') {
    console.warn('[CineFlow:TypedIpc] ' + stats.lastIssues.join(' | '));
  }
}

export async function call(channel, ...args) {
  const spec = channelSchemas[channel];
  if (!spec) throw new Error('未知通道 ' + channel);
  const bridge = bridgeFor(spec);
  if (!bridge || typeof bridge[spec.method] !== 'function') {
    throw new Error('桥接方法缺失 ' + spec.api + '.' + spec.method);
  }
  stats.calls += 1;
  const argCheck = checkArgs(channel, args);
  if (!argCheck.ok) {
    stats.argFailures += 1;
    note(channel, 'args', argCheck.issues);
    if (MODE === 'strict') {
      return { ok: false, error: 'IPC_ARGS_INVALID', channel, issues: argCheck.issues };
    }
  }
  const result = await bridge[spec.method](...args);
  const resultCheck = checkResult(channel, result);
  stats.byChannel[channel] = (stats.byChannel[channel] || 0) + 1;
  if (!resultCheck.ok) {
    stats.resultFailures += 1;
    note(channel, 'result', resultCheck.issues);
  }
  return result;
}

export function installTypedIpc() {
  try {
    if (window.__cfIpcTyped) return window.__cfIpcTyped;
    window.__cfIpcTyped = {
      mode: MODE,
      channels: describeChannels(),
      call,
      stats: () => ({ ...stats, byChannel: { ...stats.byChannel } })
    };
    return window.__cfIpcTyped;
  } catch (error) {
    return null;
  }
}
