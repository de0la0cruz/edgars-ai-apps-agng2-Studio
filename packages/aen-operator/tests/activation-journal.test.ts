import { createHash } from "node:crypto";
import { link, mkdir, readFile, symlink, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  acquireActivationClaim,
  completeActivationClaim,
  consumeActivationNonce,
  initializeActivationJournal,
  inspectActivationJournal,
  operatorErrorCode,
  verifyConsumedActivationNonceAtPointOfUse,
  type ActivationJournalPolicy,
} from "../src/index.js";
import { createRuntimeFixture, type RuntimeFixture } from "./helpers.js";

const fixtures: RuntimeFixture[] = [];

afterEach(async () => {
  await Promise.all(fixtures.splice(0).map((fixture) => fixture.cleanup()));
});

async function setup(): Promise<{
  readonly fixture: RuntimeFixture;
  readonly lifecycleRoot: string;
  readonly policy: ActivationJournalPolicy;
}> {
  const fixture = await createRuntimeFixture();
  fixtures.push(fixture);
  const lifecycleRoot = path.join(fixture.container, "activation-lifecycle");
  return {
    fixture,
    lifecycleRoot,
    policy: {
      lifecycleRoot,
      nodeRuntimeRoot: fixture.policy.runtimeRoot,
      signerAuthorityRoot: fixture.authorityRoot,
      repositoryRoot: fixture.policy.repositoryRoot,
      synchronizedRoots: [],
      runtimeInstanceId: "runtime-d1a-test",
      chainId: "agng-aen-devnet-1",
      genesisSha256: "a".repeat(64),
      candidateIdentitySha256: "b".repeat(64),
      sourceCommit: "c".repeat(40),
      sourceTree: "d".repeat(40),
      binarySha256: "e".repeat(64),
    },
  };
}

const owner = Object.freeze({
  hostId: "owner-mac-test",
  pid: 4242,
  processStartId: "process-start-000001",
});

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function canonical(value: unknown): string {
  return `${JSON.stringify(value)}\n`;
}

function rehashJournal(records: Array<Record<string, unknown>>): string {
  let previousRecordSha256: string | null = null;
  return records
    .map((record) => {
      record.previousRecordSha256 = previousRecordSha256;
      const payload = { ...record };
      delete payload.recordSha256;
      const recordSha256 = sha256(JSON.stringify(payload));
      previousRecordSha256 = recordSha256;
      return JSON.stringify({ ...payload, recordSha256 });
    })
    .join("\n")
    .concat("\n");
}

function rehashActive(record: Record<string, unknown>): string {
  const payload = { ...record };
  delete payload.claimSha256;
  return canonical({ ...payload, claimSha256: sha256(JSON.stringify(payload)) });
}

describe("D1A activation lifecycle journal", () => {
  it("serializes claim, one-time nonce consumption, and completion without persisting capabilities", async () => {
    const { lifecycleRoot, policy } = await setup();
    const prepared = await acquireActivationClaim({
      policy,
      action: "START",
      operationId: "start-operation-1",
      owner,
    });
    expect(prepared.challenge).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect(prepared.nonce).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect(prepared.challenge).not.toBe(prepared.nonce);

    const before = await inspectActivationJournal(policy);
    expect(before.activeClaim?.phase).toBe("CHALLENGE_ISSUED");
    expect(before.records.map((record) => record.phase)).toEqual([
      "CLAIM_ACQUIRED",
      "CHALLENGE_ISSUED",
    ]);

    const consumed = await consumeActivationNonce(prepared);
    expect(await verifyConsumedActivationNonceAtPointOfUse(consumed)).toBe(consumed);
    const receipt = await completeActivationClaim(consumed, "b".repeat(64));
    expect(receipt).toMatchObject({
      status: "ACTIVATION_LIFECYCLE_CLAIM_COMPLETED_NON_AUTHORIZING",
      activationAuthority: "NONE",
    });

    const after = await inspectActivationJournal(policy);
    expect(after.activeClaim).toBeNull();
    expect(after.records.map((record) => record.phase)).toEqual([
      "CLAIM_ACQUIRED",
      "CHALLENGE_ISSUED",
      "NONCE_CONSUMED",
      "COMPLETED",
    ]);
    const durableBodies = await Promise.all([
      readFile(path.join(lifecycleRoot, "journal.jsonl"), "utf8"),
      readFile(path.join(lifecycleRoot, "consumed-nonces", `${prepared.nonceSha256}.json`), "utf8"),
      readFile(path.join(lifecycleRoot, "archive", `${receipt.claimId}.json`), "utf8"),
    ]);
    expect(durableBodies.join("\n")).not.toContain(prepared.challenge);
    expect(durableBodies.join("\n")).not.toContain(prepared.nonce);
  });

  it("issues deeply immutable capabilities and rejects structural bearer clones", async () => {
    const { policy } = await setup();
    const prepared = await acquireActivationClaim({
      policy,
      action: "START",
      operationId: "immutable-capability-operation",
      owner,
    });

    expect(Object.isFrozen(prepared)).toBe(true);
    expect(Object.isFrozen(prepared.policy)).toBe(true);
    expect(Object.isFrozen(prepared.policy.synchronizedRoots)).toBe(true);
    expect(Object.isFrozen(prepared.owner)).toBe(true);
    expect(Reflect.set(prepared.policy, "binarySha256", "0".repeat(64))).toBe(false);
    expect(Reflect.set(prepared.owner, "pid", owner.pid + 1)).toBe(false);
    expect(prepared.policy.binarySha256).toBe(policy.binarySha256);
    expect(prepared.owner.pid).toBe(owner.pid);

    const preparedClone = Object.freeze({ ...prepared });
    await expect(consumeActivationNonce(preparedClone)).rejects.toMatchObject({
      code: "AEN_ACTIVATION_HANDLE_MISMATCH",
    });

    const consumed = await consumeActivationNonce(prepared);
    expect(Object.isFrozen(consumed)).toBe(true);
    expect(Object.isFrozen(consumed.policy)).toBe(true);
    expect(Object.isFrozen(consumed.policy.synchronizedRoots)).toBe(true);
    expect(Object.isFrozen(consumed.owner)).toBe(true);

    const consumedClone = Object.freeze({ ...consumed });
    await expect(verifyConsumedActivationNonceAtPointOfUse(consumedClone)).rejects.toMatchObject({
      code: "AEN_ACTIVATION_HANDLE_MISMATCH",
    });
    await expect(completeActivationClaim(consumedClone, "1".repeat(64))).rejects.toMatchObject({
      code: "AEN_ACTIVATION_HANDLE_MISMATCH",
    });
    await expect(completeActivationClaim(consumed, "2".repeat(64))).resolves.toMatchObject({
      status: "ACTIVATION_LIFECYCLE_CLAIM_COMPLETED_NON_AUTHORIZING",
    });
  });

  it("admits exactly one of eight concurrent lifecycle claimants", async () => {
    const { policy } = await setup();
    await initializeActivationJournal(policy);
    const contenders = await Promise.allSettled(
      Array.from({ length: 8 }, (_, index) =>
        acquireActivationClaim({
          policy,
          action: "START",
          operationId: `race-operation-${index}`,
          owner: { ...owner, pid: 5000 + index },
        }),
      ),
    );
    const fulfilled = contenders.filter((entry) => entry.status === "fulfilled");
    const rejected = contenders.filter((entry) => entry.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(7);
    for (const entry of rejected) {
      if (entry.status === "rejected") {
        expect(operatorErrorCode(entry.reason)).toBe("AEN_ACTIVATION_CLAIM_BUSY");
      }
    }
    const inspection = await inspectActivationJournal(policy);
    expect(inspection.activeClaim?.phase).toBe("CHALLENGE_ISSUED");
  });

  it("retains an interrupted claim and refuses replay of a consumed nonce", async () => {
    const { policy } = await setup();
    const first = await acquireActivationClaim({
      policy,
      action: "RESTART",
      operationId: "restart-operation-1",
      owner,
    });
    await expect(
      acquireActivationClaim({
        policy,
        action: "STOP",
        operationId: "stop-operation-2",
        owner,
      }),
    ).rejects.toMatchObject({ code: "AEN_ACTIVATION_CLAIM_BUSY" });
    await consumeActivationNonce(first);
    await expect(consumeActivationNonce(first)).rejects.toMatchObject({
      code: "AEN_ACTIVATION_STATE_INVALID",
    });
  });

  it("admits exactly one concurrent nonce consumer", async () => {
    const { policy } = await setup();
    const prepared = await acquireActivationClaim({
      policy,
      action: "START",
      operationId: "concurrent-consume-operation",
      owner,
    });
    const contenders = await Promise.allSettled(
      Array.from({ length: 8 }, () => consumeActivationNonce(prepared)),
    );
    expect(contenders.filter((entry) => entry.status === "fulfilled")).toHaveLength(1);
    const rejected = contenders.filter((entry) => entry.status === "rejected");
    expect(rejected).toHaveLength(7);
    for (const entry of rejected) {
      if (entry.status === "rejected") {
        expect(["AEN_ACTIVATION_NONCE_ALREADY_CONSUMED", "AEN_ACTIVATION_STATE_INVALID"]).toContain(
          operatorErrorCode(entry.reason),
        );
      }
    }
    expect((await inspectActivationJournal(policy)).activeClaim?.phase).toBe("NONCE_CONSUMED");
  });

  it("rejects completed operation replay and action substitution", async () => {
    const { policy } = await setup();
    const operationId = "durable-idempotency-operation";
    const prepared = await acquireActivationClaim({ policy, action: "START", operationId, owner });
    const consumed = await consumeActivationNonce(prepared);
    await completeActivationClaim(consumed, "d".repeat(64));

    await expect(
      acquireActivationClaim({ policy, action: "START", operationId, owner }),
    ).rejects.toMatchObject({ code: "AEN_ACTIVATION_OPERATION_ALREADY_COMPLETED" });
    await expect(
      acquireActivationClaim({ policy, action: "STOP", operationId, owner }),
    ).rejects.toMatchObject({ code: "AEN_ACTIVATION_OPERATION_CONFLICT" });
  });

  it.each(["deleted", "hard-linked", "rehashed-substitution"] as const)(
    "rejects a %s consumed-nonce record at the point of use",
    async (tamper) => {
      const { lifecycleRoot, policy } = await setup();
      const prepared = await acquireActivationClaim({
        policy,
        action: "START",
        operationId: `consumed-record-${tamper}`,
        owner,
      });
      const consumed = await consumeActivationNonce(prepared);
      const consumedPath = path.join(
        lifecycleRoot,
        "consumed-nonces",
        `${prepared.nonceSha256}.json`,
      );
      if (tamper === "deleted") {
        await unlink(consumedPath);
      } else if (tamper === "hard-linked") {
        const victim = path.join(lifecycleRoot, "consumed-record-victim.json");
        await writeFile(victim, await readFile(consumedPath), { mode: 0o600 });
        await unlink(consumedPath);
        await link(victim, consumedPath);
      } else {
        const record = JSON.parse(await readFile(consumedPath, "utf8")) as Record<string, unknown>;
        record.operationId = "substituted-operation";
        const payload = { ...record };
        delete payload.recordSha256;
        await writeFile(
          consumedPath,
          canonical({ ...payload, recordSha256: sha256(JSON.stringify(payload)) }),
          { mode: 0o600 },
        );
      }
      await expect(verifyConsumedActivationNonceAtPointOfUse(consumed)).rejects.toMatchObject({
        code: "AEN_ACTIVATION_NONCE_RECORD_INVALID",
      });
      await expect(inspectActivationJournal(policy)).rejects.toMatchObject({
        code: "AEN_ACTIVATION_NONCE_RECORD_INVALID",
      });
    },
  );

  it("fails closed when the active claim is substituted after acquisition", async () => {
    const { lifecycleRoot, policy } = await setup();
    await acquireActivationClaim({
      policy,
      action: "BACKUP",
      operationId: "backup-operation-1",
      owner,
    });
    const activePath = path.join(lifecycleRoot, "claims", "active.json");
    const original = await readFile(activePath, "utf8");
    await writeFile(activePath, original.replace("CHALLENGE_ISSUED", "NONCE_CONSUMED"), {
      mode: 0o600,
    });
    await expect(inspectActivationJournal(policy)).rejects.toMatchObject({
      code: "AEN_ACTIVATION_CLAIM_INVALID",
    });
  });

  it("rejects symlink and hard-link occupation instead of replacing a claim", async () => {
    for (const kind of ["symlink", "hardlink"] as const) {
      const { lifecycleRoot, policy } = await setup();
      await initializeActivationJournal(policy);
      const victim = path.join(lifecycleRoot, `victim-${kind}.json`);
      await writeFile(victim, "{}\n", { mode: 0o600 });
      const active = path.join(lifecycleRoot, "claims", "active.json");
      if (kind === "symlink") {
        await symlink(victim, active);
      } else {
        await link(victim, active);
      }
      await expect(
        acquireActivationClaim({
          policy,
          action: "INIT",
          operationId: `occupied-${kind}`,
          owner,
        }),
      ).rejects.toMatchObject({ code: "AEN_ACTIVATION_CLAIM_BUSY" });
    }
  });

  it("rejects lifecycle roots that overlap state, signer authority, or source", async () => {
    const { fixture, policy } = await setup();
    await expect(
      initializeActivationJournal({ ...policy, lifecycleRoot: fixture.policy.runtimeRoot }),
    ).rejects.toMatchObject({ code: "AEN_ACTIVATION_ROOT_OVERLAP" });
  });

  it("rejects a mutated hash chain and never treats PID evidence as authority", async () => {
    const { lifecycleRoot, policy } = await setup();
    const prepared = await acquireActivationClaim({
      policy,
      action: "RESET",
      operationId: "reset-operation-1",
      owner,
    });
    const consumed = await consumeActivationNonce(prepared);
    await completeActivationClaim(consumed, "c".repeat(64));
    const journalPath = path.join(lifecycleRoot, "journal.jsonl");
    const journal = await readFile(journalPath, "utf8");
    await writeFile(journalPath, journal.replace("owner-mac-test", "owner-mac-evil"), {
      mode: 0o600,
    });
    await expect(inspectActivationJournal(policy)).rejects.toMatchObject({
      code: "AEN_ACTIVATION_JOURNAL_INVALID",
    });
  });

  it("rejects a canonically rehashed semantic substitution in the journal tail", async () => {
    const { lifecycleRoot, policy } = await setup();
    await acquireActivationClaim({
      policy,
      action: "RESET",
      operationId: "rehash-journal-operation",
      owner,
    });
    const journalPath = path.join(lifecycleRoot, "journal.jsonl");
    const records = (await readFile(journalPath, "utf8"))
      .trimEnd()
      .split("\n")
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    records.at(-1)!.challengeSha256 = "f".repeat(64);
    await writeFile(journalPath, rehashJournal(records), { mode: 0o600 });
    await expect(inspectActivationJournal(policy)).rejects.toMatchObject({
      code: "AEN_ACTIVATION_STATE_INVALID",
    });
  });

  it("rejects a canonically rehashed candidate/source/binary substitution", async () => {
    const { lifecycleRoot, policy } = await setup();
    await acquireActivationClaim({
      policy,
      action: "START",
      operationId: "rehash-release-binding-operation",
      owner,
    });
    const journalPath = path.join(lifecycleRoot, "journal.jsonl");
    const records = (await readFile(journalPath, "utf8"))
      .trimEnd()
      .split("\n")
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    for (const record of records) {
      record.candidateIdentitySha256 = "1".repeat(64);
      record.sourceCommit = "2".repeat(40);
      record.sourceTree = "3".repeat(40);
      record.binarySha256 = "4".repeat(64);
    }
    await writeFile(journalPath, rehashJournal(records), { mode: 0o600 });

    const activePath = path.join(lifecycleRoot, "claims", "active.json");
    const active = JSON.parse(await readFile(activePath, "utf8")) as Record<string, unknown>;
    active.candidateIdentitySha256 = "1".repeat(64);
    active.sourceCommit = "2".repeat(40);
    active.sourceTree = "3".repeat(40);
    active.binarySha256 = "4".repeat(64);
    await writeFile(activePath, rehashActive(active), { mode: 0o600 });

    await expect(inspectActivationJournal(policy)).rejects.toMatchObject({
      code: "AEN_ACTIVATION_JOURNAL_INVALID",
    });
  });

  it("rejects a canonically rehashed action or owner substitution in the active claim", async () => {
    const { lifecycleRoot, policy } = await setup();
    await acquireActivationClaim({
      policy,
      action: "BACKUP",
      operationId: "rehash-active-operation",
      owner,
    });
    const activePath = path.join(lifecycleRoot, "claims", "active.json");
    const active = JSON.parse(await readFile(activePath, "utf8")) as Record<string, unknown>;
    active.action = "RESTORE";
    active.owner = { ...owner, pid: owner.pid + 1 };
    await writeFile(activePath, rehashActive(active), { mode: 0o600 });
    await expect(inspectActivationJournal(policy)).rejects.toMatchObject({
      code: "AEN_ACTIVATION_STATE_INVALID",
    });
  });

  it("initializes only private lifecycle directories", async () => {
    const { lifecycleRoot, policy } = await setup();
    await mkdir(lifecycleRoot, { mode: 0o700 });
    await initializeActivationJournal(policy);
    await expect(readFile(path.join(lifecycleRoot, "claims", "active.json"))).rejects.toMatchObject(
      {
        code: "ENOENT",
      },
    );
  });
});
