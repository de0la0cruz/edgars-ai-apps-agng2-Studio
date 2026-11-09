import { createPublicKey, verify as verifySignature } from 'node:crypto';
import { canonicalLine, deepCloneCanonical, digestCanonical, sha256Hex } from './canonical.mjs';
import { fail } from './errors.mjs';
import { assertSqliteConnectionGuards } from './sqlite-guards.mjs';
import { finalizeAggregate, validateAggregatePublicCommitment } from './public-commitment.mjs';
import { validateAuthorizationStatusReceipt } from './liveness-receipts.mjs';

const DECIMAL = /^(0|[1-9][0-9]*)$/u;
const HEX = /^[0-9a-f]{64}$/u;
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/u;
const UPPER_HEX = /^[0-9A-F]{64}$/u;
const FULL_SECTOR12_5_KEYS = Object.freeze([
  'schemaVersion', 'documentClass', 'protocol', 'finalityId', 'attemptId', 'releaseSha256',
  'txHash', 'chainId', 'observedAtUtc', 'commit', 'stateReadback', 'lightClient',
  'nextHeader', 'closure', 'authorityAssertions',
]);
const DIRECTIVE_KEYS = Object.freeze([
  'schema',
  'authority',
  'store_scope',
  'durability',
  'directive_status',
  'slot_id',
  'host_id',
  'boot_session_id',
  'cadence_index',
  'deadline_monotonic_ns',
  'binding',
  'directive_digest',
]);

function exactKeys(value, expected, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    fail('SLOT_DIRECTIVE_SCHEMA', `${label} must be an object`);
  }
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  if (actual.length !== wanted.length || actual.some((key, index) => key !== wanted[index])) {
    fail('SLOT_DIRECTIVE_SCHEMA', `${label} has missing or extra fields`);
  }
}

export function validateDurableSlotDirective(value, {
  expectedScope,
  intervalNs,
} = {}) {
  let directive;
  try {
    directive = deepCloneCanonical(value);
  } catch (error) {
    fail('SLOT_DIRECTIVE_SCHEMA', `Slot directive is not canonicalizable: ${error.message}`);
  }
  exactKeys(directive, DIRECTIVE_KEYS, 'slotDirective');
  if (directive.schema !== 'agng.sector14.durable-slot-directive.v1' ||
      directive.authority !== 'MINI/G0' ||
      directive.durability !== 'G0_ATOMIC_DURABLE_SLOT_DIRECTIVE' ||
      directive.directive_status !== 'PENDING' ||
      directive.store_scope !== expectedScope) {
    fail('SLOT_DIRECTIVE_IDENTITY', 'Slot directive identity, state, or G0 store scope is invalid');
  }
  if (typeof directive.host_id !== 'string' || directive.host_id.length < 1 ||
      typeof directive.boot_session_id !== 'string' || directive.boot_session_id.length < 1 ||
      !DECIMAL.test(directive.cadence_index) || !DECIMAL.test(directive.deadline_monotonic_ns) ||
      !HEX.test(directive.directive_digest)) {
    fail('SLOT_DIRECTIVE_SCHEMA', 'Slot directive identifiers, decimal fields, or digest are invalid');
  }
  const { directive_digest: claimedDigest, ...body } = directive;
  if (digestCanonical(body) !== claimedDigest) {
    fail('SLOT_DIRECTIVE_DIGEST', 'Slot directive digest does not bind the exact durable directive');
  }
  const binding = directive.binding;
  exactKeys(binding, [
    'activated', 'host_id', 'host_binding_digest', 'policy_digest', 'g0_writer_binding_digest',
    'cadence_anchor_monotonic_ns', 'cadence_boot_session_id', 'signer_key_fingerprint',
    'aen_epoch_id', 'aen_fence', 'aen_event_head_sequence', 'aen_event_head_digest',
    'chain_id', 'finalized_height', 'finalized_block_hash',
  ], 'slotDirective.binding');
  if (binding.activated !== true || binding.host_id !== directive.host_id ||
      binding.cadence_boot_session_id !== directive.boot_session_id ||
      !DECIMAL.test(binding.cadence_anchor_monotonic_ns)) {
    fail('SLOT_DIRECTIVE_BINDING', 'Slot directive does not contain its exact active host/cadence binding');
  }
  for (const key of [
    'host_binding_digest', 'policy_digest', 'g0_writer_binding_digest', 'signer_key_fingerprint',
    'aen_event_head_digest', 'finalized_block_hash',
  ]) if (!HEX.test(binding[key])) fail('SLOT_DIRECTIVE_BINDING', `slotDirective.binding.${key} must be 64 lowercase hex`);
  for (const key of [
    'cadence_anchor_monotonic_ns', 'aen_fence', 'aen_event_head_sequence', 'finalized_height',
  ]) if (!DECIMAL.test(binding[key])) fail('SLOT_DIRECTIVE_BINDING', `slotDirective.binding.${key} must be canonical decimal`);
  for (const key of ['host_id', 'cadence_boot_session_id', 'aen_epoch_id', 'chain_id']) {
    if (typeof binding[key] !== 'string' || binding[key].length === 0) {
      fail('SLOT_DIRECTIVE_BINDING', `slotDirective.binding.${key} must be nonempty`);
    }
  }
  const index = BigInt(directive.cadence_index);
  const interval = BigInt(intervalNs);
  const expectedDeadline = BigInt(binding.cadence_anchor_monotonic_ns) + index * interval;
  if (BigInt(directive.deadline_monotonic_ns) !== expectedDeadline) {
    fail('SLOT_DIRECTIVE_CADENCE', 'Durable directive deadline is off the absolute cadence');
  }
  const bootDigest = digestCanonical(directive.boot_session_id).slice(0, 24);
  if (directive.slot_id !== `hourly:${bootDigest}:${directive.cadence_index}`) {
    fail('SLOT_DIRECTIVE_SLOT_ID', 'Durable directive slot ID does not bind boot session and cadence index');
  }
  return directive;
}

export function validateDurableSlotDirectiveAdmissionReceipt(value, directive) {
  let receipt;
  try { receipt = deepCloneCanonical(value); }
  catch (error) { fail('SLOT_DIRECTIVE_ADMISSION_SCHEMA', `Slot directive admission receipt is not canonicalizable: ${error.message}`); }
  exactKeys(receipt, [
    'schema', 'protocol', 'state', 'directive_digest',
    'predecessor_aen_event_head_sequence', 'predecessor_aen_event_head_digest',
    'advancement_event_id', 'advancement_event_sequence', 'advancement_event_hash',
    'admission_event_id', 'admission_event_sequence', 'admission_event_hash',
    'post_admission_aen_event_head_sequence', 'post_admission_aen_event_head_digest',
    'g0_writer_binding_digest',
  ], 'slotDirectiveAdmissionReceipt');
  if (receipt.schema !== 'agng.sector14.durable-slot-directive-admission-receipt.v1' ||
      receipt.protocol !== 'AGNG-SECTOR14-DURABLE-SLOT-DIRECTIVE-ADMISSION/1.0' ||
      receipt.state !== 'DURABLE_SLOT_DIRECTIVE_ADMITTED_CURRENT') {
    fail('SLOT_DIRECTIVE_ADMISSION_IDENTITY', 'Slot directive admission receipt identity/state is invalid');
  }
  for (const key of [
    'directive_digest', 'predecessor_aen_event_head_digest', 'advancement_event_hash',
    'admission_event_hash', 'post_admission_aen_event_head_digest', 'g0_writer_binding_digest',
  ]) if (!HEX.test(receipt[key])) fail('SLOT_DIRECTIVE_ADMISSION_SCHEMA', `${key} must be 64 lowercase hex`);
  for (const key of [
    'predecessor_aen_event_head_sequence', 'advancement_event_sequence',
    'admission_event_sequence', 'post_admission_aen_event_head_sequence',
  ]) if (!DECIMAL.test(receipt[key])) fail('SLOT_DIRECTIVE_ADMISSION_SCHEMA', `${key} must be canonical decimal`);
  for (const key of ['advancement_event_id', 'admission_event_id']) {
    if (typeof receipt[key] !== 'string' || receipt[key].length === 0) fail('SLOT_DIRECTIVE_ADMISSION_SCHEMA', `${key} must be nonempty`);
  }
  const predecessorSequence = BigInt(receipt.predecessor_aen_event_head_sequence);
  const advancementSequence = BigInt(receipt.advancement_event_sequence);
  const admissionSequence = BigInt(receipt.admission_event_sequence);
  if (!directive || receipt.directive_digest !== directive.directive_digest ||
      receipt.predecessor_aen_event_head_sequence !== directive.binding?.aen_event_head_sequence ||
      receipt.predecessor_aen_event_head_digest !== directive.binding?.aen_event_head_digest ||
      receipt.g0_writer_binding_digest !== directive.binding?.g0_writer_binding_digest ||
      advancementSequence !== predecessorSequence + 1n || admissionSequence !== advancementSequence + 1n ||
      receipt.post_admission_aen_event_head_sequence !== receipt.admission_event_sequence ||
      receipt.post_admission_aen_event_head_digest !== receipt.admission_event_hash) {
    fail('SLOT_DIRECTIVE_ADMISSION_JOIN', 'Admission receipt does not prove the noncyclic predecessor→advancement→directive-admission event chain');
  }
  return receipt;
}

export function deriveAdoptedPredecessorFinalityAnchorDigest(hostBinding, enforcementAdmissionRecordDigest) {
  const chain = hostBinding?.chain;
  if (!chain || !HEX.test(enforcementAdmissionRecordDigest)) {
    fail('ADOPTED_ANCHOR_BINDING_REQUIRED', 'Adopted predecessor finality anchor requires exact host-binding and enforcement-admission digests');
  }
  return digestCanonical({
    schema: 'agng.sector14.adopted-predecessor-finality-anchor.v1',
    host_binding_digest: digestCanonical(hostBinding),
    enforcement_admission_record_digest: enforcementAdmissionRecordDigest,
    chain_id: chain.chain_id,
    trusted_height: chain.trusted_height,
    trusted_header_hash: chain.trusted_header_hash,
    trusted_validator_set_hash: chain.trusted_validator_set_hash,
    trusted_app_hash: chain.trusted_app_hash,
    light_client_configuration_digest: chain.light_client_configuration_digest_sha256,
    sector12_5_binding_digest: chain.sector12_5_binding_digest_sha256,
    sector12_5_finality_adapter_executable_digest: chain.sector12_5_finality_adapter_executable_digest_sha256,
    sector12_5_finality_adapter_configuration_digest: chain.sector12_5_finality_adapter_configuration_digest_sha256,
    finality_receipt_verification_key_fingerprint: chain.finality_receipt_verification_key_fingerprint_sha256,
  });
}

function validateSlotExecutionProvenanceEvidence(receipt, evidence, {
  directive,
  expectedHostBindingId,
  expectedFinalityAdapterExecutableDigest,
  expectedFinalityAdapterConfigurationDigest,
  expectedFinalityVerificationKeyFingerprint,
  expectedHostBindingDocument,
  expectedRuntimeDocument,
} = {}) {
  const payload = receipt.payload;
  const provenance = payload.finality_provenance;
  const commonKeys = [
    'kind', 'finality_ancestry_validation_admission',
    'slot_start_authorization_status_receipt',
    'slot_start_latest_authorization_state_events',
  ];
  const anchor = provenance.kind === 'ADOPTED_ANCHOR_BOOTSTRAP';
  exactKeys(evidence, anchor
    ? [...commonKeys, 'adopted_predecessor_anchor', 'predecessor_anchor_validation_admission', 'predecessor_anchor_adoption']
    : [...commonKeys, 'aggregate_commitment', 'finalized_aggregate', 'finality_projection',
      'sector12_5_full_finality_receipt', 'signed_validation_wrapper', 'finality_validation_admission'],
  'slotExecutionProvenanceEvidence');
  if (evidence.kind !== provenance.kind) {
    fail('SLOT_EXECUTION_PROVENANCE_SUBSTITUTION', 'Execution provenance evidence uses a different source branch');
  }
  // The due-time binding is only executable when the exact, signed SLOT_START
  // authorization observation is part of the immutable provenance object.  A
  // digest alone would not prove its temporal lease, boot, latest-state, or
  // effect-subject joins.
  if (!expectedRuntimeDocument) {
    fail('SLOT_EXECUTION_AUTHORIZATION_RUNTIME_REQUIRED', 'Execution provenance requires the exact adopted runtime document');
  }
  const executionCurrentBinding = {
    activated: true,
    host_id: payload.host_id,
    host_binding_digest: payload.host_binding_digest,
    policy_digest: payload.policy_digest,
    g0_writer_binding_digest: payload.g0_writer_binding_digest,
    cadence_anchor_monotonic_ns: payload.cadence_anchor_monotonic_ns,
    cadence_boot_session_id: payload.cadence_boot_session_id,
    signer_key_fingerprint: payload.signer_key_fingerprint,
    aen_epoch_id: payload.aen_epoch_id,
    aen_fence: payload.aen_fence,
    aen_event_head_sequence: payload.aen_event_head_sequence,
    aen_event_head_digest: payload.aen_event_head_digest,
    chain_id: payload.chain_id,
    finalized_height: payload.finalized_height,
    finalized_block_hash: payload.finalized_block_hash,
  };
  const slotStartWrapper = evidence.slot_start_authorization_status_receipt;
  if (digestCanonical(slotStartWrapper) !== payload.authorization_status_receipt_digest) {
    fail('SLOT_EXECUTION_AUTHORIZATION_SUBSTITUTION', 'Execution binding does not reference the exact embedded SLOT_START authorization receipt');
  }
  try {
    validateAuthorizationStatusReceipt(slotStartWrapper, {
      hostBindingDocument: expectedHostBindingDocument,
      currentBinding: executionCurrentBinding,
      policyDigest: payload.policy_digest,
      runtimeBindingDigest: payload.runtime_binding_digest,
      currentBootSessionId: payload.observed_boot_session_id,
      currentMonotonicNs: payload.observed_monotonic_ns,
      nowUtc: payload.observed_utc,
      expectedPurpose: 'SLOT_START',
      expectedEffectSubjectDigest: directive.directive_digest,
      expectedEffectSubjectType: 'DURABLE_SLOT_DIRECTIVE',
      expectedEnforcementAdmissionRecordDigest: payload.enforcement_admission_record_digest,
      latestAuthorizationStateEvents: evidence.slot_start_latest_authorization_state_events,
      runtimeDocument: expectedRuntimeDocument,
    });
  } catch (error) {
    fail('SLOT_EXECUTION_AUTHORIZATION_INVALID', `SLOT_START authorization is not an exact fresh executable lease: ${error.message}`);
  }
  const ancestry = evidence.finality_ancestry_validation_admission;
  exactKeys(ancestry, [
    'schema', 'state', 'directive_digest', 'binding_id', 'source_kind', 'source_digest',
    'floor_chain_id', 'floor_height', 'floor_block_hash', 'selected_chain_id',
    'selected_height', 'selected_block_hash', 'sector12_5_binding_digest',
    'finality_adapter_executable_digest',
  ], 'slotExecutionProvenanceEvidence.finality_ancestry_validation_admission');
  const selectedSourceDigest = anchor
    ? provenance.adopted_predecessor_anchor_digest
    : provenance.finality_validation_admission_digest;
  if (ancestry.schema !== 'agng.sector14.finality-ancestry-validation-admission.v1' ||
      ancestry.state !== 'FINALITY_ANCESTRY_VALIDATED' ||
      digestCanonical(ancestry) !== payload.finality_ancestry_validation_admission_digest ||
      ancestry.directive_digest !== directive.directive_digest || ancestry.binding_id !== expectedHostBindingId ||
      ancestry.source_kind !== provenance.kind || ancestry.source_digest !== selectedSourceDigest ||
      ancestry.floor_chain_id !== directive.binding.chain_id ||
      ancestry.floor_height !== directive.binding.finalized_height ||
      ancestry.floor_block_hash !== directive.binding.finalized_block_hash ||
      ancestry.selected_chain_id !== payload.chain_id || ancestry.selected_height !== payload.finalized_height ||
      ancestry.selected_block_hash !== payload.finalized_block_hash ||
      ancestry.sector12_5_binding_digest !== payload.sector12_5_binding_digest ||
      ancestry.finality_adapter_executable_digest !== expectedFinalityAdapterExecutableDigest) {
    fail('SLOT_EXECUTION_ANCESTRY_SUBSTITUTION', 'Finality ancestry admission does not exactly join directive floor, selected source, host binding, and measured adapter');
  }
  if (anchor) {
    const adopted = evidence.adopted_predecessor_anchor;
    exactKeys(adopted, [
      'schema', 'host_binding_digest', 'enforcement_admission_record_digest', 'chain_id',
      'trusted_height', 'trusted_header_hash', 'trusted_validator_set_hash', 'trusted_app_hash',
      'light_client_configuration_digest', 'sector12_5_binding_digest',
      'sector12_5_finality_adapter_executable_digest',
      'sector12_5_finality_adapter_configuration_digest',
      'finality_receipt_verification_key_fingerprint',
    ], 'slotExecutionProvenanceEvidence.adopted_predecessor_anchor');
    const validation = evidence.predecessor_anchor_validation_admission;
    exactKeys(validation, [
      'schema', 'state', 'anchor_digest', 'host_binding_digest', 'enforcement_admission_record_digest',
      'chain_id', 'trusted_height', 'trusted_header_hash', 'trusted_validator_set_hash', 'trusted_app_hash',
      'light_client_configuration_digest', 'sector12_5_binding_digest', 'finality_adapter_executable_digest',
      'finality_adapter_configuration_digest', 'verification_key_fingerprint',
    ], 'slotExecutionProvenanceEvidence.predecessor_anchor_validation_admission');
    const adoption = evidence.predecessor_anchor_adoption;
    exactKeys(adoption, [
      'schema', 'state', 'anchor_digest', 'validation_admission_digest', 'binding_id',
      'host_binding_digest', 'enforcement_admission_record_digest',
    ], 'slotExecutionProvenanceEvidence.predecessor_anchor_adoption');
    const anchorDigest = digestCanonical(adopted);
    const validationDigest = digestCanonical(validation);
    if (adopted.schema !== 'agng.sector14.adopted-predecessor-finality-anchor.v1' ||
        anchorDigest !== provenance.adopted_predecessor_anchor_digest ||
        adopted.host_binding_digest !== payload.host_binding_digest ||
        adopted.enforcement_admission_record_digest !== payload.enforcement_admission_record_digest ||
        adopted.chain_id !== payload.chain_id || adopted.trusted_height !== payload.finalized_height ||
        adopted.trusted_header_hash !== payload.finalized_block_hash ||
        adopted.sector12_5_binding_digest !== payload.sector12_5_binding_digest ||
        adopted.sector12_5_finality_adapter_executable_digest !== expectedFinalityAdapterExecutableDigest ||
        adopted.sector12_5_finality_adapter_configuration_digest !== expectedFinalityAdapterConfigurationDigest ||
        adopted.finality_receipt_verification_key_fingerprint !== expectedFinalityVerificationKeyFingerprint ||
        validation.schema !== 'agng.sector14.predecessor-anchor-validation-admission.v1' ||
        validation.state !== 'ADOPTED_PREDECESSOR_ANCHOR_CRYPTOGRAPHICALLY_VALIDATED' ||
        validation.anchor_digest !== anchorDigest || validation.host_binding_digest !== adopted.host_binding_digest ||
        validation.enforcement_admission_record_digest !== adopted.enforcement_admission_record_digest ||
        validation.chain_id !== adopted.chain_id || validation.trusted_height !== adopted.trusted_height ||
        validation.trusted_header_hash !== adopted.trusted_header_hash ||
        validation.trusted_validator_set_hash !== adopted.trusted_validator_set_hash ||
        validation.trusted_app_hash !== adopted.trusted_app_hash ||
        validation.light_client_configuration_digest !== adopted.light_client_configuration_digest ||
        validation.sector12_5_binding_digest !== adopted.sector12_5_binding_digest ||
        validation.finality_adapter_executable_digest !== expectedFinalityAdapterExecutableDigest ||
        validation.finality_adapter_configuration_digest !== expectedFinalityAdapterConfigurationDigest ||
        validation.verification_key_fingerprint !== expectedFinalityVerificationKeyFingerprint ||
        validationDigest !== provenance.predecessor_anchor_validation_admission_digest ||
        adoption.schema !== 'agng.sector14.predecessor-anchor-adoption.v1' ||
        adoption.state !== 'ADOPTED_PREDECESSOR_ANCHOR_CURRENT' ||
        adoption.anchor_digest !== anchorDigest || adoption.validation_admission_digest !== validationDigest ||
        adoption.binding_id !== expectedHostBindingId || adoption.host_binding_digest !== payload.host_binding_digest ||
        adoption.enforcement_admission_record_digest !== payload.enforcement_admission_record_digest ||
        digestCanonical(adoption) !== provenance.predecessor_anchor_adoption_event_digest) {
      fail('SLOT_EXECUTION_PROVENANCE_SUBSTITUTION', 'Bootstrap evidence does not exactly join the adopted anchor, measured validation, and G0 adoption event');
    }
    return evidence;
  }

  const aggregate = evidence.aggregate_commitment;
  try { validateAggregatePublicCommitment(aggregate); }
  catch (error) { fail('SLOT_EXECUTION_PROVENANCE_SUBSTITUTION', `Selected aggregate commitment is invalid: ${error.message}`); }
  const finalized = evidence.finalized_aggregate;
  const { finalized_aggregate_digest: finalizedClaim, ...finalizedBody } = finalized ?? {};
  const projection = evidence.finality_projection;
  const full = evidence.sector12_5_full_finality_receipt;
  const signedValidation = evidence.signed_validation_wrapper;
  const validationAdmission = evidence.finality_validation_admission;
  try {
    exactKeys(full, FULL_SECTOR12_5_KEYS, 'slotExecutionProvenanceEvidence.sector12_5_full_finality_receipt');
  } catch {
    fail('SLOT_EXECUTION_FULL_FINALITY_RECEIPT', 'Full Sector12.5 receipt has missing or extra top-level fields');
  }
  if (full.schemaVersion !== '1.0' || full.documentClass !== 'SECTOR12_5_CHAIN_FINALITY_RECEIPT' ||
      full.protocol !== 'AGNG-SECTOR12.5-AIR-AEN-PUBLICATION-RING/1.0.0' ||
      typeof full.finalityId !== 'string' || full.finalityId.length === 0 ||
      typeof full.attemptId !== 'string' || full.attemptId.length === 0 ||
      !HEX.test(full.releaseSha256) || !UPPER_HEX.test(full.txHash) || full.chainId !== payload.chain_id ||
      typeof full.observedAtUtc !== 'string' || !UTC.test(full.observedAtUtc) ||
      !Number.isFinite(Date.parse(full.observedAtUtc)) ||
      ['commit', 'stateReadback', 'lightClient', 'nextHeader', 'closure', 'authorityAssertions']
        .some((key) => !full[key] || typeof full[key] !== 'object' || Array.isArray(full[key]))) {
    fail('SLOT_EXECUTION_FULL_FINALITY_RECEIPT', 'Full Sector12.5 receipt has invalid exact top-level identity, uppercase TxHash, UTC, or typed object sections');
  }
  exactKeys(validationAdmission, [
    'schema', 'finality_receipt_digest', 'full_sector12_5_receipt_digest', 'commitment_digest',
    'sector12_5_binding_digest', 'signed_validation_wrapper_digest', 'validation_receipt_digest',
    'finalized_aggregate_digest', 'finality_adapter_executable_digest',
    'finality_adapter_configuration_digest', 'verification_key_fingerprint', 'state',
  ], 'slotExecutionProvenanceEvidence.finality_validation_admission');
  const projectionDigest = digestCanonical(projection);
  const fullDigest = digestCanonical(full);
  const signedValidationDigest = digestCanonical(signedValidation);
  if (aggregate.aggregate_commitment_digest !== provenance.aggregate_commitment_digest ||
      finalizedClaim !== provenance.finalized_aggregate_digest || digestCanonical(finalizedBody) !== finalizedClaim ||
      projectionDigest !== provenance.finality_projection_digest ||
      fullDigest !== provenance.sector12_5_full_finality_receipt_digest ||
      signedValidationDigest !== provenance.signed_validation_wrapper_digest ||
      digestCanonical(validationAdmission) !== provenance.finality_validation_admission_digest ||
      finalized.aggregate_commitment_digest !== aggregate.aggregate_commitment_digest ||
      digestCanonical(finalized.current_slot_finality) !== projectionDigest ||
      digestCanonical(finalized.sector12_5_validation) !== signedValidationDigest ||
      projection.aggregate_commitment_digest !== aggregate.aggregate_commitment_digest ||
      projection.chain_id !== payload.chain_id || projection.height !== payload.finalized_height ||
      projection.block_hash !== payload.finalized_block_hash ||
      projection.sector12_5_binding_digest !== payload.sector12_5_binding_digest ||
      projection.sector12_5_full_finality_receipt_digest !== fullDigest ||
      full.chainId !== payload.chain_id || full.observedAtUtc !== projection.sector12_5_observed_at_utc ||
      String(full.txHash).toLowerCase() !== projection.tx_hash || full.releaseSha256 !== projection.sector12_5_release_digest ||
      signedValidation.payload?.aggregate_commitment_digest !== aggregate.aggregate_commitment_digest ||
      signedValidation.payload?.finality_projection_digest !== projectionDigest ||
      signedValidation.payload?.sector12_5_binding_digest !== payload.sector12_5_binding_digest ||
      signedValidation.payload?.sector12_5_full_finality_receipt_digest !== fullDigest ||
      signedValidation.payload?.validator_implementation_digest !== expectedFinalityAdapterExecutableDigest ||
      signedValidation.payload?.validator_configuration_digest !== expectedFinalityAdapterConfigurationDigest ||
      signedValidation.signer?.public_key_fingerprint_sha256 !== expectedFinalityVerificationKeyFingerprint ||
      validationAdmission.schema !== 'agng.sector14.sector12_5-finality-validation-admission.v1' ||
      validationAdmission.state !== 'SECTOR12_5_FINALITY_CRYPTOGRAPHICALLY_VALIDATED' ||
      validationAdmission.finality_receipt_digest !== projectionDigest ||
      validationAdmission.full_sector12_5_receipt_digest !== fullDigest ||
      validationAdmission.commitment_digest !== aggregate.aggregate_commitment_digest ||
      validationAdmission.sector12_5_binding_digest !== payload.sector12_5_binding_digest ||
      validationAdmission.signed_validation_wrapper_digest !== signedValidationDigest ||
      validationAdmission.finalized_aggregate_digest !== finalizedClaim ||
      validationAdmission.finality_adapter_executable_digest !== expectedFinalityAdapterExecutableDigest ||
      validationAdmission.finality_adapter_configuration_digest !== expectedFinalityAdapterConfigurationDigest ||
      validationAdmission.verification_key_fingerprint !== expectedFinalityVerificationKeyFingerprint) {
    fail('SLOT_EXECUTION_PROVENANCE_SUBSTITUTION', 'Validated-finality evidence does not exactly join aggregate, projection, raw receipt, signed validation, admission, and host-bound adapter');
  }
  let reconstructed;
  try {
    reconstructed = finalizeAggregate(aggregate, projection, signedValidation, {
      hostBindingDocument: expectedHostBindingDocument,
      aggregateAdmissionProof: finalized.g0_aggregate_admission_proof,
    });
  } catch (error) {
    fail('SLOT_EXECUTION_PROVENANCE_SIGNATURE', `Validated-finality cryptographic reconstruction failed: ${error.message}`);
  }
  if (digestCanonical(reconstructed) !== digestCanonical(finalized)) {
    fail('SLOT_EXECUTION_PROVENANCE_SUBSTITUTION', 'Supplied finalized aggregate differs from the cryptographically reconstructed exact artifact');
  }
  return evidence;
}

const EXECUTION_PAYLOAD_KEYS = Object.freeze([
  'protocol', 'state', 'directive_digest', 'host_id', 'host_binding_digest',
  'runtime_binding_digest', 'policy_digest', 'g0_writer_binding_digest',
  'cadence_boot_session_id', 'cadence_anchor_monotonic_ns', 'signer_key_fingerprint',
  'aen_epoch_id', 'aen_fence', 'aen_event_head_sequence', 'aen_event_head_digest',
  'chain_id', 'finalized_height', 'finalized_block_hash',
  'sector12_5_binding_digest', 'finality_ancestry_validation_admission_digest',
  'finality_provenance',
  'observed_boot_session_id', 'observed_monotonic_ns', 'observed_utc',
  'authorization_status_receipt_digest', 'enforcement_admission_record_digest',
]);

export function validateSlotExecutionBindingReceipt(wrapper, {
  directive,
  directiveAdmissionReceipt,
  provenanceEvidence,
  trustedG0PublicKeyFingerprint,
  expectedRuntimeBindingDigest,
  expectedSector125BindingDigest,
  expectedAdoptedPredecessorAnchorDigest,
  expectedAdoptedAnchorHeight,
  expectedAdoptedAnchorBlockHash,
  expectedHostBindingId,
  expectedFinalityAdapterExecutableDigest,
  expectedFinalityAdapterConfigurationDigest,
  expectedFinalityVerificationKeyFingerprint,
  expectedHostBindingDocument,
  expectedRuntimeDocument,
  observationFloorMonotonicNs,
  observationCeilingMonotonicNs,
} = {}) {
  exactKeys(wrapper, ['schema', 'payload', 'signer', 'signature'], 'slotExecutionBindingReceipt');
  if (wrapper.schema !== 'agng.sector14.slot-execution-binding-receipt.v1') {
    fail('SLOT_EXECUTION_BINDING_SCHEMA', 'Slot execution binding wrapper schema is invalid');
  }
  exactKeys(wrapper.signer, ['algorithm', 'public_key_pem_base64', 'public_key_fingerprint_sha256'], 'slotExecutionBindingReceipt.signer');
  exactKeys(wrapper.signature, ['state', 'canonicalization', 'signed_payload_digest', 'value_base64'], 'slotExecutionBindingReceipt.signature');
  const payload = wrapper.payload;
  exactKeys(payload, EXECUTION_PAYLOAD_KEYS, 'slotExecutionBindingReceipt.payload');
  if (payload.protocol !== 'AGNG-SECTOR14-SLOT-EXECUTION-BINDING/1.0' ||
      payload.state !== 'SLOT_EXECUTION_BINDING_AUTHENTICATED_CURRENT' ||
      wrapper.signer.algorithm !== 'ED25519' || wrapper.signature.state !== 'SIGNED' ||
      wrapper.signature.canonicalization !== 'AGNG_SORTED_JSON_UTF8_LF_V1' ||
      wrapper.signature.signed_payload_digest !== digestCanonical(payload)) {
    fail('SLOT_EXECUTION_BINDING_IDENTITY', 'Execution binding protocol/state/signature metadata is invalid');
  }
  for (const key of ['host_id', 'cadence_boot_session_id', 'aen_epoch_id', 'chain_id', 'observed_boot_session_id']) {
    if (typeof payload[key] !== 'string' || payload[key].length === 0) fail('SLOT_EXECUTION_BINDING_SCHEMA', `${key} must be nonempty`);
  }
  for (const key of [
    'directive_digest', 'host_binding_digest', 'runtime_binding_digest', 'policy_digest',
    'g0_writer_binding_digest', 'signer_key_fingerprint', 'aen_event_head_digest',
    'finalized_block_hash', 'sector12_5_binding_digest',
    'finality_ancestry_validation_admission_digest', 'authorization_status_receipt_digest',
    'enforcement_admission_record_digest',
  ]) if (!HEX.test(payload[key])) fail('SLOT_EXECUTION_BINDING_SCHEMA', `${key} must be 64 lowercase hex`);
  if (payload.finality_provenance?.kind === 'ADOPTED_ANCHOR_BOOTSTRAP') {
    exactKeys(payload.finality_provenance, [
      'kind', 'adopted_predecessor_anchor_digest',
      'predecessor_anchor_validation_admission_digest',
      'predecessor_anchor_adoption_event_digest',
      'no_eligible_sector14_validated_finality_exists',
    ], 'slotExecutionBindingReceipt.payload.finality_provenance');
    for (const key of [
      'adopted_predecessor_anchor_digest', 'predecessor_anchor_validation_admission_digest',
      'predecessor_anchor_adoption_event_digest',
    ]) if (!HEX.test(payload.finality_provenance[key])) {
      fail('SLOT_EXECUTION_BINDING_SCHEMA', `finality_provenance.${key} must be 64 lowercase hex`);
    }
    if (payload.finality_provenance.no_eligible_sector14_validated_finality_exists !== true) {
      fail('SLOT_EXECUTION_BINDING_BOOTSTRAP_FALLBACK', 'Bootstrap anchor requires an in-snapshot proof that no eligible Sector14 validated finality exists');
    }
  } else if (payload.finality_provenance?.kind === 'SECTOR14_VALIDATED_FINALITY') {
    exactKeys(payload.finality_provenance, [
      'kind', 'aggregate_commitment_digest', 'finalized_aggregate_digest',
      'finality_projection_digest', 'sector12_5_full_finality_receipt_digest',
      'signed_validation_wrapper_digest', 'finality_validation_admission_digest',
    ], 'slotExecutionBindingReceipt.payload.finality_provenance');
    for (const key of [
      'aggregate_commitment_digest', 'finalized_aggregate_digest', 'finality_projection_digest',
      'sector12_5_full_finality_receipt_digest', 'signed_validation_wrapper_digest',
      'finality_validation_admission_digest',
    ]) if (!HEX.test(payload.finality_provenance[key])) {
      fail('SLOT_EXECUTION_BINDING_SCHEMA', `finality_provenance.${key} must be 64 lowercase hex`);
    }
  } else {
    fail('SLOT_EXECUTION_BINDING_SCHEMA', 'finality_provenance must be one exact bootstrap or Sector14 validated-finality variant');
  }
  for (const key of [
    'cadence_anchor_monotonic_ns', 'aen_fence', 'aen_event_head_sequence',
    'finalized_height', 'observed_monotonic_ns',
  ]) if (!DECIMAL.test(payload[key])) fail('SLOT_EXECUTION_BINDING_SCHEMA', `${key} must be canonical decimal`);
  if (typeof payload.observed_utc !== 'string' || !UTC.test(payload.observed_utc) ||
      !Number.isFinite(Date.parse(payload.observed_utc))) {
    fail('SLOT_EXECUTION_BINDING_SCHEMA', 'observed_utc must be an exact canonical UTC Z timestamp');
  }
  const pem = Buffer.from(wrapper.signer.public_key_pem_base64, 'base64');
  let publicKey;
  try { publicKey = createPublicKey(pem); } catch { fail('SLOT_EXECUTION_BINDING_SIGNATURE', 'Execution binding public key PEM is invalid'); }
  if (!HEX.test(trustedG0PublicKeyFingerprint) || wrapper.signer.public_key_fingerprint_sha256 !== trustedG0PublicKeyFingerprint ||
      sha256Hex(pem) !== trustedG0PublicKeyFingerprint || publicKey.asymmetricKeyType !== 'ed25519' ||
      !verifySignature(null, Buffer.from(canonicalLine(payload)), publicKey, Buffer.from(wrapper.signature.value_base64, 'base64'))) {
    fail('SLOT_EXECUTION_BINDING_SIGNATURE', 'Execution binding is not signed by the exact adopted G0 Ed25519 PEM key');
  }
  const floor = directive?.binding;
  if (!directive || payload.directive_digest !== directive.directive_digest ||
      payload.host_id !== directive.host_id || payload.host_binding_digest !== floor?.host_binding_digest ||
      payload.policy_digest !== floor?.policy_digest || payload.g0_writer_binding_digest !== floor?.g0_writer_binding_digest ||
      payload.cadence_boot_session_id !== directive.boot_session_id ||
      payload.cadence_anchor_monotonic_ns !== floor?.cadence_anchor_monotonic_ns ||
      payload.signer_key_fingerprint !== floor?.signer_key_fingerprint || payload.aen_epoch_id !== floor?.aen_epoch_id ||
      payload.chain_id !== floor?.chain_id || payload.runtime_binding_digest !== expectedRuntimeBindingDigest ||
      payload.sector12_5_binding_digest !== expectedSector125BindingDigest ||
      digestCanonical(expectedHostBindingDocument) !== payload.host_binding_digest) {
    fail('SLOT_EXECUTION_BINDING_STABLE_JOIN', 'Execution binding does not join the directive stable schedule/host/runtime/policy/writer anchors');
  }
  const currentFence = BigInt(payload.aen_fence);
  const floorFence = BigInt(floor.aen_fence);
  const currentHead = BigInt(payload.aen_event_head_sequence);
  const floorHead = BigInt(floor.aen_event_head_sequence);
  const currentHeight = BigInt(payload.finalized_height);
  const floorHeight = BigInt(floor.finalized_height);
  const admittedHead = BigInt(directiveAdmissionReceipt?.post_admission_aen_event_head_sequence ?? '-1');
  const observed = BigInt(payload.observed_monotonic_ns);
  const deadline = BigInt(directive.deadline_monotonic_ns);
  const observationFloor = observationFloorMonotonicNs === undefined
    ? deadline
    : BigInt(observationFloorMonotonicNs);
  const observationCeiling = observationCeilingMonotonicNs === undefined
    ? null
    : BigInt(observationCeilingMonotonicNs);
  if (currentFence < floorFence || currentHead < floorHead || currentHeight < floorHeight ||
      (currentFence === floorFence && currentHead === floorHead && payload.aen_event_head_digest !== floor.aen_event_head_digest) ||
      (currentHeight === floorHeight && payload.finalized_block_hash !== floor.finalized_block_hash) ||
      payload.observed_boot_session_id !== directive.boot_session_id ||
      observed < deadline || observed < observationFloor ||
      (observationCeiling !== null && observed > observationCeiling) ||
      admittedHead < 0n || currentHead < admittedHead ||
      (currentHead === admittedHead && payload.aen_event_head_digest !== directiveAdmissionReceipt.post_admission_aen_event_head_digest)) {
    fail('SLOT_EXECUTION_BINDING_ROLLBACK', 'Execution binding conflicts with the due execution window or rolls back directive/admission predecessor floors');
  }
  if (payload.finality_provenance.kind === 'ADOPTED_ANCHOR_BOOTSTRAP' &&
      (payload.finality_provenance.adopted_predecessor_anchor_digest !== expectedAdoptedPredecessorAnchorDigest ||
       payload.finalized_height !== expectedAdoptedAnchorHeight ||
       payload.finalized_block_hash !== expectedAdoptedAnchorBlockHash ||
       currentHeight !== floorHeight || payload.finalized_block_hash !== floor.finalized_block_hash)) {
    fail('SLOT_EXECUTION_BINDING_BOOTSTRAP_FALLBACK', 'Bootstrap anchor must equal the exact adopted host anchor and cannot advance height/hash');
  }
  validateSlotExecutionProvenanceEvidence(wrapper, provenanceEvidence, {
    directive,
    expectedHostBindingId,
    expectedFinalityAdapterExecutableDigest,
    expectedFinalityAdapterConfigurationDigest,
    expectedFinalityVerificationKeyFingerprint,
    expectedHostBindingDocument,
    expectedRuntimeDocument,
  });
  return wrapper;
}

export function currentBindingFromExecutionReceipt(receipt) {
  const payload = receipt.payload;
  return {
    activated: true,
    host_id: payload.host_id,
    host_binding_digest: payload.host_binding_digest,
    policy_digest: payload.policy_digest,
    g0_writer_binding_digest: payload.g0_writer_binding_digest,
    cadence_anchor_monotonic_ns: payload.cadence_anchor_monotonic_ns,
    cadence_boot_session_id: payload.cadence_boot_session_id,
    signer_key_fingerprint: payload.signer_key_fingerprint,
    aen_epoch_id: payload.aen_epoch_id,
    aen_fence: payload.aen_fence,
    aen_event_head_sequence: payload.aen_event_head_sequence,
    aen_event_head_digest: payload.aen_event_head_digest,
    chain_id: payload.chain_id,
    finalized_height: payload.finalized_height,
    finalized_block_hash: payload.finalized_block_hash,
  };
}

export class AbsoluteMonotonicSlotSource {
  constructor(options = {}) {
    if ('startIndex' in options || 'cadenceAnchorMonotonicNs' in options || 'bindingProvider' in options) {
      fail('SLOT_SOURCE_LOCAL_INDEX_FORBIDDEN', 'Slot source cannot own an in-memory index, cadence anchor, or separately raced binding provider');
    }
    const {
      clock,
      directiveProvider,
      activationState,
      intervalNs = '3600000000000',
      allowedLatenessNs = '120000000000',
      maxWaitChunkNs = '60000000000',
      runtimeBindingDigest,
      sector12_5BindingDigest,
      adoptedPredecessorAnchorDigest,
      adoptedAnchorHeight,
      adoptedAnchorBlockHash,
      hostBindingId,
      finalityAdapterExecutableDigest,
      finalityAdapterConfigurationDigest,
      finalityVerificationKeyFingerprint,
      hostBindingDocument,
      runtimeDocument,
      trustedG0PublicKeyFingerprint,
    } = options;
    if (!clock || clock.provider !== 'NATIVE_SECTOR14_MACH_CONTINUOUS_TIME' ||
        typeof clock.continuousNs !== 'function' || typeof clock.bootSessionId !== 'function' ||
        typeof clock.waitNs !== 'function') {
      fail('NATIVE_CLOCK_ADAPTER_REQUIRED', 'Production slot source requires the bound native mach_continuous_time adapter');
    }
    if (!['SECTOR14_SHADOW_BOUND', 'SECTOR14_ENFORCED'].includes(activationState)) {
      fail('SLOT_SOURCE_ACTIVATION_STATE', 'Slot source requires the exact shadow or enforced runtime state');
    }
    const expectedScope = activationState === 'SECTOR14_ENFORCED' ? 'CANONICAL_AEN' : 'SHADOW_STAGING';
    if (!directiveProvider || directiveProvider.authority !== 'MINI/G0' ||
        directiveProvider.atomicSlotCommit !== true || directiveProvider.scope !== expectedScope ||
        directiveProvider.durability !== 'G0_ATOMIC_DURABLE_SLOT_DIRECTIVE' ||
        directiveProvider.atomicExecutionBindingRead !== true ||
        directiveProvider.canonicalFinalitySelectionByG0LedgerOrder !== true ||
        directiveProvider.anchorFallbackPermanentlyForbiddenAfterSector14Finality !== true ||
        directiveProvider.failsClosedOnMalformedNewerFinality !== true ||
        directiveProvider.signsExecutionReceiptWhileSnapshotHeld !== true ||
        directiveProvider.atomicBootTransitionReanchor !== true ||
        directiveProvider.transactionMode !== 'BEGIN_IMMEDIATE' ||
        typeof directiveProvider.loadCurrentSlotDirective !== 'function' ||
        typeof directiveProvider.bindPendingDirectiveForExecution !== 'function' ||
        typeof directiveProvider.reanchorAfterBootTransition !== 'function') {
      fail('G0_DURABLE_SLOT_DIRECTIVE_REQUIRED', 'Slot source requires the exact-scope durable MINI/G0 directive provider');
    }
    assertSqliteConnectionGuards(directiveProvider.sqliteConnectionGuards);
    if (!HEX.test(runtimeBindingDigest) || !HEX.test(sector12_5BindingDigest) ||
        !HEX.test(adoptedPredecessorAnchorDigest) || !DECIMAL.test(adoptedAnchorHeight) ||
        !HEX.test(adoptedAnchorBlockHash) || typeof hostBindingId !== 'string' || hostBindingId.length === 0 ||
        !HEX.test(finalityAdapterExecutableDigest) || !HEX.test(finalityAdapterConfigurationDigest) ||
        !HEX.test(finalityVerificationKeyFingerprint) || !hostBindingDocument || !runtimeDocument ||
        !HEX.test(trustedG0PublicKeyFingerprint)) {
      fail('SLOT_EXECUTION_BINDING_TRUST_REQUIRED', 'Slot source requires exact runtime, host, Sector12.5, finality-adapter, adopted-anchor, and G0 receipt-key bindings');
    }
    for (const [name, value, allowZero] of [
      ['intervalNs', intervalNs, false],
      ['allowedLatenessNs', allowedLatenessNs, true],
      ['maxWaitChunkNs', maxWaitChunkNs, false],
    ]) {
      if (typeof value !== 'string' || !DECIMAL.test(value) || (!allowZero && BigInt(value) < 1n)) {
        fail('SLOT_SOURCE_CADENCE', `${name} must be a valid decimal nanosecond value`);
      }
    }
    this.clock = clock;
    this.directiveProvider = directiveProvider;
    this.expectedScope = expectedScope;
    this.interval = BigInt(intervalNs);
    this.lateness = BigInt(allowedLatenessNs);
    this.maxWaitChunk = BigInt(maxWaitChunkNs);
    this.runtimeBindingDigest = runtimeBindingDigest;
    this.sector12_5BindingDigest = sector12_5BindingDigest;
    this.adoptedPredecessorAnchorDigest = adoptedPredecessorAnchorDigest;
    this.adoptedAnchorHeight = adoptedAnchorHeight;
    this.adoptedAnchorBlockHash = adoptedAnchorBlockHash;
    this.hostBindingId = hostBindingId;
    this.finalityAdapterExecutableDigest = finalityAdapterExecutableDigest;
    this.finalityAdapterConfigurationDigest = finalityAdapterConfigurationDigest;
    this.finalityVerificationKeyFingerprint = finalityVerificationKeyFingerprint;
    this.hostBindingDocument = hostBindingDocument;
    this.runtimeDocument = runtimeDocument;
    this.trustedG0PublicKeyFingerprint = trustedG0PublicKeyFingerprint;
  }

  async nextDueSlot({ signal } = {}) {
    let expectedReanchorSuccessor = null;
    while (!signal?.aborted) {
      const loaded = await this.directiveProvider.loadCurrentSlotDirective();
      exactKeys(loaded, ['directive', 'admission_receipt'], 'slotDirectiveProviderResult');
      const directive = validateDurableSlotDirective(
        loaded.directive,
        { expectedScope: this.expectedScope, intervalNs: String(this.interval) },
      );
      const admissionReceipt = validateDurableSlotDirectiveAdmissionReceipt(loaded.admission_receipt, directive);
      if (expectedReanchorSuccessor !== null) {
        if (directive.directive_digest !== expectedReanchorSuccessor.directive_digest ||
            digestCanonical(admissionReceipt) !== expectedReanchorSuccessor.admission_receipt_digest) {
          fail('BOOT_TRANSITION_REANCHOR_SUCCESSOR_SUBSTITUTION', 'Post-reanchor load did not return the exact G0-admitted successor directive and admission');
        }
        expectedReanchorSuccessor = null;
      }
      const activeBootSessionId = await this.clock.bootSessionId();
      if (directive.boot_session_id !== activeBootSessionId) {
        // A reboot changes the continuous-clock domain.  The old pending
        // directive is never silently reused or re-timed; the only automated
        // recovery path is the G0 atomic transition that closes the old
        // cadence as a typed non-public gap and durably admits a fresh-boot
        // directive before this loop reads again.
        if (this.directiveProvider.atomicBootTransitionReanchor !== true ||
            typeof this.directiveProvider.reanchorAfterBootTransition !== 'function') {
          fail('BOOT_TRANSITION_PROVIDER_REQUIRED', 'A stale boot directive requires the measured MINI/G0 atomic boot-transition reanchor provider');
        }
        const reanchorFloorMonotonicNs = await this.clock.continuousNs();
        const transition = await this.directiveProvider.reanchorAfterBootTransition({
          staleDirectiveDigest: directive.directive_digest,
          staleDirectiveAdmissionReceiptDigest: digestCanonical(admissionReceipt),
          staleBootSessionId: directive.boot_session_id,
          activeBootSessionId,
        });
        const postReanchorBootSessionId = await this.clock.bootSessionId();
        const postReanchorMonotonicNs = await this.clock.continuousNs();
        if (postReanchorBootSessionId !== activeBootSessionId) {
          fail('BOOT_TRANSITION_REANCHOR_BOOT_CHANGED', 'Boot changed while obtaining the atomic G0 boot-transition reanchor');
        }
        // Loaded dynamically to keep the shared durable-directive validators in
        // this module without a static import cycle.  This path executes only
        // after module initialization and only when a real boot transition is
        // observed.
        const { validateBootTransitionReanchorResult } = await import('./boot-reanchor.mjs');
        const validatedTransition = validateBootTransitionReanchorResult(transition, {
          staleDirective: directive,
          staleDirectiveAdmissionReceipt: admissionReceipt,
          expectedBindingId: this.hostBindingId,
          expectedRuntimeBindingDigest: this.runtimeBindingDigest,
          expectedCurrentBootSessionId: activeBootSessionId,
          expectedScope: this.expectedScope,
          intervalNs: String(this.interval),
          allowedLatenessNs: String(this.lateness),
          observationFloorMonotonicNs: reanchorFloorMonotonicNs,
          observationCeilingMonotonicNs: postReanchorMonotonicNs,
        });
        expectedReanchorSuccessor = Object.freeze({
          directive_digest: validatedTransition.bundle.successor_slot_directive_digest,
          admission_receipt_digest: validatedTransition.bundle.successor_slot_directive_admission_receipt_digest,
        });
        continue;
      }
      const now = BigInt(await this.clock.continuousNs());
      const deadline = BigInt(directive.deadline_monotonic_ns);
      if (now < deadline) {
        const remaining = deadline - now;
        await this.clock.waitNs(String(remaining < this.maxWaitChunk ? remaining : this.maxWaitChunk), { signal });
        continue;
      }
      const executionResult = await this.directiveProvider.bindPendingDirectiveForExecution({
        directiveDigest: directive.directive_digest,
      });
      exactKeys(executionResult, ['receipt', 'provenance_evidence'], 'slotExecutionBindingProviderResult');
      const postBindingBootSessionId = await this.clock.bootSessionId();
      const postBindingNow = BigInt(await this.clock.continuousNs());
      if (postBindingBootSessionId !== activeBootSessionId) {
        fail('SLOT_EXECUTION_BINDING_BOOT_CHANGED', 'Boot changed while obtaining the due-time G0 execution binding');
      }
      const validationOptions = {
          directive,
          directiveAdmissionReceipt: admissionReceipt,
          provenanceEvidence: executionResult.provenance_evidence,
          trustedG0PublicKeyFingerprint: this.trustedG0PublicKeyFingerprint,
          expectedRuntimeBindingDigest: this.runtimeBindingDigest,
          expectedSector125BindingDigest: this.sector12_5BindingDigest,
          expectedAdoptedPredecessorAnchorDigest: this.adoptedPredecessorAnchorDigest,
          expectedAdoptedAnchorHeight: this.adoptedAnchorHeight,
          expectedAdoptedAnchorBlockHash: this.adoptedAnchorBlockHash,
          expectedHostBindingId: this.hostBindingId,
          expectedFinalityAdapterExecutableDigest: this.finalityAdapterExecutableDigest,
          expectedFinalityAdapterConfigurationDigest: this.finalityAdapterConfigurationDigest,
          expectedFinalityVerificationKeyFingerprint: this.finalityVerificationKeyFingerprint,
          expectedHostBindingDocument: this.hostBindingDocument,
          expectedRuntimeDocument: this.runtimeDocument,
          observationFloorMonotonicNs: String(now),
          observationCeilingMonotonicNs: String(postBindingNow),
      };
      let executionReceipt;
      let staleExecutionBindingResume = false;
      try {
        executionReceipt = validateSlotExecutionBindingReceipt(executionResult.receipt, validationOptions);
      } catch (error) {
        if (error?.code !== 'SLOT_EXECUTION_BINDING_ROLLBACK' ||
            postBindingNow <= deadline + this.lateness) throw error;
        executionReceipt = validateSlotExecutionBindingReceipt(executionResult.receipt, {
          ...validationOptions,
          observationFloorMonotonicNs: directive.deadline_monotonic_ns,
        });
        if (BigInt(executionReceipt.payload.observed_monotonic_ns) >= now) throw error;
        staleExecutionBindingResume = true;
      }
      const executionBinding = currentBindingFromExecutionReceipt(executionReceipt);
      let missed = 0n;
      if (postBindingNow > deadline + this.lateness) {
        missed = ((postBindingNow - deadline - this.lateness - 1n) / this.interval) + 1n;
      }
      return {
        slotId: directive.slot_id,
        hostId: directive.host_id,
        binding: executionBinding,
        slotDirective: directive,
        slotDirectiveDigest: directive.directive_digest,
        slotDirectiveAdmissionReceipt: admissionReceipt,
        slotDirectiveAdmissionReceiptDigest: digestCanonical(admissionReceipt),
        slotExecutionBindingReceipt: executionReceipt,
        slotExecutionBindingReceiptDigest: digestCanonical(executionReceipt),
        slotExecutionProvenanceEvidence: executionResult.provenance_evidence,
        slotExecutionProvenanceEvidenceDigest: digestCanonical(executionResult.provenance_evidence),
        cadence: {
          index: directive.cadence_index,
          deadline_monotonic_ns: directive.deadline_monotonic_ns,
          gap_detected: missed > 0n,
          missed_intervals: String(missed),
          stale_execution_binding_resume: staleExecutionBindingResume,
        },
      };
    }
    return null;
  }
}

export const DURABLE_SLOT_DIRECTIVE_KEYS = DIRECTIVE_KEYS;
