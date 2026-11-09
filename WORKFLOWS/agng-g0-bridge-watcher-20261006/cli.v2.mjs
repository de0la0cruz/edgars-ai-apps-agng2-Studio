import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { BridgeClient } from './bridge-client.mjs';
import { Watcher, readJson } from './watcher.mjs';
import { notifyG0 } from './notify-g0.v2.mjs';

const ROOT = '/Users/edgardelacruz/Desktop/openai-codex-execution-prompt-ag-ng-2/.agng/state/c0/s26/g0-bridge-watcher-20261006';
const args = process.argv.slice(2); const mode = args.shift();
const allowed = new Set(['--notify-g0']);
if (!['once', 'watch', 'status'].includes(mode) || args.some(x => !allowed.has(x))) {
  process.stderr.write('Usage: node cli.mjs once|watch|status [--notify-g0]\n'); process.exit(64);
}
if (Number(process.versions.node.split('.')[0]) !== 24) throw new Error('NODE_24_REQUIRED');
if (mode === 'status') {
  const state = existsSync(join(ROOT, 'STATE.json')) ? readJson(join(ROOT, 'STATE.json')) : { status: 'NOT_STARTED' };
  const lock = existsSync(join(ROOT, 'WATCHER.lock')) ? readJson(join(ROOT, 'WATCHER.lock')) : null;
  const fresh = !!state.lastPollAtUtc && Date.now() - Date.parse(state.lastPollAtUtc) < 60000;
  process.stdout.write(JSON.stringify({ ...state, status: lock && fresh ? state.status : 'NOT_OBSERVED_RUNNING',
    cursorStatus: state.status, freshWithin60Seconds: fresh, lockPid: lock?.pid ?? null,
    note: 'Heartbeat and lock are observations, not process identity or execution proof.' }) + '\n');
} else {
  let watcher; let stopped = false; let failures = 0;
  const controller = new AbortController();
  const stop = () => { stopped = true; controller.abort(); };
  process.once('SIGTERM', stop); process.once('SIGINT', stop);
  try {
    watcher = new Watcher(resolve(ROOT), new BridgeClient(), args.includes('--notify-g0') ? notifyG0 : null);
    while (!stopped) {
      try {
        const result = await watcher.poll(); failures = 0;
        if (mode === 'once' || result.newEvents.length) process.stdout.write(JSON.stringify(result) + '\n');
        if (mode === 'once') break;
      } catch (error) {
        const code = error.code && /^[A-Z0-9_]+$/.test(error.code) ? error.code : 'WATCHER_ERROR';
        failures++;
        // Transport re-observation is bounded; uncertain delivery is never retried.
        if (mode === 'once' || !code.startsWith('MCP_') || failures >= 3) {
          watcher.markError(code); process.exitCode = 1; break;
        }
      }
      await sleep(10000 * Math.max(1, failures), undefined, { signal: controller.signal }).catch(() => {});
    }
    if (stopped) watcher.markError('OPERATOR_STOP');
  } catch (error) {
    process.stderr.write(JSON.stringify({ status: 'STOPPED', code: error.code && /^[A-Z0-9_]+$/.test(error.code) ? error.code : 'WATCHER_ERROR' }) + '\n');
    process.exitCode = 1;
  } finally { watcher?.close(); }
}
