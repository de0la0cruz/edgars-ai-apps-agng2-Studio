import { createHash, randomUUID } from 'node:crypto';
import { constants, mkdirSync, openSync, closeSync, writeFileSync, readFileSync, fstatSync,
  lstatSync, realpathSync, renameSync, unlinkSync, existsSync, fsyncSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { CHANNELS, WatchError } from './bridge-client.mjs';

export const sha = value => createHash('sha256').update(value).digest('hex');
const now = () => new Date().toISOString();
export function privateDir(path) {
  mkdirSync(path, { recursive: true, mode: 0o700 });
  const st = lstatSync(path);
  if (!st.isDirectory() || st.isSymbolicLink() || st.uid !== process.getuid() || (st.mode & 0o077) || realpathSync(path) !== resolve(path))
    throw new WatchError('STATE_DIRECTORY_UNSAFE');
}
export function readJson(path) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.uid !== process.getuid() || (st.mode & 0o077) || st.size > 1024 * 1024)
      throw new WatchError('STATE_FILE_UNSAFE');
    return JSON.parse(readFileSync(fd, 'utf8'));
  } finally { closeSync(fd); }
}
export function writeJson(path, value, replace = false) {
  const target = replace ? `${path}.${randomUUID()}.tmp` : path;
  const fd = openSync(target, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try { writeFileSync(fd, `${JSON.stringify(value, null, 2)}\n`); fsyncSync(fd); }
  finally { closeSync(fd); }
  if (replace) renameSync(target, path);
}
export class Watcher {
  constructor(root, client, notify = null) {
    this.root = resolve(root); this.client = client; this.notify = notify;
    privateDir(this.root); privateDir(join(this.root, 'events')); privateDir(join(this.root, 'deliveries'));
    this.lock = join(this.root, 'WATCHER.lock');
    const lockFd = openSync(this.lock, 'wx', 0o600);
    try { writeFileSync(lockFd, JSON.stringify({ pid: process.pid, at: now() })); }
    finally { closeSync(lockFd); }
    try {
      this.stateFile = join(this.root, 'STATE.json');
      this.state = existsSync(this.stateFile) ? readJson(this.stateFile) : { schema: 'agng.g0-ping-watch.v1', initialized: false, heads: {} };
      if (this.state.schema !== 'agng.g0-ping-watch.v1' || typeof this.state.initialized !== 'boolean' || !this.state.heads)
        throw new WatchError('STATE_SCHEMA_INVALID');
    } catch (error) { this.close(); throw error; }
  }
  close() { if (this.lock) { unlinkSync(this.lock); this.lock = null; } }
  async poll() {
    // Capture both channels before cursor commit. Failed/partial reads never advance it.
    const observations = {};
    for (const tool of Object.keys(CHANNELS)) observations[tool] = await this.client.read(tool);
    const newEvents = [];
    for (const [tool, ping] of Object.entries(observations)) {
      if (!ping) continue;
      const digest = sha(JSON.stringify({ direction: CHANNELS[tool], message: ping.message, lines: ping.lines }));
      if (this.state.initialized && this.state.heads[tool] !== digest) {
        const id = sha(`agng.g0-bridge-ping.v1\0${tool}\0${digest}`);
        const path = join(this.root, 'events', `${id}.json`);
        if (!existsSync(path)) writeJson(path, { schema: 'agng.g0-ping-observation.v1', id, observedAtUtc: now(),
          channel: CHANNELS[tool], tool, sourceProjectionSha256: digest, messageUtf8Bytes: Buffer.byteLength(ping.message),
          recipient: 'G0', senderAuthenticated: false, contentPersisted: false, executionAuthorized: false,
          path1Hold: true, green: false, live: false });
        else if (readJson(path).sourceProjectionSha256 !== digest) throw new WatchError('EVENT_CONFLICT');
        newEvents.push(id);
      }
      this.state.heads[tool] = digest;
    }
    this.state.initialized = true; this.state.lastPollAtUtc = now(); this.state.backend = 'MCP_READ_TOOLS';
    this.state.errorCode = null; this.state.status = 'OBSERVING';
    writeJson(this.stateFile, this.state, true);
    if (this.notify && (!this.state.lastNotificationAtUtc || Date.now() - Date.parse(this.state.lastNotificationAtUtc) >= 30000)) {
      // Recover an outbox commit after interruption, but never repeat a claimed delivery.
      for (const file of readdirSync(join(this.root, 'events')).filter(x => /^[a-f0-9]{64}\.json$/.test(x)).sort()) {
        const event = readJson(join(this.root, 'events', file));
        if (event.id !== file.slice(0, -5) || !/^[a-f0-9]{64}$/.test(event.sourceProjectionSha256))
          throw new WatchError('EVENT_SCHEMA_INVALID');
        const intent = join(this.root, 'deliveries', `${event.id}.intent.json`);
        if (existsSync(intent)) continue;
        writeJson(intent, { eventId: event.id, at: now(), state: 'ATTEMPT_RESERVED_NO_AUTOMATIC_RETRY' });
        this.state.lastNotificationAtUtc = now();
        writeJson(this.stateFile, this.state, true);
        let outcome;
        try { outcome = await this.notify(event); }
        catch { outcome = { state: 'DELIVERY_UNKNOWN_RECONCILE_BEFORE_RETRY', confirmed: false }; }
        writeJson(join(this.root, 'deliveries', `${event.id}.result.json`), {
          eventId: event.id, at: now(), state: outcome.state, confirmed: outcome.confirmed === true,
          routerMessageId: outcome.messageId ?? null, executionProven: false,
        });
        if (!outcome.confirmed) throw new WatchError('NOTIFICATION_NOT_CONFIRMED_NO_RETRY');
        break; // At most one notice per cycle, with a persisted 30-second minimum interval.
      }
    }
    return { status: 'OBSERVING', newEvents, baseline: this.state.heads, at: this.state.lastPollAtUtc };
  }
  markError(code) {
    this.state.status = 'STOPPED'; this.state.errorCode = code; this.state.stoppedAtUtc = now();
    writeJson(this.stateFile, this.state, true);
  }
}
