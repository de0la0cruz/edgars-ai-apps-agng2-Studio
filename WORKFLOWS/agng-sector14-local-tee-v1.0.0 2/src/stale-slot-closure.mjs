import { ASSURANCE_PROFILE, REQUIRED_ROOT_IDS } from './constants.mjs';
import { deepCloneCanonical, digestCanonical } from './canonical.mjs';
import { fail } from './errors.mjs';
import { validateAggregateGapReceipt, validateRootGapReceipt } from './gap.mjs';
import { validateDurableSlotDirective, validateDurableSlotDirectiveAdmissionReceipt } from './slot-source.mjs';

const DIGEST = /^[0-9a-f]{64}$/u;
const DECIMAL = /^(0|[1-9][0-9]*)$/u;
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/u;
const CLOSURE_KEYS = Object.freeze([
  'schema', 'assurance_profile', 'protocol', 'state', 'reason',
  'slot_id', 'host_id', 'boot_session_id',
  'slot_directive_digest', 'slot_directive_admission_receipt_digest',
  'slot_execution_binding_receipt_digest', 'slot_execution_provenance_evidence_digest',
  'persisted_evidence_manifest_digest', 'persisted_slot_plan_digest',
  'persisted_partial_phase_digests', 'previous_root_state_digests',
  'next_root_state_digests', 'root_gap_receipt_digests', 'aggregate_gap_receipt_digest',
  'consumed_cadence_index', 'deadline_monotonic_ns', 'observed_monotonic_ns',
  'observed_utc', 'interval_ns', 'allowed_lateness_ns', 'missed_intervals',
  'successor_slot_id', 'successor_slot_directive_digest',
  'successor_slot_directive_admission_receipt_digest', 'successor_cadence_index',
  'successor_deadline_monotonic_ns', 'g0_writer_binding_digest', 'no_public_commitment',
]);
const CLOSURE_ADMISSION_KEYS = Object.freeze([
  'schema', 'assurance_profile', 'protocol', 'state',
  'closure_receipt_digest', 'slot_directive_digest', 'aggregate_gap_receipt_digest',
  'successor_slot_directive_digest', 'successor_slot_directive_admission_receipt_digest',
  'predecessor_aen_event_head_sequence', 'predecessor_aen_event_head_digest',
  'admission_event_id', 'admission_event_sequence', 'admission_event_hash',
  'post_admission_aen_event_head_sequence', 'post_admission_aen_event_head_digest',
  'g0_writer_binding_digest', 'transaction_mode', 'pending_directive_cas',
  'no_public_commitment',
]);
const LEDGER_EVENT_PROJECTION_KEYS = Object.freeze([
  'event_id', 'event_sequence', 'previous_event_hash', 'event_hash', 'actor',
  'event_type', 'subject_type', 'subject_id', 'payload_digest',
]);

function exact(value, keys, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    fail('STALE_SLOT_CLOSURE_SCHEMA', `${label} must be an object`);
  }
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) {
    fail('STALE_SLOT_CLOSURE_SCHEMA', `${label} has missing or extra fields`);
  }
}

function digest(value, label, nullable = false) {
  if (nullable && value === null) return;
  if (typeof value !== 'string' || !DIGEST.test(value)) {
    fail('STALE_SLOT_CLOSURE_SCHEMA', `${label} must be 64 lowercase hex${nullable ? ' or null' : ''}`);
  }
}

function decimal(value, label) {
  if (typeof value !== 'string' || !DECIMAL.test(value)) {
    fail('STALE_SLOT_CLOSURE_SCHEMA', `${label} must be canonical unsigned decimal`);
  }
}

function rootMap(value, label, { nullable = false } = {}) {
  exact(value, REQUIRED_ROOT_IDS, label);
  for (const rootId of REQUIRED_ROOT_IDS) digest(value[rootId], `${label}.${rootId}`, nullable);
}

function artifactDigest(actual, expected, label) {
  if (expected === null) {
    if (actual !== null) fail('STALE_SLOT_CLOSURE_ARTIFACT_JOIN', `${label} must be absent`);
    return;
  }
  if (!actual || typeof actual !== 'object' || Array.isArray(actual) || digestCanonical(actual) !== expected) {
    fail('STALE_SLOT_CLOSURE_ARTIFACT_JOIN', `${label} does not match its exact persisted digest`);
  }
}

function validateRootStateEvidence(states, expectedDigests, label, closure, rootGaps, { next = false } = {}) {
  if (!states || typeof states !== 'object' || Array.isArray(states)) {
    fail('STALE_SLOT_CLOSURE_STATE_JOIN', `${label} must be an exact A0/C0/G0 state map`);
  }
  exact(states, REQUIRED_ROOT_IDS, label);
  for (const rootId of REQUIRED_ROOT_IDS) {
    const state = states[rootId];
    if (!state || typeof state !== 'object' || Array.isArray(state) ||
        digestCanonical(state) !== expectedDigests[rootId]) {
      fail('STALE_SLOT_CLOSURE_STATE_JOIN', `${label}.${rootId} does not match the closure state digest`);
    }
    const gap = rootGaps.get(rootId);
    if (!gap || state.root_id !== rootId || state.host_id !== closure.host_id) {
      fail('STALE_SLOT_CLOSURE_STATE_JOIN', `${label}.${rootId} root/host is not the exact gap member`);
    }
    if (next) {
      if (state.status !== 'RED_GAP' || state.last_continuity_kind !== 'ROOT_GAP' ||
          state.last_slot_id !== closure.slot_id || state.last_sequence !== gap.current_sequence ||
          state.last_attestation_digest !== digestCanonical(gap) ||
          state.boot_session_id !== closure.boot_session_id ||
          state.last_monotonic_continuous_ns !== closure.observed_monotonic_ns ||
          state.next_deadline_monotonic_ns !== closure.successor_deadline_monotonic_ns ||
          state.aen_epoch_id !== gap.aen_epoch_id || state.aen_fence !== gap.aen_fence ||
          state.aen_event_head_sequence !== gap.aen_event_head_sequence ||
          state.aen_event_head_digest !== gap.aen_event_head_digest ||
          state.last_observed_utc !== closure.observed_utc) {
        fail('STALE_SLOT_CLOSURE_STATE_JOIN', `${label}.${rootId} is not the exact RED_GAP successor state`);
      }
    } else if (gap.previous_continuity_kind === 'GENESIS') {
      if (state.last_sequence !== '0' || state.last_continuity_kind !== null ||
          state.last_slot_id !== null || state.last_attestation_digest !== null ||
          (state.boot_session_id !== null && state.boot_session_id !== gap.previous_boot_session_id)) {
        fail('STALE_SLOT_CLOSURE_STATE_JOIN', `${label}.${rootId} is not the exact GENESIS predecessor of the root gap`);
      }
    } else if (state.last_sequence !== gap.previous_sequence ||
               state.last_slot_id !== gap.previous_slot_id ||
               state.last_attestation_digest !== gap.previous_continuity_digest ||
               state.boot_session_id !== gap.previous_boot_session_id) {
      fail('STALE_SLOT_CLOSURE_STATE_JOIN', `${label}.${rootId} is not the exact predecessor of the root gap`);
    }
  }
}

export function validateStaleSlotDirectiveGapClosure(receipt, {
  directive = null,
  directiveAdmissionReceipt = null,
  executionBindingReceipt = null,
  provenanceEvidence = null,
  rootGapReceipts = null,
  aggregateGapReceipt = null,
  successorDirective = null,
  successorDirectiveAdmissionReceipt = null,
  previousRootStates = null,
  nextRootStates = null,
  persistedEvidenceManifest = null,
  persistedSlotPlan = null,
  persistedPartialPhases = null,
} = {}) {
  let value;
  try { value = deepCloneCanonical(receipt); }
  catch (error) { fail('STALE_SLOT_CLOSURE_SCHEMA', `Closure is not canonicalizable: ${error.message}`); }
  exact(value, CLOSURE_KEYS, 'staleSlotDirectiveGapClosure');
  if (value.schema !== 'agng.sector14.stale-slot-directive-gap-closure.v1' ||
      value.assurance_profile !== ASSURANCE_PROFILE ||
      value.protocol !== 'AGNG-SECTOR14-STALE-SLOT-DIRECTIVE-GAP-CLOSURE/1.0' ||
      value.state !== 'STALE_EXECUTION_BINDING_RED_GAP_DURABLY_CLOSED' ||
      value.reason !== 'STALE_EXECUTION_BINDING' || value.no_public_commitment !== true) {
    fail('STALE_SLOT_CLOSURE_IDENTITY', 'Closure identity/state/reason/publication disposition is invalid');
  }
  for (const key of ['slot_id', 'host_id', 'boot_session_id', 'successor_slot_id']) {
    if (typeof value[key] !== 'string' || value[key].length === 0) {
      fail('STALE_SLOT_CLOSURE_SCHEMA', `${key} must be nonempty`);
    }
  }
  for (const key of [
    'slot_directive_digest', 'slot_directive_admission_receipt_digest',
    'slot_execution_binding_receipt_digest', 'slot_execution_provenance_evidence_digest',
    'aggregate_gap_receipt_digest', 'successor_slot_directive_digest',
    'successor_slot_directive_admission_receipt_digest', 'g0_writer_binding_digest',
  ]) digest(value[key], key);
  digest(value.persisted_evidence_manifest_digest, 'persisted_evidence_manifest_digest', true);
  digest(value.persisted_slot_plan_digest, 'persisted_slot_plan_digest', true);
  rootMap(value.persisted_partial_phase_digests, 'persisted_partial_phase_digests', { nullable: true });
  rootMap(value.previous_root_state_digests, 'previous_root_state_digests');
  rootMap(value.next_root_state_digests, 'next_root_state_digests');
  rootMap(value.root_gap_receipt_digests, 'root_gap_receipt_digests');
  for (const key of [
    'consumed_cadence_index', 'deadline_monotonic_ns', 'observed_monotonic_ns',
    'interval_ns', 'allowed_lateness_ns', 'missed_intervals',
    'successor_cadence_index', 'successor_deadline_monotonic_ns',
  ]) decimal(value[key], key);
  if (value.missed_intervals === '0') fail('STALE_SLOT_CLOSURE_NOT_OVERDUE', 'Stale closure requires at least one missed interval');
  if (typeof value.observed_utc !== 'string' || !UTC.test(value.observed_utc) ||
      !Number.isFinite(Date.parse(value.observed_utc))) {
    fail('STALE_SLOT_CLOSURE_SCHEMA', 'observed_utc must be canonical UTC Z time');
  }
  const deadline = BigInt(value.deadline_monotonic_ns);
  const observed = BigInt(value.observed_monotonic_ns);
  const interval = BigInt(value.interval_ns);
  const lateness = BigInt(value.allowed_lateness_ns);
  if (interval < 1n || observed <= deadline + lateness) {
    fail('STALE_SLOT_CLOSURE_NOT_OVERDUE', 'Stale closure is forbidden before deadline plus allowed lateness');
  }
  const missed = ((observed - deadline - lateness - 1n) / interval) + 1n;
  if (BigInt(value.missed_intervals) !== missed ||
      BigInt(value.successor_cadence_index) !== BigInt(value.consumed_cadence_index) + missed ||
      BigInt(value.successor_deadline_monotonic_ns) !== deadline + missed * interval) {
    fail('STALE_SLOT_CLOSURE_CADENCE', 'Closure missed count and successor must remain on the absolute cadence');
  }

  if (directive !== null) {
    const checkedDirective = validateDurableSlotDirective(directive, {
      expectedScope: directive.store_scope,
      intervalNs: value.interval_ns,
    });
    if (checkedDirective.directive_digest !== value.slot_directive_digest ||
        checkedDirective.slot_id !== value.slot_id || checkedDirective.host_id !== value.host_id ||
        checkedDirective.boot_session_id !== value.boot_session_id ||
        checkedDirective.cadence_index !== value.consumed_cadence_index ||
        checkedDirective.deadline_monotonic_ns !== value.deadline_monotonic_ns ||
        checkedDirective.binding.g0_writer_binding_digest !== value.g0_writer_binding_digest) {
      fail('STALE_SLOT_CLOSURE_DIRECTIVE_JOIN', 'Closure does not join the exact consumed durable directive');
    }
  }
  if (directiveAdmissionReceipt !== null) {
    if (directive === null || digestCanonical(directiveAdmissionReceipt) !== value.slot_directive_admission_receipt_digest) {
      fail('STALE_SLOT_CLOSURE_DIRECTIVE_JOIN', 'Closure substituted the directive-admission receipt');
    }
    try { validateDurableSlotDirectiveAdmissionReceipt(directiveAdmissionReceipt, directive); }
    catch (error) { fail('STALE_SLOT_CLOSURE_DIRECTIVE_JOIN', `Consumed directive admission is invalid: ${error.message}`); }
  }
  if (executionBindingReceipt !== null) {
    if (digestCanonical(executionBindingReceipt) !== value.slot_execution_binding_receipt_digest) {
      fail('STALE_SLOT_CLOSURE_EXECUTION_JOIN', 'Closure substituted the stale execution-binding receipt');
    }
    const execution = executionBindingReceipt.payload;
    if (!execution || typeof execution !== 'object' || Array.isArray(execution) ||
        execution.directive_digest !== value.slot_directive_digest || execution.host_id !== value.host_id ||
        execution.host_binding_digest !== directive?.binding?.host_binding_digest ||
        execution.runtime_binding_digest === undefined || execution.policy_digest !== directive?.binding?.policy_digest ||
        execution.g0_writer_binding_digest !== value.g0_writer_binding_digest ||
        execution.cadence_boot_session_id !== value.boot_session_id || execution.observed_boot_session_id !== value.boot_session_id ||
        !DECIMAL.test(execution.observed_monotonic_ns) || BigInt(execution.observed_monotonic_ns) > BigInt(value.observed_monotonic_ns) ||
        typeof execution.observed_utc !== 'string' || Date.parse(execution.observed_utc) > Date.parse(value.observed_utc)) {
      fail('STALE_SLOT_CLOSURE_EXECUTION_JOIN', 'Stale execution binding does not exactly precede and bind the consumed directive/closure');
    }
  }
  if (provenanceEvidence !== null) {
    if (digestCanonical(provenanceEvidence) !== value.slot_execution_provenance_evidence_digest) {
      fail('STALE_SLOT_CLOSURE_EXECUTION_JOIN', 'Closure substituted execution provenance evidence');
    }
    const execution = executionBindingReceipt?.payload;
    if (!execution || provenanceEvidence.kind !== execution.finality_provenance?.kind ||
        !provenanceEvidence.finality_ancestry_validation_admission ||
        digestCanonical(provenanceEvidence.finality_ancestry_validation_admission) !== execution.finality_ancestry_validation_admission_digest) {
      fail('STALE_SLOT_CLOSURE_EXECUTION_JOIN', 'Execution provenance does not exactly join the stale binding finality ancestry');
    }
  }
  if (rootGapReceipts !== null) {
    if (!Array.isArray(rootGapReceipts) || rootGapReceipts.length !== 3) {
      fail('STALE_SLOT_CLOSURE_GAP_JOIN', 'Closure requires exact A0/C0/G0 root gaps');
    }
    const byRoot = new Map(rootGapReceipts.map((item) => [item.root_id, validateRootGapReceipt(item)]));
    if (byRoot.size !== 3 || REQUIRED_ROOT_IDS.some((rootId) =>
      digestCanonical(byRoot.get(rootId)) !== value.root_gap_receipt_digests[rootId])) {
      fail('STALE_SLOT_CLOSURE_GAP_JOIN', 'Closure root gap digests are substituted or incomplete');
    }
    for (const rootId of REQUIRED_ROOT_IDS) {
      const gap = byRoot.get(rootId);
      const binding = directive?.binding;
      const execution = executionBindingReceipt?.payload;
      if (gap.host_id !== value.host_id || gap.current_boot_session_id !== value.boot_session_id ||
          gap.current_slot_id !== value.slot_id || gap.expected_deadline_monotonic_ns !== value.deadline_monotonic_ns ||
          gap.observed_monotonic_ns !== value.observed_monotonic_ns || gap.observed_utc !== value.observed_utc ||
          gap.interval_ns !== value.interval_ns || gap.allowed_lateness_ns !== value.allowed_lateness_ns ||
          gap.missed_intervals !== value.missed_intervals || gap.reason !== value.reason ||
          (binding !== undefined && (gap.host_binding_digest !== binding.host_binding_digest ||
            gap.policy_digest !== binding.policy_digest)) ||
          (execution !== undefined && (gap.runtime_binding_digest !== execution.runtime_binding_digest ||
            gap.aen_epoch_id !== execution.aen_epoch_id || gap.aen_fence !== execution.aen_fence ||
            gap.aen_event_head_sequence !== execution.aen_event_head_sequence ||
            gap.aen_event_head_digest !== execution.aen_event_head_digest))) {
        fail('STALE_SLOT_CLOSURE_GAP_JOIN', `${rootId} root gap does not exactly join the consumed directive and closure cadence`);
      }
    }
    if (previousRootStates !== null) validateRootStateEvidence(previousRootStates, value.previous_root_state_digests, 'previousRootStates', value, byRoot);
    if (nextRootStates !== null) validateRootStateEvidence(nextRootStates, value.next_root_state_digests, 'nextRootStates', value, byRoot, { next: true });
  }
  if (aggregateGapReceipt !== null) {
    validateAggregateGapReceipt(aggregateGapReceipt, { rootGapReceipts });
    if (digestCanonical(aggregateGapReceipt) !== value.aggregate_gap_receipt_digest ||
        aggregateGapReceipt.reason !== value.reason || aggregateGapReceipt.current_slot_id !== value.slot_id) {
      fail('STALE_SLOT_CLOSURE_GAP_JOIN', 'Closure does not bind the exact aggregate stale-execution gap');
    }
  }
  if (successorDirective !== null) {
    const checkedSuccessor = validateDurableSlotDirective(successorDirective, {
      expectedScope: successorDirective.store_scope,
      intervalNs: value.interval_ns,
    });
    if (checkedSuccessor.directive_digest !== value.successor_slot_directive_digest ||
        checkedSuccessor.slot_id !== value.successor_slot_id ||
        checkedSuccessor.cadence_index !== value.successor_cadence_index ||
        checkedSuccessor.deadline_monotonic_ns !== value.successor_deadline_monotonic_ns ||
        checkedSuccessor.host_id !== value.host_id || checkedSuccessor.boot_session_id !== value.boot_session_id ||
        checkedSuccessor.binding.g0_writer_binding_digest !== value.g0_writer_binding_digest) {
      fail('STALE_SLOT_CLOSURE_SUCCESSOR_JOIN', 'Closure does not bind the exact absolute-cadence successor directive');
    }
  }
  if (successorDirectiveAdmissionReceipt !== null) {
    if (successorDirective === null ||
        digestCanonical(successorDirectiveAdmissionReceipt) !== value.successor_slot_directive_admission_receipt_digest) {
      fail('STALE_SLOT_CLOSURE_SUCCESSOR_JOIN', 'Closure does not bind the exact successor directive admission receipt');
    }
    try { validateDurableSlotDirectiveAdmissionReceipt(successorDirectiveAdmissionReceipt, successorDirective); }
    catch (error) { fail('STALE_SLOT_CLOSURE_SUCCESSOR_JOIN', `Successor directive admission is invalid: ${error.message}`); }
  }
  if (persistedEvidenceManifest !== null) artifactDigest(persistedEvidenceManifest, value.persisted_evidence_manifest_digest, 'persistedEvidenceManifest');
  if (persistedSlotPlan !== null) artifactDigest(persistedSlotPlan, value.persisted_slot_plan_digest, 'persistedSlotPlan');
  if (persistedPartialPhases !== null) {
    exact(persistedPartialPhases, REQUIRED_ROOT_IDS, 'persistedPartialPhases');
    for (const rootId of REQUIRED_ROOT_IDS) artifactDigest(persistedPartialPhases[rootId], value.persisted_partial_phase_digests[rootId], `persistedPartialPhases.${rootId}`);
  }
  return value;
}

export function createStaleSlotDirectiveGapClosure(input, options = {}) {
  const receipt = {
    schema: 'agng.sector14.stale-slot-directive-gap-closure.v1',
    assurance_profile: ASSURANCE_PROFILE,
    protocol: 'AGNG-SECTOR14-STALE-SLOT-DIRECTIVE-GAP-CLOSURE/1.0',
    state: 'STALE_EXECUTION_BINDING_RED_GAP_DURABLY_CLOSED',
    reason: 'STALE_EXECUTION_BINDING',
    ...input,
    no_public_commitment: true,
  };
  const validated = validateStaleSlotDirectiveGapClosure(receipt, options);
  return Object.freeze({ receipt: validated, receipt_digest: digestCanonical(validated) });
}

export function validateStaleSlotDirectiveGapClosureAdmissionReceipt(receipt, {
  closure = null,
  directive = null,
  aggregateGapReceipt = null,
  successorDirective = null,
  successorDirectiveAdmissionReceipt = null,
  ledgerEvent = null,
  expectedG0WriterBindingDigest = null,
} = {}) {
  let value;
  try { value = deepCloneCanonical(receipt); }
  catch (error) { fail('STALE_SLOT_CLOSURE_ADMISSION_SCHEMA', `Admission receipt is not canonicalizable: ${error.message}`); }
  exact(value, CLOSURE_ADMISSION_KEYS, 'staleSlotDirectiveGapClosureAdmissionReceipt');
  if (value.schema !== 'agng.sector14.stale-slot-directive-gap-closure-admission-receipt.v1' ||
      value.assurance_profile !== ASSURANCE_PROFILE ||
      value.protocol !== 'AGNG-SECTOR14-STALE-SLOT-DIRECTIVE-GAP-CLOSURE-ADMISSION/1.0' ||
      value.state !== 'STALE_SLOT_DIRECTIVE_GAP_CLOSURE_DURABLY_ADMITTED' ||
      value.transaction_mode !== 'BEGIN_IMMEDIATE' ||
      value.pending_directive_cas !== 'EXACT_CONSUME_AND_SUCCESSOR_INSERT' ||
      value.no_public_commitment !== true) {
    fail('STALE_SLOT_CLOSURE_ADMISSION_IDENTITY', 'Admission identity, transaction, CAS, or publication disposition is invalid');
  }
  for (const key of [
    'closure_receipt_digest', 'slot_directive_digest', 'aggregate_gap_receipt_digest',
    'successor_slot_directive_digest', 'successor_slot_directive_admission_receipt_digest',
    'predecessor_aen_event_head_digest', 'admission_event_hash',
    'post_admission_aen_event_head_digest', 'g0_writer_binding_digest',
  ]) digest(value[key], `staleClosureAdmission.${key}`);
  for (const key of [
    'predecessor_aen_event_head_sequence', 'admission_event_sequence',
    'post_admission_aen_event_head_sequence',
  ]) decimal(value[key], `staleClosureAdmission.${key}`);
  if (typeof value.admission_event_id !== 'string' || value.admission_event_id.length === 0) {
    fail('STALE_SLOT_CLOSURE_ADMISSION_SCHEMA', 'Admission event ID must be nonempty');
  }
  if (BigInt(value.admission_event_sequence) !== BigInt(value.predecessor_aen_event_head_sequence) + 1n ||
      value.post_admission_aen_event_head_sequence !== value.admission_event_sequence ||
      value.post_admission_aen_event_head_digest !== value.admission_event_hash) {
    fail('STALE_SLOT_CLOSURE_ADMISSION_HEAD', 'Admission must advance the exact AEN head by one event');
  }
  if (!closure || !directive || !aggregateGapReceipt || !successorDirective ||
      !successorDirectiveAdmissionReceipt || !ledgerEvent || !expectedG0WriterBindingDigest) {
    fail('STALE_SLOT_CLOSURE_ADMISSION_EVIDENCE', 'Exact closure, directive, gap, successor, ledger event, and G0 writer evidence are required');
  }
  const checkedClosure = validateStaleSlotDirectiveGapClosure(closure, {
    directive,
    aggregateGapReceipt,
    successorDirective,
    successorDirectiveAdmissionReceipt,
  });
  if (value.closure_receipt_digest !== digestCanonical(checkedClosure) ||
      value.slot_directive_digest !== directive.directive_digest ||
      value.slot_directive_digest !== checkedClosure.slot_directive_digest ||
      value.aggregate_gap_receipt_digest !== digestCanonical(aggregateGapReceipt) ||
      value.aggregate_gap_receipt_digest !== checkedClosure.aggregate_gap_receipt_digest ||
      value.successor_slot_directive_digest !== successorDirective.directive_digest ||
      value.successor_slot_directive_digest !== checkedClosure.successor_slot_directive_digest ||
      value.successor_slot_directive_admission_receipt_digest !== digestCanonical(successorDirectiveAdmissionReceipt) ||
      value.successor_slot_directive_admission_receipt_digest !== checkedClosure.successor_slot_directive_admission_receipt_digest ||
      value.g0_writer_binding_digest !== expectedG0WriterBindingDigest ||
      value.g0_writer_binding_digest !== checkedClosure.g0_writer_binding_digest) {
    fail('STALE_SLOT_CLOSURE_ADMISSION_JOIN', 'Admission substituted the closure, CAS endpoints, aggregate gap, or G0 writer binding');
  }
  if (value.predecessor_aen_event_head_sequence !== successorDirectiveAdmissionReceipt.post_admission_aen_event_head_sequence ||
      value.predecessor_aen_event_head_digest !== successorDirectiveAdmissionReceipt.post_admission_aen_event_head_digest) {
    fail('STALE_SLOT_CLOSURE_ADMISSION_HEAD', 'Closure admission must continue the exact successor-directive admission head');
  }
  exact(ledgerEvent, LEDGER_EVENT_PROJECTION_KEYS, 'staleClosureAdmission.ledgerEvent');
  for (const key of ['previous_event_hash', 'event_hash', 'payload_digest']) {
    digest(ledgerEvent[key], `staleClosureAdmission.ledgerEvent.${key}`);
  }
  decimal(ledgerEvent.event_sequence, 'staleClosureAdmission.ledgerEvent.event_sequence');
  for (const key of ['event_id', 'actor', 'event_type', 'subject_type', 'subject_id']) {
    if (typeof ledgerEvent[key] !== 'string' || ledgerEvent[key].length === 0) {
      fail('STALE_SLOT_CLOSURE_ADMISSION_EVENT', `Ledger event ${key} must be nonempty`);
    }
  }
  if (ledgerEvent.actor !== 'MINI/G0' ||
      ledgerEvent.event_type !== 'SECTOR14_STALE_SLOT_DIRECTIVE_GAP_CLOSURE_ADMITTED' ||
      ledgerEvent.subject_type !== 'SECTOR14_STALE_SLOT_DIRECTIVE_GAP_CLOSURE' ||
      ledgerEvent.subject_id !== value.closure_receipt_digest ||
      ledgerEvent.payload_digest !== value.closure_receipt_digest ||
      ledgerEvent.previous_event_hash !== value.predecessor_aen_event_head_digest ||
      ledgerEvent.event_id !== value.admission_event_id ||
      ledgerEvent.event_sequence !== value.admission_event_sequence ||
      ledgerEvent.event_hash !== value.admission_event_hash) {
    fail('STALE_SLOT_CLOSURE_ADMISSION_EVENT', 'Admission receipt does not bind the exact canonical MINI/G0 ledger event');
  }
  return value;
}

export function createStaleSlotDirectiveGapClosureAdmissionReceipt(input, options = {}) {
  const receipt = {
    schema: 'agng.sector14.stale-slot-directive-gap-closure-admission-receipt.v1',
    assurance_profile: ASSURANCE_PROFILE,
    protocol: 'AGNG-SECTOR14-STALE-SLOT-DIRECTIVE-GAP-CLOSURE-ADMISSION/1.0',
    state: 'STALE_SLOT_DIRECTIVE_GAP_CLOSURE_DURABLY_ADMITTED',
    ...input,
    transaction_mode: 'BEGIN_IMMEDIATE',
    pending_directive_cas: 'EXACT_CONSUME_AND_SUCCESSOR_INSERT',
    no_public_commitment: true,
  };
  const validated = validateStaleSlotDirectiveGapClosureAdmissionReceipt(receipt, options);
  return Object.freeze({ receipt: validated, receipt_digest: digestCanonical(validated) });
}

export const STALE_SLOT_DIRECTIVE_GAP_CLOSURE_KEYS = CLOSURE_KEYS;
export const STALE_SLOT_DIRECTIVE_GAP_CLOSURE_ADMISSION_KEYS = CLOSURE_ADMISSION_KEYS;
