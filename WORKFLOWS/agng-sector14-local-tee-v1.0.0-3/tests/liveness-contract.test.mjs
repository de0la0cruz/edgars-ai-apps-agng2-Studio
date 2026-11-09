import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { generateKeyPairSync, sign } from 'node:crypto';
import {
  ASSURANCE_PROFILE,
  ENFORCEMENT_GATE_KEYS,
  FINAL_ACTIVATION_GATE_KEYS,
  Sector14Error,
  canonicalLine,
  deriveRuntimeBindingDigest,
  digestCanonical,
  evaluateCurrentLiveDecision,
  finalizeAggregate,
  publicationReleaseSubjectDigest,
  sha256Hex,
  validateAuthorizationRevocationDirective,
  validateAuthorizationStatusReceipt,
  validateCurrentLiveDecisionAdmissionReceipt,
  validateFinalityTimingReceipt,
  validateFinalActivationRecord,
  validateFinalActivationRegistrationReceipt,
  validateSlotAdmissionClockReceipt,
} from '../src/index.mjs';
import { compileSchemaGraph, validateSchemaInstance } from '../scripts/package-lib.mjs';

const ROOTS = ['A0', 'C0', 'G0'];
const HOUR_NS = 3_600_000_000_000n;
const GRACE_NS = 120_000_000_000n;
const AUTH_AGE_NS = 300_000_000_000n;
const FINALITY_NS = 1_800_000_000_000n;
const BASE_NS = 1_000_000_000_000n;
const BOOT = 'boot-session-live-1';
const UTC0 = Date.parse('2026-08-30T12:00:00.000Z');

function hex(label) {
  return sha256Hex(label);
}

function utc(offsetNs) {
  return new Date(UTC0 + Number(BigInt(offsetNs) / 1_000_000n)).toISOString();
}

function expectCode(fn, code) {
  assert.throws(fn, (error) => error instanceof Sector14Error && error.code === code);
}

function edAuthority() {
  const pair = generateKeyPairSync('ed25519');
  const pem = Buffer.from(pair.publicKey.export({ format: 'pem', type: 'spki' }));
  return { ...pair, pem, fingerprint: sha256Hex(pem) };
}

function signedEd(schema, payload, authority) {
  return {
    schema,
    payload,
    signer: {
      algorithm: 'ED25519',
      public_key_pem_base64: authority.pem.toString('base64'),
      public_key_fingerprint_sha256: authority.fingerprint,
    },
    signature: {
      state: 'SIGNED',
      canonicalization: 'AGNG_SORTED_JSON_UTF8_LF_V1',
      signed_payload_digest: digestCanonical(payload),
      value_base64: sign(null, Buffer.from(canonicalLine(payload)), authority.privateKey).toString('base64'),
    },
  };
}

function signedP256(payload, pair, der, fingerprint) {
  return {
    schema: 'agng.sector12_5.signed-finality-validation.v1',
    payload,
    signer: {
      algorithm: 'ECDSA_P256_SHA256_DER',
      public_key_spki_der_base64: der.toString('base64'),
      public_key_fingerprint_sha256: fingerprint,
    },
    signature: {
      state: 'SIGNED',
      canonicalization: 'AGNG_SORTED_JSON_UTF8_LF_V1',
      signed_payload_digest: digestCanonical(payload),
      value_base64: sign('sha256', Buffer.from(canonicalLine(payload)), pair.privateKey).toString('base64'),
    },
  };
}

function buildFixture({
  g0 = edAuthority(),
  chainPair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }),
  enforcementAdmissionRecordDigest = hex('enforcement-admission-record'),
  finalityOffsetNs = 100_000_000_000n,
  slotId = 'hourly:boot:1',
  sequence = '1',
  slotBaseNs = BASE_NS,
  headStart = 10,
  sector12_5FullReceiptOverride = null,
} = {}) {
  const chainDer = Buffer.from(chainPair.publicKey.export({ format: 'der', type: 'spki' }));
  const chainFingerprint = sha256Hex(chainDer);
  const chainId = sector12_5FullReceiptOverride?.chainId ?? 'aen-local-1';
  const candidate = JSON.parse(readFileSync(new URL('../config/policy.v1.json', import.meta.url), 'utf8'));
  const policy = { ...candidate, policy_status: 'CONSTITUTIONAL_POLICY_ADOPTED_ACTIVE' };
  const hostBindingDocument = {
    binding_id: 'sector14-binding-live-1',
    package_manifest_digest_sha256: hex('package-manifest'),
    components: {
      native_signer_executable_digest_sha256: hex('native-signer'),
      node_runtime_executable_digest_sha256: hex('node'),
      node_runtime_code_requirement_digest_sha256: hex('node-code'),
      coordinator_executable_digest_sha256: hex('coordinator-executable'),
      watchdog_executable_digest_sha256: hex('watchdog-executable'),
      coordinator_launchd_plist_digest_sha256: hex('coordinator-plist'),
      watchdog_launchd_plist_digest_sha256: hex('watchdog-plist'),
      final_activation_schema_digest_sha256: sha256Hex(readFileSync(new URL('../schemas/final-activation-record.schema.json', import.meta.url))),
    },
    docker: {
      build_context_digest_sha256: hex('docker-context'),
      image_digest: `sha256:${hex('docker-image')}`,
    },
    aen: {
      g0_writer_binding_digest_sha256: hex('g0-writer-binding'),
      root_endpoints: ROOTS.map((root) => ({
        root_id: `MINI/${root}`,
        receipt_verification_algorithm: 'ED25519',
        receipt_verification_public_key_fingerprint_sha256: g0.fingerprint,
      })),
    },
    chain: {
      sector12_5_binding_digest_sha256: hex('sector12-binding'),
      sector12_5_finality_adapter_executable_digest_sha256: hex('sector12-validator-implementation'),
      sector12_5_finality_adapter_configuration_digest_sha256: hex('sector12-validator-config'),
      finality_receipt_verification_key_fingerprint_sha256: chainFingerprint,
    },
  };
  const hostDigest = digestCanonical(hostBindingDocument);
  const policyDigest = digestCanonical(policy);
  const runtimeDocument = {
    schema: 'agng.sector14.runtime-config.v1',
    activation_state: 'SECTOR14_ENFORCED',
    effect_mode: 'LIVE_AEN_APPEND',
    runtime_binding_digest: '0'.repeat(64),
    node_runtime_executable_path: '/opt/agng/sector14/bin/node',
    node_runtime_executable_sha256: hex('node'),
    node_runtime_code_requirement_sha256: hex('node-code'),
    coordinator_adapter_module_path: '/opt/agng/sector14/coordinator-adapter.mjs',
    coordinator_adapter_module_sha256: hex('coordinator-adapter'),
    watchdog_adapter_module_path: '/opt/agng/sector14/watchdog-adapter.mjs',
    watchdog_adapter_module_sha256: hex('watchdog-adapter'),
    policy_candidate_path: '/opt/agng/sector14/policy.candidate.json',
    policy_candidate_digest: digestCanonical(candidate),
    policy_path: '/opt/agng/sector14/policy.active.json',
    policy_digest: policyDigest,
    host_binding_path: '/opt/agng/sector14/host-binding.json',
    host_binding_digest: hostDigest,
    loop_mode: 'DAEMON',
    state_root: '/var/db/agng/sector14',
    staging_root: '/var/db/agng/sector14-shadow',
    writer_binding: {
      authority: 'MINI/G0',
      writer_identity_digest: hex('g0-writer-identity'),
      writer_binding_digest: hostBindingDocument.aen.g0_writer_binding_digest_sha256,
      atomic_slot_commit: true,
      store_scope: 'CANONICAL_AEN',
    },
    binding: {
      mode: 'SECTOR14_ENFORCED', activated: true,
      host_binding_digest: hostDigest, policy_digest: policyDigest,
      g0_writer_binding_digest: hostBindingDocument.aen.g0_writer_binding_digest_sha256,
      initial_cadence_anchor_monotonic_ns: String(BASE_NS),
      initial_cadence_boot_session_id: BOOT,
      adopted_aen_epoch_id: 'epoch-1', minimum_aen_fence_anchor: '1',
      initial_aen_event_head_sequence: '1', initial_aen_event_head_digest: hex('head-1'),
      chain_id: chainId, trusted_minimum_height: '100',
      trusted_minimum_block_hash: hex('block-100'), signer_key_fingerprint: hex('sep-key'),
    },
    capabilities: {
      live_aen_append: true, public_chain_sign: false, public_chain_publish: false,
      public_chain_broadcast: false, source_mutation: false,
    },
  };
  runtimeDocument.runtime_binding_digest = deriveRuntimeBindingDigest(runtimeDocument);
  const binding = (headSequence, overrides = {}) => ({
    activated: true, host_id: 'mini-m4-primary', host_binding_digest: hostDigest,
    policy_digest: policyDigest, g0_writer_binding_digest: hostBindingDocument.aen.g0_writer_binding_digest_sha256,
    cadence_anchor_monotonic_ns: String(BASE_NS), cadence_boot_session_id: overrides.boot ?? BOOT,
    signer_key_fingerprint: runtimeDocument.binding.signer_key_fingerprint,
    aen_epoch_id: 'epoch-1', aen_fence: '1', aen_event_head_sequence: String(headSequence),
    aen_event_head_digest: hex(`head-${headSequence}`), chain_id: chainId,
    finalized_height: '100', finalized_block_hash: hex('block-100'),
  });
  const slotCommitBinding = binding(headStart);
  const publicationBinding = binding(headStart + 1);
  const currentBinding = binding(headStart + 2);
  const auth = (kind) => ({
    authorization_id: `${kind}-authorization-1`, authorization_digest: hex(`${kind}-authorization`),
    scope: kind === 'activation' ? 'SECTOR14_LOCAL_TEE_ACTIVATION' : 'AEN_ATTESTATION_COMMITMENT_V1',
    expires_at_utc: '2026-09-01T00:00:00.000Z', state_event_sequence: '1',
    state_event_digest: hex(`${kind}-state-event-1`), state_event_state: 'ACTIVE',
    revocation_directive_digest: null, status: 'ACTIVE',
  });
  const authorizations = { activation: auth('activation'), standing: auth('standing') };
  const latestAuthorizationStateEvents = Object.fromEntries(Object.entries(authorizations).map(([name, value]) => [name, {
    authorization_id: value.authorization_id, authorization_digest: value.authorization_digest,
    state_event_sequence: value.state_event_sequence, state_event_digest: value.state_event_digest,
    state_event_state: value.state_event_state,
  }]));
  const status = ({
    purpose, effectType, effectDigest, checkedNs, current,
    checkedUtc = utc(BigInt(checkedNs) - BASE_NS),
    state = 'AUTHORIZATIONS_ACTIVE',
    activation = authorizations.activation,
    standing = authorizations.standing,
  }) => signedEd(
    'agng.sector14.authorization-status-receipt.v1',
    {
      protocol: 'AGNG-SECTOR14-AUTHORIZATION-STATUS/1.0', purpose,
      state, binding_id: hostBindingDocument.binding_id,
      host_binding_digest: hostDigest, policy_digest: policyDigest,
      runtime_binding_digest: runtimeDocument.runtime_binding_digest,
      enforcement_admission_record_digest: enforcementAdmissionRecordDigest,
      effect_subject_type: effectType, effect_subject_digest: effectDigest,
      checked_at_utc: checkedUtc, checked_boot_session_id: BOOT,
      checked_monotonic_ns: String(checkedNs), max_age_ns: String(AUTH_AGE_NS),
      current_aen_event_head_sequence: current.aen_event_head_sequence,
      current_aen_event_head_digest: current.aen_event_head_digest,
      g0_writer_binding_digest: hostBindingDocument.aen.g0_writer_binding_digest_sha256,
      activation, standing,
    },
    g0,
  );

  const rootAttestationDigests = Object.fromEntries(ROOTS.map((root) => [root, hex(`attestation-${sequence}-${root}`)]));
  const slotPlanDigest = hex(`slot-plan-${sequence}`);
  const localTriadDigest = hex(`local-triad-${sequence}`);
  const slotCommitAuthorizationStatusReceipt = status({
    purpose: 'SLOT_COMMIT', effectType: 'LOCAL_TRIAD', effectDigest: localTriadDigest,
    checkedNs: slotBaseNs + 10_000n, current: slotCommitBinding,
  });
  const slotPayload = {
    protocol: 'AGNG-SECTOR14-SLOT-ADMISSION-CLOCK/1.0', state: 'SLOT_ADMISSION_CLOCK_DECIDED',
    slot_id: slotId, sequence, boot_session_id: BOOT, slot_plan_digest: slotPlanDigest,
    local_triad_digest: localTriadDigest, root_attestation_digests: rootAttestationDigests,
    deadline_monotonic_ns: String(slotBaseNs), interval_ns: String(HOUR_NS),
    allowed_lateness_ns: String(GRACE_NS), observed_monotonic_ns: String(slotBaseNs + 10_000n),
    observed_utc: utc(slotBaseNs - BASE_NS + 10_000n), aen_event_head_sequence: slotCommitBinding.aen_event_head_sequence,
    aen_event_head_digest: slotCommitBinding.aen_event_head_digest,
    authorization_status_receipt_digest: digestCanonical(slotCommitAuthorizationStatusReceipt),
    missed_intervals: '0', next_deadline_monotonic_ns: String(slotBaseNs + HOUR_NS),
    host_binding_digest: hostDigest, runtime_binding_digest: runtimeDocument.runtime_binding_digest,
    policy_digest: policyDigest, result: 'ON_TIME',
  };
  const slotAdmissionClockReceipt = signedEd('agng.sector14.slot-admission-clock-receipt.v1', slotPayload, g0);

  const aggregateBody = {
    schema: 'agng.sector14.aggregate-public-commitment.v1', assurance_profile: ASSURANCE_PROFILE,
    slot_id: slotPayload.slot_id, sequence: slotPayload.sequence, boot_session_digest: hex('boot-session'),
    signer_key_fingerprint: hex('sep-key'), host_binding_digest: hostDigest, aen_epoch_id: 'epoch-1',
    aen_fence: '1', aen_event_head_sequence: slotCommitBinding.aen_event_head_sequence,
    aen_event_head_digest: slotCommitBinding.aen_event_head_digest, policy_digest: policyDigest,
    evidence_manifest_digest: hex('evidence'),
    predecessor_chain_anchor: { state: 'PREDECESSOR_CHAIN_FINAL_GREEN', chain_id: chainId, height: '100', block_hash: hex('block-100') },
    chain_state: 'CHAIN_PENDING',
    root_commitment_digests: ROOTS.map((root) => ({ root_id: root, commitment_digest: hex(`commitment-${root}`), local_state: 'LOCAL_HW_GREEN' })),
    aggregate_state: 'AEN_HOURLY_ATTESTATION_LOCAL_GREEN_CHAIN_PENDING',
  };
  const pendingAggregate = { ...aggregateBody, aggregate_commitment_digest: digestCanonical(aggregateBody) };
  const admissionPayload = {
    protocol: 'AGNG-SECTOR14-G0-AGGREGATE-ADMISSION/1.0', state: 'G0_AGGREGATE_ADMITTED',
    aggregate_commitment_digest: pendingAggregate.aggregate_commitment_digest, host_binding_digest: hostDigest,
    slot_id: pendingAggregate.slot_id, sequence: pendingAggregate.sequence,
    root_commitment_digests: pendingAggregate.root_commitment_digests, aen_epoch_id: pendingAggregate.aen_epoch_id,
    aen_fence: pendingAggregate.aen_fence, aen_event_head_sequence: pendingAggregate.aen_event_head_sequence,
    aen_event_head_digest: pendingAggregate.aen_event_head_digest,
    aen_admission_event_digest: hex('aggregate-admission-event'),
    g0_writer_binding_digest: hostBindingDocument.aen.g0_writer_binding_digest_sha256,
    admission_receipt_digest: hex('aggregate-admission-receipt'),
  };
  const aggregateAdmissionProof = signedEd('agng.sector14.g0-aggregate-admission-proof.v1', admissionPayload, g0);
  const sector12_5FullReceipt = sector12_5FullReceiptOverride ? structuredClone(sector12_5FullReceiptOverride) : {
    schemaVersion: '1.0', documentClass: 'SECTOR12_5_CHAIN_FINALITY_RECEIPT',
    protocol: 'AGNG-SECTOR12.5-AIR-AEN-PUBLICATION-RING/1.0.0', finalityId: `finality-${sequence}`, attemptId: `attempt-${sequence}`,
    releaseSha256: hex(`signed-tx-raw-release-${sequence}`), txHash: hex(`tx-hash-${sequence}`).toUpperCase(), chainId,
    observedAtUtc: utc(slotBaseNs - BASE_NS + finalityOffsetNs), commit: {}, stateReadback: {}, lightClient: {},
    nextHeader: {}, closure: {}, authorityAssertions: {},
  };
  const aggregateFinalityReceipt = {
    schema: 'agng.sector14.aggregate-chain-finality-receipt.v1',
    aggregate_commitment_digest: pendingAggregate.aggregate_commitment_digest,
    status: 'CHAIN_FINAL_GREEN', chain_id: chainId, height: '101',
    block_hash: hex('block-101'), app_hash: hex('app-101'), tx_hash: sector12_5FullReceipt.txHash.toLowerCase(),
    committed_code: 0, application_readback_verified: true, header_app_hash_verified: true,
    sector12_5_observed_at_utc: sector12_5FullReceipt.observedAtUtc,
    sector12_5_binding_digest: hostBindingDocument.chain.sector12_5_binding_digest_sha256,
    sector12_5_full_finality_receipt_digest: digestCanonical(sector12_5FullReceipt),
    sector12_5_validation_bundle_digest: hex('validation-bundle'),
    sector12_5_release_digest: sector12_5FullReceipt.releaseSha256,
    sector12_5_attempt_digest: hex('attempt-digest'),
  };
  const validationPayload = {
    protocol: 'AGNG-SECTOR12.5-FINALITY-VALIDATION/1.0', state: 'VALIDATED_CHAIN_FINAL_GREEN',
    aggregate_commitment_digest: pendingAggregate.aggregate_commitment_digest,
    finality_projection_digest: digestCanonical(aggregateFinalityReceipt),
    sector12_5_binding_digest: aggregateFinalityReceipt.sector12_5_binding_digest,
    sector12_5_full_finality_receipt_digest: aggregateFinalityReceipt.sector12_5_full_finality_receipt_digest,
    sector12_5_validation_bundle_digest: aggregateFinalityReceipt.sector12_5_validation_bundle_digest,
    validator_implementation_digest: hostBindingDocument.chain.sector12_5_finality_adapter_executable_digest_sha256,
    validator_configuration_digest: hostBindingDocument.chain.sector12_5_finality_adapter_configuration_digest_sha256,
  };
  const sector12Validation = signedP256(validationPayload, chainPair, chainDer, chainFingerprint);
  const finalizedAggregate = finalizeAggregate(pendingAggregate, aggregateFinalityReceipt, sector12Validation, {
    hostBindingDocument, aggregateAdmissionProof,
  });
  const publicationSubjectDigest = publicationReleaseSubjectDigest(
    pendingAggregate.aggregate_commitment_digest,
    sector12_5FullReceipt.releaseSha256,
  );
  const publicationAuthorizationStatusReceipt = status({
    purpose: 'PUBLICATION_RELEASE', effectType: 'SECTOR12_5_PUBLICATION_RELEASE',
    effectDigest: publicationSubjectDigest, checkedNs: slotBaseNs + 10_000_000_000n,
    current: publicationBinding, checkedUtc: utc(slotBaseNs - BASE_NS + 10_000_000_000n),
  });
  const finalityPayload = {
    protocol: 'AGNG-SECTOR14-FINALITY-TIMING/1.0', state: 'FINALITY_TIMING_DECIDED',
    slot_id: slotPayload.slot_id, sequence: slotPayload.sequence,
    aggregate_commitment_digest: pendingAggregate.aggregate_commitment_digest,
    finalized_aggregate_digest: finalizedAggregate.finalized_aggregate_digest,
    slot_admission_clock_receipt_digest: digestCanonical(slotAdmissionClockReceipt),
    publication_authorization_status_receipt_digest: digestCanonical(publicationAuthorizationStatusReceipt),
    publication_release_digest: sector12_5FullReceipt.releaseSha256,
    publication_observed_boot_session_id: BOOT,
    publication_observed_monotonic_ns: String(slotBaseNs + 10_000_000_000n),
    publication_observed_at_utc: utc(slotBaseNs - BASE_NS + 10_000_000_000n),
    publication_aen_event_head_sequence: publicationBinding.aen_event_head_sequence,
    publication_aen_event_head_digest: publicationBinding.aen_event_head_digest,
    publication_admission_digest: digestCanonical(aggregateAdmissionProof),
    local_admission_boot_session_id: BOOT,
    local_admission_observed_monotonic_ns: slotPayload.observed_monotonic_ns,
    allowed_finality_latency_ns: String(FINALITY_NS),
    finality_receipt_digest: digestCanonical(aggregateFinalityReceipt),
    finality_validation_admission_digest: digestCanonical(sector12Validation),
    finality_observed_boot_session_id: BOOT,
    finality_observed_monotonic_ns: String(slotBaseNs + finalityOffsetNs),
    finality_observed_at_utc: sector12_5FullReceipt.observedAtUtc,
    deadline_monotonic_ns: String(BigInt(slotPayload.observed_monotonic_ns) + FINALITY_NS),
    host_binding_digest: hostDigest, runtime_binding_digest: runtimeDocument.runtime_binding_digest,
    policy_digest: policyDigest, result: 'ON_TIME',
  };
  const finalityTimingReceipt = signedEd('agng.sector14.finality-timing-receipt.v1', finalityPayload, g0);
  // The historical validation proves the immutable record; it is deliberately
  // followed by a distinct transaction-scoped FINAL_ACTIVATION authorization
  // and the adjacent LIVE event before the record can support CURRENT_LIVE.
  const finalActivationRecord = {
    schema: 'agng.sector14.final-activation-record.v1', fixture_identity: `final-activation-${sequence}`,
  };
  const finalActivationValidationReceipt = {
    schema: 'agng.sector14.final-activation-validation-receipt.v1',
    protocol: 'AGNG-SECTOR14-FINAL-ACTIVATION-RECORD/1.0.0',
    final_activation_id: 'final-activation-1',
    binding_id: hostBindingDocument.binding_id,
    record_digest: digestCanonical(finalActivationRecord),
    validated_at_utc: utc(slotBaseNs - BASE_NS + 100_000_000_000n),
    validated_boot_session_id: BOOT,
    validated_monotonic_ns: String(slotBaseNs + 100_000_000_000n),
    enforcement_admission_record_digest: enforcementAdmissionRecordDigest,
    final_activation_authorization_status_receipt_digest: hex('final-activation-authorization-status'),
    aggregate_commitment_digest: pendingAggregate.aggregate_commitment_digest,
    slot_admission_clock_receipt_digest: digestCanonical(slotAdmissionClockReceipt),
    finality_timing_receipt_digest: digestCanonical(finalityTimingReceipt),
    sector12_5_finality_receipt_digest: digestCanonical(aggregateFinalityReceipt),
    chain_final_event_id: 'aen:event:chain-final:1',
    computed_terminal: 'LIVE_SECTOR14_LOCAL_TEE',
    state: 'FINAL_ACTIVATION_VALIDATED_READY_FOR_DISTINCT_G0_REGISTRATION',
  };
  const finalActivationRegistrationNs = slotBaseNs + 101_000_000_000n;
  const finalActivationRegistrationPredecessorBinding = publicationBinding;
  const finalActivationRegistrationAuthorizationStatusReceipt = status({
    purpose: 'FINAL_ACTIVATION', effectType: 'FINAL_ACTIVATION_RECORD',
    effectDigest: digestCanonical(finalActivationRecord), checkedNs: finalActivationRegistrationNs,
    current: finalActivationRegistrationPredecessorBinding,
    checkedUtc: utc(finalActivationRegistrationNs - BASE_NS),
  });
  const finalActivationRegistrationAuthorizationLedgerPredecessor = {
    event_sequence: '900', event_hash: hex(`local-ledger-pre-registration-${sequence}`),
  };
  const finalActivationRegistrationAuthorizationLedgerEvent = {
    event_id: 'aen:event:final-activation-authorization:fixture',
    event_hash: hex(`final-activation-authorization-event-${sequence}`),
    event_sequence: String(BigInt(finalActivationRegistrationAuthorizationLedgerPredecessor.event_sequence) + 1n),
    event_type: 'SECTOR14_AUTHORIZATION_STATUS_ADMITTED',
    subject_type: 'SECTOR14_AUTHORIZATION_STATUS',
    subject_id: digestCanonical(finalActivationRecord),
    payload_digest: digestCanonical(finalActivationRegistrationAuthorizationStatusReceipt),
    previous_event_sequence: finalActivationRegistrationAuthorizationLedgerPredecessor.event_sequence,
    previous_event_digest: finalActivationRegistrationAuthorizationLedgerPredecessor.event_hash,
  };
  const finalActivationRegistrationBody = {
    schema: 'agng.sector14.final-activation-registration-receipt.v1',
    authority: 'MINI/G0', scope: 'FINAL_ACTIVATION_REGISTRATION_ATOMIC',
    state: 'FINAL_ACTIVATION_REGISTERED', transaction_mode: 'BEGIN_IMMEDIATE',
    clock_guard_functions: [
      'sector14_registration_clock_boot_session_id',
      'sector14_registration_clock_continuous_ns',
      'sector14_registration_clock_utc',
    ],
    authorization_and_clock_sampled_inside_transaction: true,
    final_activation_digest: digestCanonical(finalActivationRecord),
    validation_receipt_digest: digestCanonical(finalActivationValidationReceipt),
    registration_authorization_status_receipt_digest: digestCanonical(finalActivationRegistrationAuthorizationStatusReceipt),
    binding_id: hostBindingDocument.binding_id, host_binding_digest: hostDigest,
    registration_observed_boot_session_id: BOOT,
    registration_observed_monotonic_ns: String(finalActivationRegistrationNs),
    registration_observed_utc: utc(finalActivationRegistrationNs - BASE_NS),
    registration_authorization_predecessor_event_sequence: finalActivationRegistrationAuthorizationLedgerEvent.event_sequence,
    registration_authorization_predecessor_event_digest: finalActivationRegistrationAuthorizationLedgerEvent.event_hash,
    activation_ledger_event_id: 'aen:event:sector14-live:fixture',
    activation_ledger_event_sequence: String(BigInt(finalActivationRegistrationAuthorizationLedgerEvent.event_sequence) + 1n),
    activation_ledger_event_hash: hex(`sector14-live-local-event-${sequence}`),
    post_activation_ledger_event_head_sequence: String(BigInt(finalActivationRegistrationAuthorizationLedgerEvent.event_sequence) + 1n),
    post_activation_ledger_event_head_digest: hex(`sector14-live-local-event-${sequence}`),
    g0_transaction_id: `g0:transaction:final-activation:${sequence}`,
  };
  const finalActivationRegistrationReceipt = {
    ...finalActivationRegistrationBody,
    receipt_digest: digestCanonical(finalActivationRegistrationBody),
  };
  const snapshotNs = slotBaseNs + 110_000_000_000n;
  const runtimeHealthObservation = {
    schema: 'agng.sector14.runtime-health-observation.v1', state: 'RECOVERED',
    health_sequence: '1', previous_observation_digest: 'GENESIS', binding_id: hostBindingDocument.binding_id,
    host_binding_digest: hostDigest, runtime_binding_digest: runtimeDocument.runtime_binding_digest,
    cutover_preparation_digest: hex('cutover-preparation'),
    observed_runtime_config_file_sha256: hex('runtime-config-file'),
    observed_coordinator_program_arguments_sha256: hex('coordinator-program-arguments'),
    observed_watchdog_program_arguments_sha256: hex('watchdog-program-arguments'),
    observed_g0_writer_binding_digest: hostBindingDocument.aen.g0_writer_binding_digest_sha256,
    mismatch_fields: [], observed_boot_session_id: BOOT, observed_monotonic_ns: String(snapshotNs),
    observed_utc: utc(snapshotNs - BASE_NS), health_validator_digest: hex('runtime-health-validator'),
  };
  const currentAggregateAdmissionRecord = {
    schema: 'agng.sector14.aggregate-admission-record.v1', state: 'G0_AGGREGATE_ADMITTED',
    slot_id: slotPayload.slot_id, binding_id: hostBindingDocument.binding_id,
    local_triad_digest: localTriadDigest, slot_admission_clock_receipt_digest: digestCanonical(slotAdmissionClockReceipt),
    authorization_status_receipt_digest: digestCanonical(slotCommitAuthorizationStatusReceipt),
    a0_attestation_digest: rootAttestationDigests.A0, c0_attestation_digest: rootAttestationDigests.C0,
    g0_attestation_digest: rootAttestationDigests.G0,
  };
  const latestLocalSource = {
    kind: 'GREEN_AGGREGATE', digest: digestCanonical(currentAggregateAdmissionRecord),
    event_sequence: '99', event_digest: hex(`green-aggregate-event-${sequence}`),
    state: 'LOCAL_TRIAD_GREEN_PUBLICATION_ELIGIBLE',
  };
  const historicalFinality = {
    finalized_aggregate_digest: finalizedAggregate.finalized_aggregate_digest,
    finality_validation_admission_digest: digestCanonical(sector12Validation),
  };
  const snapshotPayload = {
    protocol: 'AGNG-SECTOR14-CURRENT-LIVE-SNAPSHOT/1.0', state: 'CURRENT_STATE_SNAPSHOT_AUTHENTICATED',
    binding_id: hostBindingDocument.binding_id, host_binding_digest: hostDigest,
    runtime_binding_digest: runtimeDocument.runtime_binding_digest, policy_digest: policyDigest,
    protocol_mode: 'SECTOR14_ENFORCED', runtime_convergence_state: 'CONVERGED',
    latest_slot_id: slotPayload.slot_id, latest_sequence: slotPayload.sequence,
    latest_root_sequences: { A0: sequence, C0: sequence, G0: sequence },
    latest_local_source_kind: latestLocalSource.kind, latest_local_source_digest: latestLocalSource.digest,
    latest_local_source_event_sequence: latestLocalSource.event_sequence,
    latest_local_source_event_digest: latestLocalSource.event_digest, latest_local_state: latestLocalSource.state,
    historical_finalized_aggregate_digest: historicalFinality.finalized_aggregate_digest,
    historical_finality_validation_admission_digest: historicalFinality.finality_validation_admission_digest,
    runtime_health_observation_digest: digestCanonical(runtimeHealthObservation), runtime_health_state: 'CONVERGED',
    final_activation_validation_receipt_digest: digestCanonical(finalActivationValidationReceipt),
    final_activation_record_digest: digestCanonical(finalActivationRecord),
    final_activation_registration_receipt_digest: finalActivationRegistrationReceipt.receipt_digest,
    historical_final_activation_state: 'FINAL_ACTIVATION_REGISTERED',
    no_newer_slot_or_failure: true, current_aen_event_head_sequence: currentBinding.aen_event_head_sequence,
    current_aen_event_head_digest: currentBinding.aen_event_head_digest,
    observed_boot_session_id: BOOT, observed_monotonic_ns: String(snapshotNs), observed_utc: utc(snapshotNs - BASE_NS),
  };
  const currentLiveStateSnapshotReceipt = signedEd('agng.sector14.current-live-state-snapshot-receipt.v1', snapshotPayload, g0);
  const currentLiveSubjectDigest = digestCanonical(currentLiveStateSnapshotReceipt);
  const currentLiveAuthorizationStatusReceipt = status({
    purpose: 'CURRENT_LIVE_QUERY', effectType: 'CURRENT_LIVE_STATE_SNAPSHOT',
    effectDigest: currentLiveSubjectDigest, checkedNs: snapshotNs, current: currentBinding,
    checkedUtc: utc(snapshotNs - BASE_NS),
  });
  const slotValidationOptions = {
    hostBindingDocument, policy, authorizationStatusReceipt: slotCommitAuthorizationStatusReceipt,
    slotCommitBinding, expectedEnforcementAdmissionRecordDigest: enforcementAdmissionRecordDigest,
    latestAuthorizationStateEvents, runtimeDocument, slotPlanDigest, localTriadDigest,
    rootAttestationDigests, expectedSlotId: slotPayload.slot_id, expectedSequence: slotPayload.sequence,
    expectedBootSessionId: BOOT, expectedDeadlineMonotonicNs: slotPayload.deadline_monotonic_ns,
  };
  const finalityValidationOptions = {
    hostBindingDocument, slotAdmissionClockReceipt, publicationAuthorizationStatusReceipt,
    publicationBinding, policy, expectedEnforcementAdmissionRecordDigest: enforcementAdmissionRecordDigest,
    publicationAuthorizationStateEvents: latestAuthorizationStateEvents, runtimeDocument,
    sector12_5FullReceipt, aggregateFinalityReceipt, sector12Validation, aggregateAdmissionProof,
    pendingAggregate, slotCommitAuthorizationStatusReceipt, slotCommitBinding,
    slotCommitAuthorizationStateEvents: latestAuthorizationStateEvents,
    slotPlanDigest, localTriadDigest, rootAttestationDigests,
    expectedSlotId: slotPayload.slot_id, expectedSequence: slotPayload.sequence,
    expectedBootSessionId: BOOT, expectedDeadlineMonotonicNs: slotPayload.deadline_monotonic_ns,
  };
  const liveInputs = {
    currentLiveAuthorizationStatusReceipt, slotCommitAuthorizationStatusReceipt,
    publicationAuthorizationStatusReceipt, slotAdmissionClockReceipt, finalityTimingReceipt,
    currentLiveStateSnapshotReceipt, hostBindingDocument, currentBinding, policyDigest,
    runtimeBindingDigest: runtimeDocument.runtime_binding_digest, latestTriadDigest: localTriadDigest,
    finalizedAggregateDigest: finalizedAggregate.finalized_aggregate_digest,
    latestSlotId: slotPayload.slot_id, latestSequence: slotPayload.sequence,
    latestLocalSource, historicalFinality,
    runtimeHealthObservation, currentAggregateAdmissionRecord,
    currentLiveSubjectDigest, finalActivationRecord, finalActivationValidationReceipt,
    finalActivationRegistrationReceipt, finalActivationRegistrationAuthorizationStatusReceipt,
    finalActivationRegistrationAuthorizationLedgerEvent, finalActivationRegistrationAuthorizationLedgerPredecessor, finalActivationRegistrationPredecessorBinding, slotCommitBinding, publicationBinding,
    runtimeDocument, policy, enforcementAdmissionRecordDigest,
    currentAuthorizationStateEvents: latestAuthorizationStateEvents,
    finalActivationRegistrationAuthorizationStateEvents: latestAuthorizationStateEvents,
    slotCommitAuthorizationStateEvents: latestAuthorizationStateEvents,
    publicationAuthorizationStateEvents: latestAuthorizationStateEvents,
    sector12_5FullReceipt, aggregateFinalityReceipt, sector12Validation,
    aggregateAdmissionProof, pendingAggregate, slotPlanDigest, rootAttestationDigests,
    expectedSlotDeadlineMonotonicNs: slotPayload.deadline_monotonic_ns,
  };
  return {
    g0, hostBindingDocument, runtimeDocument, policy, binding, currentBinding,
    authorizations, latestAuthorizationStateEvents, status, slotPayload,
    slotAdmissionClockReceipt, slotValidationOptions, finalityPayload, finalityTimingReceipt,
    finalityValidationOptions, liveInputs, currentLiveStateSnapshotReceipt, snapshotNs,
    latestLocalSource, historicalFinality, runtimeHealthObservation, currentAggregateAdmissionRecord, finalizedAggregate, sector12_5FullReceipt,
  };
}

function resign(wrapper, payload, authority) {
  return signedEd(wrapper.schema, payload, authority);
}

function buildEnforcementProof(fixture) {
  const activation = fixture.authorizations.activation;
  const standing = fixture.authorizations.standing;
  const record = {
    protocol: 'AGNG-SECTOR14-ENFORCEMENT-ADMISSION-PROOF/1.0.0',
    state: 'ENFORCED_EFFECT_AUTHORIZED_NOT_YET_GREEN', admission_id: 'enforcement-admission-1',
    created_at_utc: utc(0n), expires_at_utc: '2026-09-01T00:00:00.000Z',
    host_binding_digest: digestCanonical(fixture.hostBindingDocument),
    policy_digest: fixture.runtimeDocument.policy_digest,
    runtime_binding_digest: fixture.runtimeDocument.runtime_binding_digest,
    node_runtime_executable_digest: fixture.runtimeDocument.node_runtime_executable_sha256,
    node_runtime_code_requirement_digest: fixture.runtimeDocument.node_runtime_code_requirement_sha256,
    coordinator_adapter_module_digest: fixture.runtimeDocument.coordinator_adapter_module_sha256,
    watchdog_adapter_module_digest: fixture.runtimeDocument.watchdog_adapter_module_sha256,
    g0_writer_binding_digest: fixture.runtimeDocument.writer_binding.writer_binding_digest,
    signer_key_fingerprint: fixture.runtimeDocument.binding.signer_key_fingerprint,
    mini_root_adoption_receipt_digests: { A0: hex('adoption-A0'), C0: hex('adoption-C0'), G0: hex('adoption-G0') },
    activation_candidate_digest: hex('activation-candidate'), canary_receipt_set_digest: hex('canary-set'),
    schema_adoption_receipt_digest: hex('schema-adoption'),
    activation_authorization_id: activation.authorization_id,
    activation_authorization_digest: activation.authorization_digest,
    activation_authorization_expires_at_utc: activation.expires_at_utc,
    activation_authorization_revoked: false,
    activation_authorization_scope: activation.scope,
    standing_publication_authorization_id: standing.authorization_id,
    standing_publication_authorization_digest: standing.authorization_digest,
    standing_publication_authorization_expires_at_utc: standing.expires_at_utc,
    standing_publication_authorization_revoked: false,
    standing_publication_authorization_scope: standing.scope,
    g0_predecessor_authorization_event_digest: hex('predecessor-auth-event'),
    gates: Object.fromEntries(ENFORCEMENT_GATE_KEYS.map((key) => [key, true])),
  };
  const statusBody = {
    checked_at_utc: utc(120_000_000_000n), proof_record_digest: digestCanonical(record),
    activation_authorization_id: record.activation_authorization_id,
    activation_authorization_digest: record.activation_authorization_digest,
    activation_authorization_expires_at_utc: record.activation_authorization_expires_at_utc,
    activation_authorization_revoked: false,
    standing_publication_authorization_id: record.standing_publication_authorization_id,
    standing_publication_authorization_digest: record.standing_publication_authorization_digest,
    standing_publication_authorization_expires_at_utc: record.standing_publication_authorization_expires_at_utc,
    standing_publication_authorization_revoked: false, activation_status: 'ACTIVE', standing_status: 'ACTIVE',
    current_aen_event_head_sequence: fixture.currentBinding.aen_event_head_sequence,
    current_aen_event_head_digest: fixture.currentBinding.aen_event_head_digest,
    state: 'CURRENT_AUTHORIZATIONS_VALID',
  };
  const authorizationStatus = { ...statusBody, status_receipt_digest: digestCanonical(statusBody) };
  return {
    record,
    authentication: {
      authority: 'MINI/G0', verified: true, record_digest: digestCanonical(record),
      predecessor_aen_event_digest: record.g0_predecessor_authorization_event_digest,
      writer_binding_digest: record.g0_writer_binding_digest,
      coordinator_adapter_module_digest: record.coordinator_adapter_module_digest,
      watchdog_adapter_module_digest: record.watchdog_adapter_module_digest,
      node_runtime_executable_digest: record.node_runtime_executable_digest,
      node_runtime_code_requirement_digest: record.node_runtime_code_requirement_digest,
      host_binding_digest: record.host_binding_digest,
      verification_receipt_digest: digestCanonical(authorizationStatus),
      authorization_status: authorizationStatus,
    },
  };
}

function buildFinalActivationEvidence(fixture, enforcementAdmissionProof) {
  const roots = ROOTS.map((root) => {
    const precheck = { schema: 'precheck', root };
    const signedRequestDigest = hex(`signed-request-${root}`);
    const envelope = {
      signed_request: { previous_attestation_digest: 'GENESIS' },
      signature: { digest: hex(`sep-signature-${root}`) },
    };
    const postcheck = { signed_request_digest: signedRequestDigest, state: 'LOCAL_HW_GREEN' };
    return {
      root_id: root, envelope, precheck_receipt: precheck, postcheck_receipt: postcheck,
      postcheck_receipt_digest: digestCanonical(postcheck),
      admission: {
        local_state: 'LOCAL_HW_GREEN',
        crypto_receipt: { attestation_digest: fixture.liveInputs.rootAttestationDigests[root] },
      },
    };
  });
  const localTriad = {
    evidence_manifest_digest: fixture.liveInputs.pendingAggregate.evidence_manifest_digest,
    local_triad_digest: fixture.liveInputs.latestTriadDigest,
  };
  const firstLiveSlotRecord = {
    slot_id: fixture.slotPayload.slot_id,
    slot_plan_digest: fixture.liveInputs.slotPlanDigest,
    aggregate: fixture.liveInputs.pendingAggregate,
    local_triad: localTriad,
    roots,
  };
  const rootAdmissions = roots.map((root) => ({
    root_id: root.root_id, attestation_digest: root.admission.crypto_receipt.attestation_digest,
    signed_request_digest: root.postcheck_receipt.signed_request_digest,
    postcheck_receipt_digest: root.postcheck_receipt_digest,
    aen_registration_event_digest: hex(`root-registration-${root.root_id}`),
  }));
  const g0Body = {
    schema: 'agng.sector14.g0-slot-admission-receipt.v1', authority: 'MINI/G0',
    slot_id: firstLiveSlotRecord.slot_id, sequence: fixture.slotPayload.sequence,
    binding_id: fixture.hostBindingDocument.binding_id,
    host_binding_digest: digestCanonical(fixture.hostBindingDocument),
    writer_binding_digest: fixture.runtimeDocument.writer_binding.writer_binding_digest,
    local_triad_digest: localTriad.local_triad_digest, root_admissions: rootAdmissions,
    aggregate_admission: {
      aggregate_commitment_digest: fixture.liveInputs.pendingAggregate.aggregate_commitment_digest,
      aggregate_admission_proof_digest: digestCanonical(fixture.liveInputs.aggregateAdmissionProof),
    },
    post_triad_aen_event_head_sequence: '13', post_triad_aen_event_head_digest: hex('head-13'),
    state: 'G0_ATOMIC_GREEN_SLOT_ADMITTED',
  };
  const g0SlotAdmissionReceipt = { ...g0Body, receipt_digest: digestCanonical(g0Body) };
  const projection = fixture.liveInputs.aggregateFinalityReceipt;
  const registrationBody = {
    schema: 'agng.sector14.chain-final-registration-receipt.v1', authority: 'MINI/G0',
    event_id: 'aen:event:chain-final:1', event_digest: hex('chain-final-event'),
    aggregate_commitment_digest: fixture.finalizedAggregate.aggregate_commitment_digest,
    sector12_5_finality_receipt_digest: digestCanonical(projection),
    finalized_aggregate_digest: fixture.finalizedAggregate.finalized_aggregate_digest,
    state: 'CHAIN_FINAL_EVENT_REGISTERED',
  };
  const chainFinalRegistrationReceipt = { ...registrationBody, receipt_digest: digestCanonical(registrationBody) };
  const record = JSON.parse(readFileSync(new URL('../machine/final-activation-record.template.json', import.meta.url), 'utf8'));
  record.record_status = 'FINAL_ACTIVATION_VERIFIED';
  record.final_activation_id = 'final-activation-1';
  record.binding_id = fixture.hostBindingDocument.binding_id;
  record.created_at_utc = utc(120_000_000_000n);
  record.predecessor = {
    protocol: 'AEN_ATTEST_CHALLENGE_ECHO', event_head_sequence: '9',
    event_head_digest_sha256: hex('head-9'), epoch: 'epoch-1', fence: '1', preserved: true,
  };
  record.adopted_digests = {
    package_manifest_sha256: fixture.hostBindingDocument.package_manifest_digest_sha256,
    policy_candidate_sha256: fixture.runtimeDocument.policy_candidate_digest,
    policy_sha256: fixture.runtimeDocument.policy_digest,
    host_binding_sha256: digestCanonical(fixture.hostBindingDocument),
    runtime_config_sha256: digestCanonical(fixture.runtimeDocument),
    runtime_self_binding_digest_sha256: fixture.runtimeDocument.runtime_binding_digest,
    enforcement_admission_proof_digest_sha256: digestCanonical(enforcementAdmissionProof.record),
    coordinator_adapter_module_sha256: fixture.runtimeDocument.coordinator_adapter_module_sha256,
    watchdog_adapter_module_sha256: fixture.runtimeDocument.watchdog_adapter_module_sha256,
    g0_writer_binding_sha256: fixture.runtimeDocument.writer_binding.writer_binding_digest,
    sep_public_key_fingerprint_sha256: fixture.runtimeDocument.binding.signer_key_fingerprint,
    native_signer_executable_sha256: fixture.hostBindingDocument.components.native_signer_executable_digest_sha256,
    node_runtime_executable_digest: fixture.runtimeDocument.node_runtime_executable_sha256,
    node_runtime_code_requirement_digest: fixture.runtimeDocument.node_runtime_code_requirement_sha256,
    coordinator_executable_sha256: fixture.hostBindingDocument.components.coordinator_executable_digest_sha256,
    watchdog_executable_sha256: fixture.hostBindingDocument.components.watchdog_executable_digest_sha256,
    coordinator_launchd_plist_sha256: fixture.hostBindingDocument.components.coordinator_launchd_plist_digest_sha256,
    watchdog_launchd_plist_sha256: fixture.hostBindingDocument.components.watchdog_launchd_plist_digest_sha256,
    docker_build_context_sha256: fixture.hostBindingDocument.docker.build_context_digest_sha256,
    docker_image_digest: fixture.hostBindingDocument.docker.image_digest,
    aen_migration_sha256: hex('aen-migration'),
    standing_publication_authorization_sha256: enforcementAdmissionProof.record.standing_publication_authorization_digest,
    sector12_5_finality_adapter_sha256: fixture.hostBindingDocument.chain.sector12_5_finality_adapter_executable_digest_sha256,
    final_activation_schema_sha256: fixture.hostBindingDocument.components.final_activation_schema_digest_sha256,
  };
  record.gates = Object.fromEntries(FINAL_ACTIVATION_GATE_KEYS.map((key) => [key, true]));
  record.sep_enrollment_canary = {
    host_binding_digest_sha256: digestCanonical(fixture.hostBindingDocument),
    protocol: 'AGNG-SECTOR14-HARDWARE-BOUND-ATTESTATION/1.0', purpose: 'AEN_HOURLY_ROOT_ATTESTATION',
    signed_request_digest_sha256: hex('sep-canary-request'), signature_digest_sha256: hex('sep-canary-signature'),
    verification_receipt_digest_sha256: hex('sep-canary-verification'), status: 'VERIFIED_GREEN',
  };
  record.first_live_slot = {
    slot_id: firstLiveSlotRecord.slot_id, sequence: fixture.slotPayload.sequence,
    signed_aen_event_head_sequence: fixture.liveInputs.pendingAggregate.aen_event_head_sequence,
    signed_aen_event_head_digest_sha256: fixture.liveInputs.pendingAggregate.aen_event_head_digest,
    shared_evidence_manifest_digest_sha256: fixture.liveInputs.pendingAggregate.evidence_manifest_digest,
    root_results: roots.map((root) => ({
      root_id: root.root_id, previous_attestation_digest_sha256: 'GENESIS',
      precheck_receipt_digest_sha256: digestCanonical(root.precheck_receipt),
      signed_request_digest_sha256: root.postcheck_receipt.signed_request_digest,
      sep_signature_digest_sha256: digestCanonical(root.envelope.signature),
      envelope_digest_sha256: digestCanonical(root.envelope),
      postcheck_receipt_digest_sha256: root.postcheck_receipt_digest,
      aen_registration_event_digest_sha256: rootAdmissions.find((item) => item.root_id === root.root_id).aen_registration_event_digest,
      local_status: 'LOCAL_HW_GREEN',
    })),
    aggregate_admission_digest_sha256: digestCanonical(fixture.liveInputs.aggregateAdmissionProof),
    aggregate_admission_event_digest_sha256: fixture.liveInputs.aggregateAdmissionProof.payload.aen_admission_event_digest,
    post_triad_aen_event_head_sequence: g0SlotAdmissionReceipt.post_triad_aen_event_head_sequence,
    post_triad_aen_event_head_digest_sha256: g0SlotAdmissionReceipt.post_triad_aen_event_head_digest,
    aggregate_commitment_digest_sha256: fixture.liveInputs.pendingAggregate.aggregate_commitment_digest,
    slot_admission_clock_receipt_digest_sha256: digestCanonical(fixture.slotAdmissionClockReceipt),
    slot_commit_authorization_status_receipt_digest_sha256: digestCanonical(fixture.liveInputs.slotCommitAuthorizationStatusReceipt),
    aggregate_local_state: fixture.liveInputs.pendingAggregate.aggregate_state,
  };
  record.first_final_commitment = {
    aggregate_commitment_digest_sha256: fixture.finalizedAggregate.aggregate_commitment_digest,
    g0_aggregate_admission_proof_digest_sha256: digestCanonical(fixture.liveInputs.aggregateAdmissionProof),
    sector12_5_binding_digest_sha256: projection.sector12_5_binding_digest,
    sector12_5_finality_receipt_digest_sha256: digestCanonical(projection),
    full_finality_receipt_digest_sha256: projection.sector12_5_full_finality_receipt_digest,
    validation_bundle_digest_sha256: projection.sector12_5_validation_bundle_digest,
    release_digest_sha256: projection.sector12_5_release_digest,
    attempt_digest_sha256: projection.sector12_5_attempt_digest,
    finality_projection_digest_sha256: digestCanonical(projection),
    signed_validation_wrapper_digest_sha256: digestCanonical(fixture.liveInputs.sector12Validation),
    finalized_aggregate_digest_sha256: fixture.finalizedAggregate.finalized_aggregate_digest,
    tx_hash: projection.tx_hash,
    publication_authorization_status_receipt_digest_sha256: digestCanonical(fixture.liveInputs.publicationAuthorizationStatusReceipt),
    finality_timing_receipt_digest_sha256: digestCanonical(fixture.finalityTimingReceipt),
    finality_timing_result: 'ON_TIME', chain_final_event_id: chainFinalRegistrationReceipt.event_id,
    height: projection.height, block_hash: projection.block_hash, app_hash: projection.app_hash,
    chain_status: 'CHAIN_FINAL_GREEN',
  };
  record.authorizations = {
    activation_authorization_id: enforcementAdmissionProof.record.activation_authorization_id,
    activation_authorization_digest_sha256: enforcementAdmissionProof.record.activation_authorization_digest,
    activation_authorization_scope: enforcementAdmissionProof.record.activation_authorization_scope,
    activation_authorization_expires_at_utc: enforcementAdmissionProof.record.activation_authorization_expires_at_utc,
    activation_authorization_revoked: false,
    standing_publication_authorization_id: enforcementAdmissionProof.record.standing_publication_authorization_id,
    standing_publication_authorization_digest_sha256: enforcementAdmissionProof.record.standing_publication_authorization_digest,
    standing_publication_authorization_scope: enforcementAdmissionProof.record.standing_publication_authorization_scope,
    standing_publication_authorization_expires_at_utc: enforcementAdmissionProof.record.standing_publication_authorization_expires_at_utc,
    standing_publication_authorization_revoked: false,
    authorization_status_receipt_digest_sha256: enforcementAdmissionProof.authentication.verification_receipt_digest,
    mini_root_adoption_receipt_digests_sha256: enforcementAdmissionProof.record.mini_root_adoption_receipt_digests,
  };
  const immutable = hex('immutable');
  record.immutability = {
    source_before_sha256: immutable, source_after_sha256: immutable,
    registry_before_sha256: immutable, registry_after_sha256: immutable,
    canon_before_sha256: immutable, canon_after_sha256: immutable,
    generations_before_manifest_sha256: immutable, generations_after_manifest_sha256: immutable,
  };
  record.failures = [];
  record.computed_terminal = 'LIVE_SECTOR14_LOCAL_TEE';
  return { record, firstLiveSlotRecord, g0SlotAdmissionReceipt, chainFinalRegistrationReceipt };
}

test('Owner-signed revocation is exact-PEM and joins the admitted Owner request plus G0 state predecessor', async () => {
  const fixture = buildFixture();
  const owner = edAuthority();
  const directive = {
    protocol: 'AGNG-SECTOR14-AUTHORIZATION-REVOCATION/1.0', state: 'REVOKED',
    binding_id: fixture.hostBindingDocument.binding_id,
    host_binding_digest: digestCanonical(fixture.hostBindingDocument),
    policy_digest: fixture.runtimeDocument.policy_digest,
    authorization_id: fixture.authorizations.standing.authorization_id,
    authorization_digest: fixture.authorizations.standing.authorization_digest,
    authorization_scope: fixture.authorizations.standing.scope,
    state_sequence: '2', previous_state_event_digest: fixture.authorizations.standing.state_event_digest,
    effective_at_utc: '2026-08-30T12:10:00.000Z', reason_digest: hex('owner-revocation-reason'),
    owner_request_digest: hex('owner-revocation-request'),
  };
  const ownerAuthorityRecord = {
    schema: 'agng.aen.owner-authority-record.v1', owner_authorization_id: 'owner-revoke-grant-1',
    owner_authorization_digest: hex('owner-revoke-grant'), owner_request_digest: directive.owner_request_digest,
    owner_key_id: `owner:${owner.fingerprint}`, owner_public_key_fingerprint_sha256: owner.fingerprint,
    owner_key_algorithm: 'ED25519', scope: 'SECTOR14_AUTHORIZATION_REVOCATION',
    expires_at_utc: '2026-09-01T00:00:00.000Z', state: 'ACTIVE',
    aen_admission_event_digest: hex('owner-authority-admission'),
  };
  const ownerSigned = signedEd('unused', directive, owner);
  const admissionPayload = {
    protocol: 'AGNG-SECTOR14-G0-AUTHORIZATION-STATE-ADMISSION/1.0',
    state: 'AUTHORIZATION_STATE_ADMITTED', directive_digest: digestCanonical(directive),
    binding_id: directive.binding_id, host_binding_digest: directive.host_binding_digest,
    policy_digest: directive.policy_digest, authorization_id: directive.authorization_id,
    authorization_digest: directive.authorization_digest, authorization_scope: directive.authorization_scope,
    state_sequence: directive.state_sequence, previous_state_event_digest: directive.previous_state_event_digest,
    authorization_state: 'REVOKED', event_id: 'aen:event:authorization-revocation:1',
    event_digest: hex('revocation-event'), event_head_sequence: '13', event_head_digest: hex('head-13'),
    g0_writer_binding_digest: fixture.hostBindingDocument.aen.g0_writer_binding_digest_sha256,
    owner_authority_record_digest: digestCanonical(ownerAuthorityRecord),
    owner_authorization_id: ownerAuthorityRecord.owner_authorization_id,
    owner_authorization_digest: ownerAuthorityRecord.owner_authorization_digest,
    owner_request_digest: ownerAuthorityRecord.owner_request_digest,
    owner_key_id: ownerAuthorityRecord.owner_key_id,
    owner_key_fingerprint: ownerAuthorityRecord.owner_public_key_fingerprint_sha256,
    owner_key_algorithm: ownerAuthorityRecord.owner_key_algorithm,
  };
  const wrapper = {
    schema: 'agng.sector14.authorization-revocation-directive.v1', directive,
    owner_signer: ownerSigned.signer, owner_signature: ownerSigned.signature,
    g0_admission: signedEd('agng.sector14.g0-authorization-state-admission.v1', admissionPayload, fixture.g0),
  };
  const options = { ownerAuthorityRecord, hostBindingDocument: fixture.hostBindingDocument };
  assert.deepEqual(validateAuthorizationRevocationDirective(wrapper, options), wrapper);
  const graph = await compileSchemaGraph(new URL('../', import.meta.url).pathname);
  assert.deepEqual(validateSchemaInstance(graph, 'authorization-revocation-directive.schema.json', wrapper), []);
  const wrongOwner = edAuthority();
  const wrongOwnerSigned = signedEd('unused', directive, wrongOwner);
  expectCode(() => validateAuthorizationRevocationDirective({
    ...wrapper, owner_signer: wrongOwnerSigned.signer, owner_signature: wrongOwnerSigned.signature,
  }, options), 'LIVENESS_SIGNER_UNBOUND');
  expectCode(() => validateAuthorizationRevocationDirective(wrapper, {
    ...options, ownerAuthorityRecord: { ...ownerAuthorityRecord, owner_request_digest: hex('wrong-owner-request') },
  }), 'AUTHORIZATION_OWNER_AUTHORITY');
  const forkedDirective = { ...directive, previous_state_event_digest: hex('wrong-predecessor') };
  const forkedOwner = signedEd('unused', forkedDirective, owner);
  expectCode(() => validateAuthorizationRevocationDirective({
    ...wrapper, directive: forkedDirective, owner_signer: forkedOwner.signer, owner_signature: forkedOwner.signature,
  }, options), 'AUTHORIZATION_REVOCATION_ADMISSION_JOIN');
  const wrongAdmission = structuredClone(wrapper.g0_admission);
  wrongAdmission.payload.owner_authorization_digest = hex('substituted-owner-grant');
  const resignedAdmission = signedEd(wrongAdmission.schema, wrongAdmission.payload, fixture.g0);
  expectCode(() => validateAuthorizationRevocationDirective({ ...wrapper, g0_admission: resignedAdmission }, options), 'AUTHORIZATION_REVOCATION_ADMISSION_JOIN');
});

test('Ed25519 exact-PEM authorization status enforces 300 seconds, finite expiry, and latest state events', () => {
  const fixture = buildFixture();
  const receipt = fixture.status({
    purpose: 'CURRENT_LIVE_QUERY', effectType: 'CURRENT_LIVE_STATE_SNAPSHOT',
    effectDigest: hex('subject'), checkedNs: BASE_NS, current: fixture.currentBinding, checkedUtc: utc(0n),
  });
  const options = {
    hostBindingDocument: fixture.hostBindingDocument, currentBinding: fixture.currentBinding,
    policyDigest: fixture.runtimeDocument.policy_digest,
    runtimeBindingDigest: fixture.runtimeDocument.runtime_binding_digest,
    currentBootSessionId: BOOT, currentMonotonicNs: String(BASE_NS + AUTH_AGE_NS), nowUtc: utc(AUTH_AGE_NS),
    expectedPurpose: 'CURRENT_LIVE_QUERY', expectedEffectSubjectDigest: hex('subject'),
    expectedEffectSubjectType: 'CURRENT_LIVE_STATE_SNAPSHOT',
    expectedEnforcementAdmissionRecordDigest: fixture.liveInputs.enforcementAdmissionRecordDigest,
    latestAuthorizationStateEvents: fixture.latestAuthorizationStateEvents,
    runtimeDocument: fixture.runtimeDocument,
  };
  assert.deepEqual(validateAuthorizationStatusReceipt(receipt, options), receipt);
  expectCode(() => validateAuthorizationStatusReceipt(receipt, {
    ...options, currentMonotonicNs: String(BASE_NS + AUTH_AGE_NS + 1n), nowUtc: utc(AUTH_AGE_NS + 1n),
  }), 'AUTHORIZATION_STATUS_STALE');
  const expiry = structuredClone(receipt.payload);
  expiry.state = 'AUTHORIZATIONS_INACTIVE';
  expiry.activation = { ...expiry.activation, expires_at_utc: options.nowUtc, status: 'EXPIRED' };
  expectCode(() => validateAuthorizationStatusReceipt(resign(receipt, expiry, fixture.g0), options), 'AUTHORIZATION_NOT_ACTIVE');
  expectCode(() => validateAuthorizationStatusReceipt(receipt, {
    ...options,
    latestAuthorizationStateEvents: {
      ...fixture.latestAuthorizationStateEvents,
      standing: { ...fixture.latestAuthorizationStateEvents.standing, state_event_digest: hex('later-revocation') },
    },
  }), 'AUTHORIZATION_STATUS_STATE_SUBSTITUTION');
  const refreshed = fixture.status({
    purpose: 'CURRENT_LIVE_QUERY', effectType: 'CURRENT_LIVE_STATE_SNAPSHOT',
    effectDigest: hex('subject'), checkedNs: BASE_NS + 1n, current: fixture.currentBinding, checkedUtc: utc(1n),
  });
  assert.deepEqual(validateAuthorizationStatusReceipt(refreshed, {
    ...options, currentMonotonicNs: String(BASE_NS + 1n), nowUtc: utc(1n),
  }), refreshed);
});

test('slot admission clock exact-joins persisted subjects and applies the 120-second inclusive grace', () => {
  const fixture = buildFixture();
  assert.deepEqual(validateSlotAdmissionClockReceipt(fixture.slotAdmissionClockReceipt, fixture.slotValidationOptions), fixture.slotAdmissionClockReceipt);
  const boundary = {
    ...fixture.slotPayload,
    observed_monotonic_ns: String(BASE_NS + GRACE_NS),
    observed_utc: utc(GRACE_NS), result: 'ON_TIME', missed_intervals: '0',
  };
  const boundaryAuth = fixture.status({
    purpose: 'SLOT_COMMIT', effectType: 'LOCAL_TRIAD', effectDigest: fixture.slotPayload.local_triad_digest,
    checkedNs: BASE_NS + GRACE_NS, current: fixture.slotValidationOptions.slotCommitBinding, checkedUtc: utc(GRACE_NS),
  });
  boundary.authorization_status_receipt_digest = digestCanonical(boundaryAuth);
  const boundaryReceipt = resign(fixture.slotAdmissionClockReceipt, boundary, fixture.g0);
  assert.equal(validateSlotAdmissionClockReceipt(boundaryReceipt, {
    ...fixture.slotValidationOptions, authorizationStatusReceipt: boundaryAuth,
  }).payload.result, 'ON_TIME');
  const late = {
    ...boundary, observed_monotonic_ns: String(BASE_NS + GRACE_NS + 1n),
    observed_utc: utc(GRACE_NS + 1n), result: 'LATE', missed_intervals: '1',
  };
  const lateAuth = fixture.status({
    purpose: 'SLOT_COMMIT', effectType: 'LOCAL_TRIAD', effectDigest: fixture.slotPayload.local_triad_digest,
    checkedNs: BASE_NS + GRACE_NS + 1n, current: fixture.slotValidationOptions.slotCommitBinding, checkedUtc: utc(GRACE_NS + 1n),
  });
  late.authorization_status_receipt_digest = digestCanonical(lateAuth);
  assert.equal(validateSlotAdmissionClockReceipt(resign(fixture.slotAdmissionClockReceipt, late, fixture.g0), {
    ...fixture.slotValidationOptions, authorizationStatusReceipt: lateAuth,
  }).payload.result, 'LATE');
  expectCode(() => validateSlotAdmissionClockReceipt(fixture.slotAdmissionClockReceipt, {
    ...fixture.slotValidationOptions, localTriadDigest: hex('substituted-triad'),
  }), 'SLOT_CLOCK_SUBJECT_SUBSTITUTION');
});

test('finality timing preserves CHAIN_FINAL while liveness distinguishes on-time, late, reboot, and swapped TxRaw', () => {
  const fixture = buildFixture();
  assert.equal(validateFinalityTimingReceipt(fixture.finalityTimingReceipt, fixture.finalityValidationOptions).payload.result, 'ON_TIME');
  assert.equal(fixture.finalizedAggregate.chain_state, 'CHAIN_FINAL_GREEN');

  const boundary = {
    ...fixture.finalityPayload,
    finality_observed_monotonic_ns: String(BigInt(fixture.slotPayload.observed_monotonic_ns) + FINALITY_NS),
    result: 'ON_TIME',
  };
  assert.equal(validateFinalityTimingReceipt(resign(fixture.finalityTimingReceipt, boundary, fixture.g0), fixture.finalityValidationOptions).payload.result, 'ON_TIME');
  const late = { ...boundary, finality_observed_monotonic_ns: String(BigInt(boundary.finality_observed_monotonic_ns) + 1n), result: 'LATE' };
  assert.equal(validateFinalityTimingReceipt(resign(fixture.finalityTimingReceipt, late, fixture.g0), fixture.finalityValidationOptions).payload.result, 'LATE');
  assert.equal(fixture.finalizedAggregate.chain_state, 'CHAIN_FINAL_GREEN', 'timing never rewrites cryptographic finality history');
  const reboot = { ...fixture.finalityPayload, finality_observed_boot_session_id: 'boot-session-live-2', result: 'CLOCK_DOMAIN_CHANGED' };
  assert.equal(validateFinalityTimingReceipt(resign(fixture.finalityTimingReceipt, reboot, fixture.g0), fixture.finalityValidationOptions).payload.result, 'CLOCK_DOMAIN_CHANGED');
  const reversed = {
    ...fixture.finalityPayload,
    finality_observed_monotonic_ns: String(BigInt(fixture.finalityPayload.publication_observed_monotonic_ns) - 1n),
  };
  expectCode(() => validateFinalityTimingReceipt(resign(fixture.finalityTimingReceipt, reversed, fixture.g0), fixture.finalityValidationOptions), 'FINALITY_TIMING_DECISION');
  const swappedRelease = { ...fixture.finalityPayload, publication_release_digest: hex('different-signed-tx-raw') };
  expectCode(() => validateFinalityTimingReceipt(resign(fixture.finalityTimingReceipt, swappedRelease, fixture.g0), fixture.finalityValidationOptions), 'FINALITY_TIMING_PUBLICATION_RELEASE_SUBSTITUTION');
  const historicalRelease = buildFixture({ finalityOffsetNs: 600_000_000_000n });
  assert.equal(
    validateFinalityTimingReceipt(historicalRelease.finalityTimingReceipt, historicalRelease.finalityValidationOptions).payload.result,
    'ON_TIME',
    'a one-shot release authorized at broadcast remains historical evidence when finality arrives after the 300-second status lease',
  );
  const deliveredSector12Receipt = JSON.parse(readFileSync(
    new URL('./fixtures/sector12_5-chain-finality-receipt.json', import.meta.url),
    'utf8',
  ));
  const delivered = buildFixture({ sector12_5FullReceiptOverride: deliveredSector12Receipt });
  assert.equal(delivered.sector12_5FullReceipt.txHash, delivered.sector12_5FullReceipt.txHash.toUpperCase());
  assert.equal(delivered.liveInputs.aggregateFinalityReceipt.tx_hash, delivered.sector12_5FullReceipt.txHash.toLowerCase());
  assert.equal(
    validateFinalityTimingReceipt(delivered.finalityTimingReceipt, delivered.finalityValidationOptions).payload.result,
    'ON_TIME',
    'the delivered Sector12.5 full receipt bytes normalize uppercase raw txHash only at the Sector14 projection boundary',
  );
});

test('current LIVE uses an independent clock sample and emits typed RED for authenticated health failures', async () => {
  const fixture = buildFixture();
  const observationNs = fixture.snapshotNs;
  const clock = {
    provider: 'INJECTED_TEST_ONLY',
    readCurrentObservation: async () => ({
      source: 'INJECTED_TEST_ONLY', boot_session_id: BOOT, continuous_ns: String(observationNs),
      utc: utc(observationNs - BASE_NS), host_binding_digest: digestCanonical(fixture.hostBindingDocument),
    }),
  };
  const atomicEvidence = (overrides = {}) => ({
    current_live_state_snapshot_receipt: fixture.liveInputs.currentLiveStateSnapshotReceipt,
    current_live_authorization_status_receipt: fixture.liveInputs.currentLiveAuthorizationStatusReceipt,
    current_binding: fixture.liveInputs.currentBinding,
    current_authorization_state_events: fixture.liveInputs.currentAuthorizationStateEvents,
    latest_local_source: fixture.liveInputs.latestLocalSource,
    historical_finality: fixture.liveInputs.historicalFinality,
    runtime_health_observation: fixture.liveInputs.runtimeHealthObservation,
    current_aggregate_admission_record: fixture.liveInputs.currentAggregateAdmissionRecord,
    current_live_subject_digest: fixture.liveInputs.currentLiveSubjectDigest,
    final_activation_record: fixture.liveInputs.finalActivationRecord,
    final_activation_validation_receipt: fixture.liveInputs.finalActivationValidationReceipt,
    final_activation_registration_receipt: fixture.liveInputs.finalActivationRegistrationReceipt,
    final_activation_registration_authorization_status_receipt: fixture.liveInputs.finalActivationRegistrationAuthorizationStatusReceipt,
    final_activation_registration_authorization_state_events: fixture.liveInputs.finalActivationRegistrationAuthorizationStateEvents,
    final_activation_registration_authorization_ledger_event: fixture.liveInputs.finalActivationRegistrationAuthorizationLedgerEvent,
    final_activation_registration_authorization_ledger_predecessor: fixture.liveInputs.finalActivationRegistrationAuthorizationLedgerPredecessor,
    final_activation_registration_predecessor_binding: fixture.liveInputs.finalActivationRegistrationPredecessorBinding,
    ...overrides,
  });
  const reader = (evidence = atomicEvidence()) => ({
    authority: 'MINI/G0', scope: 'CURRENT_LIVE_READ_ONLY', atomicLatestRead: true,
    sqliteConnectionGuards: { foreignKeys: true, recursiveTriggers: true, journalMode: 'wal', synchronous: 'FULL', synchronousValue: 2, busyTimeoutMs: 5000, verifiedEveryTransaction: true },
    transactionMode: 'BEGIN_IMMEDIATE', readAtomicCurrentLiveEvidence: async () => evidence,
  });
  const green = await evaluateCurrentLiveDecision(fixture.liveInputs, {
    clock, currentStateReader: reader(), allowTestClock: true,
  });
  assert.equal(green.result, 'CURRENT_LIVE_GREEN');
  const preRegistrationSnapshot = resign(fixture.liveInputs.currentLiveStateSnapshotReceipt, {
    ...fixture.liveInputs.currentLiveStateSnapshotReceipt.payload,
    historical_final_activation_state: 'FINAL_ACTIVATION_VALIDATED_READY_FOR_DISTINCT_G0_REGISTRATION',
  }, fixture.g0);
  const preRegistrationSubject = digestCanonical(preRegistrationSnapshot);
  const preRegistrationAuthorization = fixture.status({
    purpose: 'CURRENT_LIVE_QUERY', effectType: 'CURRENT_LIVE_STATE_SNAPSHOT',
    effectDigest: preRegistrationSubject, checkedNs: observationNs,
    current: fixture.currentBinding, checkedUtc: utc(observationNs - BASE_NS),
  });
  await assert.rejects(
    evaluateCurrentLiveDecision(fixture.liveInputs, {
      clock,
      currentStateReader: reader(atomicEvidence({
        current_live_state_snapshot_receipt: preRegistrationSnapshot,
        current_live_authorization_status_receipt: preRegistrationAuthorization,
        current_live_subject_digest: preRegistrationSubject,
      })),
      allowTestClock: true,
    }),
    (error) => error instanceof Sector14Error && error.code === 'CURRENT_LIVE_SNAPSHOT_STATE',
    'a final-activation validation alone must not authorize CURRENT_LIVE before the distinct G0 registration',
  );
  const pendingFinalityInputs = {
    ...fixture.liveInputs,
    publicationAuthorizationStatusReceipt: null,
    finalityTimingReceipt: null,
    publicationBinding: null,
    publicationAuthorizationStateEvents: null,
    sector12_5FullReceipt: null,
    aggregateFinalityReceipt: null,
    sector12Validation: null,
  };
  const pendingFinality = await evaluateCurrentLiveDecision(pendingFinalityInputs, {
    clock, currentStateReader: reader(), allowTestClock: true,
  });
  assert.equal(pendingFinality.result, 'CURRENT_LIVE_RED');
  assert.deepEqual(pendingFinality.reasons, ['LATEST_GREEN_AGGREGATE_FINALITY_PENDING']);
  for (const key of [
    'slot_admission_clock_receipt_digest', 'finality_timing_receipt_digest',
    'next_deadline_monotonic_ns', 'allowed_lateness_ns', 'freshness_expires_monotonic_ns',
  ]) assert.equal(pendingFinality[key], null);
  await assert.rejects(
    evaluateCurrentLiveDecision({ ...pendingFinalityInputs, finalityTimingReceipt: fixture.liveInputs.finalityTimingReceipt }, {
      clock, currentStateReader: reader(), allowTestClock: true,
    }),
    (error) => error instanceof Sector14Error && error.code === 'CURRENT_LIVE_GREEN_EVIDENCE_REQUIRED',
  );
  await assert.rejects(
    evaluateCurrentLiveDecision(fixture.liveInputs, {
      clock,
      currentStateReader: {
        ...reader(),
        sqliteConnectionGuards: {
          foreignKeys: true, recursiveTriggers: true, journalMode: 'delete', synchronous: 'NORMAL',
          synchronousValue: 1, busyTimeoutMs: 0, verifiedEveryTransaction: true,
        },
      },
      allowTestClock: true,
    }),
    (error) => error instanceof Sector14Error && error.code === 'SQLITE_CONNECTION_BOOTSTRAP_GUARD_FAILED',
  );
  const graph = await compileSchemaGraph(new URL('../', import.meta.url).pathname);
  assert.deepEqual(validateSchemaInstance(graph, 'current-live-decision.schema.json', green), []);
  assert.deepEqual(validateSchemaInstance(graph, 'current-live-decision.schema.json', pendingFinality), []);
  assert.notDeepEqual(validateSchemaInstance(graph, 'current-live-decision.schema.json', {
    ...pendingFinality,
    reasons: [],
  }), []);
  assert.notDeepEqual(validateSchemaInstance(graph, 'current-live-decision.schema.json', {
    ...green,
    latest_local_state: 'LOCAL_TRIAD_RED_GAP',
  }), []);
  assert.notDeepEqual(validateSchemaInstance(graph, 'current-live-state-snapshot-receipt.schema.json', resign(
    fixture.currentLiveStateSnapshotReceipt,
    { ...fixture.currentLiveStateSnapshotReceipt.payload, latest_local_state: 'LOCAL_TRIAD_RED_GAP' },
    fixture.g0,
  )), []);
  const replayClock = {
    ...clock,
    readCurrentObservation: async () => ({
      source: 'INJECTED_TEST_ONLY', boot_session_id: BOOT,
      continuous_ns: String(fixture.snapshotNs + AUTH_AGE_NS + 1n),
      utc: utc(fixture.snapshotNs - BASE_NS + AUTH_AGE_NS + 1n),
      host_binding_digest: digestCanonical(fixture.hostBindingDocument),
    }),
  };
  await assert.rejects(
    evaluateCurrentLiveDecision(fixture.liveInputs, { clock: replayClock, currentStateReader: reader(), allowTestClock: true }),
    (error) => error instanceof Sector14Error && error.code === 'CURRENT_LIVE_SNAPSHOT_STALE',
  );
  const failureSnapshotPayload = { ...fixture.currentLiveStateSnapshotReceipt.payload, no_newer_slot_or_failure: false };
  const failureSnapshot = resign(fixture.currentLiveStateSnapshotReceipt, failureSnapshotPayload, fixture.g0);
  const failureInputs = {
    ...fixture.liveInputs,
    currentLiveStateSnapshotReceipt: failureSnapshot,
    currentLiveSubjectDigest: digestCanonical(failureSnapshot),
  };
  failureInputs.currentLiveAuthorizationStatusReceipt = fixture.status({
    purpose: 'CURRENT_LIVE_QUERY', effectType: 'CURRENT_LIVE_STATE_SNAPSHOT',
    effectDigest: failureInputs.currentLiveSubjectDigest, checkedNs: fixture.snapshotNs,
    current: fixture.currentBinding, checkedUtc: utc(fixture.snapshotNs - BASE_NS),
  });
  const failureDecision = await evaluateCurrentLiveDecision(failureInputs, {
      clock,
      currentStateReader: reader(atomicEvidence({
        current_live_state_snapshot_receipt: failureSnapshot,
        current_live_authorization_status_receipt: failureInputs.currentLiveAuthorizationStatusReceipt,
        current_live_subject_digest: failureInputs.currentLiveSubjectDigest,
      })),
      allowTestClock: true,
    });
  assert.equal(failureDecision.result, 'CURRENT_LIVE_RED');
  assert.deepEqual(failureDecision.reasons, ['NEWER_SLOT_OR_FAILURE']);
  const newerFailureInsideGrace = {
    ...failureSnapshotPayload,
    observed_monotonic_ns: String(observationNs),
    observed_utc: utc(observationNs - BASE_NS),
  };
  const newerFailureReceipt = resign(fixture.currentLiveStateSnapshotReceipt, newerFailureInsideGrace, fixture.g0);
  const newerFailureDigest = digestCanonical(newerFailureReceipt);
  const newerFailureAuth = fixture.status({
    purpose: 'CURRENT_LIVE_QUERY', effectType: 'CURRENT_LIVE_STATE_SNAPSHOT', effectDigest: newerFailureDigest,
    checkedNs: observationNs, current: fixture.currentBinding, checkedUtc: utc(observationNs - BASE_NS),
  });
  const newerFailureDecision = await evaluateCurrentLiveDecision(fixture.liveInputs, {
      clock,
      currentStateReader: reader(atomicEvidence({
        current_live_state_snapshot_receipt: newerFailureReceipt,
        current_live_authorization_status_receipt: newerFailureAuth,
        current_live_subject_digest: newerFailureDigest,
      })),
      allowTestClock: true,
    });
  assert.equal(newerFailureDecision.result, 'CURRENT_LIVE_RED');
  assert.deepEqual(newerFailureDecision.reasons, ['NEWER_SLOT_OR_FAILURE'], 'an atomic newer failure cannot be hidden behind a still-young earlier snapshot');

  const expiredActivation = {
    ...fixture.authorizations.activation,
    expires_at_utc: utc(observationNs - BASE_NS),
    status: 'EXPIRED',
  };
  const expiredAuth = fixture.status({
    purpose: 'CURRENT_LIVE_QUERY', effectType: 'CURRENT_LIVE_STATE_SNAPSHOT',
    effectDigest: fixture.liveInputs.currentLiveSubjectDigest, checkedNs: observationNs,
    current: fixture.currentBinding, checkedUtc: utc(observationNs - BASE_NS),
    state: 'AUTHORIZATIONS_INACTIVE', activation: expiredActivation,
  });
  const expiredDecision = await evaluateCurrentLiveDecision(fixture.liveInputs, {
    clock,
    currentStateReader: reader(atomicEvidence({
      current_live_authorization_status_receipt: expiredAuth,
    })),
    allowTestClock: true,
  });
  assert.equal(expiredDecision.result, 'CURRENT_LIVE_RED');
  assert.ok(expiredDecision.reasons.includes('CURRENT_ACTIVATION_AUTHORIZATION_EXPIRED'));
  const pendingExpiredDecision = await evaluateCurrentLiveDecision(pendingFinalityInputs, {
    clock,
    currentStateReader: reader(atomicEvidence({
      current_live_authorization_status_receipt: expiredAuth,
    })),
    allowTestClock: true,
  });
  assert.equal(pendingExpiredDecision.result, 'CURRENT_LIVE_RED');
  assert.equal(pendingExpiredDecision.reasons[0], 'LATEST_GREEN_AGGREGATE_FINALITY_PENDING');
  assert.ok(pendingExpiredDecision.reasons.includes('CURRENT_ACTIVATION_AUTHORIZATION_EXPIRED'));
  assert.deepEqual(validateSchemaInstance(graph, 'current-live-decision.schema.json', pendingExpiredDecision), []);
  assert.notDeepEqual(validateSchemaInstance(graph, 'current-live-decision.schema.json', {
    ...pendingExpiredDecision,
    reasons: ['CURRENT_ACTIVATION_AUTHORIZATION_EXPIRED'],
  }), [], 'pending finality must remain present even with a concurrent authorization cause');
  assert.notDeepEqual(validateSchemaInstance(graph, 'current-live-decision.schema.json', {
    ...pendingExpiredDecision,
    reasons: ['LATEST_GREEN_AGGREGATE_FINALITY_PENDING', 'UNVALIDATED_REASON_LABEL'],
  }), [], 'current-LIVE reasons must be the finite constitutional reason vocabulary');

  const revokedStanding = {
    ...fixture.authorizations.standing,
    state_event_sequence: '2', state_event_digest: hex('standing-state-event-2-revoked'),
    state_event_state: 'REVOKED', revocation_directive_digest: hex('standing-revocation'), status: 'REVOKED',
  };
  const revokedStateEvents = {
    ...fixture.latestAuthorizationStateEvents,
    standing: {
      authorization_id: revokedStanding.authorization_id,
      authorization_digest: revokedStanding.authorization_digest,
      state_event_sequence: revokedStanding.state_event_sequence,
      state_event_digest: revokedStanding.state_event_digest,
      state_event_state: revokedStanding.state_event_state,
    },
  };
  const revokedAuth = fixture.status({
    purpose: 'CURRENT_LIVE_QUERY', effectType: 'CURRENT_LIVE_STATE_SNAPSHOT',
    effectDigest: fixture.liveInputs.currentLiveSubjectDigest, checkedNs: observationNs,
    current: fixture.currentBinding, checkedUtc: utc(observationNs - BASE_NS),
    state: 'AUTHORIZATIONS_INACTIVE', standing: revokedStanding,
  });
  const revokedDecision = await evaluateCurrentLiveDecision(fixture.liveInputs, {
    clock,
    currentStateReader: reader(atomicEvidence({
      current_live_authorization_status_receipt: revokedAuth,
      current_authorization_state_events: revokedStateEvents,
    })),
    allowTestClock: true,
  });
  assert.equal(revokedDecision.result, 'CURRENT_LIVE_RED');
  assert.ok(revokedDecision.reasons.includes('CURRENT_STANDING_AUTHORIZATION_REVOKED'));
  assert.deepEqual(validateSchemaInstance(graph, 'authorization-status-receipt.schema.json', revokedAuth), []);
  assert.deepEqual(validateSchemaInstance(graph, 'current-live-state-snapshot-receipt.schema.json', newerFailureReceipt), []);
  const redAdmission = {
    schema: 'agng.sector14.current-live-decision-admission-receipt.v1',
    protocol: 'AGNG-SECTOR14-CURRENT-LIVE-DECISION-ADMISSION/1.0',
    state: 'CURRENT_LIVE_DECISION_DURABLY_ADMITTED',
    decision_digest: revokedDecision.decision_digest,
    decision_result: revokedDecision.result,
    snapshot_receipt_digest: revokedDecision.current_state_snapshot_receipt_digest,
    authorization_status_receipt_digest: revokedDecision.authorization_status_receipt_digest,
    authorization_disposition: 'NON_AUTHORIZING_HEALTH_FAILURE',
    ledger_event_id: 'aen:event:current-live-red:1',
    ledger_event_hash: hex('current-live-red-event'),
    ledger_event_head_sequence: '100',
    ledger_event_head_digest: hex('current-live-red-head'),
    g0_writer_binding_digest: fixture.hostBindingDocument.aen.g0_writer_binding_digest_sha256,
    transaction_mode: 'BEGIN_IMMEDIATE',
    latest_snapshot_cas: 'EXACT_MATCH',
  };
  assert.deepEqual(validateCurrentLiveDecisionAdmissionReceipt(redAdmission, {
    decision: revokedDecision,
    hostBindingDocument: fixture.hostBindingDocument,
  }), redAdmission);
  assert.deepEqual(validateSchemaInstance(graph, 'current-live-decision-admission-receipt.schema.json', redAdmission), []);
  expectCode(() => validateCurrentLiveDecisionAdmissionReceipt({
    ...redAdmission,
    snapshot_receipt_digest: hex('stale-snapshot'),
  }, { decision: revokedDecision, hostBindingDocument: fixture.hostBindingDocument }), 'CURRENT_LIVE_ADMISSION_JOIN');
  const { decision_digest: _greenDigest, ...bogusDecisionBody } = green;
  const bogusDecision = {
    ...bogusDecisionBody,
    result: 'CURRENT_LIVE_RED',
    reasons: ['BOGUS_AUTHORIZATION_SUBSTRING'],
  };
  bogusDecision.decision_digest = digestCanonical(bogusDecision);
  expectCode(() => validateCurrentLiveDecisionAdmissionReceipt({
    ...redAdmission,
    decision_digest: bogusDecision.decision_digest,
    decision_result: bogusDecision.result,
    snapshot_receipt_digest: bogusDecision.current_state_snapshot_receipt_digest,
    authorization_status_receipt_digest: bogusDecision.authorization_status_receipt_digest,
  }, { decision: bogusDecision, hostBindingDocument: fixture.hostBindingDocument }), 'CURRENT_LIVE_ADMISSION_JOIN');
  const substitutedFinalActivation = {
    ...fixture.liveInputs.finalActivationValidationReceipt,
    enforcement_admission_record_digest: hex('different-enforcement-lineage'),
  };
  const substitutedFinalActivationSnapshot = resign(fixture.currentLiveStateSnapshotReceipt, {
    ...fixture.currentLiveStateSnapshotReceipt.payload,
    final_activation_validation_receipt_digest: digestCanonical(substitutedFinalActivation),
  }, fixture.g0);
  const substitutedFinalActivationSubject = digestCanonical(substitutedFinalActivationSnapshot);
  const substitutedFinalActivationAuth = fixture.status({
    purpose: 'CURRENT_LIVE_QUERY', effectType: 'CURRENT_LIVE_STATE_SNAPSHOT',
    effectDigest: substitutedFinalActivationSubject, checkedNs: observationNs,
    current: fixture.currentBinding, checkedUtc: utc(observationNs - BASE_NS),
  });
  await assert.rejects(
    evaluateCurrentLiveDecision(fixture.liveInputs, {
      clock,
      currentStateReader: reader(atomicEvidence({
        current_live_state_snapshot_receipt: substitutedFinalActivationSnapshot,
        current_live_authorization_status_receipt: substitutedFinalActivationAuth,
        current_live_subject_digest: substitutedFinalActivationSubject,
        final_activation_validation_receipt: substitutedFinalActivation,
      })),
      allowTestClock: true,
    }),
    (error) => error instanceof Sector14Error && error.code === 'CURRENT_LIVE_FINAL_ACTIVATION',
    'an authenticated snapshot cannot substitute a validation receipt from another enforcement lineage',
  );
});

test('current LIVE selects the newest typed source and never reuses older green finality as present green', async () => {
  const fixture = buildFixture();
  const clock = {
    provider: 'INJECTED_TEST_ONLY',
    readCurrentObservation: async () => ({
      source: 'INJECTED_TEST_ONLY', boot_session_id: BOOT, continuous_ns: String(fixture.snapshotNs),
      utc: utc(fixture.snapshotNs - BASE_NS), host_binding_digest: digestCanonical(fixture.hostBindingDocument),
    }),
  };
  const readerFor = (snapshot, auth, source, health = fixture.runtimeHealthObservation, aggregateAdmission = fixture.currentAggregateAdmissionRecord) => ({
    authority: 'MINI/G0', scope: 'CURRENT_LIVE_READ_ONLY', atomicLatestRead: true,
    sqliteConnectionGuards: { foreignKeys: true, recursiveTriggers: true, journalMode: 'wal', synchronous: 'FULL', synchronousValue: 2, busyTimeoutMs: 5000, verifiedEveryTransaction: true },
    transactionMode: 'BEGIN_IMMEDIATE', readAtomicCurrentLiveEvidence: async () => ({
      current_live_state_snapshot_receipt: snapshot, current_live_authorization_status_receipt: auth,
      current_binding: fixture.currentBinding, current_authorization_state_events: fixture.latestAuthorizationStateEvents,
      latest_local_source: source, historical_finality: fixture.historicalFinality,
      runtime_health_observation: health, current_aggregate_admission_record: aggregateAdmission, current_live_subject_digest: digestCanonical(snapshot),
      final_activation_record: fixture.liveInputs.finalActivationRecord,
      final_activation_validation_receipt: fixture.liveInputs.finalActivationValidationReceipt,
      final_activation_registration_receipt: fixture.liveInputs.finalActivationRegistrationReceipt,
      final_activation_registration_authorization_status_receipt: fixture.liveInputs.finalActivationRegistrationAuthorizationStatusReceipt,
      final_activation_registration_authorization_state_events: fixture.liveInputs.finalActivationRegistrationAuthorizationStateEvents,
      final_activation_registration_authorization_ledger_event: fixture.liveInputs.finalActivationRegistrationAuthorizationLedgerEvent,
      final_activation_registration_authorization_ledger_predecessor: fixture.liveInputs.finalActivationRegistrationAuthorizationLedgerPredecessor,
      final_activation_registration_predecessor_binding: fixture.liveInputs.finalActivationRegistrationPredecessorBinding,
    }),
  });
  for (const [kind, state] of [
    ['ADMITTED_NON_GREEN_TRIAD', 'LOCAL_TRIAD_ADMITTED_NOT_PUBLIC'],
    ['ADMITTED_GREEN_TRIAD_BLOCKED', 'LOCAL_TRIAD_GREEN_PREDECESSOR_FINALITY_BLOCKED'],
    ['AGGREGATE_GAP', 'LOCAL_TRIAD_RED_GAP'],
  ]) {
    const source = { kind, state, digest: hex(`latest-${kind}`), event_sequence: '100', event_digest: hex(`latest-${kind}-event`) };
    const snapshot = resign(fixture.currentLiveStateSnapshotReceipt, {
      ...fixture.currentLiveStateSnapshotReceipt.payload,
      latest_local_source_kind: source.kind, latest_local_source_digest: source.digest,
      latest_local_source_event_sequence: source.event_sequence, latest_local_source_event_digest: source.event_digest,
      latest_local_state: source.state,
    }, fixture.g0);
    const auth = fixture.status({
      purpose: 'CURRENT_LIVE_QUERY', effectType: 'CURRENT_LIVE_STATE_SNAPSHOT', effectDigest: digestCanonical(snapshot),
      checkedNs: fixture.snapshotNs, current: fixture.currentBinding, checkedUtc: utc(fixture.snapshotNs - BASE_NS),
    });
    const decision = await evaluateCurrentLiveDecision(fixture.liveInputs, {
      clock, currentStateReader: readerFor(snapshot, auth, source, fixture.runtimeHealthObservation, null), allowTestClock: true,
    });
    assert.equal(decision.result, 'CURRENT_LIVE_RED');
    assert.ok(decision.reasons.includes(`LATEST_LOCAL_SOURCE_${kind}`));
    assert.equal(decision.slot_admission_clock_receipt_digest, null);
    assert.equal(decision.finality_timing_receipt_digest, null);
  }

  const oldHealth = {
    ...fixture.runtimeHealthObservation,
    observed_boot_session_id: 'previous-boot-session', observed_monotonic_ns: '1', observed_utc: utc(0n),
  };
  const oldHealthSnapshot = resign(fixture.currentLiveStateSnapshotReceipt, {
    ...fixture.currentLiveStateSnapshotReceipt.payload,
    runtime_health_observation_digest: digestCanonical(oldHealth), runtime_health_state: 'UNKNOWN',
  }, fixture.g0);
  const oldHealthAuth = fixture.status({
    purpose: 'CURRENT_LIVE_QUERY', effectType: 'CURRENT_LIVE_STATE_SNAPSHOT', effectDigest: digestCanonical(oldHealthSnapshot),
    checkedNs: fixture.snapshotNs, current: fixture.currentBinding, checkedUtc: utc(fixture.snapshotNs - BASE_NS),
  });
  const oldHealthDecision = await evaluateCurrentLiveDecision(fixture.liveInputs, {
    clock, currentStateReader: readerFor(oldHealthSnapshot, oldHealthAuth, fixture.latestLocalSource, oldHealth), allowTestClock: true,
  });
  assert.equal(oldHealthDecision.result, 'CURRENT_LIVE_RED');
  assert.ok(oldHealthDecision.reasons.includes('CURRENT_RUNTIME_NOT_CONVERGED'));

  const staleSource = { ...fixture.latestLocalSource, digest: hex('replayed-green-source') };
  await assert.rejects(
    evaluateCurrentLiveDecision(fixture.liveInputs, {
      clock,
      currentStateReader: readerFor(fixture.currentLiveStateSnapshotReceipt, fixture.liveInputs.currentLiveAuthorizationStatusReceipt, staleSource),
      allowTestClock: true,
    }),
    (error) => error instanceof Sector14Error && error.code === 'CURRENT_LIVE_SOURCE_SUBSTITUTION',
  );
});

test('current LIVE advances to slot 2 while retaining immutable slot-1 activation eligibility', async () => {
  const g0 = edAuthority();
  const chainPair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const first = buildFixture({ g0, chainPair });
  const second = buildFixture({
    g0,
    chainPair,
    slotId: 'hourly:boot:2',
    sequence: '2',
    slotBaseNs: BASE_NS + HOUR_NS,
    headStart: 20,
  });
  const historicalValidationReceipt = first.liveInputs.finalActivationValidationReceipt;
  const historicalRecord = first.liveInputs.finalActivationRecord;
  const historicalRegistrationReceipt = first.liveInputs.finalActivationRegistrationReceipt;
  const currentSnapshot = resign(second.currentLiveStateSnapshotReceipt, {
    ...second.currentLiveStateSnapshotReceipt.payload,
    final_activation_validation_receipt_digest: digestCanonical(historicalValidationReceipt),
    final_activation_record_digest: digestCanonical(historicalRecord),
    final_activation_registration_receipt_digest: historicalRegistrationReceipt.receipt_digest,
  }, g0);
  const currentSubjectDigest = digestCanonical(currentSnapshot);
  const currentAuthorization = second.status({
    purpose: 'CURRENT_LIVE_QUERY', effectType: 'CURRENT_LIVE_STATE_SNAPSHOT',
    effectDigest: currentSubjectDigest, checkedNs: second.snapshotNs,
    current: second.currentBinding, checkedUtc: utc(second.snapshotNs - BASE_NS),
  });
  const clock = {
    provider: 'INJECTED_TEST_ONLY',
    readCurrentObservation: async () => ({
      source: 'INJECTED_TEST_ONLY', boot_session_id: BOOT,
      continuous_ns: String(second.snapshotNs), utc: utc(second.snapshotNs - BASE_NS),
      host_binding_digest: digestCanonical(second.hostBindingDocument),
    }),
  };
  const currentStateReader = {
    authority: 'MINI/G0', scope: 'CURRENT_LIVE_READ_ONLY', atomicLatestRead: true,
    sqliteConnectionGuards: { foreignKeys: true, recursiveTriggers: true, journalMode: 'wal', synchronous: 'FULL', synchronousValue: 2, busyTimeoutMs: 5000, verifiedEveryTransaction: true },
    transactionMode: 'BEGIN_IMMEDIATE',
    readAtomicCurrentLiveEvidence: async () => ({
      current_live_state_snapshot_receipt: currentSnapshot,
      current_live_authorization_status_receipt: currentAuthorization,
      current_binding: second.currentBinding,
      current_authorization_state_events: second.latestAuthorizationStateEvents,
      latest_local_source: second.liveInputs.latestLocalSource,
      historical_finality: second.liveInputs.historicalFinality,
      runtime_health_observation: second.liveInputs.runtimeHealthObservation,
      current_aggregate_admission_record: second.liveInputs.currentAggregateAdmissionRecord,
      current_live_subject_digest: currentSubjectDigest,
      final_activation_record: historicalRecord,
      final_activation_validation_receipt: historicalValidationReceipt,
      final_activation_registration_receipt: historicalRegistrationReceipt,
      final_activation_registration_authorization_status_receipt: first.liveInputs.finalActivationRegistrationAuthorizationStatusReceipt,
      final_activation_registration_authorization_state_events: first.liveInputs.finalActivationRegistrationAuthorizationStateEvents,
      final_activation_registration_authorization_ledger_event: first.liveInputs.finalActivationRegistrationAuthorizationLedgerEvent,
      final_activation_registration_authorization_ledger_predecessor: first.liveInputs.finalActivationRegistrationAuthorizationLedgerPredecessor,
      final_activation_registration_predecessor_binding: first.liveInputs.finalActivationRegistrationPredecessorBinding,
    }),
  };
  const decision = await evaluateCurrentLiveDecision(second.liveInputs, {
    clock, currentStateReader, allowTestClock: true,
  });
  assert.equal(decision.result, 'CURRENT_LIVE_GREEN');
  assert.equal(decision.latest_sequence, '2');
  assert.equal(
    decision.final_activation_validation_receipt_digest,
    digestCanonical(historicalValidationReceipt),
    'historical activation eligibility remains immutable while latest slot evidence advances',
  );
});

test('final activation cryptographically revalidates slot clock, publication authority, and on-time finality', async () => {
  const g0 = edAuthority();
  const chainPair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const preliminary = buildFixture({ g0, chainPair });
  const preliminaryProof = buildEnforcementProof(preliminary);
  const fixture = buildFixture({
    g0,
    chainPair,
    enforcementAdmissionRecordDigest: digestCanonical(preliminaryProof.record),
  });
  const enforcementAdmissionProof = buildEnforcementProof(fixture);
  assert.equal(digestCanonical(enforcementAdmissionProof.record), digestCanonical(preliminaryProof.record));
  const evidence = buildFinalActivationEvidence(fixture, enforcementAdmissionProof);
  const validationNs = BASE_NS + 120_000_000_000n;
  const authorizeFinalRecord = (record) => fixture.status({
    purpose: 'FINAL_ACTIVATION', effectType: 'FINAL_ACTIVATION_RECORD',
    effectDigest: digestCanonical(record), checkedNs: validationNs,
    current: fixture.currentBinding, checkedUtc: utc(120_000_000_000n),
  });
  const finalActivationAuthorizationStatusReceipt = authorizeFinalRecord(evidence.record);
  const policyCandidateDocument = { ...fixture.policy, policy_status: 'CONSTITUTIONAL_POLICY_CANDIDATE_NOT_ACTIVE' };
  const options = {
    policyCandidateDocument, policyDocument: fixture.policy,
    hostBindingDocument: fixture.hostBindingDocument, runtimeDocument: fixture.runtimeDocument,
    enforcementAdmissionProof, currentBinding: fixture.currentBinding,
    firstLiveSlotRecord: evidence.firstLiveSlotRecord,
    finalizedAggregate: fixture.finalizedAggregate,
    aggregateAdmissionProof: fixture.liveInputs.aggregateAdmissionProof,
    g0SlotAdmissionReceipt: evidence.g0SlotAdmissionReceipt,
    chainFinalRegistrationReceipt: evidence.chainFinalRegistrationReceipt,
    packageManifestDigest: fixture.hostBindingDocument.package_manifest_digest_sha256,
    aenMigrationDigest: hex('aen-migration'),
    finalActivationSchemaDigest: fixture.hostBindingDocument.components.final_activation_schema_digest_sha256,
    nowUtc: utc(120_000_000_000n),
    validationBootSessionId: BOOT,
    validationMonotonicNs: String(validationNs),
    finalActivationAuthorizationStatusReceipt,
    finalActivationBinding: fixture.currentBinding,
    finalActivationAuthorizationStateEvents: fixture.latestAuthorizationStateEvents,
    slotAdmissionClockReceipt: fixture.slotAdmissionClockReceipt,
    slotCommitAuthorizationStatusReceipt: fixture.liveInputs.slotCommitAuthorizationStatusReceipt,
    slotCommitBinding: fixture.liveInputs.slotCommitBinding,
    slotCommitAuthorizationStateEvents: fixture.latestAuthorizationStateEvents,
    publicationAuthorizationStatusReceipt: fixture.liveInputs.publicationAuthorizationStatusReceipt,
    publicationBinding: fixture.liveInputs.publicationBinding,
    publicationAuthorizationStateEvents: fixture.latestAuthorizationStateEvents,
    finalityTimingReceipt: fixture.finalityTimingReceipt,
    sector12_5FullReceipt: fixture.sector12_5FullReceipt,
  };
  const graph = await compileSchemaGraph(new URL('../', import.meta.url).pathname);
  assert.deepEqual(validateSchemaInstance(graph, 'final-activation-record.schema.json', evidence.record), []);
  const receipt = validateFinalActivationRecord(evidence.record, options);
  assert.equal(receipt.state, 'FINAL_ACTIVATION_VALIDATED_READY_FOR_DISTINCT_G0_REGISTRATION');
  assert.deepEqual(validateSchemaInstance(graph, 'final-activation-validation-receipt.schema.json', receipt), []);
  assert.equal(receipt.slot_admission_clock_receipt_digest, digestCanonical(fixture.slotAdmissionClockReceipt));
  assert.equal(receipt.finality_timing_receipt_digest, digestCanonical(fixture.finalityTimingReceipt));
  assert.equal(receipt.final_activation_authorization_status_receipt_digest, digestCanonical(finalActivationAuthorizationStatusReceipt));
  assert.equal(receipt.validated_boot_session_id, BOOT);
  assert.equal(receipt.validated_monotonic_ns, String(validationNs));
  const registrationBinding = fixture.currentBinding;
  const registrationAuthorizationStatusReceipt = fixture.status({
    purpose: 'FINAL_ACTIVATION', effectType: 'FINAL_ACTIVATION_RECORD',
    effectDigest: digestCanonical(evidence.record), checkedNs: validationNs + 1_000_000_000n,
    current: registrationBinding, checkedUtc: utc(121_000_000_000n),
  });
  const registrationAuthorizationLedgerPredecessor = {
    event_sequence: '1000', event_hash: hex('registration-local-ledger-predecessor'),
  };
  const registrationAuthorizationLedgerEvent = {
    event_id: 'aen:event:final-activation-registration-auth:1',
    event_hash: hex('final-activation-registration-auth-event'),
    event_sequence: String(BigInt(registrationAuthorizationLedgerPredecessor.event_sequence) + 1n),
    event_type: 'SECTOR14_AUTHORIZATION_STATUS_ADMITTED',
    subject_type: 'SECTOR14_AUTHORIZATION_STATUS',
    subject_id: digestCanonical(evidence.record),
    payload_digest: digestCanonical(registrationAuthorizationStatusReceipt),
    previous_event_sequence: registrationAuthorizationLedgerPredecessor.event_sequence,
    previous_event_digest: registrationAuthorizationLedgerPredecessor.event_hash,
  };
  const registrationBody = {
    schema: 'agng.sector14.final-activation-registration-receipt.v1',
    authority: 'MINI/G0', scope: 'FINAL_ACTIVATION_REGISTRATION_ATOMIC',
    state: 'FINAL_ACTIVATION_REGISTERED', transaction_mode: 'BEGIN_IMMEDIATE',
    clock_guard_functions: [
      'sector14_registration_clock_boot_session_id',
      'sector14_registration_clock_continuous_ns',
      'sector14_registration_clock_utc',
    ],
    authorization_and_clock_sampled_inside_transaction: true,
    final_activation_digest: digestCanonical(evidence.record),
    validation_receipt_digest: digestCanonical(receipt),
    registration_authorization_status_receipt_digest: digestCanonical(registrationAuthorizationStatusReceipt),
    binding_id: fixture.hostBindingDocument.binding_id,
    host_binding_digest: digestCanonical(fixture.hostBindingDocument),
    registration_observed_boot_session_id: BOOT,
    registration_observed_monotonic_ns: String(validationNs + 1_000_000_000n),
    registration_observed_utc: utc(121_000_000_000n),
    registration_authorization_predecessor_event_sequence: registrationAuthorizationLedgerEvent.event_sequence,
    registration_authorization_predecessor_event_digest: registrationAuthorizationLedgerEvent.event_hash,
    activation_ledger_event_id: 'aen:event:sector14-live:1',
    activation_ledger_event_sequence: String(BigInt(registrationAuthorizationLedgerEvent.event_sequence) + 1n),
    activation_ledger_event_hash: hex('sector14-live-event'),
    post_activation_ledger_event_head_sequence: String(BigInt(registrationAuthorizationLedgerEvent.event_sequence) + 1n),
    post_activation_ledger_event_head_digest: hex('sector14-live-event'),
    g0_transaction_id: 'g0:transaction:final-activation:1',
  };
  const registrationReceipt = { ...registrationBody, receipt_digest: digestCanonical(registrationBody) };
  assert.equal(validateFinalActivationRegistrationReceipt(registrationReceipt, {
    record: evidence.record,
    validationReceipt: receipt,
    hostBindingDocument: fixture.hostBindingDocument,
    registrationAuthorizationStatusReceipt,
    registrationAuthorizationBinding: registrationBinding,
    registrationAuthorizationStateEvents: fixture.latestAuthorizationStateEvents,
    registrationAuthorizationLedgerEvent,
    registrationAuthorizationLedgerPredecessor,
    runtimeDocument: fixture.runtimeDocument,
    expectedEnforcementAdmissionRecordDigest: fixture.liveInputs.enforcementAdmissionRecordDigest,
  }).state, 'FINAL_ACTIVATION_REGISTERED');
  assert.deepEqual(validateSchemaInstance(graph, 'final-activation-registration-receipt.schema.json', registrationReceipt), []);
  const replayedValidationAuthBody = {
    ...registrationBody,
    registration_authorization_status_receipt_digest: receipt.final_activation_authorization_status_receipt_digest,
  };
  expectCode(() => validateFinalActivationRegistrationReceipt({
    ...replayedValidationAuthBody,
    receipt_digest: digestCanonical(replayedValidationAuthBody),
  }, {
    record: evidence.record,
    validationReceipt: receipt,
    hostBindingDocument: fixture.hostBindingDocument,
    registrationAuthorizationStatusReceipt,
    registrationAuthorizationBinding: registrationBinding,
    registrationAuthorizationStateEvents: fixture.latestAuthorizationStateEvents,
    registrationAuthorizationLedgerEvent,
    registrationAuthorizationLedgerPredecessor,
    runtimeDocument: fixture.runtimeDocument,
    expectedEnforcementAdmissionRecordDigest: fixture.liveInputs.enforcementAdmissionRecordDigest,
  }), 'FINAL_ACTIVATION_REGISTRATION_RECEIPT_JOIN');
  const preinsertedLiveEventBody = {
    ...registrationBody,
    activation_ledger_event_sequence: String(BigInt(registrationAuthorizationLedgerEvent.event_sequence) + 2n),
    post_activation_ledger_event_head_sequence: String(BigInt(registrationAuthorizationLedgerEvent.event_sequence) + 2n),
  };
  expectCode(() => validateFinalActivationRegistrationReceipt({
    ...preinsertedLiveEventBody,
    receipt_digest: digestCanonical(preinsertedLiveEventBody),
  }, {
    record: evidence.record, validationReceipt: receipt, hostBindingDocument: fixture.hostBindingDocument,
    registrationAuthorizationStatusReceipt, registrationAuthorizationBinding: registrationBinding,
    registrationAuthorizationStateEvents: fixture.latestAuthorizationStateEvents,
    registrationAuthorizationLedgerEvent, runtimeDocument: fixture.runtimeDocument,
    registrationAuthorizationLedgerPredecessor,
    expectedEnforcementAdmissionRecordDigest: fixture.liveInputs.enforcementAdmissionRecordDigest,
  }), 'FINAL_ACTIVATION_REGISTRATION_LEDGER_ORDER');
  const interposedEventBody = {
    ...registrationBody,
    post_activation_ledger_event_head_sequence: String(BigInt(registrationAuthorizationLedgerEvent.event_sequence) + 2n),
  };
  expectCode(() => validateFinalActivationRegistrationReceipt({
    ...interposedEventBody,
    receipt_digest: digestCanonical(interposedEventBody),
  }, {
    record: evidence.record, validationReceipt: receipt, hostBindingDocument: fixture.hostBindingDocument,
    registrationAuthorizationStatusReceipt, registrationAuthorizationBinding: registrationBinding,
    registrationAuthorizationStateEvents: fixture.latestAuthorizationStateEvents,
    registrationAuthorizationLedgerEvent, runtimeDocument: fixture.runtimeDocument,
    registrationAuthorizationLedgerPredecessor,
    expectedEnforcementAdmissionRecordDigest: fixture.liveInputs.enforcementAdmissionRecordDigest,
  }), 'FINAL_ACTIVATION_REGISTRATION_LEDGER_ORDER');
  expectCode(() => validateFinalActivationRegistrationReceipt(registrationReceipt, {
    record: evidence.record, validationReceipt: receipt, hostBindingDocument: fixture.hostBindingDocument,
    registrationAuthorizationStatusReceipt, registrationAuthorizationBinding: registrationBinding,
    registrationAuthorizationStateEvents: fixture.latestAuthorizationStateEvents,
    registrationAuthorizationLedgerEvent: { ...registrationAuthorizationLedgerEvent, event_hash: hex('substituted-registration-authorization-event') },
    registrationAuthorizationLedgerPredecessor,
    runtimeDocument: fixture.runtimeDocument,
    expectedEnforcementAdmissionRecordDigest: fixture.liveInputs.enforcementAdmissionRecordDigest,
  }), 'FINAL_ACTIVATION_REGISTRATION_AUTHORIZATION_JOIN');
  expectCode(() => validateFinalActivationRegistrationReceipt(registrationReceipt, {
    record: evidence.record, validationReceipt: receipt, hostBindingDocument: fixture.hostBindingDocument,
    registrationAuthorizationStatusReceipt, registrationAuthorizationBinding: registrationBinding,
    registrationAuthorizationStateEvents: fixture.latestAuthorizationStateEvents,
    registrationAuthorizationLedgerEvent: { ...registrationAuthorizationLedgerEvent, subject_id: hex('substituted-final-activation-subject') },
    registrationAuthorizationLedgerPredecessor,
    runtimeDocument: fixture.runtimeDocument,
    expectedEnforcementAdmissionRecordDigest: fixture.liveInputs.enforcementAdmissionRecordDigest,
  }), 'FINAL_ACTIVATION_REGISTRATION_AUTHORIZATION_JOIN');
  expectCode(() => validateFinalActivationRegistrationReceipt(registrationReceipt, {
    record: evidence.record, validationReceipt: receipt, hostBindingDocument: fixture.hostBindingDocument,
    registrationAuthorizationStatusReceipt, registrationAuthorizationBinding: registrationBinding,
    registrationAuthorizationStateEvents: fixture.latestAuthorizationStateEvents,
    registrationAuthorizationLedgerEvent: { ...registrationAuthorizationLedgerEvent, previous_event_digest: hex('interposed-before-status-event') },
    registrationAuthorizationLedgerPredecessor,
    runtimeDocument: fixture.runtimeDocument,
    expectedEnforcementAdmissionRecordDigest: fixture.liveInputs.enforcementAdmissionRecordDigest,
  }), 'FINAL_ACTIVATION_REGISTRATION_AUTHORIZATION_JOIN');
  const timingSubstitution = structuredClone(evidence.record);
  timingSubstitution.first_final_commitment.finality_timing_receipt_digest_sha256 = hex('substituted-finality-timing');
  expectCode(() => validateFinalActivationRecord(timingSubstitution, {
    ...options,
    finalActivationAuthorizationStatusReceipt: authorizeFinalRecord(timingSubstitution),
  }), 'FINAL_ACTIVATION_JOIN');
  const slotSubstitution = structuredClone(evidence.record);
  slotSubstitution.first_live_slot.slot_admission_clock_receipt_digest_sha256 = hex('substituted-slot-clock');
  expectCode(() => validateFinalActivationRecord(slotSubstitution, {
    ...options,
    finalActivationAuthorizationStatusReceipt: authorizeFinalRecord(slotSubstitution),
  }), 'FINAL_ACTIVATION_JOIN');
  expectCode(() => validateFinalActivationRecord(evidence.record, {
    ...options,
    finalActivationAuthorizationStatusReceipt: fixture.liveInputs.slotCommitAuthorizationStatusReceipt,
  }), 'AUTHORIZATION_STATUS_BINDING');
});

test('signed liveness receipt families conform to the offline schema graph', async () => {
  const fixture = buildFixture();
  const graph = await compileSchemaGraph(new URL('../', import.meta.url).pathname);
  for (const [schema, value] of [
    ['authorization-status-receipt.schema.json', fixture.liveInputs.currentLiveAuthorizationStatusReceipt],
    ['slot-admission-clock-receipt.schema.json', fixture.slotAdmissionClockReceipt],
    ['finality-timing-receipt.schema.json', fixture.finalityTimingReceipt],
    ['current-live-state-snapshot-receipt.schema.json', fixture.currentLiveStateSnapshotReceipt],
    ['final-activation-validation-receipt.schema.json', fixture.liveInputs.finalActivationValidationReceipt],
  ]) {
    assert.deepEqual(validateSchemaInstance(graph, schema, value), [], schema);
  }
});

test('measured CLI exposes no caller-selected current-LIVE or final-activation evidence bundle', () => {
  const source = readFileSync(new URL('../src/cli.mjs', import.meta.url), 'utf8');
  assert.match(source, /validate-final-activation/u);
  assert.match(source, /loadCompleteValidationEvidence\(\{ recordDigest, observation \}\)/u);
  assert.match(source, /sampleBoundCurrentObservation\(adapters\)/u);
  assert.match(source, /validationMonotonicNs: observation\.continuous_ns/u);
  assert.match(source, /register-final-activation/u);
  assert.match(source, /finalActivationRegistrationAuthority/u);
  assert.match(source, /samplesClockAndAuthorizationInsideTransaction !== true/u);
  assert.match(source, /registerValidatedFinalActivation\(\{ record, validationReceipt \}\)/u);
  assert.doesNotMatch(source, /registration_observed_(?:boot_session_id|monotonic_ns|utc).*options/iu);
  assert.match(source, /loadCurrentLiveHistoricalEvidence\(\)/u);
  assert.match(source, /currentStateReader: adapters\.currentStateReader/u);
  assert.match(source, /currentLiveDecisionStore/u);
  assert.match(source, /commitCurrentLiveDecision\(\{ decision \}\)/u);
  assert.match(source, /recordsRedWithoutActiveAuthorization !== true/u);
  assert.match(source, /samplesAdmissionClockInsideAtomicCommit !== true/u);
  assert.doesNotMatch(source, /evidence[_-]bundle/iu);
});
