import { canonicalJson, newId, sha256 } from "./canonical.mjs";
import { assertExactKeys, assertIsoUtc, assertSafeText, assertSha256, secretFindings } from "./security.mjs";

export const LANE_RE = /^(MINI|AIR)\/[A-Z][A-Z0-9_-]{0,31}$/;
export const MESSAGE_RE = /^ismsg_[0-9a-f]{32}$/;
export const NODE_RE = /^[A-Z][A-Z0-9_.:-]{0,127}$/;
export const ZERO_SHA256 = "0".repeat(64);

export function assertLane(value, label = "lane") {
  if (typeof value !== "string" || !LANE_RE.test(value)) throw new Error(`${label} is not a host-qualified lane.`);
  return value;
}

function uniqueStrings(value, label, { min = 0, max = 64, test = null } = {}) {
  if (!Array.isArray(value) || value.length < min || value.length > max) throw new Error(`${label} has invalid cardinality.`);
  const out = value.map((item, index) => {
    if (typeof item !== "string" || (test && !test.test(item))) throw new Error(`${label}[${index}] is invalid.`);
    return item;
  });
  if (new Set(out).size !== out.length) throw new Error(`${label} contains duplicates.`);
  return out;
}

export function normalizeCriticalMap(input) {
  if (!input || typeof input !== "object" || !Array.isArray(input.nodes)) throw new Error("CRITICAL_MAP_INVALID");
  const nodes = {};
  for (const raw of input.nodes) {
    if (!raw || typeof raw !== "object") throw new Error("CRITICAL_MAP_NODE_INVALID");
    const id = raw.id;
    if (typeof id !== "string" || !NODE_RE.test(id) || nodes[id]) throw new Error(`CRITICAL_MAP_NODE_ID_INVALID:${id}`);
    const dependsOn = uniqueStrings(raw.depends_on ?? [], `${id}.depends_on`, { test: NODE_RE });
    nodes[id] = {
      id,
      lane: typeof raw.lane === "string" ? raw.lane : "UNBOUND",
      title: assertSafeText(raw.title, `${id}.title`, 1024, false),
      effect_class: assertSafeText(raw.effect_class, `${id}.effect_class`, 64, false),
      depends_on: dependsOn,
      terminal: assertSafeText(raw.terminal, `${id}.terminal`, 128, false)
    };
  }
  for (const node of Object.values(nodes)) for (const dependency of node.depends_on) if (!nodes[dependency]) throw new Error(`CRITICAL_MAP_UNKNOWN_DEPENDENCY:${node.id}:${dependency}`);
  detectCycle(nodes);
  return {
    protocol: typeof input.protocol === "string" ? input.protocol : "UNKNOWN",
    status: typeof input.status === "string" ? input.status : "UNKNOWN",
    digest: sha256(canonicalJson(input)),
    nodes
  };
}

function detectCycle(nodes) {
  const visiting = new Set();
  const visited = new Set();
  function visit(id) {
    if (visiting.has(id)) throw new Error(`CRITICAL_MAP_CYCLE:${id}`);
    if (visited.has(id)) return;
    visiting.add(id);
    for (const dependency of nodes[id].depends_on) visit(dependency);
    visiting.delete(id);
    visited.add(id);
  }
  for (const id of Object.keys(nodes)) visit(id);
}

export function validatePolicy(policy) {
  if (policy?.protocol !== "AGNG-INBOX-SYMPHONY/1.0.0") throw new Error("POLICY_PROTOCOL_INVALID");
  if (!policy.limits || !policy.automatic_effect_classes || !policy.held_effect_classes || !policy.relation_types) throw new Error("POLICY_SHAPE_INVALID");
  return policy;
}

export function validateHostBinding(config, policy, criticalMap) {
  if (config?.protocol !== policy.protocol) throw new Error("HOST_BINDING_PROTOCOL_INVALID");
  if (config.status !== "AEN_ADMITTED_ACTIVE") throw new Error("HOST_BINDING_NOT_ACTIVE");
  if (!["MINI", "AIR"].includes(config.host_role)) throw new Error("HOST_ROLE_INVALID");
  for (const name of ["runtime_root", "project_root", "journal_path", "socket_path", "critical_map_path"]) if (typeof config[name] !== "string" || !config[name].startsWith("/")) throw new Error(`HOST_ABSOLUTE_PATH_REQUIRED:${name}`);
  assertSha256(config.role_map_sha256, "role_map_sha256");
  assertSha256(config.critical_map_sha256, "critical_map_sha256");
  if (config.critical_map_sha256 !== criticalMap.digest) throw new Error("CRITICAL_MAP_DIGEST_DRIFT");
  assertSha256(config.owner_authorization_sha256, "owner_authorization_sha256");
  assertSha256(config.activation_publication_sha256, "activation_publication_sha256");
  assertIsoUtc(config.expires_at_utc, "expires_at_utc");
  if (Date.parse(config.expires_at_utc) <= Date.now()) throw new Error("HOST_BINDING_EXPIRED");
  const lanes = uniqueStrings(config.lanes, "lanes", { min: 3, max: 18, test: LANE_RE });
  const current = lanes.filter((lane) => lane.startsWith(`${config.host_role}/`));
  if (current.length < 3) throw new Error("HOST_BINDING_ROOT_SET_INCOMPLETE");
  uniqueStrings(config.state_importers, "state_importers", { min: 1, max: 3, test: LANE_RE });
  uniqueStrings(config.transport_operators, "transport_operators", { min: 1, max: 6, test: LANE_RE });
  if (!config.transport_operators.some((lane) => lane.startsWith(`${config.host_role}/`))) throw new Error("LOCAL_TRANSPORT_OPERATOR_REQUIRED");
  uniqueStrings(config.approver_offices, "approver_offices", { min: 3, max: 3, test: LANE_RE });
  return config;
}

export function computeIdempotencyKey(draft) {
  const material = {
    origin_lane: draft.origin_lane,
    audience: [...draft.audience].sort(),
    action_owner: draft.action_owner,
    title: draft.title,
    body_sha256: sha256(draft.body),
    sensitivity: draft.sensitivity,
    effect_class: draft.effect_class,
    work: draft.work,
    relations: draft.relations,
    requires_attesters: [...draft.requires_attesters].sort(),
    return_to: [...draft.return_to].sort(),
    capsule_refs: draft.capsule_refs,
    correlation: draft.correlation
  };
  return sha256(canonicalJson(material));
}

export function buildMessage(draft, policy, now = new Date()) {
  assertExactKeys(draft,
    ["origin_lane", "audience", "action_owner", "title", "body", "sensitivity", "effect_class", "work", "relations", "requires_attesters", "return_to", "capsule_refs", "correlation"],
    ["message_id", "created_at_utc", "idempotency_key"], "message draft");
  const message = {
    schema_version: "1.0.0",
    protocol: policy.protocol,
    message_id: draft.message_id ?? newId("ismsg"),
    created_at_utc: draft.created_at_utc ?? now.toISOString(),
    origin_lane: draft.origin_lane,
    audience: draft.audience,
    action_owner: draft.action_owner,
    title: draft.title,
    body: draft.body,
    sensitivity: draft.sensitivity,
    effect_class: draft.effect_class,
    work: draft.work,
    relations: draft.relations,
    requires_attesters: draft.requires_attesters,
    return_to: draft.return_to,
    capsule_refs: draft.capsule_refs,
    correlation: draft.correlation,
    idempotency_key: draft.idempotency_key ?? computeIdempotencyKey(draft)
  };
  validateMessage(message, policy);
  return message;
}

export function validateMessage(message, policy) {
  assertExactKeys(message,
    ["schema_version", "protocol", "message_id", "created_at_utc", "origin_lane", "audience", "action_owner", "title", "body", "sensitivity", "effect_class", "work", "relations", "requires_attesters", "return_to", "capsule_refs", "correlation", "idempotency_key"], [], "message");
  if (message.schema_version !== "1.0.0" || message.protocol !== policy.protocol || !MESSAGE_RE.test(message.message_id)) throw new Error("MESSAGE_PROTOCOL_OR_ID_INVALID");
  assertIsoUtc(message.created_at_utc, "message.created_at_utc");
  assertLane(message.origin_lane, "message.origin_lane");
  uniqueStrings(message.audience, "message.audience", { min: 1, max: 18, test: LANE_RE });
  assertLane(message.action_owner, "message.action_owner");
  if (!message.audience.includes(message.action_owner)) throw new Error("MESSAGE_ACTION_OWNER_NOT_IN_AUDIENCE");
  assertSafeText(message.title, "message.title", 512, false);
  assertSafeText(message.body, "message.body", policy.limits.max_message_bytes, true);
  if (!["PUBLIC_AGENT_FORUM", "RESTRICTED_HEADER_ONLY"].includes(message.sensitivity)) throw new Error("MESSAGE_SENSITIVITY_INVALID");
  if (![...policy.automatic_effect_classes, ...policy.held_effect_classes].includes(message.effect_class)) throw new Error("MESSAGE_EFFECT_CLASS_INVALID");
  validateWork(message.work);
  if (!Array.isArray(message.relations) || message.relations.length > policy.limits.max_edges_per_message) throw new Error("MESSAGE_RELATIONS_INVALID");
  message.relations.forEach((edge, index) => validateRelation(edge, policy, `message.relations[${index}]`));
  uniqueStrings(message.requires_attesters, "message.requires_attesters", { max: 18, test: LANE_RE });
  uniqueStrings(message.return_to, "message.return_to", { min: 1, max: 18, test: LANE_RE });
  if (!Array.isArray(message.capsule_refs) || message.capsule_refs.length > 64) throw new Error("MESSAGE_CAPSULE_REFS_INVALID");
  for (const [index, ref] of message.capsule_refs.entries()) {
    assertExactKeys(ref, ["sha256", "media_type", "bytes"], ["path_hint"], `capsule_refs[${index}]`);
    assertSha256(ref.sha256, `capsule_refs[${index}].sha256`);
    assertSafeText(ref.media_type, `capsule_refs[${index}].media_type`, 128, false);
    if (!Number.isInteger(ref.bytes) || ref.bytes < 0 || ref.bytes > policy.limits.max_capsule_bytes) throw new Error("CAPSULE_SIZE_INVALID");
    if (ref.path_hint !== undefined) assertSafeText(ref.path_hint, `capsule_refs[${index}].path_hint`, 512, false);
  }
  validateCorrelation(message.correlation, policy);
  assertSha256(message.idempotency_key, "message.idempotency_key");
  if (message.idempotency_key !== computeIdempotencyKey(message)) throw new Error("MESSAGE_IDEMPOTENCY_KEY_MISMATCH");
  const headerText = `${message.title}\n${message.work.node_id}\n${message.work.worktree_id}`;
  if (policy.privacy.forbid_secrets_in_headers && secretFindings(headerText).length) throw new Error("SECRET_IN_MESSAGE_HEADER");
  if (message.sensitivity === "PUBLIC_AGENT_FORUM" && secretFindings(message.body).length) throw new Error("SECRET_IN_PUBLIC_MESSAGE_BODY");
  return message;
}

function validateWork(work) {
  assertExactKeys(work, ["critical_map_sha256", "node_id", "worktree_id", "worktree_revision", "source_revision", "expected_terminal"], [], "message.work");
  assertSha256(work.critical_map_sha256, "work.critical_map_sha256");
  if (!NODE_RE.test(work.node_id)) throw new Error("WORK_NODE_ID_INVALID");
  assertSafeText(work.worktree_id, "work.worktree_id", 256, false);
  assertSha256(work.worktree_revision, "work.worktree_revision");
  assertSha256(work.source_revision, "work.source_revision");
  assertSafeText(work.expected_terminal, "work.expected_terminal", 128, false);
}

function validateRelation(edge, policy, label) {
  assertExactKeys(edge, ["relation", "from_node", "to_node", "status", "evidence_sha256"], [], label);
  if (!policy.relation_types.includes(edge.relation) || !NODE_RE.test(edge.from_node) || !NODE_RE.test(edge.to_node) || !policy.edge_statuses.includes(edge.status)) throw new Error(`${label} invalid.`);
  assertSha256(edge.evidence_sha256, `${label}.evidence_sha256`);
  if (edge.relation === "UNRELATED" && edge.from_node === edge.to_node) throw new Error("SELF_UNRELATED_EDGE_INVALID");
}

function validateCorrelation(value, policy) {
  assertExactKeys(value, ["trace_id", "causation_id", "parent_message_ids", "hop_count"], [], "message.correlation");
  if (!/^[0-9a-f]{32}$/.test(value.trace_id)) throw new Error("TRACE_ID_INVALID");
  if (!(value.causation_id === null || MESSAGE_RE.test(value.causation_id))) throw new Error("CAUSATION_ID_INVALID");
  uniqueStrings(value.parent_message_ids, "parent_message_ids", { max: 64, test: MESSAGE_RE });
  if (!Number.isInteger(value.hop_count) || value.hop_count < 0 || value.hop_count > policy.limits.max_hops) throw new Error("HOP_COUNT_INVALID");
}

export function safeForumMessage(message, actor = null) {
  const base = {
    message_id: message.message_id,
    created_at_utc: message.created_at_utc,
    origin_lane: message.origin_lane,
    audience: message.audience,
    action_owner: message.action_owner,
    title: message.title,
    sensitivity: message.sensitivity,
    effect_class: message.effect_class,
    work: message.work,
    relations: message.relations,
    requires_attesters: message.requires_attesters,
    return_to: message.return_to,
    capsule_refs: message.capsule_refs,
    correlation: message.correlation,
    idempotency_key: message.idempotency_key
  };
  return message.sensitivity === "PUBLIC_AGENT_FORUM" ? { ...base, body: message.body } : { ...base, body: null, body_sha256: sha256(message.body) };
}

export function validateNodeStateImport(input, config, criticalMap) {
  assertExactKeys(input, ["node_id", "lifecycle", "source_current", "custody_available", "capacity_available", "permit_current", "quarantined", "finalized", "authority_receipt_sha256", "worktree_revision", "source_revision"], [], "node state import");
  if (!criticalMap.nodes[input.node_id]) throw new Error("NODE_STATE_UNKNOWN_NODE");
  if (!["QUEUED", "LEASED", "WORKING", "AWAITING_ATTESTATION", "HELD", "QUARANTINED", "RETRYABLE", "UNKNOWN", "SUCCEEDED", "FAILED", "EXPIRED"].includes(input.lifecycle)) throw new Error("NODE_STATE_LIFECYCLE_INVALID");
  for (const key of ["source_current", "custody_available", "capacity_available", "permit_current", "quarantined", "finalized"]) if (typeof input[key] !== "boolean") throw new Error(`NODE_STATE_BOOLEAN_REQUIRED:${key}`);
  for (const key of ["authority_receipt_sha256", "worktree_revision", "source_revision"]) assertSha256(input[key], key);
  return input;
}
