import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ENFORCEMENT_GATE_KEYS,
  Sector14Error,
  deriveCutoverConvergenceReceiptDigest,
  deriveCutoverPreparationDigest,
  deriveRuntimeBindingDigest,
  digestCanonical,
  validateCutoverConvergenceReceipt,
  validateCutoverPreparation,
} from '../src/index.mjs';
import { hex } from './helpers.mjs';

const packageUrl = new URL('../', import.meta.url);

function json(path) {
  return JSON.parse(readFileSync(new URL(path, packageUrl), 'utf8'));
}

function expectCode(fn, code) {
  assert.throws(fn, (error) => error instanceof Sector14Error && error.code === code);
}

function fixtures() {
  const policyCandidate = json('config/policy.v1.json');
  const policy = structuredClone(policyCandidate);
  policy.policy_status = 'CONSTITUTIONAL_POLICY_ADOPTED_ACTIVE';
  const policyDigest = digestCanonical(policy);
  const cliDigest = hex('installed-cli');
  const nodeDigest = hex('installed-node');
  const nodeRequirement = hex('node-code-requirement');
  const coordinatorAdapterDigest = hex('coordinator-adapter');
  const watchdogAdapterDigest = hex('watchdog-adapter');
  const coordinatorPlistDigest = hex('coordinator-rendered-plist');
  const watchdogPlistDigest = hex('watchdog-rendered-plist');
  const writerIdentity = hex('g0-writer-identity');
  const writerBinding = hex('g0-writer-binding');
  const signerFingerprint = hex('sep-spki');
  const eventHead = hex('aen-head-42');
  const verifierImage = `sha256:${hex('verifier-image')}`;
  const freshnessEvaluatorDigest = hex('freshness-evaluator');

  const host = {
    protocol: 'AGNG-SECTOR14-HOST-BINDING/1.0.0',
    binding_status: 'BOUND_CANDIDATE',
    binding_id: 'mini-sector14-binding-001',
    created_at_utc: '2026-08-30T16:00:00.000Z',
    policy_digest_sha256: policyDigest,
    package_manifest_digest_sha256: hex('package-manifest'),
    host: {
      qualifier: 'MINI', logical_host_id_private: 'mini-m4-primary', logical_host_id_digest_sha256: hex('mini-id'),
      hardware_model_identifier: 'Mac16,10', chip_observed: policy.host_security_requirements.chip_family,
      architecture_observed: policy.host_security_requirements.architecture,
      physical_memory_bytes_observed: String(policy.host_security_requirements.physical_memory_bytes_expected),
      macos_product_version: '15.6', macos_build: '24G84', activation_boot_session_id_private: 'boot-session-0001',
      activation_boot_session_pseudonymous_digest_sha256: hex('boot-session'),
      secure_boot_observed: policy.host_security_requirements.secure_boot,
      sip_enabled_observed: policy.host_security_requirements.sip_enabled,
      filevault_enabled_observed: policy.host_security_requirements.filevault_enabled,
      third_party_kernel_extension_policy_observed: 'NO_UNREVIEWED', facts_evidence_digest_sha256: hex('host-facts'),
    },
    paths_private: {
      canonical_project_root_absolute: '/opt/agng/project', aen_database_absolute: '/opt/agng/aen/aen.db',
      sector14_state_root_absolute: '/opt/agng/sector14/state', sector14_evidence_root_absolute: '/opt/agng/sector14/evidence',
      sector14_spool_root_absolute: '/opt/agng/sector14/spool', native_signer_executable_absolute: '/opt/agng/sector14/bin/attestor',
      node_runtime_executable_absolute: '/opt/agng/sector14/bin/node', coordinator_executable_absolute: '/opt/agng/sector14/src/cli.mjs',
      watchdog_executable_absolute: '/opt/agng/sector14/src/cli.mjs',
      coordinator_adapter_module_absolute: '/opt/agng/sector14/adapters/coordinator.mjs',
      watchdog_adapter_module_absolute: '/opt/agng/sector14/adapters/watchdog.mjs',
      launchd_plist_root_absolute: '/opt/agng/sector14/launchd-rendered',
    },
    aen: {
      schema_head_digest_sha256: hex('schema-head'), initial_event_head_sequence: '42', initial_event_head_digest_sha256: eventHead,
      adopted_epoch_id: 'epoch-7', minimum_fence_anchor: '9', legacy_attest_status: 'DIAGNOSTIC_ONLY_NOT_FRESHNESS_AUTHORITY',
      g0_writer_identity_digest_sha256: writerIdentity, g0_writer_binding_digest_sha256: writerBinding,
      root_endpoints: ['A0', 'C0', 'G0'].map((root) => ({
        root_id: `MINI/${root}`, endpoint_subject_private: `mini-${root.toLowerCase()}`,
        endpoint_subject_digest_sha256: hex(`subject-${root}`), receipt_verification_algorithm: 'ED25519', receipt_verification_public_key_fingerprint_sha256: hex(`receipt-key-${root}`),
        runner_executable_digest_sha256: hex(`runner-${root}`), runner_configuration_digest_sha256: hex(`runner-config-${root}`),
      })),
    },
    secure_enclave: {
      key_application_tag: 'com.agng.sector14.attestor', keychain_access_group: 'com.agng.sector14',
      key_accessibility: policy.secure_enclave.baseline_accessibility, public_key_format: 'SPKI_DER',
      public_key_digest_sha256: signerFingerprint, public_key_fingerprint_sha256: signerFingerprint, private_key_exported: false,
    },
    clock: {
      source: 'MACH_CONTINUOUS_TIME', mach_timebase_numer: '1', mach_timebase_denom: '1', activation_boot_anchor_tick: '1000',
      activation_boot_anchor_informational_utc: '2026-08-30T16:00:00.000Z', interval_seconds: 3600,
      allowed_early_seconds: 30, allowed_lateness_seconds: 120,
    },
    components: {
      native_signer_executable_digest_sha256: hex('attestor'), native_signer_code_requirement_digest_sha256: hex('attestor-req'),
      node_runtime_executable_digest_sha256: nodeDigest, node_runtime_code_requirement_digest_sha256: nodeRequirement,
      coordinator_executable_digest_sha256: cliDigest, coordinator_code_requirement_digest_sha256: hex('cli-req'),
      watchdog_executable_digest_sha256: cliDigest, watchdog_code_requirement_digest_sha256: hex('cli-req'),
      coordinator_adapter_module_digest_sha256: coordinatorAdapterDigest, watchdog_adapter_module_digest_sha256: watchdogAdapterDigest,
      attested_component_tree_digest_sha256: hex('component-tree'), coordinator_launchd_plist_digest_sha256: coordinatorPlistDigest,
      watchdog_launchd_plist_digest_sha256: watchdogPlistDigest, verifier_policy_digest_sha256: hex('verifier-policy'),
      public_projection_schema_digest_sha256: hex('public-schema'), final_activation_schema_digest_sha256: hex('final-activation-schema'),
    },
    launchd: {
      service_domain: 'gui/501', service_account_uid: '501', coordinator_label: 'com.agng.sector14.coordinator',
      watchdog_label: 'com.agng.sector14.watchdog', coordinator_keepalive: true,
      coordinator_throttle_interval_seconds: 300, watchdog_start_interval_seconds: 300,
      standard_output_path: '/dev/null', standard_error_path: '/dev/null',
    },
    docker: {
      desktop_version: '4.44.0', engine_version: '28.3.3', compose_version: '2.39.1', context_name: 'desktop-linux',
      socket_path_private: '/Users/test/.docker/run/docker.sock', remote_daemon: false, build_context_digest_sha256: hex('docker-context'),
      image_reference: 'agng-sector14-verifier@sha256', image_digest: verifierImage,
      network_mode: policy.docker_verifier.network_mode, read_only_root_filesystem: policy.docker_verifier.read_only_root_filesystem,
      run_as_non_root: policy.docker_verifier.run_as_non_root, cap_drop_all: true,
      no_new_privileges: policy.docker_verifier.no_new_privileges, docker_socket_mounted: false,
      memory_limit_bytes: policy.docker_verifier.memory_limit_bytes, cpu_limit: policy.docker_verifier.cpu_limit,
      pids_limit: policy.docker_verifier.pids_limit,
    },
    chain: {
      sector12_5_binding_digest_sha256: hex('sector12.5'), chain_id: 'aen-local-1',
      attestation_message_type_url: '/agng.aen.v1.MsgPublishAttestation', application_query_path: '/agng/aen/v1/attestations',
      mini_signer_partition_id: 'mini-signer-aen', mini_signer_public_key_fingerprint_sha256: hex('cosmos-key'),
      account_address_public: 'cosmos1example', account_number: '7', trusted_height: '100', trusted_header_hash: hex('header'),
      trusted_validator_set_hash: hex('validators'), trusted_app_hash: hex('app-hash'), rpc_allowlist: ['https://rpc.example.invalid'],
      light_client_configuration_digest_sha256: hex('light-client'),
      sector12_5_finality_adapter_executable_digest_sha256: hex('finality-adapter'),
      sector12_5_finality_adapter_configuration_digest_sha256: hex('finality-config'),
      finality_receipt_verification_key_fingerprint_sha256: hex('finality-key'),
    },
  };
  const hostDigest = digestCanonical(host);
  const runtimePath = '/opt/agng/sector14/runtime.enforced.json';
  const runtime = {
    schema: 'agng.sector14.runtime-config.v1', activation_state: 'SECTOR14_ENFORCED', effect_mode: 'LIVE_AEN_APPEND',
    runtime_binding_digest: '0'.repeat(64), node_runtime_executable_path: host.paths_private.node_runtime_executable_absolute,
    node_runtime_executable_sha256: nodeDigest, node_runtime_code_requirement_sha256: nodeRequirement,
    coordinator_adapter_module_path: host.paths_private.coordinator_adapter_module_absolute,
    coordinator_adapter_module_sha256: coordinatorAdapterDigest,
    watchdog_adapter_module_path: host.paths_private.watchdog_adapter_module_absolute,
    watchdog_adapter_module_sha256: watchdogAdapterDigest,
    policy_candidate_path: '/opt/agng/sector14/policy.candidate.json', policy_candidate_digest: digestCanonical(policyCandidate),
    policy_path: '/opt/agng/sector14/policy.adopted.json', policy_digest: policyDigest,
    host_binding_path: '/opt/agng/sector14/host-binding.json', host_binding_digest: hostDigest,
    loop_mode: 'DAEMON', state_root: '/opt/agng/sector14/state', staging_root: '/opt/agng/sector14/staging',
    writer_binding: {
      authority: 'MINI/G0', writer_identity_digest: writerIdentity, writer_binding_digest: writerBinding,
      atomic_slot_commit: true, store_scope: 'CANONICAL_AEN',
    },
    binding: {
      mode: 'SECTOR14_ENFORCED', activated: true, host_binding_digest: hostDigest, policy_digest: policyDigest,
      g0_writer_binding_digest: writerBinding, initial_cadence_anchor_monotonic_ns: '1000',
      initial_cadence_boot_session_id: 'boot-session-0001', adopted_aen_epoch_id: 'epoch-7', minimum_aen_fence_anchor: '9',
      initial_aen_event_head_sequence: '42', initial_aen_event_head_digest: eventHead, chain_id: 'aen-local-1',
      trusted_minimum_height: '100', trusted_minimum_block_hash: hex('header'), signer_key_fingerprint: signerFingerprint,
    },
    capabilities: { live_aen_append: true, public_chain_sign: false, public_chain_publish: false, public_chain_broadcast: false, source_mutation: false },
  };
  runtime.runtime_binding_digest = deriveRuntimeBindingDigest(runtime);
  const currentBinding = {
    activated: true, host_id: 'mini-m4-primary', host_binding_digest: hostDigest, policy_digest: policyDigest,
    g0_writer_binding_digest: writerBinding, cadence_anchor_monotonic_ns: '1000', cadence_boot_session_id: 'boot-session-0001',
    signer_key_fingerprint: signerFingerprint, aen_epoch_id: 'epoch-7', aen_fence: '9', aen_event_head_sequence: '42',
    aen_event_head_digest: eventHead, chain_id: 'aen-local-1', finalized_height: '100', finalized_block_hash: hex('header'),
  };
  const record = {
    protocol: 'AGNG-SECTOR14-ENFORCEMENT-ADMISSION-PROOF/1.0.0', state: 'ENFORCED_EFFECT_AUTHORIZED_NOT_YET_GREEN',
    admission_id: 'admission-001', created_at_utc: '2026-08-30T17:00:00.000Z', expires_at_utc: '2026-08-30T19:00:00.000Z',
    host_binding_digest: hostDigest, policy_digest: policyDigest, runtime_binding_digest: runtime.runtime_binding_digest,
    node_runtime_executable_digest: nodeDigest, node_runtime_code_requirement_digest: nodeRequirement,
    coordinator_adapter_module_digest: coordinatorAdapterDigest, watchdog_adapter_module_digest: watchdogAdapterDigest,
    g0_writer_binding_digest: writerBinding, signer_key_fingerprint: signerFingerprint,
    mini_root_adoption_receipt_digests: { A0: hex('adopt-A0'), C0: hex('adopt-C0'), G0: hex('adopt-G0') },
    activation_candidate_digest: hex('activation-candidate'), canary_receipt_set_digest: hex('canaries'),
    schema_adoption_receipt_digest: hex('schema-adoption'), activation_authorization_id: 'owner-activation-001',
    activation_authorization_digest: hex('activation-authorization'), activation_authorization_expires_at_utc: '2026-08-30T19:00:00.000Z',
    activation_authorization_revoked: false, activation_authorization_scope: 'SECTOR14_LOCAL_TEE_ACTIVATION',
    standing_publication_authorization_id: 'owner-standing-001', standing_publication_authorization_digest: hex('standing-authorization'),
    standing_publication_authorization_expires_at_utc: '2026-08-30T19:00:00.000Z', standing_publication_authorization_revoked: false,
    standing_publication_authorization_scope: 'AEN_ATTESTATION_COMMITMENT_V1',
    g0_predecessor_authorization_event_digest: eventHead,
    gates: Object.fromEntries(ENFORCEMENT_GATE_KEYS.map((key) => [key, true])),
  };
  const statusBody = {
    checked_at_utc: '2026-08-30T17:00:05.000Z', proof_record_digest: digestCanonical(record),
    activation_authorization_id: record.activation_authorization_id, activation_authorization_digest: record.activation_authorization_digest,
    activation_authorization_expires_at_utc: record.activation_authorization_expires_at_utc, activation_authorization_revoked: false,
    standing_publication_authorization_id: record.standing_publication_authorization_id,
    standing_publication_authorization_digest: record.standing_publication_authorization_digest,
    standing_publication_authorization_expires_at_utc: record.standing_publication_authorization_expires_at_utc,
    standing_publication_authorization_revoked: false, activation_status: 'ACTIVE', standing_status: 'ACTIVE',
    current_aen_event_head_sequence: '42', current_aen_event_head_digest: eventHead,
    state: 'CURRENT_AUTHORIZATIONS_VALID',
  };
  const status = { ...statusBody, status_receipt_digest: digestCanonical(statusBody) };
  const enforcement = {
    record,
    authentication: {
      authority: 'MINI/G0', verified: true, record_digest: digestCanonical(record),
      predecessor_aen_event_digest: eventHead, writer_binding_digest: writerBinding,
      coordinator_adapter_module_digest: coordinatorAdapterDigest, watchdog_adapter_module_digest: watchdogAdapterDigest,
      node_runtime_executable_digest: nodeDigest, node_runtime_code_requirement_digest: nodeRequirement,
      host_binding_digest: hostDigest, verification_receipt_digest: digestCanonical(status), authorization_status: status,
    },
  };
  const coordinatorArguments = [runtime.node_runtime_executable_path, '--disallow-code-generation-from-strings',
    host.paths_private.coordinator_executable_absolute, 'coordinator', '--config', runtime.policy_path, '--runtime', runtimePath];
  const watchdogArguments = [runtime.node_runtime_executable_path, '--disallow-code-generation-from-strings',
    host.paths_private.coordinator_executable_absolute, 'watchdog', '--config', runtime.policy_path, '--runtime', runtimePath, '--notify-only'];
  const preparation = {
    schema: 'agng.sector14.cutover-preparation.v1', state: 'PREPARED', preparation_id: 'cutover-preparation-001',
    created_at_utc: '2026-08-30T17:00:10.000Z', binding_id: host.binding_id, binding_digest: hostDigest,
    policy_digest: policyDigest, runtime_binding_digest: runtime.runtime_binding_digest, runtime_config_path: runtimePath,
    runtime_config_file_sha256: digestCanonical(runtime), enforcement_admission_digest: digestCanonical(enforcement.record),
    node_runtime_executable_path: runtime.node_runtime_executable_path, node_runtime_executable_sha256: nodeDigest,
    node_runtime_code_requirement_sha256: nodeRequirement, coordinator_cli_path: host.paths_private.coordinator_executable_absolute,
    coordinator_cli_sha256: cliDigest, coordinator_adapter_module_path: runtime.coordinator_adapter_module_path,
    coordinator_adapter_module_sha256: coordinatorAdapterDigest, watchdog_adapter_module_path: runtime.watchdog_adapter_module_path,
    watchdog_adapter_module_sha256: watchdogAdapterDigest,
    coordinator_launchd_plist_path: '/opt/agng/sector14/launchd-rendered/com.agng.sector14.coordinator.plist',
    coordinator_launchd_plist_sha256: coordinatorPlistDigest,
    watchdog_launchd_plist_path: '/opt/agng/sector14/launchd-rendered/com.agng.sector14.watchdog.plist',
    watchdog_launchd_plist_sha256: watchdogPlistDigest, coordinator_label: 'com.agng.sector14.coordinator',
    watchdog_label: 'com.agng.sector14.watchdog', coordinator_program_arguments: coordinatorArguments,
    coordinator_program_arguments_sha256: digestCanonical(coordinatorArguments), watchdog_program_arguments: watchdogArguments,
    watchdog_program_arguments_sha256: digestCanonical(watchdogArguments), verifier_image_digest: verifierImage,
    freshness_evaluator_sha256: freshnessEvaluatorDigest, g0_writer_identity_digest: writerIdentity,
    g0_writer_binding_digest: writerBinding, g0_authority: 'MINI/G0',
    aen_predecessor: { epoch_id: 'epoch-7', fence: '9', event_head_sequence: '42', event_head_digest: eventHead },
    files_fsynced: true, prepared_artifacts_immutable: true, recovery_mode: 'FORWARD_ONLY_NO_LEGACY_FALLBACK',
    legacy_freshness_reactivation_forbidden: true,
  };
  const evidence = { hostBindingDocument: host, policyCandidateDocument: policyCandidate, policyDocument: policy, runtimeDocument: runtime,
    enforcementAdmissionProof: enforcement, currentBinding, freshnessEvaluatorDigest };
  return { preparation, evidence };
}

function convergenceFrom(preparation, overrides = {}) {
  const receipt = {
    schema: 'agng.sector14.cutover-convergence-receipt.v1', receipt_id: 'convergence-001', receipt_sequence: '1',
    previous_convergence_receipt_digest: 'GENESIS', preparation_digest: deriveCutoverPreparationDigest(preparation),
    observed_at_utc: '2026-08-30T17:01:00.000Z', observed_runtime_binding_digest: preparation.runtime_binding_digest,
    observed_runtime_config_path: preparation.runtime_config_path,
    observed_runtime_config_file_sha256: preparation.runtime_config_file_sha256,
    observed_node_runtime_executable_path: preparation.node_runtime_executable_path,
    observed_node_runtime_executable_sha256: preparation.node_runtime_executable_sha256,
    observed_node_runtime_code_requirement_sha256: preparation.node_runtime_code_requirement_sha256,
    observed_coordinator_cli_path: preparation.coordinator_cli_path, observed_coordinator_cli_sha256: preparation.coordinator_cli_sha256,
    observed_coordinator_adapter_module_path: preparation.coordinator_adapter_module_path,
    observed_coordinator_adapter_module_sha256: preparation.coordinator_adapter_module_sha256,
    observed_watchdog_adapter_module_path: preparation.watchdog_adapter_module_path,
    observed_watchdog_adapter_module_sha256: preparation.watchdog_adapter_module_sha256,
    observed_coordinator_launchd_plist_path: preparation.coordinator_launchd_plist_path,
    observed_coordinator_launchd_plist_sha256: preparation.coordinator_launchd_plist_sha256,
    observed_watchdog_launchd_plist_path: preparation.watchdog_launchd_plist_path,
    observed_watchdog_launchd_plist_sha256: preparation.watchdog_launchd_plist_sha256,
    observed_coordinator_program_arguments: [...preparation.coordinator_program_arguments],
    observed_coordinator_program_arguments_sha256: preparation.coordinator_program_arguments_sha256,
    observed_watchdog_program_arguments: [...preparation.watchdog_program_arguments],
    observed_watchdog_program_arguments_sha256: preparation.watchdog_program_arguments_sha256,
    observed_verifier_image_digest: preparation.verifier_image_digest,
    observed_freshness_evaluator_sha256: preparation.freshness_evaluator_sha256,
    observed_g0_writer_binding_digest: preparation.g0_writer_binding_digest,
    observed_coordinator_label: 'com.agng.sector14.coordinator', observed_watchdog_label: 'com.agng.sector14.watchdog',
    observed_coordinator_service_loaded: true, observed_watchdog_service_loaded: true, state: 'CONVERGED', mismatch_fields: [],
    recovery_disposition: 'INITIAL_CONVERGENCE', append_only: true, legacy_freshness_reactivated: false,
  };
  return Object.assign(receipt, overrides);
}

test('cutover templates have exact executable shapes without claiming live observations', () => {
  const preparation = json('machine/cutover-preparation.template.json');
  const convergence = json('machine/cutover-convergence-receipt.template.json');
  assert.deepEqual(validateCutoverPreparation(preparation, {}, { allowTemplate: true }), preparation);
  assert.deepEqual(validateCutoverConvergenceReceipt(convergence, {}, { allowTemplate: true }), convergence);
  const drift = structuredClone(preparation);
  drift.unreviewed = true;
  expectCode(() => validateCutoverPreparation(drift, {}, { allowTemplate: true }), 'CUTOVER_SCHEMA');
});

test('PREPARED joins adopted policy, host, runtime, authenticated enforcement proof, Node, adapters, plists, G0, evaluator, and AEN predecessor', () => {
  const { preparation, evidence } = fixtures();
  assert.deepEqual(validateCutoverPreparation(preparation, evidence), preparation);
  assert.equal(deriveCutoverPreparationDigest(preparation), digestCanonical(preparation));
});

test('candidate policy and self-consistent but unauthenticated-current enforcement proof cannot create PREPARED', () => {
  const { preparation, evidence } = fixtures();
  const candidate = structuredClone(evidence.policyDocument);
  candidate.policy_status = 'CONSTITUTIONAL_POLICY_CANDIDATE_NOT_ACTIVE';
  expectCode(() => validateCutoverPreparation(preparation, { ...evidence, policyDocument: candidate }), 'POLICY_CONSTITUTIONAL_IDENTITY');

  const fabricated = structuredClone(evidence.enforcementAdmissionProof);
  fabricated.record.activation_candidate_digest = hex('fabricated-candidate');
  fabricated.authentication.record_digest = digestCanonical(fabricated.record);
  fabricated.authentication.authorization_status.proof_record_digest = digestCanonical(fabricated.record);
  fabricated.authentication.authorization_status.checked_at_utc = '2026-08-30T16:00:00.000Z';
  const { status_receipt_digest: _oldStatusDigest, ...fabricatedStatusBody } = fabricated.authentication.authorization_status;
  fabricated.authentication.authorization_status.status_receipt_digest = digestCanonical(fabricatedStatusBody);
  fabricated.authentication.verification_receipt_digest = digestCanonical(fabricated.authentication.authorization_status);
  const forgedPreparation = { ...preparation, enforcement_admission_digest: digestCanonical(fabricated.record) };
  expectCode(() => validateCutoverPreparation(forgedPreparation, { ...evidence, enforcementAdmissionProof: fabricated }), 'ENFORCEMENT_AUTHORIZATION_STATUS_INVALID');
});

test('PREPARED rejects Node, adapter, plist, evaluator, writer, and AEN predecessor substitution', async (t) => {
  const cases = [
    ['Node', 'node_runtime_executable_sha256', 'CUTOVER_NODE_BINDING'],
    ['adapter', 'coordinator_adapter_module_sha256', 'CUTOVER_ADAPTER_BINDING'],
    ['plist', 'watchdog_launchd_plist_sha256', 'CUTOVER_PLIST_BINDING'],
    ['writer', 'g0_writer_binding_digest', 'CUTOVER_G0_CUSTODY'],
  ];
  for (const [name, key, code] of cases) {
    await t.test(name, () => {
      const { preparation, evidence } = fixtures();
      preparation[key] = hex(`drift-${key}`);
      expectCode(() => validateCutoverPreparation(preparation, evidence), code);
    });
  }
  await t.test('evaluator', () => {
    const { preparation, evidence } = fixtures();
    preparation.freshness_evaluator_sha256 = hex('drift-evaluator');
    expectCode(() => validateCutoverPreparation(preparation, evidence), 'CUTOVER_EVALUATOR_BINDING');
  });
  await t.test('AEN predecessor', () => {
    const { preparation, evidence } = fixtures();
    preparation.aen_predecessor.event_head_sequence = '41';
    expectCode(() => validateCutoverPreparation(preparation, evidence), 'CUTOVER_AEN_PREDECESSOR');
  });
  await t.test('coordinator hardening flag', () => {
    const { preparation, evidence } = fixtures();
    preparation.coordinator_program_arguments[1] = '--experimental-vm-modules';
    preparation.coordinator_program_arguments_sha256 = digestCanonical(preparation.coordinator_program_arguments);
    expectCode(() => validateCutoverPreparation(preparation, evidence), 'CUTOVER_ARGUMENTS');
  });
  await t.test('watchdog notify-only cardinality', () => {
    const { preparation, evidence } = fixtures();
    preparation.watchdog_program_arguments.pop();
    preparation.watchdog_program_arguments_sha256 = digestCanonical(preparation.watchdog_program_arguments);
    expectCode(() => validateCutoverPreparation(preparation, evidence), 'CUTOVER_ARGUMENTS');
  });
});

test('exact loaded runtime produces one append-only CONVERGED receipt', () => {
  const { preparation } = fixtures();
  const receipt = convergenceFrom(preparation);
  assert.deepEqual(validateCutoverConvergenceReceipt(receipt, { preparation }), receipt);
  assert.equal(deriveCutoverConvergenceReceiptDigest(receipt), digestCanonical(receipt));
});

test('mismatch cannot be green and RED must enumerate the exact delta', () => {
  const { preparation } = fixtures();
  const falseGreen = convergenceFrom(preparation, { observed_node_runtime_executable_sha256: hex('wrong-node') });
  expectCode(() => validateCutoverConvergenceReceipt(falseGreen, { preparation }), 'CUTOVER_MISMATCH_FIELDS');
  falseGreen.mismatch_fields = ['observed_node_runtime_executable_sha256'];
  expectCode(() => validateCutoverConvergenceReceipt(falseGreen, { preparation }), 'CUTOVER_FALSE_GREEN');

  const red = { ...falseGreen, state: 'RED_CUTOVER_RUNTIME_MISMATCH', recovery_disposition: 'FORWARD_RECOVERY_REQUIRED' };
  assert.deepEqual(validateCutoverConvergenceReceipt(red, { preparation }), red);
  const padded = { ...red, mismatch_fields: [...red.mismatch_fields, 'invented'] };
  expectCode(() => validateCutoverConvergenceReceipt(padded, { preparation }), 'CUTOVER_MISMATCH_FIELDS');

  const forgedArguments = convergenceFrom(preparation);
  forgedArguments.observed_coordinator_program_arguments[1] = '--experimental-vm-modules';
  forgedArguments.observed_coordinator_program_arguments_sha256 = digestCanonical(forgedArguments.observed_coordinator_program_arguments);
  expectCode(() => validateCutoverConvergenceReceipt(forgedArguments, { preparation }), 'CUTOVER_ARGUMENTS');
});

test('forward recovery appends to exact RED receipt and never reactivates legacy freshness', () => {
  const { preparation } = fixtures();
  const red = convergenceFrom(preparation, {
    observed_watchdog_service_loaded: false, state: 'RED_CUTOVER_RUNTIME_MISMATCH',
    mismatch_fields: ['observed_watchdog_service_loaded'], recovery_disposition: 'FORWARD_RECOVERY_REQUIRED',
  });
  validateCutoverConvergenceReceipt(red, { preparation });
  const recovered = convergenceFrom(preparation, {
    receipt_id: 'convergence-002', receipt_sequence: '2',
    previous_convergence_receipt_digest: deriveCutoverConvergenceReceiptDigest(red),
    recovery_disposition: 'FORWARD_RECOVERY_CONVERGED', observed_at_utc: '2026-08-30T17:02:00.000Z',
  });
  assert.deepEqual(validateCutoverConvergenceReceipt(recovered, { preparation, previousReceipt: red }), recovered);
  const rollback = { ...recovered, legacy_freshness_reactivated: true };
  expectCode(() => validateCutoverConvergenceReceipt(rollback, { preparation, previousReceipt: red }), 'CUTOVER_FORWARD_ONLY');
  expectCode(() => validateCutoverConvergenceReceipt(recovered, { preparation, previousReceipt: convergenceFrom(preparation) }), 'CUTOVER_CONVERGENCE_CHAIN');
});
