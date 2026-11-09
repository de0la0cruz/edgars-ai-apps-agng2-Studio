import { mkdtemp, readFile, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

import { cloneJson, parseJsonStrict, sha256Json } from "../src/canonical.mjs";

export async function canonicalScratch(prefix) {
  return realpath(await mkdtemp(resolve(tmpdir(), prefix)));
}

export async function packageConfig() {
  return parseJsonStrict(await readFile(resolve("config/host-bound.v1.0.json"), "utf8"), "test config");
}

export function activeConfig(base, overrides = {}) {
  const config = cloneJson(base);
  config.runtimeMode = "ACTIVE";
  config.allowActivation = true;
  config.policy.requireSignedCommands = false;
  const enforcementByResource = config.resourceCatalog
    .filter(({ kind }) => kind !== "DYNAMIC_TEMPLATE")
    .map(({ resourceId }) => ({ resourceId, level: "COOPERATIVE_FENCED", bypassCount: 1, evidenceSha256: "d".repeat(64) }))
    .sort((a, b) => a.resourceId.localeCompare(b.resourceId));
  config.activation = {
    recordSha256: "a".repeat(64),
    verificationReceiptSha256: "b".repeat(64),
    aenApprovalReceiptSha256: "c".repeat(64),
    activatedAtUtc: "2026-08-15T12:00:00.000Z",
    authorizationStrength: "PROCEDURAL_OWNER_KEY_SIGNATURE_OPAQUE_AEN_RECEIPT_DIGEST",
    ownerKeyId: "owner_test_key",
    ownerPublicKeySpkiSha256: "e".repeat(64),
    enforcementByResource,
    weakestEnforcementLevel: "COOPERATIVE_FENCED"
  };
  return Object.assign(config, overrides);
}

export function claimFor(config, number, resources, overrides = {}) {
  const rootId = overrides.rootId ?? ["C0", "A0", "G0"][number % 3];
  const endpointId = config.roots.find((root) => root.rootId === rootId).endpointId;
  const claim = {
    requestId: `request_${String(number).padStart(4, "0")}`,
    idempotencyKey: `idem_${String(number).padStart(4, "0")}`,
    rootId,
    endpointId,
    workOrderId: "wo_sector10_test",
    taskId: `task_${String(number).padStart(4, "0")}`,
    protocolEpoch: config.epochId,
    aenBindingSha256: "1".repeat(64),
    operationClass: "LOCAL_FIXTURE",
    operationIntentSha256: "5".repeat(64),
    expectedPoststateSha256: "2".repeat(64),
    readbackClass: "FIXTURE_READBACK",
    priorityClass: overrides.priorityClass ?? "NORMAL",
    leaseTtlMs: overrides.leaseTtlMs ?? 20_000,
    hardTtlMs: overrides.hardTtlMs ?? 60_000,
    resources,
    ...overrides,
    rootId,
    endpointId,
    resources
  };
  delete claim.marker;
  const { payloadSha256: ignored, ...body } = claim;
  claim.payloadSha256 = sha256Json(body);
  return claim;
}

export function accept(engine, lease) {
  return engine.accept({ leaseId: lease.leaseId, rootId: lease.rootId, endpointId: lease.endpointId, offerScopeDigestSha256: lease.scopeDigestSha256 });
}

let readbackCounter = 0;

export function submitIndependentReadback(engine, lease, outcome = "LOCAL_POSTSTATE_ESTABLISHED", overrides = {}) {
  readbackCounter += 1;
  const verifier = engine.config.roots.find(({ rootId, endpointId }) => rootId !== lease.rootId || endpointId !== lease.endpointId);
  const now = engine.clock().getTime();
  return engine.submitReadback({
    readbackId: `readback_${readbackCounter.toString(16).padStart(32, "0")}`,
    leaseId: lease.leaseId,
    verifierRootId: verifier.rootId,
    verifierEndpointId: verifier.endpointId,
    protocolEpoch: engine.config.epochId,
    outcome,
    operationIntentSha256: lease.operationIntentSha256,
    expectedPoststateSha256: lease.expectedPoststateSha256,
    resources: lease.resources.map(({ resourceId, fence }) => ({ resourceId, fence })),
    readbackSha256: "a".repeat(64),
    independenceEvidenceSha256: "b".repeat(64),
    aenBindingSha256: "c".repeat(64),
    observedAtUtc: new Date(now - 1_000).toISOString(),
    expiresAtUtc: new Date(now + 60_000).toISOString(),
    ...overrides
  }, { verifierAuthorizationEnvelopeSha256: "d".repeat(64) });
}

export function closeWithIndependentReadback(engine, lease, outcome = "LOCAL_POSTSTATE_ESTABLISHED", overrides = {}) {
  const readback = submitIndependentReadback(engine, lease, outcome, overrides.readback ?? {});
  return engine.close({
    leaseId: lease.leaseId,
    rootId: lease.rootId,
    endpointId: lease.endpointId,
    outcome,
    readbackId: readback.readbackId,
    readbackReceiptSha256: readback.readbackReceiptSha256
  });
}
