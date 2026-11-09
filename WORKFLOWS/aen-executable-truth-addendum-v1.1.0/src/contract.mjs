import { createHash } from "node:crypto";

export const ROOTS = Object.freeze(["C0", "A0", "G0"]);
export const MODEL_PROVIDERS = Object.freeze(["CODEX", "CLAUDE", "GROK"]);
export const ACTIVE_PEN_STATES = new Set(["OFFERED", "ACCEPTED", "ACTIVE"]);
export const RESERVING_PEN_STATES = new Set([
  "OFFERED",
  "ACCEPTED",
  "ACTIVE",
  "QUARANTINED",
]);
export const EXCLUSIVE_OPERATIONS = new Set(["WRITE", "EXECUTE", "CONTROL", "EFFECT"]);

export const EFFECT_TRANSITIONS = Object.freeze({
  NOT_ATTEMPTED: Object.freeze(["ATTEMPTING"]),
  ATTEMPTING: Object.freeze(["KNOWN_NONCOMMIT", "COMMITTED", "UNKNOWN"]),
  UNKNOWN: Object.freeze(["RECONCILING"]),
  RECONCILING: Object.freeze(["KNOWN_NONCOMMIT", "COMMITTED", "UNKNOWN"]),
  KNOWN_NONCOMMIT: Object.freeze([]),
  COMMITTED: Object.freeze([]),
});

function canonicalValue(value) {
  if (Array.isArray(value)) return value.map(canonicalValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, canonicalValue(value[key])]),
    );
  }
  return value;
}

export function canonicalJson(value) {
  return JSON.stringify(canonicalValue(value));
}

export function sha256(value) {
  const bytes = Buffer.isBuffer(value) ? value : Buffer.from(String(value), "utf8");
  return createHash("sha256").update(bytes).digest("hex");
}

export function assertRoot(rootId, label = "root") {
  if (!ROOTS.includes(rootId)) {
    throw new Error(`${label} must be C0, A0, or G0.`);
  }
  return rootId;
}

export function assertEffectTransition(from, to) {
  const allowed = EFFECT_TRANSITIONS[from];
  if (!allowed) throw new Error(`Unknown effect state '${from}'.`);
  if (!EFFECT_TRANSITIONS[to]) throw new Error(`Unknown effect state '${to}'.`);
  if (!allowed.includes(to)) {
    throw new Error(`Invalid effect transition ${from} -> ${to}.`);
  }
  return { from, to, quarantineRequired: to === "UNKNOWN" || to === "RECONCILING" };
}

export function effectRequiresQuarantine(state) {
  return state === "UNKNOWN" || state === "RECONCILING";
}

export function assertOneShotPermit({ permit, claim, now = new Date() }) {
  if (!permit || !claim) throw new Error("Permit and claim are required.");
  if (permit.claim_id !== claim.claim_id) throw new Error("Permit does not bind the claim.");
  if (permit.one_shot !== true) throw new Error("External effect permit must be one-shot.");
  if (!new Set(["ISSUED", "CLAIMED"]).has(permit.state)) {
    throw new Error(`Permit state '${permit.state}' cannot start an effect.`);
  }
  if (permit.idempotency_key !== claim.idempotency_key) {
    throw new Error("Permit idempotency key does not bind the claim.");
  }
  if (permit.resource_epoch !== claim.resource_epoch || permit.expected_revision !== claim.expected_revision) {
    throw new Error("Permit resource epoch/revision is stale or mismatched.");
  }
  if (Date.parse(permit.expires_at) <= now.getTime()) throw new Error("Permit is expired.");
  return true;
}

function operationsConflict(left, right) {
  return EXCLUSIVE_OPERATIONS.has(left) || EXCLUSIVE_OPERATIONS.has(right);
}

export function admitPen({
  rootId,
  capacityClass,
  maxSlots,
  activePens,
  resourceKey,
  operation,
  resourceEpoch,
  expectedRevision,
  currentResource,
}) {
  assertRoot(rootId);
  if (!Number.isInteger(maxSlots) || maxSlots < 0) throw new Error("maxSlots must be a nonnegative integer.");
  if (!currentResource || currentResource.resource_key !== resourceKey) {
    throw new Error("Resource is not registered.");
  }
  if (
    currentResource.resource_epoch !== resourceEpoch ||
    currentResource.revision !== expectedRevision
  ) {
    throw new Error("STALE_RESOURCE_EPOCH_OR_REVISION");
  }
  if (currentResource.reservation_state === "QUARANTINED") {
    throw new Error("RESOURCE_QUARANTINED");
  }

  const pens = activePens ?? [];
  const usedSlots = pens.filter(
    (pen) =>
      pen.accountable_root === rootId &&
      pen.capacity_class === capacityClass &&
      ACTIVE_PEN_STATES.has(pen.state),
  ).length;
  if (usedSlots >= maxSlots) throw new Error("ROOT_CAPACITY_EXHAUSTED");

  const conflict = pens.find(
    (pen) =>
      pen.resource_key === resourceKey &&
      RESERVING_PEN_STATES.has(pen.state) &&
      operationsConflict(pen.operation, operation),
  );
  if (conflict) throw new Error(`INCOMPATIBLE_ACTIVE_PEN:${conflict.pen_id}`);

  return {
    admissible: true,
    root_id: rootId,
    resource_key: resourceKey,
    operation,
    resource_epoch: resourceEpoch,
    expected_revision: expectedRevision,
    committed_revision: expectedRevision + 1,
    fence: null,
    fenceRule: "ASSIGN_INSIDE_COMMITTED_TRANSACTION",
  };
}

export function assertDelegationSubset(parent, child) {
  if (!parent || !child) throw new Error("Parent and child delegations are required.");
  if (parent.accountable_root !== child.accountable_root) {
    throw new Error("Child cannot change its accountable root.");
  }
  const parentOperations = new Set(parent.allowed_operations ?? []);
  for (const operation of child.allowed_operations ?? []) {
    if (!parentOperations.has(operation)) {
      throw new Error(`Child operation '${operation}' exceeds parent delegation.`);
    }
  }
  const parentPrefixes = parent.allowed_resource_prefixes ?? [];
  for (const childPrefix of child.allowed_resource_prefixes ?? []) {
    if (!parentPrefixes.some((parentPrefix) => childPrefix.startsWith(parentPrefix))) {
      throw new Error(`Child resource prefix '${childPrefix}' exceeds parent delegation.`);
    }
  }
  return true;
}

export function assertArmScopedResource(armId, resourceKey) {
  if (!/^[A-Z][A-Z0-9_-]{0,15}$/.test(armId)) throw new Error("Invalid arm ID.");
  if (resourceKey.startsWith("shared:")) return true;
  if (!resourceKey.startsWith(`arm:${armId}:`)) {
    throw new Error(`Resource '${resourceKey}' is outside arm ${armId}.`);
  }
  return true;
}

export function assertGeneratorAuthority(task) {
  if (!task || task.operation !== "GENERATE_CANDIDATE") {
    throw new Error("Generator task must use GENERATE_CANDIDATE.");
  }
  if (!MODEL_PROVIDERS.includes(task.provider)) throw new Error("Unsupported model provider.");
  if (task.effect_class !== "MODEL_GENERATION_CANDIDATE_ONLY") {
    throw new Error("Generator effect class exceeds candidate generation.");
  }
  const forbidden = new Set([
    "ARCHITECTURE_CUSTODY",
    "SUPABASE_CONTROL",
    "NETLIFY_PRODUCTION",
    "COSMOS_WRITE",
    "OWNER_RATIFICATION",
    "SELF_VERIFICATION",
  ]);
  const leaked = (task.granted_authorities ?? []).find((authority) => forbidden.has(authority));
  if (leaked) throw new Error(`Generator was granted forbidden authority '${leaked}'.`);
  return true;
}

function isFresh(observation, requirement, nowMs) {
  if (observation.valid_until && Date.parse(observation.valid_until) < nowMs) return false;
  const freshness = Number(requirement.freshness_seconds ?? 0);
  if (freshness === 0) return true;
  const observedAt = Date.parse(observation.observed_at);
  return Number.isFinite(observedAt) && nowMs - observedAt <= freshness * 1000;
}

export function compileTerminal({
  profile,
  observations,
  epochId,
  artifactDigest,
  unknownEffectIds = [],
  unresolvedCoreRows = [],
  joinedEvidence = false,
  now = new Date(),
}) {
  if (!profile || !Array.isArray(profile.requirements)) throw new Error("Terminal profile is required.");
  const failures = [];
  const missing = [];
  const nowMs = now.getTime();

  for (const requirement of profile.requirements) {
    if (requirement.required === false) continue;
    const candidates = (observations ?? []).filter(
      (observation) => observation.requirement_id === requirement.requirement_id,
    );
    const current = candidates.find(
      (observation) =>
        observation.state === "VALID" &&
        observation.epoch_id === epochId &&
        observation.artifact_digest === artifactDigest &&
        isFresh(observation, requirement, nowMs) &&
        (!requirement.requires_independent_verifier ||
          (observation.verifier_root && observation.verifier_root !== observation.producer_root)),
    );
    if (current) continue;
    if (candidates.some((observation) => observation.state === "INVALID")) {
      failures.push(requirement.requirement_id);
    } else {
      missing.push(requirement.requirement_id);
    }
  }

  if (profile.requires_joined_evidence && !joinedEvidence) missing.push("JOINED_EVIDENCE");
  if (profile.requires_zero_unresolved_core !== false && unresolvedCoreRows.length) {
    missing.push(...unresolvedCoreRows.map((row) => `UNRESOLVED:${row}`));
  }

  let state = "GREEN";
  if (profile.requires_zero_unknown_effects !== false && unknownEffectIds.length) state = "QUARANTINED";
  else if (failures.length) state = "RED";
  else if (missing.length) state = "BLOCKED";

  return {
    state,
    failures: [...new Set(failures)].sort(),
    missing: [...new Set(missing)].sort(),
    unknown_effect_ids: [...new Set(unknownEffectIds)].sort(),
    artifact_digest: artifactDigest,
    epoch_id: epochId,
  };
}

export function validateBroadcastEnvelope(envelope, { now = new Date() } = {}) {
  const required = [
    "message_id",
    "correlation_id",
    "idempotency_key",
    "origin_root",
    "origin_endpoint",
    "accountable_root",
    "recipient_roots",
    "arm_id",
    "epoch_id",
    "ledger_head_seq",
    "resource_revisions",
    "task_id",
    "payload_bytes",
    "payload_digest",
    "authority_digest",
    "scope_digest",
    "effect_class",
    "expires_at",
  ];
  for (const key of required) {
    if (envelope?.[key] === undefined || envelope?.[key] === null) {
      throw new Error(`Broadcast envelope is missing '${key}'.`);
    }
  }
  assertRoot(envelope.origin_root, "origin_root");
  assertRoot(envelope.accountable_root, "accountable_root");
  if (envelope.origin_root !== envelope.accountable_root) {
    throw new Error("Origin root and accountable root must agree; children use the root identity plus endpoint.");
  }
  for (const recipient of envelope.recipient_roots) assertRoot(recipient, "recipient_root");
  if (envelope.contains_executable_instruction !== false) {
    throw new Error("Broadcast payload may not contain executable instructions.");
  }
  if (envelope.contains_secret !== false) throw new Error("Broadcast payload may not contain secrets.");
  if (sha256(envelope.payload_bytes) !== envelope.payload_digest) {
    throw new Error("Broadcast payload digest mismatch.");
  }
  if (Date.parse(envelope.expires_at) <= now.getTime()) throw new Error("Broadcast envelope is expired.");
  if (!Number.isInteger(envelope.ledger_head_seq) || envelope.ledger_head_seq < 0) {
    throw new Error("Invalid ledger head sequence.");
  }
  return { valid: true, envelope_digest: sha256(canonicalJson(envelope)) };
}

export function assertIdempotentReplay(existing, incoming) {
  if (existing.idempotency_key !== incoming.idempotency_key) return { replay: false };
  if (existing.payload_digest !== incoming.payload_digest) {
    throw new Error("IDEMPOTENCY_COLLISION_DIFFERENT_BYTES");
  }
  return { replay: true, prior_message_id: existing.message_id };
}

export function assertSafeRouteAmendment(amendment) {
  const invariants = [
    "preserved_accountable_office",
    "preserved_forbidden_boundaries",
    "preserved_effect_class",
    "preserved_evidence_predicates",
    "preserved_terminal_meaning",
  ];
  const missing = invariants.filter((key) => amendment?.[key] !== true);
  if (missing.length) throw new Error(`Unsafe route amendment: ${missing.join(", ")}.`);
  return true;
}

export function compileLiveMap(events) {
  const selected = new Map();
  for (const event of events ?? []) {
    if (!event.admissible) continue;
    const current = selected.get(event.subject_key);
    const candidateOrder = [Number(event.epoch), Number(event.revision), Date.parse(event.occurred_at)];
    const currentOrder = current
      ? [Number(current.epoch), Number(current.revision), Date.parse(current.occurred_at)]
      : [-1, -1, -1];
    const newer = candidateOrder.some((value, index) => {
      if (value > currentOrder[index]) return currentOrder.slice(0, index).every((v, i) => v === candidateOrder[i]);
      return false;
    });
    if (!current || newer) selected.set(event.subject_key, event);
  }
  const subjects = Object.fromEntries(
    [...selected.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, event]) => [key, event]),
  );
  const unknown = Object.values(subjects)
    .filter((event) => event.state === "UNKNOWN" || event.state === "QUARANTINED")
    .map((event) => event.subject_key)
    .sort();
  return {
    subjects,
    unknown_subjects: unknown,
    map_digest: sha256(canonicalJson(subjects)),
  };
}
