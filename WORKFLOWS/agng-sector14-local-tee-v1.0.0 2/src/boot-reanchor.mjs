import { ASSURANCE_PROFILE, REQUIRED_ROOT_IDS } from './constants.mjs';
import { deepCloneCanonical, digestCanonical } from './canonical.mjs';
import { fail } from './errors.mjs';
import {
  validateAggregateGapReceipt,
  validateBootTransitionRecord,
  validateRootGapReceipt,
} from './gap.mjs';
import {
  validateDurableSlotDirective,
  validateDurableSlotDirectiveAdmissionReceipt,
} from './slot-source.mjs';

const DIGEST = /^[0-9a-f]{64}$/u;
const DECIMAL = /^(0|[1-9][0-9]*)$/u;
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/u;

const BUNDLE_KEYS = Object.freeze([
  'schema', 'assurance_profile', 'protocol', 'state', 'host_id', 'binding_id',
  'stale_slot_directive_digest', 'stale_slot_directive_admission_receipt_digest',
  'previous_boot_session_id', 'current_boot_session_id',
  'root_gap_receipts', 'root_gap_receipt_digests',
  'aggregate_gap_receipt', 'aggregate_gap_receipt_digest',
  'boot_transition', 'boot_transition_digest',
  'current_boot_anchor', 'current_boot_anchor_digest',
  'current_boot_anchor_admission_receipt', 'current_boot_anchor_admission_receipt_digest',
  'successor_slot_directive', 'successor_slot_directive_digest',
  'successor_slot_directive_admission_receipt',
  'successor_slot_directive_admission_receipt_digest',
  'g0_writer_binding_digest', 'no_public_commitment',
]);

const ANCHOR_KEYS = Object.freeze([
  'schema', 'assurance_profile', 'protocol', 'state', 'host_id', 'binding_id',
  'host_binding_digest', 'runtime_binding_digest', 'policy_digest',
  'previous_boot_session_id', 'current_boot_session_id',
  'boot_transition_digest', 'aggregate_gap_receipt_digest',
  'observed_monotonic_ns', 'observed_utc', 'cadence_anchor_monotonic_ns',
  'interval_ns', 'allowed_lateness_ns',
  'aen_epoch_id', 'aen_fence', 'aen_event_head_sequence', 'aen_event_head_digest',
  'chain_id', 'finalized_height', 'finalized_block_hash',
  'g0_writer_binding_digest', 'no_public_commitment',
]);

const ANCHOR_ADMISSION_KEYS = Object.freeze([
  'schema', 'protocol', 'state', 'anchor_digest', 'boot_transition_digest',
  'aggregate_gap_receipt_digest', 'predecessor_aen_event_head_sequence',
  'predecessor_aen_event_head_digest', 'admission_event_id',
  'admission_event_sequence', 'admission_event_hash',
  'post_admission_aen_event_head_sequence', 'post_admission_aen_event_head_digest',
  'g0_writer_binding_digest', 'transaction_mode',
]);

const BUNDLE_ADMISSION_KEYS = Object.freeze([
  'schema', 'protocol', 'state', 'bundle_digest', 'stale_slot_directive_digest',
  'stale_slot_directive_admission_receipt_digest', 'successor_slot_directive_digest',
  'successor_slot_directive_admission_receipt_digest',
  'predecessor_aen_event_head_sequence', 'predecessor_aen_event_head_digest',
  'admission_event_id', 'admission_event_sequence', 'admission_event_hash',
  'post_admission_aen_event_head_sequence', 'post_admission_aen_event_head_digest',
  'g0_writer_binding_digest', 'transaction_mode', 'pending_directive_cas',
  'no_public_commitment',
]);

function exact(value, keys, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    fail('BOOT_REANCHOR_SCHEMA', `${label} must be an object`);
  }
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) {
    fail('BOOT_REANCHOR_SCHEMA', `${label} has missing or extra fields`);
  }
}

function digest(value, label) {
  if (typeof value !== 'string' || !DIGEST.test(value)) {
    fail('BOOT_REANCHOR_SCHEMA', `${label} must be 64 lowercase hex`);
  }
}

function decimal(value, label, { positive = false } = {}) {
  if (typeof value !== 'string' || !DECIMAL.test(value) || (positive && value === '0')) {
    fail('BOOT_REANCHOR_SCHEMA', `${label} must be canonical${positive ? ' positive' : ''} decimal`);
  }
}

function nonempty(value, label) {
  if (typeof value !== 'string' || value.length === 0) {
    fail('BOOT_REANCHOR_SCHEMA', `${label} must be a nonempty string`);
  }
}

function utc(value, label) {
  if (typeof value !== 'string' || !UTC.test(value) || !Number.isFinite(Date.parse(value))) {
    fail('BOOT_REANCHOR_SCHEMA', `${label} must be canonical UTC Z time`);
  }
}

function validateCurrentBootAnchor(anchor, {
  staleDirective,
  aggregateGapReceipt,
  bootTransition,
  expectedBindingId,
  expectedRuntimeBindingDigest,
  expectedCurrentBootSessionId,
  observationFloorMonotonicNs,
  observationCeilingMonotonicNs,
} = {}) {
  exact(anchor, ANCHOR_KEYS, 'currentBootAnchor');
  if (anchor.schema !== 'agng.sector14.current-boot-cadence-anchor.v1' ||
      anchor.assurance_profile !== ASSURANCE_PROFILE ||
      anchor.protocol !== 'AGNG-SECTOR14-CURRENT-BOOT-CADENCE-ANCHOR/1.0' ||
      anchor.state !== 'CURRENT_BOOT_CADENCE_ANCHOR_MEASURED' ||
      anchor.no_public_commitment !== true) {
    fail('BOOT_REANCHOR_ANCHOR_IDENTITY', 'Current-boot anchor identity/state/publication disposition is invalid');
  }
  for (const key of [
    'host_id', 'binding_id', 'previous_boot_session_id', 'current_boot_session_id',
    'aen_epoch_id', 'chain_id',
  ]) nonempty(anchor[key], `currentBootAnchor.${key}`);
  for (const key of [
    'host_binding_digest', 'runtime_binding_digest', 'policy_digest',
    'boot_transition_digest', 'aggregate_gap_receipt_digest', 'aen_event_head_digest',
    'finalized_block_hash', 'g0_writer_binding_digest',
  ]) digest(anchor[key], `currentBootAnchor.${key}`);
  for (const key of [
    'observed_monotonic_ns', 'cadence_anchor_monotonic_ns', 'interval_ns',
    'allowed_lateness_ns', 'aen_fence', 'aen_event_head_sequence', 'finalized_height',
  ]) decimal(anchor[key], `currentBootAnchor.${key}`, {
    positive: ['interval_ns', 'finalized_height'].includes(key),
  });
  utc(anchor.observed_utc, 'currentBootAnchor.observed_utc');
  if (!staleDirective || !aggregateGapReceipt || !bootTransition ||
      anchor.host_id !== staleDirective.host_id ||
      anchor.host_binding_digest !== staleDirective.binding?.host_binding_digest ||
      anchor.policy_digest !== staleDirective.binding?.policy_digest ||
      anchor.g0_writer_binding_digest !== staleDirective.binding?.g0_writer_binding_digest ||
      anchor.previous_boot_session_id !== staleDirective.boot_session_id ||
      anchor.current_boot_session_id === staleDirective.boot_session_id ||
      anchor.current_boot_session_id !== expectedCurrentBootSessionId ||
      anchor.binding_id !== expectedBindingId ||
      anchor.runtime_binding_digest !== expectedRuntimeBindingDigest ||
      anchor.boot_transition_digest !== digestCanonical(bootTransition) ||
      anchor.aggregate_gap_receipt_digest !== digestCanonical(aggregateGapReceipt) ||
      anchor.cadence_anchor_monotonic_ns !== anchor.observed_monotonic_ns ||
      anchor.aen_epoch_id !== bootTransition.aen_epoch_id ||
      anchor.aen_fence !== bootTransition.aen_fence ||
      anchor.chain_id !== staleDirective.binding?.chain_id ||
      anchor.finalized_height !== staleDirective.binding?.finalized_height ||
      anchor.finalized_block_hash !== staleDirective.binding?.finalized_block_hash) {
    fail('BOOT_REANCHOR_ANCHOR_JOIN', 'Current-boot anchor does not join the stale directive, canonical transition, active boot, runtime, and nonrollback chain floor');
  }
  const observed = BigInt(anchor.observed_monotonic_ns);
  if (observationFloorMonotonicNs !== undefined && observed < BigInt(observationFloorMonotonicNs)) {
    fail('BOOT_REANCHOR_ANCHOR_CLOCK', 'Current-boot anchor predates the native reanchor call');
  }
  if (observationCeilingMonotonicNs !== undefined && observed > BigInt(observationCeilingMonotonicNs)) {
    fail('BOOT_REANCHOR_ANCHOR_CLOCK', 'Current-boot anchor postdates the native reanchor return');
  }
  return anchor;
}

function validateCurrentBootAnchorAdmission(receipt, anchor) {
  exact(receipt, ANCHOR_ADMISSION_KEYS, 'currentBootAnchorAdmissionReceipt');
  if (receipt.schema !== 'agng.sector14.current-boot-cadence-anchor-admission-receipt.v1' ||
      receipt.protocol !== 'AGNG-SECTOR14-CURRENT-BOOT-CADENCE-ANCHOR-ADMISSION/1.0' ||
      receipt.state !== 'CURRENT_BOOT_CADENCE_ANCHOR_ADMITTED' ||
      receipt.transaction_mode !== 'BEGIN_IMMEDIATE') {
    fail('BOOT_REANCHOR_ANCHOR_ADMISSION_IDENTITY', 'Current-boot anchor admission identity/state/transaction is invalid');
  }
  for (const key of [
    'anchor_digest', 'boot_transition_digest', 'aggregate_gap_receipt_digest',
    'predecessor_aen_event_head_digest', 'admission_event_hash',
    'post_admission_aen_event_head_digest', 'g0_writer_binding_digest',
  ]) digest(receipt[key], `currentBootAnchorAdmissionReceipt.${key}`);
  for (const key of [
    'predecessor_aen_event_head_sequence', 'admission_event_sequence',
    'post_admission_aen_event_head_sequence',
  ]) decimal(receipt[key], `currentBootAnchorAdmissionReceipt.${key}`);
  nonempty(receipt.admission_event_id, 'currentBootAnchorAdmissionReceipt.admission_event_id');
  if (receipt.anchor_digest !== digestCanonical(anchor) ||
      receipt.boot_transition_digest !== anchor.boot_transition_digest ||
      receipt.aggregate_gap_receipt_digest !== anchor.aggregate_gap_receipt_digest ||
      receipt.predecessor_aen_event_head_sequence !== anchor.aen_event_head_sequence ||
      receipt.predecessor_aen_event_head_digest !== anchor.aen_event_head_digest ||
      BigInt(receipt.admission_event_sequence) !== BigInt(receipt.predecessor_aen_event_head_sequence) + 1n ||
      receipt.post_admission_aen_event_head_sequence !== receipt.admission_event_sequence ||
      receipt.post_admission_aen_event_head_digest !== receipt.admission_event_hash ||
      receipt.g0_writer_binding_digest !== anchor.g0_writer_binding_digest) {
    fail('BOOT_REANCHOR_ANCHOR_ADMISSION_JOIN', 'Current-boot anchor admission does not prove its exact predecessor-to-admission event chain');
  }
  return receipt;
}

export function validateBootTransitionReanchorBundle(value, {
  staleDirective,
  staleDirectiveAdmissionReceipt,
  expectedBindingId,
  expectedRuntimeBindingDigest,
  expectedCurrentBootSessionId,
  expectedScope,
  intervalNs,
  allowedLatenessNs,
  observationFloorMonotonicNs,
  observationCeilingMonotonicNs,
} = {}) {
  let bundle;
  try { bundle = deepCloneCanonical(value); }
  catch (error) { fail('BOOT_REANCHOR_SCHEMA', `Boot reanchor bundle is not canonicalizable: ${error.message}`); }
  exact(bundle, BUNDLE_KEYS, 'bootTransitionReanchorBundle');
  if (bundle.schema !== 'agng.sector14.boot-transition-reanchor-bundle.v1' ||
      bundle.assurance_profile !== ASSURANCE_PROFILE ||
      bundle.protocol !== 'AGNG-SECTOR14-BOOT-TRANSITION-REANCHOR/1.0' ||
      bundle.state !== 'BOOT_TRANSITION_RED_GAP_REANCHORED' ||
      bundle.no_public_commitment !== true) {
    fail('BOOT_REANCHOR_IDENTITY', 'Boot reanchor bundle identity/state/publication disposition is invalid');
  }
  for (const key of ['host_id', 'binding_id', 'previous_boot_session_id', 'current_boot_session_id']) {
    nonempty(bundle[key], `bootTransitionReanchorBundle.${key}`);
  }
  for (const key of [
    'stale_slot_directive_digest', 'stale_slot_directive_admission_receipt_digest',
    'aggregate_gap_receipt_digest', 'boot_transition_digest', 'current_boot_anchor_digest',
    'current_boot_anchor_admission_receipt_digest', 'successor_slot_directive_digest',
    'successor_slot_directive_admission_receipt_digest', 'g0_writer_binding_digest',
  ]) digest(bundle[key], `bootTransitionReanchorBundle.${key}`);
  if (!staleDirective || !staleDirectiveAdmissionReceipt) {
    fail('BOOT_REANCHOR_STALE_DIRECTIVE_JOIN', 'Bundle requires the exact stale pending directive and its admission');
  }
  const checkedStaleDirective = validateDurableSlotDirective(staleDirective, {
    expectedScope,
    intervalNs,
  });
  if (bundle.stale_slot_directive_digest !== checkedStaleDirective.directive_digest ||
      bundle.stale_slot_directive_admission_receipt_digest !== digestCanonical(staleDirectiveAdmissionReceipt) ||
      bundle.host_id !== checkedStaleDirective.host_id || bundle.binding_id !== expectedBindingId ||
      bundle.previous_boot_session_id !== checkedStaleDirective.boot_session_id ||
      bundle.current_boot_session_id === checkedStaleDirective.boot_session_id ||
      bundle.current_boot_session_id !== expectedCurrentBootSessionId ||
      bundle.g0_writer_binding_digest !== checkedStaleDirective.binding.g0_writer_binding_digest) {
    fail('BOOT_REANCHOR_STALE_DIRECTIVE_JOIN', 'Bundle does not consume the exact stale pending directive and its admission');
  }
  validateDurableSlotDirectiveAdmissionReceipt(staleDirectiveAdmissionReceipt, checkedStaleDirective);

  exact(bundle.root_gap_receipt_digests, REQUIRED_ROOT_IDS, 'bootTransitionReanchorBundle.root_gap_receipt_digests');
  if (!Array.isArray(bundle.root_gap_receipts) || bundle.root_gap_receipts.length !== 3) {
    fail('BOOT_REANCHOR_GAP_TRIAD', 'Boot reanchor bundle requires exact A0/C0/G0 root gaps');
  }
  const roots = new Map(bundle.root_gap_receipts.map((receipt) => [receipt.root_id, validateRootGapReceipt(receipt)]));
  if (roots.size !== 3 || REQUIRED_ROOT_IDS.some((rootId) => !roots.has(rootId) ||
      digestCanonical(roots.get(rootId)) !== bundle.root_gap_receipt_digests[rootId])) {
    fail('BOOT_REANCHOR_GAP_TRIAD', 'Boot reanchor root gaps or digest map are incomplete or substituted');
  }
  for (const rootId of REQUIRED_ROOT_IDS) {
    const root = roots.get(rootId);
    if (!['REBOOT', 'POWER_CYCLE'].includes(root.reason) || root.current_slot_id !== checkedStaleDirective.slot_id ||
        root.previous_boot_session_id !== checkedStaleDirective.boot_session_id ||
        root.current_boot_session_id !== bundle.current_boot_session_id ||
        root.host_id !== bundle.host_id || root.host_binding_digest !== checkedStaleDirective.binding.host_binding_digest ||
        root.policy_digest !== checkedStaleDirective.binding.policy_digest ||
        root.expected_deadline_monotonic_ns !== checkedStaleDirective.deadline_monotonic_ns ||
        root.interval_ns !== intervalNs || root.allowed_lateness_ns !== allowedLatenessNs ||
        root.aen_epoch_id !== checkedStaleDirective.binding.aen_epoch_id ||
        root.aen_fence !== checkedStaleDirective.binding.aen_fence ||
        BigInt(root.aen_event_head_sequence) <
          BigInt(staleDirectiveAdmissionReceipt.post_admission_aen_event_head_sequence) ||
        (root.aen_event_head_sequence === staleDirectiveAdmissionReceipt.post_admission_aen_event_head_sequence &&
         root.aen_event_head_digest !== staleDirectiveAdmissionReceipt.post_admission_aen_event_head_digest)) {
      fail('BOOT_REANCHOR_GAP_JOIN', `${rootId} boot gap does not exactly close the stale directive`);
    }
  }
  const aggregate = validateAggregateGapReceipt(bundle.aggregate_gap_receipt, {
    rootGapReceipts: bundle.root_gap_receipts,
  });
  if (digestCanonical(aggregate) !== bundle.aggregate_gap_receipt_digest) {
    fail('BOOT_REANCHOR_AGGREGATE_JOIN', 'Aggregate boot gap digest is substituted');
  }
  const transition = validateBootTransitionRecord(bundle.boot_transition, {
    aggregateGapReceipt: aggregate,
  });
  if (digestCanonical(transition) !== bundle.boot_transition_digest ||
      transition.previous_boot_session_id !== bundle.previous_boot_session_id ||
      transition.current_boot_session_id !== bundle.current_boot_session_id ||
      REQUIRED_ROOT_IDS.some((rootId) => {
        const predecessor = transition.previous_root_continuity[rootId];
        const root = roots.get(rootId);
        return predecessor.kind !== root.previous_continuity_kind ||
          predecessor.digest !== root.previous_continuity_digest ||
          predecessor.slot_id !== root.previous_slot_id;
      })) {
    fail('BOOT_REANCHOR_TRANSITION_JOIN', 'Canonical boot transition does not bind the exact root-gap predecessor triad');
  }

  const anchor = validateCurrentBootAnchor(bundle.current_boot_anchor, {
    staleDirective: checkedStaleDirective,
    aggregateGapReceipt: aggregate,
    bootTransition: transition,
    expectedBindingId,
    expectedRuntimeBindingDigest,
    expectedCurrentBootSessionId,
    observationFloorMonotonicNs,
    observationCeilingMonotonicNs,
  });
  if (digestCanonical(anchor) !== bundle.current_boot_anchor_digest ||
      anchor.interval_ns !== intervalNs || anchor.allowed_lateness_ns !== allowedLatenessNs ||
      BigInt(anchor.aen_event_head_sequence) < BigInt(transition.aen_event_head_sequence) ||
      (anchor.aen_event_head_sequence === transition.aen_event_head_sequence &&
       anchor.aen_event_head_digest !== transition.aen_event_head_digest)) {
    fail('BOOT_REANCHOR_ANCHOR_JOIN', 'Current-boot anchor digest or cadence differs from the bundle');
  }
  if (REQUIRED_ROOT_IDS.some((rootId) =>
    roots.get(rootId).observed_monotonic_ns !== anchor.observed_monotonic_ns ||
    roots.get(rootId).observed_utc !== anchor.observed_utc ||
    roots.get(rootId).runtime_binding_digest !== anchor.runtime_binding_digest)) {
    fail('BOOT_REANCHOR_ANCHOR_JOIN', 'Current-boot anchor and root-gap observations do not share one measured reboot boundary');
  }
  const anchorAdmission = validateCurrentBootAnchorAdmission(
    bundle.current_boot_anchor_admission_receipt, anchor,
  );
  if (digestCanonical(anchorAdmission) !== bundle.current_boot_anchor_admission_receipt_digest) {
    fail('BOOT_REANCHOR_ANCHOR_ADMISSION_JOIN', 'Current-boot anchor admission digest is substituted');
  }

  const successor = validateDurableSlotDirective(bundle.successor_slot_directive, {
    expectedScope,
    intervalNs,
  });
  const successorAdmission = validateDurableSlotDirectiveAdmissionReceipt(
    bundle.successor_slot_directive_admission_receipt, successor,
  );
  if (successor.directive_digest !== bundle.successor_slot_directive_digest ||
      digestCanonical(successorAdmission) !== bundle.successor_slot_directive_admission_receipt_digest ||
      successor.host_id !== bundle.host_id || successor.boot_session_id !== bundle.current_boot_session_id ||
      successor.cadence_index !== '1' ||
      successor.binding.cadence_anchor_monotonic_ns !== anchor.cadence_anchor_monotonic_ns ||
      successor.binding.cadence_boot_session_id !== anchor.current_boot_session_id ||
      successor.binding.host_binding_digest !== anchor.host_binding_digest ||
      successor.binding.policy_digest !== anchor.policy_digest ||
      successor.binding.g0_writer_binding_digest !== anchor.g0_writer_binding_digest ||
      successor.binding.aen_epoch_id !== anchor.aen_epoch_id || successor.binding.aen_fence !== anchor.aen_fence ||
      successor.binding.aen_event_head_sequence !== anchorAdmission.post_admission_aen_event_head_sequence ||
      successor.binding.aen_event_head_digest !== anchorAdmission.post_admission_aen_event_head_digest ||
      successor.binding.chain_id !== anchor.chain_id || successor.binding.finalized_height !== anchor.finalized_height ||
      successor.binding.finalized_block_hash !== anchor.finalized_block_hash) {
    fail('BOOT_REANCHOR_SUCCESSOR_JOIN', 'Successor directive/admission is not the first full-interval current-boot cadence continuation');
  }
  return bundle;
}

export function validateBootTransitionReanchorAdmissionReceipt(receipt, {
  bundle,
  expectedG0WriterBindingDigest,
} = {}) {
  exact(receipt, BUNDLE_ADMISSION_KEYS, 'bootTransitionReanchorAdmissionReceipt');
  if (receipt.schema !== 'agng.sector14.boot-transition-reanchor-admission-receipt.v1' ||
      receipt.protocol !== 'AGNG-SECTOR14-BOOT-TRANSITION-REANCHOR-ADMISSION/1.0' ||
      receipt.state !== 'BOOT_TRANSITION_REANCHOR_BUNDLE_ADMITTED_CURRENT' ||
      receipt.transaction_mode !== 'BEGIN_IMMEDIATE' ||
      receipt.pending_directive_cas !== 'EXACT_PENDING_TO_CONSUMED' ||
      receipt.no_public_commitment !== true) {
    fail('BOOT_REANCHOR_ADMISSION_IDENTITY', 'Boot reanchor admission identity/state/CAS/publication disposition is invalid');
  }
  for (const key of [
    'bundle_digest', 'stale_slot_directive_digest',
    'stale_slot_directive_admission_receipt_digest', 'successor_slot_directive_digest',
    'successor_slot_directive_admission_receipt_digest', 'predecessor_aen_event_head_digest',
    'admission_event_hash', 'post_admission_aen_event_head_digest', 'g0_writer_binding_digest',
  ]) digest(receipt[key], `bootTransitionReanchorAdmissionReceipt.${key}`);
  for (const key of [
    'predecessor_aen_event_head_sequence', 'admission_event_sequence',
    'post_admission_aen_event_head_sequence',
  ]) decimal(receipt[key], `bootTransitionReanchorAdmissionReceipt.${key}`);
  nonempty(receipt.admission_event_id, 'bootTransitionReanchorAdmissionReceipt.admission_event_id');
  if (!bundle || receipt.bundle_digest !== digestCanonical(bundle) ||
      receipt.stale_slot_directive_digest !== bundle.stale_slot_directive_digest ||
      receipt.stale_slot_directive_admission_receipt_digest !== bundle.stale_slot_directive_admission_receipt_digest ||
      receipt.successor_slot_directive_digest !== bundle.successor_slot_directive_digest ||
      receipt.successor_slot_directive_admission_receipt_digest !== bundle.successor_slot_directive_admission_receipt_digest ||
      receipt.predecessor_aen_event_head_sequence !==
        bundle.successor_slot_directive_admission_receipt.post_admission_aen_event_head_sequence ||
      receipt.predecessor_aen_event_head_digest !==
        bundle.successor_slot_directive_admission_receipt.post_admission_aen_event_head_digest ||
      BigInt(receipt.admission_event_sequence) !== BigInt(receipt.predecessor_aen_event_head_sequence) + 1n ||
      receipt.post_admission_aen_event_head_sequence !== receipt.admission_event_sequence ||
      receipt.post_admission_aen_event_head_digest !== receipt.admission_event_hash ||
      receipt.g0_writer_binding_digest !== bundle.g0_writer_binding_digest ||
      receipt.g0_writer_binding_digest !== expectedG0WriterBindingDigest) {
    fail('BOOT_REANCHOR_ADMISSION_JOIN', 'Boot reanchor admission does not prove exact bundle, pending CAS, successor admission, and post-event head');
  }
  return receipt;
}

export function validateBootTransitionReanchorResult(result, options = {}) {
  exact(result, ['bundle', 'admission_receipt'], 'bootTransitionReanchorProviderResult');
  const bundle = validateBootTransitionReanchorBundle(result.bundle, options);
  const admissionReceipt = validateBootTransitionReanchorAdmissionReceipt(result.admission_receipt, {
    bundle,
    expectedG0WriterBindingDigest: options.staleDirective?.binding?.g0_writer_binding_digest,
  });
  return Object.freeze({ bundle, admission_receipt: admissionReceipt });
}

export function createBootTransitionReanchorBundle(input, options = {}) {
  const bundle = {
    schema: 'agng.sector14.boot-transition-reanchor-bundle.v1',
    assurance_profile: ASSURANCE_PROFILE,
    protocol: 'AGNG-SECTOR14-BOOT-TRANSITION-REANCHOR/1.0',
    state: 'BOOT_TRANSITION_RED_GAP_REANCHORED',
    ...input,
    no_public_commitment: true,
  };
  const validated = validateBootTransitionReanchorBundle(bundle, options);
  return Object.freeze({ bundle: validated, bundle_digest: digestCanonical(validated) });
}

export const BOOT_TRANSITION_REANCHOR_BUNDLE_KEYS = BUNDLE_KEYS;
export const CURRENT_BOOT_CADENCE_ANCHOR_KEYS = ANCHOR_KEYS;
export const CURRENT_BOOT_CADENCE_ANCHOR_ADMISSION_KEYS = ANCHOR_ADMISSION_KEYS;
export const BOOT_TRANSITION_REANCHOR_ADMISSION_KEYS = BUNDLE_ADMISSION_KEYS;
