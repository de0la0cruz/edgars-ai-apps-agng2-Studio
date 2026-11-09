import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createAggregateGapReceipt,
  createBootTransitionRecord,
  createRootGapReceipt,
  validateRootGapReceipt,
} from '../src/gap.mjs';
import { admitAttestation, initialState } from '../src/state-machine.mjs';
import { verifyEnvelopeCryptography } from '../src/crypto.mjs';
import {
  createStaleSlotDirectiveGapClosure,
  createStaleSlotDirectiveGapClosureAdmissionReceipt,
  validateStaleSlotDirectiveGapClosure,
  validateStaleSlotDirectiveGapClosureAdmissionReceipt,
} from '../src/stale-slot-closure.mjs';
import { digestCanonical } from '../src/canonical.mjs';
import { Sector14Error } from '../src/errors.mjs';
import { compileSchemaGraph, validateSchemaInstance } from '../scripts/package-lib.mjs';
import { GRACE_NS, HOUR_NS, makeEnvelope, testVerifierOptions } from './helpers.mjs';

const H = (label) => digestCanonical({ label });
const ROOTS = ['A0', 'C0', 'G0'];
const HOST = 'mini-m4-primary';
const BOOT = 'boot-session-1';
const INTERVAL = '100';

function verifierOptions(envelope) {
  const options = { ...testVerifierOptions, verifierRuntime: 'IN_PROCESS_TEST_ONLY' };
  return { ...options, postcheckReceipt: verifyEnvelopeCryptography(envelope, options) };
}

function expectCode(fn, code) {
  assert.throws(fn, (error) => error instanceof Sector14Error && error.code === code);
}

function rootGap({
  rootId = 'A0',
  currentSlot = 'hourly:slot:2',
  previousSlot = 'hourly:slot:1',
  previousSequence = '1',
  predecessorKind = 'ADMITTED_ATTESTATION',
  predecessorDigest = H(`${rootId}:attestation:1`),
  observed = '1001',
  previousBoot = BOOT,
  currentBoot = BOOT,
  reason = 'STALE_EXECUTION_BINDING',
  predecessorRootGapReceipt = null,
} = {}) {
  return createRootGapReceipt({
    host_id: HOST,
    host_binding_digest: H('host-binding'),
    runtime_binding_digest: H('runtime-binding'),
    policy_digest: H('policy'),
    root_id: rootId,
    previous_boot_session_id: previousBoot,
    current_boot_session_id: currentBoot,
    previous_slot_id: previousSlot,
    current_slot_id: currentSlot,
    previous_sequence: previousSequence,
    current_sequence: String(BigInt(previousSequence) + 1n),
    previous_continuity_kind: predecessorKind,
    previous_continuity_digest: predecessorDigest,
    expected_deadline_monotonic_ns: '1000',
    observed_monotonic_ns: observed,
    observed_utc: '2026-08-30T12:00:00.000Z',
    interval_ns: INTERVAL,
    allowed_lateness_ns: '0',
    missed_intervals: '1',
    aen_epoch_id: 'epoch-1',
    aen_fence: '7',
    aen_event_head_sequence: '10',
    aen_event_head_digest: H('event-head-10'),
    reason,
  }, {
    predecessorContinuity: {
      kind: predecessorKind,
      digest: predecessorDigest,
      slot_id: previousSlot,
    },
    predecessorRootGapReceipt,
  }).receipt;
}

function directive(index, headSequence = '10', headDigest = H('event-head-10')) {
  const body = {
    schema: 'agng.sector14.durable-slot-directive.v1',
    authority: 'MINI/G0',
    store_scope: 'SHADOW_STAGING',
    durability: 'G0_ATOMIC_DURABLE_SLOT_DIRECTIVE',
    directive_status: 'PENDING',
    slot_id: `hourly:${digestCanonical(BOOT).slice(0, 24)}:${index}`,
    host_id: HOST,
    boot_session_id: BOOT,
    cadence_index: String(index),
    deadline_monotonic_ns: String(1000n + BigInt(index) * BigInt(INTERVAL)),
    binding: {
      activated: true,
      host_id: HOST,
      host_binding_digest: H('host-binding'),
      policy_digest: H('policy'),
      g0_writer_binding_digest: H('g0-writer'),
      cadence_anchor_monotonic_ns: '1000',
      cadence_boot_session_id: BOOT,
      signer_key_fingerprint: H('signer'),
      aen_epoch_id: 'epoch-1',
      aen_fence: '7',
      aen_event_head_sequence: headSequence,
      aen_event_head_digest: headDigest,
      chain_id: 'aen-local-1',
      finalized_height: '100',
      finalized_block_hash: H('block-100'),
    },
  };
  return { ...body, directive_digest: digestCanonical(body) };
}

function successorAdmission(successor) {
  const advancementHash = H('successor-advance');
  const admissionHash = H('successor-admit');
  return {
    schema: 'agng.sector14.durable-slot-directive-admission-receipt.v1',
    protocol: 'AGNG-SECTOR14-DURABLE-SLOT-DIRECTIVE-ADMISSION/1.0',
    state: 'DURABLE_SLOT_DIRECTIVE_ADMITTED_CURRENT',
    directive_digest: successor.directive_digest,
    predecessor_aen_event_head_sequence: '10',
    predecessor_aen_event_head_digest: H('event-head-10'),
    advancement_event_id: 'event:successor:advance',
    advancement_event_sequence: '11',
    advancement_event_hash: advancementHash,
    admission_event_id: 'event:successor:admit',
    admission_event_sequence: '12',
    admission_event_hash: admissionHash,
    post_admission_aen_event_head_sequence: '12',
    post_admission_aen_event_head_digest: admissionHash,
    g0_writer_binding_digest: H('g0-writer'),
  };
}

function closureFixture() {
  const consumed = directive(0);
  const successor = directive(1);
  const consumedAdmissionReceipt = successorAdmission(consumed);
  const successorAdmissionReceipt = successorAdmission(successor);
  const rootGapReceipts = ROOTS.map((rootId) => rootGap({
    rootId,
    currentSlot: consumed.slot_id,
    previousSlot: `hourly:prior:${rootId}`,
  }));
  const aggregateGapReceipt = createAggregateGapReceipt(rootGapReceipts).receipt;
  const rootDigests = Object.fromEntries(ROOTS.map((rootId) => [rootId, H(`state:${rootId}:before`)]));
  const nextRootDigests = Object.fromEntries(ROOTS.map((rootId) => [rootId, H(`state:${rootId}:after`)]));
  const closure = createStaleSlotDirectiveGapClosure({
    slot_id: consumed.slot_id,
    host_id: HOST,
    boot_session_id: BOOT,
    slot_directive_digest: consumed.directive_digest,
    slot_directive_admission_receipt_digest: digestCanonical(consumedAdmissionReceipt),
    slot_execution_binding_receipt_digest: H('execution-binding'),
    slot_execution_provenance_evidence_digest: H('execution-provenance'),
    persisted_evidence_manifest_digest: null,
    persisted_slot_plan_digest: null,
    persisted_partial_phase_digests: { A0: null, C0: null, G0: null },
    previous_root_state_digests: rootDigests,
    next_root_state_digests: nextRootDigests,
    root_gap_receipt_digests: Object.fromEntries(rootGapReceipts.map((item) => [item.root_id, digestCanonical(item)])),
    aggregate_gap_receipt_digest: digestCanonical(aggregateGapReceipt),
    consumed_cadence_index: '0',
    deadline_monotonic_ns: '1000',
    observed_monotonic_ns: '1001',
    observed_utc: '2026-08-30T12:00:00.000Z',
    interval_ns: INTERVAL,
    allowed_lateness_ns: '0',
    missed_intervals: '1',
    successor_slot_id: successor.slot_id,
    successor_slot_directive_digest: successor.directive_digest,
    successor_slot_directive_admission_receipt_digest: digestCanonical(successorAdmissionReceipt),
    successor_cadence_index: '1',
    successor_deadline_monotonic_ns: '1100',
    g0_writer_binding_digest: H('g0-writer'),
  }, {
    directive: consumed,
    directiveAdmissionReceipt: consumedAdmissionReceipt,
    rootGapReceipts,
    aggregateGapReceipt,
    successorDirective: successor,
    successorDirectiveAdmissionReceipt: successorAdmissionReceipt,
  }).receipt;
  const ledgerEvent = {
    event_id: 'event:closure:admit',
    event_sequence: '13',
    previous_event_hash: successorAdmissionReceipt.post_admission_aen_event_head_digest,
    event_hash: H('closure-admission-event'),
    actor: 'MINI/G0',
    event_type: 'SECTOR14_STALE_SLOT_DIRECTIVE_GAP_CLOSURE_ADMITTED',
    subject_type: 'SECTOR14_STALE_SLOT_DIRECTIVE_GAP_CLOSURE',
    subject_id: digestCanonical(closure),
    payload_digest: digestCanonical(closure),
  };
  const admission = createStaleSlotDirectiveGapClosureAdmissionReceipt({
    closure_receipt_digest: digestCanonical(closure),
    slot_directive_digest: consumed.directive_digest,
    aggregate_gap_receipt_digest: digestCanonical(aggregateGapReceipt),
    successor_slot_directive_digest: successor.directive_digest,
    successor_slot_directive_admission_receipt_digest: digestCanonical(successorAdmissionReceipt),
    predecessor_aen_event_head_sequence: '12',
    predecessor_aen_event_head_digest: successorAdmissionReceipt.post_admission_aen_event_head_digest,
    admission_event_id: ledgerEvent.event_id,
    admission_event_sequence: ledgerEvent.event_sequence,
    admission_event_hash: ledgerEvent.event_hash,
    post_admission_aen_event_head_sequence: ledgerEvent.event_sequence,
    post_admission_aen_event_head_digest: ledgerEvent.event_hash,
    g0_writer_binding_digest: H('g0-writer'),
  }, {
    closure,
    directive: consumed,
    aggregateGapReceipt,
    successorDirective: successor,
    successorDirectiveAdmissionReceipt: successorAdmissionReceipt,
    ledgerEvent,
    expectedG0WriterBindingDigest: H('g0-writer'),
  }).receipt;
  return { admission, ledgerEvent, closure, consumed, consumedAdmissionReceipt, successor, successorAdmissionReceipt, aggregateGapReceipt, rootGapReceipts };
}

test('typed root-gap continuity admits attestation→gap and exact gap→gap only', () => {
  const first = rootGap();
  const second = rootGap({
    currentSlot: 'hourly:slot:3',
    previousSlot: first.current_slot_id,
    previousSequence: first.current_sequence,
    predecessorKind: 'ROOT_GAP',
    predecessorDigest: digestCanonical(first),
    predecessorRootGapReceipt: first,
  });
  assert.equal(second.previous_continuity_kind, 'ROOT_GAP');
  const wrongKind = { ...second, previous_continuity_kind: 'ADMITTED_ATTESTATION' };
  expectCode(() => validateRootGapReceipt(wrongKind, { predecessorRootGapReceipt: first }), 'GAP_PREDECESSOR_JOIN');
  const wrongSlot = { ...second, previous_slot_id: 'hourly:wrong' };
  expectCode(() => validateRootGapReceipt(wrongSlot, { predecessorRootGapReceipt: first }), 'GAP_PREDECESSOR_JOIN');
  const missingSlot = { ...second, previous_slot_id: null };
  expectCode(() => validateRootGapReceipt(missingSlot), 'GAP_PREDECESSOR');
});

test('root-gap continuity survives gap→reboot without pretending the predecessor was an attestation', () => {
  const firstGaps = ROOTS.map((rootId) => rootGap({
    rootId,
    currentSlot: `hourly:old-gap:${rootId}`,
    previousSlot: `hourly:old-attestation:${rootId}`,
  }));
  const rebootGaps = firstGaps.map((prior) => rootGap({
    rootId: prior.root_id,
    currentSlot: 'hourly:new-boot:0',
    previousSlot: prior.current_slot_id,
    previousSequence: prior.current_sequence,
    predecessorKind: 'ROOT_GAP',
    predecessorDigest: digestCanonical(prior),
    previousBoot: BOOT,
    currentBoot: 'boot-session-2',
    reason: 'REBOOT',
    predecessorRootGapReceipt: prior,
  }));
  const aggregate = createAggregateGapReceipt(rebootGaps).receipt;
  const previousRootContinuity = Object.fromEntries(rebootGaps.map((gap) => [gap.root_id, {
    kind: gap.previous_continuity_kind,
    digest: gap.previous_continuity_digest,
    slot_id: gap.previous_slot_id,
  }]));
  const transition = createBootTransitionRecord({
    host_id: HOST,
    host_binding_digest: H('host-binding'),
    runtime_binding_digest: H('runtime-binding'),
    policy_digest: H('policy'),
    previous_boot_session_id: BOOT,
    current_boot_session_id: 'boot-session-2',
    previous_root_continuity: previousRootContinuity,
    aen_epoch_id: 'epoch-1',
    aen_fence: '7',
    aen_event_head_sequence: '10',
    aen_event_head_digest: H('event-head-10'),
    reason: 'REBOOT',
    observed_utc: '2026-08-30T12:00:00.000Z',
  }, aggregate, { rootGapReceipts: rebootGaps }).receipt;
  assert.equal(transition.previous_root_continuity.A0.kind, 'ROOT_GAP');
});

test('reboot and power-cycle gaps reject a zero cadence interval in runtime and schema', async () => {
  const graph = await compileSchemaGraph(new URL('../', import.meta.url).pathname);
  for (const reason of ['REBOOT', 'POWER_CYCLE']) {
    const valid = rootGap({
      previousBoot: BOOT,
      currentBoot: 'boot-session-2',
      reason,
    });
    const zeroInterval = { ...valid, interval_ns: '0' };
    expectCode(() => validateRootGapReceipt(zeroInterval), 'GAP_DECIMAL');
    assert.notDeepEqual(
      validateSchemaInstance(graph, 'gap-receipt.schema.json', zeroInterval),
      [],
      `${reason} zero interval must fail the Draft 2020-12 schema`,
    );
  }
});

test('an admitted root gap can recover only through a new attestation that names its exact digest and slot lineage', () => {
  const firstFixture = makeEnvelope();
  const first = admitAttestation(
    initialState({ hostId: HOST, rootId: 'A0' }),
    firstFixture.envelope,
    verifierOptions(firstFixture.envelope),
  );
  const deadline = BigInt(first.state.next_deadline_monotonic_ns);
  const observed = deadline + GRACE_NS + 1n;
  const gap = createRootGapReceipt({
    host_id: first.state.host_id,
    host_binding_digest: first.state.host_binding_digest,
    runtime_binding_digest: first.state.runtime_binding_digest,
    policy_digest: first.state.policy_digest,
    root_id: 'A0',
    previous_boot_session_id: first.state.boot_session_id,
    current_boot_session_id: first.state.boot_session_id,
    previous_slot_id: first.state.last_slot_id,
    current_slot_id: 'hourly:gap:A0:2',
    previous_sequence: first.state.last_sequence,
    current_sequence: '2',
    previous_continuity_kind: 'ADMITTED_ATTESTATION',
    previous_continuity_digest: first.state.last_attestation_digest,
    expected_deadline_monotonic_ns: String(deadline),
    observed_monotonic_ns: String(observed),
    observed_utc: '2026-08-30T18:02:00.001Z',
    interval_ns: String(HOUR_NS),
    allowed_lateness_ns: String(GRACE_NS),
    missed_intervals: '1',
    aen_epoch_id: first.state.aen_epoch_id,
    aen_fence: first.state.aen_fence,
    aen_event_head_sequence: first.state.aen_event_head_sequence,
    aen_event_head_digest: first.state.aen_event_head_digest,
    reason: 'WATCHDOG_MISS',
  }, {
    predecessorContinuity: {
      kind: 'ADMITTED_ATTESTATION',
      digest: first.state.last_attestation_digest,
      slot_id: first.state.last_slot_id,
    },
  }).receipt;
  const gapDigest = digestCanonical(gap);
  const gapState = {
    ...first.state,
    status: 'RED_GAP',
    last_sequence: gap.current_sequence,
    last_continuity_kind: 'ROOT_GAP',
    last_slot_id: gap.current_slot_id,
    last_attestation_digest: gapDigest,
    last_challenge_nonce: H('gap-anchor'),
    last_monotonic_continuous_ns: String(observed),
    next_deadline_monotonic_ns: String(deadline + HOUR_NS),
    last_observed_utc: gap.observed_utc,
  };
  const recoveryFixture = makeEnvelope({
    keyPair: firstFixture.keyPair,
    sequence: '3',
    previousDigest: gapDigest,
    slotId: 'hourly:recovery:3',
    deadlineNs: gapState.next_deadline_monotonic_ns,
    monotonicNs: gapState.next_deadline_monotonic_ns,
  });
  const recovered = admitAttestation(gapState, recoveryFixture.envelope, verifierOptions(recoveryFixture.envelope));
  assert.equal(recovered.status, 'LOCAL_HW_GREEN');
  assert.equal(recovered.state.last_continuity_kind, 'ADMITTED_ATTESTATION');
  assert.equal(recovered.state.last_slot_id, recoveryFixture.envelope.signed_request.slot_id);
});

test('stale closure admission exact-binds G0 event head and directive CAS swap', () => {
  const fixture = closureFixture();
  assert.equal(validateStaleSlotDirectiveGapClosureAdmissionReceipt(fixture.admission, {
    closure: fixture.closure,
    directive: fixture.consumed,
    aggregateGapReceipt: fixture.aggregateGapReceipt,
    successorDirective: fixture.successor,
    successorDirectiveAdmissionReceipt: fixture.successorAdmissionReceipt,
    ledgerEvent: fixture.ledgerEvent,
    expectedG0WriterBindingDigest: H('g0-writer'),
  }).pending_directive_cas, 'EXACT_CONSUME_AND_SUCCESSOR_INSERT');
  const wrongCas = { ...fixture.admission, pending_directive_cas: 'EXACT_MATCH' };
  expectCode(() => validateStaleSlotDirectiveGapClosureAdmissionReceipt(wrongCas, {}), 'STALE_SLOT_CLOSURE_ADMISSION_IDENTITY');
  const wrongActor = { ...fixture.ledgerEvent, actor: 'MINI/A0' };
  expectCode(() => validateStaleSlotDirectiveGapClosureAdmissionReceipt(fixture.admission, {
    closure: fixture.closure,
    directive: fixture.consumed,
    aggregateGapReceipt: fixture.aggregateGapReceipt,
    successorDirective: fixture.successor,
    successorDirectiveAdmissionReceipt: fixture.successorAdmissionReceipt,
    ledgerEvent: wrongActor,
    expectedG0WriterBindingDigest: H('g0-writer'),
  }), 'STALE_SLOT_CLOSURE_ADMISSION_EVENT');
  const wrongHead = { ...fixture.admission, predecessor_aen_event_head_digest: H('wrong-head') };
  expectCode(() => validateStaleSlotDirectiveGapClosureAdmissionReceipt(wrongHead, {
    closure: fixture.closure,
    directive: fixture.consumed,
    aggregateGapReceipt: fixture.aggregateGapReceipt,
    successorDirective: fixture.successor,
    successorDirectiveAdmissionReceipt: fixture.successorAdmissionReceipt,
    ledgerEvent: fixture.ledgerEvent,
    expectedG0WriterBindingDigest: H('g0-writer'),
  }), 'STALE_SLOT_CLOSURE_ADMISSION_HEAD');
});

test('stale closure exact-joins consumed admission, root-gap cadence, and successor admission', () => {
  const fixture = closureFixture();
  const options = {
    directive: fixture.consumed,
    directiveAdmissionReceipt: fixture.consumedAdmissionReceipt,
    rootGapReceipts: fixture.rootGapReceipts,
    aggregateGapReceipt: fixture.aggregateGapReceipt,
    successorDirective: fixture.successor,
    successorDirectiveAdmissionReceipt: fixture.successorAdmissionReceipt,
  };
  assert.equal(validateStaleSlotDirectiveGapClosure(fixture.closure, options).slot_id, fixture.consumed.slot_id);
  expectCode(() => validateStaleSlotDirectiveGapClosure({
    ...fixture.closure, observed_monotonic_ns: '1002',
  }, options), 'STALE_SLOT_CLOSURE_GAP_JOIN');
  const wrongConsumedAdmission = {
    ...fixture.consumedAdmissionReceipt,
    predecessor_aen_event_head_digest: H('wrong-consumed-predecessor'),
  };
  expectCode(() => validateStaleSlotDirectiveGapClosure({
    ...fixture.closure,
    slot_directive_admission_receipt_digest: digestCanonical(wrongConsumedAdmission),
  }, { ...options, directiveAdmissionReceipt: wrongConsumedAdmission }), 'STALE_SLOT_CLOSURE_DIRECTIVE_JOIN');
  const wrongSuccessorAdmission = {
    ...fixture.successorAdmissionReceipt,
    admission_event_sequence: '13',
    post_admission_aen_event_head_sequence: '13',
  };
  expectCode(() => validateStaleSlotDirectiveGapClosure({
    ...fixture.closure,
    successor_slot_directive_admission_receipt_digest: digestCanonical(wrongSuccessorAdmission),
  }, { ...options, successorDirectiveAdmissionReceipt: wrongSuccessorAdmission }), 'STALE_SLOT_CLOSURE_SUCCESSOR_JOIN');
});

test('gap and stale-closure admission fixtures satisfy their Draft 2020-12 schemas', async () => {
  const graph = await compileSchemaGraph(new URL('../', import.meta.url).pathname);
  const gap = rootGap();
  const fixture = closureFixture();
  assert.deepEqual(validateSchemaInstance(graph, 'gap-receipt.schema.json', gap), []);
  assert.deepEqual(validateSchemaInstance(
    graph,
    'stale-slot-directive-gap-closure-admission-receipt.schema.json',
    fixture.admission,
  ), []);
});
