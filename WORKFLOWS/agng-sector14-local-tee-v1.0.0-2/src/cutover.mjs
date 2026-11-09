import { isAbsolute, join, normalize } from 'node:path';
import { digestCanonical } from './canonical.mjs';
import { fail } from './errors.mjs';
import { validateEnforcementAdmissionProof } from './enforcement-admission.mjs';
import { assertHostBindingPolicy, validateHostBindingDocument } from './host-binding.mjs';
import { validateAdoptedPolicy } from './policy.mjs';
import { validateCurrentBindingAgainstRuntime, validateRuntimeConfig } from './runtime-config.mjs';

const HEX = /^[0-9a-f]{64}$/;
const IMAGE = /^sha256:[0-9a-f]{64}$/;
const DECIMAL = /^(0|[1-9][0-9]*)$/;
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;

const PREPARATION_KEYS = Object.freeze([
  'schema', 'state', 'preparation_id', 'created_at_utc',
  'binding_id', 'binding_digest', 'policy_digest', 'runtime_binding_digest',
  'runtime_config_path', 'runtime_config_file_sha256', 'enforcement_admission_digest',
  'node_runtime_executable_path', 'node_runtime_executable_sha256',
  'node_runtime_code_requirement_sha256', 'coordinator_cli_path', 'coordinator_cli_sha256',
  'coordinator_adapter_module_path', 'coordinator_adapter_module_sha256',
  'watchdog_adapter_module_path', 'watchdog_adapter_module_sha256',
  'coordinator_launchd_plist_path', 'coordinator_launchd_plist_sha256',
  'watchdog_launchd_plist_path', 'watchdog_launchd_plist_sha256',
  'coordinator_label', 'watchdog_label',
  'coordinator_program_arguments', 'coordinator_program_arguments_sha256',
  'watchdog_program_arguments', 'watchdog_program_arguments_sha256',
  'verifier_image_digest', 'freshness_evaluator_sha256',
  'g0_writer_identity_digest', 'g0_writer_binding_digest', 'g0_authority',
  'aen_predecessor', 'files_fsynced', 'prepared_artifacts_immutable',
  'recovery_mode', 'legacy_freshness_reactivation_forbidden',
]);

const CONVERGENCE_KEYS = Object.freeze([
  'schema', 'receipt_id', 'receipt_sequence', 'previous_convergence_receipt_digest',
  'preparation_digest', 'observed_at_utc',
  'observed_runtime_binding_digest', 'observed_runtime_config_path',
  'observed_runtime_config_file_sha256', 'observed_node_runtime_executable_path',
  'observed_node_runtime_executable_sha256', 'observed_node_runtime_code_requirement_sha256',
  'observed_coordinator_cli_path', 'observed_coordinator_cli_sha256',
  'observed_coordinator_adapter_module_path', 'observed_coordinator_adapter_module_sha256',
  'observed_watchdog_adapter_module_path', 'observed_watchdog_adapter_module_sha256',
  'observed_coordinator_launchd_plist_path', 'observed_coordinator_launchd_plist_sha256',
  'observed_watchdog_launchd_plist_path', 'observed_watchdog_launchd_plist_sha256',
  'observed_coordinator_program_arguments', 'observed_coordinator_program_arguments_sha256',
  'observed_watchdog_program_arguments', 'observed_watchdog_program_arguments_sha256',
  'observed_verifier_image_digest', 'observed_freshness_evaluator_sha256',
  'observed_g0_writer_binding_digest', 'observed_coordinator_label',
  'observed_watchdog_label', 'observed_coordinator_service_loaded',
  'observed_watchdog_service_loaded', 'state', 'mismatch_fields',
  'recovery_disposition', 'append_only', 'legacy_freshness_reactivated',
]);

const PREPARATION_TO_OBSERVED = Object.freeze([
  ['runtime_binding_digest', 'observed_runtime_binding_digest'],
  ['runtime_config_path', 'observed_runtime_config_path'],
  ['runtime_config_file_sha256', 'observed_runtime_config_file_sha256'],
  ['node_runtime_executable_path', 'observed_node_runtime_executable_path'],
  ['node_runtime_executable_sha256', 'observed_node_runtime_executable_sha256'],
  ['node_runtime_code_requirement_sha256', 'observed_node_runtime_code_requirement_sha256'],
  ['coordinator_cli_path', 'observed_coordinator_cli_path'],
  ['coordinator_cli_sha256', 'observed_coordinator_cli_sha256'],
  ['coordinator_adapter_module_path', 'observed_coordinator_adapter_module_path'],
  ['coordinator_adapter_module_sha256', 'observed_coordinator_adapter_module_sha256'],
  ['watchdog_adapter_module_path', 'observed_watchdog_adapter_module_path'],
  ['watchdog_adapter_module_sha256', 'observed_watchdog_adapter_module_sha256'],
  ['coordinator_launchd_plist_path', 'observed_coordinator_launchd_plist_path'],
  ['coordinator_launchd_plist_sha256', 'observed_coordinator_launchd_plist_sha256'],
  ['watchdog_launchd_plist_path', 'observed_watchdog_launchd_plist_path'],
  ['watchdog_launchd_plist_sha256', 'observed_watchdog_launchd_plist_sha256'],
  ['coordinator_label', 'observed_coordinator_label'],
  ['watchdog_label', 'observed_watchdog_label'],
  ['coordinator_program_arguments', 'observed_coordinator_program_arguments'],
  ['coordinator_program_arguments_sha256', 'observed_coordinator_program_arguments_sha256'],
  ['watchdog_program_arguments', 'observed_watchdog_program_arguments'],
  ['watchdog_program_arguments_sha256', 'observed_watchdog_program_arguments_sha256'],
  ['verifier_image_digest', 'observed_verifier_image_digest'],
  ['freshness_evaluator_sha256', 'observed_freshness_evaluator_sha256'],
  ['g0_writer_binding_digest', 'observed_g0_writer_binding_digest'],
]);
const CUTOVER_MISMATCH_FIELDS = Object.freeze([
  ...PREPARATION_TO_OBSERVED.map(([, observedKey]) => observedKey),
  'observed_coordinator_service_loaded',
  'observed_watchdog_service_loaded',
]);

function exactKeys(value, expected, path) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    fail('CUTOVER_SCHEMA', `${path} must be an object`);
  }
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  if (actual.length !== wanted.length || actual.some((key, index) => key !== wanted[index])) {
    fail('CUTOVER_SCHEMA', `${path} has missing or extra fields`);
  }
}

function digest(value, path) {
  if (typeof value !== 'string' || !HEX.test(value)) fail('CUTOVER_DIGEST', `${path} must be 64 lowercase hex`);
}

function nonempty(value, path) {
  if (typeof value !== 'string' || value.length === 0 || /[\0\r\n]/u.test(value)) {
    fail('CUTOVER_VALUE', `${path} must be a nonempty single-line string`);
  }
}

function absolute(value, path) {
  nonempty(value, path);
  if (!isAbsolute(value) || normalize(value) !== value || value === '/') {
    fail('CUTOVER_PATH', `${path} must be a normalized, non-root absolute path`);
  }
}

function utc(value, path) {
  if (typeof value !== 'string' || !UTC.test(value) || !Number.isFinite(Date.parse(value))) {
    fail('CUTOVER_UTC', `${path} must be canonical UTC`);
  }
}

function decimal(value, path) {
  if (typeof value !== 'string' || !DECIMAL.test(value)) fail('CUTOVER_DECIMAL', `${path} must be a canonical decimal string`);
}

function boolean(value, path) {
  if (typeof value !== 'boolean') fail('CUTOVER_BOOLEAN', `${path} must be boolean`);
}

function exactArray(actual, expected, path) {
  if (!Array.isArray(actual) || actual.length !== expected.length ||
      actual.some((item, index) => item !== expected[index])) {
    fail('CUTOVER_ARGUMENTS', `${path} differs from the exact prepared service arguments`);
  }
  for (const [index, item] of actual.entries()) nonempty(item, `${path}[${index}]`);
}

function assertPreparedProgramArgumentTopology(arguments_, role, path) {
  const expectedLength = role === 'coordinator' ? 8 : 9;
  if (!Array.isArray(arguments_) || arguments_.length !== expectedLength) {
    fail('CUTOVER_ARGUMENTS', `${path} must contain the exact ${role} launchd argument cardinality`);
  }
  for (const [index, item] of arguments_.entries()) nonempty(item, `${path}[${index}]`);
  const fixed = role === 'coordinator'
    ? [[1, '--disallow-code-generation-from-strings'], [3, 'coordinator'], [4, '--config'], [6, '--runtime']]
    : [[1, '--disallow-code-generation-from-strings'], [3, 'watchdog'], [4, '--config'], [6, '--runtime'], [8, '--notify-only']];
  for (const [index, expected] of fixed) {
    if (arguments_[index] !== expected) fail('CUTOVER_ARGUMENTS', `${path}[${index}] differs from the constitutional launchd topology`);
  }
  for (const index of [0, 2, 5, 7]) absolute(arguments_[index], `${path}[${index}]`);
}

function assertAenPredecessor(value) {
  exactKeys(value, ['epoch_id', 'fence', 'event_head_sequence', 'event_head_digest'], 'preparation.aen_predecessor');
  nonempty(value.epoch_id, 'preparation.aen_predecessor.epoch_id');
  decimal(value.fence, 'preparation.aen_predecessor.fence');
  decimal(value.event_head_sequence, 'preparation.aen_predecessor.event_head_sequence');
  digest(value.event_head_digest, 'preparation.aen_predecessor.event_head_digest');
}

function assertPreparationShape(preparation, { allowTemplate = false } = {}) {
  exactKeys(preparation, PREPARATION_KEYS, 'preparation');
  if (preparation.schema !== 'agng.sector14.cutover-preparation.v1' || preparation.state !== 'PREPARED') {
    fail('CUTOVER_PREPARATION_STATE', 'Cutover preparation must be the immutable PREPARED protocol');
  }
  if (allowTemplate) return preparation;
  nonempty(preparation.preparation_id, 'preparation.preparation_id');
  utc(preparation.created_at_utc, 'preparation.created_at_utc');
  nonempty(preparation.binding_id, 'preparation.binding_id');
  for (const key of [
    'binding_digest', 'policy_digest', 'runtime_binding_digest', 'runtime_config_file_sha256',
    'enforcement_admission_digest', 'node_runtime_executable_sha256',
    'node_runtime_code_requirement_sha256', 'coordinator_cli_sha256',
    'coordinator_adapter_module_sha256', 'watchdog_adapter_module_sha256',
    'coordinator_launchd_plist_sha256', 'watchdog_launchd_plist_sha256',
    'coordinator_program_arguments_sha256', 'watchdog_program_arguments_sha256',
    'freshness_evaluator_sha256', 'g0_writer_identity_digest', 'g0_writer_binding_digest',
  ]) digest(preparation[key], `preparation.${key}`);
  for (const key of [
    'runtime_config_path', 'node_runtime_executable_path', 'coordinator_cli_path',
    'coordinator_adapter_module_path', 'watchdog_adapter_module_path',
    'coordinator_launchd_plist_path', 'watchdog_launchd_plist_path',
  ]) absolute(preparation[key], `preparation.${key}`);
  if (!IMAGE.test(preparation.verifier_image_digest)) fail('CUTOVER_IMAGE_DIGEST', 'preparation.verifier_image_digest must be immutable sha256 form');
  assertPreparedProgramArgumentTopology(preparation.coordinator_program_arguments, 'coordinator', 'preparation.coordinator_program_arguments');
  assertPreparedProgramArgumentTopology(preparation.watchdog_program_arguments, 'watchdog', 'preparation.watchdog_program_arguments');
  if (preparation.coordinator_program_arguments_sha256 !== digestCanonical(preparation.coordinator_program_arguments) ||
      preparation.watchdog_program_arguments_sha256 !== digestCanonical(preparation.watchdog_program_arguments)) {
    fail('CUTOVER_ARGUMENT_DIGEST', 'PREPARED ProgramArguments digest is not self-consistent');
  }
  if (preparation.coordinator_label !== 'com.agng.sector14.coordinator' ||
      preparation.watchdog_label !== 'com.agng.sector14.watchdog') {
    fail('CUTOVER_SERVICE_LABEL', 'PREPARED service labels differ from the constitutional launchd topology');
  }
  assertAenPredecessor(preparation.aen_predecessor);
  if (preparation.g0_authority !== 'MINI/G0') fail('CUTOVER_G0_CUSTODY', 'Only MINI/G0 may register the prepared cutover');
  if (preparation.files_fsynced !== true || preparation.prepared_artifacts_immutable !== true ||
      preparation.recovery_mode !== 'FORWARD_ONLY_NO_LEGACY_FALLBACK' ||
      preparation.legacy_freshness_reactivation_forbidden !== true) {
    fail('CUTOVER_PREPARATION_DURABILITY', 'PREPARED requires fsynced immutable bytes and forward-only recovery');
  }
  return preparation;
}

function requireEvidence(evidence, key) {
  if (!evidence || !evidence[key]) fail('CUTOVER_EVIDENCE_REQUIRED', `Cutover validation requires ${key}`);
  return evidence[key];
}

export function deriveCutoverPreparationDigest(preparation) {
  assertPreparationShape(preparation);
  return digestCanonical(preparation);
}

export function validateCutoverPreparation(preparation, evidence = {}, options = {}) {
  assertPreparationShape(preparation, options);
  if (options.allowTemplate) return preparation;

  const host = requireEvidence(evidence, 'hostBindingDocument');
  const policyCandidate = requireEvidence(evidence, 'policyCandidateDocument');
  const policy = requireEvidence(evidence, 'policyDocument');
  const runtime = requireEvidence(evidence, 'runtimeDocument');
  const enforcement = requireEvidence(evidence, 'enforcementAdmissionProof');
  const current = requireEvidence(evidence, 'currentBinding');
  const freshnessEvaluatorDigest = requireEvidence(evidence, 'freshnessEvaluatorDigest');

  validateAdoptedPolicy(policyCandidate, policy);
  validateHostBindingDocument(host);
  assertHostBindingPolicy(host, policy);
  validateRuntimeConfig(runtime);
  validateCurrentBindingAgainstRuntime(current, runtime);
  validateEnforcementAdmissionProof(enforcement, {
    runtime,
    policy,
    hostBinding: host,
    currentBinding: current,
    nowUtc: preparation.created_at_utc,
  });
  digest(freshnessEvaluatorDigest, 'evidence.freshnessEvaluatorDigest');
  if (runtime.activation_state !== 'SECTOR14_ENFORCED') {
    fail('CUTOVER_RUNTIME_NOT_ENFORCED', 'Only the exact enforced runtime may be prepared for authority cutover');
  }

  const record = enforcement.record;
  const authentication = enforcement.authentication;
  if (!record || record.state !== 'ENFORCED_EFFECT_AUTHORIZED_NOT_YET_GREEN' ||
      !authentication || authentication.authority !== 'MINI/G0' || authentication.verified !== true) {
    fail('CUTOVER_ENFORCEMENT_PROOF', 'PREPARED lacks an authenticated MINI/G0 enforcement-admission proof');
  }

  const hostDigest = digestCanonical(host);
  const policyDigest = digestCanonical(policy);
  const runtimeFileDigest = digestCanonical(runtime);
  // The admission FK is the stable digest of the admitted record. The fresh
  // MINI/G0 authentication wrapper is revalidated above, but is intentionally
  // not folded into this long-lived identity.
  const enforcementDigest = digestCanonical(record);
  if (preparation.binding_id !== host.binding_id || preparation.binding_digest !== hostDigest ||
      preparation.policy_digest !== policyDigest || preparation.runtime_binding_digest !== runtime.runtime_binding_digest ||
      preparation.runtime_config_file_sha256 !== runtimeFileDigest ||
      preparation.enforcement_admission_digest !== enforcementDigest) {
    fail('CUTOVER_CONSTITUTIONAL_JOIN', 'PREPARED substitutes its binding, policy, runtime, or enforcement proof');
  }
  if (runtime.host_binding_digest !== hostDigest || runtime.policy_digest !== policyDigest ||
      runtime.policy_candidate_digest !== digestCanonical(policyCandidate) ||
      record.host_binding_digest !== hostDigest || record.policy_digest !== policyDigest ||
      record.runtime_binding_digest !== runtime.runtime_binding_digest) {
    fail('CUTOVER_UPSTREAM_JOIN', 'Upstream binding, policy, runtime, and enforcement proof do not join exactly');
  }

  const paths = host.paths_private ?? {};
  const components = host.components ?? {};
  if (preparation.node_runtime_executable_path !== runtime.node_runtime_executable_path ||
      preparation.node_runtime_executable_path !== paths.node_runtime_executable_absolute ||
      preparation.node_runtime_executable_sha256 !== runtime.node_runtime_executable_sha256 ||
      preparation.node_runtime_executable_sha256 !== components.node_runtime_executable_digest_sha256 ||
      preparation.node_runtime_code_requirement_sha256 !== runtime.node_runtime_code_requirement_sha256 ||
      preparation.node_runtime_code_requirement_sha256 !== components.node_runtime_code_requirement_digest_sha256) {
    fail('CUTOVER_NODE_BINDING', 'PREPARED does not bind the exact Node path, bytes, and code requirement');
  }
  if (preparation.coordinator_cli_path !== paths.coordinator_executable_absolute ||
      preparation.coordinator_cli_path !== paths.watchdog_executable_absolute ||
      preparation.coordinator_cli_sha256 !== components.coordinator_executable_digest_sha256 ||
      preparation.coordinator_cli_sha256 !== components.watchdog_executable_digest_sha256) {
    fail('CUTOVER_CLI_BINDING', 'PREPARED does not bind the shared measured CLI used by both launchd services');
  }
  for (const [role, runtimePath, runtimeDigest, hostPath, hostDigestValue] of [
    ['coordinator', runtime.coordinator_adapter_module_path, runtime.coordinator_adapter_module_sha256,
      paths.coordinator_adapter_module_absolute, components.coordinator_adapter_module_digest_sha256],
    ['watchdog', runtime.watchdog_adapter_module_path, runtime.watchdog_adapter_module_sha256,
      paths.watchdog_adapter_module_absolute, components.watchdog_adapter_module_digest_sha256],
  ]) {
    if (preparation[`${role}_adapter_module_path`] !== runtimePath || runtimePath !== hostPath ||
        preparation[`${role}_adapter_module_sha256`] !== runtimeDigest || runtimeDigest !== hostDigestValue) {
      fail('CUTOVER_ADAPTER_BINDING', `PREPARED ${role} adapter path or digest substitution`);
    }
  }
  if (preparation.coordinator_adapter_module_path === preparation.watchdog_adapter_module_path ||
      preparation.coordinator_adapter_module_sha256 === preparation.watchdog_adapter_module_sha256) {
    fail('CUTOVER_ADAPTER_SPLIT', 'Coordinator and watchdog adapters must remain physically and cryptographically distinct');
  }

  const launchdRoot = paths.launchd_plist_root_absolute;
  if (preparation.coordinator_launchd_plist_path !== join(launchdRoot, 'com.agng.sector14.coordinator.plist') ||
      preparation.watchdog_launchd_plist_path !== join(launchdRoot, 'com.agng.sector14.watchdog.plist') ||
      preparation.coordinator_launchd_plist_sha256 !== components.coordinator_launchd_plist_digest_sha256 ||
      preparation.watchdog_launchd_plist_sha256 !== components.watchdog_launchd_plist_digest_sha256 ||
      preparation.coordinator_label !== host.launchd?.coordinator_label ||
      preparation.watchdog_label !== host.launchd?.watchdog_label) {
    fail('CUTOVER_PLIST_BINDING', 'PREPARED does not bind the exact rendered launchd paths and bytes');
  }

  const expectedCoordinatorArguments = [
    preparation.node_runtime_executable_path, '--disallow-code-generation-from-strings',
    preparation.coordinator_cli_path, 'coordinator',
    '--config', runtime.policy_path, '--runtime', preparation.runtime_config_path,
  ];
  const expectedWatchdogArguments = [
    preparation.node_runtime_executable_path, '--disallow-code-generation-from-strings',
    preparation.coordinator_cli_path, 'watchdog',
    '--config', runtime.policy_path, '--runtime', preparation.runtime_config_path, '--notify-only',
  ];
  exactArray(preparation.coordinator_program_arguments, expectedCoordinatorArguments, 'preparation.coordinator_program_arguments');
  exactArray(preparation.watchdog_program_arguments, expectedWatchdogArguments, 'preparation.watchdog_program_arguments');
  if (preparation.coordinator_program_arguments_sha256 !== digestCanonical(expectedCoordinatorArguments) ||
      preparation.watchdog_program_arguments_sha256 !== digestCanonical(expectedWatchdogArguments)) {
    fail('CUTOVER_ARGUMENT_DIGEST', 'PREPARED ProgramArguments digest does not cover the exact argument vector');
  }

  if (preparation.verifier_image_digest !== host.docker?.image_digest ||
      preparation.freshness_evaluator_sha256 !== freshnessEvaluatorDigest) {
    fail('CUTOVER_EVALUATOR_BINDING', 'PREPARED verifier image or freshness evaluator digest substitution');
  }
  if (preparation.g0_writer_identity_digest !== runtime.writer_binding.writer_identity_digest ||
      preparation.g0_writer_identity_digest !== host.aen?.g0_writer_identity_digest_sha256 ||
      preparation.g0_writer_binding_digest !== runtime.writer_binding.writer_binding_digest ||
      preparation.g0_writer_binding_digest !== host.aen?.g0_writer_binding_digest_sha256 ||
      record.g0_writer_binding_digest !== preparation.g0_writer_binding_digest ||
      authentication.writer_binding_digest !== preparation.g0_writer_binding_digest) {
    fail('CUTOVER_G0_CUSTODY', 'PREPARED does not bind the exact authenticated MINI/G0 writer and evaluator custody');
  }

  const predecessor = preparation.aen_predecessor;
  if (predecessor.epoch_id !== current.aen_epoch_id || predecessor.fence !== current.aen_fence ||
      predecessor.event_head_sequence !== current.aen_event_head_sequence ||
      predecessor.event_head_digest !== current.aen_event_head_digest ||
      record.g0_predecessor_authorization_event_digest !== predecessor.event_head_digest ||
      authentication.predecessor_aen_event_digest !== predecessor.event_head_digest ||
      authentication.authorization_status?.current_aen_event_head_sequence !== predecessor.event_head_sequence ||
      authentication.authorization_status?.current_aen_event_head_digest !== predecessor.event_head_digest) {
    fail('CUTOVER_AEN_PREDECESSOR', 'PREPARED lacks one exact authenticated AEN predecessor');
  }
  return preparation;
}

function assertConvergenceShape(receipt, { allowTemplate = false } = {}) {
  exactKeys(receipt, CONVERGENCE_KEYS, 'convergenceReceipt');
  if (receipt.schema !== 'agng.sector14.cutover-convergence-receipt.v1') {
    fail('CUTOVER_CONVERGENCE_SCHEMA', 'Convergence receipt schema mismatch');
  }
  if (allowTemplate && receipt.state === 'NOT_OBSERVED_TEMPLATE') return receipt;
  if (!['CONVERGED', 'RED_CUTOVER_RUNTIME_MISMATCH'].includes(receipt.state)) {
    fail('CUTOVER_CONVERGENCE_STATE', 'Convergence state must be CONVERGED or RED_CUTOVER_RUNTIME_MISMATCH');
  }
  nonempty(receipt.receipt_id, 'convergenceReceipt.receipt_id');
  decimal(receipt.receipt_sequence, 'convergenceReceipt.receipt_sequence');
  if (BigInt(receipt.receipt_sequence) < 1n) fail('CUTOVER_CONVERGENCE_SEQUENCE', 'Receipt sequence must be positive');
  if (receipt.previous_convergence_receipt_digest !== 'GENESIS') digest(receipt.previous_convergence_receipt_digest, 'convergenceReceipt.previous_convergence_receipt_digest');
  digest(receipt.preparation_digest, 'convergenceReceipt.preparation_digest');
  utc(receipt.observed_at_utc, 'convergenceReceipt.observed_at_utc');
  for (const key of CONVERGENCE_KEYS.filter((key) => key.endsWith('_sha256') ||
      ['observed_runtime_binding_digest', 'observed_g0_writer_binding_digest'].includes(key))) {
    digest(receipt[key], `convergenceReceipt.${key}`);
  }
  for (const key of CONVERGENCE_KEYS.filter((key) => key.endsWith('_path'))) absolute(receipt[key], `convergenceReceipt.${key}`);
  if (!IMAGE.test(receipt.observed_verifier_image_digest)) fail('CUTOVER_IMAGE_DIGEST', 'Observed verifier image must use immutable sha256 form');
  if (!Array.isArray(receipt.observed_coordinator_program_arguments) || !Array.isArray(receipt.observed_watchdog_program_arguments)) {
    fail('CUTOVER_ARGUMENTS', 'Observed ProgramArguments must be arrays');
  }
  for (const [role, arguments_] of [
    ['coordinator', receipt.observed_coordinator_program_arguments],
    ['watchdog', receipt.observed_watchdog_program_arguments],
  ]) {
    for (const [index, item] of arguments_.entries()) nonempty(item, `convergenceReceipt.observed_${role}_program_arguments[${index}]`);
  }
  if (receipt.observed_coordinator_program_arguments_sha256 !== digestCanonical(receipt.observed_coordinator_program_arguments) ||
      receipt.observed_watchdog_program_arguments_sha256 !== digestCanonical(receipt.observed_watchdog_program_arguments)) {
    fail('CUTOVER_ARGUMENT_DIGEST', 'Observed ProgramArguments digest is not self-consistent');
  }
  nonempty(receipt.observed_coordinator_label, 'convergenceReceipt.observed_coordinator_label');
  nonempty(receipt.observed_watchdog_label, 'convergenceReceipt.observed_watchdog_label');
  for (const key of ['observed_coordinator_service_loaded', 'observed_watchdog_service_loaded', 'append_only', 'legacy_freshness_reactivated']) {
    boolean(receipt[key], `convergenceReceipt.${key}`);
  }
  if (!Array.isArray(receipt.mismatch_fields) ||
      receipt.mismatch_fields.some((item) => !CUTOVER_MISMATCH_FIELDS.includes(item))) {
    fail('CUTOVER_MISMATCH_FIELDS', 'mismatch_fields must be a string array');
  }
  if (receipt.append_only !== true || receipt.legacy_freshness_reactivated !== false) {
    fail('CUTOVER_FORWARD_ONLY', 'Convergence receipt must be append-only and may never reactivate legacy freshness');
  }
  if (receipt.state === 'CONVERGED') {
    assertPreparedProgramArgumentTopology(
      receipt.observed_coordinator_program_arguments,
      'coordinator',
      'convergenceReceipt.observed_coordinator_program_arguments',
    );
    assertPreparedProgramArgumentTopology(
      receipt.observed_watchdog_program_arguments,
      'watchdog',
      'convergenceReceipt.observed_watchdog_program_arguments',
    );
    if (receipt.observed_coordinator_label !== 'com.agng.sector14.coordinator' ||
        receipt.observed_watchdog_label !== 'com.agng.sector14.watchdog' ||
        receipt.observed_coordinator_service_loaded !== true ||
        receipt.observed_watchdog_service_loaded !== true || receipt.mismatch_fields.length !== 0) {
      fail('CUTOVER_FALSE_GREEN', 'CONVERGED requires exact labels, loaded services, arguments, and no mismatch fields');
    }
    if (receipt.receipt_sequence === '1') {
      if (receipt.previous_convergence_receipt_digest !== 'GENESIS' || receipt.recovery_disposition !== 'INITIAL_CONVERGENCE') {
        fail('CUTOVER_CONVERGENCE_CHAIN', 'Initial CONVERGED receipt must be sequence 1/GENESIS');
      }
    } else if (receipt.previous_convergence_receipt_digest === 'GENESIS' ||
        receipt.recovery_disposition !== 'FORWARD_RECOVERY_CONVERGED') {
      fail('CUTOVER_CONVERGENCE_CHAIN', 'Recovered CONVERGED receipt must extend a digest predecessor');
    }
  } else if (receipt.receipt_sequence !== '1' || receipt.previous_convergence_receipt_digest !== 'GENESIS' ||
      receipt.mismatch_fields.length === 0 || receipt.recovery_disposition !== 'FORWARD_RECOVERY_REQUIRED') {
    fail('CUTOVER_FORWARD_ONLY', 'Initial RED convergence receipt requires sequence 1/GENESIS and exact mismatch fields');
  }
  return receipt;
}

export function deriveCutoverConvergenceReceiptDigest(receipt) {
  assertConvergenceShape(receipt);
  return digestCanonical(receipt);
}

export function computeCutoverMismatchFields(preparation, receipt) {
  assertPreparationShape(preparation);
  const mismatches = [];
  for (const [preparedKey, observedKey] of PREPARATION_TO_OBSERVED) {
    if (digestCanonical(preparation[preparedKey]) !== digestCanonical(receipt[observedKey])) mismatches.push(observedKey);
  }
  if (receipt.observed_coordinator_service_loaded !== true) mismatches.push('observed_coordinator_service_loaded');
  if (receipt.observed_watchdog_service_loaded !== true) mismatches.push('observed_watchdog_service_loaded');
  return mismatches.sort();
}

export function validateCutoverConvergenceReceipt(receipt, { preparation, previousReceipt = null } = {}, options = {}) {
  assertConvergenceShape(receipt, options);
  if (options.allowTemplate) return receipt;
  if (!preparation) fail('CUTOVER_EVIDENCE_REQUIRED', 'Convergence validation requires the exact PREPARED marker');
  assertPreparationShape(preparation);
  if (receipt.preparation_digest !== digestCanonical(preparation)) {
    fail('CUTOVER_PREPARATION_DIGEST', 'Convergence receipt does not bind the exact PREPARED marker');
  }

  const computed = computeCutoverMismatchFields(preparation, receipt);
  const declared = [...receipt.mismatch_fields].sort();
  if (new Set(receipt.mismatch_fields).size !== receipt.mismatch_fields.length ||
      computed.length !== declared.length || computed.some((field, index) => field !== declared[index])) {
    fail('CUTOVER_MISMATCH_FIELDS', 'Declared mismatch_fields do not equal the exact observed/prepared delta');
  }
  if (computed.length === 0 && receipt.state !== 'CONVERGED') {
    fail('CUTOVER_FALSE_RED', 'Exact runtime convergence cannot be recorded as a mismatch');
  }
  if (computed.length > 0 && receipt.state !== 'RED_CUTOVER_RUNTIME_MISMATCH') {
    fail('CUTOVER_FALSE_GREEN', 'Any prepared/runtime mismatch must fail closed as RED_CUTOVER_RUNTIME_MISMATCH');
  }

  if (previousReceipt === null) {
    if (receipt.receipt_sequence !== '1' || receipt.previous_convergence_receipt_digest !== 'GENESIS') {
      fail('CUTOVER_CONVERGENCE_CHAIN', 'First convergence observation must begin at sequence 1/GENESIS');
    }
    const expectedDisposition = receipt.state === 'CONVERGED' ? 'INITIAL_CONVERGENCE' : 'FORWARD_RECOVERY_REQUIRED';
    if (receipt.recovery_disposition !== expectedDisposition) fail('CUTOVER_FORWARD_ONLY', 'Initial convergence disposition is inconsistent');
  } else {
    assertConvergenceShape(previousReceipt);
    if (previousReceipt.preparation_digest !== receipt.preparation_digest || previousReceipt.state !== 'RED_CUTOVER_RUNTIME_MISMATCH') {
      fail('CUTOVER_CONVERGENCE_CHAIN', 'Only a prior mismatch for the same preparation may be recovered forward');
    }
    if (receipt.receipt_sequence !== String(BigInt(previousReceipt.receipt_sequence) + 1n) ||
        receipt.previous_convergence_receipt_digest !== digestCanonical(previousReceipt)) {
      fail('CUTOVER_CONVERGENCE_CHAIN', 'Forward recovery does not extend the exact prior receipt digest');
    }
    if (receipt.state !== 'CONVERGED' || receipt.recovery_disposition !== 'FORWARD_RECOVERY_CONVERGED') {
      fail('CUTOVER_FORWARD_ONLY', 'Recovery may append convergence only; it may never roll authority back or rewrite history');
    }
  }
  return receipt;
}

export const CUTOVER_PREPARATION_FIELDS = PREPARATION_KEYS;
export const CUTOVER_CONVERGENCE_FIELDS = CONVERGENCE_KEYS;
export const CUTOVER_CONVERGENCE_MISMATCH_FIELDS = CUTOVER_MISMATCH_FIELDS;
