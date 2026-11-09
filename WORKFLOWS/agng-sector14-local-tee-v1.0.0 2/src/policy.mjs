import { ASSURANCE_PROFILE, AGGREGATE_PUBLIC_ALLOWLIST, DEFAULT_POLICY, PER_ROOT_PUBLIC_ALLOWLIST, REQUIRED_ROOT_IDS } from './constants.mjs';
import { digestCanonical } from './canonical.mjs';
import { fail } from './errors.mjs';
import { COORDINATOR_ADAPTER_BUILTIN_ALLOWLIST, WATCHDOG_ADAPTER_BUILTIN_ALLOWLIST } from './adapter-source-policy.mjs';

function exactSecondsToNs(value, path) {
  if (!Number.isSafeInteger(value) || value < 0) fail('POLICY_SCHEDULE', `${path} must be a nonnegative integer number of seconds`);
  return String(BigInt(value) * 1_000_000_000n);
}

const POLICY_SHAPE_DIGEST = 'e156a2d44253bde5d6688ca5fe3858a54e7a8970b4a9e2df5f9026c3b31284d4';
const POLICY_STATUSES = [
  'CONSTITUTIONAL_POLICY_CANDIDATE_NOT_ACTIVE',
  'CONSTITUTIONAL_POLICY_ADOPTED_ACTIVE',
];

function policyShape(value) {
  if (Array.isArray(value)) return { kind: 'array', length: value.length, items: value.map(policyShape) };
  if (value && typeof value === 'object') {
    return {
      kind: 'object',
      properties: Object.fromEntries(Object.keys(value).sort().map((key) => [key, policyShape(value[key])])),
    };
  }
  return { kind: typeof value };
}

export function validateSector14Policy(policy, { expectedStatus = null } = {}) {
  if (!policy || typeof policy !== 'object' || Array.isArray(policy) || digestCanonical(policyShape(policy)) !== POLICY_SHAPE_DIGEST) {
    fail('POLICY_EXACT_SCHEMA', 'Sector14 policy has missing, extra, reordered-type, or array-shape drift');
  }
  if (policy.protocol !== 'AGNG-SECTOR14-LOCAL-TEE/1.0.0' || policy.policy_version !== '1.0.0' ||
      !POLICY_STATUSES.includes(policy.policy_status) || (expectedStatus && policy.policy_status !== expectedStatus) ||
      policy.unknown_fields !== 'FORBIDDEN' || policy.coercion !== 'FORBIDDEN' ||
      policy.assurance_profile !== ASSURANCE_PROFILE || policy.write_forward !== true) {
    fail('POLICY_CONSTITUTIONAL_IDENTITY', 'Sector14 policy identity/status/strictness is invalid');
  }
  normalizedPolicy(policy);
  if (policy.schedule.interval_seconds !== 3600 || policy.schedule.allowed_early_seconds !== 30 ||
      policy.schedule.allowed_lateness_seconds !== 120 || policy.schedule.clock_source !== 'MACH_CONTINUOUS_TIME' ||
      policy.root_record_quorum.max_loop_age_seconds !== 300 ||
      policy.authority.canonical_host !== 'MINI' || policy.authority.single_durable_registrar !== 'MINI/G0' ||
      policy.aen.g0_single_writer !== true || policy.launchd.watchdog_notify_only !== true ||
      policy.launchd.coordinator_keepalive !== true || policy.launchd.coordinator_throttle_interval_seconds !== 300 ||
      policy.launchd.watchdog_may_write_aen !== false || policy.public_chain.constitutional !== true ||
      policy.public_chain.chain_finality_deadline_seconds_after_local_slot !== 1800 ||
      policy.schedule.wall_clock_cadence_role !== 'INFORMATIONAL_ONLY' ||
      policy.schedule.wall_clock_authorization_lease_role !== 'SECURITY_RELEVANT_HOST_UTC_BOUNDED_BY_MONOTONIC_STATUS_RECEIPT' ||
      policy.activation.adopted_policy_only_permitted_candidate_field_change !== 'policy_status' ||
      policy.activation.enforcement_admission_proof_protocol !== 'AGNG-SECTOR14-ENFORCEMENT-ADMISSION-PROOF/1.0.0' ||
      policy.activation.final_activation_record_protocol !== 'AGNG-SECTOR14-FINAL-ACTIVATION-RECORD/1.0.0' ||
      policy.activation.success_terminal !== 'LIVE_SECTOR14_LOCAL_TEE' ||
      policy.docker_verifier.cpu_limit !== '0.25') {
    fail('POLICY_CONSTITUTIONAL_VALUE', 'Sector14 policy constitutional values drifted');
  }
  for (const componentClass of ['FINAL_ACTIVATION_SCHEMA', 'G0_WRITER_AND_CURRENT_LIVE_EVALUATOR', 'SECTOR12_5_FINALITY_VALIDATOR']) {
    if (!policy.measurement.required_component_classes.includes(componentClass)) {
      fail('POLICY_CONSTITUTIONAL_VALUE', `Sector14 measurement omits required ${componentClass}`);
    }
  }
  for (const [actual, expected, label] of [
    [policy.public_projection.per_root_allowlisted_fields, PER_ROOT_PUBLIC_ALLOWLIST, 'per-root'],
    [policy.public_projection.aggregate_allowlisted_fields, AGGREGATE_PUBLIC_ALLOWLIST, 'aggregate'],
    [policy.activation.coordinator_adapter_node_builtin_allowlist, COORDINATOR_ADAPTER_BUILTIN_ALLOWLIST, 'coordinator adapter built-in'],
    [policy.activation.watchdog_adapter_node_builtin_allowlist, WATCHDOG_ADAPTER_BUILTIN_ALLOWLIST, 'watchdog adapter built-in'],
  ]) {
    if (!Array.isArray(actual) || actual.length !== expected.length || actual.some((value, index) => value !== expected[index])) {
      fail('POLICY_PUBLIC_ALLOWLIST', `Sector14 ${label} public allowlist differs from executable fields`);
    }
  }
  return policy;
}

export function validateAdoptedPolicy(candidate, adopted) {
  validateSector14Policy(candidate, { expectedStatus: 'CONSTITUTIONAL_POLICY_CANDIDATE_NOT_ACTIVE' });
  validateSector14Policy(adopted, { expectedStatus: 'CONSTITUTIONAL_POLICY_ADOPTED_ACTIVE' });
  const expected = { ...candidate, policy_status: 'CONSTITUTIONAL_POLICY_ADOPTED_ACTIVE' };
  if (digestCanonical(expected) !== digestCanonical(adopted)) {
    fail('POLICY_ADOPTION_DRIFT', 'Adopted policy may differ from the manifested candidate only by policy_status');
  }
  return adopted;
}

export function normalizedPolicy(policy = DEFAULT_POLICY) {
  if (policy?.schedule) {
    if (policy.assurance_profile !== ASSURANCE_PROFILE) fail('POLICY_PROFILE', 'Nested adopted policy assurance profile mismatch');
    const maxLoopAge = policy.root_record_quorum?.max_loop_age_seconds;
    if (!Number.isSafeInteger(maxLoopAge) || maxLoopAge < 1) {
      fail('POLICY_ROOT_FRESHNESS', 'Adopted policy must explicitly define root_record_quorum.max_loop_age_seconds');
    }
    return {
      schema: policy.protocol,
      assurance_profile: policy.assurance_profile,
      interval_ns: exactSecondsToNs(policy.schedule.interval_seconds, 'schedule.interval_seconds'),
      allowed_early_ns: exactSecondsToNs(policy.schedule.allowed_early_seconds, 'schedule.allowed_early_seconds'),
      allowed_lateness_ns: exactSecondsToNs(policy.schedule.allowed_lateness_seconds, 'schedule.allowed_lateness_seconds'),
      max_root_loop_age_ns: exactSecondsToNs(maxLoopAge, 'root_record_quorum.max_loop_age_seconds'),
      require_chain_finality: policy.public_chain?.constitutional === true,
      production_signer_provider: 'APPLE_SECURE_ENCLAVE',
      required_root_ids: REQUIRED_ROOT_IDS,
    };
  }
  const required = ['assurance_profile', 'interval_ns', 'allowed_early_ns', 'allowed_lateness_ns', 'max_root_loop_age_ns'];
  for (const field of required) {
    if (policy?.[field] === undefined) fail('POLICY_SCHEMA', `Flat policy.${field} is required`);
  }
  return { ...policy, required_root_ids: policy.required_root_ids ?? REQUIRED_ROOT_IDS };
}
