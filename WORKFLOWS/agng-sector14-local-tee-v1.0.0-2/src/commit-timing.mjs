import { ASSURANCE_PROFILE } from './constants.mjs';
import { digestCanonical } from './canonical.mjs';
import { fail } from './errors.mjs';

const HEX = /^[0-9a-f]{64}$/;
const DECIMAL = /^(0|[1-9][0-9]*)$/;
const ROOTS = ['A0', 'C0', 'G0'];
const KEYS = [
  'schema', 'assurance_profile', 'slot_id', 'root_id', 'sequence',
  'attestation_digest', 'signed_request_digest', 'postcheck_receipt_digest',
  'previous_attestation_digest', 'host_binding_digest', 'runtime_binding_digest',
  'policy_digest', 'deadline_monotonic_ns', 'signed_observed_monotonic_ns',
  'observed_monotonic_ns', 'interval_ns', 'allowed_lateness_ns',
  'missed_intervals', 'next_deadline_monotonic_ns', 'state',
];

function exactKeys(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('COMMIT_TIMING_SCHEMA', 'Commit timing receipt must be an object');
  const actual = Object.keys(value).sort();
  const expected = [...KEYS].sort();
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) {
    fail('COMMIT_TIMING_SCHEMA', 'Commit timing receipt has missing or extra fields');
  }
}

export function validateCommitTimingReceipt(receipt, { policy = null } = {}) {
  exactKeys(receipt);
  if (receipt.schema !== 'agng.sector14.commit-timing-receipt.v1' ||
      receipt.assurance_profile !== ASSURANCE_PROFILE ||
      !ROOTS.includes(receipt.root_id) ||
      receipt.state !== 'LOCAL_HW_RED_COMMIT_DEADLINE_EXPIRED' ||
      typeof receipt.slot_id !== 'string' || !receipt.slot_id.startsWith('hourly:')) {
    fail('COMMIT_TIMING_SCHEMA', 'Commit timing receipt identity/profile/state is invalid');
  }
  for (const key of [
    'attestation_digest', 'signed_request_digest', 'postcheck_receipt_digest',
    'host_binding_digest', 'runtime_binding_digest', 'policy_digest',
  ]) {
    if (!HEX.test(receipt[key])) fail('COMMIT_TIMING_DIGEST', `Commit timing ${key} must be 64 lowercase hex`);
  }
  if (receipt.previous_attestation_digest !== 'GENESIS' && !HEX.test(receipt.previous_attestation_digest)) {
    fail('COMMIT_TIMING_DIGEST', 'Commit timing previous_attestation_digest is invalid');
  }
  for (const key of [
    'sequence', 'deadline_monotonic_ns', 'signed_observed_monotonic_ns',
    'observed_monotonic_ns', 'interval_ns', 'allowed_lateness_ns',
    'missed_intervals', 'next_deadline_monotonic_ns',
  ]) {
    if (!DECIMAL.test(receipt[key])) fail('COMMIT_TIMING_DECIMAL', `Commit timing ${key} must be a decimal string`);
  }
  const deadline = BigInt(receipt.deadline_monotonic_ns);
  const observed = BigInt(receipt.observed_monotonic_ns);
  const grace = BigInt(receipt.allowed_lateness_ns);
  const interval = BigInt(receipt.interval_ns);
  const missed = BigInt(receipt.missed_intervals);
  const signedObserved = BigInt(receipt.signed_observed_monotonic_ns);
  if (interval < 1n || missed < 1n || observed < signedObserved || observed <= deadline + grace) {
    fail('COMMIT_TIMING_NOT_LATE', 'Commit timing receipt does not prove expiry beyond the admitted grace window');
  }
  if (policy && (receipt.interval_ns !== policy.interval_ns || receipt.allowed_lateness_ns !== policy.allowed_lateness_ns)) {
    fail('COMMIT_TIMING_POLICY_MISMATCH', 'Commit timing cadence differs from the exact adopted policy');
  }
  const computedMissed = ((observed - deadline - grace - 1n) / interval) + 1n;
  if (missed !== computedMissed || BigInt(receipt.next_deadline_monotonic_ns) !== deadline + missed * interval) {
    fail('COMMIT_TIMING_CADENCE', 'Commit timing receipt missed interval or next deadline is not the absolute no-backfill cadence');
  }
  return receipt;
}

export function createCommitTimingReceipt(fields, options = {}) {
  const receipt = {
    schema: 'agng.sector14.commit-timing-receipt.v1',
    assurance_profile: ASSURANCE_PROFILE,
    ...fields,
    state: 'LOCAL_HW_RED_COMMIT_DEADLINE_EXPIRED',
  };
  validateCommitTimingReceipt(receipt, options);
  return { receipt, receipt_digest: digestCanonical(receipt) };
}

export const COMMIT_TIMING_RECEIPT_KEYS = Object.freeze(KEYS);
