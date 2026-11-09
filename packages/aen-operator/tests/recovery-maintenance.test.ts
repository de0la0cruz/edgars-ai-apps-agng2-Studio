import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import { AenOperatorError } from "../src/errors.js";
import {
  consensusPublicKeyFingerprint,
  readSignerRecoveryMaintenance as readRecoveryMaintenance,
  readSignerJournal,
  type CompleteSignerRecoveryMaintenanceInput as CompleteRecoveryMaintenanceInput,
  type SignerLeaseHandle,
} from "../src/signer-lease.js";
import {
  SimulatedSignerCrash,
  createSignerLeaseTestDependencies,
  signerLeaseInternal,
} from "../src/signer-lease-test-seam.js";
import type {
  ConsensusPublicKeyFingerprint,
  SignerProcessIdentity,
  SignerRecoveryMaintenanceReceiptSet,
  SignerRegistryPolicy,
} from "../src/schemas.js";
import { createRuntimeFixture, type RuntimeFixture } from "./helpers.js";

let fixture: RuntimeFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

const OWNER = Object.freeze({
  hostId: "host-recovery-maintenance-test",
  pid: 81_001,
  processStartId: "process-recovery-maintenance-owner",
});
const RECOVERER = Object.freeze({
  hostId: OWNER.hostId,
  pid: 81_002,
  processStartId: "process-recovery-maintenance-recoverer",
});
const START_AT = new Date("2026-07-21T16:00:00.000Z");

function sha(label: string): string {
  return createHash("sha256").update(label, "utf8").digest("hex");
}

const RECEIPTS: SignerRecoveryMaintenanceReceiptSet = Object.freeze({
  backupReceiptSha256: sha("durable-backup-receipt"),
  restoreReceiptSha256: sha("durable-restore-receipt"),
  fencingReceiptSha256: sha("durable-fencing-receipt"),
  evidenceReceiptSha256: sha("durable-evidence-receipt"),
});

function policy(runtime: RuntimeFixture): SignerRegistryPolicy {
  return {
    ...runtime.policy,
    authorityRoot: runtime.authorityRoot,
    runtimeInstanceId: "aen-recovery-runtime-1",
    chainId: "agng-aen-devnet-1",
    genesisSha256: sha("recovery-maintenance-genesis"),
    fencingAuthorityPublicKeySha256: sha("recovery-maintenance-fencing-authority"),
    minimumSignerStaleMs: 1_000,
  };
}

function dependencies(
  now: Date,
  identity: SignerProcessIdentity,
  options: {
    readonly crashOnceAt?: Parameters<typeof createSignerLeaseTestDependencies>[0]["crashOnceAt"];
    readonly onCheckpoint?: Parameters<typeof createSignerLeaseTestDependencies>[0]["onCheckpoint"];
  } = {},
) {
  return createSignerLeaseTestDependencies({
    now,
    currentIdentity: identity,
    ...(options.crashOnceAt === undefined ? {} : { crashOnceAt: options.crashOnceAt }),
    ...(options.onCheckpoint === undefined ? {} : { onCheckpoint: options.onCheckpoint }),
  });
}

async function setup() {
  fixture = await createRuntimeFixture();
  const registryPolicy = policy(fixture);
  const fingerprint = consensusPublicKeyFingerprint(
    createHash("sha256").update("recovery-maintenance-consensus-key", "utf8").digest(),
  );
  const ownerDependencies = dependencies(START_AT, OWNER);
  await signerLeaseInternal.initializeSignerRegistryInternal(registryPolicy, ownerDependencies);
  const handle = await signerLeaseInternal.acquireSignerLeaseWithDependencies(
    { registryPolicy, fingerprint, owner: OWNER },
    ownerDependencies,
  );
  return { registryPolicy, fingerprint, handle, ownerDependencies };
}

function enterInput(handle: SignerLeaseHandle) {
  return {
    handle,
    maintenanceId: "maintenance-fence-0001",
    operationId: "recovery-maintenance-enter-0001",
    cleanStopReceiptSha256: sha("exact-clean-stop-receipt"),
    controllerCompletionReceiptSha256: sha("exact-controller-completion-receipt"),
  } as const;
}

function completionInput(
  registryPolicy: SignerRegistryPolicy,
  fingerprint: ConsensusPublicKeyFingerprint,
  active: Awaited<
    ReturnType<typeof signerLeaseInternal.enterSignerRecoveryMaintenanceWithDependencies>
  >,
  overrides: Partial<CompleteRecoveryMaintenanceInput> = {},
): CompleteRecoveryMaintenanceInput {
  return {
    registryPolicy,
    fingerprint,
    maintenanceId: active.maintenanceId,
    operationId: active.operationId,
    completionOperationId: "recovery-maintenance-complete-0001",
    owner: OWNER,
    cleanStopReceiptSha256: active.cleanStopReceiptSha256,
    controllerCompletionReceiptSha256: active.controllerCompletionReceiptSha256,
    expectedEnterJournalSequence: active.enterJournalSequence,
    expectedActiveRecordSha256: active.recordSha256,
    receipts: RECEIPTS,
    ...overrides,
  };
}

function runAcquisitionRacer(
  registryPolicy: SignerRegistryPolicy,
  fingerprint: ConsensusPublicKeyFingerprint,
): Promise<string> {
  const fixturePath = fileURLToPath(new URL("./fixtures/lease-racer.ts", import.meta.url));
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ["--import", "tsx", fixturePath, JSON.stringify(registryPolicy), fingerprint],
      {
        cwd: path.resolve(path.dirname(fixturePath), "../../../.."),
        env: { ...process.env, NODE_NO_WARNINGS: "1" },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.once("error", reject);
    child.once("close", (code) => {
      if (code !== 0) {
        reject(new Error(`maintenance acquisition racer exited ${code}: ${stderr}`));
        return;
      }
      resolve(stdout.trim());
    });
  });
}

function expectCode(code: string) {
  return (error: unknown): boolean => error instanceof AenOperatorError && error.code === code;
}

describe("atomic signer recovery-maintenance fence", () => {
  it("moves one live lease directly into ACTIVE authority-NONE maintenance and completes only with all four receipts", async () => {
    const { registryPolicy, fingerprint, handle, ownerDependencies } = await setup();
    const active = await signerLeaseInternal.enterSignerRecoveryMaintenanceWithDependencies(
      enterInput(handle),
      ownerDependencies,
    );

    expect(active).toMatchObject({
      status: "ACTIVE",
      authority: "NONE",
      priorLeaseId: handle.lease.leaseId,
      owner: OWNER,
      receipts: null,
      completedAt: null,
    });
    expect(await readRecoveryMaintenance(registryPolicy, fingerprint)).toEqual(active);
    expect(
      (await readSignerJournal(registryPolicy, fingerprint)).map((entry) => entry.action),
    ).toEqual(["ACQUIRED", "RECOVERY_MAINTENANCE_ENTERED"]);

    const contenders = await Promise.all(
      Array.from({ length: 6 }, () => runAcquisitionRacer(registryPolicy, fingerprint)),
    );
    expect(contenders).toEqual(Array(6).fill("AEN_SIGNER_TRANSITION_BUSY"));

    await expect(
      signerLeaseInternal.takeoverStaleSignerLeaseWithDependencies(
        {
          registryPolicy,
          fingerprint,
          expectedLeaseId: handle.lease.leaseId,
          expectedOperationId: "hostile-takeover-operation",
          expectedSuccessorLeaseId: "hostile-successor-lease",
          replacementOwner: OWNER,
          reason: "ACTIVE maintenance must reject stale takeover before fence validation",
          positiveFence: {
            relativePath: "fences/never-read.json",
            expectedArtifactSha256: sha("never-read"),
            authorityPublicKeyPem: "never read",
          },
        },
        dependencies(new Date(START_AT.getTime() + 60_000), OWNER),
      ),
    ).rejects.toSatisfy(expectCode("AEN_SIGNER_TRANSITION_BUSY"));

    const completeInput = completionInput(registryPolicy, fingerprint, active);
    await expect(
      signerLeaseInternal.completeSignerRecoveryMaintenanceWithDependencies(
        { ...completeInput, receipts: { ...RECEIPTS, evidenceReceiptSha256: "bad" } },
        ownerDependencies,
      ),
    ).rejects.toSatisfy(expectCode("AEN_OPERATOR_SCHEMA_INVALID"));
    expect((await readRecoveryMaintenance(registryPolicy, fingerprint))?.status).toBe("ACTIVE");

    const completed = await signerLeaseInternal.completeSignerRecoveryMaintenanceWithDependencies(
      completeInput,
      ownerDependencies,
    );
    expect(completed).toMatchObject({
      status: "COMPLETED",
      authority: "NONE",
      activatedRecordSha256: active.recordSha256,
      receipts: RECEIPTS,
    });
    expect(
      await signerLeaseInternal.completeSignerRecoveryMaintenanceWithDependencies(
        completeInput,
        ownerDependencies,
      ),
    ).toEqual(completed);
    expect(
      (await readSignerJournal(registryPolicy, fingerprint)).map((entry) => entry.action),
    ).toEqual(["ACQUIRED", "RECOVERY_MAINTENANCE_ENTERED", "RECOVERY_MAINTENANCE_COMPLETED"]);

    const reacquired = await signerLeaseInternal.acquireSignerLeaseWithDependencies(
      { registryPolicy, fingerprint, owner: OWNER },
      dependencies(new Date(START_AT.getTime() + 1_000), OWNER),
    );
    await signerLeaseInternal.releaseSignerLeaseWithDependencies(
      { handle: reacquired },
      dependencies(new Date(START_AT.getTime() + 2_000), OWNER),
    );
  });

  it("serializes conflicting completion races and rejects replayed digests or receipt sets", async () => {
    const { registryPolicy, fingerprint, handle, ownerDependencies } = await setup();
    const active = await signerLeaseInternal.enterSignerRecoveryMaintenanceWithDependencies(
      enterInput(handle),
      ownerDependencies,
    );
    const first = completionInput(registryPolicy, fingerprint, active);
    const second = completionInput(registryPolicy, fingerprint, active, {
      completionOperationId: "recovery-maintenance-complete-0002",
      receipts: { ...RECEIPTS, evidenceReceiptSha256: sha("conflicting-evidence-receipt") },
    });
    const results = await Promise.allSettled([
      signerLeaseInternal.completeSignerRecoveryMaintenanceWithDependencies(
        first,
        ownerDependencies,
      ),
      signerLeaseInternal.completeSignerRecoveryMaintenanceWithDependencies(
        second,
        ownerDependencies,
      ),
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
    const durable = await readRecoveryMaintenance(registryPolicy, fingerprint);
    expect(durable?.status).toBe("COMPLETED");

    const winningInput =
      durable?.status === "COMPLETED" &&
      durable.completionOperationId === first.completionOperationId
        ? first
        : second;
    const losingInput = winningInput === first ? second : first;
    await expect(
      signerLeaseInternal.completeSignerRecoveryMaintenanceWithDependencies(
        losingInput,
        ownerDependencies,
      ),
    ).rejects.toSatisfy(expectCode("AEN_SIGNER_TRANSITION_STATE_INVALID"));
    await expect(
      signerLeaseInternal.completeSignerRecoveryMaintenanceWithDependencies(
        { ...winningInput, expectedActiveRecordSha256: sha("replayed-active-record") },
        ownerDependencies,
      ),
    ).rejects.toSatisfy(expectCode("AEN_SIGNER_TRANSITION_STATE_INVALID"));
  });

  it("fails closed after an ACTIVE-fence crash and never timeout-deletes maintenance", async () => {
    const { registryPolicy, fingerprint, handle } = await setup();
    const enter = enterInput(handle);
    await expect(
      signerLeaseInternal.enterSignerRecoveryMaintenanceWithDependencies(
        enter,
        dependencies(START_AT, OWNER, { crashOnceAt: "AFTER_MAINTENANCE_FENCE_CREATE" }),
      ),
    ).rejects.toBeInstanceOf(SimulatedSignerCrash);

    const raw = JSON.parse(
      await readFile(
        path.join(registryPolicy.authorityRoot, "recovery-maintenance", `${fingerprint}.json`),
        "utf8",
      ),
    ) as { readonly status: string; readonly authority: string };
    expect(raw).toMatchObject({ status: "ACTIVE", authority: "NONE" });

    await expect(
      signerLeaseInternal.acquireSignerLeaseWithDependencies(
        { registryPolicy, fingerprint, owner: RECOVERER },
        dependencies(new Date(START_AT.getTime() + 365 * 24 * 60 * 60_000), RECOVERER),
      ),
    ).rejects.toSatisfy(expectCode("AEN_SIGNER_TRANSITION_BUSY"));

    await signerLeaseInternal.recoverStaleSignerTransitionWithDependencies(
      {
        registryPolicy,
        fingerprint,
        expectedOperationId: enter.operationId,
        recoveringOwner: RECOVERER,
        reason: "reconcile the exact crashed maintenance-entry WAL without removing its fence",
      },
      dependencies(new Date(START_AT.getTime() + 2_000), RECOVERER),
    );
    const active = await readRecoveryMaintenance(registryPolicy, fingerprint);
    expect(active).toMatchObject({ status: "ACTIVE", authority: "NONE", owner: OWNER });

    await expect(
      signerLeaseInternal.acquireSignerLeaseWithDependencies(
        { registryPolicy, fingerprint, owner: RECOVERER },
        dependencies(new Date(START_AT.getTime() + 10 * 365 * 24 * 60 * 60_000), RECOVERER),
      ),
    ).rejects.toSatisfy(expectCode("AEN_SIGNER_TRANSITION_BUSY"));
    await expect(
      signerLeaseInternal.completeSignerRecoveryMaintenanceWithDependencies(
        completionInput(registryPolicy, fingerprint, active!, { owner: RECOVERER }),
        dependencies(new Date(START_AT.getTime() + 3_000), RECOVERER),
      ),
    ).rejects.toSatisfy(expectCode("AEN_SIGNER_TRANSITION_STATE_INVALID"));
  });

  it("recovers an exact crash after durable completion replacement before journal commit", async () => {
    const { registryPolicy, fingerprint, handle, ownerDependencies } = await setup();
    const active = await signerLeaseInternal.enterSignerRecoveryMaintenanceWithDependencies(
      enterInput(handle),
      ownerDependencies,
    );
    const complete = completionInput(registryPolicy, fingerprint, active);
    await expect(
      signerLeaseInternal.completeSignerRecoveryMaintenanceWithDependencies(
        complete,
        dependencies(new Date(START_AT.getTime() + 1_000), OWNER, {
          crashOnceAt: "AFTER_MAINTENANCE_COMPLETION_REPLACE",
        }),
      ),
    ).rejects.toBeInstanceOf(SimulatedSignerCrash);

    await expect(
      signerLeaseInternal.acquireSignerLeaseWithDependencies(
        { registryPolicy, fingerprint, owner: RECOVERER },
        dependencies(new Date(START_AT.getTime() + 2_000), RECOVERER),
      ),
    ).rejects.toSatisfy(expectCode("AEN_SIGNER_TRANSITION_BUSY"));

    await signerLeaseInternal.recoverStaleSignerTransitionWithDependencies(
      {
        registryPolicy,
        fingerprint,
        expectedOperationId: complete.completionOperationId,
        recoveringOwner: RECOVERER,
        reason: "finish only the exact durable receipt-bound completion WAL",
      },
      dependencies(new Date(START_AT.getTime() + 3_000), RECOVERER),
    );
    const completed = await readRecoveryMaintenance(registryPolicy, fingerprint);
    expect(completed).toMatchObject({
      status: "COMPLETED",
      authority: "NONE",
      receipts: RECEIPTS,
    });
    expect(
      await signerLeaseInternal.completeSignerRecoveryMaintenanceWithDependencies(
        complete,
        dependencies(new Date(START_AT.getTime() + 3_500), RECOVERER),
      ),
    ).toEqual(completed);
    const reacquired = await signerLeaseInternal.acquireSignerLeaseWithDependencies(
      { registryPolicy, fingerprint, owner: RECOVERER },
      dependencies(new Date(START_AT.getTime() + 4_000), RECOVERER),
    );
    await signerLeaseInternal.releaseSignerLeaseWithDependencies(
      { handle: reacquired },
      dependencies(new Date(START_AT.getTime() + 5_000), RECOVERER),
    );
  });
});
