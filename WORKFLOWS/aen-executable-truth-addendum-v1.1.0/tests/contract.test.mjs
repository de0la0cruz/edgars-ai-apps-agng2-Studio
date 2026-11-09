import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import {
  admitPen,
  assertArmScopedResource,
  assertDelegationSubset,
  assertEffectTransition,
  assertGeneratorAuthority,
  assertIdempotentReplay,
  assertOneShotPermit,
  assertSafeRouteAmendment,
  canonicalJson,
  compileLiveMap,
  compileTerminal,
  effectRequiresQuarantine,
  sha256,
  validateBroadcastEnvelope,
} from "../src/contract.mjs";

const DIGEST = "a".repeat(64);

test("effect transitions reject retry and require UNKNOWN quarantine", () => {
  assert.deepEqual(assertEffectTransition("ATTEMPTING", "UNKNOWN"), {
    from: "ATTEMPTING",
    to: "UNKNOWN",
    quarantineRequired: true,
  });
  assert.equal(effectRequiresQuarantine("UNKNOWN"), true);
  assert.throws(() => assertEffectTransition("UNKNOWN", "ATTEMPTING"), /Invalid effect transition/);
  assert.throws(() => assertEffectTransition("COMMITTED", "ATTEMPTING"), /Invalid effect transition/);
});

test("one-shot permit binds exact claim, key, epoch, revision, and time", () => {
  const claim = {
    claim_id: "claim-1",
    idempotency_key: "key-1",
    resource_epoch: 2,
    expected_revision: 7,
  };
  const permit = {
    claim_id: "claim-1",
    idempotency_key: "key-1",
    resource_epoch: 2,
    expected_revision: 7,
    one_shot: true,
    state: "ISSUED",
    expires_at: "2099-01-01T00:00:00.000Z",
  };
  assert.equal(assertOneShotPermit({ permit, claim }), true);
  assert.throws(
    () => assertOneShotPermit({ permit: { ...permit, state: "CONSUMED" }, claim }),
    /cannot start/,
  );
});

test("pen admission checks resource CAS, aggregate capacity, and conflicts", () => {
  const currentResource = {
    resource_key: "arm:A:source:app",
    resource_epoch: 3,
    revision: 9,
    reservation_state: "FREE",
  };
  const admitted = admitPen({
    rootId: "C0",
    capacityClass: "LOCAL_MUTATION",
    maxSlots: 2,
    activePens: [],
    resourceKey: currentResource.resource_key,
    operation: "WRITE",
    resourceEpoch: 3,
    expectedRevision: 9,
    currentResource,
  });
  assert.equal(admitted.committed_revision, 10);
  assert.equal(admitted.fence, null);

  assert.throws(
    () => admitPen({
      rootId: "C0",
      capacityClass: "LOCAL_MUTATION",
      maxSlots: 1,
      activePens: [{ accountable_root: "C0", capacity_class: "LOCAL_MUTATION", state: "ACTIVE", resource_key: "arm:A:source:other", operation: "WRITE", pen_id: "p1" }],
      resourceKey: currentResource.resource_key,
      operation: "WRITE",
      resourceEpoch: 3,
      expectedRevision: 9,
      currentResource,
    }),
    /ROOT_CAPACITY_EXHAUSTED/,
  );

  assert.throws(
    () => admitPen({
      rootId: "A0",
      capacityClass: "LOCAL_MUTATION",
      maxSlots: 2,
      activePens: [{ accountable_root: "C0", capacity_class: "LOCAL_MUTATION", state: "ACTIVE", resource_key: currentResource.resource_key, operation: "READ", pen_id: "p-read" }],
      resourceKey: currentResource.resource_key,
      operation: "WRITE",
      resourceEpoch: 3,
      expectedRevision: 9,
      currentResource,
    }),
    /INCOMPATIBLE_ACTIVE_PEN/,
  );
});

test("two readers may coexist but quarantine blocks every operation", () => {
  const base = {
    rootId: "A0",
    capacityClass: "VERIFICATION",
    maxSlots: 2,
    resourceKey: "arm:A:artifact:x",
    operation: "READ",
    resourceEpoch: 1,
    expectedRevision: 0,
  };
  assert.equal(
    admitPen({
      ...base,
      activePens: [{ accountable_root: "C0", capacity_class: "VERIFICATION", state: "ACTIVE", resource_key: base.resourceKey, operation: "READ", pen_id: "read-1" }],
      currentResource: { resource_key: base.resourceKey, resource_epoch: 1, revision: 0, reservation_state: "FREE" },
    }).admissible,
    true,
  );
  assert.throws(
    () => admitPen({
      ...base,
      activePens: [],
      currentResource: { resource_key: base.resourceKey, resource_epoch: 1, revision: 0, reservation_state: "QUARANTINED" },
    }),
    /RESOURCE_QUARANTINED/,
  );
});

test("child delegation can narrow but cannot enlarge its parent", () => {
  const parent = {
    accountable_root: "C0",
    allowed_operations: ["READ", "WRITE"],
    allowed_resource_prefixes: ["arm:A:source:"],
  };
  assert.equal(
    assertDelegationSubset(parent, {
      accountable_root: "C0",
      allowed_operations: ["READ"],
      allowed_resource_prefixes: ["arm:A:source:ui:"],
    }),
    true,
  );
  assert.throws(
    () => assertDelegationSubset(parent, {
      accountable_root: "C0",
      allowed_operations: ["CONTROL"],
      allowed_resource_prefixes: ["arm:A:source:"],
    }),
    /exceeds parent/,
  );
});

test("arm resources are namespace-bound and shared surfaces are explicit", () => {
  assert.equal(assertArmScopedResource("A", "arm:A:supabase:data"), true);
  assert.equal(assertArmScopedResource("B", "shared:aen-cosmos"), true);
  assert.throws(() => assertArmScopedResource("B", "arm:A:supabase:data"), /outside arm B/);
});

test("a provider invocation cannot elevate itself into architecture or production", () => {
  assert.equal(
    assertGeneratorAuthority({
      operation: "GENERATE_CANDIDATE",
      provider: "CLAUDE",
      effect_class: "MODEL_GENERATION_CANDIDATE_ONLY",
      granted_authorities: ["READ_DECLARED_INPUT", "RETURN_CANDIDATE_BYTES"],
    }),
    true,
  );
  assert.throws(
    () => assertGeneratorAuthority({
      operation: "GENERATE_CANDIDATE",
      provider: "GROK",
      effect_class: "MODEL_GENERATION_CANDIDATE_ONLY",
      granted_authorities: ["ARCHITECTURE_CUSTODY"],
    }),
    /forbidden authority/,
  );
});

test("terminal GREEN is conjunctive and UNKNOWN has priority", () => {
  const profile = {
    requires_zero_unknown_effects: true,
    requires_zero_unresolved_core: true,
    requires_joined_evidence: true,
    requirements: [{ requirement_id: "browser", required: true, requires_independent_verifier: true, freshness_seconds: 60 }],
  };
  const observation = {
    requirement_id: "browser",
    state: "VALID",
    epoch_id: "e2",
    artifact_digest: DIGEST,
    producer_root: "C0",
    verifier_root: "A0",
    observed_at: "2026-08-13T12:00:00.000Z",
  };
  assert.equal(
    compileTerminal({ profile, observations: [observation], epochId: "e2", artifactDigest: DIGEST, joinedEvidence: true, now: new Date("2026-08-13T12:00:30.000Z") }).state,
    "GREEN",
  );
  assert.equal(
    compileTerminal({ profile, observations: [observation], epochId: "e2", artifactDigest: DIGEST, joinedEvidence: true, unknownEffectIds: ["fx1"], now: new Date("2026-08-13T12:00:30.000Z") }).state,
    "QUARANTINED",
  );
  assert.equal(
    compileTerminal({ profile, observations: [], epochId: "e2", artifactDigest: DIGEST, joinedEvidence: false }).state,
    "BLOCKED",
  );
});

test("broadcast verifies exact bytes and idempotent replay", async () => {
  const envelope = JSON.parse(
    await readFile(resolve("examples/broadcast-envelope.json"), "utf8"),
  );
  assert.equal(validateBroadcastEnvelope(envelope).valid, true);
  assert.equal(assertIdempotentReplay(envelope, { ...envelope, message_id: "msg_replay" }).replay, true);
  assert.throws(
    () => assertIdempotentReplay(envelope, { ...envelope, payload_digest: "b".repeat(64) }),
    /IDEMPOTENCY_COLLISION/,
  );
  assert.throws(
    () => validateBroadcastEnvelope({ ...envelope, contains_executable_instruction: true }),
    /executable instructions/,
  );
});

test("safe route amendment preserves all constitutional invariants", () => {
  const valid = Object.fromEntries(
    [
      "preserved_accountable_office",
      "preserved_forbidden_boundaries",
      "preserved_effect_class",
      "preserved_evidence_predicates",
      "preserved_terminal_meaning",
    ].map((key) => [key, true]),
  );
  assert.equal(assertSafeRouteAmendment(valid), true);
  assert.throws(() => assertSafeRouteAmendment({ ...valid, preserved_terminal_meaning: false }), /Unsafe route amendment/);
});

test("live map selects newest admissible epoch/revision and retains quarantine", () => {
  const result = compileLiveMap([
    { subject_key: "task:x", epoch: 1, revision: 5, state: "GREEN", occurred_at: "2026-01-01T00:00:00Z", admissible: true },
    { subject_key: "task:x", epoch: 2, revision: 0, state: "QUARANTINED", occurred_at: "2026-02-01T00:00:00Z", admissible: true },
    { subject_key: "task:x", epoch: 3, revision: 0, state: "GREEN", occurred_at: "2026-03-01T00:00:00Z", admissible: false },
  ]);
  assert.equal(result.subjects["task:x"].state, "QUARANTINED");
  assert.deepEqual(result.unknown_subjects, ["task:x"]);
  assert.equal(result.map_digest, sha256(canonicalJson(result.subjects)));
});
