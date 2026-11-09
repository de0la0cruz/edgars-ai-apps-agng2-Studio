import {
  ASSURANCE_PROFILE,
  DEFAULT_POLICY,
  GAP_SCHEMA,
  STATE_SCHEMA,
} from './constants.mjs';
import { digestCanonical } from './canonical.mjs';
import { fail } from './errors.mjs';
import { assertExternalPostcheck } from './crypto.mjs';
import { expectedLocalState, expectedPrecheckState, isChainFinalGreen } from './validation.mjs';
import { normalizedPolicy } from './policy.mjs';
import { createRootGapReceipt, validateAggregateGapReceipt, validateBootTransitionRecord } from './gap.mjs';

function asBigInt(value, label) {
  try {
    return BigInt(value);
  } catch {
    fail('INTEGER_ENCODING', `${label} must be an unsigned decimal integer`);
  }
}

export function initialState({ hostId, rootId, keyFingerprint = null } = {}) {
  if (!hostId) fail('HOST_ID_REQUIRED', 'hostId is required');
  if (!['A0', 'C0', 'G0'].includes(rootId)) fail('ROOT_ID_REQUIRED', 'rootId must be A0, C0, or G0');
  return {
    schema: STATE_SCHEMA,
    assurance_profile: ASSURANCE_PROFILE,
    host_id: hostId,
    root_id: rootId,
    key_fingerprint: keyFingerprint,
    policy_digest: null,
    host_binding_digest: null,
    runtime_binding_digest: null,
    status: 'UNINITIALIZED',
    last_sequence: '0',
    last_continuity_kind: null,
    last_slot_id: null,
    last_attestation_digest: null,
    last_challenge_nonce: null,
    boot_session_id: null,
    last_monotonic_continuous_ns: null,
    next_deadline_monotonic_ns: null,
    aen_epoch_id: null,
    aen_fence: null,
    aen_event_head_sequence: null,
    aen_event_head_digest: null,
    chain_id: null,
    finalized_height: null,
    finalized_block_hash: null,
    current_slot_chain_status: null,
    last_observed_utc: null,
    incidents: [],
  };
}

function validateStateShape(state) {
  if (!state || state.schema !== STATE_SCHEMA || state.assurance_profile !== ASSURANCE_PROFILE) {
    fail('STATE_SCHEMA', 'Invalid Sector 14 state document');
  }
  const keys = [
    'schema', 'assurance_profile', 'host_id', 'root_id', 'key_fingerprint',
    'policy_digest', 'host_binding_digest', 'runtime_binding_digest', 'status',
    'last_sequence', 'last_continuity_kind', 'last_slot_id',
    'last_attestation_digest', 'last_challenge_nonce',
    'boot_session_id', 'last_monotonic_continuous_ns', 'next_deadline_monotonic_ns',
    'aen_epoch_id', 'aen_fence', 'aen_event_head_sequence', 'aen_event_head_digest',
    'chain_id', 'finalized_height', 'finalized_block_hash', 'current_slot_chain_status',
    'last_observed_utc', 'incidents',
  ];
  const actual = Object.keys(state).sort();
  const expected = [...keys].sort();
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) {
    fail('STATE_SCHEMA', 'Persisted state has missing or extra fields');
  }
  if (typeof state.host_id !== 'string' || !['A0', 'C0', 'G0'].includes(state.root_id) ||
      !/^(0|[1-9][0-9]*)$/.test(state.last_sequence) || !Array.isArray(state.incidents)) {
    fail('STATE_SCHEMA', 'Persisted state identity/sequence/incidents are invalid');
  }
  const digestOrNull = [
    'key_fingerprint', 'policy_digest', 'host_binding_digest', 'runtime_binding_digest',
    'last_attestation_digest', 'last_challenge_nonce', 'aen_event_head_digest', 'finalized_block_hash',
  ];
  for (const key of digestOrNull) {
    if (state[key] !== null && !/^[0-9a-f]{64}$/.test(state[key])) fail('STATE_SCHEMA', `Persisted state ${key} is invalid`);
  }
  const decimalOrNull = ['last_monotonic_continuous_ns', 'next_deadline_monotonic_ns', 'aen_fence', 'aen_event_head_sequence', 'finalized_height'];
  for (const key of decimalOrNull) {
    if (state[key] !== null && !/^(0|[1-9][0-9]*)$/.test(state[key])) fail('STATE_SCHEMA', `Persisted state ${key} is invalid`);
  }
  const genesis = state.last_sequence === '0';
  const lineage = [
    'policy_digest', 'host_binding_digest', 'runtime_binding_digest', 'last_continuity_kind',
    'last_slot_id', 'last_attestation_digest',
    'last_challenge_nonce', 'boot_session_id', 'last_monotonic_continuous_ns',
    'next_deadline_monotonic_ns', 'aen_epoch_id', 'aen_fence', 'aen_event_head_sequence',
    'aen_event_head_digest', 'chain_id', 'finalized_height', 'finalized_block_hash',
  ];
  if (genesis) {
    if (state.status !== 'UNINITIALIZED' || lineage.some((key) => state[key] !== null)) {
      fail('STATE_RESET_OR_PARTIAL_GENESIS', 'Sequence-zero state must be the exact uninitialized genesis shape');
    }
  } else if (lineage.some((key) => state[key] === null) || state.status === 'UNINITIALIZED') {
    fail('STATE_TRUNCATED', 'Admitted state is missing continuity fields');
  }
  if (!genesis && !['ADMITTED_ATTESTATION', 'ROOT_GAP'].includes(state.last_continuity_kind)) {
    fail('STATE_CONTINUITY_KIND', 'Admitted state must identify whether its continuity head is an attestation or root gap');
  }
  if (!genesis && (typeof state.last_slot_id !== 'string' || state.last_slot_id.length === 0)) {
    fail('STATE_CONTINUITY_SLOT', 'Admitted state must preserve the exact continuity-head slot ID');
  }
  if (state.last_continuity_kind === 'ROOT_GAP' && state.status !== 'RED_GAP') {
    fail('STATE_CONTINUITY_KIND', 'A root-gap continuity head must remain fail-closed RED_GAP');
  }
}

function computeGap(observed, deadline, interval, grace) {
  if (observed <= deadline + grace) return 0;
  return Number(((observed - deadline - grace - 1n) / interval) + 1n);
}

function validateBootTransition(state, envelope, options) {
  const request = envelope.signed_request;
  const transition = envelope.evidence_manifest.boot_transition;
  if (state.boot_session_id === null) {
    if (transition !== null) fail('UNEXPECTED_BOOT_TRANSITION', 'First attestation cannot claim a prior boot');
    return { changed: false };
  }
  if (request.boot_session_id === state.boot_session_id) {
    if (transition !== null) fail('UNEXPECTED_BOOT_TRANSITION', 'Same-boot attestation cannot carry a boot transition');
    return { changed: false };
  }
  if (transition === null) fail('BOOT_TRANSITION_REQUIRED', 'New boot session requires a digest-bound transition record');
  validateBootTransitionRecord(transition);
  const priorContinuity = transition.previous_root_continuity?.[request.root_id];
  if (transition.previous_boot_session_id !== state.boot_session_id ||
      transition.current_boot_session_id !== request.boot_session_id ||
      priorContinuity?.kind !== state.last_continuity_kind ||
      priorContinuity?.digest !== state.last_attestation_digest ||
      priorContinuity?.slot_id !== state.last_slot_id ||
      transition.host_id !== envelope.evidence_manifest.host.host_id ||
      transition.host_binding_digest !== request.host_binding_digest ||
      transition.runtime_binding_digest !== request.runtime_binding_digest ||
      transition.policy_digest !== request.policy_digest ||
      transition.aen_epoch_id !== request.aen_epoch_id ||
      transition.aen_fence !== request.aen_fence ||
      transition.aen_event_head_sequence !== request.aen_event_head_sequence ||
      transition.aen_event_head_digest !== request.aen_event_head_digest) {
    fail('BOOT_TRANSITION_MISMATCH', 'Boot transition does not continue the admitted state');
  }
  if (!options.aggregateGapReceipt) fail('AGGREGATE_GAP_RECEIPT_REQUIRED', 'Boot transition requires the exact typed aggregate gap receipt');
  validateAggregateGapReceipt(options.aggregateGapReceipt);
  validateBootTransitionRecord(transition, {
    aggregateGapReceipt: options.aggregateGapReceipt,
    rootGapReceipts: options.rootGapReceipts ?? null,
  });
  return { changed: true, transition };
}

function chainRollbackCheck(state, request) {
  if (state.chain_id === null) return;
  if (request.chain_id !== state.chain_id) fail('CHAIN_ID_DRIFT', 'Chain ID changed without an Owner migration');
  const oldHeight = asBigInt(state.finalized_height, 'state.finalized_height');
  const newHeight = asBigInt(request.finalized_height, 'request.finalized_height');
  if (newHeight < oldHeight) fail('CHAIN_HEIGHT_ROLLBACK', 'Finalized chain height moved backwards');
  if (newHeight === oldHeight && request.finalized_block_hash !== state.finalized_block_hash) {
    fail('CHAIN_HASH_CONFLICT', 'A different block hash was presented at an admitted height');
  }
}

export function admitAttestation(state, envelope, options = {}) {
  validateStateShape(state);
  const policy = normalizedPolicy(options.policy);
  const activePolicyDocument = options.policy ?? DEFAULT_POLICY;
  if (policy.assurance_profile !== ASSURANCE_PROFILE) fail('POLICY_PROFILE', 'Policy assurance profile mismatch');
  const cryptoReceipt = assertExternalPostcheck(envelope, options.postcheckReceipt, options);
  const request = envelope.signed_request;
  const manifest = envelope.evidence_manifest;

  if (request.policy_digest !== digestCanonical(activePolicyDocument)) {
    fail('POLICY_DIGEST_UNBOUND', 'Signed policy digest does not match the exact active policy document');
  }

  if (manifest.host.host_id !== state.host_id) fail('HOST_ID_MISMATCH', 'Attestation belongs to a different host');
  if (request.root_id !== state.root_id) fail('ROOT_ID_MISMATCH', 'Attestation belongs to a different root state');
  if (state.policy_digest !== null && request.policy_digest !== state.policy_digest) {
    fail('POLICY_DRIFT', 'Policy changed without an Owner-directed state migration');
  }
  if (state.host_binding_digest !== null && request.host_binding_digest !== state.host_binding_digest) {
    fail('HOST_BINDING_DRIFT', 'Host binding changed without an Owner-directed state migration');
  }
  if (state.runtime_binding_digest !== null && request.runtime_binding_digest !== state.runtime_binding_digest) {
    fail('RUNTIME_BINDING_DRIFT', 'Runtime binding changed without an Owner-directed state migration');
  }
  if (state.aen_epoch_id !== null && request.aen_epoch_id !== state.aen_epoch_id) {
    fail('AEN_EPOCH_DRIFT', 'AEN epoch changed without an admitted epoch transition');
  }
  if (state.key_fingerprint !== null && state.key_fingerprint !== cryptoReceipt.signer_key_fingerprint) {
    fail('KEY_ROTATION_NOT_AUTHORIZED', 'Attestation key changed without an admitted rotation');
  }
  const requestSequence = asBigInt(request.sequence, 'request.sequence');
  const lastSequence = asBigInt(state.last_sequence, 'state.last_sequence');
  if (requestSequence !== lastSequence + 1n) {
    fail(requestSequence <= lastSequence ? 'SEQUENCE_REPLAY' : 'SEQUENCE_GAP', 'Sequence must advance by exactly one');
  }
  const expectedPrevious = state.last_attestation_digest ?? 'GENESIS';
  if (request.previous_attestation_digest !== expectedPrevious) {
    fail('PREVIOUS_DIGEST_MISMATCH', 'Attestation hash chain does not continue admitted state');
  }
  if (request.challenge_nonce === state.last_challenge_nonce) fail('CHALLENGE_REPLAY', 'Challenge nonce was already admitted');

  const boot = validateBootTransition(state, envelope, options);
  const observed = asBigInt(request.monotonic_continuous_ns, 'monotonic_continuous_ns');
  const deadline = asBigInt(request.deadline_monotonic_ns, 'deadline_monotonic_ns');
  const interval = asBigInt(policy.interval_ns, 'policy.interval_ns');
  const early = asBigInt(policy.allowed_early_ns, 'policy.allowed_early_ns');
  const grace = asBigInt(policy.allowed_lateness_ns, 'policy.allowed_lateness_ns');
  if (manifest.timer.interval_ns !== String(interval) || manifest.timer.allowed_lateness_ns !== String(grace)) {
    fail('TIMER_POLICY_MISMATCH', 'Evidence timer does not match active policy');
  }
  if (!boot.changed && state.last_monotonic_continuous_ns !== null &&
      observed <= asBigInt(state.last_monotonic_continuous_ns, 'state.last_monotonic_continuous_ns')) {
    fail('MONOTONIC_CLOCK_ROLLBACK', 'Host continuous clock did not advance within the same boot');
  }
  if (state.next_deadline_monotonic_ns !== null && !boot.changed &&
      deadline !== asBigInt(state.next_deadline_monotonic_ns, 'state.next_deadline_monotonic_ns')) {
    fail('DEADLINE_DRIFT', 'Deadline must remain on the absolute hourly cadence');
  }
  if (observed + early < deadline) fail('EARLY_ATTESTATION', 'Attestation arrived before the allowed deadline window');

  let computedMissed;
  if (boot.changed) {
    if (!manifest.timer.gap_detected || manifest.timer.missed_intervals < 1) {
      fail('REBOOT_GAP_RECEIPT_REQUIRED', 'Every reboot must carry a gap receipt and cannot immediately restore green');
    }
    computedMissed = manifest.timer.missed_intervals;
  } else {
    computedMissed = state.last_sequence === '0' ? 0 : computeGap(observed, deadline, interval, grace);
  }
  if (manifest.timer.missed_intervals !== computedMissed || manifest.timer.gap_detected !== (computedMissed > 0)) {
    fail('GAP_DECLARATION_MISMATCH', 'Signed timer gap declaration differs from recomputed cadence');
  }
  const computedLocal = expectedLocalState(manifest, request, policy);
  const computedPrecheck = expectedPrecheckState(manifest);
  if (request.state !== computedPrecheck) fail('LOCAL_STATE_MISMATCH', `Signed precheck state must be ${computedPrecheck}`);

  if (state.aen_fence !== null && asBigInt(request.aen_fence, 'request.aen_fence') < asBigInt(state.aen_fence, 'state.aen_fence')) fail('AEN_FENCE_ROLLBACK', 'AEN fence moved backwards');
  if (state.aen_event_head_sequence !== null) {
    const oldHead = asBigInt(state.aen_event_head_sequence, 'state.aen_event_head_sequence');
    const newHead = asBigInt(request.aen_event_head_sequence, 'request.aen_event_head_sequence');
    if (newHead < oldHead) fail('AEN_EVENT_HEAD_ROLLBACK', 'AEN event head sequence moved backwards');
    if (newHead === oldHead && request.aen_event_head_digest !== state.aen_event_head_digest) {
      fail('AEN_EVENT_HEAD_CONFLICT', 'A different AEN event head digest was presented at an admitted sequence');
    }
  }
  chainRollbackCheck(state, request);
  const chainFinal = isChainFinalGreen(manifest.chain_finality);
  if (policy.require_chain_finality && !chainFinal) {
    fail('PREDECESSOR_FINALITY_REQUIRED', 'The signed continuity anchor must already be chain-final');
  }
  const status = computedMissed > 0
    ? 'RED_GAP'
    : computedLocal;
  const incidents = [...state.incidents];
  if (computedMissed > 0) {
    incidents.push({
      code: 'MISSED_HOURLY_SLOT',
      sequence: request.sequence,
      missed_intervals: computedMissed,
      attestation_digest: cryptoReceipt.attestation_digest,
    });
  }
  if (boot.changed) {
    incidents.push({
      code: 'BOOT_TRANSITION_RECORDED',
      sequence: request.sequence,
      from: state.boot_session_id,
      to: request.boot_session_id,
    });
  }
  const nextDeadline = boot.changed
    ? deadline + interval
    : deadline + (computedMissed === 0 ? 1n : BigInt(computedMissed)) * interval;
  const nextState = {
    ...state,
    key_fingerprint: state.key_fingerprint ?? cryptoReceipt.signer_key_fingerprint,
    policy_digest: state.policy_digest ?? request.policy_digest,
    host_binding_digest: state.host_binding_digest ?? request.host_binding_digest,
    runtime_binding_digest: state.runtime_binding_digest ?? request.runtime_binding_digest,
    status,
    last_sequence: request.sequence,
    last_continuity_kind: 'ADMITTED_ATTESTATION',
    last_slot_id: request.slot_id,
    last_attestation_digest: cryptoReceipt.attestation_digest,
    last_challenge_nonce: request.challenge_nonce,
    boot_session_id: request.boot_session_id,
    last_monotonic_continuous_ns: String(observed),
    next_deadline_monotonic_ns: String(nextDeadline),
    aen_epoch_id: request.aen_epoch_id,
    aen_fence: request.aen_fence,
    aen_event_head_sequence: request.aen_event_head_sequence,
    aen_event_head_digest: request.aen_event_head_digest,
    chain_id: request.chain_id,
    finalized_height: request.finalized_height,
    finalized_block_hash: request.finalized_block_hash,
    current_slot_chain_status: 'CHAIN_PENDING',
    last_observed_utc: request.observed_utc,
    incidents,
  };
  return {
    accepted: true,
    green: status === 'LOCAL_HW_GREEN',
    status,
    local_state: computedLocal,
    chain_state: chainFinal ? 'PREDECESSOR_CHAIN_FINAL_GREEN' : 'PREDECESSOR_CHAIN_FINAL_RED',
    missed_intervals: computedMissed,
    crypto_receipt: cryptoReceipt,
    state: nextState,
  };
}

export function inspectDeadline(state, observedContinuousNs, observedUtc, policyInput = DEFAULT_POLICY) {
  validateStateShape(state);
  if (state.next_deadline_monotonic_ns === null) {
    return { overdue: false, status: state.status, receipt: null };
  }
  const policy = normalizedPolicy(policyInput);
  const observed = asBigInt(observedContinuousNs, 'observedContinuousNs');
  const deadline = asBigInt(state.next_deadline_monotonic_ns, 'next_deadline_monotonic_ns');
  const interval = asBigInt(policy.interval_ns, 'policy.interval_ns');
  const grace = asBigInt(policy.allowed_lateness_ns, 'policy.allowed_lateness_ns');
  const missed = computeGap(observed, deadline, interval, grace);
  if (missed === 0) return { overdue: false, status: state.status, receipt: null };
  const { receipt, receipt_digest: receiptDigest } = createRootGapReceipt({
    host_id: state.host_id,
    host_binding_digest: state.host_binding_digest,
    runtime_binding_digest: state.runtime_binding_digest,
    policy_digest: state.policy_digest,
    root_id: state.root_id,
    previous_boot_session_id: state.boot_session_id,
    current_boot_session_id: state.boot_session_id,
    previous_slot_id: state.last_slot_id,
    current_slot_id: `gap:${state.root_id}:${BigInt(state.last_sequence) + 1n}:${state.next_deadline_monotonic_ns}`,
    previous_sequence: state.last_sequence,
    current_sequence: String(BigInt(state.last_sequence) + 1n),
    previous_continuity_kind: state.last_continuity_kind,
    previous_continuity_digest: state.last_attestation_digest,
    expected_deadline_monotonic_ns: state.next_deadline_monotonic_ns,
    observed_monotonic_ns: String(observed),
    observed_utc: observedUtc,
    interval_ns: String(interval),
    allowed_lateness_ns: String(grace),
    missed_intervals: String(missed),
    aen_epoch_id: state.aen_epoch_id,
    aen_fence: state.aen_fence,
    aen_event_head_sequence: state.aen_event_head_sequence,
    aen_event_head_digest: state.aen_event_head_digest,
    reason: 'WATCHDOG_MISS',
  });
  return { overdue: true, status: 'RED_DEADLINE_MISSED', receipt, receipt_digest: receiptDigest };
}
