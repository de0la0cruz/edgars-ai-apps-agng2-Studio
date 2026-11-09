import { isAbsolute } from 'node:path';
import { digestCanonical } from './canonical.mjs';
import { fail } from './errors.mjs';

const HEX = /^[0-9a-f]{64}$/;
const DECIMAL = /^(0|[1-9][0-9]*)$/;
const ROOTS = ['MINI/A0', 'MINI/C0', 'MINI/G0'];

const TOP_KEYS = [
  'protocol', 'binding_status', 'binding_id', 'created_at_utc',
  'policy_digest_sha256', 'package_manifest_digest_sha256', 'host',
  'paths_private', 'aen', 'secure_enclave', 'clock', 'components',
  'launchd', 'docker', 'chain',
];

function exactKeys(value, expected, path) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('HOST_BINDING_SCHEMA', `${path} must be an object`);
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  if (actual.length !== wanted.length || actual.some((key, index) => key !== wanted[index])) {
    fail('HOST_BINDING_SCHEMA', `${path} has missing or extra fields`);
  }
}

function digest(value, path) {
  if (typeof value !== 'string' || !HEX.test(value)) fail('HOST_BINDING_DIGEST', `${path} must be 64 lowercase hex`);
}

function decimal(value, path) {
  if ((typeof value !== 'string' && typeof value !== 'number') || !DECIMAL.test(String(value))) {
    fail('HOST_BINDING_DECIMAL', `${path} must be an unsigned decimal value`);
  }
}

function nonempty(value, path) {
  if (typeof value !== 'string' || value.length === 0) fail('HOST_BINDING_VALUE', `${path} must be a nonempty string`);
}

function absolute(value, path) {
  nonempty(value, path);
  if (!isAbsolute(value)) fail('HOST_BINDING_PATH', `${path} must be absolute`);
}

export function validateHostBindingDocument(binding, { allowTemplate = false } = {}) {
  exactKeys(binding, TOP_KEYS, 'hostBinding');
  if (binding.protocol !== 'AGNG-SECTOR14-HOST-BINDING/1.0.0') fail('HOST_BINDING_PROTOCOL', 'Host-binding protocol mismatch');
  if (allowTemplate && binding.binding_status === 'UNBOUND_TEMPLATE') return binding;
  if (!['SHADOW_BOUND', 'HOST_FACTS_BOUND', 'BOUND_CANDIDATE'].includes(binding.binding_status)) {
    fail('HOST_BINDING_STATUS', 'Host binding is not a stable measured candidate document');
  }
  nonempty(binding.binding_id, 'hostBinding.binding_id');
  nonempty(binding.created_at_utc, 'hostBinding.created_at_utc');
  digest(binding.policy_digest_sha256, 'hostBinding.policy_digest_sha256');
  digest(binding.package_manifest_digest_sha256, 'hostBinding.package_manifest_digest_sha256');

  exactKeys(binding.host, [
    'qualifier', 'logical_host_id_private', 'logical_host_id_digest_sha256',
    'hardware_model_identifier', 'chip_observed', 'architecture_observed',
    'physical_memory_bytes_observed', 'macos_product_version', 'macos_build',
    'activation_boot_session_id_private', 'activation_boot_session_pseudonymous_digest_sha256',
    'secure_boot_observed', 'sip_enabled_observed', 'filevault_enabled_observed',
    'third_party_kernel_extension_policy_observed', 'facts_evidence_digest_sha256',
  ], 'hostBinding.host');
  if (binding.host.qualifier !== 'MINI') fail('HOST_BINDING_HOST', 'Only the canonical Mini may hold this binding');
  for (const key of ['logical_host_id_private', 'hardware_model_identifier', 'chip_observed', 'architecture_observed', 'macos_product_version', 'macos_build', 'activation_boot_session_id_private']) {
    nonempty(binding.host[key], `hostBinding.host.${key}`);
  }
  for (const key of ['logical_host_id_digest_sha256', 'activation_boot_session_pseudonymous_digest_sha256', 'facts_evidence_digest_sha256']) {
    digest(binding.host[key], `hostBinding.host.${key}`);
  }
  decimal(binding.host.physical_memory_bytes_observed, 'hostBinding.host.physical_memory_bytes_observed');
  if (!['FULL_SECURITY', 'REDUCED_SECURITY', 'PERMISSIVE_SECURITY'].includes(binding.host.secure_boot_observed) ||
      typeof binding.host.sip_enabled_observed !== 'boolean' || typeof binding.host.filevault_enabled_observed !== 'boolean') {
    fail('HOST_BINDING_HOST_POSTURE', 'Host binding lacks typed boot/SIP/FileVault posture');
  }
  nonempty(binding.host.third_party_kernel_extension_policy_observed, 'hostBinding.host.third_party_kernel_extension_policy_observed');

  exactKeys(binding.paths_private, [
    'canonical_project_root_absolute', 'aen_database_absolute', 'sector14_state_root_absolute',
    'sector14_evidence_root_absolute', 'sector14_spool_root_absolute',
    'native_signer_executable_absolute', 'node_runtime_executable_absolute', 'coordinator_executable_absolute',
    'watchdog_executable_absolute', 'coordinator_adapter_module_absolute',
    'watchdog_adapter_module_absolute', 'launchd_plist_root_absolute',
  ], 'hostBinding.paths_private');
  for (const [key, value] of Object.entries(binding.paths_private)) absolute(value, `hostBinding.paths_private.${key}`);

  exactKeys(binding.aen, [
    'schema_head_digest_sha256', 'initial_event_head_sequence', 'initial_event_head_digest_sha256',
    'adopted_epoch_id', 'minimum_fence_anchor', 'legacy_attest_status',
    'g0_writer_identity_digest_sha256', 'g0_writer_binding_digest_sha256',
    'root_endpoints',
  ], 'hostBinding.aen');
  for (const key of ['schema_head_digest_sha256', 'initial_event_head_digest_sha256', 'g0_writer_identity_digest_sha256', 'g0_writer_binding_digest_sha256']) {
    digest(binding.aen[key], `hostBinding.aen.${key}`);
  }
  for (const key of ['initial_event_head_sequence', 'minimum_fence_anchor']) decimal(binding.aen[key], `hostBinding.aen.${key}`);
  for (const key of ['adopted_epoch_id', 'legacy_attest_status']) nonempty(binding.aen[key], `hostBinding.aen.${key}`);
  if (!Array.isArray(binding.aen.root_endpoints) || binding.aen.root_endpoints.length !== 3) fail('HOST_BINDING_ROOTS', 'Host binding requires exactly three Mini roots');
  const roots = new Set();
  const endpointDigests = new Set();
  for (const [index, endpoint] of binding.aen.root_endpoints.entries()) {
    exactKeys(endpoint, [
      'root_id', 'endpoint_subject_private', 'endpoint_subject_digest_sha256',
      'receipt_verification_algorithm', 'receipt_verification_public_key_fingerprint_sha256', 'runner_executable_digest_sha256',
      'runner_configuration_digest_sha256',
    ], `hostBinding.aen.root_endpoints[${index}]`);
    if (endpoint.root_id !== ROOTS[index]) fail('HOST_BINDING_ROOT_ORDER', 'Mini root endpoints must use canonical MINI/A0, MINI/C0, MINI/G0 order');
    if (endpoint.receipt_verification_algorithm !== 'ED25519') fail('HOST_BINDING_ROOT_KEY_ALGORITHM', 'Mini root receipt verification keys must be Ed25519');
    roots.add(endpoint.root_id);
    nonempty(endpoint.endpoint_subject_private, `hostBinding.aen.root_endpoints[${index}].endpoint_subject_private`);
    for (const key of ['endpoint_subject_digest_sha256', 'receipt_verification_public_key_fingerprint_sha256', 'runner_executable_digest_sha256', 'runner_configuration_digest_sha256']) {
      digest(endpoint[key], `hostBinding.aen.root_endpoints[${index}].${key}`);
    }
    endpointDigests.add(endpoint.endpoint_subject_digest_sha256);
  }
  if (roots.size !== 3 || endpointDigests.size !== 3) fail('HOST_BINDING_ROOTS', 'Root IDs and endpoint subjects must be distinct');

  exactKeys(binding.secure_enclave, [
    'key_application_tag', 'keychain_access_group', 'key_accessibility', 'public_key_format',
    'public_key_digest_sha256', 'public_key_fingerprint_sha256',
    'private_key_exported',
  ], 'hostBinding.secure_enclave');
  for (const key of ['key_application_tag', 'keychain_access_group', 'key_accessibility', 'public_key_format']) nonempty(binding.secure_enclave[key], `hostBinding.secure_enclave.${key}`);
  for (const key of ['public_key_digest_sha256', 'public_key_fingerprint_sha256']) digest(binding.secure_enclave[key], `hostBinding.secure_enclave.${key}`);
  if (binding.secure_enclave.public_key_digest_sha256 !== binding.secure_enclave.public_key_fingerprint_sha256) {
    fail('HOST_BINDING_KEY_DIGEST_AMBIGUOUS', 'Secure Enclave public key digest and fingerprint must both be the SHA-256 of identical SPKI DER bytes');
  }
  if (binding.secure_enclave.private_key_exported !== false) fail('HOST_BINDING_KEY_EXPORT', 'Secure Enclave private key must never be exported');

  exactKeys(binding.clock, [
    'source', 'mach_timebase_numer', 'mach_timebase_denom', 'activation_boot_anchor_tick',
    'activation_boot_anchor_informational_utc', 'interval_seconds', 'allowed_early_seconds',
    'allowed_lateness_seconds',
  ], 'hostBinding.clock');
  if (binding.clock.source !== 'MACH_CONTINUOUS_TIME') fail('HOST_BINDING_CLOCK', 'Host clock binding must use mach_continuous_time');
  for (const key of ['mach_timebase_numer', 'mach_timebase_denom', 'activation_boot_anchor_tick', 'interval_seconds', 'allowed_early_seconds', 'allowed_lateness_seconds']) decimal(binding.clock[key], `hostBinding.clock.${key}`);
  nonempty(binding.clock.activation_boot_anchor_informational_utc, 'hostBinding.clock.activation_boot_anchor_informational_utc');

  exactKeys(binding.components, [
    'native_signer_executable_digest_sha256', 'native_signer_code_requirement_digest_sha256',
    'node_runtime_executable_digest_sha256', 'node_runtime_code_requirement_digest_sha256',
    'coordinator_executable_digest_sha256', 'coordinator_code_requirement_digest_sha256',
    'watchdog_executable_digest_sha256', 'watchdog_code_requirement_digest_sha256',
    'coordinator_adapter_module_digest_sha256', 'watchdog_adapter_module_digest_sha256',
    'attested_component_tree_digest_sha256',
    'coordinator_launchd_plist_digest_sha256', 'watchdog_launchd_plist_digest_sha256',
    'verifier_policy_digest_sha256', 'public_projection_schema_digest_sha256',
    'final_activation_schema_digest_sha256',
  ], 'hostBinding.components');
  for (const [key, value] of Object.entries(binding.components)) digest(value, `hostBinding.components.${key}`);

  exactKeys(binding.launchd, [
    'service_domain', 'service_account_uid', 'coordinator_label', 'watchdog_label',
    'coordinator_keepalive', 'coordinator_throttle_interval_seconds',
    'watchdog_start_interval_seconds', 'standard_output_path', 'standard_error_path',
  ], 'hostBinding.launchd');
  if (binding.launchd.coordinator_label !== 'com.agng.sector14.coordinator' || binding.launchd.watchdog_label !== 'com.agng.sector14.watchdog' ||
      binding.launchd.coordinator_keepalive !== true) {
    fail('HOST_BINDING_LAUNCHD', 'Bound launchd controls differ from the constitutional topology');
  }
  nonempty(binding.launchd.service_domain, 'hostBinding.launchd.service_domain');
  decimal(binding.launchd.service_account_uid, 'hostBinding.launchd.service_account_uid');
  decimal(binding.launchd.coordinator_throttle_interval_seconds, 'hostBinding.launchd.coordinator_throttle_interval_seconds');
  decimal(binding.launchd.watchdog_start_interval_seconds, 'hostBinding.launchd.watchdog_start_interval_seconds');
  absolute(binding.launchd.standard_output_path, 'hostBinding.launchd.standard_output_path');
  absolute(binding.launchd.standard_error_path, 'hostBinding.launchd.standard_error_path');

  exactKeys(binding.docker, [
    'desktop_version', 'engine_version', 'compose_version', 'context_name', 'socket_path_private',
    'remote_daemon', 'build_context_digest_sha256', 'image_reference', 'image_digest',
    'network_mode', 'read_only_root_filesystem', 'run_as_non_root', 'cap_drop_all',
    'no_new_privileges', 'docker_socket_mounted', 'memory_limit_bytes', 'cpu_limit', 'pids_limit',
  ], 'hostBinding.docker');
  for (const key of ['desktop_version', 'engine_version', 'compose_version', 'context_name', 'socket_path_private', 'image_reference', 'image_digest']) nonempty(binding.docker[key], `hostBinding.docker.${key}`);
  digest(binding.docker.build_context_digest_sha256, 'hostBinding.docker.build_context_digest_sha256');
  if (binding.docker.remote_daemon !== false || binding.docker.network_mode !== 'none' ||
      binding.docker.read_only_root_filesystem !== true || binding.docker.run_as_non_root !== true ||
      binding.docker.cap_drop_all !== true || binding.docker.no_new_privileges !== true ||
      binding.docker.docker_socket_mounted !== false) fail('HOST_BINDING_DOCKER', 'Docker verifier binding violates the isolated profile');

  exactKeys(binding.chain, [
    'sector12_5_binding_digest_sha256', 'chain_id', 'attestation_message_type_url',
    'application_query_path', 'mini_signer_partition_id', 'mini_signer_public_key_fingerprint_sha256',
    'account_address_public', 'account_number', 'trusted_height', 'trusted_header_hash',
    'trusted_validator_set_hash', 'trusted_app_hash', 'rpc_allowlist',
    'light_client_configuration_digest_sha256',
    'sector12_5_finality_adapter_executable_digest_sha256',
    'sector12_5_finality_adapter_configuration_digest_sha256',
    'finality_receipt_verification_key_fingerprint_sha256',
  ], 'hostBinding.chain');
  for (const key of ['sector12_5_binding_digest_sha256', 'mini_signer_public_key_fingerprint_sha256', 'trusted_header_hash', 'trusted_validator_set_hash', 'trusted_app_hash', 'light_client_configuration_digest_sha256', 'sector12_5_finality_adapter_executable_digest_sha256', 'sector12_5_finality_adapter_configuration_digest_sha256', 'finality_receipt_verification_key_fingerprint_sha256']) digest(binding.chain[key], `hostBinding.chain.${key}`);
  for (const key of ['chain_id', 'attestation_message_type_url', 'application_query_path', 'mini_signer_partition_id', 'account_address_public']) nonempty(binding.chain[key], `hostBinding.chain.${key}`);
  for (const key of ['account_number', 'trusted_height']) decimal(binding.chain[key], `hostBinding.chain.${key}`);
  if (!Array.isArray(binding.chain.rpc_allowlist) || binding.chain.rpc_allowlist.length === 0) fail('HOST_BINDING_CHAIN', 'Bound chain requires a nonempty RPC allowlist');

  return binding;
}

export function assertHostBindingPolicy(binding, policy) {
  if (binding.policy_digest_sha256 !== digestCanonical(policy)) fail('HOST_POLICY_BINDING_MISMATCH', 'Host binding does not bind the exact adopted policy');
  const requirements = policy.host_security_requirements ?? {};
  const comparisons = [
    ['architecture', binding.host.architecture_observed],
    ['chip_family', binding.host.chip_observed],
    ['physical_memory_bytes_expected', binding.host.physical_memory_bytes_observed],
    ['secure_boot', binding.host.secure_boot_observed],
  ];
  for (const [key, observed] of comparisons) {
    if (String(requirements[key]) !== String(observed)) fail('HOST_POLICY_POSTURE_MISMATCH', `Host binding ${key} violates policy`);
  }
  if (requirements.sip_enabled !== binding.host.sip_enabled_observed ||
      requirements.filevault_enabled !== binding.host.filevault_enabled_observed ||
      (requirements.unreviewed_third_party_kernel_extensions_allowed === false &&
        binding.host.third_party_kernel_extension_policy_observed !== 'NO_UNREVIEWED')) {
    fail('HOST_POLICY_POSTURE_MISMATCH', 'Host binding security posture violates policy');
  }
  const sep = policy.secure_enclave ?? {};
  if (binding.secure_enclave.key_accessibility !== sep.baseline_accessibility ||
      binding.secure_enclave.public_key_format !== 'SPKI_DER' || binding.secure_enclave.private_key_exported !== false) {
    fail('HOST_POLICY_SEP_MISMATCH', 'Secure Enclave host binding violates policy');
  }
  const schedule = policy.schedule ?? {};
  if (binding.clock.source !== schedule.clock_source ||
      Number(binding.clock.interval_seconds) !== schedule.interval_seconds ||
      Number(binding.clock.allowed_early_seconds) !== schedule.allowed_early_seconds ||
      Number(binding.clock.allowed_lateness_seconds) !== schedule.allowed_lateness_seconds) {
    fail('HOST_POLICY_CLOCK_MISMATCH', 'Clock host binding violates adopted schedule');
  }
  const docker = policy.docker_verifier ?? {};
  if (binding.docker.network_mode !== docker.network_mode ||
      binding.docker.read_only_root_filesystem !== docker.read_only_root_filesystem ||
      binding.docker.run_as_non_root !== docker.run_as_non_root ||
      binding.docker.no_new_privileges !== docker.no_new_privileges ||
      binding.docker.memory_limit_bytes !== docker.memory_limit_bytes ||
      binding.docker.cpu_limit !== docker.cpu_limit || binding.docker.pids_limit !== docker.pids_limit ||
      binding.docker.cap_drop_all !== true || binding.docker.docker_socket_mounted !== false) {
    fail('HOST_POLICY_DOCKER_MISMATCH', 'Docker host binding violates policy');
  }
  if (binding.launchd.coordinator_label !== policy.launchd?.coordinator_label ||
      binding.launchd.watchdog_label !== policy.launchd?.watchdog_label ||
      binding.launchd.coordinator_keepalive !== policy.launchd?.coordinator_keepalive ||
      Number(binding.launchd.watchdog_start_interval_seconds) !== policy.launchd?.watchdog_start_interval_seconds) {
    fail('HOST_POLICY_LAUNCHD_MISMATCH', 'launchd host binding violates policy');
  }
  if (binding.chain.attestation_message_type_url.length === 0) {
    fail('HOST_POLICY_PUBLICATION_MISMATCH', 'Standing publication binding violates policy');
  }
  return true;
}
