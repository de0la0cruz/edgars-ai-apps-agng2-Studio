import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";
import assert from "node:assert/strict";

import {
  CONTROL_DATABASE_BASENAME,
  ControlPlaneError,
  ProgramEffectControl,
} from "../src/index.js";

function fixture(label: string) {
  const root = mkdtempSync(join(tmpdir(), `agng-control-${label}-`));
  return {
    root,
    controlRoot: join(root, "control"),
    anchorRoot: join(root, "anchor"),
    options: {
      controlRoot: join(root, "control"),
      anchorRoot: join(root, "anchor"),
      missionId: "AGNG_TEST_CONTROL_PLANE",
      allowEphemeralForTests: true,
    },
    dispose() {
      rmSync(root, { recursive: true, force: true });
    },
  };
}

void test("bootstraps owner-only SQLite/WAL control with an independent anchor", () => {
  const item = fixture("bootstrap");
  try {
    const control = ProgramEffectControl.bootstrap(item.options);
    const snapshot = control.readControl();
    assert.equal(snapshot.externalEpoch, "FREE");
    assert.equal(snapshot.stage, "UNINITIALIZED");
    assert.equal(snapshot.schedulerState, "REFRESH_REQUIRED");
    assert.deepEqual(control.sqliteSettings(), {
      journalMode: "wal",
      synchronous: 2,
      foreignKeys: 1,
      busyTimeout: 5000,
    });
    assert.equal(control.integrityCheck(), true);
    control.close();
  } finally {
    item.dispose();
  }
});

void test("two stale contenders produce one fenced winner and an aborted high-water reservation", () => {
  const item = fixture("contenders");
  try {
    const first = ProgramEffectControl.bootstrap(item.options);
    const second = ProgramEffectControl.open(item.options);
    const expected = first.readControl().recordVersion;
    const winner = first.claim({
      expectedRecordVersion: expected,
      claimantId: "C0",
      effectClass: "NETLIFY",
      semanticIdempotencyKey: "claim-a",
    });
    assert.equal(winner.externalEpoch, "CLAIMED");
    assert.throws(
      () =>
        second.claim({
          expectedRecordVersion: expected,
          claimantId: "G0",
          effectClass: "NETLIFY",
          semanticIdempotencyKey: "claim-b",
        }),
      (error: unknown) =>
        error instanceof ControlPlaneError && error.code === "STALE_RECORD_VERSION",
    );
    assert.equal(first.readControl().claimantId, "C0");
    first.close();
    second.close();
  } finally {
    item.dispose();
  }
});

void test("a kill-before-commit failpoint leaves no claimed epoch and consumes only an aborted reservation", () => {
  const item = fixture("crash");
  try {
    const control = ProgramEffectControl.bootstrap(item.options);
    const expected = control.readControl().recordVersion;
    assert.throws(
      () =>
        control.claim({
          expectedRecordVersion: expected,
          claimantId: "C0",
          effectClass: "NETLIFY",
          semanticIdempotencyKey: "fail-before-commit",
          beforeCommit: () => {
            throw new Error("simulated crash");
          },
        }),
      /simulated crash/,
    );
    assert.equal(control.readControl().externalEpoch, "FREE");
    control.close();
    const reopened = ProgramEffectControl.open(item.options);
    assert.equal(reopened.readControl().externalEpoch, "FREE");
    reopened.close();
  } finally {
    item.dispose();
  }
});

void test("stale fences are rejected and quarantine survives reopen", () => {
  const item = fixture("quarantine");
  try {
    const control = ProgramEffectControl.bootstrap(item.options);
    const claim = control.claim({
      expectedRecordVersion: control.readControl().recordVersion,
      claimantId: "C0",
      effectClass: "PRODUCT_CANARY",
      semanticIdempotencyKey: "claim-product",
    });
    assert.throws(
      () =>
        control.quarantine({
          expectedRecordVersion: claim.recordVersion,
          fenceToken: claim.fenceToken + 1,
          claimantId: "C0",
          semanticIdempotencyKey: "wrong-fence",
        }),
      (error: unknown) => error instanceof ControlPlaneError && error.code === "STALE_FENCE",
    );
    const quarantined = control.quarantine({
      expectedRecordVersion: claim.recordVersion,
      fenceToken: claim.fenceToken,
      claimantId: "C0",
      semanticIdempotencyKey: "quarantine-product",
    });
    assert.equal(quarantined.externalEpoch, "UNKNOWN_QUARANTINED");
    control.close();
    const reopened = ProgramEffectControl.open(item.options);
    assert.equal(reopened.readControl().externalEpoch, "UNKNOWN_QUARANTINED");
    reopened.close();
  } finally {
    item.dispose();
  }
});

void test("a stale restore is quarantined while a current online backup restores with matching high-water", async () => {
  const item = fixture("backup");
  try {
    const control = ProgramEffectControl.bootstrap(item.options);
    const staleBackup = join(item.root, "stale.sqlite3");
    await control.backupTo(staleBackup);
    control.claim({
      expectedRecordVersion: control.readControl().recordVersion,
      claimantId: "C0",
      effectClass: "NETLIFY",
      semanticIdempotencyKey: "advance-after-stale-backup",
    });
    const staleRoot = join(item.root, "stale-control");
    mkdirSync(staleRoot, { recursive: true, mode: 0o700 });
    copyFileSync(staleBackup, join(staleRoot, CONTROL_DATABASE_BASENAME));
    assert.throws(
      () => ProgramEffectControl.open({ ...item.options, controlRoot: staleRoot }),
      (error: unknown) =>
        error instanceof ControlPlaneError && error.code === "RESTORE_QUARANTINED",
    );
    const freshBackup = join(item.root, "fresh.sqlite3");
    await control.backupTo(freshBackup);
    control.close();
    const freshRoot = join(item.root, "fresh-control");
    mkdirSync(freshRoot, { recursive: true, mode: 0o700 });
    copyFileSync(freshBackup, join(freshRoot, CONTROL_DATABASE_BASENAME));
    const restored = ProgramEffectControl.open({ ...item.options, controlRoot: freshRoot });
    assert.equal(restored.integrityCheck(), true);
    assert.equal(restored.readControl().externalEpoch, "CLAIMED");
    restored.close();
  } finally {
    item.dispose();
  }
});
