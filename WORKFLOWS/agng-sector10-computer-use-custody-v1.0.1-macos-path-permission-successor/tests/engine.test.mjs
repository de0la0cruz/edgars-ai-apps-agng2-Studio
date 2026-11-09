import test from "node:test";
import assert from "node:assert/strict";

import { sha256Bytes, sha256Json } from "../src/canonical.mjs";
import { validateConfigObject } from "../src/config.mjs";
import { CustodyEngine } from "../src/engine.mjs";
import { accept, activeConfig, claimFor, closeWithIndependentReadback, packageConfig, submitIndependentReadback } from "./helpers.mjs";

test("sealed candidate configuration loads without executable keys", async () => {
  const config = await packageConfig();
  assert.equal(validateConfigObject(config).runtimeMode, "CANDIDATE");
  assert.equal(config.allowActivation, false);
  assert.equal(config.roots.some((root) => "publicKeyPem" in root), false);
});

test("durable engine restore rejects unknown fields and malformed resource or lease bindings before assignment", async () => {
  const config = activeConfig(await packageConfig());
  const source = new CustodyEngine(config, { bootId: "boot_restore_validation_source_01" });
  const state = source.exportState();
  const target = new CustodyEngine(config, { bootId: "boot_restore_validation_target_02" });
  assert.throws(() => target.restoreState({ ...state, ignoredAuthority: true }), (error) => error.code === "UNKNOWN_FIELD");
  const badResource = structuredClone(state);
  badResource.resources[0][1].fence = -1;
  assert.throws(() => target.restoreState(badResource), (error) => error.code === "ENGINE_STATE_RESOURCE_INVALID");
  const authorityMutation = structuredClone(state);
  const gui = authorityMutation.resources.find(([resourceId]) => resourceId === "GUI_SESSION:edgardelacruz")[1];
  gui.kind = "EXTERNAL_EFFECT";
  gui.capacity = 999;
  gui.allowedModes = ["EXCLUSIVE"];
  gui.injectedAuthority = true;
  assert.throws(() => target.restoreState(authorityMutation), (error) => error.code === "UNKNOWN_FIELD");
  const configuredAuthorityMutation = structuredClone(state);
  configuredAuthorityMutation.resources.find(([resourceId]) => resourceId === "GUI_SESSION:edgardelacruz")[1].capacity = 999;
  assert.throws(() => target.restoreState(configuredAuthorityMutation), (error) => error.code === "ENGINE_STATE_RESOURCE_AUTHORITY_MISMATCH");
  assert.equal(target.bootId, "boot_restore_validation_target_02");
  assert.equal(target.leases.size, 0);
});

test("durable engine restore rejects impossible lease lifecycle and optional evidence fields", async () => {
  const config = activeConfig(await packageConfig());
  const engine = new CustodyEngine(config, { bootId: "boot_lease_lifecycle_source_01" });
  const offered = engine.claim(claimFor(config, 41, [{ resourceId: "GUI_SESSION:edgardelacruz", mode: "EXCLUSIVE", units: 1 }]));
  const offeredState = engine.exportState();
  const malformedOffer = structuredClone(offeredState);
  Object.assign(malformedOffer.leases.find(([leaseId]) => leaseId === offered.leaseId)[1], {
    acceptedAtUtc: 7,
    closedAtUtc: "nonsense",
    predecessorReceiptSha256: "no",
    terminal: "COMMITTED"
  });
  assert.throws(() => new CustodyEngine(config).restoreState(malformedOffer), (error) => error.code === "ENGINE_STATE_LEASE_LIFECYCLE_MISMATCH");
  engine.restart("boot_lease_lifecycle_successor_02");
  const expiredState = engine.exportState();
  expiredState.leases.find(([leaseId]) => leaseId === offered.leaseId)[1].terminal = "COMMITTED";
  assert.throws(() => new CustodyEngine(config).restoreState(expiredState), (error) => error.code === "ENGINE_STATE_LEASE_LIFECYCLE_MISMATCH");
});

test("candidate restore revalidates exact template instances while ACTIVE rejects ambient dynamic resources", async () => {
  const candidate = await packageConfig();
  const source = new CustodyEngine(candidate, { bootId: "boot_candidate_dynamic_source_01" });
  const metadata = { paths: ["apps/web/src"], renameBoundary: "apps/web", caseSensitive: true, worktreeRealpathSha256: sha256Bytes(Buffer.from(candidate.worktreeAbsPath.normalize("NFC"), "utf8")) };
  const resourceId = `FILESET:${sha256Json(metadata)}`;
  source.registerResourceInstance({ resourceId, templateId: "FILESET:*", capacity: 1, allowedModes: ["SHARED_READ", "EXCLUSIVE_WRITE"], metadata, registrationEvidenceSha256: "a".repeat(64) });
  const state = source.exportState();
  const candidateSuccessor = new CustodyEngine(candidate, { bootId: "boot_candidate_dynamic_restore_02" });
  candidateSuccessor.restoreState(state);
  assert.equal(candidateSuccessor.resources.get(resourceId).registrationDigest, "a".repeat(64));
  const mutated = structuredClone(state);
  mutated.resources.find(([id]) => id === resourceId)[1].capacity = 2;
  assert.throws(() => new CustodyEngine(candidate).restoreState(mutated), /capacity exceeds template|authority fields/u);
  const active = activeConfig(candidate);
  const activeState = new CustodyEngine(active).exportState();
  activeState.resources.push(state.resources.find(([id]) => id === resourceId));
  assert.throws(() => new CustodyEngine(active).restoreState(activeState), (error) => error.code === "ENGINE_STATE_RESOURCE_UNAUTHORIZED");
});

test("100 concurrent logical GUI claims yield exactly one offer and no partial grants", async () => {
  const config = activeConfig(await packageConfig());
  const engine = new CustodyEngine(config);
  const resource = [{ resourceId: "GUI_SESSION:edgardelacruz", mode: "EXCLUSIVE", units: 1 }];
  const results = Array.from({ length: 100 }, (_, index) => engine.claim(claimFor(config, index, resource)));
  assert.equal(results.filter(({ state }) => state === "OFFERED").length, 1);
  assert.equal(results.filter(({ terminal }) => terminal === "CUSTODY_QUEUED").length, 99);
  assert.ok(results.filter(({ terminal }) => terminal === "CUSTODY_QUEUED").every(({ resourcesAllocated }) => resourcesAllocated === 0));
  assert.equal(engine.status().leases.filter(({ state }) => state === "OFFERED").length, 1);
});

test("different terminals operate concurrently while same terminal serializes", async () => {
  const config = activeConfig(await packageConfig());
  const engine = new CustodyEngine(config);
  const c0 = config.roots.find(({ rootId }) => rootId === "C0").endpointId.split("/").at(-2);
  const a0 = config.roots.find(({ rootId }) => rootId === "A0").endpointId.split("/").at(-2);
  const first = engine.claim(claimFor(config, 1, [{ resourceId: `TERMINAL:${c0}`, mode: "EXCLUSIVE_WRITE", units: 1 }]));
  const second = engine.claim(claimFor(config, 2, [{ resourceId: `TERMINAL:${a0}`, mode: "EXCLUSIVE_WRITE", units: 1 }]));
  const same = engine.claim(claimFor(config, 3, [{ resourceId: `TERMINAL:${c0}`, mode: "EXCLUSIVE_WRITE", units: 1 }]));
  assert.equal(first.state, "OFFERED");
  assert.equal(second.state, "OFFERED");
  assert.equal(same.terminal, "CUSTODY_QUEUED");
});

test("conflicting multi-resource claim receives zero partial allocation", async () => {
  const config = activeConfig(await packageConfig());
  const engine = new CustodyEngine(config);
  const terminal = config.roots[0].endpointId.split("/").at(-2);
  engine.claim(claimFor(config, 1, [{ resourceId: "GUI_SESSION:edgardelacruz", mode: "EXCLUSIVE", units: 1 }]));
  const blocked = engine.claim(claimFor(config, 2, [
    { resourceId: "GUI_SESSION:edgardelacruz", mode: "EXCLUSIVE", units: 1 },
    { resourceId: `TERMINAL:${terminal}`, mode: "EXCLUSIVE_WRITE", units: 1 }
  ]));
  assert.equal(blocked.terminal, "CUSTODY_QUEUED");
  assert.equal(blocked.resourcesAllocated, 0);
  assert.equal(engine.status().leases.some(({ requestId }) => requestId === blocked.requestId), false);
  assert.equal(engine.status().resources.find(({ resourceId }) => resourceId === `TERMINAL:${terminal}`).fence, 0);
});

test("idempotent retry returns the same lease and divergent bytes quarantine", async () => {
  const config = activeConfig(await packageConfig());
  const engine = new CustodyEngine(config);
  const command = claimFor(config, 8, [{ resourceId: "GUI_SESSION:edgardelacruz", mode: "EXCLUSIVE", units: 1 }]);
  const first = engine.claim(command);
  const retry = engine.claim(command);
  assert.equal(retry.leaseId, first.leaseId);
  assert.throws(() => engine.claim(claimFor(config, 8, [{ resourceId: "GUI_SESSION:edgardelacruz", mode: "EXCLUSIVE", units: 1 }], { operationIntentSha256: "f".repeat(64) })), /different bytes/u);
});

test("an active GUI fence cannot authorize action bytes not committed in its claim", async () => {
  const config = activeConfig(await packageConfig());
  const engine = new CustodyEngine(config);
  const resource = [{ resourceId: "GUI_SESSION:edgardelacruz", mode: "EXCLUSIVE", units: 1 }];
  const active = accept(engine, engine.claim(claimFor(config, 18, resource, { operationIntentSha256: "5".repeat(64) })));
  assert.throws(() => engine.validateMutation({
    leaseId: active.leaseId, rootId: active.rootId, endpointId: active.endpointId,
    protocolEpoch: config.epochId, resourceId: resource[0].resourceId,
    fence: active.resources[0].fence, operationDigestSha256: "6".repeat(64)
  }), /do not match/u);
});

test("holder authorization relies on the live lease while every batch gets a fresh bounded allowance", async () => {
  let now = new Date("2026-08-15T12:00:00.000Z");
  let monotonicNow = 0;
  const config = activeConfig(await packageConfig());
  const engine = new CustodyEngine(config, { clock: () => now, monotonicClock: () => monotonicNow });
  const resource = [{ resourceId: "GUI_SESSION:edgardelacruz", mode: "EXCLUSIVE", units: 1 }];
  const active = accept(engine, engine.claim(claimFor(config, 88, resource, { operationIntentSha256: "5".repeat(64), leaseTtlMs: 30_000, hardTtlMs: 60_000 })));
  const authorization = engine.authorizeActuation({
    authorizationId: `actauth_${"8".repeat(32)}`,
    leaseId: active.leaseId,
    rootId: active.rootId,
    endpointId: active.endpointId,
    protocolEpoch: config.epochId,
    resourceId: resource[0].resourceId,
    fence: active.resources[0].fence,
    actionId: `act_${"8".repeat(32)}`,
    scopeDigestSha256: active.scopeDigestSha256,
    operationIntentSha256: active.operationIntentSha256,
    actionEnvelopeSha256: "6".repeat(64),
    actionPayloadDigestSha256: "7".repeat(64),
    expectedFocusDigestSha256: "8".repeat(64),
    actionType: "KEY_CHORD",
    requestedMode: "LIVE",
    batchCount: 1
  }, { authorizationEnvelopeSha256: "9".repeat(64) });
  assert.equal("validUntilUtc" in authorization, false);
  now = new Date("2026-08-15T12:00:11.000Z");
  monotonicNow = 11_000;
  const reservation = engine.reserveActuationBatch({
    actionAuthorizationId: authorization.authorizationId,
    leaseId: active.leaseId,
    protocolEpoch: config.epochId,
    resourceId: resource[0].resourceId,
    fence: active.resources[0].fence,
    actionId: authorization.actionId,
    operationIntentSha256: authorization.operationIntentSha256,
    actionEnvelopeSha256: authorization.actionEnvelopeSha256,
    actionPayloadDigestSha256: authorization.actionPayloadDigestSha256,
    expectedFocusDigestSha256: authorization.expectedFocusDigestSha256,
    actionType: authorization.actionType,
    batchIndex: 0,
    batchCount: 1,
    eventCount: 2,
    challengeNonce: "a".repeat(32)
  });
  assert.equal(reservation.state, "RESERVED_UNKNOWN_UNTIL_REPORT");
  assert.equal(reservation.validUntilUtc, "2026-08-15T12:00:21.000Z");
  engine.bindActuationValidationReceipt({ leaseId: active.leaseId, reservationId: reservation.reservationId, validationReceiptSha256: "b".repeat(64) });
  const durable = engine.exportState();
  const restored = new CustodyEngine(config, { clock: () => now, monotonicClock: () => monotonicNow });
  restored.restoreState(durable);
  const authorityFields = ["authorizationEnvelopeSha256", "actionId", "operationIntentSha256", "actionEnvelopeSha256", "actionPayloadDigestSha256", "expectedFocusDigestSha256", "actionType"];
  for (const field of authorityFields) {
    const contradictory = structuredClone(durable);
    const restoredLease = contradictory.leases.find(([leaseId]) => leaseId === active.leaseId)[1];
    restoredLease.actuation[field] = field === "actionId" ? `act_${"f".repeat(32)}` : field === "actionType" ? "POINTER_CLICK" : "f".repeat(64);
    assert.throws(() => new CustodyEngine(config).restoreState(contradictory), (error) => error.code === "ENGINE_STATE_ACTUATION_BINDING_MISMATCH", field);
  }
  const skippedBatch = structuredClone(durable);
  skippedBatch.leases.find(([leaseId]) => leaseId === active.leaseId)[1].actuation.batches[0].batchIndex = 1;
  assert.throws(() => new CustodyEngine(config).restoreState(skippedBatch), (error) => error.code === "ENGINE_STATE_ACTUATION_BATCH_INVALID");
});

test("independent readback is signed-actor distinct, exact, fresh, one-shot, and restart fenced", async () => {
  let now = new Date("2026-08-15T12:00:00.000Z");
  let monotonicNow = 0;
  const config = activeConfig(await packageConfig());
  const engine = new CustodyEngine(config, { clock: () => now, monotonicClock: () => monotonicNow, bootId: "boot_readback_contract_01" });
  const resource = [{ resourceId: "GUI_SESSION:edgardelacruz", mode: "EXCLUSIVE", units: 1 }];
  const lease = accept(engine, engine.claim(claimFor(config, 801, resource, { rootId: "C0" })));
  assert.throws(() => submitIndependentReadback(engine, lease, "LOCAL_POSTSTATE_ESTABLISHED", {
    verifierRootId: lease.rootId,
    verifierEndpointId: lease.endpointId
  }), /cannot independently verify/u);
  assert.throws(() => submitIndependentReadback(engine, lease, "LOCAL_POSTSTATE_ESTABLISHED", { readbackSha256: null }), /must be SHA-256/u);
  assert.throws(() => submitIndependentReadback(engine, lease, "LOCAL_POSTSTATE_ESTABLISHED", {
    observedAtUtc: new Date(now.getTime() + 20_000).toISOString(),
    expiresAtUtc: new Date(now.getTime() + 10_000).toISOString()
  }), /time window/u);
  const attestation = submitIndependentReadback(engine, lease);
  const precommitState = engine.exportState();
  new CustodyEngine(config, { clock: () => now, monotonicClock: () => monotonicNow, bootId: "boot_readback_restore_valid" }).restoreState(precommitState);
  const contradictoryReadback = structuredClone(precommitState);
  const alteredReadback = contradictoryReadback.readbackAttestations.find(([readbackId]) => readbackId === attestation.readbackId)[1];
  alteredReadback.operationIntentSha256 = "f".repeat(64);
  const alteredCore = Object.fromEntries(["readbackId", "leaseId", "verifierRootId", "verifierEndpointId", "protocolEpoch", "outcome", "operationIntentSha256", "expectedPoststateSha256", "resources", "readbackSha256", "independenceEvidenceSha256", "aenBindingSha256", "observedAtUtc", "expiresAtUtc", "verifierAuthorizationEnvelopeSha256"].map((key) => [key, alteredReadback[key]]));
  alteredReadback.readbackReceiptSha256 = sha256Json(alteredCore);
  assert.throws(() => new CustodyEngine(config).restoreState(contradictoryReadback), (error) => error.code === "ENGINE_STATE_READBACK_LEASE_BINDING_MISMATCH");
  assert.throws(() => engine.close({
    leaseId: lease.leaseId,
    rootId: lease.rootId,
    endpointId: lease.endpointId,
    outcome: "LOCAL_POSTSTATE_ESTABLISHED",
    readbackId: attestation.readbackId,
    readbackReceiptSha256: "f".repeat(64)
  }), /exact independent readback receipt/u);
  assert.equal(engine.leases.get(lease.leaseId).state, "ACTIVE");
  engine.close({
    leaseId: lease.leaseId,
    rootId: lease.rootId,
    endpointId: lease.endpointId,
    outcome: "LOCAL_POSTSTATE_ESTABLISHED",
    readbackId: attestation.readbackId,
    readbackReceiptSha256: attestation.readbackReceiptSha256
  });
  assert.equal(engine.readbackAttestations.get(attestation.readbackId).state, "CONSUMED");
  assert.throws(() => engine.close({
    leaseId: lease.leaseId,
    rootId: lease.rootId,
    endpointId: lease.endpointId,
    outcome: "LOCAL_POSTSTATE_ESTABLISHED",
    readbackId: attestation.readbackId,
    readbackReceiptSha256: attestation.readbackReceiptSha256
  }), /cannot close normally/u);

  const successor = accept(engine, engine.claim(claimFor(config, 802, resource, { rootId: "A0" })));
  const expiring = submitIndependentReadback(engine, successor, "LOCAL_POSTSTATE_ESTABLISHED", { expiresAtUtc: new Date(now.getTime() + 100).toISOString() });
  monotonicNow = 101;
  assert.ok(engine.expire().includes(expiring.readbackId));
  assert.throws(() => engine.close({
    leaseId: successor.leaseId,
    rootId: successor.rootId,
    endpointId: successor.endpointId,
    outcome: "LOCAL_POSTSTATE_ESTABLISHED",
    readbackId: expiring.readbackId,
    readbackReceiptSha256: expiring.readbackReceiptSha256
  }), /unconsumed independent readback/u);

  const restartEngine = new CustodyEngine(config, { clock: () => now, monotonicClock: () => 0, bootId: "boot_readback_restart_01" });
  const restartLease = accept(restartEngine, restartEngine.claim(claimFor(config, 803, resource, { rootId: "G0" })));
  const restartReadback = submitIndependentReadback(restartEngine, restartLease);
  restartEngine.restart("boot_readback_restart_02");
  assert.equal(restartEngine.readbackAttestations.get(restartReadback.readbackId).state, "EXPIRED_SAFE");
  assert.equal(restartEngine.leases.get(restartLease.leaseId).state, "RECOVERY_REQUIRED");
});

test("WRITE_FORWARD atomically supersedes predecessor with a higher resource fence", async () => {
  const config = activeConfig(await packageConfig());
  const engine = new CustodyEngine(config);
  const resource = [{ resourceId: "GUI_SESSION:edgardelacruz", mode: "EXCLUSIVE", units: 1 }];
  const predecessor = accept(engine, engine.claim(claimFor(config, 1, resource, { rootId: "C0" })));
  engine.beginDrain({ leaseId: predecessor.leaseId, rootId: predecessor.rootId, endpointId: predecessor.endpointId, checkpointSha256: "3".repeat(64) });
  const predecessorReadback = submitIndependentReadback(engine, predecessor);
  assert.throws(() => engine.atomicHandoff({
    predecessorLeaseId: predecessor.leaseId,
    successorAcceptanceId: "handoff_" + "0".repeat(32),
    successorClaimSha256: "5".repeat(64),
    successorAuthorizationEnvelopeSha256: "6".repeat(64),
    predecessorCheckpointSha256: "3".repeat(64),
    predecessorReadbackId: predecessorReadback.readbackId,
    predecessorReadbackReceiptSha256: predecessorReadback.readbackReceiptSha256
  }, { predecessorAuthorizationEnvelopeSha256: "7".repeat(64) }), /successor-signed precommit/u);
  const successorClaim = claimFor(config, 2, resource, { rootId: "A0" });
  const acceptance = engine.prepareHandoffSuccessor({ predecessorLeaseId: predecessor.leaseId, successorClaim }, { successorAuthorizationEnvelopeSha256: "6".repeat(64) });
  const revisionBeforeHandoff = engine.resources.get(resource[0].resourceId).revision;
  const transfer = engine.atomicHandoff({
    predecessorLeaseId: predecessor.leaseId,
    successorAcceptanceId: acceptance.acceptanceId,
    successorClaimSha256: acceptance.successorClaimSha256,
    successorAuthorizationEnvelopeSha256: acceptance.successorAuthorizationEnvelopeSha256,
    predecessorCheckpointSha256: "3".repeat(64),
    predecessorReadbackId: predecessorReadback.readbackId,
    predecessorReadbackReceiptSha256: predecessorReadback.readbackReceiptSha256
  }, { predecessorAuthorizationEnvelopeSha256: "7".repeat(64) });
  const revisionAfterHandoff = engine.resources.get(resource[0].resourceId).revision;
  assert.equal(transfer.predecessor.state, "RELEASED");
  assert.equal(transfer.successor.state, "ACTIVE");
  assert.equal(revisionAfterHandoff, revisionBeforeHandoff + 1);
  assert.equal(transfer.successor.resources[0].snapshotRevision, revisionAfterHandoff);
  assert.deepEqual(transfer.successor.handoffDualConsent, {
    successorAcceptanceId: acceptance.acceptanceId,
    successorClaimSha256: acceptance.successorClaimSha256,
    successorAuthorizationEnvelopeSha256: "6".repeat(64),
    predecessorAuthorizationEnvelopeSha256: "7".repeat(64)
  });
  const transferredState = engine.exportState();
  new CustodyEngine(config).restoreState(transferredState);
  const contradictoryHandoff = structuredClone(transferredState);
  contradictoryHandoff.handoffAcceptances.find(([acceptanceId]) => acceptanceId === acceptance.acceptanceId)[1].committedSuccessorLeaseId = predecessor.leaseId;
  assert.throws(() => new CustodyEngine(config).restoreState(contradictoryHandoff), (error) => error.code === "ENGINE_STATE_HANDOFF_STATE_MISMATCH");
  const forgedPredecessorReceipt = structuredClone(transferredState);
  forgedPredecessorReceipt.leases.find(([leaseId]) => leaseId === transfer.successor.leaseId)[1].predecessorReceiptSha256 = "f".repeat(64);
  assert.throws(() => new CustodyEngine(config).restoreState(forgedPredecessorReceipt), (error) => error.code === "ENGINE_STATE_HANDOFF_RECEIPT_MISMATCH");
  const contradictoryIdempotency = structuredClone(transferredState);
  contradictoryIdempotency.idempotency.find(([key]) => key === successorClaim.idempotencyKey)[1].payloadSha256 = "f".repeat(64);
  assert.throws(() => new CustodyEngine(config).restoreState(contradictoryIdempotency), (error) => error.code === "ENGINE_STATE_IDEMPOTENCY_BINDING_MISMATCH");
  assert.ok(transfer.successor.resources[0].fence > predecessor.resources[0].fence);
  assert.throws(() => engine.atomicHandoff({
    predecessorLeaseId: predecessor.leaseId,
    successorAcceptanceId: acceptance.acceptanceId,
    successorClaimSha256: acceptance.successorClaimSha256,
    successorAuthorizationEnvelopeSha256: acceptance.successorAuthorizationEnvelopeSha256,
    predecessorCheckpointSha256: "3".repeat(64),
    predecessorReadbackId: predecessorReadback.readbackId,
    predecessorReadbackReceiptSha256: predecessorReadback.readbackReceiptSha256
  }, { predecessorAuthorizationEnvelopeSha256: "7".repeat(64) }), /DRAINING state/u);
  assert.equal(engine.resources.get(resource[0].resourceId).revision, revisionAfterHandoff);
  assert.throws(() => engine.validateMutation({ leaseId: predecessor.leaseId, rootId: predecessor.rootId, endpointId: predecessor.endpointId, protocolEpoch: config.epochId, resourceId: resource[0].resourceId, fence: predecessor.resources[0].fence, operationDigestSha256: "5".repeat(64) }), /ACTIVE custody/u);
});

test("an aged multi-resource writer is a conflict-domain barrier while disjoint work proceeds", async () => {
  let now = new Date("2026-08-15T12:00:00.000Z");
  let monotonicNow = 0;
  const config = activeConfig(await packageConfig());
  config.policy.queueAgingMs = 100;
  const engine = new CustodyEngine(config, { clock: () => now, monotonicClock: () => monotonicNow });
  const [resourceA, resourceB, resourceC] = config.resourceCatalog
    .filter(({ resourceId }) => resourceId.startsWith("TERMINAL:"))
    .map(({ resourceId }) => resourceId);
  const currentReader = accept(engine, engine.claim(claimFor(config, 901, [
    { resourceId: resourceA, mode: "SHARED_READ", units: 1 }
  ], { priorityClass: "NORMAL" })));
  const writerCommand = claimFor(config, 902, [
    { resourceId: resourceA, mode: "EXCLUSIVE_WRITE", units: 1 },
    { resourceId: resourceB, mode: "EXCLUSIVE_WRITE", units: 1 }
  ], { priorityClass: "BACKGROUND" });
  assert.equal(engine.claim(writerCommand).terminal, "CUSTODY_QUEUED");

  now = new Date("2026-08-15T12:00:00.201Z");
  monotonicNow = 201;
  const laterReaderCommand = claimFor(config, 903, [
    { resourceId: resourceB, mode: "SHARED_READ", units: 1 }
  ], { priorityClass: "CRITICAL_PATH" });
  assert.equal(engine.claim(laterReaderCommand).terminal, "CUSTODY_QUEUED");
  const disjoint = engine.claim(claimFor(config, 904, [
    { resourceId: resourceC, mode: "SHARED_READ", units: 1 }
  ], { priorityClass: "NORMAL" }));
  assert.equal(disjoint.state, "OFFERED");

  engine.expire();
  assert.equal(engine.status().leases.some(({ requestId }) => requestId === laterReaderCommand.requestId), false);
  closeWithIndependentReadback(engine, currentReader);
  const writer = engine.status().leases.find(({ requestId }) => requestId === writerCommand.requestId);
  assert.equal(writer.state, "OFFERED");
  assert.equal(engine.status().leases.some(({ requestId }) => requestId === laterReaderCommand.requestId), false);

  const activeWriter = accept(engine, writer);
  closeWithIndependentReadback(engine, activeWriter);
  assert.equal(engine.status().leases.find(({ requestId }) => requestId === laterReaderCommand.requestId).state, "OFFERED");
});

test("mutating admission and restart advance fences by bounded cryptographic increments", async () => {
  const config = activeConfig(await packageConfig());
  const engine = new CustodyEngine(config, { bootId: "boot_random_fence_01" });
  const resource = [{ resourceId: "GUI_SESSION:edgardelacruz", mode: "EXCLUSIVE", units: 1 }];
  const first = accept(engine, engine.claim(claimFor(config, 301, resource)));
  assert.ok(first.resources[0].fence >= 1 && first.resources[0].fence <= 1_000_000);
  closeWithIndependentReadback(engine, first);
  const second = accept(engine, engine.claim(claimFor(config, 302, resource)));
  assert.ok(second.resources[0].fence > first.resources[0].fence);
  assert.ok(second.resources[0].fence - first.resources[0].fence <= 1_000_000);
  const beforeRestart = engine.resources.get(resource[0].resourceId).fence;
  engine.restart("boot_random_fence_02");
  const afterRestart = engine.resources.get(resource[0].resourceId).fence;
  assert.ok(afterRestart > beforeRestart);
  assert.ok(afterRestart - beforeRestart <= 1_000_000);
});

test("active expiry and restart preserve quarantine until typed reconciliation", async () => {
  let now = new Date("2026-08-15T12:00:00.000Z");
  let monotonicNow = 0;
  const config = activeConfig(await packageConfig());
  const engine = new CustodyEngine(config, { clock: () => now, monotonicClock: () => monotonicNow, bootId: "boot_original_0001" });
  const resource = [{ resourceId: "GENERAL_PASTEBOARD:edgardelacruz", mode: "EXCLUSIVE", units: 1 }];
  const active = accept(engine, engine.claim(claimFor(config, 1, resource, { leaseTtlMs: 20_000, hardTtlMs: 40_000 })));
  now = new Date("2026-08-15T12:01:00.000Z");
  monotonicNow = 60_000;
  assert.deepEqual(engine.expire(), [active.leaseId]);
  assert.equal(engine.status().leases[0].state, "EXPIRED_PENDING_RECONCILIATION");
  const quarantinedState = engine.exportState();
  new CustodyEngine(config, { clock: () => now, monotonicClock: () => monotonicNow }).restoreState(quarantinedState);
  const contradictoryQuarantine = structuredClone(quarantinedState);
  const otherResource = contradictoryQuarantine.resources.find(([resourceId]) => resourceId === "GUI_SESSION:edgardelacruz")[1];
  otherResource.quarantine = { ...contradictoryQuarantine.resources.find(([resourceId]) => resourceId === resource[0].resourceId)[1].quarantine };
  assert.throws(() => new CustodyEngine(config).restoreState(contradictoryQuarantine), (error) => error.code === "ENGINE_STATE_RESOURCE_QUARANTINE_INVALID");
  const clearedQuarantine = structuredClone(quarantinedState);
  clearedQuarantine.resources.find(([resourceId]) => resourceId === resource[0].resourceId)[1].quarantine = null;
  assert.throws(() => new CustodyEngine(config).restoreState(clearedQuarantine), (error) => error.code === "ENGINE_STATE_RESOURCE_QUARANTINE_INVALID");
  assert.throws(() => engine.claim(claimFor(config, 2, resource)), /quarantined/u);
  const recoveryRoot = config.roots.find(({ rootId }) => rootId === "A0");
  const recoveryReadback = submitIndependentReadback(engine, active, "KNOWN_NONCOMMIT");
  engine.reconcile({ leaseId: active.leaseId, outcome: "KNOWN_NONCOMMIT", readbackId: recoveryReadback.readbackId, readbackReceiptSha256: recoveryReadback.readbackReceiptSha256, recoveryIssuerSha256: "7".repeat(64), recoveryRootId: recoveryRoot.rootId, recoveryEndpointId: recoveryRoot.endpointId, aenRecoveryBindingSha256: "8".repeat(64) });
  const postReconcileOffer = engine.claim(claimFor(config, 3, resource));
  assert.equal(postReconcileOffer.state, "OFFERED");
  const invalidated = engine.restart("boot_successor_0002");
  assert.equal(invalidated.length, 0);
  assert.equal(engine.status().leases.find(({ leaseId }) => leaseId === postReconcileOffer.leaseId).state, "EXPIRED_SAFE");
});

test("fileset identities bind paths and overlapping path sets conflict", async () => {
  const config = activeConfig(await packageConfig());
  const engine = new CustodyEngine(config);
  function register(paths, evidence) {
    const sorted = paths.map((path) => path.replace(/[A-Z]/gu, (character) => String.fromCharCode(character.charCodeAt(0) + 32))).sort();
    const metadata = { paths: sorted, renameBoundary: null, caseSensitive: false, worktreeRealpathSha256: sha256Bytes(Buffer.from(config.worktreeAbsPath.normalize("NFC"), "utf8")) };
    const resourceId = `FILESET:${sha256Json(metadata)}`;
    engine.registerResourceInstance({ resourceId, templateId: "FILESET:*", capacity: 1, allowedModes: ["SHARED_READ", "EXCLUSIVE_WRITE"], metadata, registrationEvidenceSha256: evidence.repeat(64) });
    return resourceId;
  }
  const parent = register(["apps/web"], "8");
  const child = register(["apps/web/src/App.tsx"], "9");
  const disjoint = register(["packages/ledger/index.mjs"], "a");
  assert.equal(engine.claim(claimFor(config, 1, [{ resourceId: parent, mode: "EXCLUSIVE_WRITE", units: 1 }])).state, "OFFERED");
  assert.equal(engine.claim(claimFor(config, 2, [{ resourceId: child, mode: "EXCLUSIVE_WRITE", units: 1 }])).terminal, "CUSTODY_QUEUED");
  assert.equal(engine.claim(claimFor(config, 3, [{ resourceId: disjoint, mode: "EXCLUSIVE_WRITE", units: 1 }])).state, "OFFERED");
});

test("case-insensitive FILESET proof rejects non-ASCII paths instead of guessing Unicode equivalence", async () => {
  const config = activeConfig(await packageConfig());
  const engine = new CustodyEngine(config);
  const metadata = {
    paths: ["apps/web/café.ts"],
    renameBoundary: null,
    caseSensitive: false,
    worktreeRealpathSha256: sha256Bytes(Buffer.from(config.worktreeAbsPath.normalize("NFC"), "utf8"))
  };
  const resourceId = `FILESET:${sha256Json(metadata)}`;
  assert.throws(() => engine.registerResourceInstance({
    resourceId,
    templateId: "FILESET:*",
    capacity: 1,
    allowedModes: ["SHARED_READ", "EXCLUSIVE_WRITE"],
    metadata,
    registrationEvidenceSha256: "f".repeat(64)
  }), /bounded ASCII path bytes/u);
  assert.equal(engine.status().resources.some(({ resourceId: id }) => id === resourceId), false);
});

test("COUNTED capacity is enforced over the aggregate, not only pairwise", async () => {
  const config = activeConfig(await packageConfig());
  config.resourceCatalog.push({ resourceId: "CPU_SLOT:test", kind: "COUNTED_CAPACITY", capacity: 2, allowedModes: ["COUNTED"] });
  const engine = new CustodyEngine(config);
  const resource = [{ resourceId: "CPU_SLOT:test", mode: "COUNTED", units: 1 }];
  assert.equal(engine.claim(claimFor(config, 41, resource)).state, "OFFERED");
  assert.equal(engine.claim(claimFor(config, 42, resource)).state, "OFFERED");
  const third = engine.claim(claimFor(config, 43, resource));
  assert.equal(third.terminal, "CUSTODY_QUEUED");
  assert.equal(third.resourcesAllocated, 0);
});

test("a queued claim reaches known noncommit at its bounded queue deadline", async () => {
  let now = new Date("2026-08-15T12:00:00.000Z");
  let monotonicNow = 0;
  const config = activeConfig(await packageConfig());
  const engine = new CustodyEngine(config, { clock: () => now, monotonicClock: () => monotonicNow });
  const resource = [{ resourceId: "GUI_SESSION:edgardelacruz", mode: "EXCLUSIVE", units: 1 }];
  accept(engine, engine.claim(claimFor(config, 51, resource, { leaseTtlMs: 120_000, hardTtlMs: 180_000 })));
  const queuedCommand = claimFor(config, 52, resource, { leaseTtlMs: 20_000, hardTtlMs: 60_000 });
  assert.equal(engine.claim(queuedCommand).terminal, "CUSTODY_QUEUED");
  now = new Date("2026-08-15T12:01:01.000Z");
  monotonicNow = 61_000;
  engine.expire();
  const retry = engine.claim(queuedCommand);
  assert.equal(retry.terminal, "CUSTODY_QUEUE_EXPIRED_KNOWN_NONCOMMIT");
  assert.equal(retry.resourcesAllocated, 0);
});

test("backward wall-clock movement cannot extend an active lease", async () => {
  let now = new Date("2026-08-15T12:00:00.000Z");
  let monotonicNow = 0;
  const config = activeConfig(await packageConfig());
  const engine = new CustodyEngine(config, { clock: () => now, monotonicClock: () => monotonicNow });
  const resource = [{ resourceId: "GUI_SESSION:edgardelacruz", mode: "EXCLUSIVE", units: 1 }];
  const active = accept(engine, engine.claim(claimFor(config, 61, resource, { leaseTtlMs: 20_000, hardTtlMs: 40_000 })));
  now = new Date("2026-08-15T11:00:00.000Z");
  monotonicNow = 41_000;
  assert.throws(() => engine.validateMutation({
    leaseId: active.leaseId,
    rootId: active.rootId,
    endpointId: active.endpointId,
    protocolEpoch: config.epochId,
    resourceId: resource[0].resourceId,
    fence: active.resources[0].fence,
    operationDigestSha256: active.operationIntentSha256
  }), /expired under the in-process monotonic clock/u);
  assert.deepEqual(engine.expire(), [active.leaseId]);
  assert.equal(engine.status().leases.find(({ leaseId }) => leaseId === active.leaseId).state, "EXPIRED_PENDING_RECONCILIATION");
});

test("restart closes unaccepted offers and queued claims as known noncommit", async () => {
  const config = activeConfig(await packageConfig());
  const engine = new CustodyEngine(config, { bootId: "boot_restart_known_noncommit_01" });
  const resource = [{ resourceId: "GUI_SESSION:edgardelacruz", mode: "EXCLUSIVE", units: 1 }];
  const offered = engine.claim(claimFor(config, 71, resource));
  const queuedCommand = claimFor(config, 72, resource);
  assert.equal(engine.claim(queuedCommand).terminal, "CUSTODY_QUEUED");
  assert.deepEqual(engine.restart("boot_restart_known_noncommit_02"), []);
  const offerAfterRestart = engine.status().leases.find(({ leaseId }) => leaseId === offered.leaseId);
  assert.equal(offerAfterRestart.state, "EXPIRED_SAFE");
  assert.equal(offerAfterRestart.terminal, "KNOWN_NONCOMMIT");
  assert.equal(engine.status().resources.find(({ resourceId }) => resourceId === resource[0].resourceId).quarantine, null);
  assert.equal(engine.claim(queuedCommand).terminal, "CUSTODY_QUEUE_RESTARTED_KNOWN_NONCOMMIT");
  assert.equal(engine.status().queue.length, 0);
});

test("clipboard state can never constitute handoff", async () => {
  const config = activeConfig(await packageConfig());
  const engine = new CustodyEngine(config);
  const resource = [{ resourceId: "GENERAL_PASTEBOARD:edgardelacruz", mode: "EXCLUSIVE", units: 1 }];
  const active = accept(engine, engine.claim(claimFor(config, 1, resource)));
  assert.throws(() => engine.prepareHandoffSuccessor({ predecessorLeaseId: active.leaseId, successorClaim: claimFor(config, 2, resource, { clipboardContents: "not authority" }) }, { successorAuthorizationEnvelopeSha256: "d".repeat(64) }), /unknown fields/u);
});
