import { createPublicKey, verify as verifySignature } from 'node:crypto';
import { ASSURANCE_PROFILE } from './constants.mjs';
import { canonicalLine, digestCanonical, sha256Hex } from './canonical.mjs';
import { fail } from './errors.mjs';
import { validateCurrentBindingAgainstRuntime, validateRuntimeConfig } from './runtime-config.mjs';
import { finalizeAggregate } from './public-commitment.mjs';
import { normalizedPolicy } from './policy.mjs';
import { assertSqliteConnectionGuards } from './sqlite-guards.mjs';

const HEX = /^[0-9a-f]{64}$/;
const UPPER_HEX = /^[0-9A-F]{64}$/;
const DECIMAL = /^(0|[1-9][0-9]*)$/;
const POSITIVE_DECIMAL = /^[1-9][0-9]*$/;
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;
const ROOTS = ['A0', 'C0', 'G0'];
const AUTH_SCOPES = ['SECTOR14_LOCAL_TEE_ACTIVATION', 'AEN_ATTESTATION_COMMITMENT_V1'];
const STATUS_PURPOSES = ['SLOT_START', 'SLOT_COMMIT', 'PUBLICATION_RELEASE', 'FINAL_ACTIVATION', 'CURRENT_LIVE_QUERY'];
const STATUS_EFFECT_TYPES = Object.freeze({
  SLOT_START: 'DURABLE_SLOT_DIRECTIVE',
  SLOT_COMMIT: 'LOCAL_TRIAD',
  PUBLICATION_RELEASE: 'SECTOR12_5_PUBLICATION_RELEASE',
  FINAL_ACTIVATION: 'FINAL_ACTIVATION_RECORD',
  CURRENT_LIVE_QUERY: 'CURRENT_LIVE_STATE_SNAPSHOT',
});
const MAX_AUTH_STATUS_AGE_NS = 300_000_000_000n;
const FINALITY_LATENCY_NS = 1_800_000_000_000n;
const FINAL_ACTIVATION_REGISTRATION_CLOCK_GUARDS = Object.freeze([
  'sector14_registration_clock_boot_session_id',
  'sector14_registration_clock_continuous_ns',
  'sector14_registration_clock_utc',
]);

export function publicationReleaseSubject(aggregateCommitmentDigest, releaseDigest) {
  requireDigest(aggregateCommitmentDigest, 'publicationReleaseSubject.aggregate_commitment_digest');
  requireDigest(releaseDigest, 'publicationReleaseSubject.release_digest');
  return {
    schema: 'agng.sector14.publication-release-subject.v1',
    aggregate_commitment_digest: aggregateCommitmentDigest,
    release_digest: releaseDigest,
  };
}

export function publicationReleaseSubjectDigest(aggregateCommitmentDigest, releaseDigest) {
  return digestCanonical(publicationReleaseSubject(aggregateCommitmentDigest, releaseDigest));
}

function exactKeys(value, keys, path, code = 'LIVENESS_SCHEMA') {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(code, `${path} must be an object`);
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) {
    fail(code, `${path} has missing or extra fields`);
  }
}

function requireString(value, path) {
  if (typeof value !== 'string' || value.length === 0) fail('LIVENESS_VALUE', `${path} must be nonempty`);
}

function requireDigest(value, path, { genesis = false, nullable = false } = {}) {
  if ((genesis && value === 'GENESIS') || (nullable && value === null)) return;
  if (typeof value !== 'string' || !HEX.test(value)) fail('LIVENESS_DIGEST', `${path} must be 64 lowercase hex`);
}

function requireDecimal(value, path, { positive = false } = {}) {
  const pattern = positive ? POSITIVE_DECIMAL : DECIMAL;
  if (typeof value !== 'string' || !pattern.test(value)) fail('LIVENESS_DECIMAL', `${path} must be a canonical${positive ? ' positive' : ''} decimal string`);
}

function requireUtc(value, path) {
  if (typeof value !== 'string' || !UTC.test(value) || !Number.isFinite(Date.parse(value))) {
    fail('LIVENESS_UTC', `${path} must be canonical UTC`);
  }
}

function g0Endpoint(hostBindingDocument) {
  return hostBindingDocument?.aen?.root_endpoints?.find((root) => root.root_id === 'MINI/G0');
}

function verifySignatureParts(payload, signer, signature, trustedFingerprint, trustedAlgorithm, path) {
  exactKeys(signer, ['algorithm', 'public_key_pem_base64', 'public_key_fingerprint_sha256'], `${path}.signer`);
  exactKeys(signature, ['state', 'canonicalization', 'signed_payload_digest', 'value_base64'], `${path}.signature`);
  if (signer.algorithm !== trustedAlgorithm || trustedAlgorithm !== 'ED25519' || signature.state !== 'SIGNED' ||
      signature.canonicalization !== 'AGNG_SORTED_JSON_UTF8_LF_V1' ||
      signature.signed_payload_digest !== digestCanonical(payload)) {
    fail('LIVENESS_SIGNATURE_WRAPPER', `${path} signature metadata is invalid`);
  }
  const pem = Buffer.from(signer.public_key_pem_base64, 'base64');
  if (pem.length === 0 || sha256Hex(pem) !== signer.public_key_fingerprint_sha256 ||
      signer.public_key_fingerprint_sha256 !== trustedFingerprint) {
    fail('LIVENESS_SIGNER_UNBOUND', `${path} signer is not bound to the adopted authority key`);
  }
  let publicKey;
  try { publicKey = createPublicKey(pem); }
  catch { fail('LIVENESS_SIGNER_KEY', `${path} signer SPKI is invalid`); }
  if (publicKey.asymmetricKeyType !== 'ed25519' ||
      !verifySignature(null, Buffer.from(canonicalLine(payload)), publicKey, Buffer.from(signature.value_base64, 'base64'))) {
    fail('LIVENESS_SIGNATURE_INVALID', `${path} Ed25519 signature failed`);
  }
}

function validateSignedWrapper(wrapper, { schema, trustedFingerprint, trustedAlgorithm, path }) {
  exactKeys(wrapper, ['schema', 'payload', 'signer', 'signature'], path);
  if (wrapper.schema !== schema) fail('LIVENESS_SCHEMA', `${path}.schema is invalid`);
  requireDigest(trustedFingerprint, `${path}.trustedFingerprint`);
  if (trustedAlgorithm !== 'ED25519') fail('LIVENESS_SIGNER_ALGORITHM_UNBOUND', `${path} authority algorithm must be explicitly host-bound as Ed25519`);
  verifySignatureParts(wrapper.payload, wrapper.signer, wrapper.signature, trustedFingerprint, trustedAlgorithm, path);
  return wrapper.payload;
}

const AUTH_STATE_KEYS = [
  'authorization_id', 'authorization_digest', 'scope', 'expires_at_utc',
  'state_event_sequence', 'state_event_digest', 'state_event_state',
  'revocation_directive_digest', 'status',
];

function inspectAuthorizationProjection(value, path, expectedScope, validationUtc) {
  exactKeys(value, AUTH_STATE_KEYS, path, 'AUTHORIZATION_STATUS_SCHEMA');
  requireString(value.authorization_id, `${path}.authorization_id`);
  requireDigest(value.authorization_digest, `${path}.authorization_digest`);
  requireDigest(value.state_event_digest, `${path}.state_event_digest`);
  requireDigest(value.revocation_directive_digest, `${path}.revocation_directive_digest`, { nullable: true });
  requireDecimal(value.state_event_sequence, `${path}.state_event_sequence`, { positive: true });
  requireUtc(value.expires_at_utc, `${path}.expires_at_utc`);
  if (value.scope !== expectedScope || !['ACTIVE', 'REVOKED'].includes(value.state_event_state) ||
      !['ACTIVE', 'REVOKED', 'EXPIRED'].includes(value.status)) {
    fail('AUTHORIZATION_STATUS_SCHEMA', `${path} state/status/scope is invalid`);
  }
  const revoked = value.state_event_state === 'REVOKED';
  const expired = Date.parse(value.expires_at_utc) <= Date.parse(validationUtc);
  if ((revoked && (value.status !== 'REVOKED' || value.revocation_directive_digest === null)) ||
      (!revoked && value.revocation_directive_digest !== null) ||
      (!revoked && expired && value.status !== 'EXPIRED') ||
      (!revoked && !expired && value.status !== 'ACTIVE')) {
    fail('AUTHORIZATION_STATUS_STATE', `${path} status does not truthfully project its latest state event and finite expiry`);
  }
  return { revoked, expired };
}

function authorizationHealthReasons(payload, validationUtc) {
  const reasons = [];
  for (const [name, scope, prefix] of [
    ['activation', 'SECTOR14_LOCAL_TEE_ACTIVATION', 'CURRENT_ACTIVATION_AUTHORIZATION'],
    ['standing', 'AEN_ATTESTATION_COMMITMENT_V1', 'CURRENT_STANDING_AUTHORIZATION'],
  ]) {
    const health = inspectAuthorizationProjection(payload[name], `authorizationStatusReceipt.payload.${name}`, scope, validationUtc);
    if (health.revoked) reasons.push(`${prefix}_REVOKED`);
    else if (health.expired) reasons.push(`${prefix}_EXPIRED`);
  }
  return reasons;
}

export function validateAuthorizationRevocationDirective(wrapper, options = {}) {
  exactKeys(wrapper, ['schema', 'directive', 'owner_signer', 'owner_signature', 'g0_admission'], 'revocationDirective', 'AUTHORIZATION_REVOCATION_SCHEMA');
  if (wrapper.schema !== 'agng.sector14.authorization-revocation-directive.v1') {
    fail('AUTHORIZATION_REVOCATION_SCHEMA', 'Revocation directive schema is invalid');
  }
  const directive = wrapper.directive;
  exactKeys(directive, [
    'protocol', 'state', 'binding_id', 'host_binding_digest', 'policy_digest',
    'authorization_id', 'authorization_digest', 'authorization_scope',
    'state_sequence', 'previous_state_event_digest', 'effective_at_utc',
    'reason_digest', 'owner_request_digest',
  ], 'revocationDirective.directive', 'AUTHORIZATION_REVOCATION_SCHEMA');
  if (directive.protocol !== 'AGNG-SECTOR14-AUTHORIZATION-REVOCATION/1.0' || directive.state !== 'REVOKED' ||
      !AUTH_SCOPES.includes(directive.authorization_scope)) {
    fail('AUTHORIZATION_REVOCATION_IDENTITY', 'Revocation protocol/state/scope is invalid');
  }
  for (const key of ['binding_id', 'authorization_id']) requireString(directive[key], `revocationDirective.directive.${key}`);
  for (const key of ['host_binding_digest', 'policy_digest', 'authorization_digest', 'reason_digest', 'owner_request_digest']) requireDigest(directive[key], `revocationDirective.directive.${key}`);
  requireDigest(directive.previous_state_event_digest, 'revocationDirective.directive.previous_state_event_digest', { genesis: true });
  requireDecimal(directive.state_sequence, 'revocationDirective.directive.state_sequence', { positive: true });
  requireUtc(directive.effective_at_utc, 'revocationDirective.directive.effective_at_utc');
  const ownerAuthority = options.ownerAuthorityRecord;
  exactKeys(ownerAuthority, [
    'schema', 'owner_authorization_id', 'owner_authorization_digest', 'owner_request_digest',
    'owner_key_id', 'owner_public_key_fingerprint_sha256', 'owner_key_algorithm',
    'scope', 'expires_at_utc', 'state', 'aen_admission_event_digest',
  ], 'options.ownerAuthorityRecord', 'AUTHORIZATION_OWNER_AUTHORITY');
  if (ownerAuthority.schema !== 'agng.aen.owner-authority-record.v1' || ownerAuthority.state !== 'ACTIVE' ||
      ownerAuthority.owner_key_algorithm !== 'ED25519' ||
      ownerAuthority.scope !== 'SECTOR14_AUTHORIZATION_REVOCATION' ||
      ownerAuthority.owner_request_digest !== directive.owner_request_digest ||
      Date.parse(ownerAuthority.expires_at_utc) <= Date.parse(directive.effective_at_utc)) {
    fail('AUTHORIZATION_OWNER_AUTHORITY', 'Owner authority record is not the exact active admitted Ed25519 authority');
  }
  for (const key of ['owner_authorization_id', 'owner_key_id']) requireString(ownerAuthority[key], `options.ownerAuthorityRecord.${key}`);
  for (const key of ['owner_authorization_digest', 'owner_request_digest', 'owner_public_key_fingerprint_sha256', 'aen_admission_event_digest']) requireDigest(ownerAuthority[key], `options.ownerAuthorityRecord.${key}`);
  requireUtc(ownerAuthority.expires_at_utc, 'options.ownerAuthorityRecord.expires_at_utc');
  verifySignatureParts(directive, wrapper.owner_signer, wrapper.owner_signature, ownerAuthority.owner_public_key_fingerprint_sha256, ownerAuthority.owner_key_algorithm, 'revocationDirective.owner');

  const hostBinding = options.hostBindingDocument;
  if (!hostBinding || digestCanonical(hostBinding) !== directive.host_binding_digest || hostBinding.binding_id !== directive.binding_id) {
    fail('AUTHORIZATION_REVOCATION_BINDING', 'Revocation directive does not bind the exact adopted host');
  }
  const admission = validateSignedWrapper(wrapper.g0_admission, {
    schema: 'agng.sector14.g0-authorization-state-admission.v1',
    trustedFingerprint: g0Endpoint(hostBinding)?.receipt_verification_public_key_fingerprint_sha256,
    trustedAlgorithm: g0Endpoint(hostBinding)?.receipt_verification_algorithm,
    path: 'revocationDirective.g0_admission',
  });
  exactKeys(admission, [
    'protocol', 'state', 'directive_digest', 'binding_id', 'host_binding_digest', 'policy_digest',
    'authorization_id', 'authorization_digest', 'authorization_scope', 'state_sequence',
    'previous_state_event_digest', 'authorization_state', 'event_id', 'event_digest',
    'event_head_sequence', 'event_head_digest', 'g0_writer_binding_digest',
    'owner_authority_record_digest', 'owner_authorization_id', 'owner_authorization_digest',
    'owner_request_digest', 'owner_key_id', 'owner_key_fingerprint', 'owner_key_algorithm',
  ], 'revocationDirective.g0_admission.payload', 'AUTHORIZATION_REVOCATION_SCHEMA');
  if (admission.protocol !== 'AGNG-SECTOR14-G0-AUTHORIZATION-STATE-ADMISSION/1.0' ||
      admission.state !== 'AUTHORIZATION_STATE_ADMITTED' || admission.authorization_state !== 'REVOKED' ||
      admission.directive_digest !== digestCanonical(directive) || admission.binding_id !== directive.binding_id ||
      admission.host_binding_digest !== directive.host_binding_digest || admission.policy_digest !== directive.policy_digest ||
      admission.authorization_id !== directive.authorization_id || admission.authorization_digest !== directive.authorization_digest ||
      admission.authorization_scope !== directive.authorization_scope || admission.state_sequence !== directive.state_sequence ||
      admission.previous_state_event_digest !== directive.previous_state_event_digest ||
      admission.owner_authority_record_digest !== digestCanonical(ownerAuthority) ||
      admission.owner_authorization_id !== ownerAuthority.owner_authorization_id ||
      admission.owner_authorization_digest !== ownerAuthority.owner_authorization_digest ||
      admission.owner_request_digest !== ownerAuthority.owner_request_digest ||
      admission.owner_key_id !== ownerAuthority.owner_key_id ||
      admission.owner_key_fingerprint !== ownerAuthority.owner_public_key_fingerprint_sha256 ||
      admission.owner_key_algorithm !== ownerAuthority.owner_key_algorithm ||
      admission.g0_writer_binding_digest !== hostBinding.aen?.g0_writer_binding_digest_sha256) {
    fail('AUTHORIZATION_REVOCATION_ADMISSION_JOIN', 'G0 admission does not exactly join the Owner-signed revocation directive');
  }
  for (const key of ['event_id']) requireString(admission[key], `revocationDirective.g0_admission.payload.${key}`);
  for (const key of [
    'directive_digest', 'host_binding_digest', 'policy_digest', 'authorization_digest',
    'event_digest', 'event_head_digest', 'g0_writer_binding_digest',
    'owner_authority_record_digest', 'owner_authorization_digest', 'owner_request_digest',
    'owner_key_fingerprint',
  ]) requireDigest(admission[key], `revocationDirective.g0_admission.payload.${key}`);
  for (const key of ['binding_id', 'authorization_id', 'owner_authorization_id', 'owner_key_id']) {
    requireString(admission[key], `revocationDirective.g0_admission.payload.${key}`);
  }
  requireDecimal(admission.event_head_sequence, 'revocationDirective.g0_admission.payload.event_head_sequence', { positive: true });
  return wrapper;
}

function inspectAuthorizationStatusReceipt(wrapper, options = {}) {
  const hostBinding = options.hostBindingDocument;
  const payload = validateSignedWrapper(wrapper, {
    schema: 'agng.sector14.authorization-status-receipt.v1',
    trustedFingerprint: g0Endpoint(hostBinding)?.receipt_verification_public_key_fingerprint_sha256,
    trustedAlgorithm: g0Endpoint(hostBinding)?.receipt_verification_algorithm,
    path: 'authorizationStatusReceipt',
  });
  exactKeys(payload, [
    'protocol', 'purpose', 'state', 'binding_id', 'host_binding_digest', 'policy_digest',
    'runtime_binding_digest', 'enforcement_admission_record_digest', 'effect_subject_type',
    'effect_subject_digest', 'checked_at_utc', 'checked_boot_session_id', 'checked_monotonic_ns',
    'max_age_ns', 'current_aen_event_head_sequence', 'current_aen_event_head_digest',
    'g0_writer_binding_digest', 'activation', 'standing',
  ], 'authorizationStatusReceipt.payload', 'AUTHORIZATION_STATUS_SCHEMA');
  if (payload.protocol !== 'AGNG-SECTOR14-AUTHORIZATION-STATUS/1.0' ||
      !STATUS_PURPOSES.includes(payload.purpose) || !['AUTHORIZATIONS_ACTIVE', 'AUTHORIZATIONS_INACTIVE'].includes(payload.state) ||
      payload.effect_subject_type !== STATUS_EFFECT_TYPES[payload.purpose]) {
    fail('AUTHORIZATION_STATUS_IDENTITY', 'Authorization status protocol/purpose/state is invalid');
  }
  for (const key of ['binding_id', 'effect_subject_type', 'checked_boot_session_id']) requireString(payload[key], `authorizationStatusReceipt.payload.${key}`);
  for (const key of ['host_binding_digest', 'policy_digest', 'runtime_binding_digest', 'enforcement_admission_record_digest', 'effect_subject_digest', 'current_aen_event_head_digest', 'g0_writer_binding_digest']) requireDigest(payload[key], `authorizationStatusReceipt.payload.${key}`);
  for (const key of ['checked_monotonic_ns', 'max_age_ns', 'current_aen_event_head_sequence']) requireDecimal(payload[key], `authorizationStatusReceipt.payload.${key}`);
  requireUtc(payload.checked_at_utc, 'authorizationStatusReceipt.payload.checked_at_utc');
  const validationUtc = options.nowUtc;
  requireUtc(validationUtc, 'options.nowUtc');
  const nowNs = BigInt(options.currentMonotonicNs);
  requireDecimal(options.currentMonotonicNs, 'options.currentMonotonicNs');
  const checkedNs = BigInt(payload.checked_monotonic_ns);
  if (payload.max_age_ns !== String(MAX_AUTH_STATUS_AGE_NS) || options.currentBootSessionId !== payload.checked_boot_session_id ||
      nowNs < checkedNs || nowNs - checkedNs > MAX_AUTH_STATUS_AGE_NS || Date.parse(payload.checked_at_utc) > Date.parse(validationUtc)) {
    fail('AUTHORIZATION_STATUS_STALE', 'Authorization status is future, cross-boot, or older than the monotonic 300-second lease');
  }
  const current = options.currentBinding;
  if (!options.runtimeDocument || !options.expectedEnforcementAdmissionRecordDigest ||
      !options.expectedEffectSubjectType || !options.latestAuthorizationStateEvents) {
    fail('AUTHORIZATION_STATUS_EXPECTED_STATE_REQUIRED', 'Authorization status requires independently loaded runtime, enforcement, effect-type, and latest append-only state evidence');
  }
  validateRuntimeConfig(options.runtimeDocument);
  validateCurrentBindingAgainstRuntime(current, options.runtimeDocument);
  if (!hostBinding || digestCanonical(hostBinding) !== payload.host_binding_digest || hostBinding.binding_id !== payload.binding_id ||
      payload.policy_digest !== options.policyDigest || payload.runtime_binding_digest !== options.runtimeBindingDigest ||
      payload.runtime_binding_digest !== options.runtimeDocument.runtime_binding_digest ||
      payload.enforcement_admission_record_digest !== options.expectedEnforcementAdmissionRecordDigest ||
      payload.effect_subject_type !== options.expectedEffectSubjectType ||
      payload.g0_writer_binding_digest !== hostBinding.aen?.g0_writer_binding_digest_sha256 ||
      current?.aen_event_head_sequence !== payload.current_aen_event_head_sequence ||
      current?.aen_event_head_digest !== payload.current_aen_event_head_digest ||
      (options.expectedPurpose && payload.purpose !== options.expectedPurpose) ||
      (options.expectedEffectSubjectDigest && payload.effect_subject_digest !== options.expectedEffectSubjectDigest)) {
    fail('AUTHORIZATION_STATUS_BINDING', 'Authorization status does not join current host/runtime/policy/AEN/effect state');
  }
  const healthReasons = authorizationHealthReasons(payload, validationUtc);
  if ((healthReasons.length === 0) !== (payload.state === 'AUTHORIZATIONS_ACTIVE')) {
    fail('AUTHORIZATION_STATUS_STATE', 'Authorization wrapper state does not match its latest revocation and expiry evidence');
  }
  if (healthReasons.length > 0 && !(options.allowInactiveCurrentLive === true && payload.purpose === 'CURRENT_LIVE_QUERY')) {
    fail('AUTHORIZATION_NOT_ACTIVE', 'Authorization status is not the latest finite, unrevoked ACTIVE state');
  }
  exactKeys(options.latestAuthorizationStateEvents, ['activation', 'standing'], 'options.latestAuthorizationStateEvents', 'AUTHORIZATION_STATUS_EXPECTED_STATE');
  for (const name of ['activation', 'standing']) {
    const expected = options.latestAuthorizationStateEvents[name];
    exactKeys(expected, ['authorization_id', 'authorization_digest', 'state_event_sequence', 'state_event_digest', 'state_event_state'], `options.latestAuthorizationStateEvents.${name}`, 'AUTHORIZATION_STATUS_EXPECTED_STATE');
    const actual = payload[name];
    if (!['ACTIVE', 'REVOKED'].includes(expected.state_event_state) ||
        expected.authorization_id !== actual.authorization_id || expected.authorization_digest !== actual.authorization_digest ||
        expected.state_event_sequence !== actual.state_event_sequence || expected.state_event_digest !== actual.state_event_digest ||
        expected.state_event_state !== actual.state_event_state) {
      fail('AUTHORIZATION_STATUS_STATE_SUBSTITUTION', `Authorization status ${name} is not the latest append-only state event`);
    }
  }
  return { wrapper, payload, healthReasons };
}

export function validateAuthorizationStatusReceipt(wrapper, options = {}) {
  return inspectAuthorizationStatusReceipt(wrapper, options).wrapper;
}

export function validateSlotAdmissionClockReceipt(wrapper, options = {}) {
  const payload = validateSignedWrapper(wrapper, {
    schema: 'agng.sector14.slot-admission-clock-receipt.v1',
    trustedFingerprint: g0Endpoint(options.hostBindingDocument)?.receipt_verification_public_key_fingerprint_sha256,
    trustedAlgorithm: g0Endpoint(options.hostBindingDocument)?.receipt_verification_algorithm,
    path: 'slotAdmissionClockReceipt',
  });
  exactKeys(payload, [
    'protocol', 'state', 'slot_id', 'sequence', 'boot_session_id', 'slot_plan_digest',
    'local_triad_digest', 'root_attestation_digests', 'deadline_monotonic_ns', 'interval_ns',
    'allowed_lateness_ns', 'observed_monotonic_ns', 'observed_utc',
    'aen_event_head_sequence', 'aen_event_head_digest', 'authorization_status_receipt_digest',
    'missed_intervals', 'next_deadline_monotonic_ns', 'host_binding_digest',
    'runtime_binding_digest', 'policy_digest', 'result',
  ], 'slotAdmissionClockReceipt.payload', 'SLOT_CLOCK_SCHEMA');
  if (payload.protocol !== 'AGNG-SECTOR14-SLOT-ADMISSION-CLOCK/1.0' || payload.state !== 'SLOT_ADMISSION_CLOCK_DECIDED' ||
      !['ON_TIME', 'LATE'].includes(payload.result)) fail('SLOT_CLOCK_IDENTITY', 'Slot clock protocol/state/result is invalid');
  for (const key of ['slot_id', 'boot_session_id']) requireString(payload[key], `slotAdmissionClockReceipt.payload.${key}`);
  for (const key of ['slot_plan_digest', 'local_triad_digest', 'aen_event_head_digest', 'authorization_status_receipt_digest', 'host_binding_digest', 'runtime_binding_digest', 'policy_digest']) requireDigest(payload[key], `slotAdmissionClockReceipt.payload.${key}`);
  for (const key of ['sequence', 'deadline_monotonic_ns', 'interval_ns', 'allowed_lateness_ns', 'observed_monotonic_ns', 'aen_event_head_sequence', 'missed_intervals', 'next_deadline_monotonic_ns']) requireDecimal(payload[key], `slotAdmissionClockReceipt.payload.${key}`);
  requireUtc(payload.observed_utc, 'slotAdmissionClockReceipt.payload.observed_utc');
  exactKeys(payload.root_attestation_digests, ROOTS, 'slotAdmissionClockReceipt.payload.root_attestation_digests', 'SLOT_CLOCK_SCHEMA');
  for (const root of ROOTS) requireDigest(payload.root_attestation_digests[root], `slotAdmissionClockReceipt.payload.root_attestation_digests.${root}`);
  const adoptedCadence = options.policy ? normalizedPolicy(options.policy) : null;
  if (adoptedCadence && (payload.interval_ns !== adoptedCadence.interval_ns || payload.allowed_lateness_ns !== adoptedCadence.allowed_lateness_ns)) {
    fail('SLOT_CLOCK_POLICY', 'Slot clock interval/lateness differs from the adopted policy');
  }
  for (const name of [
    'runtimeDocument', 'policy', 'slotCommitBinding', 'authorizationStatusReceipt',
    'expectedEnforcementAdmissionRecordDigest', 'latestAuthorizationStateEvents',
    'slotPlanDigest', 'localTriadDigest', 'rootAttestationDigests', 'expectedSlotId',
    'expectedSequence', 'expectedBootSessionId', 'expectedDeadlineMonotonicNs',
  ]) {
    if (options[name] === undefined || options[name] === null) {
      fail('SLOT_CLOCK_EXPECTED_STATE_REQUIRED', `Slot clock requires independently loaded ${name}`);
    }
  }
  exactKeys(options.rootAttestationDigests, ROOTS, 'options.rootAttestationDigests', 'SLOT_CLOCK_EXPECTED_STATE');
  if (payload.slot_id !== options.expectedSlotId || payload.sequence !== options.expectedSequence ||
      payload.boot_session_id !== options.expectedBootSessionId ||
      payload.deadline_monotonic_ns !== options.expectedDeadlineMonotonicNs ||
      payload.slot_plan_digest !== options.slotPlanDigest || payload.local_triad_digest !== options.localTriadDigest ||
      digestCanonical(payload.root_attestation_digests) !== digestCanonical(options.rootAttestationDigests)) {
    fail('SLOT_CLOCK_SUBJECT_SUBSTITUTION', 'Slot clock does not join the independently persisted slot plan and exact triad subjects');
  }
  if (digestCanonical(options.policy) !== payload.policy_digest ||
      !options.runtimeDocument || payload.host_binding_digest !== digestCanonical(options.hostBindingDocument) ||
      payload.runtime_binding_digest !== options.runtimeDocument.runtime_binding_digest ||
      payload.policy_digest !== options.runtimeDocument.policy_digest ||
      payload.aen_event_head_sequence !== options.slotCommitBinding?.aen_event_head_sequence ||
      payload.aen_event_head_digest !== options.slotCommitBinding?.aen_event_head_digest) {
    fail('SLOT_CLOCK_BINDING', 'Slot clock does not join independently loaded host/runtime/policy/AEN state');
  }
  if (options.authorizationStatusReceipt && digestCanonical(options.authorizationStatusReceipt) !== payload.authorization_status_receipt_digest) {
    fail('SLOT_CLOCK_AUTHORIZATION_JOIN', 'Slot clock does not bind the exact fresh authorization status receipt');
  }
  validateAuthorizationStatusReceipt(options.authorizationStatusReceipt, {
    hostBindingDocument: options.hostBindingDocument,
    currentBinding: options.slotCommitBinding,
    policyDigest: payload.policy_digest,
    runtimeBindingDigest: payload.runtime_binding_digest,
    currentBootSessionId: payload.boot_session_id,
    currentMonotonicNs: payload.observed_monotonic_ns,
    nowUtc: payload.observed_utc,
    expectedPurpose: 'SLOT_COMMIT',
    expectedEffectSubjectDigest: payload.local_triad_digest,
    expectedEffectSubjectType: 'LOCAL_TRIAD',
    expectedEnforcementAdmissionRecordDigest: options.expectedEnforcementAdmissionRecordDigest,
    latestAuthorizationStateEvents: options.latestAuthorizationStateEvents,
    runtimeDocument: options.runtimeDocument,
  });
  const deadline = BigInt(payload.deadline_monotonic_ns);
  const interval = BigInt(payload.interval_ns);
  const grace = BigInt(payload.allowed_lateness_ns);
  const observed = BigInt(payload.observed_monotonic_ns);
  const missed = BigInt(payload.missed_intervals);
  const computedLate = observed > deadline + grace;
  const computedMissed = computedLate ? ((observed - deadline - grace - 1n) / interval) + 1n : 0n;
  const computedNext = deadline + (computedMissed === 0n ? 1n : computedMissed) * interval;
  if (interval < 1n || (payload.result === 'LATE') !== computedLate || missed !== computedMissed ||
      BigInt(payload.next_deadline_monotonic_ns) !== computedNext) {
    fail('SLOT_CLOCK_CADENCE', 'Slot clock result/missed interval/next deadline is not exact absolute cadence math');
  }
  return wrapper;
}

export function validateFinalityTimingReceipt(wrapper, options = {}) {
  const payload = validateSignedWrapper(wrapper, {
    schema: 'agng.sector14.finality-timing-receipt.v1',
    trustedFingerprint: g0Endpoint(options.hostBindingDocument)?.receipt_verification_public_key_fingerprint_sha256,
    trustedAlgorithm: g0Endpoint(options.hostBindingDocument)?.receipt_verification_algorithm,
    path: 'finalityTimingReceipt',
  });
  exactKeys(payload, [
    'protocol', 'state', 'slot_id', 'sequence', 'aggregate_commitment_digest',
    'finalized_aggregate_digest',
    'slot_admission_clock_receipt_digest', 'publication_authorization_status_receipt_digest',
    'publication_release_digest',
    'publication_observed_boot_session_id', 'publication_observed_monotonic_ns',
    'publication_observed_at_utc', 'publication_aen_event_head_sequence',
    'publication_aen_event_head_digest', 'publication_admission_digest', 'local_admission_boot_session_id',
    'local_admission_observed_monotonic_ns', 'allowed_finality_latency_ns',
    'finality_receipt_digest', 'finality_validation_admission_digest',
    'finality_observed_boot_session_id', 'finality_observed_monotonic_ns', 'finality_observed_at_utc',
    'deadline_monotonic_ns', 'host_binding_digest', 'runtime_binding_digest', 'policy_digest', 'result',
  ], 'finalityTimingReceipt.payload', 'FINALITY_TIMING_SCHEMA');
  if (payload.protocol !== 'AGNG-SECTOR14-FINALITY-TIMING/1.0' || payload.state !== 'FINALITY_TIMING_DECIDED' ||
      !['ON_TIME', 'LATE', 'CLOCK_DOMAIN_CHANGED'].includes(payload.result)) {
    fail('FINALITY_TIMING_IDENTITY', 'Finality timing protocol/state/result is invalid');
  }
  for (const key of ['slot_id', 'publication_observed_boot_session_id', 'local_admission_boot_session_id', 'finality_observed_boot_session_id']) requireString(payload[key], `finalityTimingReceipt.payload.${key}`);
  for (const key of ['aggregate_commitment_digest', 'finalized_aggregate_digest', 'slot_admission_clock_receipt_digest', 'publication_authorization_status_receipt_digest', 'publication_release_digest', 'publication_aen_event_head_digest', 'publication_admission_digest', 'finality_receipt_digest', 'finality_validation_admission_digest', 'host_binding_digest', 'runtime_binding_digest', 'policy_digest']) requireDigest(payload[key], `finalityTimingReceipt.payload.${key}`);
  for (const key of ['sequence', 'publication_observed_monotonic_ns', 'publication_aen_event_head_sequence', 'local_admission_observed_monotonic_ns', 'allowed_finality_latency_ns', 'finality_observed_monotonic_ns', 'deadline_monotonic_ns']) requireDecimal(payload[key], `finalityTimingReceipt.payload.${key}`);
  requireUtc(payload.publication_observed_at_utc, 'finalityTimingReceipt.payload.publication_observed_at_utc');
  requireUtc(payload.finality_observed_at_utc, 'finalityTimingReceipt.payload.finality_observed_at_utc');
  const adoptedFinalitySeconds = options.policy?.public_chain?.chain_finality_deadline_seconds_after_local_slot;
  if (payload.allowed_finality_latency_ns !== String(FINALITY_LATENCY_NS) || adoptedFinalitySeconds !== 1800) {
    fail('FINALITY_TIMING_POLICY', 'Finality timing latency must bind the adopted exact 1800-second policy');
  }
  if (!options.slotAdmissionClockReceipt || digestCanonical(options.slotAdmissionClockReceipt) !== payload.slot_admission_clock_receipt_digest) {
    fail('FINALITY_TIMING_SLOT_JOIN', 'Finality timing does not bind the exact slot admission clock receipt');
  }
  validateSlotAdmissionClockReceipt(options.slotAdmissionClockReceipt, {
    hostBindingDocument: options.hostBindingDocument,
    policy: options.policy,
    authorizationStatusReceipt: options.slotCommitAuthorizationStatusReceipt,
    slotCommitBinding: options.slotCommitBinding,
    expectedEnforcementAdmissionRecordDigest: options.expectedEnforcementAdmissionRecordDigest,
    latestAuthorizationStateEvents: options.slotCommitAuthorizationStateEvents,
    runtimeDocument: options.runtimeDocument,
    slotPlanDigest: options.slotPlanDigest,
    localTriadDigest: options.localTriadDigest,
    rootAttestationDigests: options.rootAttestationDigests,
    expectedSlotId: options.expectedSlotId,
    expectedSequence: options.expectedSequence,
    expectedBootSessionId: options.expectedBootSessionId,
    expectedDeadlineMonotonicNs: options.expectedDeadlineMonotonicNs,
  });
  const slotPayload = options.slotAdmissionClockReceipt?.payload;
  if (!slotPayload || payload.slot_id !== slotPayload.slot_id || payload.sequence !== slotPayload.sequence ||
      payload.local_admission_boot_session_id !== slotPayload.boot_session_id ||
      payload.local_admission_observed_monotonic_ns !== slotPayload.observed_monotonic_ns ||
      payload.host_binding_digest !== slotPayload.host_binding_digest || payload.runtime_binding_digest !== slotPayload.runtime_binding_digest ||
      payload.policy_digest !== slotPayload.policy_digest) {
    fail('FINALITY_TIMING_SLOT_JOIN', 'Finality timing does not join the exact admitted slot clock fields');
  }
  if (!options.publicationAuthorizationStatusReceipt ||
      digestCanonical(options.publicationAuthorizationStatusReceipt) !== payload.publication_authorization_status_receipt_digest) {
    fail('FINALITY_TIMING_AUTHORIZATION_JOIN', 'Finality timing requires the exact publication-release authorization status receipt');
  }
  for (const name of ['sector12_5FullReceipt', 'aggregateFinalityReceipt', 'sector12Validation', 'aggregateAdmissionProof', 'pendingAggregate']) {
    if (!options[name]) fail('FINALITY_TIMING_CRYPTO_EVIDENCE_REQUIRED', `Finality timing requires ${name}`);
  }
  const full = options.sector12_5FullReceipt;
  exactKeys(full, [
    'schemaVersion', 'documentClass', 'protocol', 'finalityId', 'attemptId', 'releaseSha256',
    'txHash', 'chainId', 'observedAtUtc', 'commit', 'stateReadback', 'lightClient',
    'nextHeader', 'closure', 'authorityAssertions',
  ], 'options.sector12_5FullReceipt', 'FINALITY_TIMING_FULL_RECEIPT_SCHEMA');
  if (full.schemaVersion !== '1.0' || full.documentClass !== 'SECTOR12_5_CHAIN_FINALITY_RECEIPT' ||
      full.protocol !== 'AGNG-SECTOR12.5-AIR-AEN-PUBLICATION-RING/1.0.0') {
    fail('FINALITY_TIMING_FULL_RECEIPT_SCHEMA', 'Full Sector12.5 receipt identity is invalid');
  }
  for (const key of ['schemaVersion', 'protocol', 'finalityId', 'attemptId', 'chainId']) requireString(full[key], `options.sector12_5FullReceipt.${key}`);
  requireDigest(full.releaseSha256, 'options.sector12_5FullReceipt.releaseSha256');
  if (typeof full.txHash !== 'string' || !UPPER_HEX.test(full.txHash)) {
    fail('FINALITY_TIMING_FULL_RECEIPT_TX_HASH', 'Full Sector12.5 receipt txHash must be 64 uppercase hex');
  }
  requireUtc(full.observedAtUtc, 'options.sector12_5FullReceipt.observedAtUtc');
  if (payload.publication_release_digest !== full.releaseSha256) {
    fail('FINALITY_TIMING_PUBLICATION_RELEASE_SUBSTITUTION', 'Finality timing publication release digest differs from the exact Sector12.5 signed TxRaw release');
  }
  validateAuthorizationStatusReceipt(options.publicationAuthorizationStatusReceipt, {
    hostBindingDocument: options.hostBindingDocument,
    currentBinding: options.publicationBinding,
    policyDigest: payload.policy_digest,
    runtimeBindingDigest: payload.runtime_binding_digest,
    currentBootSessionId: payload.publication_observed_boot_session_id,
    currentMonotonicNs: payload.publication_observed_monotonic_ns,
    nowUtc: payload.publication_observed_at_utc,
    expectedPurpose: 'PUBLICATION_RELEASE',
    expectedEffectSubjectDigest: publicationReleaseSubjectDigest(payload.aggregate_commitment_digest, payload.publication_release_digest),
    expectedEffectSubjectType: 'SECTOR12_5_PUBLICATION_RELEASE',
    expectedEnforcementAdmissionRecordDigest: options.expectedEnforcementAdmissionRecordDigest,
    latestAuthorizationStateEvents: options.publicationAuthorizationStateEvents,
    runtimeDocument: options.runtimeDocument,
  });
  const publicationAuth = options.publicationAuthorizationStatusReceipt.payload;
  if (payload.publication_observed_boot_session_id !== publicationAuth.checked_boot_session_id ||
      payload.publication_observed_monotonic_ns !== publicationAuth.checked_monotonic_ns ||
      payload.publication_observed_at_utc !== publicationAuth.checked_at_utc ||
      payload.publication_aen_event_head_sequence !== publicationAuth.current_aen_event_head_sequence ||
      payload.publication_aen_event_head_digest !== publicationAuth.current_aen_event_head_digest ||
      payload.publication_admission_digest !== digestCanonical(options.aggregateAdmissionProof)) {
    fail('FINALITY_TIMING_PUBLICATION_JOIN', 'Finality timing does not join exact publication authorization/AEN/G0 admission evidence');
  }
  const projection = options.aggregateFinalityReceipt;
  const finalized = finalizeAggregate(options.pendingAggregate, projection, options.sector12Validation, {
    hostBindingDocument: options.hostBindingDocument,
    aggregateAdmissionProof: options.aggregateAdmissionProof,
  });
  if (finalized.aggregate_commitment_digest !== payload.aggregate_commitment_digest ||
      finalized.finalized_aggregate_digest !== payload.finalized_aggregate_digest ||
      projection.sector12_5_full_finality_receipt_digest !== digestCanonical(full) ||
      projection.sector12_5_observed_at_utc !== full.observedAtUtc || projection.tx_hash !== full.txHash.toLowerCase() ||
      projection.sector12_5_release_digest !== full.releaseSha256 ||
      payload.finality_observed_at_utc !== full.observedAtUtc ||
      projection.chain_id !== full.chainId || payload.finality_receipt_digest !== digestCanonical(projection) ||
      payload.finality_validation_admission_digest !== digestCanonical(options.sector12Validation)) {
    fail('FINALITY_TIMING_CRYPTO_JOIN', 'Finality timing does not join the full Sector12.5 receipt, derived projection, signed validation, and aggregate');
  }
  const local = BigInt(payload.local_admission_observed_monotonic_ns);
  const observed = BigInt(payload.finality_observed_monotonic_ns);
  const deadline = local + FINALITY_LATENCY_NS;
  const publication = BigInt(payload.publication_observed_monotonic_ns);
  const sameBoot = payload.local_admission_boot_session_id === payload.publication_observed_boot_session_id &&
    payload.publication_observed_boot_session_id === payload.finality_observed_boot_session_id;
  const expected = !sameBoot ? 'CLOCK_DOMAIN_CHANGED' : observed <= deadline ? 'ON_TIME' : 'LATE';
  if (BigInt(payload.deadline_monotonic_ns) !== deadline || payload.result !== expected ||
      (sameBoot && (publication < local || observed < publication)) ||
      Date.parse(payload.finality_observed_at_utc) < Date.parse(payload.publication_observed_at_utc)) {
    fail('FINALITY_TIMING_DECISION', 'Finality timing result/deadline is inconsistent with monotonic observations');
  }
  return wrapper;
}

export function validateFinalActivationValidationReceipt(receipt, options = {}) {
  exactKeys(receipt, [
    'schema', 'protocol', 'final_activation_id', 'binding_id', 'record_digest',
    'validated_at_utc', 'validated_boot_session_id', 'validated_monotonic_ns',
    'enforcement_admission_record_digest', 'final_activation_authorization_status_receipt_digest',
    'aggregate_commitment_digest', 'slot_admission_clock_receipt_digest',
    'finality_timing_receipt_digest', 'sector12_5_finality_receipt_digest',
    'chain_final_event_id', 'computed_terminal', 'state',
  ], 'finalActivationValidationReceipt', 'FINAL_ACTIVATION_VALIDATION_RECEIPT_SCHEMA');
  if (receipt.schema !== 'agng.sector14.final-activation-validation-receipt.v1' ||
      receipt.protocol !== 'AGNG-SECTOR14-FINAL-ACTIVATION-RECORD/1.0.0' ||
      receipt.computed_terminal !== 'LIVE_SECTOR14_LOCAL_TEE' ||
      receipt.state !== 'FINAL_ACTIVATION_VALIDATED_READY_FOR_DISTINCT_G0_REGISTRATION') {
    fail('FINAL_ACTIVATION_VALIDATION_RECEIPT_STATE', 'Historical final-activation validation receipt is not the exact validated terminal artifact');
  }
  for (const key of ['final_activation_id', 'binding_id', 'validated_boot_session_id', 'chain_final_event_id']) {
    requireString(receipt[key], `finalActivationValidationReceipt.${key}`);
  }
  for (const key of [
    'record_digest', 'enforcement_admission_record_digest',
    'final_activation_authorization_status_receipt_digest', 'aggregate_commitment_digest',
    'slot_admission_clock_receipt_digest', 'finality_timing_receipt_digest',
    'sector12_5_finality_receipt_digest',
  ]) requireDigest(receipt[key], `finalActivationValidationReceipt.${key}`);
  requireUtc(receipt.validated_at_utc, 'finalActivationValidationReceipt.validated_at_utc');
  requireDecimal(receipt.validated_monotonic_ns, 'finalActivationValidationReceipt.validated_monotonic_ns');
  if (options.bindingId && receipt.binding_id !== options.bindingId) {
    fail('FINAL_ACTIVATION_VALIDATION_RECEIPT_BINDING', 'Historical final-activation validation receipt binds a different host binding');
  }
  if (options.nowUtc) {
    requireUtc(options.nowUtc, 'options.nowUtc');
    if (Date.parse(receipt.validated_at_utc) > Date.parse(options.nowUtc)) {
      fail('FINAL_ACTIVATION_VALIDATION_RECEIPT_FUTURE', 'Historical final-activation validation receipt is future-dated');
    }
  }
  return receipt;
}

export function validateFinalActivationRegistrationReceipt(receipt, options = {}) {
  exactKeys(receipt, [
    'schema', 'authority', 'scope', 'state', 'transaction_mode',
    'clock_guard_functions', 'authorization_and_clock_sampled_inside_transaction',
    'final_activation_digest', 'validation_receipt_digest',
    'registration_authorization_status_receipt_digest', 'binding_id', 'host_binding_digest',
    'registration_observed_boot_session_id', 'registration_observed_monotonic_ns',
    'registration_observed_utc',
    'registration_authorization_predecessor_event_sequence',
    'registration_authorization_predecessor_event_digest',
    'activation_ledger_event_id', 'activation_ledger_event_sequence',
    'activation_ledger_event_hash', 'post_activation_ledger_event_head_sequence',
    'post_activation_ledger_event_head_digest', 'g0_transaction_id', 'receipt_digest',
  ], 'finalActivationRegistrationReceipt', 'FINAL_ACTIVATION_REGISTRATION_RECEIPT_SCHEMA');
  const { receipt_digest: claimedDigest, ...body } = receipt;
  if (receipt.schema !== 'agng.sector14.final-activation-registration-receipt.v1' ||
      receipt.authority !== 'MINI/G0' || receipt.scope !== 'FINAL_ACTIVATION_REGISTRATION_ATOMIC' ||
      receipt.state !== 'FINAL_ACTIVATION_REGISTERED' || receipt.transaction_mode !== 'BEGIN_IMMEDIATE' ||
      receipt.authorization_and_clock_sampled_inside_transaction !== true ||
      claimedDigest !== digestCanonical(body)) {
    fail('FINAL_ACTIVATION_REGISTRATION_RECEIPT_STATE', 'Final-activation registration receipt is not the exact atomic MINI/G0 result');
  }
  if (!Array.isArray(receipt.clock_guard_functions) ||
      receipt.clock_guard_functions.length !== FINAL_ACTIVATION_REGISTRATION_CLOCK_GUARDS.length ||
      receipt.clock_guard_functions.some((name, index) => name !== FINAL_ACTIVATION_REGISTRATION_CLOCK_GUARDS[index])) {
    fail('FINAL_ACTIVATION_REGISTRATION_CLOCK_GUARDS', 'Final-activation registration did not use the exact connection-local native clock guards');
  }
  for (const key of [
    'final_activation_digest', 'validation_receipt_digest',
    'registration_authorization_status_receipt_digest', 'host_binding_digest',
    'registration_authorization_predecessor_event_digest', 'activation_ledger_event_hash',
    'post_activation_ledger_event_head_digest', 'receipt_digest',
  ]) requireDigest(receipt[key], `finalActivationRegistrationReceipt.${key}`);
  for (const key of [
    'binding_id', 'registration_observed_boot_session_id', 'activation_ledger_event_id',
    'g0_transaction_id',
  ]) requireString(receipt[key], `finalActivationRegistrationReceipt.${key}`);
  for (const key of [
    'registration_observed_monotonic_ns', 'registration_authorization_predecessor_event_sequence',
    'activation_ledger_event_sequence', 'post_activation_ledger_event_head_sequence',
  ]) requireDecimal(receipt[key], `finalActivationRegistrationReceipt.${key}`, {
    positive: key !== 'registration_observed_monotonic_ns',
  });
  requireUtc(receipt.registration_observed_utc, 'finalActivationRegistrationReceipt.registration_observed_utc');
  const validation = validateFinalActivationValidationReceipt(options.validationReceipt, {
    bindingId: options.hostBindingDocument?.binding_id,
    nowUtc: receipt.registration_observed_utc,
  });
  if (!options.record || digestCanonical(options.record) !== receipt.final_activation_digest ||
      validation.record_digest !== receipt.final_activation_digest ||
      digestCanonical(validation) !== receipt.validation_receipt_digest ||
      receipt.registration_authorization_status_receipt_digest === validation.final_activation_authorization_status_receipt_digest ||
      receipt.binding_id !== options.hostBindingDocument?.binding_id ||
      receipt.host_binding_digest !== digestCanonical(options.hostBindingDocument) ||
      receipt.registration_observed_boot_session_id !== validation.validated_boot_session_id ||
      BigInt(receipt.registration_observed_monotonic_ns) <= BigInt(validation.validated_monotonic_ns) ||
      Date.parse(receipt.registration_observed_utc) < Date.parse(validation.validated_at_utc)) {
    fail('FINAL_ACTIVATION_REGISTRATION_RECEIPT_JOIN', 'Final-activation registration receipt does not join the validated record, host, and later same-boot transaction observation');
  }
  const predecessor = BigInt(receipt.registration_authorization_predecessor_event_sequence);
  const eventSequence = BigInt(receipt.activation_ledger_event_sequence);
  if (eventSequence !== predecessor + 1n ||
      receipt.post_activation_ledger_event_head_sequence !== receipt.activation_ledger_event_sequence ||
      receipt.post_activation_ledger_event_head_digest !== receipt.activation_ledger_event_hash) {
    fail('FINAL_ACTIVATION_REGISTRATION_LEDGER_ORDER', 'Final-activation registration must append the LIVE event immediately after its fresh authorization predecessor and make it the post-transaction head');
  }
  if (!options.registrationAuthorizationStatusReceipt || !options.registrationAuthorizationBinding ||
      !options.registrationAuthorizationStateEvents || !options.registrationAuthorizationLedgerEvent ||
      !options.registrationAuthorizationLedgerPredecessor || !options.runtimeDocument ||
      !options.expectedEnforcementAdmissionRecordDigest) {
    fail('FINAL_ACTIVATION_REGISTRATION_AUTHORIZATION_REQUIRED', 'Final-activation registration requires the exact fresh authorization receipt, local-ledger predecessor/admission event, AEN binding, latest authorization state, runtime, and enforced lineage');
  }
  {
    const registrationAuthorization = inspectAuthorizationStatusReceipt(
      options.registrationAuthorizationStatusReceipt,
      {
        hostBindingDocument: options.hostBindingDocument,
        currentBinding: options.registrationAuthorizationBinding,
        policyDigest: options.runtimeDocument.policy_digest,
        runtimeBindingDigest: options.runtimeDocument.runtime_binding_digest,
        currentBootSessionId: receipt.registration_observed_boot_session_id,
        currentMonotonicNs: receipt.registration_observed_monotonic_ns,
        nowUtc: receipt.registration_observed_utc,
        expectedPurpose: 'FINAL_ACTIVATION',
        expectedEffectSubjectDigest: receipt.final_activation_digest,
        expectedEffectSubjectType: 'FINAL_ACTIVATION_RECORD',
        expectedEnforcementAdmissionRecordDigest: options.expectedEnforcementAdmissionRecordDigest,
        latestAuthorizationStateEvents: options.registrationAuthorizationStateEvents,
        runtimeDocument: options.runtimeDocument,
      },
    ).payload;
    const authorizationEvent = options.registrationAuthorizationLedgerEvent;
    exactKeys(authorizationEvent, [
      'event_id', 'event_hash', 'event_sequence', 'event_type', 'subject_type',
      'subject_id', 'payload_digest', 'previous_event_sequence', 'previous_event_digest',
    ], 'registrationAuthorizationLedgerEvent', 'FINAL_ACTIVATION_REGISTRATION_AUTHORIZATION_SCHEMA');
    for (const key of ['event_hash', 'subject_id', 'payload_digest', 'previous_event_digest']) {
      requireDigest(authorizationEvent[key], `registrationAuthorizationLedgerEvent.${key}`);
    }
    for (const key of ['event_id', 'event_type', 'subject_type']) {
      requireString(authorizationEvent[key], `registrationAuthorizationLedgerEvent.${key}`);
    }
    requireDecimal(authorizationEvent.event_sequence, 'registrationAuthorizationLedgerEvent.event_sequence', { positive: true });
    requireDecimal(authorizationEvent.previous_event_sequence, 'registrationAuthorizationLedgerEvent.previous_event_sequence');
    const ledgerPredecessor = options.registrationAuthorizationLedgerPredecessor;
    exactKeys(ledgerPredecessor, ['event_sequence', 'event_hash'], 'registrationAuthorizationLedgerPredecessor', 'FINAL_ACTIVATION_REGISTRATION_AUTHORIZATION_SCHEMA');
    requireDecimal(ledgerPredecessor.event_sequence, 'registrationAuthorizationLedgerPredecessor.event_sequence');
    requireDigest(ledgerPredecessor.event_hash, 'registrationAuthorizationLedgerPredecessor.event_hash');
    if (authorizationEvent.event_type !== 'SECTOR14_AUTHORIZATION_STATUS_ADMITTED' ||
        authorizationEvent.subject_type !== 'SECTOR14_AUTHORIZATION_STATUS' ||
        authorizationEvent.subject_id !== receipt.final_activation_digest ||
        authorizationEvent.payload_digest !== digestCanonical(options.registrationAuthorizationStatusReceipt) ||
        BigInt(authorizationEvent.event_sequence) !== BigInt(authorizationEvent.previous_event_sequence) + 1n ||
        authorizationEvent.previous_event_sequence !== ledgerPredecessor.event_sequence ||
        authorizationEvent.previous_event_digest !== ledgerPredecessor.event_hash ||
        authorizationEvent.event_sequence !== receipt.registration_authorization_predecessor_event_sequence ||
        authorizationEvent.event_hash !== receipt.registration_authorization_predecessor_event_digest ||
        digestCanonical(options.registrationAuthorizationStatusReceipt) !== receipt.registration_authorization_status_receipt_digest ||
        registrationAuthorization.checked_boot_session_id !== receipt.registration_observed_boot_session_id ||
        registrationAuthorization.checked_monotonic_ns !== receipt.registration_observed_monotonic_ns ||
        registrationAuthorization.checked_at_utc !== receipt.registration_observed_utc ||
        registrationAuthorization.current_aen_event_head_sequence !== options.registrationAuthorizationBinding.aen_event_head_sequence ||
        registrationAuthorization.current_aen_event_head_digest !== options.registrationAuthorizationBinding.aen_event_head_digest) {
      fail('FINAL_ACTIVATION_REGISTRATION_AUTHORIZATION_JOIN', 'Final-activation registration does not join its fresh FINAL_ACTIVATION authorization admission, AEN binding, and exact predecessor ledger event');
    }
  }
  return receipt;
}

export function validateCurrentLiveStateSnapshotReceipt(wrapper, options = {}) {
  if (!options.runtimeDocument) fail('CURRENT_LIVE_SNAPSHOT_BINDING', 'Current-state snapshot requires exact runtime document');
  validateRuntimeConfig(options.runtimeDocument);
  validateCurrentBindingAgainstRuntime(options.currentBinding, options.runtimeDocument);
  const payload = validateSignedWrapper(wrapper, {
    schema: 'agng.sector14.current-live-state-snapshot-receipt.v1',
    trustedFingerprint: g0Endpoint(options.hostBindingDocument)?.receipt_verification_public_key_fingerprint_sha256,
    trustedAlgorithm: g0Endpoint(options.hostBindingDocument)?.receipt_verification_algorithm,
    path: 'currentLiveStateSnapshotReceipt',
  });
  exactKeys(payload, [
    'protocol', 'state', 'binding_id', 'host_binding_digest', 'runtime_binding_digest',
    'policy_digest', 'protocol_mode', 'runtime_convergence_state', 'latest_slot_id',
    'latest_sequence', 'latest_root_sequences',
    'final_activation_validation_receipt_digest', 'final_activation_record_digest',
    'final_activation_registration_receipt_digest',
    'historical_final_activation_state', 'no_newer_slot_or_failure', 'current_aen_event_head_sequence',
    'current_aen_event_head_digest', 'observed_boot_session_id', 'observed_monotonic_ns', 'observed_utc',
    'latest_local_source_kind', 'latest_local_source_digest', 'latest_local_source_event_sequence',
    'latest_local_source_event_digest', 'latest_local_state', 'historical_finalized_aggregate_digest',
    'historical_finality_validation_admission_digest', 'runtime_health_observation_digest',
    'runtime_health_state',
  ], 'currentLiveStateSnapshotReceipt.payload', 'CURRENT_LIVE_SNAPSHOT_SCHEMA');
  if (payload.protocol !== 'AGNG-SECTOR14-CURRENT-LIVE-SNAPSHOT/1.0' ||
      payload.state !== 'CURRENT_STATE_SNAPSHOT_AUTHENTICATED' || payload.protocol_mode !== 'SECTOR14_ENFORCED' ||
      !['CONVERGED', 'PENDING_POSTCOMMIT', 'RED_CUTOVER_RUNTIME_MISMATCH'].includes(payload.runtime_convergence_state) ||
      !['CONVERGED', 'DRIFTED', 'UNKNOWN'].includes(payload.runtime_health_state) ||
      typeof payload.no_newer_slot_or_failure !== 'boolean') {
    fail('CURRENT_LIVE_SNAPSHOT_STATE', 'Current-state snapshot identity or typed convergence/failure state is invalid');
  }
  for (const key of ['binding_id', 'latest_slot_id', 'observed_boot_session_id']) requireString(payload[key], `currentLiveStateSnapshotReceipt.payload.${key}`);
  if (payload.historical_final_activation_state !== 'FINAL_ACTIVATION_REGISTERED') {
    fail('CURRENT_LIVE_SNAPSHOT_STATE', 'Current-state snapshot lacks the distinct, durably registered final activation');
  }
  for (const key of ['host_binding_digest', 'runtime_binding_digest', 'policy_digest', 'final_activation_validation_receipt_digest', 'final_activation_record_digest', 'final_activation_registration_receipt_digest', 'current_aen_event_head_digest', 'latest_local_source_digest', 'latest_local_source_event_digest', 'historical_finalized_aggregate_digest', 'historical_finality_validation_admission_digest', 'runtime_health_observation_digest']) requireDigest(payload[key], `currentLiveStateSnapshotReceipt.payload.${key}`);
  for (const key of ['latest_sequence', 'current_aen_event_head_sequence', 'observed_monotonic_ns', 'latest_local_source_event_sequence']) requireDecimal(payload[key], `currentLiveStateSnapshotReceipt.payload.${key}`, { positive: ['latest_sequence', 'latest_local_source_event_sequence'].includes(key) });
  const sourceStates = {
    GREEN_AGGREGATE: 'LOCAL_TRIAD_GREEN_PUBLICATION_ELIGIBLE',
    ADMITTED_NON_GREEN_TRIAD: 'LOCAL_TRIAD_ADMITTED_NOT_PUBLIC',
    ADMITTED_GREEN_TRIAD_BLOCKED: 'LOCAL_TRIAD_GREEN_PREDECESSOR_FINALITY_BLOCKED',
    AGGREGATE_GAP: 'LOCAL_TRIAD_RED_GAP',
  };
  if (sourceStates[payload.latest_local_source_kind] !== payload.latest_local_state) {
    fail('CURRENT_LIVE_SNAPSHOT_SOURCE', 'Current-state snapshot local-source kind and state do not match');
  }
  requireUtc(payload.observed_utc, 'currentLiveStateSnapshotReceipt.payload.observed_utc');
  exactKeys(payload.latest_root_sequences, ROOTS, 'currentLiveStateSnapshotReceipt.payload.latest_root_sequences', 'CURRENT_LIVE_SNAPSHOT_SCHEMA');
  for (const root of ROOTS) {
    requireDecimal(payload.latest_root_sequences[root], `currentLiveStateSnapshotReceipt.payload.latest_root_sequences.${root}`, { positive: true });
    if (payload.latest_root_sequences[root] !== payload.latest_sequence) fail('CURRENT_LIVE_SNAPSHOT_TRIAD', 'Current-state snapshot roots do not share the latest sequence');
  }
  if (digestCanonical(options.hostBindingDocument) !== payload.host_binding_digest ||
      options.hostBindingDocument?.binding_id !== payload.binding_id ||
      options.runtimeDocument?.runtime_binding_digest !== payload.runtime_binding_digest ||
      options.runtimeDocument?.policy_digest !== payload.policy_digest ||
      options.currentBinding?.aen_event_head_sequence !== payload.current_aen_event_head_sequence ||
      options.currentBinding?.aen_event_head_digest !== payload.current_aen_event_head_digest) {
    fail('CURRENT_LIVE_SNAPSHOT_BINDING', 'Current-state snapshot does not join the adopted host and current AEN head');
  }
  return wrapper;
}

const CURRENT_RUNTIME_HEALTH_MAX_AGE_NS = 300_000_000_000n;

function validateCurrentRuntimeHealthObservation(observation, snapshot, now) {
  exactKeys(observation, [
    'schema', 'state', 'health_sequence', 'previous_observation_digest',
    'binding_id', 'host_binding_digest', 'runtime_binding_digest',
    'cutover_preparation_digest', 'observed_runtime_config_file_sha256',
    'observed_coordinator_program_arguments_sha256',
    'observed_watchdog_program_arguments_sha256', 'observed_g0_writer_binding_digest',
    'mismatch_fields', 'observed_boot_session_id', 'observed_monotonic_ns',
    'observed_utc', 'health_validator_digest',
  ], 'currentRuntimeHealthObservation', 'CURRENT_RUNTIME_HEALTH_SCHEMA');
  if (observation.schema !== 'agng.sector14.runtime-health-observation.v1' ||
      !['RECOVERED', 'DRIFTED'].includes(observation.state) ||
      !Array.isArray(observation.mismatch_fields) ||
      digestCanonical(observation) !== snapshot.runtime_health_observation_digest) {
    fail('CURRENT_RUNTIME_HEALTH_SCHEMA', 'Current LIVE runtime-health observation is malformed or substituted');
  }
  for (const key of [
    'host_binding_digest', 'runtime_binding_digest', 'cutover_preparation_digest',
    'observed_runtime_config_file_sha256', 'observed_coordinator_program_arguments_sha256',
    'observed_watchdog_program_arguments_sha256', 'observed_g0_writer_binding_digest',
    'health_validator_digest',
  ]) requireDigest(observation[key], `currentRuntimeHealthObservation.${key}`);
  for (const key of ['health_sequence', 'observed_monotonic_ns']) {
    requireDecimal(observation[key], `currentRuntimeHealthObservation.${key}`, { positive: key === 'health_sequence' });
  }
  requireString(observation.binding_id, 'currentRuntimeHealthObservation.binding_id');
  requireString(observation.observed_boot_session_id, 'currentRuntimeHealthObservation.observed_boot_session_id');
  requireUtc(observation.observed_utc, 'currentRuntimeHealthObservation.observed_utc');
  const mismatches = observation.mismatch_fields;
  const canonicalMismatchOrder = [
    'runtime_config_file_sha256', 'coordinator_program_arguments_sha256',
    'watchdog_program_arguments_sha256', 'g0_writer_binding_digest',
  ];
  if (mismatches.some((value, index) => !canonicalMismatchOrder.includes(value) ||
      (index > 0 && canonicalMismatchOrder.indexOf(mismatches[index - 1]) >= canonicalMismatchOrder.indexOf(value))) ||
      new Set(mismatches).size !== mismatches.length ||
      (observation.state === 'RECOVERED' ? mismatches.length !== 0 : mismatches.length === 0)) {
    fail('CURRENT_RUNTIME_HEALTH_SCHEMA', 'Runtime-health mismatch fields are not exact canonical state evidence');
  }
  if (observation.binding_id !== snapshot.binding_id ||
      observation.host_binding_digest !== snapshot.host_binding_digest ||
      observation.runtime_binding_digest !== snapshot.runtime_binding_digest) {
    fail('CURRENT_RUNTIME_HEALTH_BINDING', 'Runtime-health observation does not bind the authenticated current snapshot');
  }
  const sameBoot = observation.observed_boot_session_id === now.boot_session_id;
  const observedNs = BigInt(observation.observed_monotonic_ns);
  const nowNs = BigInt(now.continuous_ns);
  const fresh = sameBoot && observedNs <= nowNs && nowNs - observedNs <= CURRENT_RUNTIME_HEALTH_MAX_AGE_NS &&
    Date.parse(observation.observed_utc) <= Date.parse(now.utc);
  const expected = fresh ? (observation.state === 'RECOVERED' ? 'CONVERGED' : 'DRIFTED') : 'UNKNOWN';
  if (snapshot.runtime_health_state !== expected) {
    fail('CURRENT_RUNTIME_HEALTH_STATE', 'Snapshot runtime-health state does not truthfully normalize the latest same-boot bounded observation');
  }
  return { fresh, sameBoot, normalizedState: expected };
}

export async function evaluateCurrentLiveDecision(inputs, {
  clock: currentClock,
  currentStateReader,
  allowTestClock = false,
} = {}) {
  for (const key of [
    'hostBindingDocument', 'policyDigest', 'runtimeBindingDigest', 'runtimeDocument',
    'policy', 'enforcementAdmissionRecordDigest',
  ]) if (inputs[key] === undefined || inputs[key] === null) fail('CURRENT_LIVE_EVIDENCE_REQUIRED', `Current LIVE decision requires ${key}`);
  if (!currentClock || typeof currentClock.readCurrentObservation !== 'function' ||
      (currentClock.provider !== 'NATIVE_SECTOR14_MACH_CONTINUOUS_TIME' &&
       !(allowTestClock && currentClock.provider === 'INJECTED_TEST_ONLY'))) {
    fail('CURRENT_LIVE_CLOCK_REQUIRED', 'Current LIVE must independently sample the bound native continuous clock at evaluation time');
  }
  const observation = await currentClock.readCurrentObservation();
  exactKeys(observation, ['source', 'boot_session_id', 'continuous_ns', 'utc', 'host_binding_digest'], 'currentLiveClockObservation', 'CURRENT_LIVE_CLOCK_SCHEMA');
  if (observation.source !== currentClock.provider || observation.host_binding_digest !== digestCanonical(inputs.hostBindingDocument)) {
    fail('CURRENT_LIVE_CLOCK_BINDING', 'Current LIVE clock observation does not bind the measured provider and adopted host');
  }
  requireString(observation.boot_session_id, 'currentLiveClockObservation.boot_session_id');
  requireDecimal(observation.continuous_ns, 'currentLiveClockObservation.continuous_ns');
  requireUtc(observation.utc, 'currentLiveClockObservation.utc');
  if (!currentStateReader || currentStateReader.authority !== 'MINI/G0' ||
      currentStateReader.scope !== 'CURRENT_LIVE_READ_ONLY' ||
      currentStateReader.atomicLatestRead !== true ||
      currentStateReader.transactionMode !== 'BEGIN_IMMEDIATE' ||
      typeof currentStateReader.readAtomicCurrentLiveEvidence !== 'function') {
    fail('CURRENT_LIVE_ATOMIC_READER_REQUIRED', 'Current LIVE requires the measured MINI/G0 read-only BEGIN IMMEDIATE latest-state evaluator');
  }
  assertSqliteConnectionGuards(currentStateReader.sqliteConnectionGuards);
  const atomic = await currentStateReader.readAtomicCurrentLiveEvidence({ observation });
  exactKeys(atomic, [
    'current_live_state_snapshot_receipt', 'current_live_authorization_status_receipt',
    'current_binding', 'current_authorization_state_events', 'latest_local_source',
    'historical_finality', 'runtime_health_observation', 'current_aggregate_admission_record',
    'current_live_subject_digest', 'final_activation_record',
    'final_activation_validation_receipt', 'final_activation_registration_receipt',
    'final_activation_registration_authorization_status_receipt',
    'final_activation_registration_authorization_state_events',
    'final_activation_registration_authorization_ledger_event',
    'final_activation_registration_authorization_ledger_predecessor',
    'final_activation_registration_predecessor_binding',
  ], 'currentLiveAtomicEvidence', 'CURRENT_LIVE_ATOMIC_READ_SCHEMA');
  const current = {
    currentLiveStateSnapshotReceipt: atomic.current_live_state_snapshot_receipt,
    currentLiveAuthorizationStatusReceipt: atomic.current_live_authorization_status_receipt,
    currentBinding: atomic.current_binding,
    currentAuthorizationStateEvents: atomic.current_authorization_state_events,
    latestLocalSource: atomic.latest_local_source,
    historicalFinality: atomic.historical_finality,
    runtimeHealthObservation: atomic.runtime_health_observation,
    currentAggregateAdmissionRecord: atomic.current_aggregate_admission_record,
    currentLiveSubjectDigest: atomic.current_live_subject_digest,
    finalActivationRecord: atomic.final_activation_record,
    finalActivationValidationReceipt: atomic.final_activation_validation_receipt,
    finalActivationRegistrationReceipt: atomic.final_activation_registration_receipt,
    finalActivationRegistrationAuthorizationStatusReceipt: atomic.final_activation_registration_authorization_status_receipt,
    finalActivationRegistrationAuthorizationStateEvents: atomic.final_activation_registration_authorization_state_events,
    finalActivationRegistrationAuthorizationLedgerEvent: atomic.final_activation_registration_authorization_ledger_event,
    finalActivationRegistrationAuthorizationLedgerPredecessor: atomic.final_activation_registration_authorization_ledger_predecessor,
    finalActivationRegistrationPredecessorBinding: atomic.final_activation_registration_predecessor_binding,
  };
  const snapshot = validateCurrentLiveStateSnapshotReceipt(current.currentLiveStateSnapshotReceipt, {
    hostBindingDocument: inputs.hostBindingDocument,
    currentBinding: current.currentBinding,
    runtimeDocument: inputs.runtimeDocument,
  }).payload;
  exactKeys(current.latestLocalSource, ['kind', 'digest', 'event_sequence', 'event_digest', 'state'], 'currentLiveAtomicEvidence.latest_local_source', 'CURRENT_LIVE_ATOMIC_READ_SCHEMA');
  if (!['GREEN_AGGREGATE', 'ADMITTED_NON_GREEN_TRIAD', 'ADMITTED_GREEN_TRIAD_BLOCKED', 'AGGREGATE_GAP'].includes(current.latestLocalSource.kind) ||
      !['LOCAL_TRIAD_GREEN_PUBLICATION_ELIGIBLE', 'LOCAL_TRIAD_ADMITTED_NOT_PUBLIC', 'LOCAL_TRIAD_GREEN_PREDECESSOR_FINALITY_BLOCKED', 'LOCAL_TRIAD_RED_GAP'].includes(current.latestLocalSource.state)) {
    fail('CURRENT_LIVE_SOURCE_SCHEMA', 'Atomic latest-local source has an unknown typed branch');
  }
  for (const key of ['digest', 'event_digest']) requireDigest(current.latestLocalSource[key], `currentLiveAtomicEvidence.latest_local_source.${key}`);
  requireDecimal(current.latestLocalSource.event_sequence, 'currentLiveAtomicEvidence.latest_local_source.event_sequence', { positive: true });
  exactKeys(current.historicalFinality, ['finalized_aggregate_digest', 'finality_validation_admission_digest'], 'currentLiveAtomicEvidence.historical_finality', 'CURRENT_LIVE_ATOMIC_READ_SCHEMA');
  for (const key of ['finalized_aggregate_digest', 'finality_validation_admission_digest']) requireDigest(current.historicalFinality[key], `currentLiveAtomicEvidence.historical_finality.${key}`);
  if (snapshot.observed_boot_session_id !== observation.boot_session_id ||
      snapshot.observed_monotonic_ns !== observation.continuous_ns ||
      snapshot.observed_utc !== observation.utc) {
    fail('CURRENT_LIVE_SNAPSHOT_STALE', 'Authenticated current-state snapshot is not the atomic latest-state read at the independent clock sample');
  }
  if (snapshot.latest_local_source_kind !== current.latestLocalSource.kind ||
      snapshot.latest_local_source_digest !== current.latestLocalSource.digest ||
      snapshot.latest_local_source_event_sequence !== current.latestLocalSource.event_sequence ||
      snapshot.latest_local_source_event_digest !== current.latestLocalSource.event_digest ||
      snapshot.latest_local_state !== current.latestLocalSource.state ||
      snapshot.historical_finalized_aggregate_digest !== current.historicalFinality.finalized_aggregate_digest ||
      snapshot.historical_finality_validation_admission_digest !== current.historicalFinality.finality_validation_admission_digest) {
    fail('CURRENT_LIVE_SOURCE_SUBSTITUTION', 'Authenticated snapshot does not bind the atomically selected current source and independent historical finality');
  }
  const runtimeHealth = validateCurrentRuntimeHealthObservation(
    current.runtimeHealthObservation, snapshot, observation,
  );
  if (current.currentLiveSubjectDigest !== digestCanonical(current.currentLiveStateSnapshotReceipt)) {
    fail('CURRENT_LIVE_SUBJECT', 'CURRENT_LIVE_QUERY authorization must bind the authenticated current-state snapshot');
  }
  if (snapshot.final_activation_record_digest !== digestCanonical(current.finalActivationRecord) ||
      snapshot.final_activation_validation_receipt_digest !== digestCanonical(current.finalActivationValidationReceipt) ||
      snapshot.final_activation_registration_receipt_digest !== current.finalActivationRegistrationReceipt?.receipt_digest ||
      current.finalActivationValidationReceipt?.state !== 'FINAL_ACTIVATION_VALIDATED_READY_FOR_DISTINCT_G0_REGISTRATION' ||
      current.finalActivationRegistrationReceipt?.state !== 'FINAL_ACTIVATION_REGISTERED') {
    fail('CURRENT_LIVE_FINAL_ACTIVATION', 'Current LIVE snapshot does not bind the exact final-activation record, validation, and distinct G0 registration');
  }
  const finalActivationValidation = validateFinalActivationValidationReceipt(current.finalActivationValidationReceipt, {
    bindingId: snapshot.binding_id,
    nowUtc: observation.utc,
  });
  if (finalActivationValidation.enforcement_admission_record_digest !== inputs.enforcementAdmissionRecordDigest ||
      finalActivationValidation.record_digest !== digestCanonical(current.finalActivationRecord)) {
    fail('CURRENT_LIVE_FINAL_ACTIVATION', 'Historical final-activation validation receipt does not join the exact final record and enforced eligibility lineage');
  }
  const finalActivationRegistration = validateFinalActivationRegistrationReceipt(
    current.finalActivationRegistrationReceipt,
    {
      record: current.finalActivationRecord,
      validationReceipt: current.finalActivationValidationReceipt,
      hostBindingDocument: inputs.hostBindingDocument,
      registrationAuthorizationStatusReceipt: current.finalActivationRegistrationAuthorizationStatusReceipt,
      registrationAuthorizationBinding: current.finalActivationRegistrationPredecessorBinding,
      registrationAuthorizationStateEvents: current.finalActivationRegistrationAuthorizationStateEvents,
      registrationAuthorizationLedgerEvent: current.finalActivationRegistrationAuthorizationLedgerEvent,
      registrationAuthorizationLedgerPredecessor: current.finalActivationRegistrationAuthorizationLedgerPredecessor,
      runtimeDocument: inputs.runtimeDocument,
      expectedEnforcementAdmissionRecordDigest: inputs.enforcementAdmissionRecordDigest,
    },
  );
  if (finalActivationRegistration.binding_id !== snapshot.binding_id ||
      finalActivationRegistration.host_binding_digest !== snapshot.host_binding_digest) {
    fail('CURRENT_LIVE_FINAL_ACTIVATION', 'Current LIVE final-activation registration does not join the adopted host');
  }
  const authInspection = inspectAuthorizationStatusReceipt(current.currentLiveAuthorizationStatusReceipt, {
    hostBindingDocument: inputs.hostBindingDocument,
    currentBinding: current.currentBinding,
    policyDigest: inputs.policyDigest,
    runtimeBindingDigest: inputs.runtimeBindingDigest,
    currentBootSessionId: observation.boot_session_id,
    currentMonotonicNs: observation.continuous_ns,
    nowUtc: observation.utc,
    expectedPurpose: 'CURRENT_LIVE_QUERY',
    expectedEffectSubjectDigest: current.currentLiveSubjectDigest,
    expectedEffectSubjectType: 'CURRENT_LIVE_STATE_SNAPSHOT',
    expectedEnforcementAdmissionRecordDigest: inputs.enforcementAdmissionRecordDigest,
    latestAuthorizationStateEvents: current.currentAuthorizationStateEvents,
    runtimeDocument: inputs.runtimeDocument,
    allowInactiveCurrentLive: true,
  });
  const auth = authInspection.payload;
  if (auth.checked_boot_session_id !== observation.boot_session_id ||
      auth.checked_monotonic_ns !== observation.continuous_ns ||
      auth.checked_at_utc !== observation.utc) {
    fail('CURRENT_LIVE_AUTHORIZATION_NOT_ATOMIC', 'CURRENT_LIVE_QUERY authorization status was not evaluated in the same atomic latest-state observation');
  }
  const reasons = [...authInspection.healthReasons];
  if (snapshot.runtime_convergence_state !== 'CONVERGED' || snapshot.runtime_health_state !== 'CONVERGED' || !runtimeHealth.fresh) reasons.push('CURRENT_RUNTIME_NOT_CONVERGED');
  if (snapshot.no_newer_slot_or_failure !== true) reasons.push('NEWER_SLOT_OR_FAILURE');
  if (current.latestLocalSource.kind !== 'GREEN_AGGREGATE') {
    if (current.currentAggregateAdmissionRecord !== null) {
      fail('CURRENT_LIVE_SOURCE_SUBSTITUTION', 'A non-green current source may not smuggle a current aggregate-admission record');
    }
    reasons.push(`LATEST_LOCAL_SOURCE_${current.latestLocalSource.kind}`);
    const body = {
      schema: 'agng.sector14.current-live-decision.v1', assurance_profile: ASSURANCE_PROFILE,
      binding_id: auth.binding_id, host_binding_digest: auth.host_binding_digest,
      runtime_binding_digest: auth.runtime_binding_digest, policy_digest: auth.policy_digest,
      observed_boot_session_id: observation.boot_session_id, observed_monotonic_ns: observation.continuous_ns,
      observed_utc: observation.utc, latest_slot_id: snapshot.latest_slot_id, latest_sequence: snapshot.latest_sequence,
      latest_local_source_kind: current.latestLocalSource.kind, latest_local_source_digest: current.latestLocalSource.digest,
      latest_local_source_event_sequence: current.latestLocalSource.event_sequence,
      latest_local_source_event_digest: current.latestLocalSource.event_digest, latest_local_state: current.latestLocalSource.state,
      historical_finalized_aggregate_digest: current.historicalFinality.finalized_aggregate_digest,
      historical_finality_validation_admission_digest: current.historicalFinality.finality_validation_admission_digest,
      authorization_status_receipt_digest: digestCanonical(current.currentLiveAuthorizationStatusReceipt),
      current_state_snapshot_receipt_digest: digestCanonical(current.currentLiveStateSnapshotReceipt),
      final_activation_validation_receipt_digest: digestCanonical(current.finalActivationValidationReceipt),
      final_activation_record_digest: digestCanonical(current.finalActivationRecord),
      final_activation_registration_receipt_digest: current.finalActivationRegistrationReceipt.receipt_digest,
      slot_admission_clock_receipt_digest: null, finality_timing_receipt_digest: null,
      next_deadline_monotonic_ns: null, allowed_lateness_ns: null, freshness_expires_monotonic_ns: null,
      result: 'CURRENT_LIVE_RED', reasons,
    };
    return { ...body, decision_digest: digestCanonical(body) };
  }
  const aggregateAdmission = current.currentAggregateAdmissionRecord;
  exactKeys(aggregateAdmission, [
    'schema', 'state', 'slot_id', 'binding_id', 'local_triad_digest',
    'slot_admission_clock_receipt_digest', 'authorization_status_receipt_digest',
    'a0_attestation_digest', 'c0_attestation_digest', 'g0_attestation_digest',
  ], 'currentLiveAtomicEvidence.current_aggregate_admission_record', 'CURRENT_LIVE_GREEN_SOURCE_SCHEMA');
  if (aggregateAdmission.schema !== 'agng.sector14.aggregate-admission-record.v1' ||
      aggregateAdmission.state !== 'G0_AGGREGATE_ADMITTED' ||
      aggregateAdmission.binding_id !== snapshot.binding_id ||
      aggregateAdmission.slot_id !== snapshot.latest_slot_id ||
      digestCanonical(aggregateAdmission) !== current.latestLocalSource.digest) {
    fail('CURRENT_LIVE_GREEN_SOURCE_SUBSTITUTION', 'GREEN current source is not the exact current aggregate-admission record');
  }
  for (const key of [
    'local_triad_digest', 'slot_admission_clock_receipt_digest', 'authorization_status_receipt_digest',
    'a0_attestation_digest', 'c0_attestation_digest', 'g0_attestation_digest',
  ]) requireDigest(aggregateAdmission[key], `currentAggregateAdmission.${key}`);
  // An admitted local aggregate can be the newest source while its public-chain
  // finality/timing evidence is still in flight.  It is not safe to turn that
  // ordinary intermediate state into an exception (which would leave no
  // durable decision), nor to reuse historical finality as current evidence.
  // Preserve the exact aggregate source and return a typed RED with every
  // current timing field null until the complete current-finality set exists.
  const aggregateEvidenceKeys = [
    'slotCommitAuthorizationStatusReceipt', 'slotAdmissionClockReceipt', 'slotCommitBinding',
    'slotCommitAuthorizationStateEvents', 'aggregateAdmissionProof', 'pendingAggregate',
    'slotPlanDigest', 'rootAttestationDigests', 'expectedSlotDeadlineMonotonicNs',
  ];
  const finalityEvidenceKeys = [
    'publicationAuthorizationStatusReceipt', 'finalityTimingReceipt', 'publicationBinding',
    'publicationAuthorizationStateEvents', 'sector12_5FullReceipt', 'aggregateFinalityReceipt',
    'sector12Validation',
  ];
  for (const key of aggregateEvidenceKeys) {
    if (inputs[key] === undefined || inputs[key] === null) {
      fail('CURRENT_LIVE_GREEN_EVIDENCE_REQUIRED', `GREEN aggregate source requires ${key}`);
    }
  }
  const candidateLocalTriadDigest = inputs.slotAdmissionClockReceipt.payload?.local_triad_digest;
  requireDigest(candidateLocalTriadDigest, 'inputs.slotAdmissionClockReceipt.payload.local_triad_digest');
  if (aggregateAdmission.local_triad_digest !== candidateLocalTriadDigest ||
      aggregateAdmission.slot_admission_clock_receipt_digest !== digestCanonical(inputs.slotAdmissionClockReceipt) ||
      aggregateAdmission.authorization_status_receipt_digest !== digestCanonical(inputs.slotCommitAuthorizationStatusReceipt)) {
    fail('CURRENT_LIVE_GREEN_SOURCE_SUBSTITUTION', 'Aggregate admission does not exactly join the current signed clock, SLOT_COMMIT authority, and local triad');
  }
  exactKeys(inputs.rootAttestationDigests, ROOTS, 'inputs.rootAttestationDigests', 'CURRENT_LIVE_GREEN_SOURCE_SCHEMA');
  for (const root of ROOTS) {
    const field = `${root.toLowerCase()}_attestation_digest`;
    if (aggregateAdmission[field] !== inputs.rootAttestationDigests[root]) {
      fail('CURRENT_LIVE_GREEN_SOURCE_SUBSTITUTION', 'Aggregate admission root attestations do not join the exact signed current triad');
    }
  }
  const proofPayload = inputs.aggregateAdmissionProof?.payload;
  if (!proofPayload || proofPayload.slot_id !== aggregateAdmission.slot_id ||
      proofPayload.sequence !== snapshot.latest_sequence ||
      proofPayload.aggregate_commitment_digest !== inputs.pendingAggregate?.aggregate_commitment_digest ||
      inputs.pendingAggregate?.slot_id !== aggregateAdmission.slot_id ||
      inputs.pendingAggregate?.sequence !== snapshot.latest_sequence ||
      digestCanonical(proofPayload.root_commitment_digests) !== digestCanonical(inputs.pendingAggregate?.root_commitment_digests)) {
    fail('CURRENT_LIVE_GREEN_SOURCE_SUBSTITUTION', 'Aggregate admission proof and pending aggregate do not independently join the current aggregate source');
  }
  const clock = validateSlotAdmissionClockReceipt(inputs.slotAdmissionClockReceipt, {
    hostBindingDocument: inputs.hostBindingDocument, policy: inputs.policy,
    authorizationStatusReceipt: inputs.slotCommitAuthorizationStatusReceipt, slotCommitBinding: inputs.slotCommitBinding,
    expectedEnforcementAdmissionRecordDigest: inputs.enforcementAdmissionRecordDigest,
    latestAuthorizationStateEvents: inputs.slotCommitAuthorizationStateEvents, runtimeDocument: inputs.runtimeDocument,
    slotPlanDigest: inputs.slotPlanDigest, localTriadDigest: candidateLocalTriadDigest,
    rootAttestationDigests: inputs.rootAttestationDigests, expectedSlotId: snapshot.latest_slot_id,
    expectedSequence: snapshot.latest_sequence, expectedBootSessionId: inputs.slotCommitBinding.cadence_boot_session_id,
    expectedDeadlineMonotonicNs: inputs.expectedSlotDeadlineMonotonicNs,
  }).payload;
  const finalityEvidencePresent = finalityEvidenceKeys.filter((key) => inputs[key] !== undefined && inputs[key] !== null);
  if (finalityEvidencePresent.length === 0) {
    const body = {
      schema: 'agng.sector14.current-live-decision.v1', assurance_profile: ASSURANCE_PROFILE,
      binding_id: auth.binding_id, host_binding_digest: auth.host_binding_digest,
      runtime_binding_digest: auth.runtime_binding_digest, policy_digest: auth.policy_digest,
      observed_boot_session_id: observation.boot_session_id, observed_monotonic_ns: observation.continuous_ns,
      observed_utc: observation.utc, latest_slot_id: snapshot.latest_slot_id, latest_sequence: snapshot.latest_sequence,
      latest_local_source_kind: current.latestLocalSource.kind, latest_local_source_digest: current.latestLocalSource.digest,
      latest_local_source_event_sequence: current.latestLocalSource.event_sequence,
      latest_local_source_event_digest: current.latestLocalSource.event_digest, latest_local_state: current.latestLocalSource.state,
      historical_finalized_aggregate_digest: current.historicalFinality.finalized_aggregate_digest,
      historical_finality_validation_admission_digest: current.historicalFinality.finality_validation_admission_digest,
      authorization_status_receipt_digest: digestCanonical(current.currentLiveAuthorizationStatusReceipt),
      current_state_snapshot_receipt_digest: digestCanonical(current.currentLiveStateSnapshotReceipt),
      final_activation_validation_receipt_digest: digestCanonical(current.finalActivationValidationReceipt),
      final_activation_record_digest: digestCanonical(current.finalActivationRecord),
      final_activation_registration_receipt_digest: current.finalActivationRegistrationReceipt.receipt_digest,
      slot_admission_clock_receipt_digest: null, finality_timing_receipt_digest: null,
      next_deadline_monotonic_ns: null, allowed_lateness_ns: null, freshness_expires_monotonic_ns: null,
      result: 'CURRENT_LIVE_RED', reasons: ['LATEST_GREEN_AGGREGATE_FINALITY_PENDING', ...reasons],
    };
    return { ...body, decision_digest: digestCanonical(body) };
  }
  if (finalityEvidencePresent.length !== finalityEvidenceKeys.length) {
    fail('CURRENT_LIVE_GREEN_EVIDENCE_REQUIRED', 'GREEN aggregate finality evidence is partially present');
  }
  const finality = validateFinalityTimingReceipt(inputs.finalityTimingReceipt, {
    hostBindingDocument: inputs.hostBindingDocument, slotAdmissionClockReceipt: inputs.slotAdmissionClockReceipt,
    publicationAuthorizationStatusReceipt: inputs.publicationAuthorizationStatusReceipt, publicationBinding: inputs.publicationBinding,
    policy: inputs.policy, nowUtc: observation.utc, expectedEnforcementAdmissionRecordDigest: inputs.enforcementAdmissionRecordDigest,
    publicationAuthorizationStateEvents: inputs.publicationAuthorizationStateEvents, runtimeDocument: inputs.runtimeDocument,
    sector12_5FullReceipt: inputs.sector12_5FullReceipt, aggregateFinalityReceipt: inputs.aggregateFinalityReceipt,
    sector12Validation: inputs.sector12Validation, aggregateAdmissionProof: inputs.aggregateAdmissionProof,
    pendingAggregate: inputs.pendingAggregate, slotCommitAuthorizationStatusReceipt: inputs.slotCommitAuthorizationStatusReceipt,
    slotCommitBinding: inputs.slotCommitBinding, slotCommitAuthorizationStateEvents: inputs.slotCommitAuthorizationStateEvents,
    slotPlanDigest: inputs.slotPlanDigest, localTriadDigest: candidateLocalTriadDigest,
    rootAttestationDigests: inputs.rootAttestationDigests, expectedSlotId: snapshot.latest_slot_id,
    expectedSequence: snapshot.latest_sequence, expectedBootSessionId: inputs.slotCommitBinding.cadence_boot_session_id,
    expectedDeadlineMonotonicNs: inputs.expectedSlotDeadlineMonotonicNs,
  }).payload;
  if (clock.result !== 'ON_TIME') reasons.push('LATEST_SLOT_NOT_ON_TIME');
  if (finality.result !== 'ON_TIME') reasons.push('LATEST_FINALITY_NOT_ON_TIME');
  if (clock.slot_id !== snapshot.latest_slot_id || clock.sequence !== snapshot.latest_sequence ||
      finality.slot_id !== snapshot.latest_slot_id || finality.sequence !== snapshot.latest_sequence) reasons.push('LATEST_SLOT_SUBSTITUTION');
  if (finality.finalized_aggregate_digest !== current.historicalFinality.finalized_aggregate_digest ||
      finality.finality_validation_admission_digest !== current.historicalFinality.finality_validation_admission_digest) reasons.push('HISTORICAL_FINALITY_SUBSTITUTION');
  if (observation.boot_session_id !== clock.boot_session_id) reasons.push('CURRENT_BOOT_DIFFERS_FROM_LATEST_SLOT');
  const freshnessExpires = BigInt(clock.next_deadline_monotonic_ns) + BigInt(clock.allowed_lateness_ns);
  if (BigInt(observation.continuous_ns) > freshnessExpires) reasons.push('LATEST_TRIAD_EXPIRED');
  const body = {
    schema: 'agng.sector14.current-live-decision.v1',
    assurance_profile: ASSURANCE_PROFILE,
    binding_id: auth.binding_id,
    host_binding_digest: auth.host_binding_digest,
    runtime_binding_digest: auth.runtime_binding_digest,
    policy_digest: auth.policy_digest,
    observed_boot_session_id: observation.boot_session_id,
    observed_monotonic_ns: observation.continuous_ns,
    observed_utc: observation.utc,
    latest_slot_id: snapshot.latest_slot_id,
    latest_sequence: snapshot.latest_sequence,
    latest_local_source_kind: current.latestLocalSource.kind,
    latest_local_source_digest: current.latestLocalSource.digest,
    latest_local_source_event_sequence: current.latestLocalSource.event_sequence,
    latest_local_source_event_digest: current.latestLocalSource.event_digest,
    latest_local_state: current.latestLocalSource.state,
    historical_finalized_aggregate_digest: current.historicalFinality.finalized_aggregate_digest,
    historical_finality_validation_admission_digest: current.historicalFinality.finality_validation_admission_digest,
    authorization_status_receipt_digest: digestCanonical(current.currentLiveAuthorizationStatusReceipt),
    current_state_snapshot_receipt_digest: digestCanonical(current.currentLiveStateSnapshotReceipt),
    final_activation_validation_receipt_digest: digestCanonical(current.finalActivationValidationReceipt),
    final_activation_record_digest: digestCanonical(current.finalActivationRecord),
    final_activation_registration_receipt_digest: current.finalActivationRegistrationReceipt.receipt_digest,
    slot_admission_clock_receipt_digest: digestCanonical(inputs.slotAdmissionClockReceipt),
    finality_timing_receipt_digest: digestCanonical(inputs.finalityTimingReceipt),
    next_deadline_monotonic_ns: clock.next_deadline_monotonic_ns,
    allowed_lateness_ns: clock.allowed_lateness_ns,
    freshness_expires_monotonic_ns: String(freshnessExpires),
    result: reasons.length === 0 ? 'CURRENT_LIVE_GREEN' : 'CURRENT_LIVE_RED',
    reasons,
  };
  return { ...body, decision_digest: digestCanonical(body) };
}

export function validateCurrentLiveDecisionAdmissionReceipt(receipt, options = {}) {
  exactKeys(receipt, [
    'schema', 'protocol', 'state', 'decision_digest', 'decision_result',
    'snapshot_receipt_digest', 'authorization_status_receipt_digest',
    'authorization_disposition', 'ledger_event_id', 'ledger_event_hash',
    'ledger_event_head_sequence', 'ledger_event_head_digest',
    'g0_writer_binding_digest', 'transaction_mode', 'latest_snapshot_cas',
  ], 'currentLiveDecisionAdmissionReceipt', 'CURRENT_LIVE_ADMISSION_SCHEMA');
  if (receipt.schema !== 'agng.sector14.current-live-decision-admission-receipt.v1' ||
      receipt.protocol !== 'AGNG-SECTOR14-CURRENT-LIVE-DECISION-ADMISSION/1.0' ||
      receipt.state !== 'CURRENT_LIVE_DECISION_DURABLY_ADMITTED' ||
      !['CURRENT_LIVE_GREEN', 'CURRENT_LIVE_RED'].includes(receipt.decision_result) ||
      !['ACTIVE_CURRENT_QUERY', 'NON_AUTHORIZING_HEALTH_FAILURE'].includes(receipt.authorization_disposition) ||
      receipt.transaction_mode !== 'BEGIN_IMMEDIATE' || receipt.latest_snapshot_cas !== 'EXACT_MATCH') {
    fail('CURRENT_LIVE_ADMISSION_IDENTITY', 'Current-LIVE admission receipt identity, result, disposition, or CAS mode is invalid');
  }
  for (const key of [
    'decision_digest', 'snapshot_receipt_digest', 'authorization_status_receipt_digest',
    'ledger_event_hash', 'ledger_event_head_digest', 'g0_writer_binding_digest',
  ]) requireDigest(receipt[key], `currentLiveDecisionAdmissionReceipt.${key}`);
  requireString(receipt.ledger_event_id, 'currentLiveDecisionAdmissionReceipt.ledger_event_id');
  requireDecimal(receipt.ledger_event_head_sequence, 'currentLiveDecisionAdmissionReceipt.ledger_event_head_sequence', { positive: true });
  const decision = options.decision;
  if (!decision ||
      digestCanonical(Object.fromEntries(Object.entries(decision).filter(([key]) => key !== 'decision_digest'))) !== decision.decision_digest ||
      receipt.decision_digest !== decision.decision_digest || receipt.decision_result !== decision.result ||
      receipt.snapshot_receipt_digest !== decision.current_state_snapshot_receipt_digest ||
      receipt.authorization_status_receipt_digest !== decision.authorization_status_receipt_digest) {
    fail('CURRENT_LIVE_ADMISSION_JOIN', 'Current-LIVE admission receipt does not bind the exact canonical decision and atomic evidence');
  }
  const authorizationFailureReasons = new Set([
    'CURRENT_ACTIVATION_AUTHORIZATION_REVOKED',
    'CURRENT_ACTIVATION_AUTHORIZATION_EXPIRED',
    'CURRENT_STANDING_AUTHORIZATION_REVOKED',
    'CURRENT_STANDING_AUTHORIZATION_EXPIRED',
  ]);
  // Do not derive custody disposition from a substring in untrusted decision
  // prose.  Only the finite authorization-health vocabulary emitted by the
  // signed status evaluator can make a current query non-authorizing.
  const expectedDisposition = decision.reasons.some((reason) => authorizationFailureReasons.has(reason))
    ? 'NON_AUTHORIZING_HEALTH_FAILURE'
    : 'ACTIVE_CURRENT_QUERY';
  if (receipt.authorization_disposition !== expectedDisposition ||
      receipt.g0_writer_binding_digest !== options.hostBindingDocument?.aen?.g0_writer_binding_digest_sha256) {
    fail('CURRENT_LIVE_ADMISSION_JOIN', 'Current-LIVE admission does not bind the correct authorization disposition and G0 writer');
  }
  return receipt;
}

export const AUTHORIZATION_STATUS_MAX_AGE_NS = String(MAX_AUTH_STATUS_AGE_NS);
export const CHAIN_FINALITY_LATENCY_NS = String(FINALITY_LATENCY_NS);
export const FINAL_ACTIVATION_REGISTRATION_CLOCK_GUARD_FUNCTIONS = FINAL_ACTIVATION_REGISTRATION_CLOCK_GUARDS;
