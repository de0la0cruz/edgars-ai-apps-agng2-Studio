import {
  ASSURANCE_PROFILE,
  PRECHECK_RECEIPT_SCHEMA,
  PRECHECK_REQUEST_SCHEMA,
  SIGNING_PROTOCOL,
  SIGNING_PURPOSE,
} from './constants.mjs';
import { digestCanonical } from './canonical.mjs';
import { fail } from './errors.mjs';
import { expectedPrecheckState } from './validation.mjs';
import { normalizedPolicy } from './policy.mjs';
import { deriveRuntimeBindingDigest, validateRuntimeConfig } from './runtime-config.mjs';
import { assertHostBindingPolicy, validateHostBindingDocument } from './host-binding.mjs';

const INPUT_KEYS = [
  'schema', 'protocol', 'purpose', 'host_role', 'host_binding_digest', 'runtime_binding_digest', 'root_id', 'slot_id',
  'challenge_nonce', 'sequence', 'previous_attestation_digest', 'boot_session_id',
  'deadline_monotonic_ns', 'aen_epoch_id', 'aen_fence', 'aen_event_head_sequence', 'aen_event_head_digest',
  'chain_id', 'finalized_height', 'finalized_block_hash',
  'evidence_manifest_digest', 'policy_digest', 'proposed_state',
];

function exactKeys(value, expected, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('PRECHECK_SCHEMA', `${label} must be an object`);
  const keys = Object.keys(value).sort();
  const wanted = [...expected].sort();
  if (keys.length !== wanted.length || keys.some((key, i) => key !== wanted[i])) {
    fail('PRECHECK_SCHEMA', `${label} has missing or extra fields`);
  }
}

export function createPrecheckRequest(context, evidenceManifest) {
  const expectedSlotBinding = {
    slot_directive_digest: context.slot_directive_digest,
    slot_directive_admission_receipt_digest: context.slot_directive_admission_receipt_digest,
    slot_execution_binding_receipt_digest: context.slot_execution_binding_receipt_digest,
    slot_execution_provenance_evidence_digest: context.slot_execution_provenance_evidence_digest,
    finality_provenance_digest: context.finality_provenance_digest,
  };
  if (digestCanonical(evidenceManifest?.slot_binding) !== digestCanonical(expectedSlotBinding)) {
    fail('PRECHECK_SLOT_BINDING_MISMATCH', 'Evidence manifest does not bind the exact durable directive and fresh G0 execution/finality proof');
  }
  const evidenceDigest = digestCanonical(evidenceManifest);
  const request = {
    schema: PRECHECK_REQUEST_SCHEMA,
    protocol: SIGNING_PROTOCOL,
    purpose: SIGNING_PURPOSE,
    host_role: context.host_role,
    host_binding_digest: context.host_binding_digest,
    runtime_binding_digest: context.runtime_binding_digest,
    root_id: context.root_id,
    slot_id: context.slot_id,
    challenge_nonce: context.challenge_nonce,
    sequence: String(context.sequence),
    previous_attestation_digest: context.previous_attestation_digest,
    boot_session_id: context.boot_session_id,
    deadline_monotonic_ns: String(context.deadline_monotonic_ns),
    aen_epoch_id: context.aen_epoch_id,
    aen_fence: String(context.aen_fence),
    aen_event_head_sequence: String(context.aen_event_head_sequence),
    aen_event_head_digest: context.aen_event_head_digest,
    chain_id: context.chain_id,
    finalized_height: String(context.finalized_height),
    finalized_block_hash: context.finalized_block_hash,
    evidence_manifest_digest: evidenceDigest,
    policy_digest: context.policy_digest,
    proposed_state: expectedPrecheckState(evidenceManifest),
  };
  exactKeys(request, INPUT_KEYS, 'precheck request');
  return request;
}

export function runPrecheck(precheckRequest, evidenceManifest, options = {}) {
  exactKeys(precheckRequest, INPUT_KEYS, 'precheck request');
  if (precheckRequest.schema !== PRECHECK_REQUEST_SCHEMA ||
      precheckRequest.protocol !== SIGNING_PROTOCOL || precheckRequest.purpose !== SIGNING_PURPOSE) {
    fail('PRECHECK_PROTOCOL', 'Unsupported precheck protocol');
  }
  if (digestCanonical(evidenceManifest) !== precheckRequest.evidence_manifest_digest) {
    fail('PRECHECK_EVIDENCE_SUBSTITUTION', 'Precheck evidence digest mismatch');
  }
  const production = options.verifierRuntime === 'DOCKER_DESKTOP_ISOLATED_VERIFIER';
  if (production && (!options.policyDocument || !options.hostBindingDocument || !options.runtimeDocument)) {
    fail('PRECHECK_BOUND_DOCUMENTS_REQUIRED', 'Production PRECHECK requires exact policy, host-binding, and runtime documents');
  }
  if (options.policyDocument) {
    if (digestCanonical(options.policyDocument) !== precheckRequest.policy_digest) {
      fail('PRECHECK_POLICY_DIGEST_MISMATCH', 'PRECHECK policy bytes do not match the signed policy digest');
    }
    const policy = normalizedPolicy(options.policyDocument);
    if (policy.interval_ns !== evidenceManifest.timer.interval_ns ||
        policy.allowed_lateness_ns !== evidenceManifest.timer.allowed_lateness_ns) {
      fail('PRECHECK_POLICY_TIMER_MISMATCH', 'Evidence timer differs from the adopted policy');
    }
    const security = options.policyDocument.host_security_requirements;
    if (options.policyDocument.schedule && !security) {
      fail('PRECHECK_HOST_SECURITY_POLICY_REQUIRED', 'Adopted policy lacks exact host-security requirements');
    }
  }
  const {
    attested_component_tree_digest,
    runtime_config_digest: _runtimeDigest,
    code_signature_state: _codeState,
    ...componentMeasurements
  } = evidenceManifest.measurements;
  const computedComponentTree = digestCanonical({
    measurements: componentMeasurements,
    root_runners: evidenceManifest.roots.map((root) => ({
      root_id: root.root_id,
      runner_executable_digest: root.runner_executable_digest,
      runner_config_digest: root.runner_config_digest,
    })),
  });
  if (computedComponentTree !== attested_component_tree_digest) {
    fail('PRECHECK_COMPONENT_TREE_MISMATCH', 'Attested component tree digest is not derived from the selected measured components');
  }
  if (options.hostBindingDocument) {
    const hostBinding = options.hostBindingDocument;
    validateHostBindingDocument(hostBinding);
    if (options.policyDocument) assertHostBindingPolicy(hostBinding, options.policyDocument);
    if (digestCanonical(hostBinding) !== precheckRequest.host_binding_digest) {
      fail('PRECHECK_HOST_BINDING_DIGEST_MISMATCH', 'PRECHECK host-binding bytes do not match the signed digest');
    }
    const host = hostBinding.host ?? {};
    if ((host.logical_host_id_private && host.logical_host_id_private !== evidenceManifest.host.host_id) ||
        (host.logical_host_id_digest_sha256 && host.logical_host_id_digest_sha256 !== digestCanonical(evidenceManifest.host.host_id))) {
      fail('PRECHECK_HOST_ID_MISMATCH', 'Logical host identity differs from host binding');
    }
    if (host.hardware_model_identifier && host.hardware_model_identifier !== evidenceManifest.host.hardware_model) {
      fail('PRECHECK_HOST_FACT_MISMATCH', 'Hardware model differs from host binding');
    }
    if (host.architecture_observed !== evidenceManifest.host.architecture ||
        host.chip_observed !== evidenceManifest.host.chip_family ||
        String(host.physical_memory_bytes_observed) !== evidenceManifest.host.physical_memory_bytes ||
        (host.filevault_enabled_observed ? 'ENABLED' : 'DISABLED') !== evidenceManifest.host.filevault ||
        host.third_party_kernel_extension_policy_observed !== evidenceManifest.host.third_party_kernel_extension_policy) {
      fail('PRECHECK_HOST_POSTURE_DRIFT', 'Measured architecture/chip/memory/FileVault/kext posture differs from host binding');
    }
    if (host.macos_build && host.macos_build !== evidenceManifest.host.os_build) {
      fail('PRECHECK_HOST_FACT_MISMATCH', 'macOS build differs from host binding');
    }
    if ((host.secure_boot_observed && host.secure_boot_observed !== evidenceManifest.host.secure_boot) ||
        (host.sip_enabled_observed === true && evidenceManifest.host.system_integrity_protection !== 'ENABLED')) {
      fail('PRECHECK_HOST_FACT_MISMATCH', 'Measured SIP/Secure Boot posture differs from host binding');
    }
    if (production && host.filevault_enabled_observed !== true) {
      fail('PRECHECK_FILEVAULT_BINDING_REQUIRED', 'Production host binding must record FileVault enabled at activation');
    }
    const endpointBindings = new Map((hostBinding.aen?.root_endpoints ?? []).map((item) => [String(item.root_id).replace('MINI/', ''), item]));
    for (const root of evidenceManifest.roots) {
      const bound = endpointBindings.get(root.root_id);
      if (!bound || bound.endpoint_subject_digest_sha256 !== root.endpoint_subject_digest ||
          bound.runner_executable_digest_sha256 !== root.runner_executable_digest ||
          bound.runner_configuration_digest_sha256 !== root.runner_config_digest) {
        fail('PRECHECK_ROOT_BINDING_MISMATCH', `${root.root_id} evidence differs from the host binding`);
      }
    }
    const components = hostBinding.components ?? {};
    if (components.attested_component_tree_digest_sha256 &&
        components.attested_component_tree_digest_sha256 !== evidenceManifest.measurements.attested_component_tree_digest) {
      fail('PRECHECK_COMPONENT_TREE_BINDING_MISMATCH', 'Selected attested component tree differs from host binding');
    }
    const measurementPairs = [
      ['native_signer_executable_digest_sha256', 'native_signer_executable_digest'],
      ['native_signer_code_requirement_digest_sha256', 'native_signer_code_requirement_digest'],
      ['node_runtime_executable_digest_sha256', 'node_runtime_executable_digest'],
      ['node_runtime_code_requirement_digest_sha256', 'node_runtime_code_requirement_digest'],
      ['coordinator_executable_digest_sha256', 'coordinator_executable_digest'],
      ['coordinator_code_requirement_digest_sha256', 'coordinator_code_requirement_digest'],
      ['watchdog_executable_digest_sha256', 'watchdog_executable_digest'],
      ['watchdog_code_requirement_digest_sha256', 'watchdog_code_requirement_digest'],
      ['coordinator_adapter_module_digest_sha256', 'coordinator_adapter_module_digest'],
      ['watchdog_adapter_module_digest_sha256', 'watchdog_adapter_module_digest'],
      ['coordinator_launchd_plist_digest_sha256', 'coordinator_launchd_plist_digest'],
      ['watchdog_launchd_plist_digest_sha256', 'watchdog_launchd_plist_digest'],
      ['verifier_policy_digest_sha256', 'verifier_policy_digest'],
      ['public_projection_schema_digest_sha256', 'public_projection_schema_digest'],
      ['final_activation_schema_digest_sha256', 'final_activation_schema_digest'],
    ];
    for (const [boundKey, evidenceKey] of measurementPairs) {
      if (components[boundKey] && components[boundKey] !== evidenceManifest.measurements[evidenceKey]) {
        fail('PRECHECK_COMPONENT_BINDING_MISMATCH', `${boundKey} differs from evidence`);
      }
    }
    if (hostBinding.docker?.image_digest && hostBinding.docker.image_digest !== evidenceManifest.verifier.image_digest) {
      fail('PRECHECK_DOCKER_BINDING_MISMATCH', 'Docker verifier image digest differs from host binding');
    }
    if (hostBinding.docker?.build_context_digest_sha256 &&
        hostBinding.docker.build_context_digest_sha256 !== evidenceManifest.measurements.docker_build_context_digest) {
      fail('PRECHECK_DOCKER_BINDING_MISMATCH', 'Docker build context differs from host binding');
    }
    if (hostBinding.package_manifest_digest_sha256 &&
        hostBinding.package_manifest_digest_sha256 !== evidenceManifest.measurements.package_manifest_digest) {
      fail('PRECHECK_PACKAGE_MANIFEST_MISMATCH', 'Package manifest differs from host binding');
    }
    const aen = hostBinding.aen ?? {};
    if (aen.schema_head_digest_sha256 && aen.schema_head_digest_sha256 !== evidenceManifest.measurements.aen_schema_head_digest) {
      fail('PRECHECK_AEN_SCHEMA_MISMATCH', 'AEN schema head differs from host binding');
    }
    const requestHeadSequence = BigInt(precheckRequest.aen_event_head_sequence);
    const initialHeadSequence = BigInt(aen.initial_event_head_sequence);
    if (String(aen.adopted_epoch_id) !== precheckRequest.aen_epoch_id ||
        BigInt(precheckRequest.aen_fence) < BigInt(aen.minimum_fence_anchor) ||
        requestHeadSequence < initialHeadSequence ||
        (requestHeadSequence === initialHeadSequence && aen.initial_event_head_digest_sha256 !== precheckRequest.aen_event_head_digest)) {
      fail('PRECHECK_AEN_BINDING_MISMATCH', 'AEN epoch/fence/head differs from host binding');
    }
    const chain = hostBinding.chain ?? {};
    const requestHeight = BigInt(precheckRequest.finalized_height);
    const anchorHeight = chain.trusted_height === null ? null : BigInt(chain.trusted_height);
    if ((chain.chain_id && chain.chain_id !== precheckRequest.chain_id) ||
        (anchorHeight !== null && requestHeight < anchorHeight) ||
        (anchorHeight !== null && requestHeight === anchorHeight && chain.trusted_header_hash &&
          chain.trusted_header_hash !== precheckRequest.finalized_block_hash)) {
      fail('PRECHECK_CHAIN_BINDING_MISMATCH', 'Predecessor chain anchor differs from host binding');
    }
  }
  if (options.runtimeDocument) {
    validateRuntimeConfig(options.runtimeDocument);
    const runtimeDigest = deriveRuntimeBindingDigest(options.runtimeDocument);
    const runtimeBinding = options.runtimeDocument.binding;
    const requestFence = BigInt(precheckRequest.aen_fence);
    const minimumFence = BigInt(runtimeBinding.minimum_aen_fence_anchor);
    const requestHead = BigInt(precheckRequest.aen_event_head_sequence);
    const initialHead = BigInt(runtimeBinding.initial_aen_event_head_sequence);
    const requestHeight = BigInt(precheckRequest.finalized_height);
    const minimumHeight = BigInt(runtimeBinding.trusted_minimum_height);
    if (runtimeDigest !== precheckRequest.runtime_binding_digest ||
        runtimeDigest !== evidenceManifest.measurements.runtime_config_digest ||
        options.runtimeDocument.policy_digest !== precheckRequest.policy_digest ||
        options.runtimeDocument.host_binding_digest !== precheckRequest.host_binding_digest ||
        runtimeBinding.adopted_aen_epoch_id !== precheckRequest.aen_epoch_id ||
        requestFence < minimumFence || requestHead < initialHead ||
        (requestHead === initialHead && runtimeBinding.initial_aen_event_head_digest !== precheckRequest.aen_event_head_digest) ||
        runtimeBinding.chain_id !== precheckRequest.chain_id || requestHeight < minimumHeight ||
        (requestHeight === minimumHeight && runtimeBinding.trusted_minimum_block_hash !== precheckRequest.finalized_block_hash)) {
      fail('PRECHECK_RUNTIME_CONFIG_MISMATCH', 'Runtime document or its policy/host bindings differ from request evidence');
    }
  }
  const expected = expectedPrecheckState(evidenceManifest);
  if (precheckRequest.proposed_state !== expected) fail('PRECHECK_STATE_MISMATCH', 'Proposed precheck state is not evidence-derived');
  return {
    schema: PRECHECK_RECEIPT_SCHEMA,
    assurance_profile: ASSURANCE_PROFILE,
    verifier_runtime: options.verifierRuntime ?? 'IN_PROCESS_TEST_ONLY',
    precheck_request_digest: digestCanonical(precheckRequest),
    evidence_manifest_digest: precheckRequest.evidence_manifest_digest,
    policy_digest: precheckRequest.policy_digest,
    slot_id: precheckRequest.slot_id,
    root_id: precheckRequest.root_id,
    challenge_nonce: precheckRequest.challenge_nonce,
    sequence: precheckRequest.sequence,
    state: expected,
  };
}

export function buildSignerRequestTemplate(precheckRequest, precheckReceipt) {
  if (digestCanonical(precheckRequest) !== precheckReceipt.precheck_request_digest) {
    fail('PRECHECK_RECEIPT_SUBSTITUTION', 'Precheck receipt does not bind the request');
  }
  const request = {
    protocol: precheckRequest.protocol,
    purpose: precheckRequest.purpose,
    host_role: precheckRequest.host_role,
    host_binding_digest: precheckRequest.host_binding_digest,
    runtime_binding_digest: precheckRequest.runtime_binding_digest,
    root_id: precheckRequest.root_id,
    slot_id: precheckRequest.slot_id,
    challenge_nonce: precheckRequest.challenge_nonce,
    sequence: precheckRequest.sequence,
    previous_attestation_digest: precheckRequest.previous_attestation_digest,
    boot_session_id: precheckRequest.boot_session_id,
    monotonic_continuous_ns: 'AUTO',
    deadline_monotonic_ns: precheckRequest.deadline_monotonic_ns,
    observed_utc: 'AUTO',
    aen_epoch_id: precheckRequest.aen_epoch_id,
    aen_fence: precheckRequest.aen_fence,
    aen_event_head_sequence: precheckRequest.aen_event_head_sequence,
    aen_event_head_digest: precheckRequest.aen_event_head_digest,
    chain_id: precheckRequest.chain_id,
    finalized_height: precheckRequest.finalized_height,
    finalized_block_hash: precheckRequest.finalized_block_hash,
    evidence_manifest_digest: precheckRequest.evidence_manifest_digest,
    policy_digest: precheckRequest.policy_digest,
    verifier_receipt_digest: digestCanonical(precheckReceipt),
    state: precheckReceipt.state,
  };
  return request;
}

export function validatePrecheckJoin(envelope) {
  const receipt = envelope.precheck_receipt;
  exactKeys(receipt, [
    'schema', 'assurance_profile', 'verifier_runtime', 'precheck_request_digest', 'evidence_manifest_digest',
    'policy_digest', 'slot_id', 'root_id', 'challenge_nonce', 'sequence', 'state',
  ], 'precheck receipt');
  if (receipt.schema !== PRECHECK_RECEIPT_SCHEMA || receipt.assurance_profile !== ASSURANCE_PROFILE) {
    fail('PRECHECK_RECEIPT_SCHEMA', 'Invalid precheck receipt');
  }
  const request = envelope.signed_request;
  const joined = [
    ['evidence_manifest_digest', request.evidence_manifest_digest],
    ['policy_digest', request.policy_digest],
    ['slot_id', request.slot_id],
    ['root_id', request.root_id],
    ['challenge_nonce', request.challenge_nonce],
    ['sequence', request.sequence],
    ['state', request.state],
  ];
  for (const [key, value] of joined) {
    if (receipt[key] !== value) fail('PRECHECK_RECEIPT_SUBSTITUTION', `Precheck receipt ${key} does not join signed request`);
  }
  const receiptDigest = digestCanonical(receipt);
  if (receiptDigest !== request.verifier_receipt_digest) {
    fail('PRECHECK_RECEIPT_DIGEST_MISMATCH', 'Signed request does not bind the supplied precheck receipt');
  }
  if (receipt.evidence_manifest_digest !== digestCanonical(envelope.evidence_manifest)) {
    fail('PRECHECK_EVIDENCE_SUBSTITUTION', 'Precheck receipt does not bind supplied evidence');
  }
  const recomputedState = expectedPrecheckState(envelope.evidence_manifest);
  if (receipt.state !== recomputedState) {
    fail('PRECHECK_STATE_MISMATCH', 'Precheck receipt state differs from supplied evidence');
  }
  const reconstructed = {
    schema: PRECHECK_REQUEST_SCHEMA,
    protocol: request.protocol,
    purpose: request.purpose,
    host_role: request.host_role,
    host_binding_digest: request.host_binding_digest,
    runtime_binding_digest: request.runtime_binding_digest,
    root_id: request.root_id,
    slot_id: request.slot_id,
    challenge_nonce: request.challenge_nonce,
    sequence: request.sequence,
    previous_attestation_digest: request.previous_attestation_digest,
    boot_session_id: request.boot_session_id,
    deadline_monotonic_ns: request.deadline_monotonic_ns,
    aen_epoch_id: request.aen_epoch_id,
    aen_fence: request.aen_fence,
    aen_event_head_sequence: request.aen_event_head_sequence,
    aen_event_head_digest: request.aen_event_head_digest,
    chain_id: request.chain_id,
    finalized_height: request.finalized_height,
    finalized_block_hash: request.finalized_block_hash,
    evidence_manifest_digest: request.evidence_manifest_digest,
    policy_digest: request.policy_digest,
    proposed_state: request.state,
  };
  if (digestCanonical(reconstructed) !== receipt.precheck_request_digest) {
    fail('PRECHECK_RECEIPT_SUBSTITUTION', 'Precheck request digest does not reconstruct from the signed request');
  }
  return { precheck_receipt_digest: receiptDigest };
}
