import { digestCanonical } from './canonical.mjs';
import { fail } from './errors.mjs';
import { ENFORCEMENT_GATE_KEYS, validateEnforcementAdmissionProof } from './enforcement-admission.mjs';
import { deriveRuntimeBindingDigest, validateRuntimeConfig } from './runtime-config.mjs';
import { finalizeAggregate } from './public-commitment.mjs';
import { validateAdoptedPolicy } from './policy.mjs';
import {
  validateAuthorizationStatusReceipt,
  validateFinalityTimingReceipt,
  validateSlotAdmissionClockReceipt,
} from './liveness-receipts.mjs';

const HEX = /^[0-9a-f]{64}$/;
const IMAGE = /^sha256:[0-9a-f]{64}$/;
const DECIMAL = /^(0|[1-9][0-9]*)$/;
const ROOTS = ['A0', 'C0', 'G0'];
const FINAL_GATES = [
  ...ENFORCEMENT_GATE_KEYS.slice(0, -1),
  'aen_migration_green', 'sector12_5_chain_canary_final',
  ENFORCEMENT_GATE_KEYS.at(-1),
];

function exactKeys(value, expected, path) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('FINAL_ACTIVATION_SCHEMA', `${path} must be an object`);
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  if (actual.length !== wanted.length || actual.some((key, index) => key !== wanted[index])) {
    fail('FINAL_ACTIVATION_SCHEMA', `${path} has missing or extra fields`);
  }
}

function digest(value, path) {
  if (typeof value !== 'string' || !HEX.test(value)) fail('FINAL_ACTIVATION_DIGEST', `${path} must be 64 lowercase hex`);
}

function decimal(value, path, { positive = false } = {}) {
  if (typeof value !== 'string' || !DECIMAL.test(value) || (positive && BigInt(value) < 1n)) {
    fail('FINAL_ACTIVATION_DECIMAL', `${path} must be a canonical${positive ? ' positive' : ''} decimal string`);
  }
}

function nonempty(value, path) {
  if (typeof value !== 'string' || value.length === 0) fail('FINAL_ACTIVATION_VALUE', `${path} must be nonempty`);
}

function utc(value, path) {
  nonempty(value, path);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value) || !Number.isFinite(Date.parse(value))) {
    fail('FINAL_ACTIVATION_UTC', `${path} must be canonical UTC`);
  }
}

function assertFinalRecordShape(record) {
  exactKeys(record, [
    'protocol', 'record_status', 'final_activation_id', 'binding_id', 'created_at_utc',
    'predecessor', 'adopted_digests', 'gates', 'sep_enrollment_canary',
    'first_live_slot', 'first_final_commitment', 'authorizations', 'immutability',
    'failures', 'computed_terminal',
  ], 'record');
  exactKeys(record.predecessor, ['protocol', 'event_head_sequence', 'event_head_digest_sha256', 'epoch', 'fence', 'preserved'], 'record.predecessor');
  exactKeys(record.adopted_digests, [
    'package_manifest_sha256', 'policy_candidate_sha256', 'policy_sha256', 'host_binding_sha256', 'runtime_config_sha256',
    'runtime_self_binding_digest_sha256', 'enforcement_admission_proof_digest_sha256',
    'coordinator_adapter_module_sha256', 'watchdog_adapter_module_sha256', 'g0_writer_binding_sha256',
    'sep_public_key_fingerprint_sha256', 'native_signer_executable_sha256',
    'node_runtime_executable_digest', 'node_runtime_code_requirement_digest',
    'coordinator_executable_sha256', 'watchdog_executable_sha256',
    'coordinator_launchd_plist_sha256', 'watchdog_launchd_plist_sha256',
    'docker_build_context_sha256', 'docker_image_digest', 'aen_migration_sha256',
    'standing_publication_authorization_sha256', 'sector12_5_finality_adapter_sha256',
    'final_activation_schema_sha256',
  ], 'record.adopted_digests');
  exactKeys(record.gates, FINAL_GATES, 'record.gates');
  exactKeys(record.sep_enrollment_canary, [
    'host_binding_digest_sha256', 'protocol', 'purpose', 'signed_request_digest_sha256',
    'signature_digest_sha256', 'verification_receipt_digest_sha256', 'status',
  ], 'record.sep_enrollment_canary');
  exactKeys(record.first_live_slot, [
    'slot_id', 'sequence', 'signed_aen_event_head_sequence', 'signed_aen_event_head_digest_sha256',
    'shared_evidence_manifest_digest_sha256', 'root_results', 'aggregate_admission_digest_sha256',
    'aggregate_admission_event_digest_sha256', 'post_triad_aen_event_head_sequence',
    'post_triad_aen_event_head_digest_sha256', 'aggregate_commitment_digest_sha256',
    'slot_admission_clock_receipt_digest_sha256',
    'slot_commit_authorization_status_receipt_digest_sha256', 'aggregate_local_state',
  ], 'record.first_live_slot');
  if (!Array.isArray(record.first_live_slot.root_results) || record.first_live_slot.root_results.length !== 3) {
    fail('FINAL_ACTIVATION_ROOT_TRIAD', 'Final record template requires exactly three root result objects');
  }
  for (const root of record.first_live_slot.root_results) exactKeys(root, [
    'root_id', 'previous_attestation_digest_sha256', 'precheck_receipt_digest_sha256',
    'signed_request_digest_sha256', 'sep_signature_digest_sha256', 'envelope_digest_sha256',
    'postcheck_receipt_digest_sha256', 'aen_registration_event_digest_sha256', 'local_status',
  ], 'record.first_live_slot.root_results[]');
  exactKeys(record.first_final_commitment, [
    'aggregate_commitment_digest_sha256', 'g0_aggregate_admission_proof_digest_sha256',
    'sector12_5_binding_digest_sha256', 'sector12_5_finality_receipt_digest_sha256',
    'full_finality_receipt_digest_sha256', 'validation_bundle_digest_sha256',
    'release_digest_sha256', 'attempt_digest_sha256', 'finality_projection_digest_sha256',
    'signed_validation_wrapper_digest_sha256', 'finalized_aggregate_digest_sha256', 'tx_hash',
    'publication_authorization_status_receipt_digest_sha256',
    'finality_timing_receipt_digest_sha256', 'finality_timing_result',
    'chain_final_event_id', 'height', 'block_hash', 'app_hash', 'chain_status',
  ], 'record.first_final_commitment');
  exactKeys(record.authorizations, [
    'activation_authorization_id', 'activation_authorization_digest_sha256',
    'activation_authorization_scope', 'activation_authorization_expires_at_utc',
    'activation_authorization_revoked', 'standing_publication_authorization_id',
    'standing_publication_authorization_digest_sha256', 'standing_publication_authorization_scope',
    'standing_publication_authorization_expires_at_utc', 'standing_publication_authorization_revoked',
    'authorization_status_receipt_digest_sha256', 'mini_root_adoption_receipt_digests_sha256',
  ], 'record.authorizations');
  exactKeys(record.authorizations.mini_root_adoption_receipt_digests_sha256, ROOTS, 'record.authorizations.mini_root_adoption_receipt_digests_sha256');
  exactKeys(record.immutability, [
    'source_before_sha256', 'source_after_sha256', 'registry_before_sha256', 'registry_after_sha256',
    'canon_before_sha256', 'canon_after_sha256', 'generations_before_manifest_sha256',
    'generations_after_manifest_sha256',
  ], 'record.immutability');
}

export function validateFinalActivationRecord(record, options = {}) {
  assertFinalRecordShape(record);
  if (record.protocol !== 'AGNG-SECTOR14-FINAL-ACTIVATION-RECORD/1.0.0') {
    fail('FINAL_ACTIVATION_PROTOCOL', 'Final activation protocol is invalid or ambiguous');
  }

  if (record.predecessor.protocol !== 'AEN_ATTEST_CHALLENGE_ECHO' || record.predecessor.preserved !== true) {
    fail('FINAL_ACTIVATION_PREDECESSOR', 'Legacy predecessor must remain preserved as historical evidence');
  }
  if (options.allowTemplate) return record;
  for (const name of [
    'policyCandidateDocument', 'policyDocument', 'hostBindingDocument', 'runtimeDocument', 'enforcementAdmissionProof',
    'currentBinding', 'firstLiveSlotRecord', 'finalizedAggregate', 'aggregateAdmissionProof',
    'g0SlotAdmissionReceipt', 'chainFinalRegistrationReceipt', 'packageManifestDigest',
    'aenMigrationDigest', 'finalActivationSchemaDigest', 'nowUtc',
    'slotAdmissionClockReceipt', 'slotCommitAuthorizationStatusReceipt', 'slotCommitBinding',
    'slotCommitAuthorizationStateEvents', 'publicationAuthorizationStatusReceipt',
    'publicationBinding', 'publicationAuthorizationStateEvents', 'finalityTimingReceipt',
    'sector12_5FullReceipt', 'finalActivationAuthorizationStatusReceipt',
    'finalActivationBinding', 'finalActivationAuthorizationStateEvents',
    'validationBootSessionId', 'validationMonotonicNs',
  ]) {
    if (!options[name]) fail('FINAL_ACTIVATION_EVIDENCE_REQUIRED', `Final activation validation requires ${name}`);
  }
  if (record.record_status !== 'FINAL_ACTIVATION_VERIFIED' || record.computed_terminal !== 'LIVE_SECTOR14_LOCAL_TEE') {
    fail('FINAL_ACTIVATION_NOT_LIVE', 'Final record does not compute the exact terminal LIVE state');
  }
  nonempty(record.final_activation_id, 'record.final_activation_id');
  nonempty(record.binding_id, 'record.binding_id');
  utc(record.created_at_utc, 'record.created_at_utc');
  decimal(record.predecessor.event_head_sequence, 'record.predecessor.event_head_sequence');
  decimal(record.predecessor.fence, 'record.predecessor.fence');
  digest(record.predecessor.event_head_digest_sha256, 'record.predecessor.event_head_digest_sha256');
  nonempty(record.predecessor.epoch, 'record.predecessor.epoch');

  const adoptedKeys = [
    'package_manifest_sha256', 'policy_candidate_sha256', 'policy_sha256', 'host_binding_sha256',
    'runtime_config_sha256', 'runtime_self_binding_digest_sha256',
    'enforcement_admission_proof_digest_sha256', 'coordinator_adapter_module_sha256',
    'watchdog_adapter_module_sha256', 'g0_writer_binding_sha256',
    'sep_public_key_fingerprint_sha256', 'native_signer_executable_sha256',
    'node_runtime_executable_digest', 'node_runtime_code_requirement_digest',
    'coordinator_executable_sha256', 'watchdog_executable_sha256',
    'coordinator_launchd_plist_sha256', 'watchdog_launchd_plist_sha256',
    'docker_build_context_sha256', 'docker_image_digest', 'aen_migration_sha256',
    'standing_publication_authorization_sha256', 'sector12_5_finality_adapter_sha256',
    'final_activation_schema_sha256',
  ];
  exactKeys(record.adopted_digests, adoptedKeys, 'record.adopted_digests');
  for (const key of adoptedKeys.filter((key) => key !== 'docker_image_digest')) digest(record.adopted_digests[key], `record.adopted_digests.${key}`);
  if (!IMAGE.test(record.adopted_digests.docker_image_digest)) fail('FINAL_ACTIVATION_DIGEST', 'Docker image digest must be sha256:<64hex>');

  exactKeys(record.gates, FINAL_GATES, 'record.gates');
  for (const gate of FINAL_GATES) if (record.gates[gate] !== true) fail('FINAL_ACTIVATION_GATE', `Final activation gate ${gate} is not green`);

  exactKeys(record.sep_enrollment_canary, [
    'host_binding_digest_sha256', 'protocol', 'purpose', 'signed_request_digest_sha256',
    'signature_digest_sha256', 'verification_receipt_digest_sha256', 'status',
  ], 'record.sep_enrollment_canary');
  for (const key of ['host_binding_digest_sha256', 'signed_request_digest_sha256', 'signature_digest_sha256', 'verification_receipt_digest_sha256']) {
    digest(record.sep_enrollment_canary[key], `record.sep_enrollment_canary.${key}`);
  }
  if (record.sep_enrollment_canary.protocol !== 'AGNG-SECTOR14-HARDWARE-BOUND-ATTESTATION/1.0' ||
      record.sep_enrollment_canary.purpose !== 'AEN_HOURLY_ROOT_ATTESTATION' ||
      record.sep_enrollment_canary.status !== 'VERIFIED_GREEN') {
    fail('FINAL_ACTIVATION_SEP_CANARY', 'SEP enrollment canary is not exact and green');
  }

  const slot = record.first_live_slot;
  exactKeys(slot, [
    'slot_id', 'sequence', 'signed_aen_event_head_sequence', 'signed_aen_event_head_digest_sha256',
    'shared_evidence_manifest_digest_sha256', 'root_results', 'aggregate_admission_digest_sha256',
    'aggregate_admission_event_digest_sha256', 'post_triad_aen_event_head_sequence',
    'post_triad_aen_event_head_digest_sha256', 'aggregate_commitment_digest_sha256',
    'slot_admission_clock_receipt_digest_sha256',
    'slot_commit_authorization_status_receipt_digest_sha256', 'aggregate_local_state',
  ], 'record.first_live_slot');
  nonempty(slot.slot_id, 'record.first_live_slot.slot_id');
  for (const key of ['sequence', 'signed_aen_event_head_sequence', 'post_triad_aen_event_head_sequence']) decimal(slot[key], `record.first_live_slot.${key}`, { positive: true });
  for (const key of ['signed_aen_event_head_digest_sha256', 'shared_evidence_manifest_digest_sha256', 'aggregate_admission_digest_sha256', 'aggregate_admission_event_digest_sha256', 'post_triad_aen_event_head_digest_sha256', 'aggregate_commitment_digest_sha256', 'slot_admission_clock_receipt_digest_sha256', 'slot_commit_authorization_status_receipt_digest_sha256']) digest(slot[key], `record.first_live_slot.${key}`);
  if (BigInt(slot.post_triad_aen_event_head_sequence) <= BigInt(slot.signed_aen_event_head_sequence) ||
      slot.aggregate_local_state !== 'AEN_HOURLY_ATTESTATION_LOCAL_GREEN_CHAIN_PENDING') {
    fail('FINAL_ACTIVATION_FIRST_SLOT', 'First live triad must be locally green and advance the AEN event head');
  }
  if (!Array.isArray(slot.root_results) || slot.root_results.length !== 3) fail('FINAL_ACTIVATION_ROOT_TRIAD', 'Final record requires exactly three root results');
  const orderedRoots = slot.root_results;
  if (orderedRoots.some((item, index) => item.root_id !== ROOTS[index])) {
    fail('FINAL_ACTIVATION_ROOT_TRIAD_ORDER', 'Final record root triad must use canonical A0/C0/G0 order');
  }
  const rootKeys = [
    'root_id', 'previous_attestation_digest_sha256', 'precheck_receipt_digest_sha256',
    'signed_request_digest_sha256', 'sep_signature_digest_sha256', 'envelope_digest_sha256',
    'postcheck_receipt_digest_sha256', 'aen_registration_event_digest_sha256', 'local_status',
  ];
  for (const root of orderedRoots) {
    exactKeys(root, rootKeys, `record.first_live_slot.root_results.${root.root_id}`);
    for (const key of rootKeys.filter((key) => key.endsWith('_sha256'))) {
      if (key === 'previous_attestation_digest_sha256' && root[key] === 'GENESIS') continue;
      digest(root[key], `record.first_live_slot.root_results.${root.root_id}.${key}`);
    }
    if (root.local_status !== 'LOCAL_HW_GREEN') fail('FINAL_ACTIVATION_ROOT_TRIAD', `${root.root_id} is not LOCAL_HW_GREEN`);
  }

  const finality = record.first_final_commitment;
  const finalityKeys = [
    'aggregate_commitment_digest_sha256', 'g0_aggregate_admission_proof_digest_sha256',
    'sector12_5_binding_digest_sha256', 'sector12_5_finality_receipt_digest_sha256',
    'full_finality_receipt_digest_sha256', 'validation_bundle_digest_sha256',
    'release_digest_sha256', 'attempt_digest_sha256', 'finality_projection_digest_sha256',
    'signed_validation_wrapper_digest_sha256', 'finalized_aggregate_digest_sha256',
    'tx_hash', 'publication_authorization_status_receipt_digest_sha256',
    'finality_timing_receipt_digest_sha256', 'finality_timing_result',
    'chain_final_event_id', 'height', 'block_hash', 'app_hash', 'chain_status',
  ];
  exactKeys(finality, finalityKeys, 'record.first_final_commitment');
  for (const key of finalityKeys.filter((key) => key.endsWith('_sha256') || ['tx_hash', 'block_hash', 'app_hash'].includes(key))) digest(finality[key], `record.first_final_commitment.${key}`);
  nonempty(finality.chain_final_event_id, 'record.first_final_commitment.chain_final_event_id');
  decimal(finality.height, 'record.first_final_commitment.height', { positive: true });
  if (finality.chain_status !== 'CHAIN_FINAL_GREEN' || finality.finality_timing_result !== 'ON_TIME' ||
      finality.aggregate_commitment_digest_sha256 !== slot.aggregate_commitment_digest_sha256) {
    fail('FINAL_ACTIVATION_FINALITY', 'First commitment is not exact CHAIN_FINAL_GREEN and ON_TIME evidence for the first live aggregate');
  }

  const auth = record.authorizations;
  exactKeys(auth, [
    'activation_authorization_id', 'activation_authorization_digest_sha256',
    'activation_authorization_scope', 'activation_authorization_expires_at_utc',
    'activation_authorization_revoked', 'standing_publication_authorization_id',
    'standing_publication_authorization_digest_sha256', 'standing_publication_authorization_scope',
    'standing_publication_authorization_expires_at_utc', 'standing_publication_authorization_revoked',
    'authorization_status_receipt_digest_sha256', 'mini_root_adoption_receipt_digests_sha256',
  ], 'record.authorizations');
  for (const key of ['activation_authorization_id', 'standing_publication_authorization_id']) nonempty(auth[key], `record.authorizations.${key}`);
  for (const key of ['activation_authorization_digest_sha256', 'standing_publication_authorization_digest_sha256', 'authorization_status_receipt_digest_sha256']) digest(auth[key], `record.authorizations.${key}`);
  for (const key of ['activation_authorization_expires_at_utc', 'standing_publication_authorization_expires_at_utc']) utc(auth[key], `record.authorizations.${key}`);
  const validationUtc = options.nowUtc;
  utc(validationUtc, 'options.nowUtc');
  nonempty(options.validationBootSessionId, 'options.validationBootSessionId');
  decimal(options.validationMonotonicNs, 'options.validationMonotonicNs');
  const now = Date.parse(validationUtc);
  if (Date.parse(record.created_at_utc) > now) {
    fail('FINAL_ACTIVATION_FUTURE_RECORD', 'Final activation record cannot be created after trusted validation time');
  }
  if (auth.activation_authorization_scope !== 'SECTOR14_LOCAL_TEE_ACTIVATION' ||
      auth.standing_publication_authorization_scope !== 'AEN_ATTESTATION_COMMITMENT_V1' ||
      auth.activation_authorization_revoked !== false || auth.standing_publication_authorization_revoked !== false ||
      Date.parse(auth.activation_authorization_expires_at_utc) <= now ||
      Date.parse(auth.standing_publication_authorization_expires_at_utc) <= now) {
    fail('FINAL_ACTIVATION_AUTHORIZATION', 'Final activation lacks current unrevoked Owner grants');
  }
  exactKeys(auth.mini_root_adoption_receipt_digests_sha256, ROOTS, 'record.authorizations.mini_root_adoption_receipt_digests_sha256');
  for (const root of ROOTS) digest(auth.mini_root_adoption_receipt_digests_sha256[root], `record.authorizations.mini_root_adoption_receipt_digests_sha256.${root}`);

  exactKeys(record.immutability, [
    'source_before_sha256', 'source_after_sha256', 'registry_before_sha256',
    'registry_after_sha256', 'canon_before_sha256', 'canon_after_sha256',
    'generations_before_manifest_sha256', 'generations_after_manifest_sha256',
  ], 'record.immutability');
  for (const [key, value] of Object.entries(record.immutability)) digest(value, `record.immutability.${key}`);
  for (const prefix of ['source', 'registry', 'canon', 'generations']) {
    const before = prefix === 'generations' ? `${prefix}_before_manifest_sha256` : `${prefix}_before_sha256`;
    const after = prefix === 'generations' ? `${prefix}_after_manifest_sha256` : `${prefix}_after_sha256`;
    if (record.immutability[before] !== record.immutability[after]) fail('FINAL_ACTIVATION_IMMUTABILITY', `${prefix} changed during Sector14 activation`);
  }
  if (!Array.isArray(record.failures) || record.failures.length !== 0) fail('FINAL_ACTIVATION_FAILURES', 'Final LIVE activation cannot contain unresolved failures');

  digest(options.packageManifestDigest, 'options.packageManifestDigest');
  digest(options.aenMigrationDigest, 'options.aenMigrationDigest');
  digest(options.finalActivationSchemaDigest, 'options.finalActivationSchemaDigest');
  validateAdoptedPolicy(options.policyCandidateDocument, options.policyDocument);
  if (record.adopted_digests.policy_candidate_sha256 !== digestCanonical(options.policyCandidateDocument) ||
      record.adopted_digests.policy_sha256 !== digestCanonical(options.policyDocument)) {
    fail('FINAL_ACTIVATION_JOIN', 'Final record candidate/adopted policy digest substitution');
  }
  const host = options.hostBindingDocument;
  if (record.binding_id !== host.binding_id || record.adopted_digests.host_binding_sha256 !== digestCanonical(host) ||
      record.adopted_digests.package_manifest_sha256 !== options.packageManifestDigest ||
      record.adopted_digests.package_manifest_sha256 !== host.package_manifest_digest_sha256 ||
      record.adopted_digests.native_signer_executable_sha256 !== host.components?.native_signer_executable_digest_sha256 ||
      record.adopted_digests.node_runtime_executable_digest !== host.components?.node_runtime_executable_digest_sha256 ||
      record.adopted_digests.node_runtime_code_requirement_digest !== host.components?.node_runtime_code_requirement_digest_sha256 ||
      record.adopted_digests.coordinator_executable_sha256 !== host.components?.coordinator_executable_digest_sha256 ||
      record.adopted_digests.watchdog_executable_sha256 !== host.components?.watchdog_executable_digest_sha256 ||
      record.adopted_digests.coordinator_launchd_plist_sha256 !== host.components?.coordinator_launchd_plist_digest_sha256 ||
      record.adopted_digests.watchdog_launchd_plist_sha256 !== host.components?.watchdog_launchd_plist_digest_sha256 ||
      record.adopted_digests.docker_build_context_sha256 !== host.docker?.build_context_digest_sha256 ||
      record.adopted_digests.docker_image_digest !== host.docker?.image_digest ||
      record.adopted_digests.aen_migration_sha256 !== options.aenMigrationDigest ||
      record.adopted_digests.final_activation_schema_sha256 !== options.finalActivationSchemaDigest ||
      record.adopted_digests.final_activation_schema_sha256 !== host.components?.final_activation_schema_digest_sha256 ||
      record.adopted_digests.sector12_5_finality_adapter_sha256 !== host.chain?.sector12_5_finality_adapter_executable_digest_sha256 ||
      record.sep_enrollment_canary.host_binding_digest_sha256 !== record.adopted_digests.host_binding_sha256) {
    fail('FINAL_ACTIVATION_JOIN', 'Final record host/component/binding substitution');
  }
  {
    validateRuntimeConfig(options.runtimeDocument);
    if (record.adopted_digests.runtime_config_sha256 !== digestCanonical(options.runtimeDocument) ||
        record.adopted_digests.policy_candidate_sha256 !== options.runtimeDocument.policy_candidate_digest ||
        record.adopted_digests.runtime_self_binding_digest_sha256 !== deriveRuntimeBindingDigest(options.runtimeDocument) ||
        record.adopted_digests.coordinator_adapter_module_sha256 !== options.runtimeDocument.coordinator_adapter_module_sha256 ||
        record.adopted_digests.watchdog_adapter_module_sha256 !== options.runtimeDocument.watchdog_adapter_module_sha256 ||
        record.adopted_digests.node_runtime_executable_digest !== options.runtimeDocument.node_runtime_executable_sha256 ||
        record.adopted_digests.node_runtime_code_requirement_digest !== options.runtimeDocument.node_runtime_code_requirement_sha256 ||
        record.adopted_digests.g0_writer_binding_sha256 !== options.runtimeDocument.writer_binding.writer_binding_digest ||
        record.adopted_digests.sep_public_key_fingerprint_sha256 !== options.runtimeDocument.binding.signer_key_fingerprint) {
      fail('FINAL_ACTIVATION_JOIN', 'Final record runtime/component binding substitution');
    }
  }
  {
    const enforced = options.enforcementAdmissionProof;
    validateEnforcementAdmissionProof(enforced, {
      runtime: options.runtimeDocument,
      policy: options.policyDocument,
      hostBinding: options.hostBindingDocument,
      nowUtc: validationUtc,
      currentBinding: options.currentBinding,
    });
    if (record.adopted_digests.enforcement_admission_proof_digest_sha256 !== digestCanonical(enforced.record) ||
        auth.authorization_status_receipt_digest_sha256 !== enforced.authentication.verification_receipt_digest ||
        auth.activation_authorization_id !== enforced.record.activation_authorization_id ||
        auth.activation_authorization_digest_sha256 !== enforced.record.activation_authorization_digest ||
        auth.activation_authorization_scope !== enforced.record.activation_authorization_scope ||
        auth.activation_authorization_expires_at_utc !== enforced.record.activation_authorization_expires_at_utc ||
        auth.activation_authorization_revoked !== enforced.record.activation_authorization_revoked ||
        auth.standing_publication_authorization_id !== enforced.record.standing_publication_authorization_id ||
        auth.standing_publication_authorization_digest_sha256 !== enforced.record.standing_publication_authorization_digest ||
        auth.standing_publication_authorization_scope !== enforced.record.standing_publication_authorization_scope ||
        auth.standing_publication_authorization_expires_at_utc !== enforced.record.standing_publication_authorization_expires_at_utc ||
        auth.standing_publication_authorization_revoked !== enforced.record.standing_publication_authorization_revoked ||
        digestCanonical(auth.mini_root_adoption_receipt_digests_sha256) !== digestCanonical(enforced.record.mini_root_adoption_receipt_digests) ||
        record.adopted_digests.standing_publication_authorization_sha256 !== enforced.record.standing_publication_authorization_digest) {
      fail('FINAL_ACTIVATION_JOIN', 'Final record enforcement/authorization proof substitution');
    }
  }
  {
    const finalAuthorization = validateAuthorizationStatusReceipt(
      options.finalActivationAuthorizationStatusReceipt,
      {
        hostBindingDocument: options.hostBindingDocument,
        currentBinding: options.finalActivationBinding,
        policyDigest: options.runtimeDocument.policy_digest,
        runtimeBindingDigest: options.runtimeDocument.runtime_binding_digest,
        currentBootSessionId: options.validationBootSessionId,
        currentMonotonicNs: options.validationMonotonicNs,
        nowUtc: validationUtc,
        expectedPurpose: 'FINAL_ACTIVATION',
        expectedEffectSubjectDigest: digestCanonical(record),
        expectedEffectSubjectType: 'FINAL_ACTIVATION_RECORD',
        expectedEnforcementAdmissionRecordDigest: digestCanonical(options.enforcementAdmissionProof.record),
        latestAuthorizationStateEvents: options.finalActivationAuthorizationStateEvents,
        runtimeDocument: options.runtimeDocument,
      },
    ).payload;
    if (digestCanonical(options.finalActivationBinding) !== digestCanonical(options.currentBinding) ||
        finalAuthorization.checked_boot_session_id !== options.validationBootSessionId ||
        finalAuthorization.checked_monotonic_ns !== options.validationMonotonicNs ||
        finalAuthorization.checked_at_utc !== validationUtc ||
        finalAuthorization.activation.authorization_id !== auth.activation_authorization_id ||
        finalAuthorization.activation.authorization_digest !== auth.activation_authorization_digest_sha256 ||
        finalAuthorization.activation.scope !== auth.activation_authorization_scope ||
        finalAuthorization.activation.expires_at_utc !== auth.activation_authorization_expires_at_utc ||
        finalAuthorization.standing.authorization_id !== auth.standing_publication_authorization_id ||
        finalAuthorization.standing.authorization_digest !== auth.standing_publication_authorization_digest_sha256 ||
        finalAuthorization.standing.scope !== auth.standing_publication_authorization_scope ||
        finalAuthorization.standing.expires_at_utc !== auth.standing_publication_authorization_expires_at_utc) {
      fail('FINAL_ACTIVATION_AUTHORIZATION', 'Final activation is not authorized by the exact latest ACTIVE grants at the measured validation observation');
    }
  }
  {
    const live = options.firstLiveSlotRecord;
    const g0Receipt = options.g0SlotAdmissionReceipt;
    exactKeys(g0Receipt, [
      'schema', 'authority', 'slot_id', 'sequence', 'binding_id', 'host_binding_digest',
      'writer_binding_digest', 'local_triad_digest', 'root_admissions', 'aggregate_admission',
      'post_triad_aen_event_head_sequence', 'post_triad_aen_event_head_digest',
      'state', 'receipt_digest',
    ], 'options.g0SlotAdmissionReceipt');
    const { receipt_digest: g0Claimed, ...g0Body } = g0Receipt;
    digest(g0Claimed, 'options.g0SlotAdmissionReceipt.receipt_digest');
    if (g0Claimed !== digestCanonical(g0Body) || g0Receipt.schema !== 'agng.sector14.g0-slot-admission-receipt.v1' ||
        g0Receipt.authority !== 'MINI/G0' || g0Receipt.state !== 'G0_ATOMIC_GREEN_SLOT_ADMITTED' ||
        g0Receipt.binding_id !== record.binding_id || g0Receipt.host_binding_digest !== record.adopted_digests.host_binding_sha256 ||
        g0Receipt.writer_binding_digest !== record.adopted_digests.g0_writer_binding_sha256) {
      fail('FINAL_ACTIVATION_JOIN', 'G0 slot admission receipt is not exact, canonical, and host/writer bound');
    }
    if (slot.slot_id !== live.slot_id || slot.aggregate_commitment_digest_sha256 !== live.aggregate?.aggregate_commitment_digest ||
        slot.shared_evidence_manifest_digest_sha256 !== live.local_triad?.evidence_manifest_digest ||
        g0Receipt.slot_id !== live.slot_id || g0Receipt.sequence !== slot.sequence ||
        g0Receipt.local_triad_digest !== live.local_triad?.local_triad_digest ||
        g0Receipt.aggregate_admission?.aggregate_commitment_digest !== live.aggregate?.aggregate_commitment_digest ||
        g0Receipt.aggregate_admission?.aggregate_admission_proof_digest !== digestCanonical(options.aggregateAdmissionProof) ||
        slot.aggregate_admission_digest_sha256 !== digestCanonical(options.aggregateAdmissionProof) ||
        slot.aggregate_admission_event_digest_sha256 !== options.aggregateAdmissionProof.payload?.aen_admission_event_digest ||
        slot.signed_aen_event_head_sequence !== live.aggregate?.aen_event_head_sequence ||
        slot.signed_aen_event_head_digest_sha256 !== live.aggregate?.aen_event_head_digest ||
        slot.post_triad_aen_event_head_sequence !== g0Receipt.post_triad_aen_event_head_sequence ||
        slot.post_triad_aen_event_head_digest_sha256 !== g0Receipt.post_triad_aen_event_head_digest ||
        slot.aggregate_local_state !== live.aggregate?.aggregate_state) {
      fail('FINAL_ACTIVATION_JOIN', 'Final record first live slot substitution');
    }
    if (slot.slot_admission_clock_receipt_digest_sha256 !== digestCanonical(options.slotAdmissionClockReceipt) ||
        slot.slot_commit_authorization_status_receipt_digest_sha256 !== digestCanonical(options.slotCommitAuthorizationStatusReceipt)) {
      fail('FINAL_ACTIVATION_JOIN', 'Final record first live slot timing/authorization substitution');
    }
    if (!Array.isArray(g0Receipt.root_admissions) || g0Receipt.root_admissions.length !== 3 ||
        !Array.isArray(live.roots) || live.roots.length !== 3) {
      fail('FINAL_ACTIVATION_JOIN', 'First live slot lacks exact G0/root triad evidence');
    }
    for (const rootRecord of slot.root_results) {
      const liveRoot = live.roots.find((item) => item.root_id === rootRecord.root_id);
      const g0Root = g0Receipt.root_admissions.find((item) => item.root_id === rootRecord.root_id);
      if (!liveRoot || !g0Root ||
          rootRecord.previous_attestation_digest_sha256 !== liveRoot.envelope.signed_request.previous_attestation_digest ||
          rootRecord.precheck_receipt_digest_sha256 !== digestCanonical(liveRoot.precheck_receipt) ||
          rootRecord.signed_request_digest_sha256 !== liveRoot.postcheck_receipt.signed_request_digest ||
          rootRecord.sep_signature_digest_sha256 !== digestCanonical(liveRoot.envelope.signature) ||
          rootRecord.envelope_digest_sha256 !== digestCanonical(liveRoot.envelope) ||
          rootRecord.postcheck_receipt_digest_sha256 !== liveRoot.postcheck_receipt_digest ||
          rootRecord.aen_registration_event_digest_sha256 !== g0Root.aen_registration_event_digest ||
          rootRecord.local_status !== liveRoot.admission.local_state ||
          g0Root.attestation_digest !== liveRoot.admission.crypto_receipt.attestation_digest ||
          g0Root.signed_request_digest !== liveRoot.postcheck_receipt.signed_request_digest ||
          g0Root.postcheck_receipt_digest !== liveRoot.postcheck_receipt_digest) {
        fail('FINAL_ACTIVATION_JOIN', `Final record ${rootRecord.root_id} evidence substitution`);
      }
    }
  }
  {
    const finalized = options.finalizedAggregate;
    const {
      current_slot_finality: suppliedFinality,
      sector12_5_validation: suppliedSector12Validation,
      g0_aggregate_admission_proof: _embeddedAdmission,
      g0_aggregate_admission_proof_digest: _embeddedAdmissionDigest,
      finalized_aggregate_digest: _suppliedFinalizedDigest,
      ...pendingBody
    } = finalized;
    const pendingAggregate = {
      ...pendingBody,
      chain_state: 'CHAIN_PENDING',
      aggregate_state: 'AEN_HOURLY_ATTESTATION_LOCAL_GREEN_CHAIN_PENDING',
    };
    const rootAttestationDigests = Object.fromEntries(options.firstLiveSlotRecord.roots.map((root) => [
      root.root_id,
      root.admission.crypto_receipt.attestation_digest,
    ]));
    validateSlotAdmissionClockReceipt(options.slotAdmissionClockReceipt, {
      hostBindingDocument: options.hostBindingDocument,
      policy: options.policyDocument,
      authorizationStatusReceipt: options.slotCommitAuthorizationStatusReceipt,
      slotCommitBinding: options.slotCommitBinding,
      expectedEnforcementAdmissionRecordDigest: digestCanonical(options.enforcementAdmissionProof.record),
      latestAuthorizationStateEvents: options.slotCommitAuthorizationStateEvents,
      runtimeDocument: options.runtimeDocument,
      slotPlanDigest: options.firstLiveSlotRecord.slot_plan_digest,
      localTriadDigest: options.firstLiveSlotRecord.local_triad.local_triad_digest,
      rootAttestationDigests,
      expectedSlotId: options.firstLiveSlotRecord.slot_id,
      expectedSequence: slot.sequence,
      expectedBootSessionId: options.slotCommitBinding.cadence_boot_session_id,
      expectedDeadlineMonotonicNs: options.slotAdmissionClockReceipt.payload.deadline_monotonic_ns,
    });
    const cryptographicallyReverified = finalizeAggregate(
      pendingAggregate,
      suppliedFinality,
      suppliedSector12Validation,
      { hostBindingDocument: options.hostBindingDocument, aggregateAdmissionProof: options.aggregateAdmissionProof },
    );
    if (digestCanonical(cryptographicallyReverified) !== digestCanonical(finalized)) {
      fail('FINAL_ACTIVATION_CRYPTOGRAPHIC_REVERIFICATION', 'Supplied finalized aggregate differs from trusted signature/finality recomputation');
    }
    validateFinalityTimingReceipt(options.finalityTimingReceipt, {
      hostBindingDocument: options.hostBindingDocument,
      slotAdmissionClockReceipt: options.slotAdmissionClockReceipt,
      slotCommitAuthorizationStatusReceipt: options.slotCommitAuthorizationStatusReceipt,
      slotCommitBinding: options.slotCommitBinding,
      slotCommitAuthorizationStateEvents: options.slotCommitAuthorizationStateEvents,
      publicationAuthorizationStatusReceipt: options.publicationAuthorizationStatusReceipt,
      publicationBinding: options.publicationBinding,
      publicationAuthorizationStateEvents: options.publicationAuthorizationStateEvents,
      policy: options.policyDocument,
      expectedEnforcementAdmissionRecordDigest: digestCanonical(options.enforcementAdmissionProof.record),
      runtimeDocument: options.runtimeDocument,
      sector12_5FullReceipt: options.sector12_5FullReceipt,
      aggregateFinalityReceipt: suppliedFinality,
      sector12Validation: suppliedSector12Validation,
      aggregateAdmissionProof: options.aggregateAdmissionProof,
      pendingAggregate,
      slotPlanDigest: options.firstLiveSlotRecord.slot_plan_digest,
      localTriadDigest: options.firstLiveSlotRecord.local_triad.local_triad_digest,
      rootAttestationDigests,
      expectedSlotId: options.firstLiveSlotRecord.slot_id,
      expectedSequence: slot.sequence,
      expectedBootSessionId: options.slotCommitBinding.cadence_boot_session_id,
      expectedDeadlineMonotonicNs: options.slotAdmissionClockReceipt.payload.deadline_monotonic_ns,
    });
    const receipt = finalized.current_slot_finality;
    if (finality.aggregate_commitment_digest_sha256 !== finalized.aggregate_commitment_digest ||
        finality.g0_aggregate_admission_proof_digest_sha256 !== finalized.g0_aggregate_admission_proof_digest ||
        finalized.g0_aggregate_admission_proof_digest !== digestCanonical(options.aggregateAdmissionProof) ||
        digestCanonical(finalized.g0_aggregate_admission_proof) !== digestCanonical(options.aggregateAdmissionProof) ||
        finality.sector12_5_binding_digest_sha256 !== receipt?.sector12_5_binding_digest ||
        finality.sector12_5_finality_receipt_digest_sha256 !== digestCanonical(receipt) ||
        finality.full_finality_receipt_digest_sha256 !== receipt?.sector12_5_full_finality_receipt_digest ||
        finality.validation_bundle_digest_sha256 !== receipt?.sector12_5_validation_bundle_digest ||
        finality.release_digest_sha256 !== receipt?.sector12_5_release_digest ||
        finality.attempt_digest_sha256 !== receipt?.sector12_5_attempt_digest ||
        finality.finality_projection_digest_sha256 !== digestCanonical(receipt) ||
        finality.signed_validation_wrapper_digest_sha256 !== digestCanonical(finalized.sector12_5_validation) ||
        finality.finalized_aggregate_digest_sha256 !== finalized.finalized_aggregate_digest ||
        finality.publication_authorization_status_receipt_digest_sha256 !== digestCanonical(options.publicationAuthorizationStatusReceipt) ||
        finality.finality_timing_receipt_digest_sha256 !== digestCanonical(options.finalityTimingReceipt) ||
        finality.finality_timing_result !== options.finalityTimingReceipt.payload?.result ||
        finality.tx_hash !== receipt?.tx_hash || finality.height !== receipt?.height ||
        finality.block_hash !== receipt?.block_hash || finality.app_hash !== receipt?.app_hash) {
      fail('FINAL_ACTIVATION_JOIN', 'Final record chain/finality provenance substitution');
    }
    const registration = options.chainFinalRegistrationReceipt;
    exactKeys(registration, [
      'schema', 'authority', 'event_id', 'event_digest', 'aggregate_commitment_digest',
      'sector12_5_finality_receipt_digest', 'finalized_aggregate_digest', 'state', 'receipt_digest',
    ], 'options.chainFinalRegistrationReceipt');
    const { receipt_digest: registrationClaimed, ...registrationBody } = registration;
    if (registrationClaimed !== digestCanonical(registrationBody) ||
        registration.schema !== 'agng.sector14.chain-final-registration-receipt.v1' ||
        registration.authority !== 'MINI/G0' || registration.state !== 'CHAIN_FINAL_EVENT_REGISTERED' ||
        registration.event_id !== finality.chain_final_event_id ||
        registration.aggregate_commitment_digest !== finalized.aggregate_commitment_digest ||
        registration.sector12_5_finality_receipt_digest !== digestCanonical(receipt) ||
        registration.finalized_aggregate_digest !== finalized.finalized_aggregate_digest) {
      fail('FINAL_ACTIVATION_JOIN', 'Final record chain-final G0 registration substitution');
    }
  }
  return {
    schema: 'agng.sector14.final-activation-validation-receipt.v1',
    protocol: record.protocol,
    final_activation_id: record.final_activation_id,
    binding_id: record.binding_id,
    record_digest: digestCanonical(record),
    validated_at_utc: validationUtc,
    validated_boot_session_id: options.validationBootSessionId,
    validated_monotonic_ns: options.validationMonotonicNs,
    enforcement_admission_record_digest: record.adopted_digests.enforcement_admission_proof_digest_sha256,
    final_activation_authorization_status_receipt_digest: digestCanonical(options.finalActivationAuthorizationStatusReceipt),
    aggregate_commitment_digest: slot.aggregate_commitment_digest_sha256,
    slot_admission_clock_receipt_digest: slot.slot_admission_clock_receipt_digest_sha256,
    finality_timing_receipt_digest: finality.finality_timing_receipt_digest_sha256,
    sector12_5_finality_receipt_digest: finality.sector12_5_finality_receipt_digest_sha256,
    chain_final_event_id: finality.chain_final_event_id,
    computed_terminal: record.computed_terminal,
    state: 'FINAL_ACTIVATION_VALIDATED_READY_FOR_DISTINCT_G0_REGISTRATION',
  };
}

export const FINAL_ACTIVATION_GATE_KEYS = Object.freeze(FINAL_GATES);
