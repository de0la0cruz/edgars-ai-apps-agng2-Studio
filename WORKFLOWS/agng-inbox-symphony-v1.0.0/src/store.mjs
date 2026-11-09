import { lstat, mkdir, open, readFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { dirname, resolve } from "node:path";
import { canonicalJson, canonicalLine, sha256 } from "./canonical.mjs";
import { assertNoSymlinkComponents, parseStrictJson } from "./security.mjs";

export class JournalStore {
  constructor(runtimeRoot, journalPath = null) {
    this.runtimeRoot = resolve(runtimeRoot);
    this.path = resolve(journalPath ?? resolve(this.runtimeRoot, "journal/events.jsonl"));
    assertNoSymlinkComponents(this.runtimeRoot, this.path);
    this.events = [];
  }

  async init() {
    await mkdir(dirname(this.path), { recursive: true, mode: 0o700 });
    let text = "";
    try {
      const stat = await lstat(this.path);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) throw new Error("JOURNAL_FILE_INVALID");
      text = await readFile(this.path, "utf8");
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
      const handle = await open(this.path, "wx", 0o600);
      await handle.sync();
      await handle.close();
    }
    this.events = verifyJournal(text);
    return this.events;
  }

  async append(type, actor, payload, now = new Date()) {
    const previous = this.events.at(-1);
    const unsigned = {
      schema_version: "1.0.0",
      event_id: `isevt_${cryptoRandomHex()}`,
      sequence: this.events.length + 1,
      previous_event_sha256: previous?.event_sha256 ?? "0".repeat(64),
      occurred_at_utc: now.toISOString(),
      type,
      actor,
      payload
    };
    const event = { ...unsigned, event_sha256: sha256(canonicalJson(unsigned)) };
    const handle = await open(this.path, "a", 0o600);
    try { await handle.writeFile(canonicalLine(event)); await handle.sync(); } finally { await handle.close(); }
    this.events.push(event);
    return event;
  }
}

function cryptoRandomHex() {
  return randomBytes(16).toString("hex");
}

function verifyJournal(text) {
  if (!text) return [];
  if (!text.endsWith("\n")) throw new Error("JOURNAL_TORN_TRAILING_RECORD");
  const events = [];
  for (const [index, line] of text.trimEnd().split("\n").entries()) {
    const event = parseStrictJson(line, `journal line ${index + 1}`);
    const { event_sha256, ...unsigned } = event;
    if (canonicalJson(event) !== line) throw new Error(`JOURNAL_NON_CANONICAL:${index + 1}`);
    if (event.sequence !== index + 1) throw new Error(`JOURNAL_SEQUENCE_INVALID:${index + 1}`);
    if (event.previous_event_sha256 !== (events.at(-1)?.event_sha256 ?? "0".repeat(64))) throw new Error(`JOURNAL_CHAIN_INVALID:${index + 1}`);
    if (!/^[0-9a-f]{64}$/.test(event_sha256) || event_sha256 !== sha256(canonicalJson(unsigned))) throw new Error(`JOURNAL_HASH_INVALID:${index + 1}`);
    events.push(event);
  }
  return events;
}

export class MemoryStore {
  constructor() { this.events = []; }
  async init() { return this.events; }
  async append(type, actor, payload, now = new Date()) {
    const previous = this.events.at(-1);
    const unsigned = { schema_version: "1.0.0", event_id: `isevt_${String(this.events.length + 1).padStart(32, "0")}`, sequence: this.events.length + 1, previous_event_sha256: previous?.event_sha256 ?? "0".repeat(64), occurred_at_utc: now.toISOString(), type, actor, payload };
    const event = { ...unsigned, event_sha256: sha256(canonicalJson(unsigned)) };
    this.events.push(event);
    return event;
  }
}
