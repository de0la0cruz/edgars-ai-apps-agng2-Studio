import { createHash } from "node:crypto";
import {
  chmodSync,
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  statSync,
  writeSync,
} from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { backup, DatabaseSync } from "node:sqlite";

export const CONTROL_DATABASE_BASENAME = "program-effect-control.sqlite3" as const;
export const CONTROL_ANCHOR_BASENAME = "program-effect-high-water.jsonl" as const;

export type ControlMode = "BOOTSTRAP" | "ACTIVE" | "RESTORE_QUARANTINED";
export type ExternalEpochState = "FREE" | "CLAIMED" | "UNKNOWN_QUARANTINED";
export type StageState = "UNINITIALIZED" | "IDLE" | "LAST_TERMINAL" | "UNKNOWN_QUARANTINED";

export interface ControlSnapshot {
  readonly missionId: string;
  readonly mode: ControlMode;
  readonly recordVersion: number;
  readonly custodyEpoch: number;
  readonly effectEpoch: number;
  readonly fenceToken: number;
  readonly schedulerState: "REFRESH_REQUIRED" | "ACTIVE";
  readonly externalEpoch: ExternalEpochState;
  readonly stage: StageState;
  readonly claimantId: string | null;
  readonly effectClass: string | null;
  readonly updatedAt: string;
}

export interface ControlPlaneOptions {
  readonly controlRoot: string;
  readonly anchorRoot: string;
  readonly missionId: string;
  /** Tests may use an OS temporary root. Production callers must leave this false. */
  readonly allowEphemeralForTests?: boolean;
}

export interface ClaimRequest {
  readonly expectedRecordVersion: number;
  readonly claimantId: string;
  readonly effectClass: "NETLIFY" | "PRODUCT_CANARY";
  readonly semanticIdempotencyKey: string;
  readonly beforeCommit?: () => void;
}

export interface FencedRequest {
  readonly expectedRecordVersion: number;
  readonly fenceToken: number;
  readonly claimantId: string;
  readonly semanticIdempotencyKey: string;
}

interface AnchorRecord {
  readonly schema: "AGNG_PROGRAM_EFFECT_HIGH_WATER_V1";
  readonly sequence: number;
  readonly kind: "RESERVED" | "COMMITTED" | "ABORTED";
  readonly missionId: string;
  readonly recordVersion: number;
  readonly fenceToken: number;
  readonly effectEpoch: number;
  readonly controlDigest: string | null;
  readonly reason: string | null;
  readonly at: string;
  readonly digest: string;
}

interface ControlRow {
  readonly mission_id: string;
  readonly mode: ControlMode;
  readonly record_version: number;
  readonly custody_epoch: number;
  readonly effect_epoch: number;
  readonly fence_token: number;
  readonly scheduler_state: "REFRESH_REQUIRED" | "ACTIVE";
  readonly external_epoch: ExternalEpochState;
  readonly stage: StageState;
  readonly claimant_id: string | null;
  readonly effect_class: string | null;
  readonly updated_at: string;
}

export class ControlPlaneError extends Error {
  constructor(
    readonly code:
      | "CONTROL_PLANE_NOT_DURABLE"
      | "CONTROL_PLANE_UNINITIALIZED"
      | "STALE_RECORD_VERSION"
      | "STALE_FENCE"
      | "EPOCH_NOT_FREE"
      | "CLAIMANT_MISMATCH"
      | "RESTORE_QUARANTINED"
      | "SEMANTIC_REPLAY"
      | "COMMIT_UNANCHORED",
    message: string,
  ) {
    super(message);
  }
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function stableJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  const object = value as Record<string, unknown>;
  return `{${Object.keys(object)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableJson(object[key])}`)
    .join(",")}}`;
}

function snapshotDigest(snapshot: ControlSnapshot): string {
  return sha256(`agng/program-effect-control/snapshot/v1\n${stableJson(snapshot)}`);
}

function now(): string {
  return new Date().toISOString();
}

function ensurePrivateDirectory(pathname: string, allowEphemeralForTests: boolean): void {
  if (!isAbsolute(pathname) || pathname.includes("\0")) {
    throw new ControlPlaneError(
      "CONTROL_PLANE_NOT_DURABLE",
      "A control root must be an absolute path",
    );
  }
  if (
    !allowEphemeralForTests &&
    (pathname === "/tmp" || pathname.startsWith("/tmp/") || pathname.startsWith("/private/tmp/"))
  ) {
    throw new ControlPlaneError(
      "CONTROL_PLANE_NOT_DURABLE",
      "Temporary paths cannot hold the production control plane",
    );
  }
  mkdirSync(pathname, { recursive: true, mode: 0o700 });
  chmodSync(pathname, 0o700);
  const stat = statSync(pathname);
  const currentUid = typeof process.getuid === "function" ? process.getuid() : stat.uid;
  if (!stat.isDirectory() || stat.uid !== currentUid || (stat.mode & 0o077) !== 0) {
    throw new ControlPlaneError(
      "CONTROL_PLANE_NOT_DURABLE",
      "Control roots must be owner-only directories",
    );
  }
}

function parseAnchor(pathname: string): AnchorRecord[] {
  if (!existsSync(pathname)) return [];
  return readFileSync(pathname, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as AnchorRecord);
}

function assertAnchorIntegrity(records: readonly AnchorRecord[]): void {
  let sequence = 0;
  for (const record of records) {
    const { digest, ...preimage } = record;
    if (
      record.sequence !== ++sequence ||
      sha256(`agng/program-effect-anchor/v1\n${stableJson(preimage)}`) !== digest
    ) {
      throw new ControlPlaneError(
        "RESTORE_QUARANTINED",
        "The independent high-water anchor is not internally consistent",
      );
    }
  }
}

/**
 * A source-only, same-host control plane. It deliberately contains no provider client, credential
 * ingress, deploy action, queue worker, archive adapter, signer, or network egress.
 */
export class ProgramEffectControl {
  readonly databasePath: string;
  readonly anchorPath: string;
  readonly #db: DatabaseSync;

  private constructor(readonly options: ControlPlaneOptions) {
    ensurePrivateDirectory(options.controlRoot, options.allowEphemeralForTests === true);
    ensurePrivateDirectory(options.anchorRoot, options.allowEphemeralForTests === true);
    if (resolve(options.controlRoot) === resolve(options.anchorRoot)) {
      throw new ControlPlaneError(
        "CONTROL_PLANE_NOT_DURABLE",
        "The high-water anchor must use a separate durable root",
      );
    }
    this.databasePath = join(options.controlRoot, CONTROL_DATABASE_BASENAME);
    this.anchorPath = join(options.anchorRoot, CONTROL_ANCHOR_BASENAME);
    this.#db = new DatabaseSync(this.databasePath, {
      enableForeignKeyConstraints: true,
      allowExtension: false,
      defensive: true,
      timeout: 5_000,
    });
    chmodSync(this.databasePath, 0o600);
    this.#db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL;
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS control_record (
        singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
        mission_id TEXT NOT NULL,
        mode TEXT NOT NULL CHECK (mode IN ('BOOTSTRAP', 'ACTIVE', 'RESTORE_QUARANTINED')),
        record_version INTEGER NOT NULL UNIQUE,
        custody_epoch INTEGER NOT NULL,
        effect_epoch INTEGER NOT NULL,
        fence_token INTEGER NOT NULL UNIQUE,
        scheduler_state TEXT NOT NULL CHECK (scheduler_state IN ('REFRESH_REQUIRED', 'ACTIVE')),
        external_epoch TEXT NOT NULL CHECK (external_epoch IN ('FREE', 'CLAIMED', 'UNKNOWN_QUARANTINED')),
        stage TEXT NOT NULL CHECK (stage IN ('UNINITIALIZED', 'IDLE', 'LAST_TERMINAL', 'UNKNOWN_QUARANTINED')),
        claimant_id TEXT,
        effect_class TEXT,
        updated_at TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS control_events (
        event_id TEXT PRIMARY KEY,
        semantic_key TEXT NOT NULL UNIQUE,
        event_kind TEXT NOT NULL,
        record_version INTEGER NOT NULL,
        fence_token INTEGER NOT NULL,
        payload_digest TEXT NOT NULL,
        recorded_at TEXT NOT NULL
      ) STRICT;
    `);
  }

  static bootstrap(options: ControlPlaneOptions): ProgramEffectControl {
    const control = new ProgramEffectControl(options);
    const existing = control.readControlOrNull();
    if (existing === null) control.bootstrapRecord();
    else control.assertRestorable(existing);
    return control;
  }

  static open(options: ControlPlaneOptions): ProgramEffectControl {
    const control = new ProgramEffectControl(options);
    const existing = control.readControlOrNull();
    if (existing === null)
      throw new ControlPlaneError("CONTROL_PLANE_UNINITIALIZED", "Control record is absent");
    control.assertRestorable(existing);
    return control;
  }

  close(): void {
    this.#db.close();
  }

  readControl(): ControlSnapshot {
    const row = this.readControlOrNull();
    if (row === null)
      throw new ControlPlaneError("CONTROL_PLANE_UNINITIALIZED", "Control record is absent");
    return row;
  }

  sqliteSettings(): {
    journalMode: string;
    synchronous: number;
    foreignKeys: number;
    busyTimeout: number;
  } {
    return {
      journalMode: String(
        (this.#db.prepare("PRAGMA journal_mode").get() as { journal_mode: string }).journal_mode,
      ),
      synchronous: Number(
        (this.#db.prepare("PRAGMA synchronous").get() as { synchronous: number }).synchronous,
      ),
      foreignKeys: Number(
        (this.#db.prepare("PRAGMA foreign_keys").get() as { foreign_keys: number }).foreign_keys,
      ),
      busyTimeout: Number(
        (this.#db.prepare("PRAGMA busy_timeout").get() as { timeout: number }).timeout,
      ),
    };
  }

  integrityCheck(): boolean {
    return (
      (this.#db.prepare("PRAGMA integrity_check").get() as { integrity_check: string })
        .integrity_check === "ok"
    );
  }

  async backupTo(pathname: string): Promise<void> {
    if (!isAbsolute(pathname) || pathname.includes("\0"))
      throw new Error("Backup path must be absolute");
    await backup(this.#db, pathname);
    chmodSync(pathname, 0o600);
  }

  claim(request: ClaimRequest): ControlSnapshot {
    return this.transition("CLAIM", request, (current, next) => ({
      ...next,
      externalEpoch: "CLAIMED",
      stage: "IDLE",
      claimantId: request.claimantId,
      effectClass: request.effectClass,
      effectEpoch: current.effectEpoch + 1,
    }));
  }

  quarantine(request: FencedRequest): ControlSnapshot {
    return this.transition("QUARANTINE", request, (_current, next) => ({
      ...next,
      externalEpoch: "UNKNOWN_QUARANTINED",
      stage: "UNKNOWN_QUARANTINED",
    }));
  }

  closeNoEffect(request: FencedRequest): ControlSnapshot {
    return this.transition("CLOSE_NO_EFFECT", request, (_current, next) => ({
      ...next,
      externalEpoch: "FREE",
      stage: "LAST_TERMINAL",
      claimantId: null,
      effectClass: null,
    }));
  }

  private bootstrapRecord(): void {
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      const at = now();
      const snapshot: ControlSnapshot = {
        missionId: this.options.missionId,
        mode: "ACTIVE",
        recordVersion: this.nextHighWater("recordVersion", 0),
        custodyEpoch: 0,
        effectEpoch: 0,
        fenceToken: this.nextHighWater("fenceToken", 0),
        schedulerState: "REFRESH_REQUIRED",
        externalEpoch: "FREE",
        stage: "UNINITIALIZED",
        claimantId: null,
        effectClass: null,
        updatedAt: at,
      };
      const reserved = this.appendAnchor("RESERVED", snapshot, null);
      this.insertControl(snapshot);
      this.insertEvent("BOOTSTRAP", "bootstrap", snapshot, snapshotDigest(snapshot));
      this.#db.exec("COMMIT");
      try {
        this.appendAnchor("COMMITTED", snapshot, snapshotDigest(snapshot));
      } catch (error) {
        throw new ControlPlaneError(
          "COMMIT_UNANCHORED",
          `Bootstrap committed without an anchor: ${String(error)}`,
        );
      }
      void reserved;
    } catch (error) {
      this.safeRollback();
      if (!(error instanceof ControlPlaneError && error.code === "COMMIT_UNANCHORED")) {
        const fallback: ControlSnapshot = {
          missionId: this.options.missionId,
          mode: "BOOTSTRAP",
          recordVersion: this.nextHighWater("recordVersion", 0),
          custodyEpoch: 0,
          effectEpoch: 0,
          fenceToken: this.nextHighWater("fenceToken", 0),
          schedulerState: "REFRESH_REQUIRED",
          externalEpoch: "FREE",
          stage: "UNINITIALIZED",
          claimantId: null,
          effectClass: null,
          updatedAt: now(),
        };
        this.appendAnchor("ABORTED", fallback, null, String(error));
      }
      throw error;
    }
  }

  private transition(
    eventKind: string,
    request: FencedRequest | ClaimRequest,
    mutate: (current: ControlSnapshot, next: ControlSnapshot) => ControlSnapshot,
  ): ControlSnapshot {
    this.#db.exec("BEGIN IMMEDIATE");
    let reservedSnapshot: ControlSnapshot | null = null;
    try {
      const current = this.readControl();
      const claim = eventKind === "CLAIM" ? (request as ClaimRequest) : null;
      const expectedVersion = request.expectedRecordVersion;
      const currentDigest = snapshotDigest(current);
      if (expectedVersion !== current.recordVersion) {
        this.appendAbortedReservation(
          current,
          `expected record ${expectedVersion}, saw ${current.recordVersion}`,
        );
        throw new ControlPlaneError(
          "STALE_RECORD_VERSION",
          "The control record changed before this transition",
        );
      }
      if (this.semanticKeyAlreadyUsed(request.semanticIdempotencyKey)) {
        this.appendAbortedReservation(current, "semantic idempotency key already consumed");
        throw new ControlPlaneError(
          "SEMANTIC_REPLAY",
          "The semantic transition was already consumed",
        );
      }
      if (claim !== null) {
        if (current.externalEpoch !== "FREE" || current.stage === "UNKNOWN_QUARANTINED") {
          this.appendAbortedReservation(current, "external epoch is not free");
          throw new ControlPlaneError(
            "EPOCH_NOT_FREE",
            "A program effect epoch is already active or quarantined",
          );
        }
      } else {
        const fenced = request as FencedRequest;
        if (current.externalEpoch !== "CLAIMED") {
          this.appendAbortedReservation(current, "epoch is not claimed");
          throw new ControlPlaneError(
            "EPOCH_NOT_FREE",
            "The claimed epoch is not available for this transition",
          );
        }
        if (fenced.fenceToken !== current.fenceToken) {
          this.appendAbortedReservation(current, "stale fence token");
          throw new ControlPlaneError("STALE_FENCE", "The transition fence token is stale");
        }
        if (fenced.claimantId !== current.claimantId) {
          this.appendAbortedReservation(current, "claimant mismatch");
          throw new ControlPlaneError(
            "CLAIMANT_MISMATCH",
            "Only the current claimant can transition an epoch",
          );
        }
      }
      const base: ControlSnapshot = {
        ...current,
        recordVersion: this.nextHighWater("recordVersion", current.recordVersion),
        fenceToken: this.nextHighWater("fenceToken", current.fenceToken),
        updatedAt: now(),
      };
      const next = mutate(current, base);
      reservedSnapshot = next;
      this.appendAnchor("RESERVED", next, null);
      if (claim?.beforeCommit !== undefined) claim.beforeCommit();
      const result = this.#db
        .prepare(
          "UPDATE control_record SET mode=?, record_version=?, custody_epoch=?, effect_epoch=?, fence_token=?, scheduler_state=?, external_epoch=?, stage=?, claimant_id=?, effect_class=?, updated_at=? WHERE singleton=1 AND record_version=?",
        )
        .run(
          next.mode,
          next.recordVersion,
          next.custodyEpoch,
          next.effectEpoch,
          next.fenceToken,
          next.schedulerState,
          next.externalEpoch,
          next.stage,
          next.claimantId,
          next.effectClass,
          next.updatedAt,
          current.recordVersion,
        );
      if (result.changes !== 1)
        throw new ControlPlaneError("STALE_RECORD_VERSION", "The control CAS did not win");
      this.insertEvent(eventKind, request.semanticIdempotencyKey, next, currentDigest);
      this.#db.exec("COMMIT");
      try {
        this.appendAnchor("COMMITTED", next, snapshotDigest(next));
      } catch (error) {
        throw new ControlPlaneError(
          "COMMIT_UNANCHORED",
          `Transition committed without an anchor: ${String(error)}`,
        );
      }
      return next;
    } catch (error) {
      this.safeRollback();
      if (
        reservedSnapshot !== null &&
        !(error instanceof ControlPlaneError && error.code === "COMMIT_UNANCHORED")
      ) {
        this.appendAnchor("ABORTED", reservedSnapshot, null, String(error));
      }
      throw error;
    }
  }

  private readControlOrNull(): ControlSnapshot | null {
    const row = this.#db.prepare("SELECT * FROM control_record WHERE singleton=1").get() as
      | ControlRow
      | undefined;
    if (row === undefined) return null;
    return Object.freeze({
      missionId: row.mission_id,
      mode: row.mode,
      recordVersion: row.record_version,
      custodyEpoch: row.custody_epoch,
      effectEpoch: row.effect_epoch,
      fenceToken: row.fence_token,
      schedulerState: row.scheduler_state,
      externalEpoch: row.external_epoch,
      stage: row.stage,
      claimantId: row.claimant_id,
      effectClass: row.effect_class,
      updatedAt: row.updated_at,
    });
  }

  private insertControl(snapshot: ControlSnapshot): void {
    this.#db
      .prepare("INSERT INTO control_record VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(
        snapshot.missionId,
        snapshot.mode,
        snapshot.recordVersion,
        snapshot.custodyEpoch,
        snapshot.effectEpoch,
        snapshot.fenceToken,
        snapshot.schedulerState,
        snapshot.externalEpoch,
        snapshot.stage,
        snapshot.claimantId,
        snapshot.effectClass,
        snapshot.updatedAt,
      );
  }

  private insertEvent(
    eventKind: string,
    semanticKey: string,
    snapshot: ControlSnapshot,
    payloadDigest: string,
  ): void {
    const eventId = sha256(
      `agng/program-effect-event/v1\n${this.options.missionId}\n${semanticKey}`,
    );
    this.#db
      .prepare("INSERT INTO control_events VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(
        eventId,
        semanticKey,
        eventKind,
        snapshot.recordVersion,
        snapshot.fenceToken,
        payloadDigest,
        now(),
      );
  }

  private semanticKeyAlreadyUsed(key: string): boolean {
    return (
      this.#db.prepare("SELECT 1 AS present FROM control_events WHERE semantic_key=?").get(key) !==
      undefined
    );
  }

  private appendAbortedReservation(current: ControlSnapshot, reason: string): void {
    const aborted = {
      ...current,
      recordVersion: this.nextHighWater("recordVersion", current.recordVersion),
      fenceToken: this.nextHighWater("fenceToken", current.fenceToken),
      updatedAt: now(),
    };
    this.appendAnchor("ABORTED", aborted, null, reason);
  }

  private nextHighWater(kind: "recordVersion" | "fenceToken", current: number): number {
    const records = parseAnchor(this.anchorPath);
    assertAnchorIntegrity(records);
    const anchored = Math.max(
      0,
      ...records.map((record) =>
        kind === "recordVersion" ? record.recordVersion : record.fenceToken,
      ),
    );
    return Math.max(current, anchored) + 1;
  }

  private appendAnchor(
    kind: AnchorRecord["kind"],
    snapshot: ControlSnapshot,
    controlDigest: string | null,
    reason: string | null = null,
  ): AnchorRecord {
    const existing = parseAnchor(this.anchorPath);
    assertAnchorIntegrity(existing);
    const preimage = {
      schema: "AGNG_PROGRAM_EFFECT_HIGH_WATER_V1" as const,
      sequence: existing.length + 1,
      kind,
      missionId: snapshot.missionId,
      recordVersion: snapshot.recordVersion,
      fenceToken: snapshot.fenceToken,
      effectEpoch: snapshot.effectEpoch,
      controlDigest,
      reason,
      at: now(),
    };
    const record: AnchorRecord = {
      ...preimage,
      digest: sha256(`agng/program-effect-anchor/v1\n${stableJson(preimage)}`),
    };
    const fd = openSync(this.anchorPath, "a", 0o600);
    try {
      writeSync(fd, `${stableJson(record)}\n`);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    chmodSync(this.anchorPath, 0o600);
    return record;
  }

  private assertRestorable(snapshot: ControlSnapshot): void {
    const records = parseAnchor(this.anchorPath);
    assertAnchorIntegrity(records);
    const committed = records.filter((record) => record.kind === "COMMITTED");
    const highest = committed.at(-1);
    if (
      highest === undefined ||
      highest.recordVersion !== snapshot.recordVersion ||
      highest.controlDigest !== snapshotDigest(snapshot)
    ) {
      throw new ControlPlaneError(
        "RESTORE_QUARANTINED",
        "The database is stale or does not match the independent anchor",
      );
    }
  }

  private safeRollback(): void {
    try {
      this.#db.exec("ROLLBACK");
    } catch {
      // The transaction may already have committed or rolled back. Never attempt an alternate store mutation.
    }
  }
}
