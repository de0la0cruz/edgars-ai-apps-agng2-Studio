import { DatabaseSync } from "node:sqlite";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import os from "node:os";
import {
  EXTERNAL_GATES,
  EXTERNAL_SURFACES,
  PACKAGE_VERSION,
  PROTOCOL_VERSION,
  ROOTS,
  ZERO_HASH,
} from "./constants.js";
import { canonicalJson, id, nowIso, sha256 } from "./util.js";

const moduleDir = dirname(fileURLToPath(import.meta.url));
const migrationPath = resolve(moduleDir, "../migrations/001_init.sql");

export function defaultStateDir() {
  return resolve(os.homedir(), ".aen-mesh", "state");
}

export function defaultDatabasePath() {
  return resolve(defaultStateDir(), "aen-continuity.sqlite3");
}

export class Ledger {
  constructor(databasePath = process.env.AEN_MESH_DB || defaultDatabasePath()) {
    this.databasePath = resolve(databasePath);
    mkdirSync(dirname(this.databasePath), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(this.databasePath, {
      open: true,
      readOnly: false,
      allowExtension: false,
      timeout: 5000,
    });
    this.db.exec("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
    this.migrate();
    this.bootstrap();
  }

  close() {
    this.db.close();
  }

  migrate() {
    const migrationSql = readFileSync(migrationPath, "utf8");
    this.db.exec(migrationSql);
    const existing = this.db
      .prepare("SELECT version FROM schema_migrations WHERE version = 1")
      .get();
    if (!existing) {
      this.db
        .prepare("INSERT INTO schema_migrations(version, name, applied_at) VALUES (1, ?, ?)")
        .run("initial_protocol_schema", nowIso());
    }
    const r0 = this.db.prepare("SELECT version FROM schema_migrations WHERE version = 2").get();
    if (!r0) {
      this.expandRootChecksToR0();
      this.db
        .prepare("INSERT INTO schema_migrations(version, name, applied_at) VALUES (2, ?, ?)")
        .run("admit_r0_root_checks", nowIso());
    }
  }

  expandRootChecksToR0() {
    const oldCheck = "IN ('C0', 'A0', 'G0')";
    const newCheck = "IN ('C0', 'A0', 'G0', 'R0')";
    const tables = this.db
      .prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND sql IS NOT NULL")
      .all();
    this.db.exec("PRAGMA foreign_keys = OFF");
    for (const table of tables) {
      if (!table.sql.includes(oldCheck)) continue;
      const rebuilt = table.sql
        .replaceAll(oldCheck, newCheck)
        .replace(
          new RegExp(`CREATE TABLE (IF NOT EXISTS )?${table.name}`),
          `CREATE TABLE ${table.name}__r0`,
        );
      this.db.exec(rebuilt);
      this.db.exec(`INSERT INTO ${table.name}__r0 SELECT * FROM ${table.name}`);
      this.db.exec(`DROP TABLE ${table.name}`);
      this.db.exec(`ALTER TABLE ${table.name}__r0 RENAME TO ${table.name}`);
    }
    const indexes = this.db
      .prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL")
      .all();
    for (const index of indexes) {
      try {
        this.db.exec(index.sql);
      } catch {
        /* already exists after rename */
      }
    }
    this.db.exec("PRAGMA foreign_keys = ON");
  }

  bootstrap() {
    this.transaction(() => {
      const timestamp = nowIso();
      this.setMeta("protocol_version", PROTOCOL_VERSION, timestamp);
      this.setMeta("package_version", PACKAGE_VERSION, timestamp);
      if (!this.getMeta("next_fence")) this.setMeta("next_fence", "1000", timestamp);

      let epoch = this.currentEpoch();
      if (!epoch) {
        const epochId = `epoch_local_${timestamp.slice(0, 10).replaceAll("-", "")}_${id("e").slice(-8)}`;
        this.db
          .prepare(
            "INSERT INTO epochs(epoch_id, fence, status, created_at) VALUES (?, 1, 'CURRENT', ?)",
          )
          .run(epochId, timestamp);
        epoch = { epoch_id: epochId, fence: 1, status: "CURRENT", created_at: timestamp };
      }

      const labels = { C0: "Codex Root", A0: "Claude Root", G0: "Grok Root", R0: "Relay Root" };
      for (const rootId of ROOTS) {
        this.db
          .prepare(
            `INSERT INTO roots(root_id, display_name, current_epoch_id)
             VALUES (?, ?, ?)
             ON CONFLICT(root_id) DO UPDATE SET current_epoch_id = excluded.current_epoch_id`,
          )
          .run(rootId, labels[rootId], epoch.epoch_id);
      }

      this.db
        .prepare(
          `INSERT INTO chain_state(singleton, network_name, mode, updated_at)
           VALUES (1, 'AEN Cosmos', 'LOCAL_PROVISIONAL', ?)
           ON CONFLICT(singleton) DO NOTHING`,
        )
        .run(timestamp);

      for (const surface of EXTERNAL_SURFACES) {
        for (const gate of EXTERNAL_GATES) {
          this.db
            .prepare(
              `INSERT INTO external_gates(surface, gate, state, updated_at)
               VALUES (?, ?, 'PARKED', ?)
               ON CONFLICT(surface, gate) DO NOTHING`,
            )
            .run(surface, gate, timestamp);
        }
      }

      if (this.head().seq === 0) {
        this.appendEvent({
          actor: "SYSTEM",
          eventType: "PROTOCOL_INITIALIZED",
          subjectType: "epoch",
          subjectId: epoch.epoch_id,
          payload: {
            protocol_version: PROTOCOL_VERSION,
            package_version: PACKAGE_VERSION,
            ledger_mode: "LOCAL_PROVISIONAL",
            cosmos_writes_allowed: false,
          },
        });
      }
    });
  }

  transaction(callback) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = callback();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // Preserve the original failure.
      }
      throw error;
    }
  }

  setMeta(key, value, timestamp = nowIso()) {
    this.db
      .prepare(
        `INSERT INTO protocol_meta(key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
      .run(key, String(value), timestamp);
  }

  getMeta(key) {
    return this.db.prepare("SELECT value FROM protocol_meta WHERE key = ?").get(key)?.value;
  }

  currentEpoch() {
    return this.db.prepare("SELECT * FROM epochs WHERE status = 'CURRENT' LIMIT 1").get();
  }

  nextFence() {
    const current = Number(this.getMeta("next_fence") || "1000");
    const next = current + 1;
    this.setMeta("next_fence", String(next));
    return next;
  }

  head() {
    return (
      this.db
        .prepare("SELECT seq, event_hash FROM ledger_events ORDER BY seq DESC LIMIT 1")
        .get() || { seq: 0, event_hash: ZERO_HASH }
    );
  }

  appendEvent({ actor, eventType, subjectType, subjectId, payload = {} }) {
    const previous = this.head();
    const seq = Number(previous.seq) + 1;
    const occurredAt = nowIso();
    const payloadJson = canonicalJson(payload);
    const payloadDigest = sha256(payloadJson);
    const eventId = id("evt");
    const eventHash = sha256(
      canonicalJson({
        seq,
        event_id: eventId,
        previous_hash: previous.event_hash,
        occurred_at: occurredAt,
        actor,
        event_type: eventType,
        subject_type: subjectType,
        subject_id: subjectId,
        payload_digest: payloadDigest,
      }),
    );
    this.db
      .prepare(
        `INSERT INTO ledger_events(
           seq, event_id, previous_hash, event_hash, occurred_at, actor,
           event_type, subject_type, subject_id, payload_json, payload_digest
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        seq,
        eventId,
        previous.event_hash,
        eventHash,
        occurredAt,
        actor,
        eventType,
        subjectType,
        subjectId,
        payloadJson,
        payloadDigest,
      );
    return { seq, event_id: eventId, event_hash: eventHash, previous_hash: previous.event_hash };
  }

  verifyChain() {
    const rows = this.db.prepare("SELECT * FROM ledger_events ORDER BY seq ASC").all();
    let previousHash = ZERO_HASH;
    let expectedSeq = 1;
    for (const row of rows) {
      if (Number(row.seq) !== expectedSeq) {
        return { valid: false, seq: row.seq, reason: `Expected sequence ${expectedSeq}.` };
      }
      if (row.previous_hash !== previousHash) {
        return { valid: false, seq: row.seq, reason: "Previous hash mismatch." };
      }
      if (sha256(row.payload_json) !== row.payload_digest) {
        return { valid: false, seq: row.seq, reason: "Payload digest mismatch." };
      }
      const calculated = sha256(
        canonicalJson({
          seq: Number(row.seq),
          event_id: row.event_id,
          previous_hash: row.previous_hash,
          occurred_at: row.occurred_at,
          actor: row.actor,
          event_type: row.event_type,
          subject_type: row.subject_type,
          subject_id: row.subject_id,
          payload_digest: row.payload_digest,
        }),
      );
      if (calculated !== row.event_hash) {
        return { valid: false, seq: row.seq, reason: "Event hash mismatch." };
      }
      previousHash = row.event_hash;
      expectedSeq += 1;
    }
    return {
      valid: true,
      event_count: rows.length,
      head_hash: previousHash,
      head_seq: rows.length ? Number(rows.at(-1).seq) : 0,
    };
  }

  rows(sql, ...params) {
    return this.db.prepare(sql).all(...params);
  }

  row(sql, ...params) {
    return this.db.prepare(sql).get(...params);
  }
}
