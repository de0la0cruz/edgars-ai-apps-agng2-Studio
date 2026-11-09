import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { generateKeyPairSync, sign } from 'node:crypto';
import {
  DEFAULT_POLICY,
  canonicalLine,
  ENFORCEMENT_GATE_KEYS,
  AbsoluteMonotonicSlotSource,
  MemoryCoordinatorStore,
  Sector14Coordinator,
  Sector14Error,
  Sector14Watchdog,
  admitAttestation,
  createMockTestKeyPair,
  createAggregatePublicCommitment,
  createPublicCommitment,
  deriveRuntimeBindingDigest,
  digestCanonical,
  sha256Hex,
  initialState,
  mockNativeSigner,
  runPrecheck,
  validateCurrentBindingAgainstRuntime,
  validateDurableSlotDirective,
  validateEnforcementAdmissionProof,
  validateRuntimeConfig,
  verifyEnvelopeCryptography,
  finalizeAggregate,
  validateFinalActivationRecord,
  validateAdoptedPolicy,
  validateSector14Policy,
  validateSlotExecutionBindingReceipt,
  validateStaleSlotDirectiveGapClosure,
  assertAdapterSourcePolicy,
  loadTrustedAdapterModule,
} from '../src/index.mjs';
import { compileSchemaGraph, validateSchemaGraphAndFixtures, validateSchemaInstance } from '../scripts/package-lib.mjs';
import { BASE_NS, HOUR_NS, hex, makeEnvelope, makeEvidence, testVerifierOptions } from './helpers.mjs';

function expectCode(fn, code) {
  assert.throws(fn, (error) => error instanceof Sector14Error && error.code === code);
}

function edAuthority() {
  const pair = generateKeyPairSync('ed25519');
  const pem = Buffer.from(pair.publicKey.export({ format: 'pem', type: 'spki' }));
  return { ...pair, pem, fingerprint: sha256Hex(pem) };
}

function p256Authority() {
  const pair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const der = Buffer.from(pair.publicKey.export({ format: 'der', type: 'spki' }));
  return { ...pair, der, fingerprint: sha256Hex(der) };
}

function signedEdWrapper(schema, payload, authority) {
  return {
    schema, payload,
    signer: {
      algorithm: 'ED25519', public_key_pem_base64: authority.pem.toString('base64'),
      public_key_fingerprint_sha256: authority.fingerprint,
    },
    signature: {
      state: 'SIGNED', canonicalization: 'AGNG_SORTED_JSON_UTF8_LF_V1',
      signed_payload_digest: digestCanonical(payload),
      value_base64: sign(null, Buffer.from(canonicalLine(payload)), authority.privateKey).toString('base64'),
    },
  };
}

function signedExecutionBinding(payload, authority) {
  return signedEdWrapper('agng.sector14.slot-execution-binding-receipt.v1', payload, authority);
}

function slotIdFor(binding, index) {
  return `hourly:${digestCanonical(binding.cadence_boot_session_id).slice(0, 24)}:${index}`;
}

function makeDurableDirective({ binding, index, deadline, scope }) {
  const body = {
    schema: 'agng.sector14.durable-slot-directive.v1', authority: 'MINI/G0',
    store_scope: scope, durability: 'G0_ATOMIC_DURABLE_SLOT_DIRECTIVE',
    directive_status: 'PENDING', slot_id: slotIdFor(binding, index), host_id: binding.host_id,
    boot_session_id: binding.cadence_boot_session_id, cadence_index: String(index),
    deadline_monotonic_ns: String(deadline), binding,
  };
  return { ...body, directive_digest: digestCanonical(body) };
}

function directiveAdmissionReceipt(directive) {
  const predecessor = BigInt(directive.binding.aen_event_head_sequence);
  const advancement = predecessor + 1n;
  const admission = advancement + 1n;
  const advancementHash = hex(`directive-advancement:${directive.directive_digest}`);
  const admissionHash = hex(`directive-admission:${directive.directive_digest}`);
  return {
    schema: 'agng.sector14.durable-slot-directive-admission-receipt.v1',
    protocol: 'AGNG-SECTOR14-DURABLE-SLOT-DIRECTIVE-ADMISSION/1.0',
    state: 'DURABLE_SLOT_DIRECTIVE_ADMITTED_CURRENT',
    directive_digest: directive.directive_digest,
    predecessor_aen_event_head_sequence: directive.binding.aen_event_head_sequence,
    predecessor_aen_event_head_digest: directive.binding.aen_event_head_digest,
    advancement_event_id: `slot-directive-advancement:${directive.directive_digest}`,
    advancement_event_sequence: String(advancement), advancement_event_hash: advancementHash,
    admission_event_id: `slot-directive-admission:${directive.directive_digest}`,
    admission_event_sequence: String(admission), admission_event_hash: admissionHash,
    post_admission_aen_event_head_sequence: String(admission),
    post_admission_aen_event_head_digest: admissionHash,
    g0_writer_binding_digest: directive.binding.g0_writer_binding_digest,
  };
}

function executionBindingArtifacts({
  directive, runtime, authority, observedNs, currentHeadSequence,
  currentHeight = directive.binding.finalized_height,
  currentBlockHash = directive.binding.finalized_block_hash,
  sector12_5BindingDigest, adoptedAnchor, provenanceKind = 'ADOPTED_ANCHOR_BOOTSTRAP',
}) {
  const admission = directiveAdmissionReceipt(directive);
  const anchorDigest = digestCanonical(adoptedAnchor);
  let finalityProvenance;
  let provenanceEvidence;
  if (provenanceKind === 'ADOPTED_ANCHOR_BOOTSTRAP') {
    const anchorValidation = {
      schema: 'agng.sector14.predecessor-anchor-validation-admission.v1',
      state: 'ADOPTED_PREDECESSOR_ANCHOR_CRYPTOGRAPHICALLY_VALIDATED', anchor_digest: anchorDigest,
      host_binding_digest: adoptedAnchor.host_binding_digest,
      enforcement_admission_record_digest: adoptedAnchor.enforcement_admission_record_digest,
      chain_id: adoptedAnchor.chain_id, trusted_height: adoptedAnchor.trusted_height,
      trusted_header_hash: adoptedAnchor.trusted_header_hash,
      trusted_validator_set_hash: adoptedAnchor.trusted_validator_set_hash,
      trusted_app_hash: adoptedAnchor.trusted_app_hash,
      light_client_configuration_digest: adoptedAnchor.light_client_configuration_digest,
      sector12_5_binding_digest: adoptedAnchor.sector12_5_binding_digest,
      finality_adapter_executable_digest: TEST_FINALITY_ADAPTER_EXECUTABLE,
      finality_adapter_configuration_digest: TEST_FINALITY_ADAPTER_CONFIGURATION,
      verification_key_fingerprint: TEST_FINALITY_VERIFICATION_KEY,
    };
    const anchorAdoption = {
      schema: 'agng.sector14.predecessor-anchor-adoption.v1',
      state: 'ADOPTED_PREDECESSOR_ANCHOR_CURRENT', anchor_digest: anchorDigest,
      validation_admission_digest: digestCanonical(anchorValidation), binding_id: TEST_HOST_BINDING_ID,
      host_binding_digest: adoptedAnchor.host_binding_digest,
      enforcement_admission_record_digest: adoptedAnchor.enforcement_admission_record_digest,
    };
    finalityProvenance = {
      kind: provenanceKind, adopted_predecessor_anchor_digest: anchorDigest,
      predecessor_anchor_validation_admission_digest: digestCanonical(anchorValidation),
      predecessor_anchor_adoption_event_digest: digestCanonical(anchorAdoption),
      no_eligible_sector14_validated_finality_exists: true,
    };
    provenanceEvidence = {
      kind: provenanceKind, adopted_predecessor_anchor: adoptedAnchor,
      predecessor_anchor_validation_admission: anchorValidation,
      predecessor_anchor_adoption: anchorAdoption,
    };
  } else {
    const aggregateBody = {
      schema: 'agng.sector14.aggregate-public-commitment.v1',
      assurance_profile: 'HOST_ASSISTED_HARDWARE_BACKED_ATTESTATION_NOT_CONFIDENTIAL_TEE',
      slot_id: `finalized-predecessor:${currentHeight}`, sequence: String(currentHeight),
      boot_session_digest: hex(`boot:${currentHeight}`), signer_key_fingerprint: directive.binding.signer_key_fingerprint,
      host_binding_digest: directive.binding.host_binding_digest, aen_epoch_id: directive.binding.aen_epoch_id,
      aen_fence: directive.binding.aen_fence, aen_event_head_sequence: directive.binding.aen_event_head_sequence,
      aen_event_head_digest: directive.binding.aen_event_head_digest, policy_digest: directive.binding.policy_digest,
      evidence_manifest_digest: hex(`evidence:${currentHeight}`),
      predecessor_chain_anchor: {
        state: 'PREDECESSOR_CHAIN_FINAL_GREEN', chain_id: directive.binding.chain_id,
        height: directive.binding.finalized_height, block_hash: directive.binding.finalized_block_hash,
      },
      chain_state: 'CHAIN_PENDING',
      root_commitment_digests: ['A0', 'C0', 'G0'].map((root) => ({
        root_id: root, commitment_digest: hex(`root:${root}:${currentHeight}`), local_state: 'LOCAL_HW_GREEN',
      })),
      aggregate_state: 'AEN_HOURLY_ATTESTATION_LOCAL_GREEN_CHAIN_PENDING',
    };
    const aggregate = { ...aggregateBody, aggregate_commitment_digest: digestCanonical(aggregateBody) };
    const full = {
      schemaVersion: '1.0', documentClass: 'SECTOR12_5_CHAIN_FINALITY_RECEIPT',
      protocol: 'AGNG-SECTOR12.5-AIR-AEN-PUBLICATION-RING/1.0.0',
      finalityId: `finality-${currentHeight}`, attemptId: `attempt-${currentHeight}`,
      releaseSha256: hex(`release:${currentHeight}`), txHash: hex(`tx:${currentHeight}`).toUpperCase(),
      chainId: directive.binding.chain_id, observedAtUtc: '2026-08-30T16:59:00.000Z',
      commit: {}, stateReadback: {}, lightClient: {}, nextHeader: {}, closure: {}, authorityAssertions: {},
    };
    const projection = {
      schema: 'agng.sector14.aggregate-chain-finality-receipt.v1',
      aggregate_commitment_digest: aggregate.aggregate_commitment_digest, status: 'CHAIN_FINAL_GREEN',
      chain_id: directive.binding.chain_id, height: String(currentHeight), block_hash: currentBlockHash,
      app_hash: hex(`app:${currentHeight}`), tx_hash: full.txHash.toLowerCase(), committed_code: 0,
      application_readback_verified: true, header_app_hash_verified: true,
      sector12_5_observed_at_utc: full.observedAtUtc, sector12_5_binding_digest: sector12_5BindingDigest,
      sector12_5_full_finality_receipt_digest: digestCanonical(full),
      sector12_5_validation_bundle_digest: hex(`validation-bundle:${currentHeight}`),
      sector12_5_release_digest: full.releaseSha256, sector12_5_attempt_digest: hex(`attempt-digest:${currentHeight}`),
    };
    const validationPayload = {
      protocol: 'AGNG-SECTOR12.5-FINALITY-VALIDATION/1.0', state: 'VALIDATED_CHAIN_FINAL_GREEN',
      aggregate_commitment_digest: aggregate.aggregate_commitment_digest,
      finality_projection_digest: digestCanonical(projection),
      sector12_5_binding_digest: sector12_5BindingDigest,
      sector12_5_full_finality_receipt_digest: digestCanonical(full),
      sector12_5_validation_bundle_digest: projection.sector12_5_validation_bundle_digest,
      validator_implementation_digest: TEST_FINALITY_ADAPTER_EXECUTABLE,
      validator_configuration_digest: TEST_FINALITY_ADAPTER_CONFIGURATION,
    };
    const signedValidation = {
      schema: 'agng.sector12_5.signed-finality-validation.v1', payload: validationPayload,
      signer: {
        algorithm: 'ECDSA_P256_SHA256_DER',
        public_key_spki_der_base64: TEST_FINALITY_AUTHORITY.der.toString('base64'),
        public_key_fingerprint_sha256: TEST_FINALITY_VERIFICATION_KEY,
      },
      signature: {
        state: 'SIGNED', canonicalization: 'AGNG_SORTED_JSON_UTF8_LF_V1',
        signed_payload_digest: digestCanonical(validationPayload),
        value_base64: sign('sha256', Buffer.from(canonicalLine(validationPayload)), TEST_FINALITY_AUTHORITY.privateKey).toString('base64'),
      },
    };
    const aggregateAdmissionPayload = {
      protocol: 'AGNG-SECTOR14-G0-AGGREGATE-ADMISSION/1.0', state: 'G0_AGGREGATE_ADMITTED',
      aggregate_commitment_digest: aggregate.aggregate_commitment_digest,
      host_binding_digest: aggregate.host_binding_digest, slot_id: aggregate.slot_id,
      sequence: aggregate.sequence, root_commitment_digests: aggregate.root_commitment_digests,
      aen_epoch_id: aggregate.aen_epoch_id, aen_fence: aggregate.aen_fence,
      aen_event_head_sequence: aggregate.aen_event_head_sequence,
      aen_event_head_digest: aggregate.aen_event_head_digest,
      aen_admission_event_digest: hex(`aggregate-admission-event:${currentHeight}`),
      g0_writer_binding_digest: directive.binding.g0_writer_binding_digest,
      admission_receipt_digest: hex(`aggregate-admission-receipt:${currentHeight}`),
    };
    const aggregateAdmissionProof = signedEdWrapper(
      'agng.sector14.g0-aggregate-admission-proof.v1', aggregateAdmissionPayload, authority,
    );
    const finalizedBody = {
      ...aggregate, chain_state: 'CHAIN_FINAL_GREEN', aggregate_state: 'AEN_HOURLY_ATTESTATION_GREEN',
      current_slot_finality: projection, sector12_5_validation: signedValidation,
      g0_aggregate_admission_proof: aggregateAdmissionProof,
      g0_aggregate_admission_proof_digest: digestCanonical(aggregateAdmissionProof),
    };
    const finalized = { ...finalizedBody, finalized_aggregate_digest: digestCanonical(finalizedBody) };
    const validationAdmission = {
      schema: 'agng.sector14.sector12_5-finality-validation-admission.v1',
      finality_receipt_digest: digestCanonical(projection),
      full_sector12_5_receipt_digest: digestCanonical(full), commitment_digest: aggregate.aggregate_commitment_digest,
      sector12_5_binding_digest: sector12_5BindingDigest,
      signed_validation_wrapper_digest: digestCanonical(signedValidation), validation_receipt_digest: hex(`validation-receipt:${currentHeight}`),
      finalized_aggregate_digest: finalized.finalized_aggregate_digest,
      finality_adapter_executable_digest: TEST_FINALITY_ADAPTER_EXECUTABLE,
      finality_adapter_configuration_digest: TEST_FINALITY_ADAPTER_CONFIGURATION,
      verification_key_fingerprint: TEST_FINALITY_VERIFICATION_KEY,
      state: 'SECTOR12_5_FINALITY_CRYPTOGRAPHICALLY_VALIDATED',
    };
    finalityProvenance = {
      kind: provenanceKind, aggregate_commitment_digest: aggregate.aggregate_commitment_digest,
      finalized_aggregate_digest: finalized.finalized_aggregate_digest,
      finality_projection_digest: digestCanonical(projection),
      sector12_5_full_finality_receipt_digest: digestCanonical(full),
      signed_validation_wrapper_digest: digestCanonical(signedValidation),
      finality_validation_admission_digest: digestCanonical(validationAdmission),
    };
    provenanceEvidence = {
      kind: provenanceKind, aggregate_commitment: aggregate, finalized_aggregate: finalized,
      finality_projection: projection, sector12_5_full_finality_receipt: full,
      signed_validation_wrapper: signedValidation, finality_validation_admission: validationAdmission,
    };
  }
  const sourceDigest = provenanceKind === 'ADOPTED_ANCHOR_BOOTSTRAP'
    ? finalityProvenance.adopted_predecessor_anchor_digest
    : finalityProvenance.finality_validation_admission_digest;
  const ancestry = {
    schema: 'agng.sector14.finality-ancestry-validation-admission.v1', state: 'FINALITY_ANCESTRY_VALIDATED',
    directive_digest: directive.directive_digest, binding_id: TEST_HOST_BINDING_ID,
    source_kind: provenanceKind, source_digest: sourceDigest,
    floor_chain_id: directive.binding.chain_id, floor_height: directive.binding.finalized_height,
    floor_block_hash: directive.binding.finalized_block_hash, selected_chain_id: directive.binding.chain_id,
    selected_height: String(currentHeight), selected_block_hash: currentBlockHash,
    sector12_5_binding_digest: sector12_5BindingDigest,
    finality_adapter_executable_digest: TEST_FINALITY_ADAPTER_EXECUTABLE,
  };
  provenanceEvidence.finality_ancestry_validation_admission = ancestry;
  const payload = {
    protocol: 'AGNG-SECTOR14-SLOT-EXECUTION-BINDING/1.0',
    state: 'SLOT_EXECUTION_BINDING_AUTHENTICATED_CURRENT',
    directive_digest: directive.directive_digest,
    host_id: directive.host_id,
    host_binding_digest: directive.binding.host_binding_digest,
    runtime_binding_digest: runtime.runtime_binding_digest,
    policy_digest: directive.binding.policy_digest,
    g0_writer_binding_digest: directive.binding.g0_writer_binding_digest,
    cadence_boot_session_id: directive.boot_session_id,
    cadence_anchor_monotonic_ns: directive.binding.cadence_anchor_monotonic_ns,
    signer_key_fingerprint: directive.binding.signer_key_fingerprint,
    aen_epoch_id: directive.binding.aen_epoch_id,
    aen_fence: directive.binding.aen_fence,
    aen_event_head_sequence: String(currentHeadSequence),
    aen_event_head_digest: String(currentHeadSequence) === admission.post_admission_aen_event_head_sequence
      ? admission.post_admission_aen_event_head_digest
      : hex(`execution-head:${currentHeadSequence}`),
    chain_id: directive.binding.chain_id,
    finalized_height: String(currentHeight), finalized_block_hash: currentBlockHash,
    sector12_5_binding_digest: sector12_5BindingDigest,
    finality_ancestry_validation_admission_digest: digestCanonical(ancestry),
    finality_provenance: finalityProvenance,
    observed_boot_session_id: directive.boot_session_id,
    observed_monotonic_ns: String(observedNs), observed_utc: '2026-08-30T17:00:00.000Z',
    authorization_status_receipt_digest: '0'.repeat(64),
    enforcement_admission_record_digest: hex('shadow-enforcement-record'),
  };
  const slotStartStates = {
    activation: {
      authorization_id: 'activation-test', authorization_digest: hex('activation-authorization'),
      state_event_sequence: '1', state_event_digest: hex('activation-active-event'), state_event_state: 'ACTIVE',
    },
    standing: {
      authorization_id: 'standing-test', authorization_digest: hex('standing-authorization'),
      state_event_sequence: '1', state_event_digest: hex('standing-active-event'), state_event_state: 'ACTIVE',
    },
  };
  const slotStartAuthorizationPayload = {
    protocol: 'AGNG-SECTOR14-AUTHORIZATION-STATUS/1.0', purpose: 'SLOT_START', state: 'AUTHORIZATIONS_ACTIVE',
    binding_id: TEST_HOST_BINDING_ID, host_binding_digest: payload.host_binding_digest,
    policy_digest: payload.policy_digest, runtime_binding_digest: payload.runtime_binding_digest,
    enforcement_admission_record_digest: payload.enforcement_admission_record_digest,
    effect_subject_type: 'DURABLE_SLOT_DIRECTIVE', effect_subject_digest: directive.directive_digest,
    checked_at_utc: payload.observed_utc, checked_boot_session_id: payload.observed_boot_session_id,
    checked_monotonic_ns: payload.observed_monotonic_ns, max_age_ns: '300000000000',
    current_aen_event_head_sequence: payload.aen_event_head_sequence,
    current_aen_event_head_digest: payload.aen_event_head_digest,
    g0_writer_binding_digest: payload.g0_writer_binding_digest,
    activation: {
      ...slotStartStates.activation, scope: 'SECTOR14_LOCAL_TEE_ACTIVATION',
      expires_at_utc: '2026-09-01T00:00:00.000Z', revocation_directive_digest: null, status: 'ACTIVE',
    },
    standing: {
      ...slotStartStates.standing, scope: 'AEN_ATTESTATION_COMMITMENT_V1',
      expires_at_utc: '2026-09-01T00:00:00.000Z', revocation_directive_digest: null, status: 'ACTIVE',
    },
  };
  const slotStartAuthorization = signedEdWrapper(
    'agng.sector14.authorization-status-receipt.v1', slotStartAuthorizationPayload, authority,
  );
  payload.authorization_status_receipt_digest = digestCanonical(slotStartAuthorization);
  provenanceEvidence.slot_start_authorization_status_receipt = slotStartAuthorization;
  provenanceEvidence.slot_start_latest_authorization_state_events = slotStartStates;
  const executionReceipt = signedExecutionBinding(payload, authority);
  return {
    binding: {
      activated: true, host_id: payload.host_id, host_binding_digest: payload.host_binding_digest,
      policy_digest: payload.policy_digest, g0_writer_binding_digest: payload.g0_writer_binding_digest,
      cadence_anchor_monotonic_ns: payload.cadence_anchor_monotonic_ns,
      cadence_boot_session_id: payload.cadence_boot_session_id,
      signer_key_fingerprint: payload.signer_key_fingerprint, aen_epoch_id: payload.aen_epoch_id,
      aen_fence: payload.aen_fence, aen_event_head_sequence: payload.aen_event_head_sequence,
      aen_event_head_digest: payload.aen_event_head_digest, chain_id: payload.chain_id,
      finalized_height: payload.finalized_height, finalized_block_hash: payload.finalized_block_hash,
    },
    slotDirective: directive,
    slotDirectiveDigest: directive.directive_digest,
    slotDirectiveAdmissionReceipt: admission,
    slotDirectiveAdmissionReceiptDigest: digestCanonical(admission),
    slotExecutionBindingReceipt: executionReceipt,
    slotExecutionBindingReceiptDigest: digestCanonical(executionReceipt),
    slotExecutionProvenanceEvidence: provenanceEvidence,
    slotExecutionProvenanceEvidenceDigest: digestCanonical(provenanceEvidence),
  };
}

function refreshValidatedExecutionArtifacts(artifacts, authority) {
  const evidence = artifacts.slotExecutionProvenanceEvidence;
  assert.equal(evidence.kind, 'SECTOR14_VALIDATED_FINALITY');
  const finalized = evidence.finalized_aggregate;
  finalized.current_slot_finality = evidence.finality_projection;
  finalized.sector12_5_validation = evidence.signed_validation_wrapper;
  finalized.g0_aggregate_admission_proof_digest = digestCanonical(finalized.g0_aggregate_admission_proof);
  const { finalized_aggregate_digest: _priorFinalizedDigest, ...finalizedBody } = finalized;
  finalized.finalized_aggregate_digest = digestCanonical(finalizedBody);

  const admission = evidence.finality_validation_admission;
  admission.finality_receipt_digest = digestCanonical(evidence.finality_projection);
  admission.full_sector12_5_receipt_digest = digestCanonical(evidence.sector12_5_full_finality_receipt);
  admission.commitment_digest = evidence.aggregate_commitment.aggregate_commitment_digest;
  admission.signed_validation_wrapper_digest = digestCanonical(evidence.signed_validation_wrapper);
  admission.finalized_aggregate_digest = finalized.finalized_aggregate_digest;
  const admissionDigest = digestCanonical(admission);

  const ancestry = evidence.finality_ancestry_validation_admission;
  ancestry.source_digest = admissionDigest;
  const ancestryDigest = digestCanonical(ancestry);
  const payload = artifacts.slotExecutionBindingReceipt.payload;
  payload.finality_ancestry_validation_admission_digest = ancestryDigest;
  payload.finality_provenance = {
    kind: 'SECTOR14_VALIDATED_FINALITY',
    aggregate_commitment_digest: evidence.aggregate_commitment.aggregate_commitment_digest,
    finalized_aggregate_digest: finalized.finalized_aggregate_digest,
    finality_projection_digest: digestCanonical(evidence.finality_projection),
    sector12_5_full_finality_receipt_digest: digestCanonical(evidence.sector12_5_full_finality_receipt),
    signed_validation_wrapper_digest: digestCanonical(evidence.signed_validation_wrapper),
    finality_validation_admission_digest: admissionDigest,
  };
  artifacts.slotExecutionBindingReceipt = signedExecutionBinding(payload, authority);
  artifacts.slotExecutionBindingReceiptDigest = digestCanonical(artifacts.slotExecutionBindingReceipt);
  artifacts.slotExecutionProvenanceEvidenceDigest = digestCanonical(evidence);
  return artifacts;
}

function validateExecutionArtifacts(artifacts, {
  runtime, authority, sector12_5BindingDigest, adoptedAnchor, hostBindingDocument,
} = {}) {
  const observed = artifacts.slotExecutionBindingReceipt.payload.observed_monotonic_ns;
  return validateSlotExecutionBindingReceipt(artifacts.slotExecutionBindingReceipt, {
    directive: artifacts.slotDirective,
    directiveAdmissionReceipt: artifacts.slotDirectiveAdmissionReceipt,
    provenanceEvidence: artifacts.slotExecutionProvenanceEvidence,
    trustedG0PublicKeyFingerprint: authority.fingerprint,
    expectedRuntimeBindingDigest: runtime.runtime_binding_digest,
    expectedSector125BindingDigest: sector12_5BindingDigest,
    expectedAdoptedPredecessorAnchorDigest: digestCanonical(adoptedAnchor),
    expectedAdoptedAnchorHeight: adoptedAnchor.trusted_height,
    expectedAdoptedAnchorBlockHash: adoptedAnchor.trusted_header_hash,
    expectedHostBindingId: TEST_HOST_BINDING_ID,
    expectedFinalityAdapterExecutableDigest: TEST_FINALITY_ADAPTER_EXECUTABLE,
    expectedFinalityAdapterConfigurationDigest: TEST_FINALITY_ADAPTER_CONFIGURATION,
    expectedFinalityVerificationKeyFingerprint: TEST_FINALITY_VERIFICATION_KEY,
    expectedHostBindingDocument: hostBindingDocument,
    expectedRuntimeDocument: runtime,
    observationFloorMonotonicNs: observed,
    observationCeilingMonotonicNs: observed,
  });
}

function mutateSlotStartAuthorization(artifacts, authority, mutate) {
  const copy = structuredClone(artifacts);
  const evidence = copy.slotExecutionProvenanceEvidence;
  const payload = evidence.slot_start_authorization_status_receipt.payload;
  mutate(payload);
  evidence.slot_start_authorization_status_receipt = signedEdWrapper(
    'agng.sector14.authorization-status-receipt.v1', payload, authority,
  );
  copy.slotExecutionBindingReceipt.payload.authorization_status_receipt_digest = digestCanonical(
    evidence.slot_start_authorization_status_receipt,
  );
  copy.slotExecutionBindingReceipt = signedExecutionBinding(copy.slotExecutionBindingReceipt.payload, authority);
  copy.slotExecutionBindingReceiptDigest = digestCanonical(copy.slotExecutionBindingReceipt);
  copy.slotExecutionProvenanceEvidenceDigest = digestCanonical(evidence);
  return copy;
}

function executionProviderMetadata(methods) {
  return {
    authority: 'MINI/G0', atomicSlotCommit: true, scope: 'CANONICAL_AEN',
    durability: 'G0_ATOMIC_DURABLE_SLOT_DIRECTIVE', atomicExecutionBindingRead: true,
    canonicalFinalitySelectionByG0LedgerOrder: true,
    anchorFallbackPermanentlyForbiddenAfterSector14Finality: true,
    failsClosedOnMalformedNewerFinality: true, signsExecutionReceiptWhileSnapshotHeld: true,
    atomicBootTransitionReanchor: true,
    reanchorAfterBootTransition: async () => { throw new Error('test provider boot reanchor was not expected'); },
    transactionMode: 'BEGIN_IMMEDIATE', sqliteConnectionGuards: SQLITE_GUARDS, ...methods,
  };
}

const SQLITE_GUARDS = Object.freeze({
  foreignKeys: true, recursiveTriggers: true, journalMode: 'wal', synchronous: 'FULL',
  synchronousValue: 2, busyTimeoutMs: 5000, verifiedEveryTransaction: true,
});
const TEST_HOST_BINDING_ID = 'binding-test';
const TEST_FINALITY_ADAPTER_EXECUTABLE = hex('finality-adapter-executable');
const TEST_FINALITY_ADAPTER_CONFIGURATION = hex('finality-adapter-configuration');
const TEST_FINALITY_AUTHORITY = p256Authority();
const TEST_FINALITY_VERIFICATION_KEY = TEST_FINALITY_AUTHORITY.fingerprint;

function testFinalityHostBinding(runtime, g0Authority, sector12_5BindingDigest) {
  return {
    binding_id: TEST_HOST_BINDING_ID,
    aen: {
      g0_writer_binding_digest_sha256: runtime.writer_binding.writer_binding_digest,
      root_endpoints: [{
        root_id: 'MINI/G0', receipt_verification_algorithm: 'ED25519',
        receipt_verification_public_key_fingerprint_sha256: g0Authority.fingerprint,
      }],
    },
    chain: {
      sector12_5_binding_digest_sha256: sector12_5BindingDigest, chain_id: runtime.binding.chain_id,
      trusted_height: runtime.binding.trusted_minimum_height,
      trusted_header_hash: runtime.binding.trusted_minimum_block_hash,
      trusted_validator_set_hash: hex('trusted-validator-set'), trusted_app_hash: hex('trusted-app'),
      light_client_configuration_digest_sha256: hex('light-client-configuration'),
      sector12_5_finality_adapter_executable_digest_sha256: TEST_FINALITY_ADAPTER_EXECUTABLE,
      sector12_5_finality_adapter_configuration_digest_sha256: TEST_FINALITY_ADAPTER_CONFIGURATION,
      finality_receipt_verification_key_fingerprint_sha256: TEST_FINALITY_VERIFICATION_KEY,
    },
  };
}

function testAdoptedAnchor(runtime, sector12_5BindingDigest) {
  return {
    schema: 'agng.sector14.adopted-predecessor-finality-anchor.v1',
    host_binding_digest: runtime.host_binding_digest,
    enforcement_admission_record_digest: hex('shadow-enforcement-record'),
    chain_id: runtime.binding.chain_id, trusted_height: runtime.binding.trusted_minimum_height,
    trusted_header_hash: runtime.binding.trusted_minimum_block_hash,
    trusted_validator_set_hash: hex('trusted-validator-set'), trusted_app_hash: hex('trusted-app'),
    light_client_configuration_digest: hex('light-client-configuration'),
    sector12_5_binding_digest: sector12_5BindingDigest,
    sector12_5_finality_adapter_executable_digest: TEST_FINALITY_ADAPTER_EXECUTABLE,
    sector12_5_finality_adapter_configuration_digest: TEST_FINALITY_ADAPTER_CONFIGURATION,
    finality_receipt_verification_key_fingerprint: TEST_FINALITY_VERIFICATION_KEY,
  };
}

test('Draft 2020-12 schema graph compiles offline and validates templates plus an envelope fixture', async () => {
  const packageRoot = fileURLToPath(new URL('../', import.meta.url));
  const graph = await compileSchemaGraph(packageRoot);
  assert.equal(graph.schemas.size >= 15, true);
  assert.deepEqual(await validateSchemaGraphAndFixtures(packageRoot), []);
  const { envelope } = makeEnvelope();
  assert.deepEqual(validateSchemaInstance(graph, 'hardware-attestation-envelope.schema.json', envelope), []);
  const drifted = structuredClone(envelope);
  drifted.unreviewed = true;
  assert.equal(validateSchemaInstance(graph, 'hardware-attestation-envelope.schema.json', drifted).some((error) => error.includes('additional property forbidden')), true);
});

test('SEP evidence-manifest signature transitively binds every fresh slot proof digest', () => {
  const { envelope } = makeEnvelope();
  for (const key of [
    'slot_directive_digest',
    'slot_directive_admission_receipt_digest',
    'slot_execution_binding_receipt_digest',
    'slot_execution_provenance_evidence_digest',
    'finality_provenance_digest',
  ]) {
    const substituted = structuredClone(envelope);
    substituted.evidence_manifest.slot_binding[key] = hex(`substituted:${key}`);
    expectCode(
      () => verifyEnvelopeCryptography(substituted, { ...testVerifierOptions, verifierRuntime: 'IN_PROCESS_TEST_ONLY' }),
      'EVIDENCE_DIGEST_MISMATCH',
    );
  }
});

test('purpose-specific adapter source policy resists comment, escape, dynamic, and builtin expansion', () => {
  assert.deepEqual(assertAdapterSourcePolicy(`
    // import { exec } from 'node:child_process';
    import /* measured */ { readFile } from 'node:fs/promises';
    import { DatabaseSync } from 'node:sqlite';
    export function createSector14WatchdogAdapters() { return { readFile, DatabaseSync }; }
  `, 'WATCHDOG'), ['node:fs/promises', 'node:sqlite']);
  expectCode(() => assertAdapterSourcePolicy("import { execFile } from 'node:child_process';", 'WATCHDOG'), 'ADAPTER_BUILTIN_NOT_ALLOWLISTED');
  expectCode(() => assertAdapterSourcePolicy("import value from 'node:\\x66s';", 'COORDINATOR'), 'ADAPTER_MODULE_SPECIFIER');
  expectCode(() => assertAdapterSourcePolicy("const fs = import /* bypass */ ('node:fs');", 'COORDINATOR'), 'ADAPTER_RUNTIME_MODULE_RESOLUTION_FORBIDDEN');
  expectCode(() => assertAdapterSourcePolicy("import thing from './unmeasured.mjs';", 'COORDINATOR'), 'ADAPTER_BUILTIN_NOT_ALLOWLISTED');
  expectCode(() => assertAdapterSourcePolicy("const get = process['getBuiltin' + 'Module'];", 'COORDINATOR'), 'ADAPTER_RUNTIME_GLOBAL_FORBIDDEN');
  expectCode(() => assertAdapterSourcePolicy("globalThis['fetch']('https://example.invalid');", 'WATCHDOG'), 'ADAPTER_RUNTIME_GLOBAL_FORBIDDEN');
  expectCode(() => assertAdapterSourcePolicy("const p = proce\\u0073s;", 'COORDINATOR'), 'ADAPTER_IDENTIFIER_ESCAPE_FORBIDDEN');
  expectCode(() => assertAdapterSourcePolicy("fetch('https://example.invalid');", 'WATCHDOG'), 'ADAPTER_NETWORK_PRIMITIVE_FORBIDDEN');
  expectCode(() => assertAdapterSourcePolicy("import { readFileSync } from 'node:fs'; readFileSync.constructor('return process')();", 'COORDINATOR'), 'ADAPTER_RUNTIME_MODULE_RESOLUTION_FORBIDDEN');
});

test('trusted adapter loader evaluates only exact digest-bound UTF-8 bytes without a VM isolation claim', async () => {
  const bytes = Buffer.from("import { basename } from 'node:path'; export function createSector14CoordinatorAdapters() { return { basename: basename('/trusted/example') }; }\n", 'utf8');
  const module = await loadTrustedAdapterModule(bytes, 'COORDINATOR', sha256Hex(bytes));
  assert.equal(module.createSector14CoordinatorAdapters().basename, 'example');
  await assert.rejects(
    loadTrustedAdapterModule(bytes, 'COORDINATOR', hex('different-adapter')),
    (error) => error instanceof Sector14Error && error.code === 'ADAPTER_MODULE_DIGEST_MISMATCH',
  );
  await assert.rejects(
    loadTrustedAdapterModule(Uint8Array.from([0xff]), 'COORDINATOR', sha256Hex(Uint8Array.from([0xff]))),
    (error) => error instanceof Sector14Error && error.code === 'ADAPTER_SOURCE_UTF8',
  );
  const loaderSource = readFileSync(new URL('../src/adapter-source-policy.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(loaderSource, /node:vm|SourceTextModule|SyntheticModule/u);
});

test('final activation template is exact and a self-asserted LIVE record is refused without every evidence join', () => {
  const template = JSON.parse(readFileSync(new URL('../machine/final-activation-record.template.json', import.meta.url), 'utf8'));
  assert.deepEqual(validateFinalActivationRecord(template, { allowTemplate: true }), template);
  const forged = structuredClone(template);
  forged.record_status = 'FINAL_ACTIVATION_VERIFIED';
  forged.computed_terminal = 'LIVE_SECTOR14_LOCAL_TEE';
  expectCode(() => validateFinalActivationRecord(forged), 'FINAL_ACTIVATION_EVIDENCE_REQUIRED');
  const drifted = structuredClone(template);
  drifted.first_final_commitment.unreviewed = true;
  expectCode(() => validateFinalActivationRecord(drifted, { allowTemplate: true }), 'FINAL_ACTIVATION_SCHEMA');
});

test('adopted policy differs from manifested candidate by status only', () => {
  const candidate = JSON.parse(readFileSync(new URL('../config/policy.v1.json', import.meta.url), 'utf8'));
  assert.deepEqual(validateSector14Policy(candidate, { expectedStatus: 'CONSTITUTIONAL_POLICY_CANDIDATE_NOT_ACTIVE' }), candidate);
  const adopted = { ...candidate, policy_status: 'CONSTITUTIONAL_POLICY_ADOPTED_ACTIVE' };
  assert.deepEqual(validateAdoptedPolicy(candidate, adopted), adopted);
  const mutated = structuredClone(adopted);
  mutated.schedule.allowed_lateness_seconds = 121;
  expectCode(() => validateAdoptedPolicy(candidate, mutated), 'POLICY_CONSTITUTIONAL_VALUE');
  const extra = structuredClone(adopted);
  extra.unreviewed = true;
  expectCode(() => validateAdoptedPolicy(candidate, extra), 'POLICY_EXACT_SCHEMA');
});

function postcheck(envelope) {
  return verifyEnvelopeCryptography(envelope, { ...testVerifierOptions, verifierRuntime: 'IN_PROCESS_TEST_ONLY' });
}

function admit(state, envelope) {
  return admitAttestation(state, envelope, {
    ...testVerifierOptions,
    verifierRuntime: 'IN_PROCESS_TEST_ONLY',
    postcheckReceipt: postcheck(envelope),
  });
}

function runtimeFixture({ keyFingerprint = hex('sep-key'), mode = 'SECTOR14_SHADOW_BOUND' } = {}) {
  const enforced = mode === 'SECTOR14_ENFORCED';
  const runtime = {
    schema: 'agng.sector14.runtime-config.v1',
    activation_state: mode,
    effect_mode: enforced ? 'LIVE_AEN_APPEND' : 'STAGING_ONLY',
    runtime_binding_digest: '0'.repeat(64),
    node_runtime_executable_path: '/opt/agng/sector14/bin/node',
    node_runtime_executable_sha256: hex('node-runtime'),
    node_runtime_code_requirement_sha256: hex('node-runtime-code-requirement'),
    coordinator_adapter_module_path: '/opt/agng/sector14/coordinator-adapter.mjs',
    coordinator_adapter_module_sha256: hex('coordinator-adapter'),
    watchdog_adapter_module_path: '/opt/agng/sector14/watchdog-adapter.mjs',
    watchdog_adapter_module_sha256: hex('watchdog-adapter'),
    policy_candidate_path: '/opt/agng/sector14/policy.candidate.json',
    policy_candidate_digest: digestCanonical(DEFAULT_POLICY),
    policy_path: '/opt/agng/sector14/policy.json',
    policy_digest: digestCanonical(DEFAULT_POLICY),
    host_binding_path: '/opt/agng/sector14/host-binding.json',
    host_binding_digest: hex('host-binding'),
    loop_mode: 'ONCE',
    state_root: '/opt/agng/sector14/state',
    staging_root: '/opt/agng/sector14/staging',
    writer_binding: {
      authority: 'MINI/G0',
      writer_identity_digest: hex('writer-id'),
      writer_binding_digest: hex('writer-binding'),
      atomic_slot_commit: true,
      store_scope: enforced ? 'CANONICAL_AEN' : 'SHADOW_STAGING',
    },
    binding: {
      mode,
      activated: true,
      host_binding_digest: hex('host-binding'),
      policy_digest: digestCanonical(DEFAULT_POLICY),
      g0_writer_binding_digest: hex('writer-binding'),
      initial_cadence_anchor_monotonic_ns: String(BASE_NS),
      initial_cadence_boot_session_id: 'boot-session-0001',
      adopted_aen_epoch_id: 'epoch-1',
      minimum_aen_fence_anchor: '1',
      initial_aen_event_head_sequence: '1',
      initial_aen_event_head_digest: hex('event-head:1'),
      chain_id: 'aen-local-1',
      trusted_minimum_height: '100',
      trusted_minimum_block_hash: hex('block:100'),
      signer_key_fingerprint: keyFingerprint,
    },
    capabilities: {
      live_aen_append: enforced,
      public_chain_sign: false,
      public_chain_publish: false,
      public_chain_broadcast: false,
      source_mutation: false,
    },
  };
  runtime.runtime_binding_digest = deriveRuntimeBindingDigest(runtime);
  validateRuntimeConfig(runtime);
  return runtime;
}

function currentBinding(runtime, overrides = {}) {
  return {
    activated: true,
    host_id: 'mini-m4-primary',
    host_binding_digest: runtime.host_binding_digest,
    policy_digest: runtime.policy_digest,
    g0_writer_binding_digest: runtime.writer_binding.writer_binding_digest,
    cadence_anchor_monotonic_ns: overrides.cadenceAnchor ?? String(BASE_NS),
    cadence_boot_session_id: overrides.bootSessionId ?? 'boot-session-0001',
    signer_key_fingerprint: runtime.binding.signer_key_fingerprint,
    aen_epoch_id: 'epoch-1',
    aen_fence: String(overrides.aenFence ?? '1'),
    aen_event_head_sequence: String(overrides.eventHeadSequence ?? '1'),
    aen_event_head_digest: overrides.eventHead ?? hex(`event-head:${overrides.eventHeadSequence ?? '1'}`),
    chain_id: 'aen-local-1',
    finalized_height: String(overrides.height ?? '100'),
    finalized_block_hash: overrides.blockHash ?? hex(`block:${overrides.height ?? '100'}`),
  };
}

test('all constitutional host-posture drifts become PRECHECK_RED and LOCAL_HW_RED', async (t) => {
  const cases = [
    ['architecture', { architecture: 'UNKNOWN' }],
    ['chip', { chipFamily: 'Apple M3' }],
    ['memory', { physicalMemoryBytes: '8589934592' }],
    ['FileVault', { filevault: 'DISABLED' }],
    ['kext', { kextPolicy: 'UNREVIEWED_PRESENT' }],
    ['SIP', { sip: 'DISABLED' }],
    ['Secure Boot', { secureBoot: 'REDUCED_SECURITY' }],
  ];
  for (const [name, evidenceOverrides] of cases) {
    await t.test(name, () => {
      const { envelope, precheckReceipt } = makeEnvelope({ evidenceManifest: makeEvidence(evidenceOverrides) });
      assert.equal(precheckReceipt.state, 'PRECHECK_RED');
      assert.equal(postcheck(envelope).state, 'LOCAL_HW_RED');
    });
  }
});

test('stale root loop cannot receive LOCAL_HW_GREEN', () => {
  const { envelope } = makeEnvelope({
    monotonicNs: String(BASE_NS),
    evidenceManifest: makeEvidence({ lastLoopNs: String(BASE_NS - 300_000_000_001n) }),
  });
  assert.equal(postcheck(envelope).state, 'LOCAL_HW_RED');
});

test('AEN event-head sequence advances under one fence and rejects rollback/conflict', () => {
  const keyPair = createMockTestKeyPair();
  const firstFixture = makeEnvelope({ keyPair, eventHeadSequence: '1', eventHead: hex('head:1') });
  const state0 = initialState({ hostId: 'mini-m4-primary', rootId: 'A0' });
  const first = admit(state0, firstFixture.envelope);
  const secondFixture = makeEnvelope({
    keyPair,
    sequence: '2',
    previousDigest: first.state.last_attestation_digest,
    deadlineNs: first.state.next_deadline_monotonic_ns,
    monotonicNs: first.state.next_deadline_monotonic_ns,
    eventHeadSequence: '2',
    eventHead: hex('head:2'),
  });
  const second = admit(first.state, secondFixture.envelope);
  assert.equal(second.state.aen_event_head_sequence, '2');

  const rollback = makeEnvelope({
    keyPair, sequence: '3', previousDigest: second.state.last_attestation_digest,
    deadlineNs: second.state.next_deadline_monotonic_ns, monotonicNs: second.state.next_deadline_monotonic_ns,
    eventHeadSequence: '1', eventHead: hex('head:1'),
  });
  expectCode(() => admit(second.state, rollback.envelope), 'AEN_EVENT_HEAD_ROLLBACK');

  const conflict = makeEnvelope({
    keyPair, sequence: '3', previousDigest: second.state.last_attestation_digest,
    deadlineNs: second.state.next_deadline_monotonic_ns, monotonicNs: second.state.next_deadline_monotonic_ns,
    eventHeadSequence: '2', eventHead: hex('head:conflict'),
  });
  expectCode(() => admit(second.state, conflict.envelope), 'AEN_EVENT_HEAD_CONFLICT');
});

test('truncated or reset-shaped admitted state is rejected before continuity checks', () => {
  const fixture = makeEnvelope();
  const first = admit(initialState({ hostId: 'mini-m4-primary', rootId: 'A0' }), fixture.envelope);
  const truncated = structuredClone(first.state);
  delete truncated.policy_digest;
  const second = makeEnvelope({
    keyPair: fixture.keyPair, sequence: '2', previousDigest: first.state.last_attestation_digest,
    deadlineNs: first.state.next_deadline_monotonic_ns, monotonicNs: first.state.next_deadline_monotonic_ns,
  });
  expectCode(() => admit(truncated, second.envelope), 'STATE_SCHEMA');
  const reset = structuredClone(first.state);
  reset.last_sequence = '0';
  expectCode(() => admit(reset, second.envelope), 'STATE_RESET_OR_PARTIAL_GENESIS');
});

test('aggregate construction revalidates root digests, exact triad, and predecessor finality', () => {
  const keyPair = createMockTestKeyPair();
  const evidence = makeEvidence();
  const commitments = ['A0', 'C0', 'G0'].map((rootId) => {
    const { envelope } = makeEnvelope({ rootId, keyPair, evidenceManifest: evidence, challengeNonce: hex(`aggregate:${rootId}`) });
    return createPublicCommitment(envelope, {
      ...testVerifierOptions,
      verifierRuntime: 'IN_PROCESS_TEST_ONLY',
      postcheckReceipt: postcheck(envelope),
    });
  });
  const forged = structuredClone(commitments);
  forged[0].observed_utc = '2026-08-30T17:59:59.000Z';
  assert.throws(() => createAggregatePublicCommitment(forged), /exact locally-green/);
  const redPredecessor = structuredClone(commitments);
  redPredecessor[0].predecessor_chain_anchor.state = 'PREDECESSOR_CHAIN_FINAL_RED';
  const { commitment_digest: _old, ...body } = redPredecessor[0];
  redPredecessor[0].commitment_digest = digestCanonical(body);
  assert.throws(() => createAggregatePublicCommitment(redPredecessor), /green finalized predecessor/);
});

test('finalizer refuses a self-consistent aggregate without signed G0 triad admission', () => {
  const keyPair = createMockTestKeyPair();
  const evidence = makeEvidence();
  const commitments = ['A0', 'C0', 'G0'].map((rootId) => {
    const { envelope } = makeEnvelope({ rootId, keyPair, evidenceManifest: evidence, challengeNonce: hex(`final:${rootId}`) });
    return createPublicCommitment(envelope, { ...testVerifierOptions, verifierRuntime: 'IN_PROCESS_TEST_ONLY', postcheckReceipt: postcheck(envelope) });
  });
  const aggregate = createAggregatePublicCommitment(commitments);
  const hostBinding = { chain: {} };
  aggregate.host_binding_digest = digestCanonical(hostBinding);
  const { aggregate_commitment_digest: _old, ...body } = aggregate;
  aggregate.aggregate_commitment_digest = digestCanonical(body);
  const finality = {
    schema: 'agng.sector14.aggregate-chain-finality-receipt.v1', aggregate_commitment_digest: aggregate.aggregate_commitment_digest,
    status: 'CHAIN_FINAL_GREEN', chain_id: 'aen-local-1', height: '101', block_hash: hex('final-block'), app_hash: hex('final-app'), tx_hash: hex('final-tx'), committed_code: 0,
    application_readback_verified: true, header_app_hash_verified: true, sector12_5_observed_at_utc: '2026-08-30T18:00:00.000Z',
    sector12_5_binding_digest: hex('s12.5'), sector12_5_full_finality_receipt_digest: hex('full'), sector12_5_validation_bundle_digest: hex('bundle'), sector12_5_release_digest: hex('release'), sector12_5_attempt_digest: hex('attempt'),
  };
  const malformedFinality = { ...finality, block_hash: 'not-a-digest' };
  assert.throws(() => finalizeAggregate(aggregate, malformedFinality, {
    schema: 'agng.sector12_5.signed-finality-validation.v1', payload: {}, signer: {}, signature: {},
  }, { hostBindingDocument: hostBinding }), /64 lowercase hex/);
  assert.throws(() => finalizeAggregate(aggregate, finality, {
    schema: 'agng.sector12_5.signed-finality-validation.v1', payload: {}, signer: {}, signature: {},
  }, { hostBindingDocument: hostBinding }), /G0 aggregate-admission proof/);
});

test('one immutable runtime admits advancing AEN/chain anchors and a later boot cadence anchor', () => {
  const runtime = runtimeFixture();
  validateCurrentBindingAgainstRuntime(currentBinding(runtime), runtime);
  validateCurrentBindingAgainstRuntime(currentBinding(runtime, {
    eventHeadSequence: '2', eventHead: hex('event-head:2'), height: '101', blockHash: hex('block:101'),
  }), runtime);
  validateCurrentBindingAgainstRuntime(currentBinding(runtime, {
    bootSessionId: 'boot-session-0002', cadenceAnchor: '1000',
    eventHeadSequence: '3', eventHead: hex('event-head:3'), height: '102', blockHash: hex('block:102'),
  }), runtime);
  const rollback = currentBinding(runtime, { eventHeadSequence: '0', eventHead: hex('old') });
  expectCode(() => validateCurrentBindingAgainstRuntime(rollback, runtime), 'CURRENT_AEN_ANCHOR_ROLLBACK');
});

test('watchdog rejects canonical G0 custody and accepts local observation-only capability', async () => {
  const clock = { continuousNs: async () => String(BASE_NS), utcNow: async () => '2026-08-30T17:00:00.000Z' };
  const notifier = { nudge: async () => {} };
  assert.throws(() => new Sector14Watchdog({
    store: { authority: 'MINI/G0', scope: 'CANONICAL_AEN', loadRootState() {}, writeWatchdogObservation() {}, commitSlotAdmissions() {} },
    clock, notifier, policy: DEFAULT_POLICY,
  }), /Watchdog must receive only/);
  const observations = [];
  const watchdog = new Sector14Watchdog({
    store: {
      scope: 'WATCHDOG_LOCAL_OBSERVATIONS_ONLY',
      loadRootState: async () => null,
      writeWatchdogObservation: async (value) => observations.push(value),
    },
    clock, notifier, policy: DEFAULT_POLICY,
  });
  assert.equal((await watchdog.inspect()).length, 3);
  assert.equal(observations.length, 3);
});

test('enforcement proof is exact, unexpired, nonrevoked, and G0/adapter-bound', () => {
  const policy = DEFAULT_POLICY;
  const hostBinding = { stable: 'host' };
  const runtime = runtimeFixture({ mode: 'SECTOR14_ENFORCED' });
  runtime.host_binding_digest = digestCanonical(hostBinding);
  runtime.binding.host_binding_digest = runtime.host_binding_digest;
  runtime.runtime_binding_digest = deriveRuntimeBindingDigest(runtime);
  const gates = Object.fromEntries(ENFORCEMENT_GATE_KEYS.map((key) => [key, true]));
  const record = {
    protocol: 'AGNG-SECTOR14-ENFORCEMENT-ADMISSION-PROOF/1.0.0',
    state: 'ENFORCED_EFFECT_AUTHORIZED_NOT_YET_GREEN',
    admission_id: 'admission-1', created_at_utc: '2026-08-30T00:00:00.000Z', expires_at_utc: '2026-09-01T00:00:00.000Z',
    host_binding_digest: runtime.host_binding_digest, policy_digest: runtime.policy_digest,
    runtime_binding_digest: runtime.runtime_binding_digest,
    node_runtime_executable_digest: runtime.node_runtime_executable_sha256,
    node_runtime_code_requirement_digest: runtime.node_runtime_code_requirement_sha256,
    coordinator_adapter_module_digest: runtime.coordinator_adapter_module_sha256,
    watchdog_adapter_module_digest: runtime.watchdog_adapter_module_sha256,
    g0_writer_binding_digest: runtime.writer_binding.writer_binding_digest,
    signer_key_fingerprint: runtime.binding.signer_key_fingerprint,
    mini_root_adoption_receipt_digests: { A0: hex('adopt:A0'), C0: hex('adopt:C0'), G0: hex('adopt:G0') },
    activation_candidate_digest: hex('activation-candidate'), canary_receipt_set_digest: hex('canary-set'), schema_adoption_receipt_digest: hex('schema-adoption'),
    activation_authorization_id: 'activation-auth-1', activation_authorization_digest: hex('activation-auth'),
    activation_authorization_expires_at_utc: '2026-09-01T00:00:00.000Z', activation_authorization_revoked: false,
    activation_authorization_scope: 'SECTOR14_LOCAL_TEE_ACTIVATION',
    standing_publication_authorization_id: 'publication-auth-1', standing_publication_authorization_digest: hex('publication-auth'),
    standing_publication_authorization_expires_at_utc: '2026-09-01T00:00:00.000Z', standing_publication_authorization_revoked: false,
    standing_publication_authorization_scope: 'AEN_ATTESTATION_COMMITMENT_V1',
    g0_predecessor_authorization_event_digest: hex('activation-event'), gates,
  };
  const statusBody = {
    checked_at_utc: '2026-08-30T12:00:00.000Z', proof_record_digest: digestCanonical(record),
    activation_authorization_id: record.activation_authorization_id,
    activation_authorization_digest: record.activation_authorization_digest,
    activation_authorization_expires_at_utc: record.activation_authorization_expires_at_utc,
    activation_authorization_revoked: false,
    standing_publication_authorization_id: record.standing_publication_authorization_id,
    standing_publication_authorization_digest: record.standing_publication_authorization_digest,
    standing_publication_authorization_expires_at_utc: record.standing_publication_authorization_expires_at_utc,
    standing_publication_authorization_revoked: false,
    activation_status: 'ACTIVE', standing_status: 'ACTIVE',
    current_aen_event_head_sequence: '1', current_aen_event_head_digest: hex('event-head'),
    state: 'CURRENT_AUTHORIZATIONS_VALID',
  };
  const authorizationStatus = { ...statusBody, status_receipt_digest: digestCanonical(statusBody) };
  const proof = {
    record,
    authentication: {
      authority: 'MINI/G0', verified: true, record_digest: digestCanonical(record),
      predecessor_aen_event_digest: record.g0_predecessor_authorization_event_digest,
      writer_binding_digest: runtime.writer_binding.writer_binding_digest,
      coordinator_adapter_module_digest: runtime.coordinator_adapter_module_sha256,
      watchdog_adapter_module_digest: runtime.watchdog_adapter_module_sha256,
      node_runtime_executable_digest: runtime.node_runtime_executable_sha256,
      node_runtime_code_requirement_digest: runtime.node_runtime_code_requirement_sha256,
      host_binding_digest: runtime.host_binding_digest,
      verification_receipt_digest: digestCanonical(authorizationStatus), authorization_status: authorizationStatus,
    },
  };
  assert.deepEqual(validateEnforcementAdmissionProof(proof, { runtime, policy, hostBinding, nowUtc: '2026-08-30T12:00:00.000Z' }), record);
  expectCode(() => validateEnforcementAdmissionProof(proof, {
    runtime, policy, hostBinding, nowUtc: '2026-08-30T12:00:00.000Z',
    currentBinding: currentBinding(runtime, { eventHeadSequence: '2', eventHead: hex('event-head:2') }),
  }), 'ENFORCEMENT_AUTHORIZATION_HEAD_STALE');
  const headAdvanced = structuredClone(proof);
  const advancedStatusBody = {
    ...statusBody,
    current_aen_event_head_sequence: '2',
    current_aen_event_head_digest: hex('event-head:2'),
  };
  headAdvanced.authentication.authorization_status = {
    ...advancedStatusBody,
    status_receipt_digest: digestCanonical(advancedStatusBody),
  };
  headAdvanced.authentication.verification_receipt_digest = digestCanonical(headAdvanced.authentication.authorization_status);
  assert.deepEqual(validateEnforcementAdmissionProof(headAdvanced, {
    runtime, policy, hostBinding, nowUtc: '2026-08-30T12:00:00.000Z',
    currentBinding: currentBinding(runtime, { eventHeadSequence: '2', eventHead: hex('event-head:2') }),
  }), headAdvanced.record);
  const missingGate = structuredClone(proof); delete missingGate.record.gates.package_verified;
  expectCode(() => validateEnforcementAdmissionProof(missingGate, { runtime, policy, hostBinding, nowUtc: '2026-08-30T12:00:00.000Z' }), 'ENFORCEMENT_PROOF_SCHEMA');
  expectCode(() => validateEnforcementAdmissionProof(proof, { runtime, policy, hostBinding, nowUtc: '2026-09-02T00:00:00.000Z' }), 'ENFORCEMENT_AUTHORIZATION_EXPIRED');
  const revoked = structuredClone(proof); revoked.record.standing_publication_authorization_revoked = true; revoked.authentication.record_digest = digestCanonical(revoked.record);
  expectCode(() => validateEnforcementAdmissionProof(revoked, { runtime, policy, hostBinding, nowUtc: '2026-08-30T12:00:00.000Z' }), 'ENFORCEMENT_AUTHORIZATION_REVOKED');
});

test('absolute monotonic slot source re-emits one durable G0 directive until the provider advances after commit', async () => {
  let now = BASE_NS + 2n * HOUR_NS + 120_000_000_001n;
  const runtime = runtimeFixture({ mode: 'SECTOR14_ENFORCED' });
  const authority = edAuthority();
  const sector12_5BindingDigest = hex('sector12.5-binding');
  const hostBindingDocument = testFinalityHostBinding(runtime, authority, sector12_5BindingDigest);
  runtime.host_binding_digest = digestCanonical(hostBindingDocument);
  runtime.binding.host_binding_digest = runtime.host_binding_digest;
  runtime.runtime_binding_digest = deriveRuntimeBindingDigest(runtime);
  const adoptedAnchor = testAdoptedAnchor(runtime, sector12_5BindingDigest);
  const adoptedAnchorDigest = digestCanonical(adoptedAnchor);
  let floorBinding = currentBinding(runtime);
  let durableDirective = makeDurableDirective({ binding: floorBinding, index: 0, deadline: BASE_NS, scope: 'CANONICAL_AEN' });
  let artifacts = executionBindingArtifacts({
    directive: durableDirective, runtime, authority, observedNs: now, currentHeadSequence: '3',
    sector12_5BindingDigest, adoptedAnchor,
  });
  const directiveProvider = executionProviderMetadata({
    loadCurrentSlotDirective: async () => ({
      directive: durableDirective,
      admission_receipt: artifacts.slotDirectiveAdmissionReceipt,
    }),
    bindPendingDirectiveForExecution: async ({ directiveDigest }) => {
      assert.equal(directiveDigest, durableDirective.directive_digest);
      return {
        receipt: artifacts.slotExecutionBindingReceipt,
        provenance_evidence: artifacts.slotExecutionProvenanceEvidence,
      };
    },
  });
  const clock = {
    provider: 'NATIVE_SECTOR14_MACH_CONTINUOUS_TIME',
    continuousNs: async () => String(now), bootSessionId: async () => 'boot-session-0001', waitNs: async () => {},
  };
  const source = new AbsoluteMonotonicSlotSource({
    clock,
    directiveProvider,
    activationState: 'SECTOR14_ENFORCED',
    runtimeBindingDigest: runtime.runtime_binding_digest,
    sector12_5BindingDigest,
    adoptedPredecessorAnchorDigest: adoptedAnchorDigest,
    adoptedAnchorHeight: '100', adoptedAnchorBlockHash: hex('block:100'),
    hostBindingId: TEST_HOST_BINDING_ID, finalityAdapterExecutableDigest: TEST_FINALITY_ADAPTER_EXECUTABLE,
    finalityAdapterConfigurationDigest: TEST_FINALITY_ADAPTER_CONFIGURATION,
    finalityVerificationKeyFingerprint: TEST_FINALITY_VERIFICATION_KEY, hostBindingDocument,
    runtimeDocument: runtime,
    trustedG0PublicKeyFingerprint: authority.fingerprint,
  });
  const first = await source.nextDueSlot();
  assert.equal(first.cadence.deadline_monotonic_ns, String(BASE_NS));
  assert.equal(first.cadence.missed_intervals, '3');
  const replayBeforeCommit = await source.nextDueSlot();
  assert.equal(replayBeforeCommit.slotId, first.slotId);
  assert.equal(replayBeforeCommit.slotDirectiveDigest, first.slotDirectiveDigest);
  assert.equal(replayBeforeCommit.cadence.index, '0');
  now += 1n;
  const staleClosureInstruction = await source.nextDueSlot();
  assert.equal(staleClosureInstruction.cadence.stale_execution_binding_resume, true);
  assert.equal(staleClosureInstruction.cadence.gap_detected, true);
  assert.notEqual(staleClosureInstruction.cadence.missed_intervals, '0');

  const extraBindingDirective = structuredClone(durableDirective);
  extraBindingDirective.binding.unreviewed = true;
  const { directive_digest: _extraDigest, ...extraBody } = extraBindingDirective;
  extraBindingDirective.directive_digest = digestCanonical(extraBody);
  expectCode(() => validateDurableSlotDirective(extraBindingDirective, {
    expectedScope: 'CANONICAL_AEN', intervalNs: String(HOUR_NS),
  }), 'SLOT_DIRECTIVE_SCHEMA');

  floorBinding = currentBinding(runtime, {
    eventHeadSequence: '3', eventHead: artifacts.binding.aen_event_head_digest,
  });
  durableDirective = makeDurableDirective({
    binding: floorBinding, index: 3, deadline: BASE_NS + 3n * HOUR_NS, scope: 'CANONICAL_AEN',
  }); // represents the G0 transaction advancing after commit
  now = BASE_NS + 3n * HOUR_NS;
  artifacts = executionBindingArtifacts({
    directive: durableDirective, runtime, authority, observedNs: now, currentHeadSequence: '5',
    sector12_5BindingDigest, adoptedAnchor,
  });
  const successor = await source.nextDueSlot();
  assert.equal(successor.cadence.index, '3');
  assert.notEqual(successor.slotId, first.slotId);
  now += 1n;
  await assert.rejects(
    source.nextDueSlot(),
    (error) => error instanceof Sector14Error && error.code === 'SLOT_EXECUTION_BINDING_ROLLBACK',
    'caller-forced stale execution receipt is refused before deadline plus grace',
  );

  expectCode(() => new AbsoluteMonotonicSlotSource({
    clock,
    directiveProvider,
    activationState: 'SECTOR14_ENFORCED',
    startIndex: '0',
    runtimeBindingDigest: runtime.runtime_binding_digest,
    sector12_5BindingDigest,
    adoptedPredecessorAnchorDigest: adoptedAnchorDigest,
    adoptedAnchorHeight: '100', adoptedAnchorBlockHash: hex('block:100'),
    hostBindingId: TEST_HOST_BINDING_ID, finalityAdapterExecutableDigest: TEST_FINALITY_ADAPTER_EXECUTABLE,
    finalityAdapterConfigurationDigest: TEST_FINALITY_ADAPTER_CONFIGURATION,
    finalityVerificationKeyFingerprint: TEST_FINALITY_VERIFICATION_KEY, hostBindingDocument,
    trustedG0PublicKeyFingerprint: authority.fingerprint,
  }), 'SLOT_SOURCE_LOCAL_INDEX_FORBIDDEN');
  expectCode(() => new AbsoluteMonotonicSlotSource({
    clock,
    directiveProvider: { ...directiveProvider, scope: 'SHADOW_STAGING' },
    activationState: 'SECTOR14_ENFORCED',
    runtimeBindingDigest: runtime.runtime_binding_digest,
    sector12_5BindingDigest,
    adoptedPredecessorAnchorDigest: adoptedAnchorDigest,
    adoptedAnchorHeight: '100', adoptedAnchorBlockHash: hex('block:100'),
    hostBindingId: TEST_HOST_BINDING_ID, finalityAdapterExecutableDigest: TEST_FINALITY_ADAPTER_EXECUTABLE,
    finalityAdapterConfigurationDigest: TEST_FINALITY_ADAPTER_CONFIGURATION,
    finalityVerificationKeyFingerprint: TEST_FINALITY_VERIFICATION_KEY, hostBindingDocument,
    trustedG0PublicKeyFingerprint: authority.fingerprint,
  }), 'G0_DURABLE_SLOT_DIRECTIVE_REQUIRED');
  expectCode(() => new AbsoluteMonotonicSlotSource({
    clock,
    directiveProvider: { ...directiveProvider, anchorFallbackPermanentlyForbiddenAfterSector14Finality: false },
    activationState: 'SECTOR14_ENFORCED',
    runtimeBindingDigest: runtime.runtime_binding_digest,
    sector12_5BindingDigest,
    adoptedPredecessorAnchorDigest: adoptedAnchorDigest,
    adoptedAnchorHeight: '100', adoptedAnchorBlockHash: hex('block:100'),
    hostBindingId: TEST_HOST_BINDING_ID, finalityAdapterExecutableDigest: TEST_FINALITY_ADAPTER_EXECUTABLE,
    finalityAdapterConfigurationDigest: TEST_FINALITY_ADAPTER_CONFIGURATION,
    finalityVerificationKeyFingerprint: TEST_FINALITY_VERIFICATION_KEY, hostBindingDocument,
    trustedG0PublicKeyFingerprint: authority.fingerprint,
  }), 'G0_DURABLE_SLOT_DIRECTIVE_REQUIRED');
  expectCode(() => new AbsoluteMonotonicSlotSource({
    clock,
    directiveProvider: { ...directiveProvider, atomicBootTransitionReanchor: false },
    activationState: 'SECTOR14_ENFORCED',
    runtimeBindingDigest: runtime.runtime_binding_digest,
    sector12_5BindingDigest,
    adoptedPredecessorAnchorDigest: adoptedAnchorDigest,
    adoptedAnchorHeight: '100', adoptedAnchorBlockHash: hex('block:100'),
    hostBindingId: TEST_HOST_BINDING_ID, finalityAdapterExecutableDigest: TEST_FINALITY_ADAPTER_EXECUTABLE,
    finalityAdapterConfigurationDigest: TEST_FINALITY_ADAPTER_CONFIGURATION,
    finalityVerificationKeyFingerprint: TEST_FINALITY_VERIFICATION_KEY, hostBindingDocument,
    runtimeDocument: runtime,
    trustedG0PublicKeyFingerprint: authority.fingerprint,
  }), 'G0_DURABLE_SLOT_DIRECTIVE_REQUIRED');

  const higherAnchor = executionBindingArtifacts({
    directive: makeDurableDirective({
      binding: currentBinding(runtime), index: 4, deadline: BASE_NS + 4n * HOUR_NS, scope: 'CANONICAL_AEN',
    }),
    runtime, authority, observedNs: BASE_NS + 4n * HOUR_NS, currentHeadSequence: '3',
    currentHeight: '101', currentBlockHash: hex('block:101'), sector12_5BindingDigest, adoptedAnchor,
  });
  expectCode(() => validateSlotExecutionBindingReceipt(higherAnchor.slotExecutionBindingReceipt, {
    directive: higherAnchor.slotDirective,
    directiveAdmissionReceipt: higherAnchor.slotDirectiveAdmissionReceipt,
    trustedG0PublicKeyFingerprint: authority.fingerprint,
    expectedRuntimeBindingDigest: runtime.runtime_binding_digest,
    expectedSector125BindingDigest: sector12_5BindingDigest,
    expectedAdoptedPredecessorAnchorDigest: adoptedAnchorDigest,
    expectedAdoptedAnchorHeight: '100', expectedAdoptedAnchorBlockHash: hex('block:100'),
    expectedHostBindingId: TEST_HOST_BINDING_ID,
    expectedFinalityAdapterExecutableDigest: TEST_FINALITY_ADAPTER_EXECUTABLE,
    expectedFinalityAdapterConfigurationDigest: TEST_FINALITY_ADAPTER_CONFIGURATION,
    expectedFinalityVerificationKeyFingerprint: TEST_FINALITY_VERIFICATION_KEY,
    expectedHostBindingDocument: hostBindingDocument,
    expectedRuntimeDocument: runtime,
    provenanceEvidence: higherAnchor.slotExecutionProvenanceEvidence,
  }), 'SLOT_EXECUTION_BINDING_BOOTSTRAP_FALLBACK');
});

test('due-time execution refuses substituted, cross-boot, stale, and expired SLOT_START leases', () => {
  const runtime = runtimeFixture({ mode: 'SECTOR14_ENFORCED' });
  const authority = edAuthority();
  const sector12_5BindingDigest = hex('slot-start-lease-sector12.5');
  const hostBindingDocument = testFinalityHostBinding(runtime, authority, sector12_5BindingDigest);
  runtime.host_binding_digest = digestCanonical(hostBindingDocument);
  runtime.binding.host_binding_digest = runtime.host_binding_digest;
  runtime.runtime_binding_digest = deriveRuntimeBindingDigest(runtime);
  const adoptedAnchor = testAdoptedAnchor(runtime, sector12_5BindingDigest);
  const directive = makeDurableDirective({
    binding: currentBinding(runtime), index: 1, deadline: BASE_NS + HOUR_NS, scope: 'CANONICAL_AEN',
  });
  const artifacts = executionBindingArtifacts({
    directive, runtime, authority, observedNs: BASE_NS + HOUR_NS,
    currentHeadSequence: '3', sector12_5BindingDigest, adoptedAnchor,
  });
  validateExecutionArtifacts(artifacts, { runtime, authority, sector12_5BindingDigest, adoptedAnchor, hostBindingDocument });

  const substituted = structuredClone(artifacts);
  substituted.slotExecutionProvenanceEvidence.slot_start_authorization_status_receipt = signedEdWrapper(
    'agng.sector14.authorization-status-receipt.v1', {
      ...substituted.slotExecutionProvenanceEvidence.slot_start_authorization_status_receipt.payload,
      effect_subject_digest: hex('wrong-directive'),
    }, authority,
  );
  expectCode(
    () => validateExecutionArtifacts(substituted, { runtime, authority, sector12_5BindingDigest, adoptedAnchor, hostBindingDocument }),
    'SLOT_EXECUTION_AUTHORIZATION_SUBSTITUTION',
  );

  const crossBoot = mutateSlotStartAuthorization(artifacts, authority, (status) => {
    status.checked_boot_session_id = 'other-boot-session';
  });
  expectCode(
    () => validateExecutionArtifacts(crossBoot, { runtime, authority, sector12_5BindingDigest, adoptedAnchor, hostBindingDocument }),
    'SLOT_EXECUTION_AUTHORIZATION_INVALID',
  );

  const stale = mutateSlotStartAuthorization(artifacts, authority, (status) => {
    status.checked_monotonic_ns = String(BigInt(status.checked_monotonic_ns) - 300_000_000_001n);
  });
  expectCode(
    () => validateExecutionArtifacts(stale, { runtime, authority, sector12_5BindingDigest, adoptedAnchor, hostBindingDocument }),
    'SLOT_EXECUTION_AUTHORIZATION_INVALID',
  );

  const expired = mutateSlotStartAuthorization(artifacts, authority, (status) => {
    status.activation.expires_at_utc = '2026-08-01T00:00:00.000Z';
    status.activation.status = 'EXPIRED';
    status.state = 'AUTHORIZATIONS_INACTIVE';
  });
  expectCode(
    () => validateExecutionArtifacts(expired, { runtime, authority, sector12_5BindingDigest, adoptedAnchor, hostBindingDocument }),
    'SLOT_EXECUTION_AUTHORIZATION_INVALID',
  );
});

test('self-enforced DAEMON loop treats an unexpected null slot as typed nonzero failure', async () => {
  await assert.rejects(
    Sector14Coordinator.prototype.runSelfEnforcedLoop.call(
      { runSlot: async () => assert.fail('runSlot must not run') },
      { slotSource: { nextDueSlot: async () => null } },
    ),
    (error) => error instanceof Sector14Error && error.code === 'DAEMON_SLOT_SOURCE_TERMINATED',
  );
});

test('coordinator atomically resumes signer output, admits a nonpublic red triad, then recovers green on next slot', async () => {
  const keyPair = createMockTestKeyPair();
  const g0Authority = edAuthority();
  const sector12_5BindingDigest = hex('sector12.5-binding');
  const publicDer = keyPair.publicKey.export({ format: 'der', type: 'spki' });
  const keyFingerprint = hex(publicDer);
  const runtime = runtimeFixture({ keyFingerprint });
  const hostBindingDocument = testFinalityHostBinding(runtime, g0Authority, sector12_5BindingDigest);
  runtime.host_binding_digest = digestCanonical(hostBindingDocument);
  runtime.binding.host_binding_digest = runtime.host_binding_digest;
  runtime.runtime_binding_digest = deriveRuntimeBindingDigest(runtime);
  const adoptedAnchor = testAdoptedAnchor(runtime, sector12_5BindingDigest);
  const adoptedAnchorDigest = digestCanonical(adoptedAnchor);
  const store = new MemoryCoordinatorStore({ writerBindingDigest: runtime.writer_binding.writer_binding_digest });
  let failC0 = true;
  let clockNs = BASE_NS;
  let redPosture = true;
  let gapDetected = false;
  let missedIntervals = 0;
  let expireAfterG0Postcheck = false;
  let expireDuringFinalAuthorizationRefresh = false;
  let currentHead = '1';
  let currentHeight = '100';
  const signCounts = new Map();
  const signedCache = new Map();
  const signer = {
    sign: async ({ signerRequestTemplate, signedRequestTemplateDigest, idempotencyKey, resumeRequired }) => {
      assert.equal(resumeRequired, true);
      if (signedCache.has(idempotencyKey)) return signedCache.get(idempotencyKey);
      if (failC0 && signerRequestTemplate.root_id === 'C0') throw new Error('INJECTED_C0_SIGNER_FAILURE');
      signCounts.set(signerRequestTemplate.root_id, (signCounts.get(signerRequestTemplate.root_id) ?? 0) + 1);
      assert.equal(signedRequestTemplateDigest, digestCanonical(signerRequestTemplate));
      const result = mockNativeSigner({
        requestTemplate: signerRequestTemplate, keyPair, monotonicNs: String(clockNs), observedUtc: '2026-08-30T17:00:01.000Z',
      });
      signedCache.set(idempotencyKey, result);
      return result;
    },
  };
  const verifier = {
    runtime: 'IN_PROCESS_TEST_ONLY',
    precheck: async ({ precheckRequest, evidenceManifest, policyDocument, runtimeDocument }) =>
      runPrecheck(precheckRequest, evidenceManifest, { verifierRuntime: 'IN_PROCESS_TEST_ONLY', policyDocument, runtimeDocument }),
    postcheck: async ({ envelope }) => {
      const receipt = verifyEnvelopeCryptography(envelope, { ...testVerifierOptions, verifierRuntime: 'IN_PROCESS_TEST_ONLY' });
      if (expireAfterG0Postcheck && envelope.signed_request.root_id === 'G0') {
        expireDuringFinalAuthorizationRefresh = true;
      }
      return receipt;
    },
  };
  const evidenceCollector = {
    collectSharedEvidence: async () => makeEvidence({
      sip: redPosture ? 'DISABLED' : 'ENABLED',
      lastLoopNs: String(clockNs), runtimeConfigDigest: runtime.runtime_binding_digest,
      gapDetected, missedIntervals,
      height: currentHeight, blockHash: hex(`block:${currentHeight}`),
    }),
  };
  const clock = {
    provider: 'NATIVE_SECTOR14_MACH_CONTINUOUS_TIME',
    continuousNs: async () => String(clockNs), bootSessionId: async () => 'boot-session-0001',
    waitNs: async () => {},
  };
  const coordinatorVerifierOptions = {
    ...testVerifierOptions,
    g0ReceiptPublicKeyFingerprint: g0Authority.fingerprint,
    sector12_5BindingDigest,
    adoptedPredecessorAnchorDigest: adoptedAnchorDigest,
    adoptedAnchorHeight: '100',
    adoptedAnchorBlockHash: hex('block:100'),
    hostBindingId: TEST_HOST_BINDING_ID,
    finalityAdapterExecutableDigest: TEST_FINALITY_ADAPTER_EXECUTABLE,
    finalityAdapterConfigurationDigest: TEST_FINALITY_ADAPTER_CONFIGURATION,
    finalityVerificationKeyFingerprint: TEST_FINALITY_VERIFICATION_KEY,
    hostBindingDocument,
  };
  const coordinator = new Sector14Coordinator({
    store, evidenceCollector, signer, verifier, clock, runtimeDocument: runtime,
    policy: DEFAULT_POLICY, verifierOptions: coordinatorVerifierOptions,
  });
  const originalAuthorizationRefresh = coordinator.assertEffectAuthorization.bind(coordinator);
  coordinator.assertEffectAuthorization = async (binding) => {
    const proof = await originalAuthorizationRefresh(binding);
    if (expireDuringFinalAuthorizationRefresh) {
      clockNs += BigInt(DEFAULT_POLICY.allowed_lateness_ns) + 1n;
      expireDuringFinalAuthorizationRefresh = false;
    }
    return proof;
  };
  const floorBinding1 = currentBinding(runtime, { eventHeadSequence: currentHead, height: currentHeight });
  const directive0 = makeDurableDirective({ binding: floorBinding1, index: 0, deadline: BASE_NS, scope: store.scope });
  const slot0 = executionBindingArtifacts({
    directive: directive0, runtime, authority: g0Authority, observedNs: BASE_NS,
    currentHeadSequence: '3', sector12_5BindingDigest, adoptedAnchor,
  });
  const slot0Input = {
    slotId: directive0.slot_id, hostId: 'mini-m4-primary', ...slot0,
    cadence: { index: '0', deadline_monotonic_ns: String(BASE_NS) },
  };
  await assert.rejects(() => coordinator.runSlot(slot0Input), /INJECTED_C0_SIGNER_FAILURE/);
  assert.equal(store.states.size, 0);
  assert.equal(store.aggregates.size, 0);
  assert.equal(store.failures.size, 1);
  failC0 = false;
  const substitutedFloor0 = currentBinding(runtime, {
    eventHeadSequence: '2', eventHead: hex('substituted-directive-head'), height: currentHeight,
  });
  const substitutedDirective0 = makeDurableDirective({
    binding: substitutedFloor0, index: 0, deadline: BASE_NS, scope: store.scope,
  });
  const substituted0 = executionBindingArtifacts({
    directive: substitutedDirective0, runtime, authority: g0Authority, observedNs: BASE_NS,
    currentHeadSequence: '4', sector12_5BindingDigest, adoptedAnchor,
  });
  await assert.rejects(() => coordinator.runSlot({
    slotId: substitutedDirective0.slot_id, hostId: 'mini-m4-primary', ...substituted0,
    cadence: { index: '0', deadline_monotonic_ns: String(BASE_NS) },
  }), (error) => error instanceof Sector14Error && error.code === 'SHARED_EVIDENCE_SLOT_BINDING_CONFLICT');
  const redSlot = await coordinator.runSlot(slot0Input);
  assert.equal(signCounts.get('A0'), 1, 'A0 signed partial was resumed rather than re-signed');
  assert.equal(redSlot.aggregate, null);
  assert.equal(redSlot.local_triad.publication_eligible, false);
  assert.equal(redSlot.slot_directive_digest, directive0.directive_digest);
  assert.equal(store.consumedSlotDirectiveDigests.get(directive0.directive_digest), redSlot.slot_plan_digest);
  const advancement0 = store.slotDirectiveAdvancements.get(directive0.directive_digest);
  assert.equal(advancement0.successor_cadence_index, '1');
  assert.equal(
    store.successorSlotDirectives.get(advancement0.successor_slot_id).directive_digest,
    advancement0.successor_slot_directive_digest,
    'the atomic commit consumes the pending directive and persists its exact successor before returning',
  );
  assert.equal(store.states.get('A0').last_sequence, '1');

  const exactReplay = await coordinator.runSlot(slot0Input);
  assert.equal(digestCanonical(exactReplay), digestCanonical(redSlot));
  await assert.rejects(() => coordinator.runSlot({
    slotId: substitutedDirective0.slot_id, hostId: 'mini-m4-primary', ...substituted0,
    cadence: { index: '0', deadline_monotonic_ns: String(BASE_NS) },
  }), (error) => error instanceof Sector14Error && error.code === 'SLOT_DIRECTIVE_CAS_CONFLICT');

  redPosture = false;
  clockNs = BASE_NS + HOUR_NS;
  currentHead = '5'; currentHeight = '101';
  const successorDirective1 = store.successorSlotDirectives.get(advancement0.successor_slot_id);
  const slot1Artifacts = executionBindingArtifacts({
    directive: successorDirective1, runtime, authority: g0Authority, observedNs: clockNs,
    currentHeadSequence: currentHead, currentHeight,
    currentBlockHash: hex('block:101'), sector12_5BindingDigest, adoptedAnchor,
    provenanceKind: 'SECTOR14_VALIDATED_FINALITY',
  });
  for (const mutateRawReceipt of [
    (receipt) => { receipt.unreviewed = true; },
    (receipt) => { receipt.documentClass = 'UNTRUSTED_FINALITY_RECEIPT'; },
    (receipt) => { receipt.protocol = 'AGNG-SECTOR12.5-AIR-AEN-PUBLICATION-RING/0.0.0'; },
    (receipt) => { receipt.txHash = receipt.txHash.toLowerCase(); },
  ]) {
    const malformed = structuredClone(slot1Artifacts);
    mutateRawReceipt(malformed.slotExecutionProvenanceEvidence.sector12_5_full_finality_receipt);
    expectCode(() => validateExecutionArtifacts(malformed, {
      runtime, authority: g0Authority, sector12_5BindingDigest, adoptedAnchor, hostBindingDocument,
    }), 'SLOT_EXECUTION_FULL_FINALITY_RECEIPT');
  }
  const invalidP256Validation = structuredClone(slot1Artifacts);
  invalidP256Validation.slotExecutionProvenanceEvidence.signed_validation_wrapper.signature.value_base64 =
    Buffer.from('invalid-p256-finality-signature').toString('base64');
  refreshValidatedExecutionArtifacts(invalidP256Validation, g0Authority);
  expectCode(() => validateExecutionArtifacts(invalidP256Validation, {
    runtime, authority: g0Authority, sector12_5BindingDigest, adoptedAnchor, hostBindingDocument,
  }), 'SLOT_EXECUTION_PROVENANCE_SIGNATURE');
  const invalidG0Admission = structuredClone(slot1Artifacts);
  invalidG0Admission.slotExecutionProvenanceEvidence.finalized_aggregate
    .g0_aggregate_admission_proof.signature.value_base64 = Buffer.from('invalid-g0-admission-signature').toString('base64');
  refreshValidatedExecutionArtifacts(invalidG0Admission, g0Authority);
  expectCode(() => validateExecutionArtifacts(invalidG0Admission, {
    runtime, authority: g0Authority, sector12_5BindingDigest, adoptedAnchor, hostBindingDocument,
  }), 'SLOT_EXECUTION_PROVENANCE_SIGNATURE');
  const slot1Provider = executionProviderMetadata({
    scope: store.scope,
    loadCurrentSlotDirective: async () => ({
      directive: successorDirective1,
      admission_receipt: slot1Artifacts.slotDirectiveAdmissionReceipt,
    }),
    bindPendingDirectiveForExecution: async ({ directiveDigest }) => {
      assert.equal(directiveDigest, successorDirective1.directive_digest);
      return {
        receipt: slot1Artifacts.slotExecutionBindingReceipt,
        provenance_evidence: slot1Artifacts.slotExecutionProvenanceEvidence,
      };
    },
  });
  const slot1Source = new AbsoluteMonotonicSlotSource({
    clock, directiveProvider: slot1Provider, activationState: runtime.activation_state,
    intervalNs: DEFAULT_POLICY.interval_ns,
    allowedLatenessNs: DEFAULT_POLICY.allowed_lateness_ns,
    runtimeBindingDigest: runtime.runtime_binding_digest,
    sector12_5BindingDigest, adoptedPredecessorAnchorDigest: adoptedAnchorDigest,
    adoptedAnchorHeight: '100', adoptedAnchorBlockHash: hex('block:100'),
    hostBindingId: TEST_HOST_BINDING_ID, finalityAdapterExecutableDigest: TEST_FINALITY_ADAPTER_EXECUTABLE,
    finalityAdapterConfigurationDigest: TEST_FINALITY_ADAPTER_CONFIGURATION,
    finalityVerificationKeyFingerprint: TEST_FINALITY_VERIFICATION_KEY, hostBindingDocument,
    runtimeDocument: runtime,
    trustedG0PublicKeyFingerprint: g0Authority.fingerprint,
  });
  const dueSlot1 = await slot1Source.nextDueSlot();
  assert.equal(dueSlot1.slotDirectiveDigest, successorDirective1.directive_digest);
  assert.equal(dueSlot1.binding.aen_event_head_sequence, '5');
  assert.equal(dueSlot1.binding.finalized_height, '101');
  const proofSubstitution = structuredClone(dueSlot1);
  proofSubstitution.slotExecutionBindingReceipt.payload.finality_provenance.finality_projection_digest = hex('swapped-finality-projection');
  proofSubstitution.slotExecutionBindingReceipt.signature.signed_payload_digest = digestCanonical(
    proofSubstitution.slotExecutionBindingReceipt.payload,
  );
  proofSubstitution.slotExecutionBindingReceiptDigest = digestCanonical(proofSubstitution.slotExecutionBindingReceipt);
  await assert.rejects(
    coordinator.runSlot(proofSubstitution),
    (error) => error instanceof Sector14Error && error.code === 'SLOT_EXECUTION_BINDING_SIGNATURE',
    'a finality proof substitution is rejected even when scalar height/hash are unchanged',
  );
  const greenSlot = await coordinator.runSlot(dueSlot1);
  assert.equal(greenSlot.local_triad.publication_eligible, true);
  assert.equal(greenSlot.aggregate.aggregate_state, 'AEN_HOURLY_ATTESTATION_LOCAL_GREEN_CHAIN_PENDING');
  assert.equal(store.states.get('G0').last_sequence, '2');
  assert.equal(store.states.get('G0').runtime_binding_digest, runtime.runtime_binding_digest);

  const thirdDeadline = BASE_NS + 2n * HOUR_NS;
  clockNs = thirdDeadline;
  currentHead = '7'; currentHeight = '102';
  expireAfterG0Postcheck = true;
  const advancement1 = store.slotDirectiveAdvancements.get(successorDirective1.directive_digest);
  const successorDirective2 = store.successorSlotDirectives.get(advancement1.successor_slot_id);
  const slot2Artifacts = executionBindingArtifacts({
    directive: successorDirective2, runtime, authority: g0Authority, observedNs: thirdDeadline,
    currentHeadSequence: currentHead, currentHeight, currentBlockHash: hex('block:102'),
    sector12_5BindingDigest, adoptedAnchor, provenanceKind: 'SECTOR14_VALIDATED_FINALITY',
  });
  const delayedSlot = await coordinator.runSlot({
    slotId: successorDirective2.slot_id, hostId: 'mini-m4-primary', ...slot2Artifacts,
    cadence: { index: '2', deadline_monotonic_ns: String(thirdDeadline) },
  });
  assert.equal(delayedSlot.aggregate, null, 'a slow final authorization refresh cannot carry a once-green partial beyond grace');
  assert.equal(delayedSlot.local_triad.state, 'LOCAL_TRIAD_ADMITTED_NOT_PUBLIC');
  assert.ok(delayedSlot.roots.every((root) => root.admission.status === 'RED_GAP'));
  assert.ok(delayedSlot.roots.every((root) => root.commit_timing_receipt?.state === 'LOCAL_HW_RED_COMMIT_DEADLINE_EXPIRED'));
  assert.equal(store.states.get('A0').last_sequence, '3');
  assert.equal(store.states.get('A0').status, 'RED_GAP');
  assert.equal(store.states.get('A0').next_deadline_monotonic_ns, String(thirdDeadline + HOUR_NS));
});

test('stale execution binding closes every precommit crash phase once as an atomic nonpublic RED_GAP', async () => {
  const crashPoints = ['EXECUTION_RECEIPT_ONLY', 'MANIFEST', 'A0_PARTIAL', 'ALL_PARTIALS_PRECOMMIT'];
  for (const crashPoint of crashPoints) {
    const authority = edAuthority();
    const runtime = runtimeFixture();
    const sector12_5BindingDigest = hex('sector12.5-binding');
    const hostBindingDocument = testFinalityHostBinding(runtime, authority, sector12_5BindingDigest);
    runtime.host_binding_digest = digestCanonical(hostBindingDocument);
    runtime.binding.host_binding_digest = runtime.host_binding_digest;
    runtime.runtime_binding_digest = deriveRuntimeBindingDigest(runtime);
    const adoptedAnchor = testAdoptedAnchor(runtime, sector12_5BindingDigest);
    const directive = makeDurableDirective({
      binding: currentBinding(runtime), index: 0, deadline: BASE_NS, scope: 'SHADOW_STAGING',
    });
    const artifacts = executionBindingArtifacts({
      directive, runtime, authority, observedNs: BASE_NS, currentHeadSequence: '3',
      sector12_5BindingDigest, adoptedAnchor,
    });
    const store = new MemoryCoordinatorStore({
      writerBindingDigest: runtime.writer_binding.writer_binding_digest,
      scope: 'SHADOW_STAGING',
    });
    store.pendingSlotDirectiveDigests.set(directive.slot_id, directive.directive_digest);
    const slotBinding = {
      slot_directive_digest: artifacts.slotDirectiveDigest,
      slot_directive_admission_receipt_digest: artifacts.slotDirectiveAdmissionReceiptDigest,
      slot_execution_binding_receipt_digest: artifacts.slotExecutionBindingReceiptDigest,
      slot_execution_provenance_evidence_digest: artifacts.slotExecutionProvenanceEvidenceDigest,
      finality_provenance_digest: digestCanonical(artifacts.slotExecutionBindingReceipt.payload.finality_provenance),
    };
    if (crashPoint !== 'EXECUTION_RECEIPT_ONLY') {
      await store.storeSharedEvidence(directive.slot_id, makeEvidence({
        runtimeConfigDigest: runtime.runtime_binding_digest,
        slotBinding,
      }));
    }
    if (['A0_PARTIAL', 'ALL_PARTIALS_PRECOMMIT'].includes(crashPoint)) {
      await store.loadOrCreateSlotPlan({
        schema: 'agng.sector14.slot-plan.v1', slot_id: directive.slot_id,
        slot_directive_digest: directive.directive_digest, crash_fixture: crashPoint,
      });
      const roots = crashPoint === 'A0_PARTIAL' ? ['A0'] : ['A0', 'C0', 'G0'];
      for (const rootId of roots) {
        await store.storeRootPhase(directive.slot_id, rootId, 'SIGNED_PARTIAL', {
          schema: 'agng.sector14.signed-partial-phase.v1', slot_id: directive.slot_id,
          root_id: rootId, idempotency_key: `crash:${rootId}`,
        });
      }
    }
    let clockNs = BASE_NS + BigInt(DEFAULT_POLICY.allowed_lateness_ns) + 1n;
    const clock = {
      provider: 'NATIVE_SECTOR14_MACH_CONTINUOUS_TIME',
      continuousNs: async () => String(clockNs), bootSessionId: async () => directive.boot_session_id,
      utcNow: async () => '2026-08-30T17:02:00.001Z', waitNs: async () => {},
    };
    const forbidden = async () => assert.fail('stale closure must not collect, sign, PRECHECK, or POSTCHECK');
    const coordinator = new Sector14Coordinator({
      store,
      evidenceCollector: { collectSharedEvidence: forbidden },
      signer: { sign: forbidden },
      verifier: { runtime: 'IN_PROCESS_TEST_ONLY', precheck: forbidden, postcheck: forbidden },
      clock,
      hostBindingDocument,
      runtimeDocument: runtime,
      policy: DEFAULT_POLICY,
      verifierOptions: { ...testVerifierOptions },
    });
    const input = {
      slotId: directive.slot_id, hostId: directive.host_id, ...artifacts,
      cadence: {
        index: directive.cadence_index, deadline_monotonic_ns: directive.deadline_monotonic_ns,
        gap_detected: true, missed_intervals: '1', stale_execution_binding_resume: true,
      },
    };
    const closed = await coordinator.runSlot(input);
    assert.equal(closed.closure_receipt.state, 'STALE_EXECUTION_BINDING_RED_GAP_DURABLY_CLOSED');
    assert.equal(closed.closure_receipt.reason, 'STALE_EXECUTION_BINDING');
    assert.equal(closed.closure_receipt.no_public_commitment, true);
    assert.equal(closed.aggregate_gap_receipt.state, 'LOCAL_TRIAD_RED_GAP');
    assert.equal(closed.root_gap_receipts.length, 3);
    assert.ok(closed.root_gap_receipts.every((receipt) => receipt.reason === 'STALE_EXECUTION_BINDING'));
    assert.equal(closed.successor_slot_directive.cadence_index, '1');
    assert.equal(store.aggregates.size, 0, 'stale closure never creates a public aggregate');
    assert.ok(['A0', 'C0', 'G0'].every((rootId) => store.states.get(rootId).status === 'RED_GAP'));
    const closureValidationOptions = {
      directive,
      directiveAdmissionReceipt: artifacts.slotDirectiveAdmissionReceipt,
      executionBindingReceipt: artifacts.slotExecutionBindingReceipt,
      provenanceEvidence: artifacts.slotExecutionProvenanceEvidence,
      rootGapReceipts: closed.root_gap_receipts,
      aggregateGapReceipt: closed.aggregate_gap_receipt,
      successorDirective: closed.successor_slot_directive,
      successorDirectiveAdmissionReceipt: closed.successor_slot_directive_admission_receipt,
      previousRootStates: closed.previous_root_states,
      nextRootStates: closed.next_root_states,
      persistedEvidenceManifest: closed.persisted_evidence_manifest,
      persistedSlotPlan: closed.persisted_slot_plan,
      persistedPartialPhases: closed.persisted_partial_phases,
    };
    assert.equal(validateStaleSlotDirectiveGapClosure(closed.closure_receipt, closureValidationOptions).slot_id, directive.slot_id);
    const wrongExecution = {
      ...artifacts.slotExecutionBindingReceipt,
      payload: { ...artifacts.slotExecutionBindingReceipt.payload, observed_boot_session_id: 'wrong-boot' },
    };
    expectCode(() => validateStaleSlotDirectiveGapClosure({
      ...closed.closure_receipt,
      slot_execution_binding_receipt_digest: digestCanonical(wrongExecution),
    }, { ...closureValidationOptions, executionBindingReceipt: wrongExecution }), 'STALE_SLOT_CLOSURE_EXECUTION_JOIN');
    const wrongProvenance = {
      ...artifacts.slotExecutionProvenanceEvidence,
      kind: 'SECTOR14_VALIDATED_FINALITY',
    };
    expectCode(() => validateStaleSlotDirectiveGapClosure({
      ...closed.closure_receipt,
      slot_execution_provenance_evidence_digest: digestCanonical(wrongProvenance),
    }, { ...closureValidationOptions, provenanceEvidence: wrongProvenance }), 'STALE_SLOT_CLOSURE_EXECUTION_JOIN');
    const replay = await coordinator.runSlot(input);
    assert.equal(digestCanonical(replay), digestCanonical(closed), 'same stale close is exactly idempotent');
    assert.equal(store.staleSlotDirectiveGapClosures.size, 1);
    clockNs += 1n;
  }

  const authority = edAuthority();
  const runtime = runtimeFixture();
  const sector12_5BindingDigest = hex('sector12.5-binding');
  const hostBindingDocument = testFinalityHostBinding(runtime, authority, sector12_5BindingDigest);
  runtime.host_binding_digest = digestCanonical(hostBindingDocument);
  runtime.binding.host_binding_digest = runtime.host_binding_digest;
  runtime.runtime_binding_digest = deriveRuntimeBindingDigest(runtime);
  const adoptedAnchor = testAdoptedAnchor(runtime, sector12_5BindingDigest);
  const directive = makeDurableDirective({
    binding: currentBinding(runtime), index: 0, deadline: BASE_NS, scope: 'SHADOW_STAGING',
  });
  const artifacts = executionBindingArtifacts({
    directive, runtime, authority, observedNs: BASE_NS, currentHeadSequence: '3',
    sector12_5BindingDigest, adoptedAnchor,
  });
  const store = new MemoryCoordinatorStore({ writerBindingDigest: runtime.writer_binding.writer_binding_digest });
  store.pendingSlotDirectiveDigests.set(directive.slot_id, directive.directive_digest);
  const clock = {
    provider: 'NATIVE_SECTOR14_MACH_CONTINUOUS_TIME',
    continuousNs: async () => String(BASE_NS + BigInt(DEFAULT_POLICY.allowed_lateness_ns)),
    bootSessionId: async () => directive.boot_session_id,
    utcNow: async () => '2026-08-30T17:02:00.000Z', waitNs: async () => {},
  };
  const forbidden = async () => assert.fail('premature stale close must fail before effect adapters');
  const coordinator = new Sector14Coordinator({
    store, evidenceCollector: { collectSharedEvidence: forbidden }, signer: { sign: forbidden },
    verifier: { runtime: 'IN_PROCESS_TEST_ONLY', precheck: forbidden, postcheck: forbidden }, clock,
    hostBindingDocument, runtimeDocument: runtime, policy: DEFAULT_POLICY,
    verifierOptions: { ...testVerifierOptions },
  });
  await assert.rejects(() => coordinator.runSlot({
    slotId: directive.slot_id, hostId: directive.host_id, ...artifacts,
    cadence: {
      index: '0', deadline_monotonic_ns: String(BASE_NS), gap_detected: false,
      missed_intervals: '0', stale_execution_binding_resume: true,
    },
  }), (error) => error instanceof Sector14Error && error.code === 'STALE_SLOT_CLOSURE_NOT_OVERDUE');
});
