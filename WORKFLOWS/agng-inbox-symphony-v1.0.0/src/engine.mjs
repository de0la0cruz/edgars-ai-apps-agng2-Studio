import { canonicalJson, newId, sha256 } from "./canonical.mjs";
import { assertLane, buildMessage, safeForumMessage, validateMessage, validateNodeStateImport } from "./model.mjs";
import { assertExactKeys, assertSha256 } from "./security.mjs";

const FINAL_STATES = new Set(["SUCCEEDED", "FAILED"]);

export class InboxEngine {
  constructor({ policy, config, criticalMap, store }) {
    this.policy = policy;
    this.config = config;
    this.criticalMap = criticalMap;
    this.store = store;
    this.state = emptyState();
  }

  async init() {
    const events = await this.store.init();
    for (const event of events) applyEvent(this.state, event);
    return this.snapshot();
  }

  assertKnownLane(lane) {
    assertLane(lane);
    if (!this.config.lanes.includes(lane)) throw new Error(`LANE_NOT_BOUND:${lane}`);
    return lane;
  }

  async ingest(actor, draft, now = new Date()) {
    this.assertKnownLane(actor);
    const message = draft.protocol ? validateMessage(draft, this.policy) : buildMessage(draft, this.policy, now);
    if (actor !== message.origin_lane) throw new Error("INGEST_ACTOR_MUST_EQUAL_ORIGIN");
    for (const lane of [message.origin_lane, ...message.audience, ...message.requires_attesters, ...message.return_to]) this.assertKnownLane(lane);
    if (message.work.critical_map_sha256 !== this.criticalMap.digest) throw new Error("MESSAGE_CRITICAL_MAP_DRIFT");
    if (!this.criticalMap.nodes[message.work.node_id]) throw new Error("MESSAGE_NODE_NOT_IN_CRITICAL_MAP");
    const duplicateId = this.state.idempotency[message.idempotency_key];
    if (duplicateId) {
      const prior = this.state.messages[duplicateId].message;
      return { terminal: "DUPLICATE_EXACT", message: safeForumMessage(prior, actor) };
    }
    if (this.state.messages[message.message_id]) throw new Error("MESSAGE_ID_CONFLICT");
    const event = await this.store.append("MESSAGE_INGESTED", actor, { message }, now);
    applyEvent(this.state, event);
    return { terminal: "MESSAGE_INGESTED_NOT_AUTHORITY", message: safeForumMessage(message, actor), event_sha256: event.event_sha256 };
  }

  async observe(actor, messageId, now = new Date()) {
    this.assertKnownLane(actor);
    const record = this.requireMessage(messageId);
    if (!canObserve(actor, record.message)) throw new Error("MESSAGE_NOT_VISIBLE_TO_LANE");
    if (record.observed_by[actor]) return { terminal: "ALREADY_OBSERVED", message_id: messageId, observer: actor };
    const event = await this.store.append("MESSAGE_OBSERVED", actor, { message_id: messageId }, now);
    applyEvent(this.state, event);
    return { terminal: actor === record.message.action_owner ? "OWN_INBOX_OBSERVED" : "FOREIGN_INBOX_OBSERVED_READ_ONLY", message_id: messageId, observer: actor };
  }

  async claim(actor, messageId, now = new Date()) {
    this.assertKnownLane(actor);
    const record = this.requireMessage(messageId);
    if (record.message.action_owner !== actor) throw new Error("FOREIGN_INBOX_CLAIM_FORBIDDEN");
    if (record.status !== "QUEUED") throw new Error(`MESSAGE_NOT_CLAIMABLE:${record.status}`);
    const open = Object.values(this.state.messages).filter((entry) => entry.status === "LEASED" && entry.claimed_by === actor);
    if (open.length >= this.policy.limits.max_open_claims_per_lane) throw new Error("LANE_CLAIM_CAPACITY_EXHAUSTED");
    const event = await this.store.append("MESSAGE_CLAIMED", actor, { message_id: messageId }, now);
    applyEvent(this.state, event);
    return { terminal: "OWN_INBOX_CLAIMED", message_id: messageId, actor };
  }

  async returnResult(actor, input, now = new Date()) {
    this.assertKnownLane(actor);
    assertExactKeys(input, ["message_id", "artifact_sha256", "receipt_sha256", "remainder_sha256", "terminal"], [], "result return");
    const record = this.requireMessage(input.message_id);
    if (record.message.action_owner !== actor || record.claimed_by !== actor || record.status !== "LEASED") throw new Error("RESULT_REQUIRES_OWN_ACTIVE_CLAIM");
    for (const key of ["artifact_sha256", "receipt_sha256", "remainder_sha256"]) assertSha256(input[key], key);
    if (input.terminal !== record.message.work.expected_terminal) throw new Error("RESULT_TERMINAL_MISMATCH");
    const event = await this.store.append("RESULT_RETURNED", actor, input, now);
    applyEvent(this.state, event);
    const recipients = new Set([...record.message.requires_attesters, ...record.message.return_to]);
    if (this.config.lanes.includes("MINI/A0")) recipients.add("MINI/A0");
    const intents = [];
    for (const target of recipients) {
      if (target === actor) continue;
      const kind = record.message.requires_attesters.includes(target) ? "ATTESTATION_REQUEST" : "RESULT_RETURN";
      intents.push(await this.createIntent({ cause_message_id: input.message_id, target_lane: target, work_node_id: record.message.work.node_id, kind, effect_class: "READ_ONLY", capsule_sha256: input.receipt_sha256, hop_count: record.message.correlation.hop_count + 1 }, actor, now));
    }
    return { terminal: "RESULT_RETURNED_WITH_PROOF_BEARING_FANIN", message_id: input.message_id, intents: intents.filter(Boolean) };
  }

  async importNodeState(actor, input, now = new Date()) {
    this.assertKnownLane(actor);
    if (!this.config.state_importers.includes(actor)) throw new Error("NODE_STATE_IMPORTER_NOT_AUTHORIZED");
    validateNodeStateImport(input, this.config, this.criticalMap);
    const before = new Set(this.readySet().map((node) => node.id));
    const event = await this.store.append("NODE_STATE_IMPORTED", actor, input, now);
    applyEvent(this.state, event);
    const after = this.readySet();
    const intents = [];
    for (const node of after) {
      if (before.has(node.id)) continue;
      const lane = resolveNodeLane(node.lane, this.config);
      if (!lane) continue;
      const automatic = this.policy.automatic_effect_classes.includes(node.effect_class);
      intents.push(await this.createIntent({ cause_message_id: null, target_lane: lane, work_node_id: node.id, kind: "READY_WORK", effect_class: node.effect_class, capsule_sha256: input.authority_receipt_sha256, hop_count: 0, disposition: automatic ? "READY_TO_DISPATCH" : "HELD_FOR_EXISTING_GATE" }, actor, now));
    }
    return { terminal: "NODE_STATE_IMPORTED_PROJECTION_ONLY", newly_ready: after.filter((node) => !before.has(node.id)).map((node) => node.id), intents: intents.filter(Boolean) };
  }

  async createIntent(input, actor, now = new Date()) {
    if (input.hop_count > this.policy.limits.max_hops) return null;
    this.assertKnownLane(input.target_lane);
    assertSha256(input.capsule_sha256, "intent.capsule_sha256");
    const idempotency = sha256(canonicalJson({ cause_message_id: input.cause_message_id, target_lane: input.target_lane, work_node_id: input.work_node_id, kind: input.kind, capsule_sha256: input.capsule_sha256 }));
    if (this.state.intent_idempotency[idempotency]) return this.state.intents[this.state.intent_idempotency[idempotency]];
    const sameTransition = Object.values(this.state.intents).filter((intent) => intent.cause_message_id === input.cause_message_id && intent.capsule_sha256 === input.capsule_sha256);
    if (sameTransition.length >= this.policy.limits.max_automatic_intents_per_transition) throw new Error("AUTOMATIC_FANOUT_LIMIT_EXCEEDED");
    const disposition = input.disposition ?? (this.policy.automatic_effect_classes.includes(input.effect_class) ? "READY_TO_DISPATCH" : "HELD_FOR_EXISTING_GATE");
    const intent = {
      intent_id: newId("isint"),
      idempotency_key: idempotency,
      cause_message_id: input.cause_message_id,
      target_lane: input.target_lane,
      work_node_id: input.work_node_id,
      kind: input.kind,
      effect_class: input.effect_class,
      capsule_sha256: input.capsule_sha256,
      hop_count: input.hop_count,
      disposition,
      created_from_sequence: this.store.events.length
    };
    const event = await this.store.append("CAPSULE_INTENT_CREATED", actor, { intent }, now);
    applyEvent(this.state, event);
    return intent;
  }

  async setIntentDisposition(actor, intentId, disposition, receiptSha256, now = new Date()) {
    this.assertKnownLane(actor);
    const intent = this.state.intents[intentId];
    if (!intent) throw new Error("INTENT_NOT_FOUND");
    if (intent.target_lane !== actor && !this.config.state_importers.includes(actor) && !this.config.transport_operators.includes(actor)) throw new Error("INTENT_DISPOSITION_FORBIDDEN");
    if (!["DISPATCHED", "ACKNOWLEDGED", "HELD_FOR_EXISTING_GATE", "QUARANTINED", "UNKNOWN"].includes(disposition)) throw new Error("INTENT_DISPOSITION_INVALID");
    assertIntentTransition(intent.disposition, disposition);
    assertSha256(receiptSha256, "intent receipt");
    const event = await this.store.append("INTENT_DISPOSITION_RECORDED", actor, { intent_id: intentId, disposition, receipt_sha256: receiptSha256 }, now);
    applyEvent(this.state, event);
    return this.state.intents[intentId];
  }

  requireMessage(messageId) {
    const record = this.state.messages[messageId];
    if (!record) throw new Error("MESSAGE_NOT_FOUND");
    return record;
  }

  readySet() {
    const ready = [];
    for (const node of Object.values(this.criticalMap.nodes)) {
      const current = this.state.node_states[node.id];
      if (!current || !["QUEUED", "RETRYABLE"].includes(current.lifecycle)) continue;
      const dependencies = node.depends_on.every((id) => {
        const state = this.state.node_states[id];
        return state?.lifecycle === "SUCCEEDED" && state.finalized === true;
      });
      if (dependencies && current.source_current && current.custody_available && current.capacity_available && current.permit_current && !current.quarantined && !current.finalized) ready.push(node);
    }
    return ready.sort((a, b) => a.id.localeCompare(b.id));
  }

  feed(actor, { limit = 100, before = Infinity } = {}) {
    this.assertKnownLane(actor);
    return Object.values(this.state.messages)
      .filter((record) => canObserve(actor, record.message) && record.sequence < before)
      .sort((a, b) => b.sequence - a.sequence)
      .slice(0, Math.min(limit, this.policy.limits.history_page_size))
      .map((record) => ({ ...safeForumMessage(record.message, actor), projection: { sequence: record.sequence, status: record.status, claimed_by: record.claimed_by, observed_by_actor: Boolean(record.observed_by[actor]), actor_may_process: record.message.action_owner === actor } }));
  }

  inbox(actor) {
    this.assertKnownLane(actor);
    return Object.values(this.state.messages).filter((record) => record.message.action_owner === actor).sort((a, b) => b.sequence - a.sequence).map((record) => ({ ...safeForumMessage(record.message, actor), projection: { sequence: record.sequence, status: record.status, claimed_by: record.claimed_by, observed_by_actor: Boolean(record.observed_by[actor]), actor_may_process: true } }));
  }

  symphonyIssues(actor) {
    this.assertKnownLane(actor);
    return Object.values(this.state.intents).filter((intent) => intent.target_lane === actor).map((intent) => ({
      id: intent.intent_id,
      identifier: `${intent.work_node_id}-${intent.intent_id.slice(-8)}`,
      title: `${intent.kind}: ${this.criticalMap.nodes[intent.work_node_id]?.title ?? intent.work_node_id}`,
      description: `Capsule ${intent.capsule_sha256}; cause ${intent.cause_message_id ?? "ADMITTED_STATE_DELTA"}`,
      priority: 0,
      state: symphonyState(intent.disposition),
      branch_name: null,
      url: null,
      assignee_id: actor,
      labels: ["agng-inbox", intent.kind.toLowerCase(), intent.effect_class.toLowerCase()],
      blocked_by: intent.disposition === "HELD_FOR_EXISTING_GATE" ? [{ id: null, identifier: "EXISTING_AEN_GATE", state: "blocked" }] : [],
      dispatchable: intent.disposition === "READY_TO_DISPATCH" && this.policy.automatic_effect_classes.includes(intent.effect_class),
      created_at: null,
      updated_at: null,
      native_ref: { intent_id: intent.intent_id, target_lane: actor, capsule_sha256: intent.capsule_sha256, work_node_id: intent.work_node_id }
    }));
  }

  snapshot() {
    return {
      protocol: this.policy.protocol,
      authority_established: false,
      critical_map: { protocol: this.criticalMap.protocol, status: this.criticalMap.status, sha256: this.criticalMap.digest },
      host_role: this.config.host_role,
      lanes: this.config.lanes,
      counts: { events: this.store.events.length, messages: Object.keys(this.state.messages).length, intents: Object.keys(this.state.intents).length, node_states: Object.keys(this.state.node_states).length },
      ready: this.readySet().map((node) => node.id),
      quarantined_intents: Object.values(this.state.intents).filter((intent) => ["QUARANTINED", "UNKNOWN"].includes(intent.disposition)).map((intent) => intent.intent_id),
      last_event_sha256: this.store.events.at(-1)?.event_sha256 ?? "0".repeat(64)
    };
  }
}

function assertIntentTransition(from, to) {
  const allowed = {
    READY_TO_DISPATCH: new Set(["DISPATCHED", "HELD_FOR_EXISTING_GATE", "QUARANTINED", "UNKNOWN"]),
    HELD_FOR_EXISTING_GATE: new Set(["DISPATCHED", "HELD_FOR_EXISTING_GATE", "QUARANTINED", "UNKNOWN"]),
    DISPATCHED: new Set(["DISPATCHED", "ACKNOWLEDGED", "QUARANTINED", "UNKNOWN"]),
    ACKNOWLEDGED: new Set(["ACKNOWLEDGED", "QUARANTINED", "UNKNOWN"]),
    QUARANTINED: new Set(["QUARANTINED"]),
    UNKNOWN: new Set(["UNKNOWN"])
  };
  if (!allowed[from]?.has(to)) throw new Error(`INTENT_DISPOSITION_TRANSITION_FORBIDDEN:${from}:${to}`);
}

function emptyState() {
  return { messages: {}, idempotency: {}, node_states: {}, intents: {}, intent_idempotency: {}, observer_cursors: {} };
}

function applyEvent(state, event) {
  const payload = event.payload;
  if (event.type === "MESSAGE_INGESTED") {
    const message = payload.message;
    state.messages[message.message_id] = { message, sequence: event.sequence, status: "QUEUED", claimed_by: null, observed_by: {}, result: null };
    state.idempotency[message.idempotency_key] = message.message_id;
  } else if (event.type === "MESSAGE_OBSERVED") {
    const record = state.messages[payload.message_id];
    if (!record) throw new Error("REPLAY_OBSERVE_UNKNOWN_MESSAGE");
    record.observed_by[event.actor] = event.sequence;
    state.observer_cursors[event.actor] = event.sequence;
  } else if (event.type === "MESSAGE_CLAIMED") {
    const record = state.messages[payload.message_id];
    if (!record) throw new Error("REPLAY_CLAIM_UNKNOWN_MESSAGE");
    record.status = "LEASED";
    record.claimed_by = event.actor;
  } else if (event.type === "RESULT_RETURNED") {
    const record = state.messages[payload.message_id];
    if (!record) throw new Error("REPLAY_RESULT_UNKNOWN_MESSAGE");
    record.status = "AWAITING_ATTESTATION";
    record.result = payload;
  } else if (event.type === "NODE_STATE_IMPORTED") {
    state.node_states[payload.node_id] = { ...payload, imported_by: event.actor, imported_at_sequence: event.sequence };
  } else if (event.type === "CAPSULE_INTENT_CREATED") {
    state.intents[payload.intent.intent_id] = payload.intent;
    state.intent_idempotency[payload.intent.idempotency_key] = payload.intent.intent_id;
  } else if (event.type === "INTENT_DISPOSITION_RECORDED") {
    const intent = state.intents[payload.intent_id];
    if (!intent) throw new Error("REPLAY_INTENT_UNKNOWN");
    intent.disposition = payload.disposition;
    intent.disposition_receipt_sha256 = payload.receipt_sha256;
    intent.disposition_sequence = event.sequence;
  } else throw new Error(`UNKNOWN_JOURNAL_EVENT:${event.type}`);
}

function canObserve(actor, message) {
  return Boolean(actor && message);
}

function resolveNodeLane(lane, config) {
  if (config.lanes.includes(lane)) return lane;
  const bound = config.lane_bindings?.[lane];
  return config.lanes.includes(bound) ? bound : null;
}

function symphonyState(disposition) {
  if (disposition === "READY_TO_DISPATCH") return "Ready";
  if (["DISPATCHED", "ACKNOWLEDGED"].includes(disposition)) return "In Progress";
  if (["QUARANTINED", "UNKNOWN", "HELD_FOR_EXISTING_GATE"].includes(disposition)) return "Blocked";
  return "Done";
}

export { applyEvent, emptyState };
