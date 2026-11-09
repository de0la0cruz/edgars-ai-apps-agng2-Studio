import { ASSURANCE_PROFILE, AGGREGATE_GAP_SCHEMA, BOOT_TRANSITION_SCHEMA, GAP_SCHEMA, REQUIRED_ROOT_IDS } from './constants.mjs';
import { digestCanonical } from './canonical.mjs';
import { fail } from './errors.mjs';

const DIGEST = /^[0-9a-f]{64}$/;
const DECIMAL = /^(0|[1-9][0-9]*)$/;
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;
const GAP_REASONS = Object.freeze([
  'SLEEP_RESUME', 'PROCESS_DOWN', 'POWER_CYCLE', 'REBOOT',
  'WATCHDOG_MISS', 'COMMIT_DEADLINE_EXPIRED', 'STALE_EXECUTION_BINDING', 'UNKNOWN',
]);
export const GAP_PREDECESSOR_KINDS = Object.freeze([
  'GENESIS', 'ADMITTED_ATTESTATION', 'ROOT_GAP',
]);

const ROOT_KEYS = [
  'schema', 'assurance_profile', 'host_id', 'host_binding_digest', 'runtime_binding_digest',
  'policy_digest', 'root_id', 'previous_boot_session_id', 'current_boot_session_id',
  'previous_slot_id', 'current_slot_id', 'previous_sequence', 'current_sequence',
  'previous_continuity_kind', 'previous_continuity_digest',
  'expected_deadline_monotonic_ns', 'observed_monotonic_ns',
  'observed_utc', 'interval_ns', 'allowed_lateness_ns', 'missed_intervals',
  'aen_epoch_id', 'aen_fence', 'aen_event_head_sequence', 'aen_event_head_digest',
  'reason', 'state',
];
const AGGREGATE_KEYS = [
  'schema', 'assurance_profile', 'host_id', 'host_binding_digest', 'runtime_binding_digest',
  'policy_digest', 'previous_boot_session_id', 'current_boot_session_id', 'current_slot_id',
  'root_gap_receipt_digests', 'aen_epoch_id', 'aen_fence', 'aen_event_head_sequence',
  'aen_event_head_digest', 'observed_utc', 'reason', 'state',
];
const TRANSITION_KEYS = [
  'schema', 'assurance_profile', 'host_id', 'host_binding_digest', 'runtime_binding_digest',
  'policy_digest', 'previous_boot_session_id', 'current_boot_session_id',
  'previous_root_continuity', 'aggregate_gap_receipt_digest',
  'aen_epoch_id', 'aen_fence', 'aen_event_head_sequence', 'aen_event_head_digest',
  'reason', 'observed_utc', 'state',
];

function exact(value, keys, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('GAP_SCHEMA', `${label} must be an object`);
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) fail('GAP_SCHEMA', `${label} has missing or extra fields`);
}

function string(value, label, nullable = false) {
  if (nullable && value === null) return;
  if (typeof value !== 'string' || value.length === 0) fail('GAP_VALUE', `${label} must be a nonempty string`);
}

function digest(value, label) {
  if (typeof value !== 'string' || !DIGEST.test(value)) fail('GAP_DIGEST', `${label} must be 64 lowercase hex`);
}

function decimal(value, label, { positive = false } = {}) {
  if (typeof value !== 'string' || !DECIMAL.test(value) || (positive && value === '0')) fail('GAP_DECIMAL', `${label} must be a canonical${positive ? ' positive' : ''} decimal string`);
}

function utc(value, label) {
  if (typeof value !== 'string' || !UTC.test(value) || Number.isNaN(Date.parse(value))) fail('GAP_UTC', `${label} must be canonical UTC`);
}

function validateAen(receipt, label) {
  string(receipt.aen_epoch_id, `${label}.aen_epoch_id`);
  decimal(receipt.aen_fence, `${label}.aen_fence`);
  decimal(receipt.aen_event_head_sequence, `${label}.aen_event_head_sequence`);
  digest(receipt.aen_event_head_digest, `${label}.aen_event_head_digest`);
}

function validateContinuityProjection(value, label, { allowGenesis = false } = {}) {
  exact(value, ['kind', 'digest', 'slot_id'], label);
  if (!GAP_PREDECESSOR_KINDS.includes(value.kind) || (!allowGenesis && value.kind === 'GENESIS')) {
    fail('GAP_PREDECESSOR', `${label}.kind is not admitted for this continuity edge`);
  }
  if (value.kind === 'GENESIS') {
    if (value.digest !== 'GENESIS' || value.slot_id !== null) {
      fail('GAP_PREDECESSOR', `${label} GENESIS must have digest GENESIS and a null slot`);
    }
  } else {
    digest(value.digest, `${label}.digest`);
    string(value.slot_id, `${label}.slot_id`);
  }
  return value;
}

export function validateRootGapReceipt(receipt, {
  predecessorContinuity = null,
  predecessorRootGapReceipt = null,
} = {}) {
  exact(receipt, ROOT_KEYS, 'root gap receipt');
  if (receipt.schema !== GAP_SCHEMA || receipt.assurance_profile !== ASSURANCE_PROFILE ||
      !REQUIRED_ROOT_IDS.includes(receipt.root_id) || !GAP_REASONS.includes(receipt.reason) ||
      receipt.state !== 'LOCAL_HW_RED') fail('GAP_IDENTITY', 'Root gap receipt identity/state is invalid');
  string(receipt.host_id, 'gap.host_id');
  for (const key of ['host_binding_digest', 'runtime_binding_digest', 'policy_digest']) digest(receipt[key], `gap.${key}`);
  string(receipt.previous_boot_session_id, 'gap.previous_boot_session_id');
  string(receipt.current_boot_session_id, 'gap.current_boot_session_id');
  string(receipt.previous_slot_id, 'gap.previous_slot_id', true);
  string(receipt.current_slot_id, 'gap.current_slot_id');
  for (const key of ['previous_sequence', 'current_sequence', 'expected_deadline_monotonic_ns', 'observed_monotonic_ns', 'allowed_lateness_ns']) decimal(receipt[key], `gap.${key}`);
  // A reboot changes the counter domain, but it does not suspend the cadence
  // contract.  Reboot/power-cycle gaps cannot use a zero interval merely
  // because same-boot missed-interval arithmetic is inapplicable.
  decimal(receipt.interval_ns, 'gap.interval_ns', { positive: true });
  if (!GAP_PREDECESSOR_KINDS.includes(receipt.previous_continuity_kind)) {
    fail('GAP_PREDECESSOR', 'Gap predecessor kind is invalid');
  }
  if (receipt.previous_continuity_kind === 'GENESIS') {
    if (receipt.previous_continuity_digest !== 'GENESIS' ||
        receipt.previous_sequence !== '0' || receipt.previous_slot_id !== null) {
      fail('GAP_PREDECESSOR', 'GENESIS may be used only for sequence-zero continuity with a null prior slot');
    }
  } else {
    digest(receipt.previous_continuity_digest, 'gap.previous_continuity_digest');
    if (receipt.previous_sequence === '0' || receipt.previous_slot_id === null ||
        receipt.previous_slot_id === receipt.current_slot_id) {
      fail('GAP_PREDECESSOR', 'An admitted attestation or root gap predecessor requires its exact noncurrent slot and positive sequence');
    }
  }
  if (predecessorContinuity !== null) {
    validateContinuityProjection(predecessorContinuity, 'predecessorContinuity', { allowGenesis: true });
    if (predecessorContinuity.kind !== receipt.previous_continuity_kind ||
        predecessorContinuity.digest !== receipt.previous_continuity_digest ||
        predecessorContinuity.slot_id !== receipt.previous_slot_id) {
      fail('GAP_PREDECESSOR_JOIN', 'Root gap substituted its supplied predecessor continuity projection');
    }
  }
  if (predecessorRootGapReceipt !== null) {
    const predecessor = validateRootGapReceipt(predecessorRootGapReceipt);
    if (receipt.previous_continuity_kind !== 'ROOT_GAP' ||
        digestCanonical(predecessor) !== receipt.previous_continuity_digest ||
        predecessor.current_slot_id !== receipt.previous_slot_id ||
        predecessor.current_sequence !== receipt.previous_sequence ||
        predecessor.root_id !== receipt.root_id || predecessor.host_id !== receipt.host_id ||
        predecessor.host_binding_digest !== receipt.host_binding_digest ||
        predecessor.runtime_binding_digest !== receipt.runtime_binding_digest ||
        predecessor.policy_digest !== receipt.policy_digest) {
      fail('GAP_PREDECESSOR_JOIN', 'Root gap does not exactly continue the supplied prior root gap');
    }
  }
  decimal(receipt.missed_intervals, 'gap.missed_intervals', { positive: true });
  if (BigInt(receipt.current_sequence) !== BigInt(receipt.previous_sequence) + 1n) fail('GAP_SEQUENCE', 'Gap sequence must advance exactly once');
  const bootChanged = receipt.previous_boot_session_id !== receipt.current_boot_session_id;
  if (['REBOOT', 'POWER_CYCLE'].includes(receipt.reason) !== bootChanged) fail('GAP_BOOT_REASON', 'Only reboot/power-cycle gaps may change boot session');
  if (!bootChanged) {
    const deadline = BigInt(receipt.expected_deadline_monotonic_ns);
    const observed = BigInt(receipt.observed_monotonic_ns);
    const lateness = BigInt(receipt.allowed_lateness_ns);
    const interval = BigInt(receipt.interval_ns);
    if (interval === 0n || observed <= deadline + lateness) fail('GAP_NOT_OVERDUE', 'Same-boot root gap must be observed after deadline plus allowed lateness');
    const missed = ((observed - deadline - lateness - 1n) / interval) + 1n;
    if (BigInt(receipt.missed_intervals) !== missed) fail('GAP_MISSED_INTERVALS', 'Root gap missed interval count differs from absolute cadence');
  }
  utc(receipt.observed_utc, 'gap.observed_utc');
  validateAen(receipt, 'gap');
  return receipt;
}

export function createRootGapReceipt(input, options = {}) {
  const receipt = { schema: GAP_SCHEMA, assurance_profile: ASSURANCE_PROFILE, ...input, state: 'LOCAL_HW_RED' };
  validateRootGapReceipt(receipt, options);
  return Object.freeze({ receipt, receipt_digest: digestCanonical(receipt) });
}

export function validateAggregateGapReceipt(receipt, { rootGapReceipts = null } = {}) {
  exact(receipt, AGGREGATE_KEYS, 'aggregate gap receipt');
  if (receipt.schema !== AGGREGATE_GAP_SCHEMA || receipt.assurance_profile !== ASSURANCE_PROFILE ||
      !GAP_REASONS.includes(receipt.reason) || receipt.state !== 'LOCAL_TRIAD_RED_GAP') {
    fail('AGGREGATE_GAP_IDENTITY', 'Aggregate gap receipt identity/state is invalid');
  }
  for (const key of ['host_id', 'previous_boot_session_id', 'current_boot_session_id', 'current_slot_id']) string(receipt[key], `aggregateGap.${key}`);
  for (const key of ['host_binding_digest', 'runtime_binding_digest', 'policy_digest']) digest(receipt[key], `aggregateGap.${key}`);
  exact(receipt.root_gap_receipt_digests, REQUIRED_ROOT_IDS, 'aggregateGap.root_gap_receipt_digests');
  for (const rootId of REQUIRED_ROOT_IDS) digest(receipt.root_gap_receipt_digests[rootId], `aggregateGap.root_gap_receipt_digests.${rootId}`);
  if (new Set(Object.values(receipt.root_gap_receipt_digests)).size !== 3) fail('AGGREGATE_GAP_ROOT_COLLISION', 'Aggregate gap members must be three distinct per-root receipts');
  validateAen(receipt, 'aggregateGap');
  utc(receipt.observed_utc, 'aggregateGap.observed_utc');
  const bootChanged = receipt.previous_boot_session_id !== receipt.current_boot_session_id;
  if (['REBOOT', 'POWER_CYCLE'].includes(receipt.reason) !== bootChanged) fail('AGGREGATE_GAP_BOOT_REASON', 'Aggregate boot relation differs from its reason');
  if (rootGapReceipts !== null) {
    if (!Array.isArray(rootGapReceipts) || rootGapReceipts.length !== 3) fail('AGGREGATE_GAP_TRIAD', 'Exact root gap triad is required');
    const byRoot = new Map(rootGapReceipts.map((item) => [item.root_id, validateRootGapReceipt(item)]));
    if (byRoot.size !== 3 || REQUIRED_ROOT_IDS.some((rootId) => !byRoot.has(rootId))) fail('AGGREGATE_GAP_TRIAD', 'Root gap triad must be exact A0/C0/G0');
    for (const rootId of REQUIRED_ROOT_IDS) {
      const root = byRoot.get(rootId);
      if (digestCanonical(root) !== receipt.root_gap_receipt_digests[rootId]) fail('AGGREGATE_GAP_MEMBER_DIGEST', `${rootId} gap digest mismatch`);
      for (const key of ['host_id', 'host_binding_digest', 'runtime_binding_digest', 'policy_digest', 'previous_boot_session_id', 'current_boot_session_id', 'current_slot_id', 'aen_epoch_id', 'aen_fence', 'aen_event_head_sequence', 'aen_event_head_digest', 'observed_utc', 'reason']) {
        if (root[key] !== receipt[key]) fail('AGGREGATE_GAP_JOIN', `${rootId} differs on ${key}`);
      }
    }
  }
  return receipt;
}

export function createAggregateGapReceipt(rootGapReceipts) {
  if (!Array.isArray(rootGapReceipts) || rootGapReceipts.length !== 3) fail('AGGREGATE_GAP_TRIAD', 'Exact root gap triad is required');
  const roots = [...rootGapReceipts].sort((left, right) => REQUIRED_ROOT_IDS.indexOf(left.root_id) - REQUIRED_ROOT_IDS.indexOf(right.root_id));
  roots.forEach(validateRootGapReceipt);
  const first = roots[0];
  const receipt = {
    schema: AGGREGATE_GAP_SCHEMA,
    assurance_profile: ASSURANCE_PROFILE,
    host_id: first.host_id,
    host_binding_digest: first.host_binding_digest,
    runtime_binding_digest: first.runtime_binding_digest,
    policy_digest: first.policy_digest,
    previous_boot_session_id: first.previous_boot_session_id,
    current_boot_session_id: first.current_boot_session_id,
    current_slot_id: first.current_slot_id,
    root_gap_receipt_digests: Object.fromEntries(roots.map((root) => [root.root_id, digestCanonical(root)])),
    aen_epoch_id: first.aen_epoch_id,
    aen_fence: first.aen_fence,
    aen_event_head_sequence: first.aen_event_head_sequence,
    aen_event_head_digest: first.aen_event_head_digest,
    observed_utc: first.observed_utc,
    reason: first.reason,
    state: 'LOCAL_TRIAD_RED_GAP',
  };
  validateAggregateGapReceipt(receipt, { rootGapReceipts: roots });
  return Object.freeze({ receipt, receipt_digest: digestCanonical(receipt) });
}

export function validateBootTransitionRecord(receipt, {
  aggregateGapReceipt = null,
  rootGapReceipts = null,
} = {}) {
  exact(receipt, TRANSITION_KEYS, 'boot transition');
  if (receipt.schema !== BOOT_TRANSITION_SCHEMA || receipt.assurance_profile !== ASSURANCE_PROFILE ||
      !['REBOOT', 'POWER_CYCLE'].includes(receipt.reason) || receipt.state !== 'LOCAL_HW_RED_BOOT_TRANSITION' ||
      receipt.previous_boot_session_id === receipt.current_boot_session_id) {
    fail('BOOT_TRANSITION_IDENTITY', 'Boot transition identity/state/reason is invalid');
  }
  for (const key of ['host_id', 'previous_boot_session_id', 'current_boot_session_id']) string(receipt[key], `bootTransition.${key}`);
  for (const key of ['host_binding_digest', 'runtime_binding_digest', 'policy_digest', 'aggregate_gap_receipt_digest']) digest(receipt[key], `bootTransition.${key}`);
  exact(receipt.previous_root_continuity, REQUIRED_ROOT_IDS, 'bootTransition.previous_root_continuity');
  for (const rootId of REQUIRED_ROOT_IDS) {
    validateContinuityProjection(receipt.previous_root_continuity[rootId], `bootTransition.previous_root_continuity.${rootId}`);
  }
  validateAen(receipt, 'bootTransition');
  utc(receipt.observed_utc, 'bootTransition.observed_utc');
  if (aggregateGapReceipt !== null) {
    validateAggregateGapReceipt(aggregateGapReceipt, { rootGapReceipts });
    if (digestCanonical(aggregateGapReceipt) !== receipt.aggregate_gap_receipt_digest) fail('BOOT_TRANSITION_GAP_DIGEST', 'Boot transition does not bind supplied aggregate gap');
    for (const key of ['host_id', 'host_binding_digest', 'runtime_binding_digest', 'policy_digest', 'previous_boot_session_id', 'current_boot_session_id', 'aen_epoch_id', 'aen_fence', 'aen_event_head_sequence', 'aen_event_head_digest', 'observed_utc', 'reason']) {
      if (aggregateGapReceipt[key] !== receipt[key]) fail('BOOT_TRANSITION_GAP_JOIN', `Boot transition differs from aggregate gap on ${key}`);
    }
  }
  if (rootGapReceipts !== null) {
    if (!Array.isArray(rootGapReceipts) || rootGapReceipts.length !== 3) {
      fail('BOOT_TRANSITION_GAP_TRIAD', 'Boot transition requires an exact root gap triad');
    }
    const byRoot = new Map(rootGapReceipts.map((item) => [item.root_id, validateRootGapReceipt(item)]));
    if (byRoot.size !== 3 || REQUIRED_ROOT_IDS.some((rootId) => !byRoot.has(rootId))) {
      fail('BOOT_TRANSITION_GAP_TRIAD', 'Boot transition root gaps must be exact A0/C0/G0');
    }
    for (const rootId of REQUIRED_ROOT_IDS) {
      const gap = byRoot.get(rootId);
      const predecessor = receipt.previous_root_continuity[rootId];
      if (predecessor.kind !== gap.previous_continuity_kind ||
          predecessor.digest !== gap.previous_continuity_digest ||
          predecessor.slot_id !== gap.previous_slot_id) {
        fail('BOOT_TRANSITION_PREDECESSOR_JOIN', `${rootId} boot predecessor differs from its exact root gap`);
      }
    }
  }
  return receipt;
}

export function createBootTransitionRecord(input, aggregateGapReceipt, { rootGapReceipts = null } = {}) {
  const receipt = {
    schema: BOOT_TRANSITION_SCHEMA,
    assurance_profile: ASSURANCE_PROFILE,
    ...input,
    aggregate_gap_receipt_digest: digestCanonical(aggregateGapReceipt),
    state: 'LOCAL_HW_RED_BOOT_TRANSITION',
  };
  validateBootTransitionRecord(receipt, { aggregateGapReceipt, rootGapReceipts });
  return Object.freeze({ receipt, receipt_digest: digestCanonical(receipt) });
}
