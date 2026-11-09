import test from 'node:test';
import assert from 'node:assert/strict';

import { digestCanonical } from '../src/canonical.mjs';
import { Sector14Error } from '../src/errors.mjs';
import {
  createAggregateGapReceipt,
  createBootTransitionRecord,
  createRootGapReceipt,
} from '../src/gap.mjs';
import {
  createBootTransitionReanchorBundle,
  validateBootTransitionReanchorAdmissionReceipt,
  validateBootTransitionReanchorResult,
} from '../src/boot-reanchor.mjs';

const H = (label) => digestCanonical({ label });
const INTERVAL = '3600000000000';
const LATENESS = '120000000000';
const OLD_BOOT = 'boot-old';
const NEW_BOOT = 'boot-new';
const HOST = 'mini-m4-primary';
const BINDING_ID = 'sector14-binding-1';

function directive({ boot, anchor, index, binding }) {
  const body = {
    schema: 'agng.sector14.durable-slot-directive.v1',
    authority: 'MINI/G0',
    store_scope: 'SHADOW_STAGING',
    durability: 'G0_ATOMIC_DURABLE_SLOT_DIRECTIVE',
    directive_status: 'PENDING',
    slot_id: `hourly:${digestCanonical(boot).slice(0, 24)}:${index}`,
    host_id: HOST,
    boot_session_id: boot,
    cadence_index: String(index),
    deadline_monotonic_ns: String(BigInt(anchor) + BigInt(index) * BigInt(INTERVAL)),
    binding: {
      activated: true,
      host_id: HOST,
      host_binding_digest: H('host-binding'),
      policy_digest: H('policy'),
      g0_writer_binding_digest: H('g0-writer'),
      cadence_anchor_monotonic_ns: String(anchor),
      cadence_boot_session_id: boot,
      signer_key_fingerprint: H('g0-key'),
      aen_epoch_id: 'epoch-1',
      aen_fence: '7',
      aen_event_head_sequence: binding.sequence,
      aen_event_head_digest: binding.digest,
      chain_id: 'aen-local-1',
      finalized_height: '100',
      finalized_block_hash: H('block-100'),
    },
  };
  return { ...body, directive_digest: digestCanonical(body) };
}

function directiveAdmission(value, {
  predecessorSequence,
  predecessorDigest,
  advancementSequence,
  admissionSequence,
  label,
}) {
  const advancementHash = H(`${label}:advance`);
  const admissionHash = H(`${label}:admit`);
  return {
    schema: 'agng.sector14.durable-slot-directive-admission-receipt.v1',
    protocol: 'AGNG-SECTOR14-DURABLE-SLOT-DIRECTIVE-ADMISSION/1.0',
    state: 'DURABLE_SLOT_DIRECTIVE_ADMITTED_CURRENT',
    directive_digest: value.directive_digest,
    predecessor_aen_event_head_sequence: predecessorSequence,
    predecessor_aen_event_head_digest: predecessorDigest,
    advancement_event_id: `${label}:advance`,
    advancement_event_sequence: advancementSequence,
    advancement_event_hash: advancementHash,
    admission_event_id: `${label}:admit`,
    admission_event_sequence: admissionSequence,
    admission_event_hash: admissionHash,
    post_admission_aen_event_head_sequence: admissionSequence,
    post_admission_aen_event_head_digest: admissionHash,
    g0_writer_binding_digest: value.binding.g0_writer_binding_digest,
  };
}

function fixture() {
  const stale = directive({
    boot: OLD_BOOT,
    anchor: '1000',
    index: 0,
    binding: { sequence: '10', digest: H('event-10') },
  });
  const staleAdmission = directiveAdmission(stale, {
    predecessorSequence: '10', predecessorDigest: H('event-10'),
    advancementSequence: '11', admissionSequence: '12', label: 'stale',
  });
  const observed = '5000';
  const observedUtc = '2026-08-30T22:45:00.000Z';
  const roots = ['A0', 'C0', 'G0'].map((rootId) => createRootGapReceipt({
    host_id: HOST,
    host_binding_digest: stale.binding.host_binding_digest,
    runtime_binding_digest: H('runtime'),
    policy_digest: stale.binding.policy_digest,
    root_id: rootId,
    previous_boot_session_id: OLD_BOOT,
    current_boot_session_id: NEW_BOOT,
    previous_slot_id: `hourly:prior:${rootId}`,
    current_slot_id: stale.slot_id,
    previous_sequence: '4',
    current_sequence: '5',
    previous_continuity_kind: 'ADMITTED_ATTESTATION',
    previous_continuity_digest: H(`previous:${rootId}`),
    expected_deadline_monotonic_ns: stale.deadline_monotonic_ns,
    observed_monotonic_ns: observed,
    observed_utc: observedUtc,
    interval_ns: INTERVAL,
    allowed_lateness_ns: LATENESS,
    missed_intervals: '1',
    aen_epoch_id: stale.binding.aen_epoch_id,
    aen_fence: stale.binding.aen_fence,
    aen_event_head_sequence: staleAdmission.post_admission_aen_event_head_sequence,
    aen_event_head_digest: staleAdmission.post_admission_aen_event_head_digest,
    reason: 'REBOOT',
  }).receipt);
  const aggregate = createAggregateGapReceipt(roots).receipt;
  const bootTransition = createBootTransitionRecord({
    host_id: HOST,
    host_binding_digest: stale.binding.host_binding_digest,
    runtime_binding_digest: H('runtime'),
    policy_digest: stale.binding.policy_digest,
    previous_boot_session_id: OLD_BOOT,
    current_boot_session_id: NEW_BOOT,
    previous_root_continuity: Object.fromEntries(roots.map((root) => [root.root_id, {
      kind: root.previous_continuity_kind,
      digest: root.previous_continuity_digest,
      slot_id: root.previous_slot_id,
    }])),
    aen_epoch_id: stale.binding.aen_epoch_id,
    aen_fence: stale.binding.aen_fence,
    aen_event_head_sequence: staleAdmission.post_admission_aen_event_head_sequence,
    aen_event_head_digest: staleAdmission.post_admission_aen_event_head_digest,
    reason: 'REBOOT',
    observed_utc: observedUtc,
  }, aggregate).receipt;
  const anchor = {
    schema: 'agng.sector14.current-boot-cadence-anchor.v1',
    assurance_profile: 'HOST_ASSISTED_HARDWARE_BACKED_ATTESTATION_NOT_CONFIDENTIAL_TEE',
    protocol: 'AGNG-SECTOR14-CURRENT-BOOT-CADENCE-ANCHOR/1.0',
    state: 'CURRENT_BOOT_CADENCE_ANCHOR_MEASURED',
    host_id: HOST,
    binding_id: BINDING_ID,
    host_binding_digest: stale.binding.host_binding_digest,
    runtime_binding_digest: H('runtime'),
    policy_digest: stale.binding.policy_digest,
    previous_boot_session_id: OLD_BOOT,
    current_boot_session_id: NEW_BOOT,
    boot_transition_digest: digestCanonical(bootTransition),
    aggregate_gap_receipt_digest: digestCanonical(aggregate),
    observed_monotonic_ns: observed,
    observed_utc: observedUtc,
    cadence_anchor_monotonic_ns: observed,
    interval_ns: INTERVAL,
    allowed_lateness_ns: LATENESS,
    aen_epoch_id: stale.binding.aen_epoch_id,
    aen_fence: stale.binding.aen_fence,
    aen_event_head_sequence: '17',
    aen_event_head_digest: H('event-17'),
    chain_id: stale.binding.chain_id,
    finalized_height: stale.binding.finalized_height,
    finalized_block_hash: stale.binding.finalized_block_hash,
    g0_writer_binding_digest: stale.binding.g0_writer_binding_digest,
    no_public_commitment: true,
  };
  const anchorAdmission = {
    schema: 'agng.sector14.current-boot-cadence-anchor-admission-receipt.v1',
    protocol: 'AGNG-SECTOR14-CURRENT-BOOT-CADENCE-ANCHOR-ADMISSION/1.0',
    state: 'CURRENT_BOOT_CADENCE_ANCHOR_ADMITTED',
    anchor_digest: digestCanonical(anchor),
    boot_transition_digest: anchor.boot_transition_digest,
    aggregate_gap_receipt_digest: anchor.aggregate_gap_receipt_digest,
    predecessor_aen_event_head_sequence: anchor.aen_event_head_sequence,
    predecessor_aen_event_head_digest: anchor.aen_event_head_digest,
    admission_event_id: 'boot-anchor:admit',
    admission_event_sequence: '18',
    admission_event_hash: H('event-18'),
    post_admission_aen_event_head_sequence: '18',
    post_admission_aen_event_head_digest: H('event-18'),
    g0_writer_binding_digest: stale.binding.g0_writer_binding_digest,
    transaction_mode: 'BEGIN_IMMEDIATE',
  };
  const successor = directive({
    boot: NEW_BOOT,
    anchor: observed,
    index: 1,
    binding: {
      sequence: anchorAdmission.post_admission_aen_event_head_sequence,
      digest: anchorAdmission.post_admission_aen_event_head_digest,
    },
  });
  const successorAdmission = directiveAdmission(successor, {
    predecessorSequence: '18', predecessorDigest: H('event-18'),
    advancementSequence: '19', admissionSequence: '20', label: 'successor',
  });
  const options = {
    staleDirective: stale,
    staleDirectiveAdmissionReceipt: staleAdmission,
    expectedBindingId: BINDING_ID,
    expectedRuntimeBindingDigest: H('runtime'),
    expectedCurrentBootSessionId: NEW_BOOT,
    expectedScope: 'SHADOW_STAGING',
    intervalNs: INTERVAL,
    allowedLatenessNs: LATENESS,
    observationFloorMonotonicNs: '4999',
    observationCeilingMonotonicNs: '5001',
  };
  const created = createBootTransitionReanchorBundle({
    host_id: HOST,
    binding_id: BINDING_ID,
    stale_slot_directive_digest: stale.directive_digest,
    stale_slot_directive_admission_receipt_digest: digestCanonical(staleAdmission),
    previous_boot_session_id: OLD_BOOT,
    current_boot_session_id: NEW_BOOT,
    root_gap_receipts: roots,
    root_gap_receipt_digests: Object.fromEntries(roots.map((root) => [root.root_id, digestCanonical(root)])),
    aggregate_gap_receipt: aggregate,
    aggregate_gap_receipt_digest: digestCanonical(aggregate),
    boot_transition: bootTransition,
    boot_transition_digest: digestCanonical(bootTransition),
    current_boot_anchor: anchor,
    current_boot_anchor_digest: digestCanonical(anchor),
    current_boot_anchor_admission_receipt: anchorAdmission,
    current_boot_anchor_admission_receipt_digest: digestCanonical(anchorAdmission),
    successor_slot_directive: successor,
    successor_slot_directive_digest: successor.directive_digest,
    successor_slot_directive_admission_receipt: successorAdmission,
    successor_slot_directive_admission_receipt_digest: digestCanonical(successorAdmission),
    g0_writer_binding_digest: stale.binding.g0_writer_binding_digest,
  }, options);
  const admission = {
    schema: 'agng.sector14.boot-transition-reanchor-admission-receipt.v1',
    protocol: 'AGNG-SECTOR14-BOOT-TRANSITION-REANCHOR-ADMISSION/1.0',
    state: 'BOOT_TRANSITION_REANCHOR_BUNDLE_ADMITTED_CURRENT',
    bundle_digest: created.bundle_digest,
    stale_slot_directive_digest: stale.directive_digest,
    stale_slot_directive_admission_receipt_digest: digestCanonical(staleAdmission),
    successor_slot_directive_digest: successor.directive_digest,
    successor_slot_directive_admission_receipt_digest: digestCanonical(successorAdmission),
    predecessor_aen_event_head_sequence: successorAdmission.post_admission_aen_event_head_sequence,
    predecessor_aen_event_head_digest: successorAdmission.post_admission_aen_event_head_digest,
    admission_event_id: 'boot-reanchor-bundle:admit',
    admission_event_sequence: '21',
    admission_event_hash: H('event-21'),
    post_admission_aen_event_head_sequence: '21',
    post_admission_aen_event_head_digest: H('event-21'),
    g0_writer_binding_digest: stale.binding.g0_writer_binding_digest,
    transaction_mode: 'BEGIN_IMMEDIATE',
    pending_directive_cas: 'EXACT_PENDING_TO_CONSUMED',
    no_public_commitment: true,
  };
  return { ...options, bundle: created.bundle, admission };
}

function clone(value) {
  return structuredClone(value);
}

test('boot reanchor bundle closes exact typed continuity and admits one fresh-boot successor without a circular digest', () => {
  const f = fixture();
  const checked = validateBootTransitionReanchorResult({
    bundle: f.bundle,
    admission_receipt: f.admission,
  }, f);
  assert.equal(checked.bundle.no_public_commitment, true);
  assert.equal(checked.bundle.successor_slot_directive.boot_session_id, NEW_BOOT);
  assert.equal(checked.bundle.successor_slot_directive.cadence_index, '1');
  assert.equal(checked.admission_receipt.bundle_digest, digestCanonical(checked.bundle));
  assert.equal(
    BigInt(checked.admission_receipt.admission_event_sequence),
    BigInt(checked.bundle.successor_slot_directive_admission_receipt.post_admission_aen_event_head_sequence) + 1n,
  );
  assert.equal(Object.hasOwn(checked.bundle, 'bundle_digest'), false, 'bundle digest is external to avoid a self-reference');
});

test('boot reanchor rejects continuity, clock, successor, and G0 CAS substitutions', () => {
  const f = fixture();
  const mutations = [
    (value) => { value.bundle.root_gap_receipt_digests.A0 = H('substituted-root-gap'); },
    (value) => { value.bundle.boot_transition.previous_root_continuity.A0.digest = H('substituted-predecessor'); },
    (value) => { value.bundle.current_boot_anchor.observed_monotonic_ns = '4998'; },
    (value) => { value.bundle.successor_slot_directive_admission_receipt.admission_event_hash = H('substituted-successor-admission'); },
    (value) => { value.admission_receipt.pending_directive_cas = 'NOT_EXACT'; },
    (value) => { value.admission_receipt.predecessor_aen_event_head_digest = H('substituted-head'); },
  ];
  for (const mutate of mutations) {
    const candidate = {
      bundle: clone(f.bundle),
      admission_receipt: clone(f.admission),
    };
    mutate(candidate);
    assert.throws(
      () => validateBootTransitionReanchorResult(candidate, f),
      (error) => error instanceof Sector14Error,
    );
  }
});

test('boot reanchor admission is a distinct post-bundle record and cannot authorize another bundle', () => {
  const f = fixture();
  const other = clone(f.bundle);
  other.current_boot_anchor.observed_utc = '2026-08-30T22:45:00.001Z';
  assert.throws(
    () => validateBootTransitionReanchorAdmissionReceipt(f.admission, {
      bundle: other,
      expectedG0WriterBindingDigest: f.staleDirective.binding.g0_writer_binding_digest,
    }),
    (error) => error instanceof Sector14Error && error.code === 'BOOT_REANCHOR_ADMISSION_JOIN',
  );
});

test('boot reanchor independently rejects a malformed stale directive digest or cadence', () => {
  const f = fixture();
  const badDigest = clone(f.staleDirective);
  badDigest.directive_digest = H('forged-stale-directive-digest');
  assert.throws(
    () => validateBootTransitionReanchorResult({
      bundle: f.bundle,
      admission_receipt: f.admission,
    }, { ...f, staleDirective: badDigest }),
    (error) => error instanceof Sector14Error && error.code === 'SLOT_DIRECTIVE_DIGEST',
  );

  const badCadence = clone(f.staleDirective);
  badCadence.deadline_monotonic_ns = String(BigInt(badCadence.deadline_monotonic_ns) + 1n);
  const { directive_digest: ignored, ...badCadenceBody } = badCadence;
  void ignored;
  badCadence.directive_digest = digestCanonical(badCadenceBody);
  assert.throws(
    () => validateBootTransitionReanchorResult({
      bundle: f.bundle,
      admission_receipt: f.admission,
    }, { ...f, staleDirective: badCadence }),
    (error) => error instanceof Sector14Error && error.code === 'SLOT_DIRECTIVE_CADENCE',
  );
});
