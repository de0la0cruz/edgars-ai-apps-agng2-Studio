import { lstat, mkdir, readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { atomicWrite, canonicalJson, sha256 } from "./canonical.mjs";
import { assertRoot, SHA256_RE, TASK_ID_RE } from "./constants.mjs";
import { parseStrictJson } from "./security.mjs";

export class DurableSpool {
  constructor(runtimeRoot) {
    this.root = resolve(runtimeRoot, "spool");
  }

  envelopePath(direction, root, taskId, digest) {
    if (!["incoming", "outgoing", "results"].includes(direction)) throw new Error("SPOOL_DIRECTION_INVALID");
    assertRoot(root);
    if (!TASK_ID_RE.test(taskId) || !SHA256_RE.test(digest)) throw new Error("SPOOL_IDENTIFIER_INVALID");
    return resolve(this.root, direction, root, taskId, `${digest}.json`);
  }

  async writeEnvelope(direction, root, envelope) {
    const canonical = Buffer.from(canonicalJson(envelope));
    const digest = sha256(canonical);
    const path = this.envelopePath(direction, root, envelope.taskId, digest);
    await mkdir(resolve(path, ".."), { recursive: true, mode: 0o700 });
    try {
      const existing = await readFile(path);
      if (!existing.equals(canonical)) throw new Error("SPOOL_DIGEST_COLLISION");
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
      await atomicWrite(path, canonical, 0o600);
    }
    return { path, sha256: digest, bytes: canonical.length };
  }

  async readEnvelope(path, expectedDigest) {
    const stat = await lstat(path);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > 65_536) throw new Error("SPOOL_FILE_INVALID");
    const bytes = await readFile(path);
    if (sha256(bytes) !== expectedDigest) throw new Error("SPOOL_DIGEST_MISMATCH");
    const value = parseStrictJson(bytes.toString("utf8"), "Spool envelope");
    if (canonicalJson(value) !== bytes.toString("utf8")) throw new Error("SPOOL_NOT_CANONICAL");
    return value;
  }

  async listIncoming(root) {
    assertRoot(root);
    const base = resolve(this.root, "incoming", root);
    const entries = [];
    let taskDirs;
    try { taskDirs = await readdir(base, { withFileTypes: true }); }
    catch (error) { if (error?.code === "ENOENT") return []; throw error; }
    for (const taskDir of taskDirs) {
      if (!taskDir.isDirectory() || !TASK_ID_RE.test(taskDir.name)) continue;
      const files = await readdir(resolve(base, taskDir.name), { withFileTypes: true });
      for (const file of files) {
        const match = /^([0-9a-f]{64})\.json$/.exec(file.name);
        if (file.isFile() && match) entries.push({ taskId: taskDir.name, envelopeSha256: match[1], path: resolve(base, taskDir.name, file.name) });
      }
    }
    return entries.sort((a, b) => a.path.localeCompare(b.path));
  }

  async listEnvelopes(direction, root, taskId = null) {
    if (!["incoming", "outgoing", "results"].includes(direction)) throw new Error("SPOOL_DIRECTION_INVALID");
    assertRoot(root);
    if (taskId !== null && !TASK_ID_RE.test(taskId)) throw new Error("TASK_ID_INVALID");
    const base = resolve(this.root, direction, root);
    const taskNames = taskId ? [taskId] : await safeDirectoryNames(base);
    const entries = [];
    for (const name of taskNames) {
      if (!TASK_ID_RE.test(name)) continue;
      let files;
      try { files = await readdir(resolve(base, name), { withFileTypes: true }); }
      catch (error) { if (error?.code === "ENOENT") continue; throw error; }
      for (const file of files) {
        const match = /^([0-9a-f]{64})\.json$/.exec(file.name);
        if (file.isFile() && match) entries.push({ taskId: name, envelopeSha256: match[1], path: resolve(base, name, file.name) });
      }
    }
    return entries.sort((a, b) => a.path.localeCompare(b.path));
  }
}

async function safeDirectoryNames(base) {
  try { return (await readdir(base, { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => entry.name); }
  catch (error) { if (error?.code === "ENOENT") return []; throw error; }
}

export class TaskStore {
  constructor(runtimeRoot, root) {
    this.rootId = assertRoot(root);
    this.root = resolve(runtimeRoot, "tasks", root);
  }

  pathFor(taskId) {
    if (!TASK_ID_RE.test(taskId)) throw new Error("TASK_ID_INVALID");
    return resolve(this.root, `${taskId}.json`);
  }

  async create(envelope, envelopeSha256) {
    const now = new Date().toISOString();
    const record = {
      id: envelope.taskId,
      contextId: envelope.aen.workflowId,
      status: { state: "TASK_STATE_SUBMITTED", timestamp: now },
      artifacts: [],
      history: [],
      metadata: {
        protocol: envelope.protocol,
        recipientRoot: this.rootId,
        senderRoot: envelope.senderRoot,
        envelopeSha256,
        idempotencyKey: envelope.idempotencyKey,
        aenTaskId: envelope.aen.aenTaskId,
        riskClass: envelope.riskClass,
        authorityEstablishedByA2A: false,
        redisQueued: false,
        recoveryRequired: false,
        redisError: null
      }
    };
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    const path = this.pathFor(envelope.taskId);
    try {
      const existing = await this.get(envelope.taskId);
      if (existing.metadata.envelopeSha256 !== envelopeSha256 || existing.metadata.idempotencyKey !== envelope.idempotencyKey) throw new Error("A2A_TASK_ID_CONFLICT");
      return existing;
    } catch (error) {
      if (error?.code !== "ENOENT" && error?.message !== "TASK_NOT_FOUND") throw error;
    }
    await atomicWrite(path, canonicalJson(record), 0o600);
    return record;
  }

  async get(taskId) {
    try {
      const value = parseStrictJson(await readFile(this.pathFor(taskId), "utf8"), "Task state");
      if (value.id !== taskId || !value.status || !value.metadata) throw new Error("TASK_STATE_INVALID");
      return value;
    } catch (error) {
      if (error?.code === "ENOENT") throw Object.assign(new Error("TASK_NOT_FOUND"), { code: "ENOENT" });
      throw error;
    }
  }

  async update(taskId, state, metadataPatch = {}) {
    const current = await this.get(taskId);
    const record = {
      ...current,
      status: { state, timestamp: new Date().toISOString() },
      metadata: { ...current.metadata, ...metadataPatch }
    };
    await atomicWrite(this.pathFor(taskId), canonicalJson(record), 0o600);
    return record;
  }

  async complete(taskId, resultEnvelope, resultDigest) {
    const current = await this.get(taskId);
    const record = {
      ...current,
      status: { state: "TASK_STATE_COMPLETED", timestamp: new Date().toISOString() },
      artifacts: [{
        artifactId: `sector9-result-${resultDigest.slice(0, 16)}`,
        name: "Sector 9 result envelope",
        parts: [{ data: { resultEnvelopeSha256: resultDigest, resultSha256: resultEnvelope.resultSha256 }, mediaType: "application/json" }]
      }],
      metadata: { ...current.metadata, resultEnvelopeSha256: resultDigest, aenReceiptRequired: true, semanticOutcomeEstablished: false, custodyTransferred: false }
    };
    await atomicWrite(this.pathFor(taskId), canonicalJson(record), 0o600);
    return record;
  }

  async list(options = {}) {
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    const files = (await readdir(this.root, { withFileTypes: true })).filter((entry) => entry.isFile() && entry.name.endsWith(".json"));
    const records = [];
    for (const file of files) {
      const record = await this.get(file.name.slice(0, -5));
      if (options.contextId && record.contextId !== options.contextId) continue;
      if (options.status && record.status.state !== options.status) continue;
      records.push(record);
    }
    records.sort((a, b) => Date.parse(b.status.timestamp) - Date.parse(a.status.timestamp));
    const pageSize = Math.min(100, Math.max(1, options.pageSize ?? 50));
    const start = options.pageToken ? Number(Buffer.from(options.pageToken, "base64url").toString()) : 0;
    if (!Number.isInteger(start) || start < 0) throw new Error("PAGE_TOKEN_INVALID");
    const tasks = records.slice(start, start + pageSize);
    const next = start + tasks.length;
    return { tasks, nextPageToken: next < records.length ? Buffer.from(String(next)).toString("base64url") : "", pageSize, totalSize: records.length };
  }
}
