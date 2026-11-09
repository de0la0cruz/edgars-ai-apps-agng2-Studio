import { randomBytes } from "node:crypto";
import { link, lstat, open, readFile, readdir, rename, rm } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";

import { assertNoSymlinkComponents, canonicalize, ensureDirectoryTreeNoSymlinks, parseJsonStrict, sha256Json } from "./canonical.mjs";
import { invariant } from "./errors.mjs";

const ZERO_HASH = "0".repeat(64);
const EVENT_FILE = /^(\d{16})\.event\.json$/u;
const MAX_EVENT_BYTES = 2_000_000;
const CHECKPOINT_FILE = /^([0-9a-f]{64})\.state\.json$/u;
const PENDING_CHECKPOINT_FILE = /^\.pending\.[0-9]+\.[0-9a-f]{16}\.tmp$/u;
const MAX_CHECKPOINT_BYTES = 16 * 1024 * 1024;

function privateOwned(metadata, code, message, details = {}) {
  invariant(metadata.uid === process.getuid() && (metadata.mode & 0o077) === 0, code, message, {
    ...details,
    uid: metadata.uid,
    expectedUid: process.getuid(),
    mode: metadata.mode & 0o777
  });
}

async function fsyncDirectory(path) {
  const handle = await open(path, "r");
  try { await handle.sync(); } finally { await handle.close(); }
}

async function writeExclusive(path, bytes, mode = 0o600) {
  const handle = await open(path, "wx", mode);
  try {
    await handle.writeFile(bytes);
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function replaceProjection(path, bytes) {
  const directory = dirname(path);
  const temporary = resolve(directory, `.${basename(path)}.${process.pid}.${randomBytes(8).toString("hex")}.tmp`);
  await writeExclusive(temporary, bytes);
  await rename(temporary, path);
  await fsyncDirectory(directory);
}

export function makeJournalEvent({ sequence, previousEventHash, eventClass, payload, bootId, observedAtUtc }) {
  invariant(Number.isSafeInteger(sequence) && sequence > 0, "JOURNAL_SEQUENCE_INVALID", "Journal sequence must be positive.");
  invariant(/^[0-9a-f]{64}$/u.test(previousEventHash), "JOURNAL_PREVIOUS_HASH_INVALID", "Previous event hash must be SHA-256.");
  invariant(typeof eventClass === "string" && /^[A-Z][A-Z0-9_]{1,95}$/u.test(eventClass), "JOURNAL_CLASS_INVALID", "Journal class is invalid.");
  invariant(typeof bootId === "string" && /^[A-Za-z0-9._:-]{8,128}$/u.test(bootId), "JOURNAL_BOOT_INVALID", "Journal boot identifier is invalid.");
  invariant(typeof observedAtUtc === "string" && !Number.isNaN(Date.parse(observedAtUtc)), "JOURNAL_TIME_INVALID", "Journal time must be ISO-8601.");
  const core = {
    schemaVersion: "1.0",
    documentClass: "SECTOR10_CUSTODY_EVENT",
    sequence,
    previousEventHash,
    eventClass,
    bootId,
    observedAtUtc,
    payload
  };
  return { ...core, eventHash: sha256Json(core) };
}

export class CustodyJournal {
  constructor(directory, { clock = () => new Date(), bootId = `boot_${randomBytes(16).toString("hex")}` } = {}) {
    invariant(resolve(directory) === directory, "JOURNAL_PATH_NOT_CANONICAL", "Journal path must be an absolute normalized path.");
    this.directory = directory;
    this.eventsDirectory = resolve(directory, "events");
    this.checkpointsDirectory = resolve(directory, "checkpoints");
    this.headPath = resolve(directory, "head.v1.json");
    this.clock = clock;
    this.bootId = bootId;
    this.head = null;
    this.lastHeadProjectionRecovery = null;
  }

  async initialize() {
    await ensureDirectoryTreeNoSymlinks(this.eventsDirectory, 0o700);
    await ensureDirectoryTreeNoSymlinks(this.checkpointsDirectory, 0o700);
    for (const directory of [this.directory, this.eventsDirectory, this.checkpointsDirectory]) {
      const metadata = await lstat(directory);
      invariant(metadata.isDirectory() && (metadata.mode & 0o077) === 0, "JOURNAL_DIRECTORY_UNSAFE", "Journal directories must be real directories without group/world permissions.", { directory, mode: metadata.mode & 0o777 });
    }
    await this.verify({ repairHeadProjection: true });
    try { await lstat(this.headPath); }
    catch (error) {
      if (error.code !== "ENOENT") throw error;
      await replaceProjection(this.headPath, Buffer.from(`${canonicalize(this.head)}\n`, "utf8"));
    }
    return { ...this.head, bootId: this.bootId };
  }

  async verify({ repairHeadProjection = false } = {}) {
    // verify-journal is itself a security decision. It must establish the
    // same no-symlink, same-UID and private-mode boundary as initialize,
    // rather than assuming a prior mutating call performed those checks.
    const boundary = await assertNoSymlinkComponents(this.directory, { allowMissing: true });
    if (!boundary.exists) {
      this.head = { sequence: 0, eventHash: ZERO_HASH };
      return this.head;
    }
    const rootMetadata = await lstat(this.directory);
    invariant(rootMetadata.isDirectory(), "JOURNAL_DIRECTORY_UNSAFE", "Journal root must be a real directory.", { directory: this.directory });
    privateOwned(rootMetadata, "JOURNAL_DIRECTORY_UNSAFE", "Journal root must be owned by the current UID without group/world permissions.", { directory: this.directory });
    const eventsBoundary = await assertNoSymlinkComponents(this.eventsDirectory, { allowMissing: true });
    if (!eventsBoundary.exists) {
      let headExists = true;
      try { await lstat(this.headPath); } catch (error) { if (error.code === "ENOENT") headExists = false; else throw error; }
      invariant(!headExists, "JOURNAL_EVENTS_MISSING", "Journal head exists while its events directory is missing.");
      this.head = { sequence: 0, eventHash: ZERO_HASH };
      return this.head;
    }
    const eventsMetadata = await lstat(this.eventsDirectory);
    invariant(eventsMetadata.isDirectory(), "JOURNAL_DIRECTORY_UNSAFE", "Journal events path must be a real directory.", { directory: this.eventsDirectory });
    privateOwned(eventsMetadata, "JOURNAL_DIRECTORY_UNSAFE", "Journal events directory must be owned by the current UID without group/world permissions.", { directory: this.eventsDirectory });
    const checkpointsBoundary = await assertNoSymlinkComponents(this.checkpointsDirectory, { allowMissing: true });
    const checkpointNames = checkpointsBoundary.exists ? await readdir(this.checkpointsDirectory) : [];
    if (checkpointsBoundary.exists) {
      const checkpointsMetadata = await lstat(this.checkpointsDirectory);
      invariant(checkpointsMetadata.isDirectory(), "JOURNAL_DIRECTORY_UNSAFE", "Journal checkpoints path must be a real directory.", { directory: this.checkpointsDirectory });
      privateOwned(checkpointsMetadata, "JOURNAL_DIRECTORY_UNSAFE", "Journal checkpoints directory must be owned by the current UID without group/world permissions.", { directory: this.checkpointsDirectory });
      for (const name of checkpointNames) {
        invariant(CHECKPOINT_FILE.test(name) || PENDING_CHECKPOINT_FILE.test(name), "JOURNAL_UNLISTED_ENTRY", "Journal checkpoints directory contains an unexpected entry.", { name });
        const path = resolve(this.checkpointsDirectory, name);
        await assertNoSymlinkComponents(path);
        const metadata = await lstat(path);
        invariant(metadata.isFile() && metadata.nlink === 1 && metadata.size <= MAX_CHECKPOINT_BYTES, "JOURNAL_CHECKPOINT_FILE_INVALID", "Journal checkpoint must be one bounded regular file.", { name, size: metadata.size });
        privateOwned(metadata, "JOURNAL_CHECKPOINT_FILE_INVALID", "Journal checkpoints must be current-UID private files.", { name });
      }
    }
    let names = [];
    try { names = await readdir(this.eventsDirectory); } catch (error) {
      if (error.code === "ENOENT") { this.head = null; return { sequence: 0, eventHash: ZERO_HASH }; }
      throw error;
    }
    const eventNames = names.filter((name) => EVENT_FILE.test(name)).sort();
    invariant(eventNames.length === names.length, "JOURNAL_UNLISTED_ENTRY", "Journal events directory contains an unexpected entry.", { names: names.filter((name) => !EVENT_FILE.test(name)) });
    let expectedSequence = 1;
    let previousEventHash = ZERO_HASH;
    const checkpointReferences = [];
    for (const name of eventNames) {
      const match = EVENT_FILE.exec(name);
      invariant(Number(match[1]) === expectedSequence, "JOURNAL_SEQUENCE_GAP", "Journal sequence is not contiguous.", { expectedSequence, name });
      const path = resolve(this.eventsDirectory, name);
      await assertNoSymlinkComponents(path);
      const metadata = await lstat(path);
      invariant(metadata.isFile() && metadata.nlink === 1 && metadata.size <= MAX_EVENT_BYTES, "JOURNAL_EVENT_FILE_INVALID", "Journal event must be one bounded regular file.", { name });
      privateOwned(metadata, "JOURNAL_EVENT_FILE_INVALID", "Journal events must be current-UID private files.", { name });
      const event = parseJsonStrict(await readFile(path, "utf8"), `journal event ${name}`);
      const { eventHash, ...core } = event;
      invariant(event.sequence === expectedSequence, "JOURNAL_EVENT_SEQUENCE_MISMATCH", "Journal file and event sequences differ.", { name });
      invariant(event.previousEventHash === previousEventHash, "JOURNAL_CHAIN_BROKEN", "Journal previous hash does not match.", { name });
      invariant(eventHash === sha256Json(core), "JOURNAL_EVENT_DIGEST_MISMATCH", "Journal event digest is invalid.", { name });
      if (event.payload?.engineStateCheckpoint !== undefined) {
        checkpointReferences.push(this.validateCheckpointReference(event.payload.engineStateCheckpoint));
      }
      previousEventHash = eventHash;
      expectedSequence += 1;
    }
    const derived = { sequence: expectedSequence - 1, eventHash: previousEventHash };
    let headProjectionIssue = null;
    try {
      await assertNoSymlinkComponents(this.headPath);
      const headMetadata = await lstat(this.headPath);
      invariant(headMetadata.isFile() && headMetadata.nlink === 1 && headMetadata.size <= 4096, "JOURNAL_HEAD_FILE_INVALID", "Journal head must be one bounded regular file.");
      privateOwned(headMetadata, "JOURNAL_HEAD_FILE_INVALID", "Journal head must be a current-UID private file.");
      const projected = parseJsonStrict(await readFile(this.headPath, "utf8"), "journal head");
      if (projected.sequence !== derived.sequence || projected.eventHash !== derived.eventHash) headProjectionIssue = { code: "JOURNAL_HEAD_MISMATCH", projected, derived };
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      if (derived.sequence !== 0) headProjectionIssue = { code: "JOURNAL_HEAD_MISSING", projected: null, derived };
    }
    this.head = derived;
    if (checkpointReferences.length > 0) {
      invariant(checkpointsBoundary.exists, "JOURNAL_CHECKPOINT_DIRECTORY_MISSING", "Journal binds an engine-state checkpoint but the checkpoint directory is missing.");
      for (const reference of checkpointReferences.slice(-2)) await this.loadCheckpoint(reference);
    }
    if (headProjectionIssue) {
      invariant(repairHeadProjection, headProjectionIssue.code, headProjectionIssue.code === "JOURNAL_HEAD_MISSING" ? "A non-empty journal is missing its head projection." : "Journal head projection does not match the verified chain.", headProjectionIssue);
      // initialize() alone may repair a stale/missing projection, and only
      // after every append-only event plus the latest two bound checkpoints
      // have verified. The event chain remains authoritative and unchanged.
      await replaceProjection(this.headPath, Buffer.from(`${canonicalize(derived)}\n`, "utf8"));
      this.lastHeadProjectionRecovery = {
        terminal: "JOURNAL_HEAD_PROJECTION_REBUILT_FROM_VERIFIED_CHAIN",
        priorProjection: headProjectionIssue.projected,
        derivedHead: derived
      };
    } else {
      this.lastHeadProjectionRecovery = null;
    }
    return derived;
  }

  validateCheckpointReference(reference) {
    invariant(reference && typeof reference === "object" && !Array.isArray(reference), "JOURNAL_CHECKPOINT_REFERENCE_INVALID", "Engine-state checkpoint reference must be an object.");
    const keys = Object.keys(reference).sort();
    invariant(keys.length === 4 && ["byteLength", "documentClass", "fileName", "stateSha256"].every((key, index) => keys[index] === key), "JOURNAL_CHECKPOINT_REFERENCE_INVALID", "Engine-state checkpoint reference must use the exact closed shape.");
    invariant(reference.documentClass === "SECTOR10_ENGINE_STATE_CHECKPOINT_REF" && /^[0-9a-f]{64}$/u.test(reference.stateSha256), "JOURNAL_CHECKPOINT_REFERENCE_INVALID", "Engine-state checkpoint reference identity or digest is invalid.");
    invariant(reference.fileName === `${reference.stateSha256}.state.json`, "JOURNAL_CHECKPOINT_REFERENCE_INVALID", "Engine-state checkpoint filename must be derived from the exact state digest.");
    invariant(Number.isSafeInteger(reference.byteLength) && reference.byteLength > 1 && reference.byteLength <= MAX_CHECKPOINT_BYTES, "JOURNAL_CHECKPOINT_REFERENCE_INVALID", "Engine-state checkpoint byte length is outside its closed bound.");
    return reference;
  }

  prepareCheckpoint(engineState) {
    const stateSha256 = sha256Json(engineState);
    const bytes = Buffer.from(`${canonicalize(engineState)}\n`, "utf8");
    invariant(bytes.length <= MAX_CHECKPOINT_BYTES, "ENGINE_STATE_CAPACITY_EXHAUSTED", "Engine state exceeds the bounded durable checkpoint capacity; no journal or checkpoint bytes were written.", { byteLength: bytes.length, maxBytes: MAX_CHECKPOINT_BYTES });
    const reference = this.validateCheckpointReference({
      documentClass: "SECTOR10_ENGINE_STATE_CHECKPOINT_REF",
      stateSha256,
      fileName: `${stateSha256}.state.json`,
      byteLength: bytes.length
    });
    return { bytes, reference };
  }

  async writeCheckpoint(prepared) {
    const reference = this.validateCheckpointReference(prepared?.reference);
    invariant(Buffer.isBuffer(prepared?.bytes) && prepared.bytes.length === reference.byteLength, "JOURNAL_CHECKPOINT_BYTES_INVALID", "Prepared checkpoint bytes do not match their bound byte length.");
    const expectedText = prepared.bytes.toString("utf8");
    const state = parseJsonStrict(expectedText, "engine-state checkpoint");
    invariant(expectedText === `${canonicalize(state)}\n` && sha256Json(state) === reference.stateSha256, "JOURNAL_CHECKPOINT_DIGEST_MISMATCH", "Prepared checkpoint bytes are noncanonical or do not match their content address.");
    const target = resolve(this.checkpointsDirectory, reference.fileName);
    const temporary = resolve(this.checkpointsDirectory, `.pending.${process.pid}.${randomBytes(8).toString("hex")}.tmp`);
    await writeExclusive(temporary, prepared.bytes);
    await fsyncDirectory(this.checkpointsDirectory);
    try { await link(temporary, target); }
    catch (error) { if (error.code !== "EEXIST") throw error; }
    finally { await rm(temporary, { force: true }); }
    await fsyncDirectory(this.checkpointsDirectory);
    const loaded = await this.loadCheckpoint(reference);
    invariant(sha256Json(loaded) === reference.stateSha256, "JOURNAL_CHECKPOINT_DIGEST_MISMATCH", "Checkpoint readback did not match its content address.");
    return reference;
  }

  async loadCheckpoint(reference) {
    this.validateCheckpointReference(reference);
    const path = resolve(this.checkpointsDirectory, reference.fileName);
    await assertNoSymlinkComponents(path);
    const metadata = await lstat(path);
    invariant(metadata.isFile() && metadata.nlink === 1 && metadata.uid === process.getuid() && (metadata.mode & 0o077) === 0 && metadata.size === reference.byteLength && metadata.size <= MAX_CHECKPOINT_BYTES, "JOURNAL_CHECKPOINT_FILE_INVALID", "Bound engine-state checkpoint is not the exact private regular file described by the journal.", { path, expectedBytes: reference.byteLength, actualBytes: metadata.size });
    const text = await readFile(path, "utf8");
    const state = parseJsonStrict(text, "engine-state checkpoint");
    invariant(text === `${canonicalize(state)}\n` && sha256Json(state) === reference.stateSha256, "JOURNAL_CHECKPOINT_DIGEST_MISMATCH", "Engine-state checkpoint bytes do not match the journal-bound digest.", { path });
    return state;
  }

  async pruneCheckpoints(retainedReferences) {
    const retained = new Set(retainedReferences.map((reference) => this.validateCheckpointReference(reference).fileName));
    const names = await readdir(this.checkpointsDirectory);
    for (const name of names) {
      invariant(CHECKPOINT_FILE.test(name) || PENDING_CHECKPOINT_FILE.test(name), "JOURNAL_UNLISTED_ENTRY", "Journal checkpoints directory contains an unexpected entry.", { name });
      if (retained.has(name)) continue;
      const path = resolve(this.checkpointsDirectory, name);
      await assertNoSymlinkComponents(path);
      const metadata = await lstat(path);
      invariant(metadata.isFile() && metadata.nlink === 1 && metadata.uid === process.getuid() && (metadata.mode & 0o077) === 0, "JOURNAL_CHECKPOINT_FILE_INVALID", "Only a same-UID private regular orphan checkpoint may be pruned.", { name });
      await rm(path);
    }
    await fsyncDirectory(this.checkpointsDirectory);
  }

  async append(eventClass, payload) {
    invariant(this.head !== null, "JOURNAL_NOT_INITIALIZED", "Journal must be initialized before append.");
    const event = makeJournalEvent({
      sequence: this.head.sequence + 1,
      previousEventHash: this.head.eventHash,
      eventClass,
      payload,
      bootId: this.bootId,
      observedAtUtc: this.clock().toISOString()
    });
    const name = `${String(event.sequence).padStart(16, "0")}.event.json`;
    const bytes = Buffer.from(`${canonicalize(event)}\n`, "utf8");
    invariant(bytes.length <= MAX_EVENT_BYTES, "JOURNAL_EVENT_TOO_LARGE", "Encoded journal event exceeds the durable verifier byte limit; no event or head bytes were written.", { size: bytes.length, maxBytes: MAX_EVENT_BYTES });
    await writeExclusive(resolve(this.eventsDirectory, name), bytes);
    await fsyncDirectory(this.eventsDirectory);
    this.head = { sequence: event.sequence, eventHash: event.eventHash };
    await replaceProjection(this.headPath, Buffer.from(`${canonicalize(this.head)}\n`, "utf8"));
    return event;
  }

  async readAll() {
    await this.verify();
    const events = [];
    for (let sequence = 1; sequence <= (this.head?.sequence ?? 0); sequence += 1) {
      const name = `${String(sequence).padStart(16, "0")}.event.json`;
      events.push(parseJsonStrict(await readFile(resolve(this.eventsDirectory, name), "utf8"), name));
    }
    return events;
  }
}

export const JOURNAL_ZERO_HASH = ZERO_HASH;
export const MAX_JOURNAL_EVENT_BYTES = MAX_EVENT_BYTES;
export const MAX_ENGINE_CHECKPOINT_BYTES = MAX_CHECKPOINT_BYTES;
