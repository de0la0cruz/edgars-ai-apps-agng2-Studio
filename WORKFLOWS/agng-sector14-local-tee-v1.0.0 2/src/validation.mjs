import { createPublicKey } from 'node:crypto';
import {
  ASSURANCE_PROFILE,
  CANONICALIZATION_PROFILE,
  BASE64,
  DECIMAL_UINT,
  ENVELOPE_SCHEMA,
  EVIDENCE_SCHEMA,
  FINAL_CHAIN_STATE,
  HEX_64,
  PRECHECK_STATES,
  REQUIRED_ROOT_IDS,
  SIGNING_PROTOCOL,
  SIGNING_PURPOSE,
} from './constants.mjs';
import { digestCanonical, sha256Hex } from './canonical.mjs';
import { fail } from './errors.mjs';
import { validateBootTransitionRecord } from './gap.mjs';

const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;
const IMAGE_DIGEST = /^sha256:[0-9a-f]{64}$/;

export function assertObject(value, path) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    fail('SCHEMA_TYPE', `${path} must be an object`);
  }
}

export function assertExactKeys(value, required, optional = [], path = '$') {
  assertObject(value, path);
  const allowed = new Set([...required, ...optional]);
  for (const key of required) {
    if (!Object.hasOwn(value, key)) fail('SCHEMA_REQUIRED', `${path}.${key} is required`);
  }
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) fail('SCHEMA_EXTRA_FIELD', `${path}.${key} is forbidden`);
  }
}

function assertString(value, path, { pattern, enumValues, min = 1 } = {}) {
  if (typeof value !== 'string' || value.length < min) fail('SCHEMA_STRING', `${path} must be a string`);
  if (pattern && !pattern.test(value)) fail('SCHEMA_PATTERN', `${path} has invalid format`);
  if (enumValues && !enumValues.includes(value)) fail('SCHEMA_ENUM', `${path} has unsupported value`);
}

function assertBoolean(value, path) {
  if (typeof value !== 'boolean') fail('SCHEMA_BOOLEAN', `${path} must be boolean`);
}

function assertInteger(value, path, min = 0) {
  if (!Number.isSafeInteger(value) || value < min) fail('SCHEMA_INTEGER', `${path} must be an integer >= ${min}`);
}

function assertUtc(value, path) {
  assertString(value, path, { pattern: ISO_UTC });
  if (!Number.isFinite(Date.parse(value))) fail('SCHEMA_TIMESTAMP', `${path} is not a valid UTC timestamp`);
}

function assertDigest(value, path, nullable = false) {
  if (nullable && value === null) return;
  assertString(value, path, { pattern: HEX_64 });
}

function assertDecimal(value, path) {
  assertString(value, path, { pattern: DECIMAL_UINT });
}

function validateSignedRequest(request) {
  const keys = [
    'protocol', 'purpose', 'host_role', 'host_binding_digest', 'runtime_binding_digest', 'root_id', 'slot_id', 'challenge_nonce',
    'sequence', 'previous_attestation_digest', 'boot_session_id',
    'monotonic_continuous_ns', 'deadline_monotonic_ns', 'observed_utc',
    'aen_epoch_id', 'aen_fence', 'aen_event_head_sequence', 'aen_event_head_digest', 'chain_id',
    'finalized_height', 'finalized_block_hash', 'evidence_manifest_digest',
    'policy_digest', 'verifier_receipt_digest', 'state',
  ];
  assertExactKeys(request, keys, [], '$.signed_request');
  if (request.protocol !== SIGNING_PROTOCOL) fail('PROTOCOL_MISMATCH', 'Unsupported signing protocol');
  if (request.purpose !== SIGNING_PURPOSE) fail('PURPOSE_MISMATCH', 'Unsupported signing purpose');
  if (request.host_role !== 'MINI_CANONICAL') fail('HOST_ROLE_MISMATCH', 'Only MINI_CANONICAL may attest');
  assertDigest(request.host_binding_digest, '$.signed_request.host_binding_digest');
  assertDigest(request.runtime_binding_digest, '$.signed_request.runtime_binding_digest');
  assertString(request.root_id, '$.signed_request.root_id', { enumValues: REQUIRED_ROOT_IDS });
  assertString(request.slot_id, '$.signed_request.slot_id', { pattern: /^hourly:[A-Za-z0-9._:-]{1,120}$/ });
  assertString(request.challenge_nonce, '$.signed_request.challenge_nonce', { pattern: HEX_64 });
  assertDecimal(request.sequence, '$.signed_request.sequence');
  if (BigInt(request.sequence) < 1n) fail('SCHEMA_RANGE', '$.signed_request.sequence must be >= 1');
  if (request.previous_attestation_digest !== 'GENESIS') {
    assertDigest(request.previous_attestation_digest, '$.signed_request.previous_attestation_digest');
  }
  assertString(request.boot_session_id, '$.signed_request.boot_session_id', { pattern: /^[A-Za-z0-9._:-]{8,160}$/ });
  assertDecimal(request.monotonic_continuous_ns, '$.signed_request.monotonic_continuous_ns');
  assertDecimal(request.deadline_monotonic_ns, '$.signed_request.deadline_monotonic_ns');
  if (request.monotonic_continuous_ns === 'AUTO' || request.observed_utc === 'AUTO') {
    fail('UNRESOLVED_SIGNER_AUTO', 'Returned signed payload must replace AUTO inside the native signer');
  }
  assertUtc(request.observed_utc, '$.signed_request.observed_utc');
  assertString(request.aen_epoch_id, '$.signed_request.aen_epoch_id', { pattern: /^[A-Za-z0-9._:-]{1,160}$/ });
  assertDecimal(request.aen_fence, '$.signed_request.aen_fence');
  assertDecimal(request.aen_event_head_sequence, '$.signed_request.aen_event_head_sequence');
  assertDigest(request.aen_event_head_digest, '$.signed_request.aen_event_head_digest');
  assertString(request.chain_id, '$.signed_request.chain_id', { pattern: /^[A-Za-z0-9._-]{1,160}$/ });
  assertDecimal(request.finalized_height, '$.signed_request.finalized_height');
  assertDigest(request.finalized_block_hash, '$.signed_request.finalized_block_hash');
  assertDigest(request.evidence_manifest_digest, '$.signed_request.evidence_manifest_digest');
  assertDigest(request.policy_digest, '$.signed_request.policy_digest');
  assertDigest(request.verifier_receipt_digest, '$.signed_request.verifier_receipt_digest');
  assertString(request.state, '$.signed_request.state', { enumValues: PRECHECK_STATES });
}

function validateRootEvidence(root, index) {
  const path = `$.evidence_manifest.roots[${index}]`;
  assertExactKeys(root, [
    'root_id', 'endpoint_subject_digest', 'session_binding_digest',
    'runner_executable_digest', 'runner_config_digest',
    'process_start_continuous_ns', 'last_loop_continuous_ns', 'loop_state',
  ], [], path);
  assertString(root.root_id, `${path}.root_id`, { enumValues: REQUIRED_ROOT_IDS });
  for (const key of ['endpoint_subject_digest', 'session_binding_digest', 'runner_executable_digest', 'runner_config_digest']) {
    assertDigest(root[key], `${path}.${key}`);
  }
  assertDecimal(root.process_start_continuous_ns, `${path}.process_start_continuous_ns`);
  assertDecimal(root.last_loop_continuous_ns, `${path}.last_loop_continuous_ns`);
  assertString(root.loop_state, `${path}.loop_state`, { enumValues: ['GREEN', 'DEGRADED', 'RED'] });
}

function validateBootTransition(value) {
  if (value === null) return;
  validateBootTransitionRecord(value);
}

function validateEvidenceManifest(manifest) {
  assertExactKeys(manifest, [
    'schema', 'assurance_profile', 'host', 'roots', 'measurements', 'timer',
    'chain_finality', 'verifier', 'policy_digest', 'boot_transition', 'slot_binding',
  ], [], '$.evidence_manifest');
  if (manifest.schema !== EVIDENCE_SCHEMA) fail('EVIDENCE_SCHEMA', 'Unsupported evidence manifest schema');
  if (manifest.assurance_profile !== ASSURANCE_PROFILE) fail('ASSURANCE_PROFILE', 'Evidence uses an untruthful assurance profile');
  assertExactKeys(manifest.slot_binding, [
    'slot_directive_digest', 'slot_directive_admission_receipt_digest',
    'slot_execution_binding_receipt_digest', 'slot_execution_provenance_evidence_digest',
    'finality_provenance_digest',
  ], [], '$.evidence_manifest.slot_binding');
  for (const [key, value] of Object.entries(manifest.slot_binding)) {
    assertDigest(value, `$.evidence_manifest.slot_binding.${key}`);
  }

  assertExactKeys(manifest.host, [
    'host_id', 'hardware_model', 'architecture', 'chip_family',
    'physical_memory_bytes', 'os_build', 'signer_provider',
    'signer_assurance', 'system_integrity_protection', 'secure_boot',
    'filevault', 'third_party_kernel_extension_policy',
  ], [], '$.evidence_manifest.host');
  assertString(manifest.host.host_id, '$.evidence_manifest.host.host_id');
  assertString(manifest.host.hardware_model, '$.evidence_manifest.host.hardware_model');
  assertString(manifest.host.architecture, '$.evidence_manifest.host.architecture', { enumValues: ['arm64', 'UNKNOWN'] });
  assertString(manifest.host.chip_family, '$.evidence_manifest.host.chip_family');
  assertDecimal(manifest.host.physical_memory_bytes, '$.evidence_manifest.host.physical_memory_bytes');
  assertString(manifest.host.os_build, '$.evidence_manifest.host.os_build');
  assertString(manifest.host.signer_provider, '$.evidence_manifest.host.signer_provider', {
    enumValues: ['APPLE_SECURE_ENCLAVE', 'MOCK_TEST_ONLY'],
  });
  assertString(manifest.host.signer_assurance, '$.evidence_manifest.host.signer_assurance', {
    enumValues: ['NON_EXPORTABLE_P256_KEY_OPERATION', 'TEST_SOFTWARE_KEY_ONLY'],
  });
  assertString(manifest.host.system_integrity_protection, '$.evidence_manifest.host.system_integrity_protection', { enumValues: ['ENABLED', 'DISABLED', 'UNKNOWN'] });
  assertString(manifest.host.secure_boot, '$.evidence_manifest.host.secure_boot', { enumValues: ['FULL_SECURITY', 'REDUCED_SECURITY', 'PERMISSIVE_SECURITY', 'UNKNOWN'] });
  assertString(manifest.host.filevault, '$.evidence_manifest.host.filevault', { enumValues: ['ENABLED', 'DISABLED', 'UNKNOWN'] });
  assertString(manifest.host.third_party_kernel_extension_policy, '$.evidence_manifest.host.third_party_kernel_extension_policy', { enumValues: ['NO_UNREVIEWED', 'UNREVIEWED_PRESENT', 'UNKNOWN'] });

  if (!Array.isArray(manifest.roots) || manifest.roots.length !== REQUIRED_ROOT_IDS.length) {
    fail('ROOT_TRIAD_INCOMPLETE', 'Evidence must include exactly A0, C0, and G0');
  }
  manifest.roots.forEach(validateRootEvidence);
  const actualRoots = [...new Set(manifest.roots.map((root) => root.root_id))].sort();
  const expectedRoots = [...REQUIRED_ROOT_IDS].sort();
  if (actualRoots.length !== expectedRoots.length || actualRoots.some((id, i) => id !== expectedRoots[i])) {
    fail('ROOT_TRIAD_MISMATCH', 'Evidence must contain each Mini root exactly once');
  }
  for (const field of ['endpoint_subject_digest', 'session_binding_digest']) {
    if (new Set(manifest.roots.map((root) => root[field])).size !== REQUIRED_ROOT_IDS.length) {
      fail('ROOT_IDENTITY_COLLISION', `Each root must have a distinct ${field}`);
    }
  }
  for (const root of manifest.roots) {
    if (BigInt(root.process_start_continuous_ns) > BigInt(root.last_loop_continuous_ns)) {
      fail('ROOT_LOOP_TIME_ORDER', `${root.root_id} loop predates its process start`);
    }
  }

  assertExactKeys(manifest.measurements, [
    'package_manifest_digest', 'attested_component_tree_digest',
    'native_signer_executable_digest', 'native_signer_code_requirement_digest',
    'node_runtime_executable_digest', 'node_runtime_code_requirement_digest',
    'coordinator_executable_digest', 'coordinator_code_requirement_digest',
    'watchdog_executable_digest', 'watchdog_code_requirement_digest',
    'runtime_config_digest', 'coordinator_adapter_module_digest',
    'watchdog_adapter_module_digest', 'coordinator_launchd_plist_digest',
    'watchdog_launchd_plist_digest', 'docker_build_context_digest',
    'verifier_policy_digest', 'aen_schema_head_digest',
    'public_projection_schema_digest', 'final_activation_schema_digest',
    'code_signature_state',
  ], [], '$.evidence_manifest.measurements');
  for (const [key, value] of Object.entries(manifest.measurements)) {
    if (key === 'code_signature_state') {
      assertString(value, '$.evidence_manifest.measurements.code_signature_state', { enumValues: ['VALID', 'INVALID', 'UNVERIFIED'] });
    } else {
      assertDigest(value, `$.evidence_manifest.measurements.${key}`);
    }
  }

  assertExactKeys(manifest.timer, [
    'source', 'interval_ns', 'allowed_lateness_ns', 'gap_detected',
    'missed_intervals', 'self_loop_state', 'watchdog_state',
  ], [], '$.evidence_manifest.timer');
  assertString(manifest.timer.source, '$.evidence_manifest.timer.source', { enumValues: ['MACH_CONTINUOUS_TIME_HOST'] });
  assertDecimal(manifest.timer.interval_ns, '$.evidence_manifest.timer.interval_ns');
  assertDecimal(manifest.timer.allowed_lateness_ns, '$.evidence_manifest.timer.allowed_lateness_ns');
  assertBoolean(manifest.timer.gap_detected, '$.evidence_manifest.timer.gap_detected');
  assertInteger(manifest.timer.missed_intervals, '$.evidence_manifest.timer.missed_intervals', 0);
  assertString(manifest.timer.self_loop_state, '$.evidence_manifest.timer.self_loop_state', { enumValues: ['GREEN', 'DEGRADED', 'RED'] });
  assertString(manifest.timer.watchdog_state, '$.evidence_manifest.timer.watchdog_state', { enumValues: ['GREEN', 'DEGRADED', 'RED'] });

  assertExactKeys(manifest.chain_finality, [
    'status', 'chain_id', 'height', 'block_hash', 'app_hash', 'tx_hash',
    'committed_code', 'application_readback_verified',
    'header_app_hash_verified', 'sector12_5_observed_at_utc',
  ], [], '$.evidence_manifest.chain_finality');
  assertString(manifest.chain_finality.status, '$.evidence_manifest.chain_finality.status', { enumValues: [FINAL_CHAIN_STATE, 'CHAIN_FINAL_RED', 'CHAIN_PENDING'] });
  assertString(manifest.chain_finality.chain_id, '$.evidence_manifest.chain_finality.chain_id');
  assertDecimal(manifest.chain_finality.height, '$.evidence_manifest.chain_finality.height');
  for (const key of ['block_hash', 'app_hash', 'tx_hash']) assertDigest(manifest.chain_finality[key], `$.evidence_manifest.chain_finality.${key}`);
  assertInteger(manifest.chain_finality.committed_code, '$.evidence_manifest.chain_finality.committed_code', 0);
  assertBoolean(manifest.chain_finality.application_readback_verified, '$.evidence_manifest.chain_finality.application_readback_verified');
  assertBoolean(manifest.chain_finality.header_app_hash_verified, '$.evidence_manifest.chain_finality.header_app_hash_verified');
  assertUtc(manifest.chain_finality.sector12_5_observed_at_utc, '$.evidence_manifest.chain_finality.sector12_5_observed_at_utc');

  assertExactKeys(manifest.verifier, [
    'runtime', 'image_digest', 'network_mode', 'read_only_rootfs',
    'capabilities_dropped', 'no_new_privileges', 'state',
  ], [], '$.evidence_manifest.verifier');
  assertString(manifest.verifier.runtime, '$.evidence_manifest.verifier.runtime', { enumValues: ['DOCKER_DESKTOP_ISOLATED_VERIFIER', 'IN_PROCESS_TEST_ONLY'] });
  assertString(manifest.verifier.image_digest, '$.evidence_manifest.verifier.image_digest', { pattern: IMAGE_DIGEST });
  assertString(manifest.verifier.network_mode, '$.evidence_manifest.verifier.network_mode', { enumValues: ['none'] });
  assertBoolean(manifest.verifier.read_only_rootfs, '$.evidence_manifest.verifier.read_only_rootfs');
  assertBoolean(manifest.verifier.capabilities_dropped, '$.evidence_manifest.verifier.capabilities_dropped');
  assertBoolean(manifest.verifier.no_new_privileges, '$.evidence_manifest.verifier.no_new_privileges');
  assertString(manifest.verifier.state, '$.evidence_manifest.verifier.state', { enumValues: ['GREEN', 'RED'] });
  assertDigest(manifest.policy_digest, '$.evidence_manifest.policy_digest');
  validateBootTransition(manifest.boot_transition);
}

function validateSigner(signer) {
  assertExactKeys(signer, [
    'provider', 'assurance', 'algorithm', 'key_id',
    'public_key_spki_der_base64', 'public_key_spki_sha256', 'test_only',
  ], [], '$.signer');
  assertString(signer.provider, '$.signer.provider', { enumValues: ['APPLE_SECURE_ENCLAVE', 'MOCK_TEST_ONLY'] });
  assertString(signer.assurance, '$.signer.assurance', { enumValues: ['NON_EXPORTABLE_P256_KEY_OPERATION', 'TEST_SOFTWARE_KEY_ONLY'] });
  if (signer.algorithm !== 'ECDSA_P256_SHA256_DER') fail('SIGNATURE_ALGORITHM', 'Only ECDSA P-256/SHA-256 DER signatures are admitted');
  assertString(signer.key_id, '$.signer.key_id', { pattern: /^[A-Za-z0-9._:-]{4,180}$/ });
  assertString(signer.public_key_spki_der_base64, '$.signer.public_key_spki_der_base64', { pattern: BASE64, min: 64 });
  assertDigest(signer.public_key_spki_sha256, '$.signer.public_key_spki_sha256');
  assertBoolean(signer.test_only, '$.signer.test_only');
  let publicKey;
  try {
    publicKey = createPublicKey({
      key: Buffer.from(signer.public_key_spki_der_base64, 'base64'),
      format: 'der',
      type: 'spki',
    });
  } catch (error) {
    fail('PUBLIC_KEY_INVALID', `SPKI public key is invalid: ${error.message}`);
  }
  if (publicKey.asymmetricKeyType !== 'ec' || publicKey.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
    fail('PUBLIC_KEY_NOT_P256', 'Signer public key must use NIST P-256');
  }
  const raw = Buffer.from(signer.public_key_spki_der_base64, 'base64');
  if (sha256Hex(raw) !== signer.public_key_spki_sha256) fail('PUBLIC_KEY_DIGEST_MISMATCH', 'SPKI digest mismatch');
  return publicKey;
}

export function validateEnvelopeShape(envelope) {
  if (envelope?.challenge !== undefined || envelope?.challenge_nonce_echo !== undefined) {
    fail('LEGACY_NONCE_ECHO_FORBIDDEN', 'Legacy nonce-echo attestations are not Sector 14 evidence');
  }
  assertExactKeys(envelope, [
    'schema', 'assurance_profile', 'signed_request', 'evidence_manifest',
    'precheck_receipt', 'signer', 'signature',
  ], [], '$');
  if (envelope.schema !== ENVELOPE_SCHEMA) fail('ENVELOPE_SCHEMA', 'Unsupported hardware attestation envelope schema');
  if (envelope.assurance_profile !== ASSURANCE_PROFILE) {
    fail('ASSURANCE_PROFILE', 'Sector 14 may not claim confidential-computing TEE assurance');
  }
  validateSignedRequest(envelope.signed_request);
  validateEvidenceManifest(envelope.evidence_manifest);
  const publicKey = validateSigner(envelope.signer);
  assertExactKeys(envelope.signature, [
    'state', 'encoding', 'canonicalization', 'signed_request_digest', 'value_base64',
  ], [], '$.signature');
  if (envelope.signature.state !== 'SIGNED') fail('SIGNATURE_STATE', 'Signature wrapper must be SIGNED');
  if (envelope.signature.encoding !== 'DER_BASE64') fail('SIGNATURE_ENCODING', 'Signature encoding must be DER_BASE64');
  if (envelope.signature.canonicalization !== CANONICALIZATION_PROFILE) fail('CANONICALIZATION_PROFILE', 'Signature canonicalization profile mismatch');
  assertDigest(envelope.signature.signed_request_digest, '$.signature.signed_request_digest');
  assertString(envelope.signature.value_base64, '$.signature.value_base64', { pattern: BASE64, min: 8 });

  if (digestCanonical(envelope.evidence_manifest) !== envelope.signed_request.evidence_manifest_digest) {
    fail('EVIDENCE_DIGEST_MISMATCH', 'Signed evidence_manifest_digest does not match evidence manifest');
  }
  if (envelope.evidence_manifest.policy_digest !== envelope.signed_request.policy_digest) {
    fail('POLICY_DIGEST_MISMATCH', 'Signed policy digest does not match evidence');
  }
  if (envelope.evidence_manifest.measurements.runtime_config_digest !== envelope.signed_request.runtime_binding_digest) {
    fail('RUNTIME_BINDING_MISMATCH', 'Signed runtime binding digest does not match evidence measurement');
  }
  const chain = envelope.evidence_manifest.chain_finality;
  if (chain.chain_id !== envelope.signed_request.chain_id ||
      chain.height !== envelope.signed_request.finalized_height ||
      chain.block_hash !== envelope.signed_request.finalized_block_hash) {
    fail('CHAIN_BINDING_MISMATCH', 'Signed request and finality evidence disagree');
  }
  if (envelope.evidence_manifest.host.signer_provider !== envelope.signer.provider ||
      envelope.evidence_manifest.host.signer_assurance !== envelope.signer.assurance) {
    fail('SIGNER_BINDING_MISMATCH', 'Evidence host signer and signature wrapper disagree');
  }
  return { publicKey };
}

export function isChainFinalGreen(chain) {
  return chain.status === FINAL_CHAIN_STATE &&
    chain.committed_code === 0 &&
    chain.application_readback_verified === true &&
    chain.header_app_hash_verified === true;
}

export function expectedLocalState(manifest, signedRequest = null, policy = {}) {
  const rootsGreen = manifest.roots.every((root) => root.loop_state === 'GREEN');
  let rootsFresh = true;
  if (signedRequest) {
    const observed = BigInt(signedRequest.monotonic_continuous_ns);
    const maxAge = BigInt(policy?.max_root_loop_age_ns ?? '300000000000');
    rootsFresh = manifest.roots.every((root) => {
      const started = BigInt(root.process_start_continuous_ns);
      const looped = BigInt(root.last_loop_continuous_ns);
      return started <= looped && looped <= observed && observed - looped <= maxAge;
    });
  }
  const measurementsGreen = manifest.measurements.code_signature_state === 'VALID';
  const timerGreen = !manifest.timer.gap_detected && manifest.timer.missed_intervals === 0 &&
    manifest.timer.self_loop_state === 'GREEN' && manifest.timer.watchdog_state === 'GREEN';
  const verifierGreen = manifest.verifier.state === 'GREEN' &&
    manifest.verifier.network_mode === 'none' && manifest.verifier.read_only_rootfs &&
    manifest.verifier.capabilities_dropped && manifest.verifier.no_new_privileges;
  const platformGreen = manifest.host.system_integrity_protection === 'ENABLED' &&
    manifest.host.secure_boot === 'FULL_SECURITY' &&
    manifest.host.architecture === 'arm64' &&
    manifest.host.chip_family === 'Apple M4' &&
    manifest.host.physical_memory_bytes === '17179869184' &&
    manifest.host.filevault === 'ENABLED' &&
    manifest.host.third_party_kernel_extension_policy === 'NO_UNREVIEWED';
  if (rootsGreen && rootsFresh && measurementsGreen && timerGreen && verifierGreen && platformGreen) return 'LOCAL_HW_GREEN';
  if (!rootsFresh || !platformGreen || manifest.timer.gap_detected || manifest.roots.some((root) => root.loop_state === 'RED') ||
      manifest.measurements.code_signature_state === 'INVALID' || manifest.verifier.state === 'RED') {
    return 'LOCAL_HW_RED';
  }
  return 'LOCAL_HW_DEGRADED';
}

export function expectedPrecheckState(manifest) {
  return expectedLocalState(manifest).replace('LOCAL_HW_', 'PRECHECK_');
}
