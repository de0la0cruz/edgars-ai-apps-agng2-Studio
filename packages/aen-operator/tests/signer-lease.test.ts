import {
  createHash,
  generateKeyPairSync,
  randomBytes,
  randomUUID,
  sign,
  type KeyObject,
} from "node:crypto";
import { spawn } from "node:child_process";
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import {
  AenOperatorError,
  SIGNER_REGISTRY_FD_SUPERVISOR_REQUIRED,
  STALE_RECOVERY_CLAIM_MANUAL_RECOVERY_REQUIRED,
  acquireSignerLease,
  consensusPublicKeyFingerprint,
  currentProcessIdentity,
  initializeSignerRegistry,
  inspectSignerLeaseHeld,
  positiveFenceSigningBytes,
  readSignerJournal,
  readSignerRegistryIdentity,
  releaseSignerLease,
  signerAuthorityDone,
  takeoverStaleSignerLease,
  withSignerAuthority,
  type ConsensusPublicKeyFingerprint,
  type SignerLease,
  type SignerLeaseHandle,
  type SignerPositiveFencePayload,
  type SignerProcessIdentity,
  type SignerRegistryPolicy,
} from "../src/index.js";
import {
  SimulatedSignerCrash,
  createSignerLeaseTestDependencies,
  signerLeaseInternal,
} from "../src/signer-lease-test-seam.js";
import { createRuntimeFixture, type RuntimeFixture } from "./helpers.js";

let fixture: RuntimeFixture | undefined;
const TEST_HOST_ID = currentProcessIdentity().hostId;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

function expectCode(code: string) {
  return (error: unknown): boolean => error instanceof AenOperatorError && error.code === code;
}

function owner(pid: number, processStartId: string): SignerProcessIdentity {
  return { hostId: TEST_HOST_ID, pid, processStartId };
}

function authorityFingerprint(publicKey: KeyObject): string {
  return createHash("sha256")
    .update(publicKey.export({ type: "spki", format: "der" }))
    .digest("hex");
}

function testConsensusPublicKey(label: string): Buffer {
  return createHash("sha256").update(label, "utf8").digest();
}

function activeRecoveryClaimBytes(input: {
  registry: Awaited<ReturnType<typeof readSignerRegistryIdentity>>;
  fingerprint: ConsensusPublicKeyFingerprint;
  operationId: string;
  owner: SignerProcessIdentity;
  claimedAt: string;
}): Buffer {
  const payload = {
    version: 2 as const,
    registryId: input.registry.registryId,
    runtimeInstanceId: input.registry.runtimeInstanceId,
    chainId: input.registry.chainId,
    genesisSha256: input.registry.genesisSha256,
    claimId: "hostile-orphaned-claim",
    operationId: input.operationId,
    fingerprint: input.fingerprint,
    owner: input.owner,
    reason: "the original recovery process exited without cleanup",
    claimedAt: input.claimedAt,
    status: "ACTIVE" as const,
    completedAt: null,
  };
  const recordSha256 = createHash("sha256").update(JSON.stringify(payload)).digest("hex");
  return Buffer.from(`${JSON.stringify({ ...payload, recordSha256 })}\n`, "utf8");
}

function registryPolicy(
  runtime: RuntimeFixture,
  fencingAuthorityPublicKeySha256 = "f".repeat(64),
): SignerRegistryPolicy {
  return {
    ...runtime.policy,
    authorityRoot: runtime.authorityRoot,
    runtimeInstanceId: "aen-runtime-test-1",
    chainId: "aen-devnet-1",
    genesisSha256: "a".repeat(64),
    fencingAuthorityPublicKeySha256,
    minimumSignerStaleMs: 1_000,
  };
}

async function installPositiveFence(input: {
  policy: SignerRegistryPolicy;
  fingerprint: ConsensusPublicKeyFingerprint;
  priorLeaseId: string;
  operationId: string;
  successorLeaseId: string;
  replacementOwner: SignerProcessIdentity;
  issuedAt: string;
  expiresAt: string;
  publicKey: KeyObject;
  privateKey: KeyObject;
}) {
  const registry = await readSignerRegistryIdentity(input.policy);
  const authorityDer = input.publicKey.export({ type: "spki", format: "der" });
  const payload: SignerPositiveFencePayload = {
    version: 2,
    purpose: "STALE_SIGNER_LEASE_TAKEOVER",
    registryId: registry.registryId,
    runtimeInstanceId: registry.runtimeInstanceId,
    chainId: registry.chainId,
    genesisSha256: registry.genesisSha256,
    fenceId: `fence-${input.operationId}`,
    operationId: input.operationId,
    fingerprint: input.fingerprint,
    priorLeaseId: input.priorLeaseId,
    successorLeaseId: input.successorLeaseId,
    replacementOwner: input.replacementOwner,
    authorityPublicKeySha256: createHash("sha256").update(authorityDer).digest("hex"),
    issuedAt: input.issuedAt,
    expiresAt: input.expiresAt,
    nonce: randomBytes(32).toString("base64url"),
  };
  const artifact = {
    ...payload,
    signatureBase64: sign(null, positiveFenceSigningBytes(payload), input.privateKey).toString(
      "base64",
    ),
  };
  const directory = path.join(input.policy.authorityRoot, "fences", input.fingerprint);
  await mkdir(directory, { mode: 0o700 });
  const relativePath = path.join("fences", input.fingerprint, `${payload.fenceId}.json`);
  const content = Buffer.from(`${JSON.stringify(artifact)}\n`, "utf8");
  await writeFile(path.join(input.policy.authorityRoot, relativePath), content, { mode: 0o600 });
  return {
    relativePath,
    expectedArtifactSha256: createHash("sha256").update(content).digest("hex"),
    authorityPublicKeyPem: input.publicKey.export({ type: "spki", format: "pem" }).toString(),
  };
}

function runRacer(
  policy: SignerRegistryPolicy,
  fingerprint: ConsensusPublicKeyFingerprint,
  details = false,
): Promise<string> {
  const fixturePath = fileURLToPath(new URL("./fixtures/lease-racer.ts", import.meta.url));
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [
        "--import",
        "tsx",
        fixturePath,
        JSON.stringify(policy),
        fingerprint,
        ...(details ? ["details"] : []),
      ],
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
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`lease racer exited ${code}: ${stderr}`));
        return;
      }
      resolve(stdout.trim());
    });
  });
}

async function acquireInExitedChild(
  policy: SignerRegistryPolicy,
  fingerprint: ConsensusPublicKeyFingerprint,
): Promise<SignerLease> {
  return JSON.parse(await runRacer(policy, fingerprint, true)) as SignerLease;
}

describe("global validator signer authority", () => {
  it("matches the canonical Go consensus-key fingerprint vector", () => {
    const key = Buffer.from(Array.from({ length: 32 }, (_, index) => index));
    expect(consensusPublicKeyFingerprint(key)).toBe(
      "350e9e2a65ad19000f7968502df2e108ec2b12c76c96ec725d70d1b05d3daffe",
    );
    expect(() => consensusPublicKeyFingerprint(key.subarray(0, 31))).toThrowError(
      expect.objectContaining({ code: "AEN_OPERATOR_SCHEMA_INVALID" }),
    );
  });

  it("pins signer staleness policy and derives host identity without caller input", async () => {
    fixture = await createRuntimeFixture();
    const policy = { ...registryPolicy(fixture), minimumSignerStaleMs: 60_000 };
    const registry = await initializeSignerRegistry(policy);
    expect(registry.minimumSignerStaleMs).toBe(60_000);
    await expect(
      readSignerRegistryIdentity({ ...policy, minimumSignerStaleMs: 1_000 }),
    ).rejects.toSatisfy(expectCode("AEN_SIGNER_POLICY_MISMATCH"));

    const trustedIdentity = currentProcessIdentity();
    expect(trustedIdentity.processStartId).toMatch(/^process-[a-f0-9]{64}$/u);
    expect(currentProcessIdentity()).toEqual(trustedIdentity);
    expect(SIGNER_REGISTRY_FD_SUPERVISOR_REQUIRED).toContain("inherited FD3/FD4/FD6 v2");
    const ignoredCallerIdentity = (
      currentProcessIdentity as unknown as (untrustedHostId: string) => SignerProcessIdentity
    )("forged-host-id");
    expect(ignoredCallerIdentity.hostId).toBe(trustedIdentity.hostId);
    expect(ignoredCallerIdentity.hostId).not.toBe("forged-host-id");
    const fingerprint = consensusPublicKeyFingerprint(testConsensusPublicKey("trusted-host-key"));
    await expect(
      acquireSignerLease({
        registryPolicy: policy,
        fingerprint,
        owner: { ...trustedIdentity, hostId: "forged-host-id" },
      }),
    ).rejects.toSatisfy(expectCode("AEN_SIGNER_LEASE_IDENTITY_MISMATCH"));
  });

  it("keeps signer authority outside state-backup scope and chains acquisition/release evidence", async () => {
    fixture = await createRuntimeFixture();
    const policy = registryPolicy(fixture);
    const registry = await initializeSignerRegistry(policy);
    expect(registry.backupDisposition).toBe("SIGNER_AUTHORITY_EXCLUDED_FROM_STATE_BACKUP");
    const fingerprint = consensusPublicKeyFingerprint(
      testConsensusPublicKey("validator-public-key"),
    );
    const handle = await acquireSignerLease({
      registryPolicy: policy,
      fingerprint,
      owner: currentProcessIdentity(),
    });
    await expect(inspectSignerLeaseHeld(handle)).resolves.toBeUndefined();
    await releaseSignerLease({ handle });
    const journal = await readSignerJournal(policy, fingerprint);
    expect(journal.map((entry) => entry.action)).toEqual(["ACQUIRED", "RELEASED"]);
    expect(journal[1]?.previousEntrySha256).toBe(journal[0]?.entrySha256);
    expect(journal.map((entry) => entry.sequence)).toEqual([1, 2]);
  });

  it("issues one deeply immutable local signer capability and rejects structural clones", async () => {
    fixture = await createRuntimeFixture();
    const policy = registryPolicy(fixture);
    await initializeSignerRegistry(policy);
    const fingerprint = consensusPublicKeyFingerprint(
      testConsensusPublicKey("immutable-local-capability-key"),
    );
    const handle = await acquireSignerLease({
      registryPolicy: policy,
      fingerprint,
      owner: currentProcessIdentity(),
    });

    expect(Object.isFrozen(handle)).toBe(true);
    expect(Object.isFrozen(handle.registryPolicy)).toBe(true);
    expect(Object.isFrozen(handle.registryPolicy.synchronizedRoots)).toBe(true);
    expect(Object.isFrozen(handle.lease)).toBe(true);
    expect(Object.isFrozen(handle.lease.owner)).toBe(true);
    expect(Reflect.set(handle.lease.owner, "pid", handle.lease.owner.pid + 1)).toBe(false);
    expect(Reflect.set(handle.registryPolicy, "chainId", "forged-chain")).toBe(false);

    const structuralClone = Object.freeze({
      registryPolicy: Object.freeze({
        ...handle.registryPolicy,
        synchronizedRoots: Object.freeze([...handle.registryPolicy.synchronizedRoots]),
      }),
      lease: Object.freeze({
        ...handle.lease,
        owner: Object.freeze({ ...handle.lease.owner }),
      }),
    }) as unknown as SignerLeaseHandle;
    let callbackCount = 0;
    await expect(inspectSignerLeaseHeld(structuralClone)).rejects.toSatisfy(
      expectCode("AEN_SIGNER_HANDLE_UNREGISTERED"),
    );
    await expect(
      withSignerAuthority(structuralClone, () => {
        callbackCount += 1;
      }),
    ).rejects.toSatisfy(expectCode("AEN_SIGNER_HANDLE_UNREGISTERED"));
    expect(callbackCount).toBe(0);

    await expect(inspectSignerLeaseHeld(handle)).resolves.toBeUndefined();
    await releaseSignerLease({ handle });
  });

  it("linearizes revocation after an in-flight callback and before later signing", async () => {
    fixture = await createRuntimeFixture();
    const policy = registryPolicy(fixture);
    await initializeSignerRegistry(policy);
    const fingerprint = consensusPublicKeyFingerprint(
      testConsensusPublicKey("linearized-public-key"),
    );
    const handle = await acquireSignerLease({
      registryPolicy: policy,
      fingerprint,
      owner: currentProcessIdentity(),
    });

    let markStarted: () => void = () => undefined;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    let unblock: () => void = () => undefined;
    const blocked = new Promise<void>((resolve) => {
      unblock = resolve;
    });
    const signing = withSignerAuthority(handle, async (signal) => {
      expect(signal.aborted).toBe(false);
      markStarted();
      await blocked;
      expect(signal.aborted).toBe(true);
    });
    await started;
    let released = false;
    const releasing = releaseSignerLease({ handle }).then(() => {
      released = true;
    });
    await signerAuthorityDone(handle);
    expect(released).toBe(false);
    unblock();
    await signing;
    await releasing;
    await expect(withSignerAuthority(handle, () => undefined)).rejects.toSatisfy(
      expectCode("AEN_SIGNER_AUTHORITY_REVOKED"),
    );
  });

  it("allows exactly one acquisition winner across concurrent processes", async () => {
    fixture = await createRuntimeFixture();
    const policy = registryPolicy(fixture);
    await initializeSignerRegistry(policy);
    const fingerprint = consensusPublicKeyFingerprint(testConsensusPublicKey("race-public-key"));
    const results = await Promise.all(
      Array.from({ length: 8 }, () => runRacer(policy, fingerprint)),
    );
    expect(results.filter((result) => result === "ACQUIRED")).toHaveLength(1);
    expect(
      results.every((result) =>
        [
          "ACQUIRED",
          "AEN_RUNTIME_FILE_RACE_DETECTED",
          "AEN_RUNTIME_PATH_SPECIAL",
          "AEN_SIGNER_LEASE_ACTIVE",
          "AEN_SIGNER_TRANSITION_BUSY",
        ].includes(result),
      ),
      JSON.stringify(results),
    ).toBe(true);
  }, 30_000);

  it("serializes concurrent transition recovery and persists the winning actor and reason", async () => {
    fixture = await createRuntimeFixture();
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const policy = registryPolicy(fixture, authorityFingerprint(publicKey));
    await initializeSignerRegistry(policy);
    const fingerprint = consensusPublicKeyFingerprint(testConsensusPublicKey("recovery-race-key"));
    const stale = await acquireInExitedChild(policy, fingerprint);
    const acquiredAt = Date.parse(stale.acquiredAt);
    const takeoverNow = new Date(acquiredAt + 10 * 60_000);
    const recoveryNow = new Date(acquiredAt + 20 * 60_000);
    const operationId = randomUUID();
    const successorLeaseId = randomUUID();
    const replacementOwner = owner(70_001, "takeover-owner");
    const positiveFence = await installPositiveFence({
      policy,
      fingerprint,
      priorLeaseId: stale.leaseId,
      operationId,
      successorLeaseId,
      replacementOwner,
      issuedAt: new Date(acquiredAt + 9 * 60_000).toISOString(),
      expiresAt: new Date(acquiredAt + 30 * 60_000).toISOString(),
      publicKey,
      privateKey,
    });
    await expect(
      signerLeaseInternal.takeoverStaleSignerLeaseWithDependencies(
        {
          registryPolicy: policy,
          fingerprint,
          expectedLeaseId: stale.leaseId,
          expectedOperationId: operationId,
          expectedSuccessorLeaseId: successorLeaseId,
          replacementOwner,
          reason: "create one durable recovery race fixture",
          positiveFence,
        },
        createSignerLeaseTestDependencies({
          now: takeoverNow,
          currentIdentity: replacementOwner,
          crashOnceAt: "AFTER_INTENT",
        }),
      ),
    ).rejects.toBeInstanceOf(SimulatedSignerCrash);

    const firstRecoveryOwner = owner(70_002, "recovery-winner");
    const secondRecoveryOwner = owner(70_003, "recovery-contender");
    let markFirstInsideTransition: () => void = () => undefined;
    const firstInsideTransition = new Promise<void>((resolve) => {
      markFirstInsideTransition = resolve;
    });
    let unblockFirst: () => void = () => undefined;
    const firstBlocked = new Promise<void>((resolve) => {
      unblockFirst = resolve;
    });
    const firstReason = "first recovery owns the durable operation-scoped claim";
    const firstRecovery = signerLeaseInternal.recoverStaleSignerTransitionWithDependencies(
      {
        registryPolicy: policy,
        fingerprint,
        expectedOperationId: operationId,
        recoveringOwner: firstRecoveryOwner,
        reason: firstReason,
      },
      createSignerLeaseTestDependencies({
        now: recoveryNow,
        currentIdentity: firstRecoveryOwner,
        onCheckpoint: async (checkpoint) => {
          if (checkpoint === "AFTER_FENCE_COPY") {
            markFirstInsideTransition();
            await firstBlocked;
          }
        },
      }),
    );
    await firstInsideTransition;
    await expect(
      signerLeaseInternal.recoverStaleSignerTransitionWithDependencies(
        {
          registryPolicy: policy,
          fingerprint,
          expectedOperationId: operationId,
          recoveringOwner: secondRecoveryOwner,
          reason: "must not overlap the first recovery",
        },
        createSignerLeaseTestDependencies({
          now: recoveryNow,
          currentIdentity: secondRecoveryOwner,
          aliveProcesses: [firstRecoveryOwner],
        }),
      ),
    ).rejects.toSatisfy(expectCode("AEN_SIGNER_RECOVERY_CLAIM_BUSY"));
    unblockFirst();
    await firstRecovery;

    const recoveryClaim = JSON.parse(
      await readFile(
        path.join(policy.authorityRoot, "recovery-claims", fingerprint, `${operationId}.json`),
        "utf8",
      ),
    ) as Record<string, unknown>;
    expect(recoveryClaim).toMatchObject({
      status: "COMPLETED",
      operationId,
      fingerprint,
      owner: firstRecoveryOwner,
      reason: firstReason,
    });
    const journal = await readSignerJournal(policy, fingerprint);
    expect(journal.filter((entry) => entry.operationId === operationId)).toHaveLength(1);
    await expect(
      signerLeaseInternal.recoverStaleSignerTransitionWithDependencies(
        {
          registryPolicy: policy,
          fingerprint,
          expectedOperationId: operationId,
          recoveringOwner: secondRecoveryOwner,
          reason: "idempotent observation of completed recovery",
        },
        createSignerLeaseTestDependencies({
          now: recoveryNow,
          currentIdentity: secondRecoveryOwner,
        }),
      ),
    ).resolves.toBeUndefined();
  }, 30_000);

  it("fails closed instead of replacing an orphaned ACTIVE recovery claim", async () => {
    fixture = await createRuntimeFixture();
    const policy = registryPolicy(fixture);
    const registry = await initializeSignerRegistry(policy);
    const fingerprint = consensusPublicKeyFingerprint(
      testConsensusPublicKey("orphaned-recovery-claim-key"),
    );
    const transitionOwner = owner(71_001, "transition-owner");
    const startedAt = new Date("2026-07-20T12:00:00.000Z");
    await expect(
      signerLeaseInternal.acquireSignerLeaseWithDependencies(
        { registryPolicy: policy, fingerprint, owner: transitionOwner },
        createSignerLeaseTestDependencies({
          now: startedAt,
          currentIdentity: transitionOwner,
          crashOnceAt: "AFTER_INTENT",
        }),
      ),
    ).rejects.toBeInstanceOf(SimulatedSignerCrash);

    const transition = JSON.parse(
      await readFile(
        path.join(policy.authorityRoot, "transitions", `${fingerprint}.active.json`),
        "utf8",
      ),
    ) as { operationId: string };
    const claimDirectory = path.join(policy.authorityRoot, "recovery-claims", fingerprint);
    await mkdir(claimDirectory, { mode: 0o700 });
    const claimPath = path.join(claimDirectory, `${transition.operationId}.json`);
    const originalClaim = activeRecoveryClaimBytes({
      registry,
      fingerprint,
      operationId: transition.operationId,
      owner: owner(71_002, "dead-recovery-owner"),
      claimedAt: startedAt.toISOString(),
    });
    await writeFile(claimPath, originalClaim, { mode: 0o600 });

    const recoveringOwner = owner(71_003, "replacement-recovery-owner");
    await expect(
      signerLeaseInternal.recoverStaleSignerTransitionWithDependencies(
        {
          registryPolicy: policy,
          fingerprint,
          expectedOperationId: transition.operationId,
          recoveringOwner,
          reason: "must not race an orphaned durable claim",
        },
        createSignerLeaseTestDependencies({
          now: new Date(startedAt.getTime() + 60_000),
          currentIdentity: recoveringOwner,
        }),
      ),
    ).rejects.toSatisfy(expectCode("AEN_SIGNER_RECOVERY_CLAIM_BUSY"));
    await expect(readFile(claimPath)).resolves.toEqual(originalClaim);
    expect(STALE_RECOVERY_CLAIM_MANUAL_RECOVERY_REQUIRED).toContain("offline and non-signing");
  });

  it("treats a reused pid with a different process-start identity as a dead prior owner", async () => {
    fixture = await createRuntimeFixture();
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const policy = registryPolicy(fixture, authorityFingerprint(publicKey));
    await initializeSignerRegistry(policy);
    const fingerprint = consensusPublicKeyFingerprint(testConsensusPublicKey("pid-reuse-key"));
    const stale = await acquireInExitedChild(policy, fingerprint);
    const replacementOwner = owner(stale.owner.pid, "replacement-process-start");
    expect(replacementOwner.processStartId).not.toBe(stale.owner.processStartId);
    const now = new Date(Date.parse(stale.acquiredAt) + 10 * 60_000);
    const operationId = randomUUID();
    const successorLeaseId = randomUUID();
    const positiveFence = await installPositiveFence({
      policy,
      fingerprint,
      priorLeaseId: stale.leaseId,
      operationId,
      successorLeaseId,
      replacementOwner,
      issuedAt: new Date(now.getTime() - 60_000).toISOString(),
      expiresAt: new Date(now.getTime() + 60_000).toISOString(),
      publicKey,
      privateKey,
    });

    const replacement = await signerLeaseInternal.takeoverStaleSignerLeaseWithDependencies(
      {
        registryPolicy: policy,
        fingerprint,
        expectedLeaseId: stale.leaseId,
        expectedOperationId: operationId,
        expectedSuccessorLeaseId: successorLeaseId,
        replacementOwner,
        reason: "the pid belongs to a different process incarnation",
        positiveFence,
      },
      createSignerLeaseTestDependencies({
        now,
        currentIdentity: replacementOwner,
        aliveProcesses: [replacementOwner],
      }),
    );
    expect(replacement.lease.leaseId).toBe(successorLeaseId);
  });

  it("recovers a release begun after wall-clock rollback without reordering the journal", async () => {
    fixture = await createRuntimeFixture();
    const policy = registryPolicy(fixture);
    await initializeSignerRegistry(policy);
    const fingerprint = consensusPublicKeyFingerprint(
      testConsensusPublicKey("rollback-release-key"),
    );
    const leaseOwner = owner(72_001, "rollback-owner");
    const acquiredAt = new Date("2026-07-20T12:00:00.000Z");
    const handle = await signerLeaseInternal.acquireSignerLeaseWithDependencies(
      { registryPolicy: policy, fingerprint, owner: leaseOwner },
      createSignerLeaseTestDependencies({ now: acquiredAt, currentIdentity: leaseOwner }),
    );
    await expect(
      signerLeaseInternal.releaseSignerLeaseWithDependencies(
        { handle },
        createSignerLeaseTestDependencies({
          now: new Date(acquiredAt.getTime() - 1_000),
          currentIdentity: leaseOwner,
          crashOnceAt: "AFTER_AUTHORITY_PHASE",
        }),
      ),
    ).rejects.toBeInstanceOf(SimulatedSignerCrash);
    const transition = JSON.parse(
      await readFile(
        path.join(policy.authorityRoot, "transitions", `${fingerprint}.active.json`),
        "utf8",
      ),
    ) as { operationId: string };
    const recoveringOwner = owner(72_002, "rollback-recoverer");
    await signerLeaseInternal.recoverStaleSignerTransitionWithDependencies(
      {
        registryPolicy: policy,
        fingerprint,
        expectedOperationId: transition.operationId,
        recoveringOwner,
        reason: "resume the release after a backward wall-clock adjustment",
      },
      createSignerLeaseTestDependencies({
        now: new Date(acquiredAt.getTime() + 2_000),
        currentIdentity: recoveringOwner,
      }),
    );
    const journal = await readSignerJournal(policy, fingerprint);
    expect(journal.map((entry) => entry.action)).toEqual(["ACQUIRED", "RELEASED"]);
    expect(journal.map((entry) => entry.occurredAt)).toEqual([
      acquiredAt.toISOString(),
      acquiredAt.toISOString(),
    ]);
  });

  it("ignores caller-supplied fake production clocks and probes", async () => {
    fixture = await createRuntimeFixture();
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const policy = registryPolicy(fixture, authorityFingerprint(publicKey));
    await initializeSignerRegistry(policy);
    const fingerprint = consensusPublicKeyFingerprint(
      testConsensusPublicKey("production-hook-public-key"),
    );
    const currentOwner = currentProcessIdentity();
    const handle = await acquireSignerLease({
      registryPolicy: policy,
      fingerprint,
      owner: currentOwner,
    });
    const operationId = randomUUID();
    const successorLeaseId = randomUUID();
    const now = Date.now();
    const positiveFence = await installPositiveFence({
      policy,
      fingerprint,
      priorLeaseId: handle.lease.leaseId,
      operationId,
      successorLeaseId,
      replacementOwner: currentOwner,
      issuedAt: new Date(now - 60_000).toISOString(),
      expiresAt: new Date(now + 60_000).toISOString(),
      publicKey,
      privateKey,
    });
    await expect(
      takeoverStaleSignerLease({
        registryPolicy: policy,
        fingerprint,
        expectedLeaseId: handle.lease.leaseId,
        expectedOperationId: operationId,
        expectedSuccessorLeaseId: successorLeaseId,
        replacementOwner: currentOwner,
        reason: "fake injected clock and process probe must be ignored",
        positiveFence,
        now: new Date(now + 86_400_000),
        processProbe: () => false,
      } as never),
    ).rejects.toSatisfy(expectCode("AEN_SIGNER_TAKEOVER_TOO_EARLY"));
  });

  it("rejects a signer-authority registry copied to another runtime root", async () => {
    fixture = await createRuntimeFixture();
    const policy = registryPolicy(fixture);
    await initializeSignerRegistry(policy);
    const clonedAuthority = path.join(fixture.container, "cloned-authority");
    const clonedRuntime = path.join(fixture.container, "cloned-runtime");
    await cp(policy.authorityRoot, clonedAuthority, { recursive: true, preserveTimestamps: true });
    await mkdir(clonedRuntime, { mode: 0o700 });
    await expect(
      readSignerRegistryIdentity({
        ...policy,
        authorityRoot: clonedAuthority,
        runtimeRoot: clonedRuntime,
      }),
    ).rejects.toSatisfy(expectCode("AEN_SIGNER_AUTHORITY_ROOT_BINDING_MISMATCH"));
  });

  it("recovers every durable takeover crash phase without creating a second authority", async () => {
    const checkpoints = [
      "AFTER_INTENT",
      "AFTER_FENCE_COPY",
      "AFTER_FENCE_SOURCE_REMOVAL",
      "AFTER_FENCE_PHASE",
      "AFTER_LEASE_ARCHIVE_COPY",
      "AFTER_LEASE_SOURCE_REMOVAL",
      "AFTER_SUCCESSOR_CREATE",
      "AFTER_AUTHORITY_PHASE",
      "AFTER_JOURNAL_BYTES",
      "AFTER_JOURNAL_TAIL",
      "AFTER_JOURNAL_PHASE",
      "AFTER_TRANSITION_COMPLETION",
    ] as const;

    for (const [index, checkpoint] of checkpoints.entries()) {
      fixture = await createRuntimeFixture();
      const { publicKey, privateKey } = generateKeyPairSync("ed25519");
      const policy = registryPolicy(fixture, authorityFingerprint(publicKey));
      await initializeSignerRegistry(policy);
      const fingerprint = consensusPublicKeyFingerprint(
        testConsensusPublicKey(`crash-public-key-${checkpoint}`),
      );
      const stale = await acquireInExitedChild(policy, fingerprint);
      const acquiredAt = Date.parse(stale.acquiredAt);
      const takeoverNow = new Date(acquiredAt + 10 * 60_000);
      const recoveryNow = new Date(acquiredAt + 20 * 60_000);
      const operationId = randomUUID();
      const successorLeaseId = randomUUID();
      const replacementOwner = owner(50_000 + index, `replacement-${index}`);
      const positiveFence = await installPositiveFence({
        policy,
        fingerprint,
        priorLeaseId: stale.leaseId,
        operationId,
        successorLeaseId,
        replacementOwner,
        issuedAt: new Date(acquiredAt + 9 * 60_000).toISOString(),
        expiresAt: new Date(acquiredAt + 30 * 60_000).toISOString(),
        publicKey,
        privateKey,
      });
      const crashing = createSignerLeaseTestDependencies({
        now: takeoverNow,
        currentIdentity: replacementOwner,
        crashOnceAt: checkpoint,
      });
      await expect(
        signerLeaseInternal.takeoverStaleSignerLeaseWithDependencies(
          {
            registryPolicy: policy,
            fingerprint,
            expectedLeaseId: stale.leaseId,
            expectedOperationId: operationId,
            expectedSuccessorLeaseId: successorLeaseId,
            replacementOwner,
            reason: `recover exact crash phase ${checkpoint}`,
            positiveFence,
          },
          crashing,
        ),
      ).rejects.toBeInstanceOf(SimulatedSignerCrash);

      if (checkpoint === "AFTER_TRANSITION_COMPLETION") {
        const reconciled = await signerLeaseInternal.takeoverStaleSignerLeaseWithDependencies(
          {
            registryPolicy: policy,
            fingerprint,
            expectedLeaseId: stale.leaseId,
            expectedOperationId: operationId,
            expectedSuccessorLeaseId: successorLeaseId,
            replacementOwner,
            reason: `reconcile lost response at ${checkpoint}`,
            positiveFence,
          },
          createSignerLeaseTestDependencies({
            now: recoveryNow,
            currentIdentity: replacementOwner,
          }),
        );
        expect(reconciled.lease.leaseId).toBe(successorLeaseId);
      } else {
        const recoveryOwner = owner(60_000 + index, `recovery-${index}`);
        await signerLeaseInternal.recoverStaleSignerTransitionWithDependencies(
          {
            registryPolicy: policy,
            fingerprint,
            expectedOperationId: operationId,
            recoveringOwner: recoveryOwner,
            reason: `resume exact durable operation ${operationId}`,
          },
          createSignerLeaseTestDependencies({
            now: recoveryNow,
            currentIdentity: recoveryOwner,
          }),
        );
      }
      const journal = await readSignerJournal(policy, fingerprint);
      expect(journal.at(-1)).toMatchObject({
        action: "STALE_TAKEOVER",
        operationId,
        priorLeaseId: stale.leaseId,
        leaseId: successorLeaseId,
      });
      await fixture.cleanup();
      fixture = undefined;
    }
  }, 180_000);

  it("rejects journal reorder and truncation against the hash chain and tail anchor", async () => {
    fixture = await createRuntimeFixture();
    const policy = registryPolicy(fixture);
    await initializeSignerRegistry(policy);
    const fingerprint = consensusPublicKeyFingerprint(testConsensusPublicKey("journal-tamper-key"));
    const handle = await acquireSignerLease({
      registryPolicy: policy,
      fingerprint,
      owner: currentProcessIdentity(),
    });
    await releaseSignerLease({ handle });
    const journalPath = path.join(policy.authorityRoot, "journals", `${fingerprint}.jsonl`);
    const original = await readFile(journalPath, "utf8");
    const lines = original.trimEnd().split("\n");
    await writeFile(journalPath, `${lines.reverse().join("\n")}\n`);
    await expect(readSignerJournal(policy, fingerprint)).rejects.toSatisfy(
      expectCode("AEN_SIGNER_JOURNAL_INVALID"),
    );
    await writeFile(journalPath, original);
    await writeFile(journalPath, `${original.trimEnd().split("\n")[0]}\n`);
    await expect(readSignerJournal(policy, fingerprint)).rejects.toSatisfy(
      expectCode("AEN_SIGNER_JOURNAL_TAIL_INVALID"),
    );
  });

  it("does not expose trusted dependency injection through the package index", async () => {
    const publicApi = await import("../src/index.js");
    expect("signerLeaseInternal" in publicApi).toBe(false);
    expect("productionDependencies" in publicApi).toBe(false);
  });
});
