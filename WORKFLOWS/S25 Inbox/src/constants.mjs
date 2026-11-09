export const STATUS = 'COSMOS_IL_PROJECTION_ORCHESTRATION_LAYER_NOT_GREEN';
export const PROTOCOL = 'AGNG-COSMOS-IL-INBOX-LENS/1.0.0';

export const ERR_FOREIGN_INBOX = 'ERR_FOREIGN_INBOX';
export const ERR_HISTORY_GRAVITY = 'ERR_HISTORY_GRAVITY';
export const ERR_NOT_COMPILE_READY = 'ERR_NOT_COMPILE_READY';
export const ERR_NOT_LANE_ADDRESSED = 'ERR_NOT_LANE_ADDRESSED';
export const ERR_FORUM_NOT_DISPATCHABLE = 'ERR_FORUM_NOT_DISPATCHABLE';
export const ERR_SLICE_HASH = 'ERR_SLICE_HASH';
export const ERR_UNCLAIMED = 'ERR_UNCLAIMED';
export const ERR_RESTRICTED_BODY = 'ERR_RESTRICTED_BODY';
export const ERR_FOURTH_BUS = 'ERR_FOURTH_BUS';
export const ERR_UNKNOWN_EFFECT = 'ERR_UNKNOWN_EFFECT';
export const ERR_PERMIT_CONSUMED = 'ERR_PERMIT_CONSUMED';
export const ERR_PERMIT_INPUT = 'ERR_PERMIT_INPUT';
export const ERR_STRICT_PARSE = 'ERR_STRICT_PARSE';
export const ERR_DELIVERY_PLANE = 'ERR_DELIVERY_PLANE';
export const UNDOCUMENTED_MUTATION = 'UNDOCUMENTED_MUTATION';

export const SURFACES = Object.freeze({
  AGENTASTIC: 'agentastic-terminal-projections',
  SECTOR9: 's15a-sector9-durable-spools',
  SECTOR11: 's11-inbox-outbox'
});

export const LINK_TYPES = Object.freeze([
  'successor', 'unlocks', 'dependent', 'predicate',
  'gate', 'barrier', 'attest', 'correlated'
]);

export const DISPATCH_PERFORMATIVES = Object.freeze([
  'UNLOCK', 'HANDOFF', 'GATE_BALLOT', 'ATTEST_REQUEST', 'ATTEST_VOTE',
  'PREDICATE_REQUEST', 'PREDICATE_SATISFIED', 'WAIT', 'BLOCK', 'DEPENDENT_NOTICE'
]);

export const OBSERVE_ONLY_PERFORMATIVES = Object.freeze([
  'READ_RECEIPT', 'MOVEMENT', 'CALIBRATION', 'FORUM_POST', 'NO_OP'
]);

export const GRAPH_OPS = Object.freeze([
  'unlock', 'satisfy_predicate', 'request_attestation', 'lift_barrier', 'emit_capsule', 'wait'
]);

export const OWNER_ONLY_STATES = Object.freeze([
  'processing', 'capsules_staged', 'capsules_emitted', 'acked', 'sealed', 'quarantined'
]);

export const SHARED_STATES = Object.freeze(['unseen', 'peeked']);

export const MATCHER = Object.freeze({
  unrelatedBelow: 0.7,
  proposeFrom: 0.7,
  autoApplyAt: 0.82
});

export const STORM = Object.freeze({
  hopLimit: 2,
  hopMax: 3,
  maxCapsulesPerProcess: 8,
  cooldownSeconds: 900,
  leaseSeconds: 120
});
