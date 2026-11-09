import { digestCanonical, sha256Hex } from '../src/canonical.mjs';
import { DEFAULT_POLICY } from '../src/constants.mjs';
import { createMockTestKeyPair, mockNativeSigner } from '../src/mock-signer.mjs';
import { createPrecheckRequest, runPrecheck, buildSignerRequestTemplate } from '../src/precheck.mjs';

export const HOUR_NS = 3_600_000_000_000n;
export const GRACE_NS = 120_000_000_000n;
export const BASE_NS = 10_000_000_000_000n;
export const ACTIVE_POLICY_DIGEST = digestCanonical(DEFAULT_POLICY);

export const hex = (label) => sha256Hex(label);

export function makeEvidence(overrides = {}) {
  const rootState = overrides.rootState ?? 'GREEN';
  const provider = overrides.provider ?? 'MOCK_TEST_ONLY';
  const assurance = provider === 'MOCK_TEST_ONLY' ? 'TEST_SOFTWARE_KEY_ONLY' : 'NON_EXPORTABLE_P256_KEY_OPERATION';
  const roots = ['A0', 'C0', 'G0'].map((rootId) => ({
    root_id: rootId,
    endpoint_subject_digest: hex(`endpoint:${rootId}`),
    session_binding_digest: hex(`session:${rootId}`),
    runner_executable_digest: hex(`runner:${rootId}`),
    runner_config_digest: hex(`config:${rootId}`),
    process_start_continuous_ns: String(overrides.processStartNs ?? (BASE_NS - HOUR_NS)),
    last_loop_continuous_ns: String(overrides.lastLoopNs ?? BASE_NS),
    loop_state: overrides.rootStates?.[rootId] ?? rootState,
  }));
  const manifest = {
    schema: 'agng.sector14.evidence-manifest.v1',
    assurance_profile: 'HOST_ASSISTED_HARDWARE_BACKED_ATTESTATION_NOT_CONFIDENTIAL_TEE',
    host: {
      host_id: 'mini-m4-primary',
      hardware_model: 'Mac16,10',
      architecture: overrides.architecture ?? 'arm64',
      chip_family: overrides.chipFamily ?? 'Apple M4',
      physical_memory_bytes: String(overrides.physicalMemoryBytes ?? '17179869184'),
      os_build: '25A000',
      signer_provider: provider,
      signer_assurance: assurance,
      system_integrity_protection: overrides.sip ?? 'ENABLED',
      secure_boot: overrides.secureBoot ?? 'FULL_SECURITY',
      filevault: overrides.filevault ?? 'ENABLED',
      third_party_kernel_extension_policy: overrides.kextPolicy ?? 'NO_UNREVIEWED',
    },
    roots,
    measurements: {
      package_manifest_digest: hex('package-manifest'),
      attested_component_tree_digest: '0'.repeat(64),
      native_signer_executable_digest: hex('attestor'),
      native_signer_code_requirement_digest: hex('attestor-code-requirement'),
      node_runtime_executable_digest: hex('node-runtime'),
      node_runtime_code_requirement_digest: hex('node-runtime-code-requirement'),
      coordinator_executable_digest: hex('coordinator'),
      coordinator_code_requirement_digest: hex('coordinator-code-requirement'),
      watchdog_executable_digest: hex('watchdog'),
      watchdog_code_requirement_digest: hex('watchdog-code-requirement'),
      runtime_config_digest: overrides.runtimeConfigDigest ?? hex('runtime-config'),
      coordinator_adapter_module_digest: hex('coordinator-adapter-module'),
      watchdog_adapter_module_digest: hex('watchdog-adapter-module'),
      coordinator_launchd_plist_digest: hex('coordinator-launchd'),
      watchdog_launchd_plist_digest: hex('watchdog-launchd'),
      docker_build_context_digest: hex('docker-build-context'),
      verifier_policy_digest: hex('verifier-policy'),
      aen_schema_head_digest: hex('aen-schema-head'),
      public_projection_schema_digest: hex('public-projection-schema'),
      final_activation_schema_digest: hex('final-activation-schema'),
      code_signature_state: overrides.codeSignatureState ?? 'VALID',
    },
    timer: {
      source: 'MACH_CONTINUOUS_TIME_HOST',
      interval_ns: String(HOUR_NS),
      allowed_lateness_ns: String(GRACE_NS),
      gap_detected: overrides.gapDetected ?? false,
      missed_intervals: overrides.missedIntervals ?? 0,
      self_loop_state: overrides.selfLoopState ?? 'GREEN',
      watchdog_state: overrides.watchdogState ?? 'GREEN',
    },
    chain_finality: {
      status: overrides.chainStatus ?? 'CHAIN_FINAL_GREEN',
      chain_id: overrides.chainId ?? 'aen-local-1',
      height: String(overrides.height ?? '100'),
      block_hash: overrides.blockHash ?? hex(`block:${overrides.height ?? '100'}`),
      app_hash: overrides.appHash ?? hex(`app:${overrides.height ?? '100'}`),
      tx_hash: overrides.txHash ?? hex(`tx:${overrides.height ?? '100'}`),
      committed_code: overrides.committedCode ?? 0,
      application_readback_verified: overrides.readback ?? true,
      header_app_hash_verified: overrides.headerVerified ?? true,
      sector12_5_observed_at_utc: overrides.sector125ObservedAtUtc ?? overrides.blockTime ?? '2026-08-30T17:00:00.000Z',
    },
    verifier: {
      runtime: overrides.verifierRuntime ?? 'IN_PROCESS_TEST_ONLY',
      image_digest: `sha256:${hex('verifier-image')}`,
      network_mode: 'none',
      read_only_rootfs: true,
      capabilities_dropped: true,
      no_new_privileges: true,
      state: overrides.verifierState ?? 'GREEN',
    },
    policy_digest: overrides.policyDigest ?? ACTIVE_POLICY_DIGEST,
    boot_transition: overrides.bootTransition ?? null,
    slot_binding: overrides.slotBinding ?? {
      slot_directive_digest: hex('slot-directive'),
      slot_directive_admission_receipt_digest: hex('slot-directive-admission'),
      slot_execution_binding_receipt_digest: hex('slot-execution-binding'),
      slot_execution_provenance_evidence_digest: hex('slot-execution-provenance-evidence'),
      finality_provenance_digest: hex('slot-finality-provenance'),
    },
  };
  const {
    attested_component_tree_digest: _ignored,
    runtime_config_digest: _runtimeDigest,
    code_signature_state: _state,
    ...componentMeasurements
  } = manifest.measurements;
  manifest.measurements.attested_component_tree_digest = digestCanonical({
    measurements: componentMeasurements,
    root_runners: manifest.roots.map((root) => ({
      root_id: root.root_id,
      runner_executable_digest: root.runner_executable_digest,
      runner_config_digest: root.runner_config_digest,
    })),
  });
  return manifest;
}

export function makeEnvelope(options = {}) {
  const monotonicNs = String(options.monotonicNs ?? options.deadlineNs ?? BASE_NS);
  const evidenceManifest = options.evidenceManifest ?? makeEvidence({
    ...options.evidenceOverrides,
    lastLoopNs: options.evidenceOverrides?.lastLoopNs ?? monotonicNs,
  });
  const keyPair = options.keyPair ?? createMockTestKeyPair();
  const sequence = String(options.sequence ?? '1');
  const rootId = options.rootId ?? 'A0';
  const deadlineNs = String(options.deadlineNs ?? BASE_NS);
  const context = {
    host_role: 'MINI_CANONICAL',
    host_binding_digest: options.hostBindingDigest ?? hex('host-binding'),
    runtime_binding_digest: options.runtimeBindingDigest ?? evidenceManifest.measurements.runtime_config_digest,
    root_id: rootId,
    slot_id: options.slotId ?? `hourly:2026-08-30T17:00Z:${sequence}`,
    challenge_nonce: options.challengeNonce ?? hex(`challenge:${rootId}:${sequence}:${options.slotId ?? 'default'}`),
    sequence,
    previous_attestation_digest: options.previousDigest ?? 'GENESIS',
    boot_session_id: options.bootSessionId ?? 'boot-session-0001',
    deadline_monotonic_ns: deadlineNs,
    aen_epoch_id: options.aenEpochId ?? 'epoch-1',
    aen_fence: String(options.aenFence ?? '1'),
    aen_event_head_sequence: String(options.eventHeadSequence ?? '1'),
    aen_event_head_digest: options.eventHead ?? hex('event-head'),
    chain_id: evidenceManifest.chain_finality.chain_id,
    finalized_height: evidenceManifest.chain_finality.height,
    finalized_block_hash: evidenceManifest.chain_finality.block_hash,
    policy_digest: evidenceManifest.policy_digest,
    ...evidenceManifest.slot_binding,
  };
  const precheckRequest = createPrecheckRequest(context, evidenceManifest);
  const precheckReceipt = runPrecheck(precheckRequest, evidenceManifest, { verifierRuntime: 'IN_PROCESS_TEST_ONLY' });
  const requestTemplate = buildSignerRequestTemplate(precheckRequest, precheckReceipt);
  const signed = mockNativeSigner({
    requestTemplate,
    keyPair,
    monotonicNs,
    observedUtc: options.observedUtc ?? '2026-08-30T17:00:01.000Z',
  });
  const envelope = {
    schema: 'agng.sector14.hardware-attestation-envelope.v1',
    assurance_profile: 'HOST_ASSISTED_HARDWARE_BACKED_ATTESTATION_NOT_CONFIDENTIAL_TEE',
    signed_request: signed.signed_request,
    evidence_manifest: evidenceManifest,
    precheck_receipt: precheckReceipt,
    signer: signed.signer,
    signature: signed.signature,
  };
  return { envelope, evidenceManifest, keyPair, precheckRequest, precheckReceipt };
}

export const testVerifierOptions = Object.freeze({ allowTestSigners: true });
