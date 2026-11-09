import test from 'node:test';
import assert from 'node:assert/strict';
import { sign as signBytes } from 'node:crypto';
import {
  canonicalJson,
  canonicalLine,
  digestCanonical,
  initialState,
  admitAttestation as coreAdmitAttestation,
  verifyEnvelopeCryptography,
  createPublicCommitment as coreCreatePublicCommitment,
  createAggregatePublicCommitment,
  inspectDeadline,
  createMockTestKeyPair,
  createRootGapReceipt,
  createAggregateGapReceipt,
  createBootTransitionRecord,
  Sector14Error,
} from '../src/index.mjs';
import { ACTIVE_POLICY_DIGEST, BASE_NS, GRACE_NS, HOUR_NS, hex, makeEnvelope, makeEvidence, testVerifierOptions } from './helpers.mjs';

function clone(value) { return structuredClone(value); }
function postcheckOptions(envelope, options = {}) {
  const merged = { ...testVerifierOptions, ...options, verifierRuntime: 'IN_PROCESS_TEST_ONLY' };
  return { ...merged, postcheckReceipt: verifyEnvelopeCryptography(envelope, merged) };
}
function admitAttestation(state, envelope, options = {}) {
  return coreAdmitAttestation(state, envelope, postcheckOptions(envelope, options));
}
function createPublicCommitment(envelope, options = {}) {
  return coreCreatePublicCommitment(envelope, postcheckOptions(envelope, options));
}
function expectCode(fn, code) {
  assert.throws(fn, (error) => error instanceof Sector14Error && error.code === code);
}
function admitFirst(options = {}) {
  const fixture = makeEnvelope(options);
  const state = initialState({ hostId: 'mini-m4-primary', rootId: options.rootId ?? 'A0' });
  const result = admitAttestation(state, fixture.envelope, testVerifierOptions);
  return { ...fixture, result };
}

test('canonical JSON sorts keys and persisted profile has one LF', () => {
  assert.equal(canonicalJson({ z: 1, a: ['x', true] }), '{"a":["x",true],"z":1}');
  assert.equal(canonicalLine({ z: 1, a: 2 }), '{"a":2,"z":1}\n');
});

test('canonical JSON rejects unsafe or fractional numbers', () => {
  expectCode(() => canonicalJson({ value: 1.5 }), 'NON_CANONICAL_NUMBER');
  expectCode(() => canonicalJson({ value: Number.MAX_SAFE_INTEGER + 1 }), 'NON_CANONICAL_NUMBER');
});

test('test-only P-256 envelope verifies only with explicit test admission', () => {
  const { envelope } = makeEnvelope();
  const receipt = verifyEnvelopeCryptography(envelope, testVerifierOptions);
  assert.equal(receipt.state, 'LOCAL_HW_GREEN');
  expectCode(() => verifyEnvelopeCryptography(envelope), 'TEST_SIGNER_FORBIDDEN');
});

test('unresolved AUTO is never valid returned signer evidence', () => {
  const { envelope } = makeEnvelope();
  envelope.signed_request.monotonic_continuous_ns = 'AUTO';
  expectCode(() => verifyEnvelopeCryptography(envelope, testVerifierOptions), 'SCHEMA_PATTERN');
});

test('confidential-computing assurance claim is rejected', () => {
  const { envelope } = makeEnvelope();
  envelope.assurance_profile = 'CONFIDENTIAL_TEE';
  expectCode(() => verifyEnvelopeCryptography(envelope, testVerifierOptions), 'ASSURANCE_PROFILE');
});

test('extra envelope fields are rejected', () => {
  const { envelope } = makeEnvelope();
  envelope.untyped = true;
  expectCode(() => verifyEnvelopeCryptography(envelope, testVerifierOptions), 'SCHEMA_EXTRA_FIELD');
});

test('wrong public key cannot validate an existing signature', () => {
  const { envelope } = makeEnvelope();
  const other = createMockTestKeyPair();
  const der = other.publicKey.export({ format: 'der', type: 'spki' });
  envelope.signer.public_key_spki_der_base64 = der.toString('base64');
  envelope.signer.public_key_spki_sha256 = hex(der);
  expectCode(() => verifyEnvelopeCryptography(envelope, testVerifierOptions), 'SIGNATURE_INVALID');
});

test('evidence substitution is detected before signature admission', () => {
  const { envelope } = makeEnvelope();
  envelope.evidence_manifest.measurements.runtime_config_digest = hex('substitute');
  expectCode(() => verifyEnvelopeCryptography(envelope, testVerifierOptions), 'EVIDENCE_DIGEST_MISMATCH');
});

test('precheck receipt substitution is detected', () => {
  const { envelope } = makeEnvelope();
  envelope.precheck_receipt.challenge_nonce = hex('different');
  expectCode(() => verifyEnvelopeCryptography(envelope, testVerifierOptions), 'PRECHECK_RECEIPT_SUBSTITUTION');
});

test('signature digest must include the canonical trailing LF', () => {
  const { envelope } = makeEnvelope();
  envelope.signature.signed_request_digest = hex(canonicalJson(envelope.signed_request));
  expectCode(() => verifyEnvelopeCryptography(envelope, testVerifierOptions), 'SIGNED_REQUEST_DIGEST_MISMATCH');
});

test('a valid genesis attestation becomes green and establishes continuity', () => {
  const { result } = admitFirst();
  assert.equal(result.green, true);
  assert.equal(result.state.last_sequence, '1');
  assert.equal(result.state.next_deadline_monotonic_ns, String(BASE_NS + HOUR_NS));
});

test('replay is rejected', () => {
  const first = admitFirst();
  expectCode(() => admitAttestation(first.result.state, first.envelope, testVerifierOptions), 'SEQUENCE_REPLAY');
});

test('sequence gaps are rejected', () => {
  const first = admitFirst();
  const second = makeEnvelope({
    keyPair: first.keyPair,
    sequence: '3',
    previousDigest: first.result.state.last_attestation_digest,
    deadlineNs: first.result.state.next_deadline_monotonic_ns,
    monotonicNs: first.result.state.next_deadline_monotonic_ns,
  });
  expectCode(() => admitAttestation(first.result.state, second.envelope, testVerifierOptions), 'SEQUENCE_GAP');
});

test('previous digest mismatch rejects a fork', () => {
  const first = admitFirst();
  const second = makeEnvelope({
    keyPair: first.keyPair,
    sequence: '2',
    previousDigest: hex('fork'),
    deadlineNs: first.result.state.next_deadline_monotonic_ns,
  });
  expectCode(() => admitAttestation(first.result.state, second.envelope, testVerifierOptions), 'PREVIOUS_DIGEST_MISMATCH');
});

test('same-boot monotonic clock rollback is rejected', () => {
  const first = admitFirst();
  const second = makeEnvelope({
    keyPair: first.keyPair,
    sequence: '2',
    previousDigest: first.result.state.last_attestation_digest,
    deadlineNs: first.result.state.next_deadline_monotonic_ns,
    monotonicNs: String(BASE_NS - 1n),
  });
  expectCode(() => admitAttestation(first.result.state, second.envelope, testVerifierOptions), 'MONOTONIC_CLOCK_ROLLBACK');
});

test('absolute deadline drift is rejected', () => {
  const first = admitFirst();
  const wrongDeadline = String(BigInt(first.result.state.next_deadline_monotonic_ns) + 1n);
  const second = makeEnvelope({
    keyPair: first.keyPair,
    sequence: '2',
    previousDigest: first.result.state.last_attestation_digest,
    deadlineNs: wrongDeadline,
    monotonicNs: wrongDeadline,
  });
  expectCode(() => admitAttestation(first.result.state, second.envelope, testVerifierOptions), 'DEADLINE_DRIFT');
});

test('a correctly declared missed slot is admitted as RED_GAP, never backfilled green', () => {
  const first = admitFirst();
  const deadline = BigInt(first.result.state.next_deadline_monotonic_ns);
  const evidence = makeEvidence({ gapDetected: true, missedIntervals: 1, selfLoopState: 'RED' });
  const second = makeEnvelope({
    evidenceManifest: evidence,
    keyPair: first.keyPair,
    sequence: '2',
    previousDigest: first.result.state.last_attestation_digest,
    deadlineNs: String(deadline),
    monotonicNs: String(deadline + GRACE_NS + 1n),
  });
  const result = admitAttestation(first.result.state, second.envelope, testVerifierOptions);
  assert.equal(result.status, 'RED_GAP');
  assert.equal(result.green, false);
  assert.equal(result.missed_intervals, 1);
});

test('false gap declaration is rejected', () => {
  const first = admitFirst();
  const deadline = BigInt(first.result.state.next_deadline_monotonic_ns);
  const evidence = makeEvidence({ gapDetected: false, missedIntervals: 0 });
  const second = makeEnvelope({
    evidenceManifest: evidence,
    keyPair: first.keyPair,
    sequence: '2',
    previousDigest: first.result.state.last_attestation_digest,
    deadlineNs: String(deadline),
    monotonicNs: String(deadline + GRACE_NS + 1n),
  });
  expectCode(() => admitAttestation(first.result.state, second.envelope, testVerifierOptions), 'GAP_DECLARATION_MISMATCH');
});

test('new boot without transition evidence is rejected', () => {
  const first = admitFirst();
  const second = makeEnvelope({
    keyPair: first.keyPair,
    sequence: '2',
    previousDigest: first.result.state.last_attestation_digest,
    bootSessionId: 'boot-session-0002',
    deadlineNs: BASE_NS,
    monotonicNs: BASE_NS,
  });
  expectCode(() => admitAttestation(first.result.state, second.envelope, testVerifierOptions), 'BOOT_TRANSITION_REQUIRED');
});

test('digest-bound reboot transition permits a new monotonic epoch', () => {
  const first = admitFirst();
  const priorDigests = {
    A0: first.result.state.last_attestation_digest,
    C0: hex('prior-c0'),
    G0: hex('prior-g0'),
  };
  const priorContinuity = Object.fromEntries(['A0', 'C0', 'G0'].map((rootId) => [rootId, {
    kind: 'ADMITTED_ATTESTATION',
    digest: priorDigests[rootId],
    slot_id: rootId === 'A0' ? first.result.state.last_slot_id : `hourly:boot-session-0001:${rootId}`,
  }]));
  const rootGaps = ['A0', 'C0', 'G0'].map((rootId) => createRootGapReceipt({
    host_id: 'mini-m4-primary',
    host_binding_digest: hex('host-binding'),
    runtime_binding_digest: hex('runtime-config'),
    policy_digest: ACTIVE_POLICY_DIGEST,
    root_id: rootId,
    previous_boot_session_id: 'boot-session-0001',
    current_boot_session_id: 'boot-session-0002',
    previous_slot_id: priorContinuity[rootId].slot_id,
    current_slot_id: 'hourly:boot-session-0002:0',
    previous_sequence: '1',
    current_sequence: '2',
    previous_continuity_kind: priorContinuity[rootId].kind,
    previous_continuity_digest: priorContinuity[rootId].digest,
    expected_deadline_monotonic_ns: '1000',
    observed_monotonic_ns: '1000',
    observed_utc: '2026-08-30T18:00:00.000Z',
    interval_ns: String(HOUR_NS),
    allowed_lateness_ns: String(GRACE_NS),
    missed_intervals: '1',
    aen_epoch_id: 'epoch-1',
    aen_fence: '1',
    aen_event_head_sequence: '1',
    aen_event_head_digest: hex('event-head'),
    reason: 'REBOOT',
  }, { predecessorContinuity: priorContinuity[rootId] }).receipt);
  const aggregateGap = createAggregateGapReceipt(rootGaps);
  const transition = createBootTransitionRecord({
    host_id: 'mini-m4-primary', host_binding_digest: hex('host-binding'), runtime_binding_digest: hex('runtime-config'),
    policy_digest: ACTIVE_POLICY_DIGEST, previous_boot_session_id: 'boot-session-0001', current_boot_session_id: 'boot-session-0002',
    previous_root_continuity: priorContinuity, aen_epoch_id: 'epoch-1', aen_fence: '1',
    aen_event_head_sequence: '1', aen_event_head_digest: hex('event-head'), reason: 'REBOOT', observed_utc: '2026-08-30T18:00:00.000Z',
  }, aggregateGap.receipt, { rootGapReceipts: rootGaps }).receipt;
  const evidence = makeEvidence({
    bootTransition: transition,
    gapDetected: true,
    missedIntervals: 1,
    selfLoopState: 'RED',
    processStartNs: '0',
    lastLoopNs: '1000',
  });
  const second = makeEnvelope({
    evidenceManifest: evidence,
    keyPair: first.keyPair,
    sequence: '2',
    previousDigest: first.result.state.last_attestation_digest,
    bootSessionId: 'boot-session-0002',
    deadlineNs: '1000',
    monotonicNs: '1000',
  });
  const result = admitAttestation(first.result.state, second.envelope, {
    ...testVerifierOptions,
    aggregateGapReceipt: aggregateGap.receipt,
    rootGapReceipts: rootGaps,
  });
  assert.equal(result.state.boot_session_id, 'boot-session-0002');
  assert.equal(result.green, false);
  assert.equal(result.status, 'RED_GAP');
  assert.equal(result.state.incidents.at(-1).code, 'BOOT_TRANSITION_RECORDED');
});

test('finalized chain height rollback is rejected', () => {
  const first = admitFirst();
  const evidence = makeEvidence({ height: '99' });
  const second = makeEnvelope({
    evidenceManifest: evidence,
    keyPair: first.keyPair,
    sequence: '2',
    previousDigest: first.result.state.last_attestation_digest,
    deadlineNs: first.result.state.next_deadline_monotonic_ns,
  });
  expectCode(() => admitAttestation(first.result.state, second.envelope, testVerifierOptions), 'CHAIN_HEIGHT_ROLLBACK');
});

test('conflicting hash at an admitted height is rejected', () => {
  const first = admitFirst();
  const evidence = makeEvidence({ height: '100', blockHash: hex('conflict') });
  const second = makeEnvelope({
    evidenceManifest: evidence,
    keyPair: first.keyPair,
    sequence: '2',
    previousDigest: first.result.state.last_attestation_digest,
    deadlineNs: first.result.state.next_deadline_monotonic_ns,
  });
  expectCode(() => admitAttestation(first.result.state, second.envelope, testVerifierOptions), 'CHAIN_HASH_CONFLICT');
});

test('AEN fence rollback is rejected', () => {
  const first = admitFirst({ aenFence: '2' });
  const second = makeEnvelope({
    keyPair: first.keyPair,
    sequence: '2',
    previousDigest: first.result.state.last_attestation_digest,
    deadlineNs: first.result.state.next_deadline_monotonic_ns,
    aenFence: '1',
  });
  expectCode(() => admitAttestation(first.result.state, second.envelope, testVerifierOptions), 'AEN_FENCE_ROLLBACK');
});

test('public commitment redacts paths, sessions, raw keys, signatures, and nonce', () => {
  const { envelope } = makeEnvelope();
  const commitment = createPublicCommitment(envelope, testVerifierOptions);
  const serialized = JSON.stringify(commitment);
  for (const forbidden of ['session_binding_digest', 'public_key_spki_der_base64', 'value_base64', 'challenge_nonce', 'hardware_model']) {
    assert.equal(serialized.includes(forbidden), false);
  }
});

test('aggregate commitment requires the exact green A0/C0/G0 triad', () => {
  const keyPair = createMockTestKeyPair();
  const evidence = makeEvidence();
  const commitments = ['A0', 'C0', 'G0'].map((rootId) => {
    const { envelope } = makeEnvelope({ rootId, keyPair, evidenceManifest: evidence, challengeNonce: hex(`n:${rootId}`) });
    return createPublicCommitment(envelope, testVerifierOptions);
  });
  const aggregate = createAggregatePublicCommitment(commitments);
  assert.equal(aggregate.aggregate_state, 'AEN_HOURLY_ATTESTATION_LOCAL_GREEN_CHAIN_PENDING');
  assert.deepEqual(aggregate.root_commitment_digests.map((item) => item.root_id), ['A0', 'C0', 'G0']);
});

test('aggregate commitment rejects mismatched slots', () => {
  const keyPair = createMockTestKeyPair();
  const evidence = makeEvidence();
  const commitments = ['A0', 'C0', 'G0'].map((rootId, i) => {
    const { envelope } = makeEnvelope({ rootId, keyPair, evidenceManifest: evidence, slotId: `hourly:slot-${i}` });
    return createPublicCommitment(envelope, testVerifierOptions);
  });
  assert.throws(() => createAggregatePublicCommitment(commitments), /share slot_id/);
});

test('legacy nonce-echo proof is refused', () => {
  expectCode(() => verifyEnvelopeCryptography({ challenge: hex('legacy') }, testVerifierOptions), 'LEGACY_NONCE_ECHO_FORBIDDEN');
});

test('root-specific state rejects a different root envelope', () => {
  const { envelope } = makeEnvelope({ rootId: 'C0' });
  const state = initialState({ hostId: 'mini-m4-primary', rootId: 'A0' });
  expectCode(() => admitAttestation(state, envelope, testVerifierOptions), 'ROOT_ID_MISMATCH');
});

test('watchdog deadline inspection reports but does not advance state', () => {
  const first = admitFirst();
  const snapshot = clone(first.result.state);
  const observed = BigInt(snapshot.next_deadline_monotonic_ns) + GRACE_NS + 1n;
  const check = inspectDeadline(snapshot, String(observed), '2026-08-30T19:00:00.000Z');
  assert.equal(check.overdue, true);
  assert.equal(check.receipt.state, 'LOCAL_HW_RED');
  assert.deepEqual(first.result.state, snapshot);
});
