import { isAbsolute } from 'node:path';
import { digestCanonical } from './canonical.mjs';
import { fail } from './errors.mjs';

const HEX = /^[0-9a-f]{64}$/;
const DECIMAL = /^(0|[1-9][0-9]*)$/;
const TOP_KEYS = [
  'schema', 'activation_state', 'effect_mode', 'runtime_binding_digest',
  'node_runtime_executable_path', 'node_runtime_executable_sha256',
  'node_runtime_code_requirement_sha256',
  'coordinator_adapter_module_path', 'coordinator_adapter_module_sha256',
  'watchdog_adapter_module_path', 'watchdog_adapter_module_sha256',
  'policy_candidate_path', 'policy_candidate_digest', 'policy_path', 'policy_digest',
  'host_binding_path', 'host_binding_digest', 'loop_mode', 'state_root',
  'staging_root', 'writer_binding', 'binding', 'capabilities',
];

function exactKeys(value, expected, path) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('RUNTIME_SCHEMA', `${path} must be an object`);
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  if (actual.length !== wanted.length || actual.some((key, i) => key !== wanted[i])) {
    fail('RUNTIME_SCHEMA', `${path} has missing or extra fields`);
  }
}

function digest(value, path) {
  if (typeof value !== 'string' || !HEX.test(value)) fail('RUNTIME_DIGEST', `${path} must be 64 lowercase hex`);
}

export function deriveRuntimeBindingDigest(runtime) {
  return digestCanonical({ ...runtime, runtime_binding_digest: '0'.repeat(64) });
}

export function validateRuntimeConfig(runtime, { allowTemplate = false } = {}) {
  exactKeys(runtime, TOP_KEYS, 'runtime');
  if (runtime.schema !== 'agng.sector14.runtime-config.v1') fail('RUNTIME_SCHEMA', 'Runtime schema mismatch');
  const modes = ['SECTOR14_SHADOW_BOUND', 'SECTOR14_ENFORCED'];
  if (!modes.includes(runtime.activation_state)) fail('RUNTIME_MODE', 'Unsupported activation_state');
  for (const key of ['runtime_binding_digest', 'node_runtime_executable_sha256', 'node_runtime_code_requirement_sha256', 'coordinator_adapter_module_sha256', 'watchdog_adapter_module_sha256', 'policy_candidate_digest', 'policy_digest', 'host_binding_digest']) digest(runtime[key], `runtime.${key}`);
  for (const key of ['node_runtime_executable_path', 'coordinator_adapter_module_path', 'watchdog_adapter_module_path', 'policy_candidate_path', 'policy_path', 'host_binding_path', 'state_root', 'staging_root']) {
    if (typeof runtime[key] !== 'string' || !isAbsolute(runtime[key])) fail('RUNTIME_PATH', `runtime.${key} must be absolute`);
  }
  if (runtime.coordinator_adapter_module_path === runtime.watchdog_adapter_module_path ||
      runtime.coordinator_adapter_module_sha256 === runtime.watchdog_adapter_module_sha256) {
    fail('ADAPTER_CAPABILITY_SPLIT_REQUIRED', 'Coordinator and watchdog adapters must be distinct files and byte digests');
  }
  if (!['DAEMON', 'ONCE'].includes(runtime.loop_mode)) fail('RUNTIME_LOOP_MODE', 'loop_mode must be DAEMON or ONCE');
  exactKeys(runtime.writer_binding, ['authority', 'writer_identity_digest', 'writer_binding_digest', 'atomic_slot_commit', 'store_scope'], 'runtime.writer_binding');
  if (runtime.writer_binding.authority !== 'MINI/G0' || runtime.writer_binding.atomic_slot_commit !== true) {
    fail('G0_SINGLE_WRITER_REQUIRED', 'Runtime requires authenticated MINI/G0 atomic slot writer');
  }
  digest(runtime.writer_binding.writer_identity_digest, 'runtime.writer_binding.writer_identity_digest');
  digest(runtime.writer_binding.writer_binding_digest, 'runtime.writer_binding.writer_binding_digest');
  exactKeys(runtime.binding, [
    'mode', 'activated', 'host_binding_digest', 'policy_digest', 'g0_writer_binding_digest',
    'initial_cadence_anchor_monotonic_ns', 'initial_cadence_boot_session_id', 'adopted_aen_epoch_id',
    'minimum_aen_fence_anchor', 'initial_aen_event_head_sequence',
    'initial_aen_event_head_digest', 'chain_id', 'trusted_minimum_height',
    'trusted_minimum_block_hash', 'signer_key_fingerprint',
  ], 'runtime.binding');
  if (runtime.binding.mode !== runtime.activation_state || runtime.binding.activated !== true) fail('RUNTIME_BINDING_MODE', 'Binding mode/activation mismatch');
  for (const key of ['host_binding_digest', 'policy_digest', 'g0_writer_binding_digest', 'initial_aen_event_head_digest', 'trusted_minimum_block_hash', 'signer_key_fingerprint']) digest(runtime.binding[key], `runtime.binding.${key}`);
  for (const key of ['initial_cadence_anchor_monotonic_ns', 'minimum_aen_fence_anchor', 'initial_aen_event_head_sequence', 'trusted_minimum_height']) {
    if (typeof runtime.binding[key] !== 'string' || !DECIMAL.test(runtime.binding[key])) fail('RUNTIME_DECIMAL', `runtime.binding.${key} must be decimal string`);
  }
  if (runtime.binding.host_binding_digest !== runtime.host_binding_digest ||
      runtime.binding.policy_digest !== runtime.policy_digest ||
      runtime.binding.g0_writer_binding_digest !== runtime.writer_binding.writer_binding_digest) {
    fail('RUNTIME_BINDING_DIGEST_MISMATCH', 'Runtime top-level and nested bindings disagree');
  }
  exactKeys(runtime.capabilities, ['live_aen_append', 'public_chain_sign', 'public_chain_publish', 'public_chain_broadcast', 'source_mutation'], 'runtime.capabilities');
  for (const [key, value] of Object.entries(runtime.capabilities)) {
    if (typeof value !== 'boolean') fail('RUNTIME_CAPABILITY', `${key} must be boolean`);
  }
  for (const key of ['public_chain_sign', 'public_chain_publish', 'public_chain_broadcast', 'source_mutation']) {
    if (runtime.capabilities[key]) fail('COORDINATOR_EFFECT_FORBIDDEN', `Coordinator capability ${key} is constitutionally forbidden`);
  }
  const shadow = runtime.activation_state === 'SECTOR14_SHADOW_BOUND';
  if (shadow && (runtime.effect_mode !== 'STAGING_ONLY' || runtime.writer_binding.store_scope !== 'SHADOW_STAGING' || runtime.capabilities.live_aen_append)) {
    fail('SHADOW_EFFECT_FENCE', 'Shadow mode must be staging-only with no live effects');
  }
  if (!shadow && (runtime.effect_mode !== 'LIVE_AEN_APPEND' || runtime.writer_binding.store_scope !== 'CANONICAL_AEN' || !runtime.capabilities.live_aen_append)) {
    fail('LIVE_EFFECT_BINDING', 'Live mode requires the bound canonical AEN writer');
  }
  const derived = deriveRuntimeBindingDigest(runtime);
  if (!allowTemplate && runtime.runtime_binding_digest !== derived) fail('RUNTIME_BINDING_DIGEST', 'Runtime self-binding digest mismatch');
  return runtime;
}

export function validateCurrentBindingAgainstRuntime(current, runtime) {
  validateRuntimeConfig(runtime);
  const required = [
    'activated', 'host_id', 'host_binding_digest', 'policy_digest',
    'g0_writer_binding_digest', 'cadence_anchor_monotonic_ns', 'cadence_boot_session_id',
    'signer_key_fingerprint', 'aen_epoch_id', 'aen_fence', 'aen_event_head_sequence', 'aen_event_head_digest',
    'chain_id', 'finalized_height', 'finalized_block_hash',
  ];
  exactKeys(current, required, 'currentBinding');
  if (current.activated !== true) fail('CURRENT_BINDING_INACTIVE', 'Current slot binding is not active');
  for (const key of ['host_binding_digest', 'policy_digest', 'g0_writer_binding_digest', 'signer_key_fingerprint', 'aen_event_head_digest', 'finalized_block_hash']) digest(current[key], `currentBinding.${key}`);
  for (const key of ['cadence_anchor_monotonic_ns', 'aen_fence', 'aen_event_head_sequence', 'finalized_height']) {
    if (typeof current[key] !== 'string' || !DECIMAL.test(current[key])) fail('CURRENT_BINDING_DECIMAL', `currentBinding.${key} must be decimal string`);
  }
  for (const [currentKey, stableKey] of [
    ['host_binding_digest', 'host_binding_digest'], ['policy_digest', 'policy_digest'],
    ['g0_writer_binding_digest', 'g0_writer_binding_digest'],
    ['signer_key_fingerprint', 'signer_key_fingerprint'], ['aen_epoch_id', 'adopted_aen_epoch_id'],
    ['chain_id', 'chain_id'],
  ]) {
    if (current[currentKey] !== runtime.binding[stableKey]) fail('CURRENT_BINDING_STABLE_DRIFT', `currentBinding.${currentKey} differs from the adopted runtime anchor`);
  }
  if (current.cadence_boot_session_id === runtime.binding.initial_cadence_boot_session_id &&
      current.cadence_anchor_monotonic_ns !== runtime.binding.initial_cadence_anchor_monotonic_ns) {
    fail('CURRENT_CADENCE_ANCHOR_CONFLICT', 'Initial boot cadence anchor differs from the adopted runtime anchor');
  }
  const fence = BigInt(current.aen_fence);
  const minimumFence = BigInt(runtime.binding.minimum_aen_fence_anchor);
  const headSequence = BigInt(current.aen_event_head_sequence);
  const initialHeadSequence = BigInt(runtime.binding.initial_aen_event_head_sequence);
  if (fence < minimumFence || headSequence < initialHeadSequence ||
      (headSequence === initialHeadSequence && current.aen_event_head_digest !== runtime.binding.initial_aen_event_head_digest)) {
    fail('CURRENT_AEN_ANCHOR_ROLLBACK', 'Current AEN state predates or conflicts with the runtime activation anchor');
  }
  const height = BigInt(current.finalized_height);
  const minimumHeight = BigInt(runtime.binding.trusted_minimum_height);
  if (height < minimumHeight || (height === minimumHeight && current.finalized_block_hash !== runtime.binding.trusted_minimum_block_hash)) {
    fail('CURRENT_CHAIN_ANCHOR_ROLLBACK', 'Current chain predecessor predates or conflicts with the runtime trust anchor');
  }
  return current;
}
