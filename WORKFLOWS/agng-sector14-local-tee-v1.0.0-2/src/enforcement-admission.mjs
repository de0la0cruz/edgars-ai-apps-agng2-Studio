import { digestCanonical } from './canonical.mjs';
import { fail } from './errors.mjs';

const HEX = /^[0-9a-f]{64}$/;
const ROOTS = ['A0', 'C0', 'G0'];
const GATES = [
  'physical_host_bound', 'host_security_requirements_green', 'package_verified',
  'production_binary_builds_verified', 'runtime_mapping_and_adapters_verified',
  'multi_slot_stable_runtime_digest_green', 'sql_owner_authorization_gate_green',
  'sql_adopted_schema_immutability_green', 'production_precheck_binding_comparison_green',
  'authenticated_g0_single_writer_adapter_green', 'public_projection_enforcement_path_green',
  'sep_enrollment_canary_green', 'three_root_envelope_triad_canary_green',
  'docker_precheck_canary_green', 'sep_signed_wrapper_canary_green',
  'docker_postcheck_canary_green', 'launchd_coordinator_green', 'launchd_watchdog_green',
  'sleep_wake_canary_green', 'restart_canary_green', 'reboot_first_unlock_canary_green',
  'replay_gap_rollback_canaries_green', 'real_scheduled_interval_green',
  'public_projection_redaction_green', 'sector12_5_finality_adapter_bound',
  'source_and_canon_immutable',
];

function exactKeys(value, expected, path) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('ENFORCEMENT_PROOF_SCHEMA', `${path} must be an object`);
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  if (actual.length !== wanted.length || actual.some((key, index) => key !== wanted[index])) {
    fail('ENFORCEMENT_PROOF_SCHEMA', `${path} has missing or extra fields`);
  }
}

function digest(value, path) {
  if (typeof value !== 'string' || !HEX.test(value)) fail('ENFORCEMENT_PROOF_DIGEST', `${path} must be 64 lowercase hex`);
}

export function validateEnforcementAdmissionProof(proof, { runtime, policy, hostBinding, nowUtc, currentBinding = null } = {}) {
  exactKeys(proof, ['record', 'authentication'], 'proof');
  const record = proof.record;
  exactKeys(record, [
    'protocol', 'state', 'admission_id', 'created_at_utc', 'expires_at_utc',
    'host_binding_digest', 'policy_digest', 'runtime_binding_digest',
    'node_runtime_executable_digest', 'node_runtime_code_requirement_digest',
    'coordinator_adapter_module_digest', 'watchdog_adapter_module_digest',
    'g0_writer_binding_digest', 'signer_key_fingerprint',
    'mini_root_adoption_receipt_digests', 'activation_candidate_digest',
    'canary_receipt_set_digest', 'schema_adoption_receipt_digest',
    'activation_authorization_id', 'activation_authorization_digest',
    'activation_authorization_expires_at_utc', 'activation_authorization_revoked',
    'activation_authorization_scope', 'standing_publication_authorization_id',
    'standing_publication_authorization_digest', 'standing_publication_authorization_expires_at_utc',
    'standing_publication_authorization_revoked', 'standing_publication_authorization_scope',
    'g0_predecessor_authorization_event_digest', 'gates',
  ], 'proof.record');
  if (record.protocol !== 'AGNG-SECTOR14-ENFORCEMENT-ADMISSION-PROOF/1.0.0' ||
      record.state !== 'ENFORCED_EFFECT_AUTHORIZED_NOT_YET_GREEN') {
    fail('ENFORCEMENT_PROOF_STATE', 'Proof does not authorize the enforced pending-green mode');
  }
  for (const key of [
    'admission_id', 'created_at_utc', 'expires_at_utc', 'activation_authorization_id',
    'activation_authorization_expires_at_utc', 'standing_publication_authorization_id',
    'standing_publication_authorization_expires_at_utc',
  ]) {
    if (typeof record[key] !== 'string' || record[key].length === 0) fail('ENFORCEMENT_PROOF_VALUE', `proof.record.${key} must be nonempty`);
  }
  const created = Date.parse(record.created_at_utc);
  const expires = Date.parse(record.expires_at_utc);
  const activationExpires = Date.parse(record.activation_authorization_expires_at_utc);
  const publicationExpires = Date.parse(record.standing_publication_authorization_expires_at_utc);
  const now = Date.parse(nowUtc ?? new Date().toISOString());
  if (![created, expires, activationExpires, publicationExpires, now].every(Number.isFinite) ||
      created > now || created >= expires || activationExpires <= created || publicationExpires <= created ||
      now >= expires || now >= activationExpires || now >= publicationExpires) {
    fail('ENFORCEMENT_AUTHORIZATION_EXPIRED', 'Enforcement authorization timestamps are invalid or expired');
  }
  for (const key of [
    'host_binding_digest', 'policy_digest', 'runtime_binding_digest',
    'node_runtime_executable_digest', 'node_runtime_code_requirement_digest',
    'coordinator_adapter_module_digest', 'watchdog_adapter_module_digest',
    'g0_writer_binding_digest', 'signer_key_fingerprint',
    'activation_candidate_digest', 'canary_receipt_set_digest', 'schema_adoption_receipt_digest',
    'activation_authorization_digest', 'standing_publication_authorization_digest',
    'g0_predecessor_authorization_event_digest',
  ]) digest(record[key], `proof.record.${key}`);
  if (record.host_binding_digest !== runtime.host_binding_digest ||
      record.policy_digest !== runtime.policy_digest ||
      record.runtime_binding_digest !== runtime.runtime_binding_digest ||
      record.node_runtime_executable_digest !== runtime.node_runtime_executable_sha256 ||
      record.node_runtime_code_requirement_digest !== runtime.node_runtime_code_requirement_sha256 ||
      record.coordinator_adapter_module_digest !== runtime.coordinator_adapter_module_sha256 ||
      record.watchdog_adapter_module_digest !== runtime.watchdog_adapter_module_sha256 ||
      record.g0_writer_binding_digest !== runtime.writer_binding.writer_binding_digest ||
      record.signer_key_fingerprint !== runtime.binding.signer_key_fingerprint ||
      digestCanonical(policy) !== runtime.policy_digest ||
      digestCanonical(hostBinding) !== runtime.host_binding_digest) {
    fail('ENFORCEMENT_PROOF_BINDING_MISMATCH', 'Proof does not bind the exact runtime, host, policy, writer, adapter, and SEP key');
  }
  if (record.activation_authorization_scope !== 'SECTOR14_LOCAL_TEE_ACTIVATION' ||
      record.standing_publication_authorization_scope !== 'AEN_ATTESTATION_COMMITMENT_V1') {
    fail('ENFORCEMENT_SCOPE_MISMATCH', 'Proof activation/publication authorization scopes are invalid');
  }
  if (record.activation_authorization_revoked !== false || record.standing_publication_authorization_revoked !== false) {
    fail('ENFORCEMENT_AUTHORIZATION_REVOKED', 'Activation or standing publication authorization is revoked');
  }
  exactKeys(record.mini_root_adoption_receipt_digests, ROOTS, 'proof.record.mini_root_adoption_receipt_digests');
  for (const root of ROOTS) digest(record.mini_root_adoption_receipt_digests[root], `proof.record.mini_root_adoption_receipt_digests.${root}`);
  exactKeys(record.gates, GATES, 'proof.record.gates');
  for (const gate of GATES) {
    if (record.gates[gate] !== true) fail('ENFORCEMENT_GATE_NOT_GREEN', `Enforcement gate ${gate} is not green`);
  }

  const authentication = proof.authentication;
  exactKeys(authentication, [
    'authority', 'verified', 'record_digest', 'predecessor_aen_event_digest',
    'writer_binding_digest', 'coordinator_adapter_module_digest',
    'watchdog_adapter_module_digest', 'node_runtime_executable_digest',
    'node_runtime_code_requirement_digest', 'host_binding_digest',
    'verification_receipt_digest', 'authorization_status',
  ], 'proof.authentication');
  for (const key of ['record_digest', 'predecessor_aen_event_digest', 'writer_binding_digest', 'coordinator_adapter_module_digest', 'watchdog_adapter_module_digest', 'node_runtime_executable_digest', 'node_runtime_code_requirement_digest', 'host_binding_digest', 'verification_receipt_digest']) {
    digest(authentication[key], `proof.authentication.${key}`);
  }
  if (authentication.authority !== 'MINI/G0' || authentication.verified !== true ||
      authentication.record_digest !== digestCanonical(record) ||
      authentication.predecessor_aen_event_digest !== record.g0_predecessor_authorization_event_digest ||
      authentication.writer_binding_digest !== runtime.writer_binding.writer_binding_digest ||
      authentication.coordinator_adapter_module_digest !== runtime.coordinator_adapter_module_sha256 ||
      authentication.watchdog_adapter_module_digest !== runtime.watchdog_adapter_module_sha256 ||
      authentication.node_runtime_executable_digest !== runtime.node_runtime_executable_sha256 ||
      authentication.node_runtime_code_requirement_digest !== runtime.node_runtime_code_requirement_sha256 ||
      authentication.host_binding_digest !== runtime.host_binding_digest) {
    fail('ENFORCEMENT_G0_AUTHENTICATION_INVALID', 'Proof lacks exact authenticated MINI/G0 adapter provenance');
  }
  const status = authentication.authorization_status;
  exactKeys(status, [
    'checked_at_utc', 'proof_record_digest',
    'activation_authorization_id', 'activation_authorization_digest',
    'activation_authorization_expires_at_utc', 'activation_authorization_revoked',
    'standing_publication_authorization_id', 'standing_publication_authorization_digest',
    'standing_publication_authorization_expires_at_utc', 'standing_publication_authorization_revoked',
    'activation_status', 'standing_status', 'current_aen_event_head_sequence',
    'current_aen_event_head_digest', 'state', 'status_receipt_digest',
  ], 'proof.authentication.authorization_status');
  const { status_receipt_digest: statusDigest, ...statusBody } = status;
  digest(statusDigest, 'proof.authentication.authorization_status.status_receipt_digest');
  const checked = Date.parse(status.checked_at_utc);
  if (!/^(0|[1-9][0-9]*)$/.test(status.current_aen_event_head_sequence)) {
    fail('ENFORCEMENT_AUTHORIZATION_STATUS_INVALID', 'Authorization status AEN head sequence must be a decimal string');
  }
  digest(status.current_aen_event_head_digest, 'proof.authentication.authorization_status.current_aen_event_head_digest');
  if (!Number.isFinite(checked) || checked > now || now - checked > 300_000 ||
      statusDigest !== digestCanonical(statusBody) ||
      authentication.verification_receipt_digest !== digestCanonical(status) ||
      status.proof_record_digest !== digestCanonical(record) ||
      status.activation_authorization_id !== record.activation_authorization_id ||
      status.activation_authorization_digest !== record.activation_authorization_digest ||
      status.activation_authorization_expires_at_utc !== record.activation_authorization_expires_at_utc ||
      status.activation_authorization_revoked !== false ||
      status.standing_publication_authorization_id !== record.standing_publication_authorization_id ||
      status.standing_publication_authorization_digest !== record.standing_publication_authorization_digest ||
      status.standing_publication_authorization_expires_at_utc !== record.standing_publication_authorization_expires_at_utc ||
      status.standing_publication_authorization_revoked !== false ||
      status.activation_status !== 'ACTIVE' || status.standing_status !== 'ACTIVE' ||
      status.state !== 'CURRENT_AUTHORIZATIONS_VALID') {
    fail('ENFORCEMENT_AUTHORIZATION_STATUS_INVALID', 'Fresh G0 authorization-status receipt is absent, stale, revoked, or unbound');
  }
  if (currentBinding) {
    const authenticatedHead = BigInt(status.current_aen_event_head_sequence);
    const slotHead = BigInt(currentBinding.aen_event_head_sequence);
    if (authenticatedHead < slotHead ||
        (authenticatedHead === slotHead && status.current_aen_event_head_digest !== currentBinding.aen_event_head_digest)) {
      fail('ENFORCEMENT_AUTHORIZATION_HEAD_STALE', 'Authorization status does not reach the authenticated current slot AEN head');
    }
  }
  return record;
}

export const ENFORCEMENT_GATE_KEYS = Object.freeze(GATES);
