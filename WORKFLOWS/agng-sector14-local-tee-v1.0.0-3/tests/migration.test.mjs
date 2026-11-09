import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { digestCanonical } from '../src/canonical.mjs';

const migration = readFileSync(new URL('../migrations/004_sector14_hardware_attestation.sql', import.meta.url), 'utf8');
const hex = (value) => Number(value).toString(16).padStart(64, '0');
const canonicalFlatDigest = (value) => createHash('sha256')
  .update(`${JSON.stringify(Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))))}\n`)
  .digest('hex');

const v3Fixture = `
PRAGMA foreign_keys=ON;
CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY,name TEXT NOT NULL,applied_at TEXT NOT NULL);
CREATE TABLE epochs(epoch_id TEXT PRIMARY KEY,fence INTEGER NOT NULL UNIQUE,status TEXT NOT NULL,created_at TEXT NOT NULL,closed_at TEXT);
CREATE TABLE roots(root_id TEXT PRIMARY KEY,status TEXT NOT NULL,current_epoch_id TEXT REFERENCES epochs(epoch_id),challenge_nonce TEXT,challenge_issued_at TEXT,challenge_verified_at TEXT);
CREATE TABLE owner_requests(request_id TEXT PRIMARY KEY,request_type TEXT NOT NULL,subject_type TEXT NOT NULL,subject_id TEXT NOT NULL,requested_by TEXT NOT NULL,status TEXT NOT NULL,payload_json TEXT NOT NULL,payload_digest TEXT NOT NULL,created_at TEXT NOT NULL,decided_at TEXT);
CREATE TABLE owner_authorizations(authorization_id TEXT PRIMARY KEY,request_id TEXT NOT NULL REFERENCES owner_requests(request_id),decision TEXT NOT NULL,scope TEXT NOT NULL,reason TEXT,authorization_digest TEXT NOT NULL,authorization_payload_json TEXT NOT NULL,signature_b64 TEXT NOT NULL,key_id TEXT NOT NULL,created_at TEXT NOT NULL,expires_at TEXT);
CREATE TABLE ledger_events(seq INTEGER PRIMARY KEY AUTOINCREMENT,event_id TEXT NOT NULL UNIQUE,previous_hash TEXT NOT NULL,event_hash TEXT NOT NULL UNIQUE,occurred_at TEXT NOT NULL,actor TEXT NOT NULL,event_type TEXT NOT NULL,subject_type TEXT NOT NULL,subject_id TEXT NOT NULL,payload_json TEXT NOT NULL,payload_digest TEXT NOT NULL);
INSERT INTO schema_migrations VALUES(1,'initial_protocol_schema','2026-01-01T00:00:00.000Z');
INSERT INTO schema_migrations VALUES(2,'executable_truth_addendum','2026-01-01T00:00:00.000Z');
INSERT INTO schema_migrations VALUES(3,'owner_mobile_execution_bridge_v2','2026-01-01T00:00:00.000Z');
INSERT INTO epochs VALUES('epoch-1',1,'CURRENT','2026-01-01T00:00:00.000Z',NULL);
INSERT INTO roots VALUES('A0','UNATTESTED','epoch-1',NULL,NULL,NULL);
INSERT INTO roots VALUES('C0','UNATTESTED','epoch-1',NULL,NULL,NULL);
INSERT INTO roots VALUES('G0','UNATTESTED','epoch-1',NULL,NULL,NULL);
`;

function database({ withV3 = true, conflictingV4 = false, futureVersion = false, reservedObject = false, uppercaseReservedObject = false } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec(v3Fixture);
  if (!withV3) db.exec('DELETE FROM schema_migrations WHERE version=3');
  if (conflictingV4) db.exec("INSERT INTO schema_migrations VALUES(4,'hostile_v4','2026-01-01T00:00:00.000Z')");
  if (futureVersion) db.exec("INSERT INTO schema_migrations VALUES(5,'out_of_order_v5','2026-01-01T00:00:00.000Z')");
  if (reservedObject) db.exec('CREATE TABLE sector14_hostile(x INTEGER)');
  if (uppercaseReservedObject) db.exec('CREATE TABLE SECTOR14_HOSTILE(x INTEGER)');
  return db;
}

function rollbackAfterFailure(db, action) {
  assert.throws(action);
  try { db.exec('ROLLBACK'); } catch { /* guard may fail before an open transaction */ }
}

function replaceExistingRow(db, table, predicate, values = [], overrides = {}) {
  const row = db.prepare(`SELECT * FROM ${table} WHERE ${predicate}`).get(...values);
  assert.ok(row, `expected existing ${table} fixture row`);
  const columns = Object.keys(row);
  const next = { ...row, ...overrides };
  return db.prepare(`INSERT OR REPLACE INTO ${table}(${columns.join(',')}) VALUES(${columns.map(() => '?').join(',')})`)
    .run(...columns.map((column) => next[column]));
}

function ledger(db, {
  id, hash, actor, type, subjectType, subjectID, payloadDigest,
  occurredAt = '2026-01-01T00:00:00.000Z', previousHash = hex(0),
}) {
  const result = db.prepare(`INSERT INTO ledger_events(
    event_id,previous_hash,event_hash,occurred_at,actor,event_type,
    subject_type,subject_id,payload_json,payload_digest
  ) VALUES(?,?,?,?,?,?,?,?,?,?)`).run(
    id, previousHash, hash, occurredAt, actor, type,
    subjectType, subjectID, '{}', payloadDigest,
  );
  return { sequence: String(result.lastInsertRowid), hash, id };
}

function authorizeAndActivate(db, { grantExpiresAt = '2999-01-01T00:00:00.000Z' } = {}) {
  const facts = {
    bindingID: 'binding-1',
    bindingDigest: hex(101),
    policyDigest: hex(102),
    runtimeDigest: hex(103),
    candidateDigest: hex(104),
    keyFingerprint: hex(105),
    imageDigest: `sha256:${hex(106)}`,
    sector125Digest: hex(107),
    finalityKey: hex(108),
    finalityAdapterExecutableDigest: hex(113),
    finalityAdapterConfigurationDigest: hex(114),
    trustedHeight: '1',
    trustedHeaderHash: hex(400),
    trustedValidatorSetHash: hex(401),
    trustedAppHash: hex(402),
    lightClientConfigurationDigest: hex(403),
    coordinatorExecutableDigest: hex(115),
    finalActivationSchemaDigest: hex(116),
    g0ReceiptFingerprint: hex(117),
    g0WriterBindingDigest: hex(118),
    g0WriterIdentityDigest: hex(119),
    activationAuthorization: 'authorization-activation',
    activationAuthorizationDigest: hex(110),
    standingAuthorization: 'authorization-standing',
    standingAuthorizationDigest: hex(109),
    grantExpiresAt,
  };
  const bindingJSON = JSON.stringify({
    clock: {
      interval_seconds: 3600,
      allowed_lateness_seconds: 120,
    },
    chain: {
      sector12_5_binding_digest_sha256: facts.sector125Digest,
      finality_receipt_verification_key_fingerprint_sha256: facts.finalityKey,
      sector12_5_finality_adapter_executable_digest_sha256: facts.finalityAdapterExecutableDigest,
      sector12_5_finality_adapter_configuration_digest_sha256: facts.finalityAdapterConfigurationDigest,
      chain_id: 'aen-test-1',
      trusted_height: facts.trustedHeight,
      trusted_header_hash: facts.trustedHeaderHash,
      trusted_validator_set_hash: facts.trustedValidatorSetHash,
      trusted_app_hash: facts.trustedAppHash,
      light_client_configuration_digest_sha256: facts.lightClientConfigurationDigest,
    },
    components: {
      coordinator_executable_digest_sha256: facts.coordinatorExecutableDigest,
      final_activation_schema_digest_sha256: facts.finalActivationSchemaDigest,
    },
    aen: {
      g0_writer_identity_digest_sha256: facts.g0WriterIdentityDigest,
      g0_writer_binding_digest_sha256: facts.g0WriterBindingDigest,
      root_endpoints: [{
        root_id: 'MINI/G0',
        receipt_verification_algorithm: 'ED25519',
        receipt_verification_public_key_fingerprint_sha256: facts.g0ReceiptFingerprint,
      }],
    },
  });

  for (const request of [
    ['request-activation', 'SECTOR14_ACTIVATION_CANDIDATE', facts.bindingID, facts.candidateDigest],
    ['request-standing', 'SECTOR14_PUBLICATION_POLICY', facts.bindingID, facts.policyDigest],
  ]) {
    db.prepare(`INSERT INTO owner_requests VALUES(?,?,?,?,?,'APPROVED','{}',?,'2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z')`)
      .run(request[0], 'OWNER_DECISION', request[1], request[2], 'OWNER', request[3]);
  }
  db.prepare(`INSERT INTO owner_authorizations VALUES(?,?,'APPROVE',?,NULL,?,'{}','signature','owner-key','2026-01-01T00:00:00.000Z',?)`)
    .run(facts.activationAuthorization, 'request-activation', 'SECTOR14_LOCAL_TEE_ACTIVATION', facts.activationAuthorizationDigest, grantExpiresAt);
  db.prepare(`INSERT INTO owner_authorizations VALUES(?,?,'APPROVE',?,NULL,?,'{}','signature','owner-key','2026-01-01T00:00:00.000Z',?)`)
    .run(facts.standingAuthorization, 'request-standing', 'AEN_ATTESTATION_COMMITMENT_V1', facts.standingAuthorizationDigest, grantExpiresAt);

  db.prepare(`INSERT INTO sector14_host_bindings(
    binding_id,binding_digest,binding_json,host_id,host_role,
    public_key_spki_der_base64,public_key_spki_sha256,key_application_tag,
    keychain_access_group,key_accessibility,signer_provider,signer_assurance,
    native_attestor_digest,native_code_signature_digest,verifier_image_digest,
    policy_digest,runtime_binding_digest,activation_candidate_digest,state,created_at
  ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'CANDIDATE','2026-01-01T00:00:00.000Z')`).run(
    facts.bindingID, facts.bindingDigest, bindingJSON, 'mini-1', 'MINI_CANONICAL',
    'spki', facts.keyFingerprint, 'org.agng.sector14.aen-attestation.p256.v1',
    'observed.default.group', 'kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly',
    'APPLE_SECURE_ENCLAVE', 'NON_EXPORTABLE_P256_KEY_OPERATION', hex(111), hex(112),
    facts.imageDigest, facts.policyDigest, facts.runtimeDigest, facts.candidateDigest,
  );

  const approvals = {};
  for (const [index, root] of ['A0', 'C0', 'G0'].entries()) {
    const eventID = `event-approval-${root}`;
    const eventHash = hex(120 + index);
    const approvalDigest = hex(130 + index);
    ledger(db, {
      id: eventID, hash: eventHash, actor: `MINI/${root}`,
      type: 'SECTOR14_ACTIVATION_APPROVED', subjectType: 'SECTOR14_ACTIVATION_CANDIDATE',
      subjectID: facts.candidateDigest, payloadDigest: approvalDigest,
    });
    db.prepare(`INSERT INTO sector14_root_activation_approvals VALUES(?,?,?,?,?,'APPROVE',?,?,?,'2026-01-01T00:00:00.000Z')`)
      .run(approvalDigest, facts.bindingID, facts.bindingDigest, facts.candidateDigest, root, eventID, eventHash, '{}');
    approvals[root] = approvalDigest;
  }

  facts.enforcementAdmissionDigest = hex(140);
  db.prepare(`INSERT INTO sector14_enforcement_admissions(
    enforcement_admission_digest,binding_id,binding_digest,runtime_binding_digest,
    policy_digest,activation_candidate_digest,owner_activation_authorization_id,
    standing_publication_authorization_id,standing_publication_authorization_digest,
    a0_approval_digest,c0_approval_digest,g0_approval_digest,
    enrollment_canary_signed_request_digest,enrollment_canary_signature_digest,
    admission_json,created_at
  ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'2026-01-01T00:00:00.000Z')`).run(
    facts.enforcementAdmissionDigest, facts.bindingID, facts.bindingDigest, facts.runtimeDigest,
    facts.policyDigest, facts.candidateDigest, facts.activationAuthorization,
    facts.standingAuthorization, facts.standingAuthorizationDigest,
    approvals.A0, approvals.C0, approvals.G0, hex(141), hex(142), '{}',
  );

  facts.cutoverPreparationDigest = hex(145);
  facts.preparedRuntimePath = '/opt/agng/sector14/runtime-enforced.json';
  facts.preparedRuntimeFileDigest = hex(146);
  facts.nodeRuntimePath = '/opt/agng/sector14/bin/node';
  facts.nodeRuntimeDigest = hex(147);
  facts.nodeRequirementDigest = hex(148);
  facts.coordinatorCliPath = '/opt/agng/sector14/src/cli.mjs';
  facts.coordinatorCliDigest = hex(149);
  facts.coordinatorAdapterPath = '/opt/agng/sector14/adapters/coordinator.mjs';
  facts.coordinatorAdapterDigest = hex(150);
  facts.watchdogAdapterPath = '/opt/agng/sector14/adapters/watchdog.mjs';
  facts.watchdogAdapterDigest = hex(151);
  facts.coordinatorPlistPath = '/Library/LaunchAgents/com.agng.sector14.coordinator.plist';
  facts.coordinatorPlistDigest = hex(152);
  facts.watchdogPlistPath = '/Library/LaunchAgents/com.agng.sector14.watchdog.plist';
  facts.watchdogPlistDigest = hex(153);
  facts.coordinatorArgumentsDigest = hex(154);
  facts.watchdogArgumentsDigest = hex(155);
  facts.freshnessEvaluatorDigest = hex(156);
  facts.policyPath = '/opt/agng/sector14/policy.active.json';
  facts.coordinatorArguments = [facts.nodeRuntimePath, '--disallow-code-generation-from-strings',
    facts.coordinatorCliPath, 'coordinator', '--config', facts.policyPath, '--runtime', facts.preparedRuntimePath];
  facts.watchdogArguments = [facts.nodeRuntimePath, '--disallow-code-generation-from-strings',
    facts.coordinatorCliPath, 'watchdog', '--config', facts.policyPath, '--runtime', facts.preparedRuntimePath,
    '--notify-only'];
  facts.preparationID = 'sector14-cutover-preparation-1';
  facts.preparationCreatedAt = '2026-01-01T00:00:00.000Z';
  const preparationJSON = {
    schema: 'agng.sector14.cutover-preparation.v1',
    state: 'PREPARED',
    preparation_id: facts.preparationID,
    created_at_utc: facts.preparationCreatedAt,
    enforcement_admission_digest: facts.enforcementAdmissionDigest,
    binding_id: facts.bindingID,
    binding_digest: facts.bindingDigest,
    policy_digest: facts.policyDigest,
    runtime_binding_digest: facts.runtimeDigest,
    runtime_config_path: facts.preparedRuntimePath,
    runtime_config_file_sha256: facts.preparedRuntimeFileDigest,
    node_runtime_executable_path: facts.nodeRuntimePath,
    node_runtime_executable_sha256: facts.nodeRuntimeDigest,
    node_runtime_code_requirement_sha256: facts.nodeRequirementDigest,
    coordinator_cli_path: facts.coordinatorCliPath,
    coordinator_cli_sha256: facts.coordinatorCliDigest,
    coordinator_adapter_module_path: facts.coordinatorAdapterPath,
    coordinator_adapter_module_sha256: facts.coordinatorAdapterDigest,
    watchdog_adapter_module_path: facts.watchdogAdapterPath,
    watchdog_adapter_module_sha256: facts.watchdogAdapterDigest,
    coordinator_launchd_plist_path: facts.coordinatorPlistPath,
    coordinator_launchd_plist_sha256: facts.coordinatorPlistDigest,
    watchdog_launchd_plist_path: facts.watchdogPlistPath,
    watchdog_launchd_plist_sha256: facts.watchdogPlistDigest,
    coordinator_program_arguments: facts.coordinatorArguments,
    coordinator_program_arguments_sha256: facts.coordinatorArgumentsDigest,
    watchdog_program_arguments: facts.watchdogArguments,
    watchdog_program_arguments_sha256: facts.watchdogArgumentsDigest,
    verifier_image_digest: facts.imageDigest,
    freshness_evaluator_sha256: facts.freshnessEvaluatorDigest,
    g0_writer_identity_digest: facts.g0WriterIdentityDigest,
    g0_writer_binding_digest: facts.g0WriterBindingDigest,
    g0_authority: 'MINI/G0',
    aen_predecessor: { epoch_id: 'epoch-1', fence: '1', event_head_sequence: '0', event_head_digest: hex(0) },
    files_fsynced: true,
    prepared_artifacts_immutable: true,
    recovery_mode: 'FORWARD_ONLY_NO_LEGACY_FALLBACK',
    legacy_freshness_reactivation_forbidden: true,
    coordinator_label: 'com.agng.sector14.coordinator',
    watchdog_label: 'com.agng.sector14.watchdog',
  };
  const preparationEventHash = hex(157);
  ledger(db, {
    id: 'event-cutover-prepared', hash: preparationEventHash, actor: 'MINI/G0',
    type: 'SECTOR14_CUTOVER_PREPARED', subjectType: 'SECTOR14_CUTOVER_PREPARATION',
    subjectID: facts.cutoverPreparationDigest, payloadDigest: facts.cutoverPreparationDigest,
  });
  db.prepare(`INSERT INTO sector14_cutover_preparations(
    preparation_digest,preparation_id,enforcement_admission_digest,binding_id,binding_digest,
    policy_digest,runtime_binding_digest,runtime_config_path,runtime_config_file_sha256,
    node_runtime_executable_path,node_runtime_executable_sha256,node_runtime_code_requirement_sha256,
    coordinator_cli_path,coordinator_cli_sha256,coordinator_adapter_module_path,
    coordinator_adapter_module_sha256,watchdog_adapter_module_path,
    watchdog_adapter_module_sha256,coordinator_launchd_plist_path,
    coordinator_launchd_plist_sha256,watchdog_launchd_plist_path,
    watchdog_launchd_plist_sha256,coordinator_program_arguments_json,
    coordinator_program_arguments_sha256,watchdog_program_arguments_json,
    watchdog_program_arguments_sha256,verifier_image_digest,freshness_evaluator_sha256,
    g0_writer_identity_digest,g0_writer_binding_digest,g0_authority,
    aen_predecessor_epoch_id,aen_predecessor_fence,aen_predecessor_event_head_sequence,
    aen_predecessor_event_head_digest,files_fsynced,prepared_artifacts_immutable,
    recovery_mode,legacy_freshness_reactivation_forbidden,
    coordinator_label,watchdog_label,state,preparation_ledger_event_id,
    preparation_ledger_event_hash,preparation_json,created_at_utc
  ) VALUES(
    ?,?,?,?,?,?,?,?,?,?,
    ?,?,?,?,?,?,?,?,?,?,
    ?,?,?,?,?,?,?,?,?,?,
    'MINI/G0','epoch-1','1','0',?,1,1,'FORWARD_ONLY_NO_LEGACY_FALLBACK',1,
    'com.agng.sector14.coordinator','com.agng.sector14.watchdog','PREPARED',
    'event-cutover-prepared',?,?,?
  )`).run(
    facts.cutoverPreparationDigest, facts.preparationID, facts.enforcementAdmissionDigest,
    facts.bindingID, facts.bindingDigest, facts.policyDigest, facts.runtimeDigest, facts.preparedRuntimePath,
    facts.preparedRuntimeFileDigest, facts.nodeRuntimePath, facts.nodeRuntimeDigest,
    facts.nodeRequirementDigest, facts.coordinatorCliPath, facts.coordinatorCliDigest,
    facts.coordinatorAdapterPath, facts.coordinatorAdapterDigest, facts.watchdogAdapterPath,
    facts.watchdogAdapterDigest, facts.coordinatorPlistPath, facts.coordinatorPlistDigest,
    facts.watchdogPlistPath, facts.watchdogPlistDigest, JSON.stringify(facts.coordinatorArguments),
    facts.coordinatorArgumentsDigest, JSON.stringify(facts.watchdogArguments), facts.watchdogArgumentsDigest,
    facts.imageDigest, facts.freshnessEvaluatorDigest, facts.g0WriterIdentityDigest,
    facts.g0WriterBindingDigest, hex(0), preparationEventHash, JSON.stringify(preparationJSON),
    facts.preparationCreatedAt,
  );

  const activationEventID = 'event-host-activation';
  const activationEventHash = hex(143);
  ledger(db, {
    id: activationEventID, hash: activationEventHash, actor: 'MINI/G0',
    type: 'SECTOR14_HOST_BINDING_ACTIVATED', subjectType: 'SECTOR14_HOST_BINDING',
    subjectID: facts.bindingID, payloadDigest: facts.enforcementAdmissionDigest,
  });
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(`UPDATE sector14_host_bindings SET
      state='CURRENT',owner_authorization_id=?,standing_publication_authorization_id=?,
      standing_publication_authorization_digest=?,enforcement_admission_digest=?,
      activation_ledger_event_id=?,activation_ledger_event_hash=?,activated_at=?
      WHERE binding_id=?`).run(
      facts.activationAuthorization, facts.standingAuthorization, facts.standingAuthorizationDigest,
      facts.enforcementAdmissionDigest, activationEventID, activationEventHash,
      '2026-01-01T00:00:00.000Z', facts.bindingID,
    );
    // Each snapshot-relevant control transition consumes its own current
    // ledger head.  Host activation must precede the distinct protocol event.
    const enforcementEventID = 'event-protocol-enforcement';
    const enforcementEventHash = hex(144);
    ledger(db, {
      id: enforcementEventID, hash: enforcementEventHash, actor: 'MINI/G0',
      type: 'SECTOR14_PROTOCOL_ENFORCED', subjectType: 'SECTOR14_ACTIVATION_CANDIDATE',
      subjectID: facts.candidateDigest, payloadDigest: facts.candidateDigest,
    });
    db.prepare(`UPDATE sector14_protocol_control SET
      mode='ENFORCED',legacy_nonce_enabled=0,single_writer_id='MINI/G0:test-writer',
      policy_digest=?,cutover_digest=?,owner_authorization_id=?,cutover_ledger_event_id=?,
      cutover_ledger_event_hash=?,prepared_cutover_digest=?,prepared_runtime_binding_digest=?,
      prepared_runtime_config_path=?,runtime_convergence_state='PENDING_POSTCOMMIT',
      convergence_receipt_digest=NULL,activated_at=?,updated_at=? WHERE singleton_id=1`).run(
      facts.policyDigest, facts.candidateDigest, facts.activationAuthorization,
      enforcementEventID, enforcementEventHash, facts.cutoverPreparationDigest,
      facts.runtimeDigest, facts.preparedRuntimePath,
      '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z',
    );
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  assert.equal(
    db.prepare('SELECT runtime_convergence_state FROM sector14_protocol_control').get().runtime_convergence_state,
    'PENDING_POSTCOMMIT',
  );
  assert.throws(() => db.prepare(`UPDATE sector14_protocol_control SET
    runtime_convergence_state='CONVERGED',convergence_receipt_digest=?,updated_at='x'
    WHERE singleton_id=1`).run(hex(998)), /CONVERGENCE_RECEIPT_REQUIRED/);
  assert.throws(() => db.prepare(`INSERT INTO sector14_attestation_slots(
    slot_id,root_id,slot_directive_digest,slot_directive_admission_receipt_digest,
    slot_execution_binding_receipt_digest,slot_execution_provenance_evidence_digest,
    epoch_id,aen_fence,aen_event_head_sequence,aen_event_head_digest,
    binding_id,host_binding_digest,runtime_binding_digest,boot_session_id,sequence,
    deadline_monotonic_ns,challenge_nonce,previous_continuity_kind,
    previous_continuity_digest,state,created_at
  ) VALUES('hourly:blocked-before-convergence','A0',?,?,?,?,'epoch-1','1','1',?,?,?, ?,
    'boot-session-1','777','999',?,'GENESIS','GENESIS','DUE','2026-01-01T00:00:00.000Z')`).run(
    hex(993), hex(994), hex(995), hex(996), hex(997), facts.bindingID,
    facts.bindingDigest, facts.runtimeDigest, hex(992),
  ), /CURRENT_OWNER_AUTHORITY/);

  function appendConvergence(state, { mismatched = false } = {}) {
    const suffix = state === 'CONVERGED' ? 'converged' : 'mismatch';
    const receiptDigest = state === 'CONVERGED' ? hex(158) : hex(159);
    const eventHash = state === 'CONVERGED' ? hex(160) : hex(161);
    const receiptID = `sector14-cutover-convergence-${suffix}-1`;
    const observedAtUtc = state === 'CONVERGED'
      ? '2026-01-01T00:00:02.000Z'
      : '2026-01-01T00:00:01.000Z';
    const mismatchFields = mismatched ? ['observed_runtime_config_file_sha256'] : [];
    const recoveryDisposition = state === 'CONVERGED'
      ? 'FORWARD_RECOVERY_CONVERGED'
      : 'FORWARD_RECOVERY_REQUIRED';
    const observed = {
      observed_runtime_binding_digest: facts.runtimeDigest,
      observed_runtime_config_path: facts.preparedRuntimePath,
      observed_runtime_config_file_sha256: mismatched ? hex(999) : facts.preparedRuntimeFileDigest,
      observed_node_runtime_executable_path: facts.nodeRuntimePath,
      observed_node_runtime_executable_sha256: facts.nodeRuntimeDigest,
      observed_node_runtime_code_requirement_sha256: facts.nodeRequirementDigest,
      observed_coordinator_cli_path: facts.coordinatorCliPath,
      observed_coordinator_cli_sha256: facts.coordinatorCliDigest,
      observed_coordinator_adapter_module_path: facts.coordinatorAdapterPath,
      observed_coordinator_adapter_module_sha256: facts.coordinatorAdapterDigest,
      observed_watchdog_adapter_module_path: facts.watchdogAdapterPath,
      observed_watchdog_adapter_module_sha256: facts.watchdogAdapterDigest,
      observed_coordinator_launchd_plist_path: facts.coordinatorPlistPath,
      observed_coordinator_launchd_plist_sha256: facts.coordinatorPlistDigest,
      observed_watchdog_launchd_plist_path: facts.watchdogPlistPath,
      observed_watchdog_launchd_plist_sha256: facts.watchdogPlistDigest,
      observed_coordinator_program_arguments: facts.coordinatorArguments,
      observed_coordinator_program_arguments_sha256: facts.coordinatorArgumentsDigest,
      observed_watchdog_program_arguments: facts.watchdogArguments,
      observed_watchdog_program_arguments_sha256: facts.watchdogArgumentsDigest,
      observed_verifier_image_digest: facts.imageDigest,
      observed_freshness_evaluator_sha256: facts.freshnessEvaluatorDigest,
      observed_g0_writer_binding_digest: facts.g0WriterBindingDigest,
      observed_coordinator_label: 'com.agng.sector14.coordinator',
      observed_watchdog_label: 'com.agng.sector14.watchdog',
      observed_coordinator_service_loaded: true,
      observed_watchdog_service_loaded: true,
    };
    const receipt = {
      schema: 'agng.sector14.cutover-convergence-receipt.v1',
      receipt_id: receiptID,
      preparation_digest: facts.cutoverPreparationDigest,
      receipt_sequence: state === 'CONVERGED' ? '2' : '1',
      previous_convergence_receipt_digest: state === 'CONVERGED' ? facts.mismatchReceiptDigest : 'GENESIS',
      observed_at_utc: observedAtUtc,
      ...observed,
      state,
      mismatch_fields: mismatchFields,
      recovery_disposition: recoveryDisposition,
      append_only: true,
      legacy_freshness_reactivated: false,
    };
    const eventID = `event-cutover-${suffix}`;
    ledger(db, {
      id: eventID, hash: eventHash, actor: 'MINI/G0',
      type: state === 'CONVERGED' ? 'SECTOR14_CUTOVER_RUNTIME_CONVERGED' : 'SECTOR14_CUTOVER_RUNTIME_MISMATCH',
      subjectType: 'SECTOR14_CUTOVER_PREPARATION', subjectID: facts.cutoverPreparationDigest,
      payloadDigest: receiptDigest,
    });
    db.prepare(`INSERT INTO sector14_cutover_convergence_receipts(
      receipt_digest,receipt_id,preparation_digest,receipt_sequence,
      previous_convergence_receipt_digest,observed_at_utc,observed_runtime_binding_digest,
      observed_runtime_config_path,observed_runtime_config_file_sha256,
      observed_node_runtime_executable_path,observed_node_runtime_executable_sha256,
      observed_node_runtime_code_requirement_sha256,observed_coordinator_cli_path,
      observed_coordinator_cli_sha256,observed_coordinator_adapter_module_path,
      observed_coordinator_adapter_module_sha256,observed_watchdog_adapter_module_path,
      observed_watchdog_adapter_module_sha256,observed_coordinator_launchd_plist_path,
      observed_coordinator_launchd_plist_sha256,observed_watchdog_launchd_plist_path,
      observed_watchdog_launchd_plist_sha256,observed_coordinator_program_arguments_json,
      observed_coordinator_program_arguments_sha256,observed_watchdog_program_arguments_json,
      observed_watchdog_program_arguments_sha256,observed_verifier_image_digest,
      observed_freshness_evaluator_sha256,observed_g0_writer_binding_digest,
      observed_coordinator_label,observed_watchdog_label,
      observed_coordinator_service_loaded,observed_watchdog_service_loaded,state,
      mismatch_fields_json,recovery_disposition,append_only,legacy_freshness_reactivated,
      ledger_event_id,ledger_event_hash,receipt_json,created_at
    ) VALUES(
      ?,?,?,?,?,?,?,?,?,?,
      ?,?,?,?,?,?,?,?,?,?,
      ?,?,?,?,?,?,?,?,?,?,
      ?,?,?,?,?,?,?,?,?,?,
      ?,?
    )`).run(
      receiptDigest, receiptID, facts.cutoverPreparationDigest, receipt.receipt_sequence,
      receipt.previous_convergence_receipt_digest, observedAtUtc,
      facts.runtimeDigest, facts.preparedRuntimePath,
      observed.observed_runtime_config_file_sha256, facts.nodeRuntimePath,
      facts.nodeRuntimeDigest, facts.nodeRequirementDigest, facts.coordinatorCliPath,
      facts.coordinatorCliDigest, facts.coordinatorAdapterPath, facts.coordinatorAdapterDigest,
      facts.watchdogAdapterPath, facts.watchdogAdapterDigest, facts.coordinatorPlistPath,
      facts.coordinatorPlistDigest, facts.watchdogPlistPath, facts.watchdogPlistDigest,
      JSON.stringify(facts.coordinatorArguments), facts.coordinatorArgumentsDigest,
      JSON.stringify(facts.watchdogArguments), facts.watchdogArgumentsDigest,
      facts.imageDigest, facts.freshnessEvaluatorDigest, facts.g0WriterBindingDigest,
      'com.agng.sector14.coordinator', 'com.agng.sector14.watchdog', 1, 1, state,
      JSON.stringify(mismatchFields), recoveryDisposition, 1, 0,
      eventID, eventHash, JSON.stringify(receipt), observedAtUtc,
    );
    db.prepare(`UPDATE sector14_protocol_control SET runtime_convergence_state=?,
      convergence_receipt_digest=?,updated_at='2026-01-01T00:00:00.000Z'
      WHERE singleton_id=1`).run(state, receiptDigest);
    return receiptDigest;
  }

  facts.mismatchReceiptDigest = appendConvergence('RED_CUTOVER_RUNTIME_MISMATCH', { mismatched: true });
  assert.equal(db.prepare('SELECT runtime_convergence_state FROM sector14_protocol_control').get().runtime_convergence_state, 'RED_CUTOVER_RUNTIME_MISMATCH');
  facts.convergenceReceiptDigest = appendConvergence('CONVERGED');

  facts.activationStateEventDigest = hex(162);
  facts.standingStateEventDigest = hex(163);
  for (const [name, authorizationID, authorizationDigest, scope, stateDigest, eventHash] of [
    ['activation', facts.activationAuthorization, facts.activationAuthorizationDigest,
      'SECTOR14_LOCAL_TEE_ACTIVATION', facts.activationStateEventDigest, hex(164)],
    ['standing', facts.standingAuthorization, facts.standingAuthorizationDigest,
      'AEN_ATTESTATION_COMMITMENT_V1', facts.standingStateEventDigest, hex(165)],
  ]) {
    const stateEvent = {
      schema: 'agng.sector14.authorization-state-event.v1',
      binding_id: facts.bindingID,
      authorization_id: authorizationID,
      authorization_digest: authorizationDigest,
      authorization_scope: scope,
      state_sequence: '1',
      previous_state_event_digest: 'GENESIS',
      authorization_state: 'ACTIVE',
      revocation_directive_digest: null,
    };
    const eventID = `event-authorization-state-${name}`;
    ledger(db, {
      id: eventID, hash: eventHash, actor: 'MINI/G0',
      type: 'SECTOR14_AUTHORIZATION_STATE_ADMITTED', subjectType: 'SECTOR14_AUTHORIZATION_STATE',
      subjectID: authorizationID, payloadDigest: stateDigest,
    });
    db.prepare(`INSERT INTO sector14_authorization_state_events(
      state_event_digest,binding_id,authorization_id,authorization_digest,
      authorization_scope,state_sequence,previous_state_event_digest,authorization_state,
      revocation_directive_digest,ledger_event_id,ledger_event_hash,state_event_json,created_at
    ) VALUES(?,?,?,?,?,'1','GENESIS','ACTIVE',NULL,?,?,?,'2026-01-01T00:00:00.000Z')`).run(
      stateDigest, facts.bindingID, authorizationID, authorizationDigest, scope,
      eventID, eventHash, JSON.stringify(stateEvent),
    );
  }

  const anchor = {
    schema: 'agng.sector14.adopted-predecessor-finality-anchor.v1',
    host_binding_digest: facts.bindingDigest,
    enforcement_admission_record_digest: facts.enforcementAdmissionDigest,
    chain_id: 'aen-test-1',
    trusted_height: facts.trustedHeight,
    trusted_header_hash: facts.trustedHeaderHash,
    trusted_validator_set_hash: facts.trustedValidatorSetHash,
    trusted_app_hash: facts.trustedAppHash,
    light_client_configuration_digest: facts.lightClientConfigurationDigest,
    sector12_5_binding_digest: facts.sector125Digest,
    sector12_5_finality_adapter_executable_digest: facts.finalityAdapterExecutableDigest,
    sector12_5_finality_adapter_configuration_digest: facts.finalityAdapterConfigurationDigest,
    finality_receipt_verification_key_fingerprint: facts.finalityKey,
  };
  facts.adoptedAnchor = anchor;
  facts.adoptedAnchorDigest = digestCanonical(anchor);
  const anchorValidation = {
    schema: 'agng.sector14.predecessor-anchor-validation-admission.v1',
    state: 'ADOPTED_PREDECESSOR_ANCHOR_CRYPTOGRAPHICALLY_VALIDATED',
    anchor_digest: facts.adoptedAnchorDigest,
    host_binding_digest: facts.bindingDigest,
    enforcement_admission_record_digest: facts.enforcementAdmissionDigest,
    chain_id: anchor.chain_id,
    trusted_height: anchor.trusted_height,
    trusted_header_hash: anchor.trusted_header_hash,
    trusted_validator_set_hash: anchor.trusted_validator_set_hash,
    trusted_app_hash: anchor.trusted_app_hash,
    light_client_configuration_digest: anchor.light_client_configuration_digest,
    sector12_5_binding_digest: anchor.sector12_5_binding_digest,
    finality_adapter_executable_digest: facts.finalityAdapterExecutableDigest,
    finality_adapter_configuration_digest: facts.finalityAdapterConfigurationDigest,
    verification_key_fingerprint: facts.finalityKey,
  };
  facts.anchorValidationAdmission = anchorValidation;
  facts.anchorValidationAdmissionDigest = digestCanonical(anchorValidation);
  const anchorValidationEventID = 'event-predecessor-anchor-validated';
  const anchorValidationEventHash = digestCanonical({ anchorValidationEventID, digest: facts.anchorValidationAdmissionDigest });
  ledger(db, {
    id: anchorValidationEventID, hash: anchorValidationEventHash, actor: 'MINI/G0',
    type: 'SECTOR14_PREDECESSOR_FINALITY_ANCHOR_VALIDATED',
    subjectType: 'SECTOR14_PREDECESSOR_FINALITY_ANCHOR',
    subjectID: facts.adoptedAnchorDigest, payloadDigest: facts.anchorValidationAdmissionDigest,
  });
  db.prepare(`INSERT INTO sector14_predecessor_anchor_validation_admissions(
    validation_admission_digest,anchor_digest,binding_id,host_binding_digest,
    enforcement_admission_record_digest,chain_id,trusted_height,trusted_header_hash,
    trusted_validator_set_hash,trusted_app_hash,light_client_configuration_digest,
    sector12_5_binding_digest,finality_adapter_executable_digest,
    finality_adapter_configuration_digest,verification_key_fingerprint,state,
    ledger_event_id,ledger_event_hash,validation_json,created_at
  ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,
    'ADOPTED_PREDECESSOR_ANCHOR_CRYPTOGRAPHICALLY_VALIDATED',?,?,?,'2026-01-01T00:00:00.000Z')`).run(
    facts.anchorValidationAdmissionDigest, facts.adoptedAnchorDigest, facts.bindingID,
    facts.bindingDigest, facts.enforcementAdmissionDigest, anchor.chain_id,
    anchor.trusted_height, anchor.trusted_header_hash, anchor.trusted_validator_set_hash,
    anchor.trusted_app_hash, anchor.light_client_configuration_digest,
    anchor.sector12_5_binding_digest, facts.finalityAdapterExecutableDigest,
    facts.finalityAdapterConfigurationDigest, facts.finalityKey,
    anchorValidationEventID, anchorValidationEventHash, JSON.stringify(anchorValidation),
  );
  const anchorAdoption = {
    schema: 'agng.sector14.predecessor-anchor-adoption.v1',
    state: 'ADOPTED_PREDECESSOR_ANCHOR_CURRENT',
    anchor_digest: facts.adoptedAnchorDigest,
    validation_admission_digest: facts.anchorValidationAdmissionDigest,
    binding_id: facts.bindingID,
    host_binding_digest: facts.bindingDigest,
    enforcement_admission_record_digest: facts.enforcementAdmissionDigest,
  };
  facts.anchorAdoption = anchorAdoption;
  facts.anchorAdoptionDigest = digestCanonical(anchorAdoption);
  const anchorAdoptionEventID = 'event-predecessor-anchor-adopted';
  const anchorAdoptionEventHash = digestCanonical({ anchorAdoptionEventID, digest: facts.anchorAdoptionDigest });
  ledger(db, {
    id: anchorAdoptionEventID, hash: anchorAdoptionEventHash, actor: 'MINI/G0',
    type: 'SECTOR14_PREDECESSOR_FINALITY_ANCHOR_ADOPTED',
    subjectType: 'SECTOR14_PREDECESSOR_FINALITY_ANCHOR',
    subjectID: facts.adoptedAnchorDigest, payloadDigest: facts.anchorAdoptionDigest,
  });
  db.prepare(`INSERT INTO sector14_predecessor_anchor_adoptions(
    adoption_digest,anchor_digest,validation_admission_digest,binding_id,
    host_binding_digest,enforcement_admission_record_digest,ledger_event_id,
    ledger_event_hash,adoption_json,created_at
  ) VALUES(?,?,?,?,?,?,?,?,?,'2026-01-01T00:00:00.000Z')`).run(
    facts.anchorAdoptionDigest, facts.adoptedAnchorDigest,
    facts.anchorValidationAdmissionDigest, facts.bindingID, facts.bindingDigest,
    facts.enforcementAdmissionDigest, anchorAdoptionEventID, anchorAdoptionEventHash,
    JSON.stringify(anchorAdoption),
  );
  db.prepare(`INSERT INTO sector14_adopted_predecessor_finality_anchors(
    anchor_digest,binding_id,host_binding_digest,enforcement_admission_record_digest,
    chain_id,trusted_height,trusted_header_hash,trusted_validator_set_hash,trusted_app_hash,
    light_client_configuration_digest,sector12_5_binding_digest,
    finality_adapter_executable_digest,finality_adapter_configuration_digest,
    verification_key_fingerprint,predecessor_anchor_validation_admission_digest,
    predecessor_anchor_adoption_event_digest,ledger_event_id,ledger_event_hash,anchor_json,created_at
  ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'2026-01-01T00:00:00.000Z')`).run(
    facts.adoptedAnchorDigest, facts.bindingID, facts.bindingDigest,
    facts.enforcementAdmissionDigest, anchor.chain_id, anchor.trusted_height,
    anchor.trusted_header_hash, anchor.trusted_validator_set_hash, anchor.trusted_app_hash,
    anchor.light_client_configuration_digest, anchor.sector12_5_binding_digest,
    facts.finalityAdapterExecutableDigest, facts.finalityAdapterConfigurationDigest,
    facts.finalityKey, facts.anchorValidationAdmissionDigest, facts.anchorAdoptionDigest,
    anchorAdoptionEventID, anchorAdoptionEventHash, JSON.stringify(anchor),
  );
  return facts;
}

function admitAuthorizationStatus(db, facts, {
  purpose, effectSubjectType, effectSubjectDigest, checkedMonotonic,
  checkedUtc = '2026-01-01T00:00:00.000Z', bootSessionID = 'boot-session-1',
  headSequence, headDigest, suffix, authorizationState = 'AUTHORIZATIONS_ACTIVE',
  activationProjection, standingProjection, localPreviousHash,
}) {
  const active = (authorizationID, authorizationDigest, scope, stateEventDigest) => ({
    authorization_id: authorizationID,
    authorization_digest: authorizationDigest,
    scope,
    expires_at_utc: facts.grantExpiresAt,
    state_event_sequence: '1',
    state_event_digest: stateEventDigest,
    state_event_state: 'ACTIVE',
    revocation_directive_digest: null,
    status: 'ACTIVE',
  });
  const payload = {
    protocol: 'AGNG-SECTOR14-AUTHORIZATION-STATUS/1.0',
    purpose,
    state: authorizationState,
    binding_id: facts.bindingID,
    host_binding_digest: facts.bindingDigest,
    policy_digest: facts.policyDigest,
    runtime_binding_digest: facts.runtimeDigest,
    enforcement_admission_record_digest: facts.enforcementAdmissionDigest,
    effect_subject_type: effectSubjectType,
    effect_subject_digest: effectSubjectDigest,
    checked_at_utc: checkedUtc,
    checked_boot_session_id: bootSessionID,
    checked_monotonic_ns: String(checkedMonotonic),
    max_age_ns: '300000000000',
    current_aen_event_head_sequence: String(headSequence),
    current_aen_event_head_digest: headDigest,
    g0_writer_binding_digest: facts.g0WriterBindingDigest,
    activation: activationProjection ?? active(
      facts.activationAuthorization, facts.activationAuthorizationDigest,
      'SECTOR14_LOCAL_TEE_ACTIVATION', facts.activationStateEventDigest,
    ),
    standing: standingProjection ?? active(
      facts.standingAuthorization, facts.standingAuthorizationDigest,
      'AEN_ATTESTATION_COMMITMENT_V1', facts.standingStateEventDigest,
    ),
  };
  const wrapper = {
    schema: 'agng.sector14.authorization-status-receipt.v1',
    payload,
    signer: {
      algorithm: 'ED25519', public_key_pem_base64: 'VEVTVA==',
      public_key_fingerprint_sha256: facts.g0ReceiptFingerprint,
    },
    signature: {
      state: 'SIGNED', canonicalization: 'AGNG_SORTED_JSON_UTF8_LF_V1',
      signed_payload_digest: digestCanonical(payload), value_base64: 'c2lnbmF0dXJl',
    },
  };
  const receiptDigest = digestCanonical(wrapper);
  const eventID = `event-auth-status-${suffix}`;
  const eventHash = hex(3000 + Number(suffix));
  const localHead = db.prepare(
    'SELECT event_hash FROM ledger_events ORDER BY seq DESC LIMIT 1',
  ).get();
  ledger(db, {
    id: eventID, hash: eventHash, actor: 'MINI/G0',
    type: 'SECTOR14_AUTHORIZATION_STATUS_ADMITTED', subjectType: 'SECTOR14_AUTHORIZATION_STATUS',
    subjectID: effectSubjectDigest, payloadDigest: receiptDigest,
    previousHash: localPreviousHash ?? localHead?.event_hash ?? hex(0),
  });
  db.prepare(`INSERT INTO sector14_authorization_status_receipts(
    receipt_digest,purpose,authorization_state,binding_id,host_binding_digest,policy_digest,runtime_binding_digest,
    enforcement_admission_record_digest,effect_subject_type,effect_subject_digest,checked_at_utc,
    checked_boot_session_id,checked_monotonic_ns,current_aen_event_head_sequence,
    current_aen_event_head_digest,g0_writer_binding_digest,activation_authorization_id,
    activation_state_event_digest,standing_authorization_id,standing_state_event_digest,
    ledger_event_id,ledger_event_hash,receipt_json,created_at
  ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?, '2026-01-01T00:00:00.000Z')`).run(
    receiptDigest, purpose, payload.state, facts.bindingID, facts.bindingDigest, facts.policyDigest,
    facts.runtimeDigest, facts.enforcementAdmissionDigest, effectSubjectType, effectSubjectDigest,
    checkedUtc, bootSessionID, String(checkedMonotonic), String(headSequence), headDigest,
    facts.g0WriterBindingDigest, payload.activation.authorization_id,
    payload.activation.state_event_digest, payload.standing.authorization_id,
    payload.standing.state_event_digest, eventID, eventHash,
    JSON.stringify(wrapper),
  );
  return { receiptDigest, wrapper, payload, eventID, eventHash };
}

function revokeAuthorization(db, facts, {
  authorizationID = facts.standingAuthorization,
  authorizationDigest = facts.standingAuthorizationDigest,
  authorizationScope = 'AEN_ATTESTATION_COMMITMENT_V1',
  previousStateEventDigest = facts.standingStateEventDigest,
  suffix = 1,
}) {
  const ownerRequestDigest = hex(7000 + suffix);
  const requestID = `request-sector14-revocation-${suffix}`;
  const revocationAuthorizationID = `authorization-sector14-revocation-${suffix}`;
  const revocationAuthorizationDigest = hex(7100 + suffix);
  db.prepare(`INSERT INTO owner_requests VALUES(?,?,?,?,?,'APPROVED','{}',?,
    '2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z')`).run(
    requestID, 'OWNER_DECISION', 'SECTOR14_AUTHORIZATION_REVOCATION', authorizationID,
    'OWNER', ownerRequestDigest,
  );
  db.prepare(`INSERT INTO owner_authorizations VALUES(?,?,'APPROVE',
    'SECTOR14_AUTHORIZATION_REVOCATION_V1',NULL,?,'{}','signature','owner-key',
    '2026-01-01T00:00:00.000Z','2999-01-01T00:00:00.000Z')`).run(
    revocationAuthorizationID, requestID, revocationAuthorizationDigest,
  );
  const directive = {
    protocol: 'AGNG-SECTOR14-AUTHORIZATION-REVOCATION/1.0',
    state: 'REVOKED', binding_id: facts.bindingID,
    host_binding_digest: facts.bindingDigest, policy_digest: facts.policyDigest,
    authorization_id: authorizationID, authorization_digest: authorizationDigest,
    authorization_scope: authorizationScope, state_sequence: '2',
    previous_state_event_digest: previousStateEventDigest,
    effective_at_utc: '2026-01-01T00:00:00.500Z', reason_digest: hex(7200 + suffix),
    owner_request_digest: ownerRequestDigest,
  };
  const directiveDigest = digestCanonical(directive);
  const eventID = `event-authorization-revoked-${suffix}`;
  const eventHash = hex(7300 + suffix);
  const g0Payload = {
    protocol: 'AGNG-SECTOR14-G0-AUTHORIZATION-STATE-ADMISSION/1.0',
    state: 'AUTHORIZATION_STATE_ADMITTED', directive_digest: directiveDigest,
    binding_id: facts.bindingID, host_binding_digest: facts.bindingDigest,
    policy_digest: facts.policyDigest, authorization_id: authorizationID,
    authorization_digest: authorizationDigest, authorization_scope: authorizationScope,
    state_sequence: '2', previous_state_event_digest: previousStateEventDigest,
    authorization_state: 'REVOKED', event_id: eventID, event_digest: eventHash,
    event_head_sequence: '14', event_head_digest: hex(7400 + suffix),
    g0_writer_binding_digest: facts.g0WriterBindingDigest,
    owner_authority_record_digest: revocationAuthorizationDigest,
    owner_authorization_id: revocationAuthorizationID,
    owner_authorization_digest: revocationAuthorizationDigest,
    owner_request_digest: ownerRequestDigest, owner_key_id: 'owner-key',
    owner_key_fingerprint: hex(7500 + suffix), owner_key_algorithm: 'ED25519',
  };
  const wrapper = {
    schema: 'agng.sector14.authorization-revocation-directive.v1', directive,
    owner_signer: { algorithm: 'ED25519', public_key_pem_base64: 'VEVTVA==', public_key_fingerprint_sha256: hex(7500 + suffix) },
    owner_signature: { state: 'SIGNED', canonicalization: 'AGNG_SORTED_JSON_UTF8_LF_V1', signed_payload_digest: directiveDigest, value_base64: 'c2lnbmF0dXJl' },
    g0_admission: {
      schema: 'agng.sector14.g0-authorization-state-admission.v1', payload: g0Payload,
      signer: { algorithm: 'ED25519', public_key_pem_base64: 'VEVTVA==', public_key_fingerprint_sha256: facts.g0ReceiptFingerprint },
      signature: { state: 'SIGNED', canonicalization: 'AGNG_SORTED_JSON_UTF8_LF_V1', signed_payload_digest: digestCanonical(g0Payload), value_base64: 'c2lnbmF0dXJl' },
    },
  };
  const wrapperDigest = digestCanonical(wrapper);
  ledger(db, {
    id: eventID, hash: eventHash, actor: 'MINI/G0', type: 'SECTOR14_AUTHORIZATION_REVOKED',
    subjectType: 'SECTOR14_AUTHORIZATION_STATE', subjectID: authorizationID,
    payloadDigest: wrapperDigest,
  });
  db.prepare(`INSERT INTO sector14_authorization_revocation_directives(
    wrapper_digest,directive_digest,binding_id,host_binding_digest,policy_digest,
    authorization_id,authorization_digest,authorization_scope,state_sequence,
    previous_state_event_digest,effective_at_utc,reason_digest,owner_request_digest,
    g0_admission_digest,ledger_event_id,ledger_event_hash,wrapper_json,created_at
  ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'2026-01-01T00:00:00.500Z')`).run(
    wrapperDigest, directiveDigest, facts.bindingID, facts.bindingDigest, facts.policyDigest,
    authorizationID, authorizationDigest, authorizationScope, '2', previousStateEventDigest,
    directive.effective_at_utc, directive.reason_digest, ownerRequestDigest,
    digestCanonical(wrapper.g0_admission), eventID, eventHash, JSON.stringify(wrapper),
  );
  const revokedState = {
    schema: 'agng.sector14.authorization-state-event.v1', binding_id: facts.bindingID,
    authorization_id: authorizationID, authorization_digest: authorizationDigest,
    authorization_scope: authorizationScope, state_sequence: '2',
    previous_state_event_digest: previousStateEventDigest, authorization_state: 'REVOKED',
    revocation_directive_digest: wrapperDigest,
  };
  const stateEventDigest = digestCanonical(revokedState);
  const stateEventID = `event-authorization-state-revoked-${suffix}`;
  const stateEventHash = hex(7600 + suffix);
  ledger(db, {
    id: stateEventID, hash: stateEventHash, actor: 'MINI/G0',
    type: 'SECTOR14_AUTHORIZATION_STATE_ADMITTED', subjectType: 'SECTOR14_AUTHORIZATION_STATE',
    subjectID: authorizationID, payloadDigest: stateEventDigest,
  });
  db.prepare(`INSERT INTO sector14_authorization_state_events(
    state_event_digest,binding_id,authorization_id,authorization_digest,
    authorization_scope,state_sequence,previous_state_event_digest,authorization_state,
    revocation_directive_digest,ledger_event_id,ledger_event_hash,state_event_json,created_at
  ) VALUES(?,?,?,?,?,'2',?,'REVOKED',?,?,?,?, '2026-01-01T00:00:00.500Z')`).run(
    stateEventDigest, facts.bindingID, authorizationID, authorizationDigest,
    authorizationScope, previousStateEventDigest, wrapperDigest, stateEventID,
    stateEventHash, JSON.stringify(revokedState),
  );
  return { wrapperDigest, stateEventDigest };
}

function currentLedgerHead(db) {
  const head = db.prepare('SELECT seq,event_hash FROM ledger_events ORDER BY seq DESC LIMIT 1').get();
  return head ? { sequence: String(head.seq), digest: head.event_hash } : { sequence: '0', digest: hex(0) };
}

function durableDirectiveFixture(facts, {
  slotID, sequence, deadline, predecessorHead, cadenceAnchor = deadline,
}) {
  const binding = {
    activated: true,
    host_id: 'mini-1',
    host_binding_digest: facts.bindingDigest,
    policy_digest: facts.policyDigest,
    g0_writer_binding_digest: facts.g0WriterBindingDigest,
    cadence_anchor_monotonic_ns: cadenceAnchor,
    cadence_boot_session_id: 'boot-session-1',
    signer_key_fingerprint: facts.keyFingerprint,
    aen_epoch_id: 'epoch-1',
    aen_fence: '1',
    aen_event_head_sequence: predecessorHead.sequence,
    aen_event_head_digest: predecessorHead.digest,
    chain_id: 'aen-test-1',
    finalized_height: facts.trustedHeight,
    finalized_block_hash: facts.trustedHeaderHash,
  };
  const body = {
    schema: 'agng.sector14.durable-slot-directive.v1',
    authority: 'MINI/G0',
    store_scope: 'CANONICAL_AEN',
    durability: 'G0_ATOMIC_DURABLE_SLOT_DIRECTIVE',
    directive_status: 'PENDING',
    slot_id: slotID,
    host_id: binding.host_id,
    boot_session_id: binding.cadence_boot_session_id,
    cadence_index: String(sequence),
    deadline_monotonic_ns: deadline,
    binding,
  };
  const directiveDigest = digestCanonical(body);
  return { directiveDigest, directive: { ...body, directive_digest: directiveDigest }, binding };
}

function insertDurableDirectiveRow(db, facts, fixture, { eventID, eventHash }) {
  const { directiveDigest, directive, binding } = fixture;
  db.prepare(`INSERT INTO sector14_durable_slot_directives(
    directive_digest,slot_id,store_scope,directive_status,host_id,boot_session_id,
    cadence_index,deadline_monotonic_ns,binding_id,host_binding_digest,
    runtime_binding_digest,policy_digest,g0_writer_binding_digest,
    cadence_anchor_monotonic_ns,signer_key_fingerprint,aen_epoch_id,aen_fence,
    aen_event_head_sequence,aen_event_head_digest,chain_id,finalized_height,
    finalized_block_hash,directive_json,ledger_event_id,ledger_event_hash,created_at
  ) VALUES(?,?,'CANONICAL_AEN','PENDING','mini-1','boot-session-1',?,?,?,?,?,?,?,?,?,
    'epoch-1','1',?,?,?,?,?,?,?,?,'2026-01-01T00:00:00.000Z')`).run(
    directiveDigest, directive.slot_id, directive.cadence_index, directive.deadline_monotonic_ns,
    facts.bindingID, facts.bindingDigest, facts.runtimeDigest, facts.policyDigest,
    facts.g0WriterBindingDigest, binding.cadence_anchor_monotonic_ns, facts.keyFingerprint,
    binding.aen_event_head_sequence, binding.aen_event_head_digest, binding.chain_id,
    binding.finalized_height, binding.finalized_block_hash, JSON.stringify(directive), eventID, eventHash,
  );
}

function insertDirectiveAdmissionReceipt(db, facts, fixture, advancementEvent, admissionEvent) {
  const receipt = {
    schema: 'agng.sector14.durable-slot-directive-admission-receipt.v1',
    protocol: 'AGNG-SECTOR14-DURABLE-SLOT-DIRECTIVE-ADMISSION/1.0',
    state: 'DURABLE_SLOT_DIRECTIVE_ADMITTED_CURRENT',
    directive_digest: fixture.directiveDigest,
    predecessor_aen_event_head_sequence: fixture.binding.aen_event_head_sequence,
    predecessor_aen_event_head_digest: fixture.binding.aen_event_head_digest,
    advancement_event_id: advancementEvent.id,
    advancement_event_sequence: advancementEvent.sequence,
    advancement_event_hash: advancementEvent.hash,
    admission_event_id: admissionEvent.id,
    admission_event_sequence: admissionEvent.sequence,
    admission_event_hash: admissionEvent.hash,
    post_admission_aen_event_head_sequence: admissionEvent.sequence,
    post_admission_aen_event_head_digest: admissionEvent.hash,
    g0_writer_binding_digest: facts.g0WriterBindingDigest,
  };
  const receiptDigest = digestCanonical(receipt);
  db.prepare(`INSERT INTO sector14_durable_slot_directive_admission_receipts(
    receipt_digest,directive_digest,predecessor_aen_event_head_sequence,
    predecessor_aen_event_head_digest,advancement_event_id,advancement_event_sequence,
    advancement_event_hash,admission_event_id,admission_event_sequence,admission_event_hash,
    post_admission_aen_event_head_sequence,post_admission_aen_event_head_digest,
    g0_writer_binding_digest,receipt_json,created_at
  ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?, '2026-01-01T00:00:00.000Z')`).run(
    receiptDigest, fixture.directiveDigest, fixture.binding.aen_event_head_sequence,
    fixture.binding.aen_event_head_digest, advancementEvent.id, advancementEvent.sequence,
    advancementEvent.hash, admissionEvent.id, admissionEvent.sequence, admissionEvent.hash,
    admissionEvent.sequence, admissionEvent.hash, facts.g0WriterBindingDigest, JSON.stringify(receipt),
  );
  return { receipt, receiptDigest };
}

function admitDurableSlotDirective(db, facts, {
  slotID, sequence, deadline, cadenceAnchor = deadline,
}) {
  const existing = db.prepare(`SELECT directive_digest FROM sector14_durable_slot_directives WHERE slot_id=?`).get(slotID);
  if (existing) {
    return existing.directive_digest;
  }
  const predecessorHead = currentLedgerHead(db);
  const fixture = durableDirectiveFixture(facts, { slotID, sequence, deadline, predecessorHead, cadenceAnchor });
  const preparedEventID = `event-slot-directive-prepared-${sequence}`;
  const preparedEventHash = digestCanonical({ preparedEventID, directiveDigest: fixture.directiveDigest });
  const preparedEvent = ledger(db, {
    id: preparedEventID, hash: preparedEventHash, actor: 'MINI/G0',
    type: 'SECTOR14_DURABLE_SLOT_DIRECTIVE_PREPARED',
    subjectType: 'SECTOR14_DURABLE_SLOT_DIRECTIVE', subjectID: fixture.directiveDigest,
    payloadDigest: fixture.directiveDigest, previousHash: predecessorHead.digest,
  });
  const eventID = `event-slot-directive-admitted-${sequence}`;
  const eventHash = digestCanonical({ eventID, directiveDigest: fixture.directiveDigest });
  const admissionEvent = ledger(db, {
    id: eventID, hash: eventHash, actor: 'MINI/G0',
    type: 'SECTOR14_DURABLE_SLOT_DIRECTIVE_ADMITTED',
    subjectType: 'SECTOR14_DURABLE_SLOT_DIRECTIVE', subjectID: fixture.directiveDigest,
    payloadDigest: fixture.directiveDigest, previousHash: preparedEvent.hash,
  });
  insertDurableDirectiveRow(db, facts, fixture, { eventID, eventHash });
  insertDirectiveAdmissionReceipt(db, facts, fixture, preparedEvent, admissionEvent);
  return fixture.directiveDigest;
}

function admitSlotExecutionBinding(db, facts, { directiveDigest, observedMonotonic }) {
  const existing = db.prepare(`SELECT execution.receipt_digest,
    execution.directive_admission_receipt_digest,execution.aen_event_head_sequence,
    execution.aen_event_head_digest,execution.receipt_json,
    provenance.evidence_digest AS provenance_evidence_digest
    FROM sector14_slot_execution_binding_receipts AS execution
    JOIN sector14_slot_execution_provenance_evidence AS provenance
      ON provenance.execution_receipt_digest = execution.receipt_digest
    WHERE execution.directive_digest=?`).get(directiveDigest);
  if (existing) {
    return {
      ...existing,
      finality_provenance_digest: digestCanonical(JSON.parse(existing.receipt_json).payload.finality_provenance),
    };
  }
  const directiveRow = db.prepare(`SELECT *,directive_json FROM sector14_durable_slot_directives
    WHERE directive_digest=?`).get(directiveDigest);
  const directive = JSON.parse(directiveRow.directive_json);
  const directiveAdmission = db.prepare(`SELECT receipt_digest,receipt_json
    FROM sector14_durable_slot_directive_admission_receipts WHERE directive_digest=?`).get(directiveDigest);

  const ancestry = {
    schema: 'agng.sector14.finality-ancestry-validation-admission.v1',
    state: 'FINALITY_ANCESTRY_VALIDATED',
    directive_digest: directiveDigest,
    binding_id: facts.bindingID,
    source_kind: 'ADOPTED_ANCHOR_BOOTSTRAP',
    source_digest: facts.adoptedAnchorDigest,
    floor_chain_id: directive.binding.chain_id,
    floor_height: directive.binding.finalized_height,
    floor_block_hash: directive.binding.finalized_block_hash,
    selected_chain_id: directive.binding.chain_id,
    selected_height: facts.trustedHeight,
    selected_block_hash: facts.trustedHeaderHash,
    sector12_5_binding_digest: facts.sector125Digest,
    finality_adapter_executable_digest: facts.finalityAdapterExecutableDigest,
  };
  const ancestryDigest = digestCanonical(ancestry);
  const ancestryHead = currentLedgerHead(db);
  const ancestryEventID = `event-finality-ancestry-${directive.cadence_index}`;
  const ancestryEventHash = digestCanonical({ ancestryEventID, ancestryDigest });
  const ancestryEvent = ledger(db, {
    id: ancestryEventID, hash: ancestryEventHash, actor: 'MINI/G0',
    type: 'SECTOR14_FINALITY_ANCESTRY_VALIDATED',
    subjectType: 'SECTOR14_FINALITY_ANCESTRY_VALIDATION_ADMISSION',
    subjectID: ancestryDigest, payloadDigest: ancestryDigest, previousHash: ancestryHead.digest,
  });
  db.prepare(`INSERT INTO sector14_finality_ancestry_validation_admissions(
    validation_admission_digest,directive_digest,binding_id,source_kind,source_digest,
    floor_chain_id,floor_height,floor_block_hash,selected_chain_id,selected_height,
    selected_block_hash,sector12_5_binding_digest,finality_adapter_executable_digest,
    state,ledger_event_id,ledger_event_hash,admission_json,created_at
  ) VALUES(?,?,?,'ADOPTED_ANCHOR_BOOTSTRAP',?,?,?,?,?,?,?,?,?,
    'FINALITY_ANCESTRY_VALIDATED',?,?,?,'2026-01-01T00:00:00.000Z')`).run(
    ancestryDigest, directiveDigest, facts.bindingID, facts.adoptedAnchorDigest,
    ancestry.floor_chain_id, ancestry.floor_height, ancestry.floor_block_hash,
    ancestry.selected_chain_id, ancestry.selected_height, ancestry.selected_block_hash,
    facts.sector125Digest, facts.finalityAdapterExecutableDigest,
    ancestryEventID, ancestryEventHash, JSON.stringify(ancestry),
  );

  const statusHead = { sequence: ancestryEvent.sequence, digest: ancestryEvent.hash };
  const status = admitAuthorizationStatus(db, facts, {
    purpose: 'SLOT_START', effectSubjectType: 'DURABLE_SLOT_DIRECTIVE',
    effectSubjectDigest: directiveDigest, checkedMonotonic: observedMonotonic,
    headSequence: statusHead.sequence, headDigest: statusHead.digest,
    suffix: 600 + Number(directive.cadence_index),
  });
  const statusEvent = db.prepare('SELECT seq,event_hash FROM ledger_events WHERE event_id=?')
    .get(status.eventID);
  const finalityProvenance = {
    kind: 'ADOPTED_ANCHOR_BOOTSTRAP',
    adopted_predecessor_anchor_digest: facts.adoptedAnchorDigest,
    predecessor_anchor_validation_admission_digest: facts.anchorValidationAdmissionDigest,
    predecessor_anchor_adoption_event_digest: facts.anchorAdoptionDigest,
    no_eligible_sector14_validated_finality_exists: true,
  };
  const payload = {
    protocol: 'AGNG-SECTOR14-SLOT-EXECUTION-BINDING/1.0',
    state: 'SLOT_EXECUTION_BINDING_AUTHENTICATED_CURRENT',
    directive_digest: directiveDigest,
    host_id: directive.host_id,
    host_binding_digest: facts.bindingDigest,
    runtime_binding_digest: facts.runtimeDigest,
    policy_digest: facts.policyDigest,
    g0_writer_binding_digest: facts.g0WriterBindingDigest,
    cadence_boot_session_id: directive.boot_session_id,
    cadence_anchor_monotonic_ns: directive.binding.cadence_anchor_monotonic_ns,
    signer_key_fingerprint: facts.keyFingerprint,
    aen_epoch_id: directive.binding.aen_epoch_id,
    aen_fence: directive.binding.aen_fence,
    aen_event_head_sequence: String(statusEvent.seq),
    aen_event_head_digest: statusEvent.event_hash,
    chain_id: directive.binding.chain_id,
    finalized_height: facts.trustedHeight,
    finalized_block_hash: facts.trustedHeaderHash,
    sector12_5_binding_digest: facts.sector125Digest,
    finality_ancestry_validation_admission_digest: ancestryDigest,
    finality_provenance: finalityProvenance,
    observed_boot_session_id: directive.boot_session_id,
    observed_monotonic_ns: String(observedMonotonic),
    observed_utc: '2026-01-01T00:00:00.000Z',
    authorization_status_receipt_digest: status.receiptDigest,
    enforcement_admission_record_digest: facts.enforcementAdmissionDigest,
  };
  const wrapper = {
    schema: 'agng.sector14.slot-execution-binding-receipt.v1', payload,
    signer: {
      algorithm: 'ED25519', public_key_pem_base64: 'VEVTVA==',
      public_key_fingerprint_sha256: facts.g0ReceiptFingerprint,
    },
    signature: {
      state: 'SIGNED', canonicalization: 'AGNG_SORTED_JSON_UTF8_LF_V1',
      signed_payload_digest: digestCanonical(payload), value_base64: 'c2lnbmF0dXJl',
    },
  };
  const receiptDigest = digestCanonical(wrapper);
  const executionEventID = `event-slot-execution-binding-${directive.cadence_index}`;
  const executionEventHash = digestCanonical({ executionEventID, receiptDigest });
  ledger(db, {
    id: executionEventID, hash: executionEventHash, actor: 'MINI/G0',
    type: 'SECTOR14_SLOT_EXECUTION_BINDING_ADMITTED',
    subjectType: 'SECTOR14_SLOT_EXECUTION_BINDING_RECEIPT',
    subjectID: receiptDigest, payloadDigest: receiptDigest, previousHash: statusEvent.event_hash,
  });
  db.prepare(`INSERT INTO sector14_slot_execution_binding_receipts(
    receipt_digest,directive_digest,directive_admission_receipt_digest,binding_id,
    host_binding_digest,runtime_binding_digest,policy_digest,g0_writer_binding_digest,
    cadence_boot_session_id,cadence_anchor_monotonic_ns,signer_key_fingerprint,
    g0_receipt_signer_fingerprint,aen_epoch_id,aen_fence,aen_event_head_sequence,
    aen_event_head_digest,chain_id,finalized_height,finalized_block_hash,
    sector12_5_binding_digest,finality_ancestry_validation_admission_digest,
    finality_source_kind,adopted_predecessor_anchor_digest,
    predecessor_anchor_validation_admission_digest,predecessor_anchor_adoption_event_digest,
    aggregate_commitment_digest,finalized_aggregate_digest,finality_projection_digest,
    sector12_5_full_finality_receipt_digest,signed_validation_wrapper_digest,
    finality_validation_admission_digest,observed_boot_session_id,observed_monotonic_ns,
    observed_utc,authorization_status_receipt_digest,enforcement_admission_record_digest,
    signed_payload_digest,ledger_event_id,ledger_event_hash,receipt_json,created_at
  ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,
    'ADOPTED_ANCHOR_BOOTSTRAP',?,?,?,NULL,NULL,NULL,NULL,NULL,NULL,?,?,?,?,?,?,?,?,?,
    '2026-01-01T00:00:00.000Z')`).run(
    receiptDigest, directiveDigest, directiveAdmission.receipt_digest, facts.bindingID,
    facts.bindingDigest, facts.runtimeDigest, facts.policyDigest, facts.g0WriterBindingDigest,
    directive.boot_session_id, directive.binding.cadence_anchor_monotonic_ns,
    facts.keyFingerprint, facts.g0ReceiptFingerprint, directive.binding.aen_epoch_id,
    directive.binding.aen_fence, payload.aen_event_head_sequence, payload.aen_event_head_digest,
    payload.chain_id, payload.finalized_height, payload.finalized_block_hash,
    facts.sector125Digest, ancestryDigest, facts.adoptedAnchorDigest,
    facts.anchorValidationAdmissionDigest, facts.anchorAdoptionDigest,
    directive.boot_session_id, payload.observed_monotonic_ns, payload.observed_utc,
    status.receiptDigest, facts.enforcementAdmissionDigest, wrapper.signature.signed_payload_digest,
    executionEventID, executionEventHash, JSON.stringify(wrapper),
  );
  const provenanceEvidence = {
    kind: 'ADOPTED_ANCHOR_BOOTSTRAP',
    adopted_predecessor_anchor: facts.adoptedAnchor,
    predecessor_anchor_validation_admission: facts.anchorValidationAdmission,
    predecessor_anchor_adoption: facts.anchorAdoption,
    finality_ancestry_validation_admission: ancestry,
  };
  const provenanceEvidenceDigest = digestCanonical(provenanceEvidence);
  const provenanceEventID = `event-slot-execution-provenance-${directive.cadence_index}`;
  const provenanceEventHash = digestCanonical({ provenanceEventID, provenanceEvidenceDigest });
  ledger(db, {
    id: provenanceEventID, hash: provenanceEventHash, actor: 'MINI/G0',
    type: 'SECTOR14_SLOT_EXECUTION_PROVENANCE_ADMITTED',
    subjectType: 'SECTOR14_SLOT_EXECUTION_PROVENANCE_EVIDENCE',
    subjectID: provenanceEvidenceDigest, payloadDigest: provenanceEvidenceDigest,
    previousHash: executionEventHash,
  });
  db.prepare(`INSERT INTO sector14_slot_execution_provenance_evidence(
    evidence_digest,execution_receipt_digest,directive_digest,finality_source_kind,
    finality_ancestry_validation_admission_digest,evidence_json,ledger_event_id,
    ledger_event_hash,created_at
  ) VALUES(?,?,?,'ADOPTED_ANCHOR_BOOTSTRAP',?,?,?,?,'2026-01-01T00:00:00.000Z')`).run(
    provenanceEvidenceDigest, receiptDigest, directiveDigest, ancestryDigest,
    JSON.stringify(provenanceEvidence), provenanceEventID, provenanceEventHash,
  );
  return {
    receipt_digest: receiptDigest,
    directive_admission_receipt_digest: directiveAdmission.receipt_digest,
    provenance_evidence_digest: provenanceEvidenceDigest,
    finality_provenance_digest: digestCanonical(finalityProvenance),
    aen_event_head_sequence: payload.aen_event_head_sequence,
    aen_event_head_digest: payload.aen_event_head_digest,
  };
}

function admitSlotClock(db, facts, {
  a0, c0, g0, observedMonotonic, suffix = 1,
  observedUtc = '2026-01-01T00:00:00.000Z',
}) {
  const localTriadDigest = digestCanonical({
    slot_id: a0.slotID,
    roots: { A0: a0.attestationDigest, C0: c0.attestationDigest, G0: g0.attestationDigest },
  });
  const authority = admitAuthorizationStatus(db, facts, {
    purpose: 'SLOT_COMMIT', effectSubjectType: 'LOCAL_TRIAD', effectSubjectDigest: localTriadDigest,
    checkedMonotonic: observedMonotonic, headSequence: a0.headSequence, headDigest: a0.headDigest,
    checkedUtc: '2026-01-01T00:00:00.000Z', suffix: 100 + suffix,
  });
  const payload = {
    protocol: 'AGNG-SECTOR14-SLOT-ADMISSION-CLOCK/1.0',
    state: 'SLOT_ADMISSION_CLOCK_DECIDED',
    slot_id: a0.slotID,
    sequence: a0.sequence,
    boot_session_id: 'boot-session-1',
    slot_plan_digest: digestCanonical({ slot_id: a0.slotID, sequence: a0.sequence }),
    local_triad_digest: localTriadDigest,
    root_attestation_digests: { A0: a0.attestationDigest, C0: c0.attestationDigest, G0: g0.attestationDigest },
    deadline_monotonic_ns: a0.deadline,
    interval_ns: '3600000000000',
    allowed_lateness_ns: '120000000000',
    observed_monotonic_ns: String(observedMonotonic),
    observed_utc: observedUtc,
    aen_event_head_sequence: a0.headSequence,
    aen_event_head_digest: a0.headDigest,
    authorization_status_receipt_digest: authority.receiptDigest,
    missed_intervals: '0',
    next_deadline_monotonic_ns: String(BigInt(a0.deadline) + 3_600_000_000_000n),
    host_binding_digest: facts.bindingDigest,
    runtime_binding_digest: facts.runtimeDigest,
    policy_digest: facts.policyDigest,
    result: 'ON_TIME',
  };
  const wrapper = {
    schema: 'agng.sector14.slot-admission-clock-receipt.v1', payload,
    signer: { algorithm: 'ED25519', public_key_pem_base64: 'VEVTVA==', public_key_fingerprint_sha256: facts.g0ReceiptFingerprint },
    signature: { state: 'SIGNED', canonicalization: 'AGNG_SORTED_JSON_UTF8_LF_V1', signed_payload_digest: digestCanonical(payload), value_base64: 'c2lnbmF0dXJl' },
  };
  const receiptDigest = digestCanonical(wrapper);
  const eventID = `event-slot-clock-${suffix}`;
  const eventHash = hex(3200 + suffix);
  ledger(db, { id: eventID, hash: eventHash, actor: 'MINI/G0', type: 'SECTOR14_SLOT_ADMISSION_CLOCK_DECIDED', subjectType: 'SECTOR14_LOCAL_TRIAD', subjectID: localTriadDigest, payloadDigest: receiptDigest });
  db.prepare(`INSERT INTO sector14_slot_admission_clock_receipts(
    receipt_digest,slot_id,sequence,boot_session_id,slot_plan_digest,local_triad_digest,
    a0_attestation_digest,c0_attestation_digest,g0_attestation_digest,deadline_monotonic_ns,
    interval_ns,allowed_lateness_ns,observed_monotonic_ns,observed_utc,
    aen_event_head_sequence,aen_event_head_digest,authorization_status_receipt_digest,
    missed_intervals,next_deadline_monotonic_ns,host_binding_digest,runtime_binding_digest,
    policy_digest,result,ledger_event_id,ledger_event_hash,receipt_json,created_at
  ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'ON_TIME',?,?,?,'2026-01-01T00:00:00.000Z')`).run(
    receiptDigest, a0.slotID, a0.sequence, 'boot-session-1', payload.slot_plan_digest,
    localTriadDigest, a0.attestationDigest, c0.attestationDigest, g0.attestationDigest,
    a0.deadline, payload.interval_ns, payload.allowed_lateness_ns, payload.observed_monotonic_ns,
    payload.observed_utc, a0.headSequence, a0.headDigest, authority.receiptDigest,
    payload.missed_intervals, payload.next_deadline_monotonic_ns, facts.bindingDigest,
    facts.runtimeDigest, facts.policyDigest, eventID, eventHash, JSON.stringify(wrapper),
  );
  assert.equal(a0.slotDirectiveDigest, c0.slotDirectiveDigest);
  assert.equal(a0.slotDirectiveDigest, g0.slotDirectiveDigest);
  const consumed = db.prepare(`SELECT cadence_index,cadence_anchor_monotonic_ns
    FROM sector14_durable_slot_directives WHERE directive_digest=?`).get(a0.slotDirectiveDigest);
  const successorCadenceIndex = String(
    BigInt(consumed.cadence_index) +
    ((BigInt(payload.next_deadline_monotonic_ns) - BigInt(payload.deadline_monotonic_ns)) / BigInt(payload.interval_ns)),
  );
  const successorSlotID = `hourly:test:${successorCadenceIndex}`;
  const successorPredecessorHead = currentLedgerHead(db);
  const successorFixture = durableDirectiveFixture(facts, {
    slotID: successorSlotID,
    sequence: successorCadenceIndex,
    deadline: payload.next_deadline_monotonic_ns,
    predecessorHead: successorPredecessorHead,
    cadenceAnchor: consumed.cadence_anchor_monotonic_ns,
  });
  const successorDirectiveDigest = successorFixture.directiveDigest;
  const advancementBody = {
    schema: 'agng.sector14.slot-directive-advancement.v1',
    state: 'SLOT_DIRECTIVE_CONSUMED_SUCCESSOR_PERSISTED',
    consumed_slot_directive_digest: a0.slotDirectiveDigest,
    consumed_cadence_index: consumed.cadence_index,
    slot_id: a0.slotID,
    slot_plan_digest: payload.slot_plan_digest,
    slot_admission_clock_receipt_digest: receiptDigest,
    successor_slot_directive_digest: successorDirectiveDigest,
    successor_slot_id: successorSlotID,
    successor_cadence_index: successorCadenceIndex,
    successor_deadline_monotonic_ns: payload.next_deadline_monotonic_ns,
    g0_writer_binding_digest: facts.g0WriterBindingDigest,
  };
  const advancementDigest = digestCanonical(advancementBody);
  const advancement = { ...advancementBody, advancement_digest: advancementDigest };
  const advancementEventID = `event-slot-directive-advanced-${suffix}`;
  const advancementEventHash = digestCanonical({ advancementEventID, advancementDigest });
  const advancementEvent = ledger(db, {
    id: advancementEventID, hash: advancementEventHash, actor: 'MINI/G0',
    type: 'SECTOR14_SLOT_DIRECTIVE_ADVANCED',
    subjectType: 'SECTOR14_SLOT_DIRECTIVE_ADVANCEMENT', subjectID: advancementDigest,
    payloadDigest: advancementDigest, previousHash: successorPredecessorHead.digest,
  });
  const successorAdmissionEventID = `event-slot-directive-admitted-${successorCadenceIndex}`;
  const successorAdmissionEventHash = digestCanonical({ successorAdmissionEventID, successorDirectiveDigest });
  const successorAdmissionEvent = ledger(db, {
    id: successorAdmissionEventID, hash: successorAdmissionEventHash, actor: 'MINI/G0',
    type: 'SECTOR14_DURABLE_SLOT_DIRECTIVE_ADMITTED',
    subjectType: 'SECTOR14_DURABLE_SLOT_DIRECTIVE', subjectID: successorDirectiveDigest,
    payloadDigest: successorDirectiveDigest, previousHash: advancementEvent.hash,
  });
  insertDurableDirectiveRow(db, facts, successorFixture, {
    eventID: successorAdmissionEventID, eventHash: successorAdmissionEventHash,
  });
  db.prepare(`INSERT INTO sector14_slot_directive_advancements(
    advancement_digest,consumed_slot_directive_digest,consumed_cadence_index,
    slot_id,slot_plan_digest,slot_admission_clock_receipt_digest,
    successor_slot_directive_digest,successor_slot_id,successor_cadence_index,
    successor_deadline_monotonic_ns,g0_writer_binding_digest,ledger_event_id,
    ledger_event_hash,advancement_json,created_at
  ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,'2026-01-01T00:00:00.000Z')`).run(
    advancementDigest, a0.slotDirectiveDigest, consumed.cadence_index, a0.slotID,
    payload.slot_plan_digest, receiptDigest, successorDirectiveDigest, successorSlotID,
    successorCadenceIndex, payload.next_deadline_monotonic_ns,
    facts.g0WriterBindingDigest, advancementEventID, advancementEventHash,
    JSON.stringify(advancement),
  );
  const successorAdmission = insertDirectiveAdmissionReceipt(
    db, facts, successorFixture, advancementEvent, successorAdmissionEvent,
  );
  return {
    receiptDigest, localTriadDigest, authority, wrapper, payload,
    advancementDigest, successorDirectiveDigest, successorSlotID,
    successorDirectiveAdmissionReceiptDigest: successorAdmission.receiptDigest,
  };
}

function admitGreenSlot(db, facts, {
  rootID = 'A0', sequence, previousDigest, attestationDigest, monotonic,
  headSequence, headDigest, localState = 'LOCAL_HW_GREEN', runtimeLocalState = localState,
  evidenceManifestDigest, commitTimingObserved, exerciseTimingBoundaries = false,
  omitAdmissionEvent = false,
}) {
  const rootOffset = { A0: 0, C0: 1000, G0: 2000 }[rootID];
  assert.notEqual(rootOffset, undefined);
  const slotID = `hourly:test:${sequence}`;
  const precheckDigest = hex(rootOffset + 200 + sequence * 10);
  const requestDigest = hex(rootOffset + 201 + sequence * 10);
  const evidenceDigest = evidenceManifestDigest ?? hex(rootOffset + 202 + sequence * 10);
  const signedRequestDigest = hex(rootOffset + 203 + sequence * 10);
  const postcheckDigest = hex(rootOffset + 204 + sequence * 10);
  const precheckState = localState === 'LOCAL_HW_GREEN'
    ? 'PRECHECK_GREEN'
    : localState === 'LOCAL_HW_DEGRADED' ? 'PRECHECK_DEGRADED' : 'PRECHECK_RED';
  const deadline = String(BigInt(monotonic) + 3_600_000_000_000n);
  const slotDirectiveDigest = admitDurableSlotDirective(db, facts, {
    slotID, sequence, deadline,
  });
  const execution = admitSlotExecutionBinding(db, facts, {
    directiveDigest: slotDirectiveDigest, observedMonotonic: deadline,
  });
  const effectiveHeadSequence = execution.aen_event_head_sequence;
  const effectiveHeadDigest = execution.aen_event_head_digest;
  db.prepare(`INSERT INTO sector14_attestation_slots(
    slot_id,root_id,slot_directive_digest,slot_directive_admission_receipt_digest,
    slot_execution_binding_receipt_digest,slot_execution_provenance_evidence_digest,
    epoch_id,aen_fence,aen_event_head_sequence,aen_event_head_digest,
    binding_id,host_binding_digest,runtime_binding_digest,boot_session_id,sequence,
    deadline_monotonic_ns,challenge_nonce,previous_continuity_kind,
    previous_continuity_digest,state,created_at
  ) VALUES(?,?,?,?,?,?,'epoch-1','1',?,?, ?,?,?, 'boot-session-1',?,?,?,?,?,'DUE','2026-01-01T00:00:00.000Z')`).run(
    slotID, rootID, slotDirectiveDigest, execution.directive_admission_receipt_digest,
    execution.receipt_digest, execution.provenance_evidence_digest,
    effectiveHeadSequence, effectiveHeadDigest, facts.bindingID, facts.bindingDigest,
    facts.runtimeDigest, String(sequence), deadline, hex(rootOffset + 300 + sequence),
    previousDigest === 'GENESIS' ? 'GENESIS' : 'ADMITTED_ATTESTATION', previousDigest,
  );
  if (!db.prepare('SELECT 1 FROM sector14_evidence_manifest_slot_bindings WHERE slot_id=?').get(slotID)) {
    const slotBinding = {
      slot_directive_digest: slotDirectiveDigest,
      slot_directive_admission_receipt_digest: execution.directive_admission_receipt_digest,
      slot_execution_binding_receipt_digest: execution.receipt_digest,
      slot_execution_provenance_evidence_digest: execution.provenance_evidence_digest,
      finality_provenance_digest: execution.finality_provenance_digest,
    };
    const manifestEventID = `event-evidence-manifest-binding-${sequence}`;
    const manifestEventHash = digestCanonical({ manifestEventID, evidenceDigest });
    ledger(db, {
      id: manifestEventID, hash: manifestEventHash, actor: 'MINI/G0',
      type: 'SECTOR14_EVIDENCE_MANIFEST_SLOT_BINDING_ADMITTED',
      subjectType: 'SECTOR14_EVIDENCE_MANIFEST', subjectID: evidenceDigest,
      payloadDigest: evidenceDigest,
    });
    db.prepare(`INSERT INTO sector14_evidence_manifest_slot_bindings(
      evidence_manifest_digest,slot_id,slot_directive_digest,
      slot_directive_admission_receipt_digest,slot_execution_binding_receipt_digest,
      slot_execution_provenance_evidence_digest,finality_provenance_digest,
      slot_binding_json,ledger_event_id,ledger_event_hash,created_at
    ) VALUES(?,?,?,?,?,?,?,?,?,?,'2026-01-01T00:00:00.000Z')`).run(
      evidenceDigest, slotID, slotDirectiveDigest, execution.directive_admission_receipt_digest,
      execution.receipt_digest, execution.provenance_evidence_digest,
      execution.finality_provenance_digest, JSON.stringify(slotBinding),
      manifestEventID, manifestEventHash,
    );
  }
  db.prepare(`INSERT INTO sector14_precheck_receipts VALUES(?,?,?,?,?,?,?,?,?,?,?,'2026-01-01T00:00:00.000Z')`).run(
    precheckDigest, slotID, rootID, String(sequence), requestDigest, evidenceDigest,
    facts.policyDigest, facts.runtimeDigest, facts.imageDigest, precheckState, '{}',
  );
  db.prepare("UPDATE sector14_attestation_slots SET state='PRECHECKED' WHERE slot_id=? AND root_id=?").run(slotID, rootID);
  db.prepare(`INSERT INTO sector14_postcheck_receipts VALUES(?,?,?,?,?,?,?,?,?,?,?,?,'2026-01-01T00:00:00.000Z')`).run(
    postcheckDigest, slotID, rootID, String(sequence), precheckDigest, facts.runtimeDigest,
    signedRequestDigest, attestationDigest, facts.keyFingerprint,
    'DOCKER_DESKTOP_ISOLATED_VERIFIER', localState, '{}',
  );
  db.prepare("UPDATE sector14_attestation_slots SET state='SIGNED' WHERE slot_id=? AND root_id=?").run(slotID, rootID);
  db.prepare("UPDATE sector14_attestation_slots SET state='POSTCHECKED' WHERE slot_id=? AND root_id=?").run(slotID, rootID);
  const admissionObjectDigest = hex(rootOffset + 205 + sequence * 10);
  const admissionEventID = `event-hardware-admitted-${rootID}-${sequence}`;
  const admissionEventHash = hex(rootOffset + 207 + sequence * 10);
  if (!omitAdmissionEvent) {
    ledger(db, {
      id: admissionEventID, hash: admissionEventHash, actor: 'MINI/G0',
      type: 'SECTOR14_HARDWARE_ATTESTATION_ADMITTED',
      subjectType: 'SECTOR14_HARDWARE_ATTESTATION', subjectID: attestationDigest,
      payloadDigest: admissionObjectDigest,
    });
  }
  db.prepare(`INSERT INTO sector14_hardware_attestations(
    attestation_digest,slot_id,root_id,binding_id,host_binding_digest,runtime_binding_digest,
    precheck_receipt_digest,signed_request_digest,evidence_manifest_digest,signature_der_base64,
    monotonic_continuous_ns,observed_utc,aen_epoch_id,aen_fence,aen_event_head_sequence,
    aen_event_head_digest,chain_id,finalized_height,finalized_block_hash,local_state,
    admission_state,admission_object_digest,admission_ledger_event_id,
    admission_ledger_event_hash,envelope_json,postcheck_receipt_digest,created_at,admitted_at
  ) VALUES(?,?,?, ?,?,?,?,?,?, 'signature',?,'2026-01-01T00:00:00.000Z',
    'epoch-1','1',?,?,'aen-test-1','1',?,?,'ADMITTED',?,?,?,'{}',?,
    '2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z')`).run(
    attestationDigest, slotID, rootID, facts.bindingID, facts.bindingDigest, facts.runtimeDigest,
    precheckDigest, signedRequestDigest, evidenceDigest, String(monotonic),
    effectiveHeadSequence, effectiveHeadDigest, facts.trustedHeaderHash, localState, admissionObjectDigest,
    admissionEventID, admissionEventHash, postcheckDigest,
  );
  db.prepare("UPDATE sector14_attestation_slots SET state='ADMITTED',closed_at='2026-01-01T00:00:00.000Z' WHERE slot_id=? AND root_id=?").run(slotID, rootID);
  let commitTimingDigest = null;
  let runtimeNextDeadline = deadline;
  if (runtimeLocalState !== localState) {
    assert.equal(runtimeLocalState, 'LOCAL_HW_RED');
    assert.ok(commitTimingObserved !== undefined);
    const interval = 3_600_000_000_000n;
    const allowedLateness = 120_000_000_000n;
    const observed = BigInt(commitTimingObserved);
    const deadlineValue = BigInt(deadline);
    const missedIntervals = ((observed - deadlineValue - allowedLateness - 1n) / interval) + 1n;
    const nextDeadline = deadlineValue + missedIntervals * interval;
    const timingReceipt = {
      schema: 'agng.sector14.commit-timing-receipt.v1',
      assurance_profile: 'HOST_ASSISTED_HARDWARE_BACKED_ATTESTATION_NOT_CONFIDENTIAL_TEE',
      slot_id: slotID,
      root_id: rootID,
      sequence: String(sequence),
      attestation_digest: attestationDigest,
      signed_request_digest: signedRequestDigest,
      postcheck_receipt_digest: postcheckDigest,
      previous_attestation_digest: previousDigest,
      host_binding_digest: facts.bindingDigest,
      runtime_binding_digest: facts.runtimeDigest,
      policy_digest: facts.policyDigest,
      deadline_monotonic_ns: deadline,
      signed_observed_monotonic_ns: String(monotonic),
      observed_monotonic_ns: String(observed),
      interval_ns: String(interval),
      allowed_lateness_ns: String(allowedLateness),
      missed_intervals: String(missedIntervals),
      next_deadline_monotonic_ns: String(nextDeadline),
      state: 'LOCAL_HW_RED_COMMIT_DEADLINE_EXPIRED',
    };
    runtimeNextDeadline = timingReceipt.next_deadline_monotonic_ns;
    commitTimingDigest = canonicalFlatDigest(timingReceipt);
    const timingInsert = db.prepare(`INSERT INTO sector14_commit_timing_receipts(
      receipt_digest,assurance_profile,slot_id,root_id,sequence,attestation_digest,
      signed_request_digest,postcheck_receipt_digest,previous_attestation_digest,
      host_binding_digest,runtime_binding_digest,policy_digest,deadline_monotonic_ns,
      signed_observed_monotonic_ns,observed_monotonic_ns,interval_ns,
      allowed_lateness_ns,missed_intervals,next_deadline_monotonic_ns,state,
      ledger_event_id,ledger_event_hash,receipt_json,created_at
    ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,
      'LOCAL_HW_RED_COMMIT_DEADLINE_EXPIRED',?,?,?,'2026-01-01T00:00:00.000Z')`);
    const insertTiming = (receipt, receiptDigest, eventID, eventHash) => timingInsert.run(
      receiptDigest, receipt.assurance_profile, slotID, rootID, String(sequence),
      attestationDigest, signedRequestDigest, postcheckDigest, previousDigest,
      facts.bindingDigest, facts.runtimeDigest, facts.policyDigest, deadline,
      String(monotonic), receipt.observed_monotonic_ns, String(interval),
      String(allowedLateness), receipt.missed_intervals,
      receipt.next_deadline_monotonic_ns, eventID, eventHash, JSON.stringify(receipt),
    );
    if (exerciseTimingBoundaries) {
      for (const [label, boundary, digestOffset, hashOffset] of [
        ['deadline', deadlineValue, 208, 209],
        ['grace', deadlineValue + allowedLateness, 210, 211],
      ]) {
        const invalidReceipt = {
          ...timingReceipt,
          observed_monotonic_ns: String(boundary),
          missed_intervals: '1',
          next_deadline_monotonic_ns: String(deadlineValue + interval),
        };
        const invalidDigest = hex(rootOffset + digestOffset + sequence * 10);
        const invalidEventID = `event-commit-${label}-${rootID}-${sequence}`;
        const invalidEventHash = hex(rootOffset + hashOffset + sequence * 10);
        ledger(db, {
          id: invalidEventID, hash: invalidEventHash, actor: 'MINI/G0',
          type: 'SECTOR14_COMMIT_DEADLINE_EXPIRED',
          subjectType: 'SECTOR14_COMMIT_TIMING_RECEIPT',
          subjectID: invalidDigest, payloadDigest: invalidDigest,
        });
        assert.throws(
          () => insertTiming(invalidReceipt, invalidDigest, invalidEventID, invalidEventHash),
          /EXACT_LATE_ADMISSION_REQUIRED/,
        );
      }
      const substitutedReceipt = { ...timingReceipt, policy_digest: hex(995) };
      const substitutedDigest = hex(rootOffset + 212 + sequence * 10);
      const substitutedEventID = `event-commit-substitution-${rootID}-${sequence}`;
      const substitutedEventHash = hex(rootOffset + 213 + sequence * 10);
      ledger(db, {
        id: substitutedEventID, hash: substitutedEventHash, actor: 'MINI/G0',
        type: 'SECTOR14_COMMIT_DEADLINE_EXPIRED',
        subjectType: 'SECTOR14_COMMIT_TIMING_RECEIPT', subjectID: substitutedDigest,
        payloadDigest: substitutedDigest,
      });
      assert.throws(
        () => insertTiming(substitutedReceipt, substitutedDigest, substitutedEventID, substitutedEventHash),
        /EXACT_LATE_ADMISSION_REQUIRED/,
      );
    }
    const timingEventID = `event-commit-late-${rootID}-${sequence}`;
    const timingEventHash = hex(rootOffset + 206 + sequence * 10);
    ledger(db, {
      id: timingEventID, hash: timingEventHash, actor: 'MINI/G0',
      type: 'SECTOR14_COMMIT_DEADLINE_EXPIRED', subjectType: 'SECTOR14_COMMIT_TIMING_RECEIPT',
      subjectID: commitTimingDigest, payloadDigest: commitTimingDigest,
    });
    insertTiming(timingReceipt, commitTimingDigest, timingEventID, timingEventHash);
  }
  db.prepare(`UPDATE sector14_runtime_state SET
    writer_id='MINI/G0:test-writer',binding_id=?,boot_session_id='boot-session-1',
    aen_epoch_id='epoch-1',aen_fence='1',aen_event_head_sequence=?,aen_event_head_digest=?,
    last_sequence=?,last_continuity_kind='ADMITTED_ATTESTATION',last_slot_id=?,
    last_attestation_digest=?,last_monotonic_continuous_ns=?,
    next_deadline_monotonic_ns=?,local_state=?,updated_at='2026-01-01T00:00:00.000Z'
    WHERE root_id=?`).run(
    facts.bindingID, effectiveHeadSequence, effectiveHeadDigest, String(sequence), slotID, attestationDigest,
    String(monotonic), runtimeNextDeadline,
    runtimeLocalState, rootID,
  );
  return {
    slotID, slotDirectiveDigest,
    slotDirectiveAdmissionReceiptDigest: execution.directive_admission_receipt_digest,
    slotExecutionBindingReceiptDigest: execution.receipt_digest,
    slotExecutionProvenanceEvidenceDigest: execution.provenance_evidence_digest,
    deadline, headSequence: effectiveHeadSequence, headDigest: effectiveHeadDigest,
    sequence: String(sequence), monotonic: String(monotonic), attestationDigest, commitTimingDigest,
  };
}

test('v4 applies only after exact v1-v3 and passes SQLite integrity/foreign keys', () => {
  const db = database();
  db.exec(migration);
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  const latest = db.prepare('SELECT version,name FROM schema_migrations ORDER BY version').all().at(-1);
  assert.equal(latest.version, 4);
  assert.equal(latest.name, 'sector14_hardware_attestation_successor');
  db.exec('PRAGMA recursive_triggers=OFF');
  assert.throws(
    () => db.prepare("UPDATE schema_migrations SET name='forged' WHERE version=4").run(),
    /SCHEMA_MIGRATION_V4_IMMUTABLE/,
  );
  assert.throws(
    () => db.prepare('DELETE FROM schema_migrations WHERE version=4').run(),
    /SCHEMA_MIGRATION_V4_IMMUTABLE/,
  );
  assert.throws(
    () => db.prepare("INSERT OR REPLACE INTO schema_migrations VALUES(4,'forged','x')").run(),
    /SCHEMA_MIGRATION_V4_REPLACE_FORBIDDEN/,
  );
  db.exec('PRAGMA recursive_triggers=ON');
  db.close();
});

test('missing v3, conflicting v4, and reserved Sector14 object fail and roll back', () => {
  for (const fixture of [
    { withV3: false, expectedObjects: 0 },
    { conflictingV4: true, expectedObjects: 0 },
    { futureVersion: true, expectedObjects: 0 },
    { reservedObject: true, expectedObjects: 1 },
    { uppercaseReservedObject: true, expectedObjects: 0, expectedCaseInsensitiveObjects: 1 },
  ]) {
    const db = database(fixture);
    rollbackAfterFailure(db, () => db.exec(migration));
    assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name GLOB 'sector14_*'").get().n, fixture.expectedObjects);
    assert.equal(
      db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE lower(name) GLOB 'sector14_*'").get().n,
      fixture.expectedCaseInsensitiveObjects ?? fixture.expectedObjects,
    );
    db.close();
  }
});

test('INSERT OR REPLACE cannot bypass constitutional identities with recursive triggers and foreign keys disabled', () => {
  const db = database();
  db.exec(migration);
  const facts = authorizeAndActivate(db);
  const slot = admitGreenSlot(db, facts, {
    sequence: 1, previousDigest: 'GENESIS', attestationDigest: hex(480),
    monotonic: 1_000_000_000_000n, headSequence: 9, headDigest: hex(481),
  });
  const replaceFailure = {
    schema: 'agng.sector14.local-failure-observation.v1', slot_id: slot.slotID,
    error_code: 'REPLACE_GUARD_CANARY', error_message_digest: hex(482),
    observed_monotonic_ns: '1000000000001',
    state: 'LOCAL_FAILURE_RECORDED_NOT_ATTESTATION',
  };
  const replaceFailureDigest = digestCanonical(replaceFailure);
  ledger(db, {
    id: 'event-replace-failure-canary', hash: hex(483), actor: 'MINI/G0',
    type: 'SECTOR14_LOCAL_FAILURE_RECORDED',
    subjectType: 'SECTOR14_LOCAL_FAILURE_OBSERVATION',
    subjectID: replaceFailureDigest, payloadDigest: replaceFailureDigest,
  });
  db.prepare(`INSERT INTO sector14_local_failure_observations(
    observation_digest,slot_directive_digest,slot_id,binding_id,boot_session_id,
    error_code,error_message_digest,observed_monotonic_ns,state,ledger_event_id,
    ledger_event_hash,observation_json,created_at
  ) VALUES(?,?,?,?,'boot-session-1',?,?,?,'LOCAL_FAILURE_RECORDED_NOT_ATTESTATION',
    'event-replace-failure-canary',?,?, '2026-01-01T00:00:00.000Z')`).run(
    replaceFailureDigest, slot.slotDirectiveDigest, slot.slotID, facts.bindingID,
    replaceFailure.error_code, replaceFailure.error_message_digest,
    replaceFailure.observed_monotonic_ns, hex(483), JSON.stringify(replaceFailure),
  );
  db.exec('PRAGMA recursive_triggers=OFF; PRAGMA foreign_keys=OFF;');
  assert.equal(db.prepare('PRAGMA recursive_triggers').get().recursive_triggers, 0);
  assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 0);
  const protectedLedger = db.prepare("SELECT * FROM ledger_events WHERE event_id='event-cutover-prepared'").get();
  for (const attempt of [
    () => replaceExistingRow(db, 'owner_requests', 'request_id=?', ['request-activation'], { payload_digest: hex(9001) }),
    () => replaceExistingRow(db, 'owner_authorizations', 'authorization_id=?', [facts.activationAuthorization], { authorization_digest: hex(9002) }),
    () => replaceExistingRow(db, 'ledger_events', 'event_id=?', ['event-cutover-prepared'], { payload_digest: hex(9003) }),
    () => db.prepare(`INSERT OR REPLACE INTO ledger_events(
      seq,event_id,previous_hash,event_hash,occurred_at,actor,event_type,
      subject_type,subject_id,payload_json,payload_digest
    ) VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(
      protectedLedger.seq, 'event-replace-by-seq', protectedLedger.previous_hash,
      hex(90031), protectedLedger.occurred_at, protectedLedger.actor,
      protectedLedger.event_type, protectedLedger.subject_type,
      protectedLedger.subject_id, protectedLedger.payload_json, hex(90032),
    ),
    () => replaceExistingRow(db, 'sector14_protocol_control', 'singleton_id=1', [], { mode: 'STAGED' }),
    () => replaceExistingRow(db, 'sector14_host_bindings', 'binding_id=?', [facts.bindingID], { policy_digest: hex(9004) }),
    () => replaceExistingRow(db, 'sector14_runtime_state', 'root_id=?', ['A0'], { last_sequence: '0' }),
    () => replaceExistingRow(db, 'sector14_authorization_state_events', 'state_event_digest=?', [facts.activationStateEventDigest], { authorization_state: 'REVOKED' }),
    () => replaceExistingRow(db, 'sector14_cutover_preparations', 'preparation_digest=?', [facts.cutoverPreparationDigest], { state: 'REVOKED' }),
    () => replaceExistingRow(db, 'sector14_attestation_slots', 'slot_id=? AND root_id=?', [slot.slotID, 'A0'], { state: 'DUE' }),
    () => replaceExistingRow(db, 'sector14_durable_slot_directives', 'directive_digest=?', [slot.slotDirectiveDigest], { deadline_monotonic_ns: '1' }),
    () => replaceExistingRow(db, 'sector14_durable_slot_directive_admission_receipts', 'receipt_digest=?', [slot.slotDirectiveAdmissionReceiptDigest], { post_admission_aen_event_head_digest: hex(90041) }),
    () => replaceExistingRow(db, 'sector14_predecessor_anchor_validation_admissions', 'validation_admission_digest=?', [facts.anchorValidationAdmissionDigest], { state: 'FORGED' }),
    () => replaceExistingRow(db, 'sector14_predecessor_anchor_adoptions', 'adoption_digest=?', [facts.anchorAdoptionDigest], { host_binding_digest: hex(90042) }),
    () => replaceExistingRow(db, 'sector14_adopted_predecessor_finality_anchors', 'anchor_digest=?', [facts.adoptedAnchorDigest], { trusted_height: '999' }),
    () => replaceExistingRow(db, 'sector14_finality_ancestry_validation_admissions', 'directive_digest=?', [slot.slotDirectiveDigest], { selected_height: '999' }),
    () => replaceExistingRow(db, 'sector14_slot_execution_binding_receipts', 'receipt_digest=?', [slot.slotExecutionBindingReceiptDigest], { finalized_height: '999' }),
    () => replaceExistingRow(db, 'sector14_slot_execution_provenance_evidence', 'evidence_digest=?', [slot.slotExecutionProvenanceEvidenceDigest], { finality_source_kind: 'SECTOR14_VALIDATED_FINALITY' }),
    () => replaceExistingRow(db, 'sector14_evidence_manifest_slot_bindings', 'slot_id=?', [slot.slotID], { finality_provenance_digest: hex(90043) }),
    () => replaceExistingRow(db, 'sector14_hardware_attestations', 'attestation_digest=?', [slot.attestationDigest], { admission_state: 'REJECTED' }),
    () => replaceExistingRow(db, 'sector14_local_failure_observations', 'observation_digest=?', [replaceFailureDigest], { error_code: 'FORGED' }),
  ]) assert.throws(attempt, /REPLACE_FORBIDDEN|CURRENT_LEDGER_HEAD/);
  assert.throws(
    () => db.prepare("UPDATE ledger_events SET payload_digest=? WHERE event_id='event-cutover-prepared'").run(hex(9005)),
    /LEDGER_EVENT_UPDATE_FORBIDDEN/,
  );
  assert.throws(
    () => db.prepare("DELETE FROM ledger_events WHERE event_id='event-cutover-prepared'").run(),
    /LEDGER_EVENT_DELETE_FORBIDDEN/,
  );
  db.close();
});

test('Owner/root authorization, immutable slots, runtime anti-rollback, and typed finality are enforced', () => {
  const db = database();
  db.exec(migration);
  assert.throws(() => db.prepare(`UPDATE sector14_protocol_control SET
    mode='ENFORCED',legacy_nonce_enabled=0,single_writer_id='MINI/G0:forged',
    policy_digest=?,cutover_digest=?,owner_authorization_id='forged',
    cutover_ledger_event_id='forged',cutover_ledger_event_hash=?,activated_at='x'
    WHERE singleton_id=1`).run(hex(1), hex(2), hex(3)), /AUTHORIZATION_REQUIRED/);

  const facts = authorizeAndActivate(db);
  assert.equal(db.prepare('SELECT state FROM sector14_host_bindings').get().state, 'CURRENT');
  assert.equal(db.prepare('SELECT mode FROM sector14_protocol_control').get().mode, 'ENFORCED');
  assert.equal(db.prepare('SELECT runtime_convergence_state FROM sector14_protocol_control').get().runtime_convergence_state, 'CONVERGED');
  assert.equal(db.prepare('SELECT count(*) AS n FROM sector14_cutover_preparations').get().n, 1);
  assert.equal(db.prepare('SELECT count(*) AS n FROM sector14_cutover_convergence_receipts').get().n, 2);
  assert.match(
    db.prepare("SELECT sql FROM sqlite_master WHERE type='index' AND name='sector14_one_current_host_binding'").get().sql,
    /\(1\).*WHERE state = 'CURRENT'/s,
  );
  assert.equal(db.prepare('SELECT count(*) AS n FROM sector14_final_activation_records').get().n, 0);
  assert.throws(() => db.exec("DELETE FROM sector14_runtime_state WHERE root_id='A0'"), /cannot be deleted/);
  assert.throws(() => db.exec("UPDATE sector14_host_bindings SET policy_digest='aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' WHERE binding_id='binding-1'"), /IMMUTABLE|INVALID_TRANSITION/);

  assert.throws(() => admitGreenSlot(db, facts, {
    rootID: 'G0', sequence: 98, previousDigest: 'GENESIS', attestationDigest: hex(589),
    monotonic: 8_000_000_000_000n, headSequence: 18, headDigest: hex(588),
    omitAdmissionEvent: true,
  }), /CANONICAL_ADMISSION_JOIN_REQUIRED|FOREIGN KEY/);
  assert.equal(db.prepare("SELECT last_sequence FROM sector14_runtime_state WHERE root_id='G0'").get().last_sequence, '0');

  const first = admitGreenSlot(db, facts, {
    sequence: 1, previousDigest: 'GENESIS', attestationDigest: hex(500),
    monotonic: 1_000_000_000_000n, headSequence: 10, headDigest: hex(501),
  });
  assert.throws(() => db.prepare("UPDATE sector14_attestation_slots SET sequence='9',state='SIGNED' WHERE slot_id=? AND root_id='A0'").run(first.slotID), /SLOT_CORE_IMMUTABLE|SLOT_INVALID_FORWARD_TRANSITION/);
  assert.throws(() => db.prepare("DELETE FROM sector14_attestation_slots WHERE slot_id=? AND root_id='A0'").run(first.slotID), /cannot be deleted/);
  const second = admitGreenSlot(db, facts, {
    sequence: 2, previousDigest: first.attestationDigest, attestationDigest: hex(502),
    monotonic: 2_000_000_000_000n, headSequence: 11, headDigest: hex(503),
  });
  assert.throws(() => db.prepare(`UPDATE sector14_runtime_state SET
    writer_id='MINI/G0:test-writer',binding_id=?,boot_session_id='boot-session-1',
    aen_epoch_id='epoch-1',aen_fence='1',aen_event_head_sequence='10',aen_event_head_digest=?,
    last_sequence='1',last_continuity_kind='ADMITTED_ATTESTATION',last_slot_id=?,
    last_attestation_digest=?,last_monotonic_continuous_ns=?,
    next_deadline_monotonic_ns=?,local_state='LOCAL_HW_GREEN',updated_at='x' WHERE root_id='A0'`).run(
    facts.bindingID, first.headDigest, first.slotID, first.attestationDigest, first.monotonic, first.deadline,
  ), /G0_SINGLE_WRITER_REQUIRED_FOR_GREEN|RUNTIME_EVIDENCE_ADVANCE_REQUIRES_CURRENT_LEDGER_HEAD/);
  assert.equal(db.prepare("SELECT last_sequence FROM sector14_runtime_state WHERE root_id='A0'").get().last_sequence, second.sequence);

  assert.throws(() => db.prepare("UPDATE sector14_runtime_state SET writer_id='MINI/G0:test-writer',local_state='LOCAL_HW_RED',updated_at='x' WHERE root_id='A0'").run(), /STATE_ONLY_DOWNGRADE_REQUIRES_CURRENT_LEDGER_EVIDENCE/);
  assert.equal(db.prepare("SELECT local_state FROM sector14_runtime_state WHERE root_id='A0'").get().local_state, 'LOCAL_HW_GREEN');
  assert.throws(() => db.prepare(`UPDATE sector14_runtime_state SET
    writer_id='MINI/G0:test-writer',last_sequence='0',last_continuity_kind=NULL,
    last_slot_id=NULL,last_attestation_digest=NULL,
    last_monotonic_continuous_ns=NULL,next_deadline_monotonic_ns=NULL,
    local_state='LOCAL_HW_RED',updated_at='x' WHERE root_id='A0'`).run(), /ADVANCE_REQUIRES_ADMITTED_EVIDENCE|RUNTIME_EVIDENCE_ADVANCE_REQUIRES_CURRENT_LEDGER_HEAD/);

  const admittedRed = admitGreenSlot(db, facts, {
    rootID: 'A0', sequence: 3, previousDigest: second.attestationDigest,
    attestationDigest: hex(508), monotonic: 2_500_000_000_000n,
    headSequence: 12, headDigest: hex(509), runtimeLocalState: 'LOCAL_HW_RED',
    commitTimingObserved: 6_220_000_000_001n, exerciseTimingBoundaries: true,
  });
  assert.ok(admittedRed.commitTimingDigest);
  assert.deepEqual(
    { ...db.prepare("SELECT local_state,last_sequence,last_attestation_digest FROM sector14_runtime_state WHERE root_id='A0'").get() },
    { local_state: 'LOCAL_HW_RED', last_sequence: '3', last_attestation_digest: admittedRed.attestationDigest },
  );

  assert.throws(() => db.prepare(
    "UPDATE owner_authorizations SET expires_at='2000-01-01T00:00:00.000Z' WHERE authorization_id=?",
  ).run(facts.standingAuthorization), /REFERENCED_OWNER_AUTHORIZATION_IMMUTABLE/);

  const sharedTriadEvidenceDigest = hex(514);
  const triadA0 = admitGreenSlot(db, facts, {
    rootID: 'A0', sequence: 4, previousDigest: admittedRed.attestationDigest,
    attestationDigest: hex(510), monotonic: 3_000_000_000_000n,
    headSequence: 13, headDigest: hex(511), evidenceManifestDigest: sharedTriadEvidenceDigest,
  });
  const triadC0 = admitGreenSlot(db, facts, {
    rootID: 'C0', sequence: 4, previousDigest: 'GENESIS',
    attestationDigest: hex(512), monotonic: 3_000_000_000_000n,
    headSequence: 13, headDigest: hex(511), evidenceManifestDigest: sharedTriadEvidenceDigest,
  });
  const triadG0 = admitGreenSlot(db, facts, {
    rootID: 'G0', sequence: 4, previousDigest: 'GENESIS',
    attestationDigest: hex(513), monotonic: 3_000_000_000_000n,
    headSequence: 13, headDigest: hex(511), evidenceManifestDigest: sharedTriadEvidenceDigest,
  });
  const slotClock = admitSlotClock(db, facts, {
    a0: triadA0, c0: triadC0, g0: triadG0,
    observedMonotonic: 3_000_000_100_000n,
  });
  const refreshSubjectDigest = hex(529);
  const firstRefreshableAuthority = admitAuthorizationStatus(db, facts, {
    purpose: 'SLOT_START', effectSubjectType: 'DURABLE_SLOT_DIRECTIVE',
    effectSubjectDigest: refreshSubjectDigest,
    checkedMonotonic: 3_000_000_100_001n, headSequence: triadA0.headSequence,
    headDigest: triadA0.headDigest, suffix: 297,
  });
  const refreshedSlotAuthority = admitAuthorizationStatus(db, facts, {
    purpose: 'SLOT_START', effectSubjectType: 'DURABLE_SLOT_DIRECTIVE',
    effectSubjectDigest: refreshSubjectDigest,
    checkedMonotonic: 3_000_000_100_002n, headSequence: triadA0.headSequence,
    headDigest: triadA0.headDigest, suffix: 299,
  });
  assert.notEqual(refreshedSlotAuthority.receiptDigest, firstRefreshableAuthority.receiptDigest);
  assert.equal(db.prepare(`SELECT count(*) AS n FROM sector14_authorization_status_receipts
    WHERE purpose='SLOT_START' AND effect_subject_digest=?`).get(refreshSubjectDigest).n, 2);

  const aggregateAdmissionRecord = {
    schema: 'agng.sector14.aggregate-admission-record.v1',
    state: 'G0_AGGREGATE_ADMITTED',
    slot_id: triadA0.slotID,
    binding_id: facts.bindingID,
    local_triad_digest: slotClock.localTriadDigest,
    slot_admission_clock_receipt_digest: slotClock.receiptDigest,
    authorization_status_receipt_digest: slotClock.authority.receiptDigest,
    a0_attestation_digest: triadA0.attestationDigest,
    c0_attestation_digest: triadC0.attestationDigest,
    g0_attestation_digest: triadG0.attestationDigest,
  };
  const aggregateAdmissionDigest = digestCanonical(aggregateAdmissionRecord);
  const aggregateEventHash = hex(596);
  ledger(db, {
    id: 'event-aggregate-admitted', hash: aggregateEventHash, actor: 'MINI/G0',
    type: 'SECTOR14_TRIAD_AGGREGATE_ADMITTED', subjectType: 'SECTOR14_ATTESTATION_TRIAD',
    subjectID: aggregateAdmissionDigest, payloadDigest: aggregateAdmissionDigest,
  });
  const aggregateInsert = db.prepare(`INSERT INTO sector14_aggregate_admissions(
    aggregate_admission_digest,slot_id,binding_id,local_triad_digest,
    slot_admission_clock_receipt_digest,authorization_status_receipt_digest,
    a0_attestation_digest,c0_attestation_digest,g0_attestation_digest,
    admission_ledger_event_id,admission_ledger_event_hash,admission_json,created_at
  ) VALUES(?,?,?,?,?,?,?,?,?,'event-aggregate-admitted',?,?,'2026-01-01T00:00:00.000Z')`);
  const aggregateArgs = [
    aggregateAdmissionDigest, triadA0.slotID, facts.bindingID, slotClock.localTriadDigest,
    slotClock.receiptDigest, slotClock.authority.receiptDigest,
    triadA0.attestationDigest, triadC0.attestationDigest, triadG0.attestationDigest,
    aggregateEventHash, JSON.stringify(aggregateAdmissionRecord),
  ];
  db.exec('SAVEPOINT revoke_between_status_and_effect');
  revokeAuthorization(db, facts, { suffix: 41 });
  assert.throws(() => admitAuthorizationStatus(db, facts, {
    purpose: 'SLOT_COMMIT', effectSubjectType: 'LOCAL_TRIAD',
    effectSubjectDigest: slotClock.localTriadDigest,
    checkedMonotonic: 3_000_000_100_002n, headSequence: triadA0.headSequence,
    headDigest: triadA0.headDigest, suffix: 298,
  }), /FRESH_CURRENT_AUTHORIZATION_STATUS_REQUIRED/);
  assert.throws(() => aggregateInsert.run(...aggregateArgs), /EXACT_TRIAD_REQUIRED|CURRENT_LEDGER_HEAD/);
  db.exec('ROLLBACK TO revoke_between_status_and_effect');
  db.exec('RELEASE revoke_between_status_and_effect');
  aggregateInsert.run(...aggregateArgs);

  const rootCommitments = {};
  for (const [index, [rootID, triad]] of Object.entries({ A0: triadA0, C0: triadC0, G0: triadG0 }).entries()) {
    const evidence = db.prepare(`SELECT attestation.*, slot.sequence, slot.boot_session_id,
      precheck.policy_digest, postcheck.signer_key_fingerprint
      FROM sector14_hardware_attestations AS attestation
      JOIN sector14_attestation_slots AS slot ON slot.slot_id=attestation.slot_id AND slot.root_id=attestation.root_id
      JOIN sector14_precheck_receipts AS precheck ON precheck.receipt_digest=attestation.precheck_receipt_digest
      JOIN sector14_postcheck_receipts AS postcheck ON postcheck.receipt_digest=attestation.postcheck_receipt_digest
      WHERE attestation.attestation_digest=?`).get(triad.attestationDigest);
    const body = {
      schema: 'agng.sector14.public-commitment.v1',
      assurance_profile: 'HOST_ASSISTED_HARDWARE_BACKED_ATTESTATION_NOT_CONFIDENTIAL_TEE',
      attestation_digest: triad.attestationDigest,
      signed_request_digest: evidence.signed_request_digest,
      signer_key_fingerprint: evidence.signer_key_fingerprint,
      host_id_digest: digestCanonical('mini-1'),
      host_binding_digest: evidence.host_binding_digest,
      boot_session_digest: digestCanonical(evidence.boot_session_id),
      slot_id: triad.slotID,
      root_id: rootID,
      sequence: evidence.sequence,
      observed_utc: evidence.observed_utc,
      local_state: 'LOCAL_HW_GREEN',
      postcheck_state: 'LOCAL_HW_GREEN',
      policy_digest: evidence.policy_digest,
      evidence_manifest_digest: evidence.evidence_manifest_digest,
      aen_epoch_id: evidence.aen_epoch_id,
      aen_fence: evidence.aen_fence,
      aen_event_head_sequence: evidence.aen_event_head_sequence,
      aen_event_head_digest: evidence.aen_event_head_digest,
      predecessor_chain_anchor: {
        state: 'PREDECESSOR_CHAIN_FINAL_GREEN', chain_id: evidence.chain_id,
        height: evidence.finalized_height, block_hash: evidence.finalized_block_hash,
      },
    };
    const commitment = { ...body, commitment_digest: digestCanonical(body) };
    const eventID = `event-root-commitment-${rootID}`;
    const eventHash = hex(601 + index);
    ledger(db, {
      id: eventID, hash: eventHash, actor: 'MINI/G0',
      type: 'SECTOR14_ROOT_PUBLIC_COMMITMENT_ADMITTED',
      subjectType: 'SECTOR14_ROOT_PUBLIC_COMMITMENT',
      subjectID: commitment.commitment_digest, payloadDigest: commitment.commitment_digest,
    });
    db.prepare(`INSERT INTO sector14_public_commitments(
      commitment_digest,slot_id,commitment_kind,root_id,subject_digest,payload_json,
      classification,admission_ledger_event_id,admission_ledger_event_hash,created_at
    ) VALUES(?,?,'ROOT',?,?,?,'PUBLIC_REDACTED_COMMITMENT',?,?,
      '2026-01-01T00:00:00.000Z')`).run(
      commitment.commitment_digest, triad.slotID, rootID, triad.attestationDigest,
      JSON.stringify(commitment), eventID, eventHash,
    );
    rootCommitments[rootID] = commitment;
  }
  const firstRoot = rootCommitments.A0;
  const aggregateCommitmentBody = {
    schema: 'agng.sector14.aggregate-public-commitment.v1',
    assurance_profile: 'HOST_ASSISTED_HARDWARE_BACKED_ATTESTATION_NOT_CONFIDENTIAL_TEE',
    slot_id: triadA0.slotID,
    sequence: firstRoot.sequence,
    boot_session_digest: firstRoot.boot_session_digest,
    signer_key_fingerprint: firstRoot.signer_key_fingerprint,
    host_binding_digest: firstRoot.host_binding_digest,
    aen_epoch_id: firstRoot.aen_epoch_id,
    aen_fence: firstRoot.aen_fence,
    aen_event_head_sequence: firstRoot.aen_event_head_sequence,
    aen_event_head_digest: firstRoot.aen_event_head_digest,
    policy_digest: firstRoot.policy_digest,
    evidence_manifest_digest: firstRoot.evidence_manifest_digest,
    predecessor_chain_anchor: firstRoot.predecessor_chain_anchor,
    chain_state: 'CHAIN_PENDING',
    root_commitment_digests: ['A0', 'C0', 'G0'].map((rootID) => ({
      root_id: rootID, commitment_digest: rootCommitments[rootID].commitment_digest,
      local_state: 'LOCAL_HW_GREEN',
    })),
    aggregate_state: 'AEN_HOURLY_ATTESTATION_LOCAL_GREEN_CHAIN_PENDING',
  };
  const commitmentDigest = digestCanonical(aggregateCommitmentBody);
  const aggregateCommitment = { ...aggregateCommitmentBody, aggregate_commitment_digest: commitmentDigest };
  ledger(db, {
    id: 'event-aggregate-commitment', hash: hex(604), actor: 'MINI/G0',
    type: 'SECTOR14_AGGREGATE_PUBLIC_COMMITMENT_ADMITTED',
    subjectType: 'SECTOR14_AGGREGATE_PUBLIC_COMMITMENT',
    subjectID: commitmentDigest, payloadDigest: commitmentDigest,
  });
  assert.throws(() => db.prepare(`INSERT INTO sector14_public_commitments(
    commitment_digest,slot_id,commitment_kind,root_id,subject_digest,payload_json,
    classification,admission_ledger_event_id,admission_ledger_event_hash,created_at
  ) VALUES(?,?,'AGGREGATE',NULL,?,?,'PUBLIC_REDACTED_COMMITMENT',
    'event-aggregate-commitment',?,'2026-01-01T00:00:00.000Z')`).run(
    commitmentDigest, triadA0.slotID, aggregateAdmissionDigest, '{}', hex(604),
  ), /PUBLIC_COMMITMENT_EXACT_PROJECTION/);
  db.prepare(`INSERT INTO sector14_public_commitments(
    commitment_digest,slot_id,commitment_kind,root_id,subject_digest,payload_json,
    classification,admission_ledger_event_id,admission_ledger_event_hash,created_at
  ) VALUES(?,?,'AGGREGATE',NULL,?,?,'PUBLIC_REDACTED_COMMITMENT',
    'event-aggregate-commitment',?,'2026-01-01T00:00:00.000Z')`).run(
    commitmentDigest, triadA0.slotID, aggregateAdmissionDigest,
    JSON.stringify(aggregateCommitment), hex(604),
  );
  const fullSector125FinalityReceipt = {
    schemaVersion: '1.0',
    documentClass: 'SECTOR12_5_CHAIN_FINALITY_RECEIPT',
    protocol: 'AGNG-SECTOR12.5-AIR-AEN-PUBLICATION-RING/1.0.0',
    finalityId: `s125final_${'e'.repeat(32)}`,
    attemptId: `s125attempt_${'d'.repeat(32)}`,
    releaseSha256: hex(617),
    txHash: hex(615).toUpperCase(),
    chainId: 'aen-test-1',
    observedAtUtc: '2026-01-01T00:00:00.000Z',
    commit: {
      height: '1', blockHash: hex(606).toUpperCase(), txIndex: 0, code: 0,
      gasWanted: '100000', gasUsed: '81234', txResultSha256: hex(619),
    },
    stateReadback: {
      queryDescriptorSha256: hex(620), expectedValueSha256: hex(621),
      observedValueSha256: hex(621), proofOpsSha256: hex(622), queryHeight: '1',
    },
    lightClient: {
      verified: true, trustedHeight: '1', trustedHash: hex(623).toUpperCase(),
      verifiedHeaderHeight: '2', verifiedHeaderHash: hex(624).toUpperCase(),
      witnessIds: ['node-2', 'node-3'],
    },
    nextHeader: { height: '2', appHash: hex(607).toUpperCase(), verified: true },
    closure: {
      state: 'AEN_COSMOS_EVENT_FINAL', rootEndpoint: 'MINI/G0',
      writeForwardReceiptSha256: hex(625),
    },
    authorityAssertions: {
      blockCommitted: true, applicationStateProved: true,
      airApprovalGranted: false, standingWriteAuthorityCreated: false,
    },
  };
  const publicationReleaseSubject = {
    schema: 'agng.sector14.publication-release-subject.v1',
    aggregate_commitment_digest: commitmentDigest,
    release_digest: fullSector125FinalityReceipt.releaseSha256,
  };
  const publicationReleaseSubjectDigest = digestCanonical(publicationReleaseSubject);
  ledger(db, {
    id: 'event-publication-release-bound', hash: hex(626), actor: 'MINI/G0',
    type: 'SECTOR14_PUBLICATION_RELEASE_BOUND', subjectType: 'SECTOR12_5_PUBLICATION_RELEASE',
    subjectID: publicationReleaseSubjectDigest, payloadDigest: publicationReleaseSubjectDigest,
  });
  db.prepare(`INSERT INTO sector14_publication_release_subjects(
    subject_digest,aggregate_commitment_digest,release_digest,subject_json,
    ledger_event_id,ledger_event_hash,created_at
  ) VALUES(?,?,?,?,'event-publication-release-bound',?,'2026-01-01T00:00:00.000Z')`).run(
    publicationReleaseSubjectDigest, commitmentDigest, fullSector125FinalityReceipt.releaseSha256,
    JSON.stringify(publicationReleaseSubject), hex(626),
  );
  const publicationObservedMonotonic = 3_000_000_200_000n;
  const publicationAuthority = admitAuthorizationStatus(db, facts, {
    purpose: 'PUBLICATION_RELEASE', effectSubjectType: 'SECTOR12_5_PUBLICATION_RELEASE',
    effectSubjectDigest: publicationReleaseSubjectDigest,
    checkedMonotonic: publicationObservedMonotonic, headSequence: triadA0.headSequence,
    headDigest: triadA0.headDigest, suffix: 202,
  });
  const fullSector125FinalityReceiptDigest = digestCanonical(fullSector125FinalityReceipt);
  const insertFullSector125Finality = db.prepare(`INSERT INTO sector14_sector12_5_full_finality_receipts(
    receipt_digest,finality_id,attempt_id,release_sha256,tx_hash,chain_id,observed_at_utc,
    commit_height,commit_block_hash,commit_tx_index,commit_code,commit_gas_wanted,
    commit_gas_used,commit_tx_result_sha256,query_descriptor_sha256,
    expected_value_sha256,observed_value_sha256,proof_ops_sha256,query_height,
    trusted_height,trusted_hash,verified_header_height,verified_header_hash,
    witness_ids_json,next_header_height,next_header_app_hash,closure_root_endpoint,
    write_forward_receipt_sha256,receipt_json,created_at
  ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,
    '2026-01-01T00:00:00.000Z')`);
  const fullArgs = [
    fullSector125FinalityReceiptDigest, fullSector125FinalityReceipt.finalityId,
    fullSector125FinalityReceipt.attemptId, fullSector125FinalityReceipt.releaseSha256,
    fullSector125FinalityReceipt.txHash, fullSector125FinalityReceipt.chainId,
    fullSector125FinalityReceipt.observedAtUtc, fullSector125FinalityReceipt.commit.height,
    fullSector125FinalityReceipt.commit.blockHash, fullSector125FinalityReceipt.commit.txIndex,
    fullSector125FinalityReceipt.commit.code, fullSector125FinalityReceipt.commit.gasWanted,
    fullSector125FinalityReceipt.commit.gasUsed,
    fullSector125FinalityReceipt.commit.txResultSha256,
    fullSector125FinalityReceipt.stateReadback.queryDescriptorSha256,
    fullSector125FinalityReceipt.stateReadback.expectedValueSha256,
    fullSector125FinalityReceipt.stateReadback.observedValueSha256,
    fullSector125FinalityReceipt.stateReadback.proofOpsSha256,
    fullSector125FinalityReceipt.stateReadback.queryHeight,
    fullSector125FinalityReceipt.lightClient.trustedHeight,
    fullSector125FinalityReceipt.lightClient.trustedHash,
    fullSector125FinalityReceipt.lightClient.verifiedHeaderHeight,
    fullSector125FinalityReceipt.lightClient.verifiedHeaderHash,
    JSON.stringify(fullSector125FinalityReceipt.lightClient.witnessIds),
    fullSector125FinalityReceipt.nextHeader.height,
    fullSector125FinalityReceipt.nextHeader.appHash,
    fullSector125FinalityReceipt.closure.rootEndpoint,
    fullSector125FinalityReceipt.closure.writeForwardReceiptSha256,
  ];
  assert.throws(
    () => insertFullSector125Finality.run(...fullArgs, JSON.stringify({
      ...fullSector125FinalityReceipt,
      stateReadback: {
        ...fullSector125FinalityReceipt.stateReadback,
        observedValueSha256: hex(999),
      },
    })),
    /ACTUAL_FULL_SECTOR12_5_FINALITY_RECEIPT_REQUIRED/,
  );
  insertFullSector125Finality.run(...fullArgs, JSON.stringify(fullSector125FinalityReceipt));
  const finalityReceipt = {
    schema: 'agng.sector14.aggregate-chain-finality-receipt.v1',
    aggregate_commitment_digest: commitmentDigest,
    status: 'CHAIN_FINAL_GREEN',
    chain_id: fullSector125FinalityReceipt.chainId,
    height: fullSector125FinalityReceipt.commit.height,
    block_hash: fullSector125FinalityReceipt.commit.blockHash.toLowerCase(),
    app_hash: fullSector125FinalityReceipt.nextHeader.appHash.toLowerCase(),
    tx_hash: fullSector125FinalityReceipt.txHash.toLowerCase(),
    committed_code: 0,
    application_readback_verified: true,
    header_app_hash_verified: true,
    sector12_5_observed_at_utc: '2026-01-01T00:00:00.000Z',
    sector12_5_binding_digest: facts.sector125Digest,
    sector12_5_full_finality_receipt_digest: fullSector125FinalityReceiptDigest,
    sector12_5_validation_bundle_digest: hex(616),
    sector12_5_release_digest: fullSector125FinalityReceipt.releaseSha256,
    sector12_5_attempt_digest: hex(618),
  };
  const finalityReceiptDigest = digestCanonical(finalityReceipt);
  db.prepare(`INSERT INTO sector14_chain_finality_receipts(
    receipt_digest,aggregate_commitment_digest,status,chain_id,height,block_hash,
    app_hash,tx_hash,committed_code,application_readback_verified,
    header_app_hash_verified,sector12_5_observed_at_utc,sector12_5_binding_digest,
    sector12_5_full_finality_receipt_digest,sector12_5_validation_bundle_digest,
    sector12_5_release_digest,sector12_5_attempt_digest,receipt_json,created_at
  ) VALUES(?,?,'CHAIN_FINAL_GREEN',?,?,?,?,?,0,1,1,?,?,?,?,?,?,?,
    '2026-01-01T00:00:00.000Z')`).run(
    finalityReceiptDigest, commitmentDigest, finalityReceipt.chain_id,
    finalityReceipt.height, finalityReceipt.block_hash, finalityReceipt.app_hash,
    finalityReceipt.tx_hash, finalityReceipt.sector12_5_observed_at_utc, facts.sector125Digest,
    fullSector125FinalityReceiptDigest, finalityReceipt.sector12_5_validation_bundle_digest,
    finalityReceipt.sector12_5_release_digest, finalityReceipt.sector12_5_attempt_digest,
    JSON.stringify(finalityReceipt),
  );
  assert.throws(() => db.prepare(`INSERT INTO sector14_publication_events(
    event_id,commitment_digest,event_ordinal,state,evidence_digest,
    validation_admission_digest,evidence_json,cosmos_tx_hash,committed_height,
    committed_block_hash,created_at
  ) VALUES('event-final-forged',?,1,'CHAIN_FINAL',?,NULL,'{}','tx','1',?,
    '2026-01-01T00:00:00.000Z')`).run(
    commitmentDigest, finalityReceiptDigest, finalityReceipt.block_hash,
  ), /CHECK constraint|TYPED_RECEIPT_REQUIRED/);
  const finalityValidation = {
    schema: 'agng.sector14.sector12_5-finality-validation-admission.v1',
    finality_receipt_digest: finalityReceiptDigest,
    full_sector12_5_receipt_digest: fullSector125FinalityReceiptDigest,
    commitment_digest: commitmentDigest,
    sector12_5_binding_digest: facts.sector125Digest,
    signed_validation_wrapper_digest: hex(608),
    validation_receipt_digest: hex(609),
    finalized_aggregate_digest: aggregateAdmissionDigest,
    finality_adapter_executable_digest: facts.finalityAdapterExecutableDigest,
    finality_adapter_configuration_digest: facts.finalityAdapterConfigurationDigest,
    verification_key_fingerprint: facts.finalityKey,
    state: 'SECTOR12_5_FINALITY_CRYPTOGRAPHICALLY_VALIDATED',
  };
  const finalityValidationAdmissionDigest = digestCanonical(finalityValidation);
  const finalityValidationEventHash = hex(613);
  ledger(db, {
    id: 'event-finality-validated', hash: finalityValidationEventHash, actor: 'MINI/G0',
    type: 'SECTOR14_SECTOR12_5_FINALITY_VALIDATED',
    subjectType: 'SECTOR14_FINALITY_VALIDATION_ADMISSION',
    subjectID: finalityValidationAdmissionDigest, payloadDigest: finalityValidationAdmissionDigest,
  });
  const insertFinalityValidation = db.prepare(`INSERT INTO sector14_finality_validation_admissions(
    validation_admission_digest,finality_receipt_digest,full_sector12_5_receipt_digest,commitment_digest,
    sector12_5_binding_digest,signed_validation_wrapper_digest,validation_receipt_digest,
    finalized_aggregate_digest,finality_adapter_executable_digest,
    finality_adapter_configuration_digest,verification_key_fingerprint,state,
    ledger_event_id,ledger_event_hash,validation_json,created_at
  ) VALUES(?,?,?,?,?,?,?,?,?,?,?,'SECTOR12_5_FINALITY_CRYPTOGRAPHICALLY_VALIDATED',
    'event-finality-validated',?,?,'2026-01-01T00:00:00.000Z')`);
  assert.throws(() => insertFinalityValidation.run(
    finalityValidationAdmissionDigest, finalityReceiptDigest, fullSector125FinalityReceiptDigest, commitmentDigest,
    facts.sector125Digest, finalityValidation.signed_validation_wrapper_digest,
    finalityValidation.validation_receipt_digest, aggregateAdmissionDigest,
    facts.finalityAdapterExecutableDigest, facts.finalityAdapterConfigurationDigest,
    facts.finalityKey, finalityValidationEventHash, '{}',
  ), /FINALITY_MEASURED_VALIDATION_ADMISSION_REQUIRED/);
  insertFinalityValidation.run(
    finalityValidationAdmissionDigest, finalityReceiptDigest, fullSector125FinalityReceiptDigest, commitmentDigest,
    facts.sector125Digest, finalityValidation.signed_validation_wrapper_digest,
    finalityValidation.validation_receipt_digest, aggregateAdmissionDigest,
    facts.finalityAdapterExecutableDigest, facts.finalityAdapterConfigurationDigest,
    facts.finalityKey, finalityValidationEventHash, JSON.stringify(finalityValidation),
  );
  const finalityDeadlineMonotonic = BigInt(slotClock.payload.observed_monotonic_ns) + 1_800_000_000_000n;
  const finalityObservedMonotonic = finalityDeadlineMonotonic;
  const finalityTimingPayload = {
    protocol: 'AGNG-SECTOR14-FINALITY-TIMING/1.0',
    state: 'FINALITY_TIMING_DECIDED',
    slot_id: triadA0.slotID,
    sequence: triadA0.sequence,
    aggregate_commitment_digest: commitmentDigest,
    finalized_aggregate_digest: aggregateAdmissionDigest,
    publication_release_digest: fullSector125FinalityReceipt.releaseSha256,
    slot_admission_clock_receipt_digest: slotClock.receiptDigest,
    publication_authorization_status_receipt_digest: publicationAuthority.receiptDigest,
    publication_observed_boot_session_id: 'boot-session-1',
    publication_observed_monotonic_ns: String(publicationObservedMonotonic),
    publication_observed_at_utc: '2026-01-01T00:00:00.000Z',
    publication_aen_event_head_sequence: triadA0.headSequence,
    publication_aen_event_head_digest: triadA0.headDigest,
    publication_admission_digest: aggregateAdmissionDigest,
    local_admission_boot_session_id: 'boot-session-1',
    local_admission_observed_monotonic_ns: slotClock.payload.observed_monotonic_ns,
    allowed_finality_latency_ns: '1800000000000',
    finality_receipt_digest: finalityReceiptDigest,
    finality_validation_admission_digest: finalityValidationAdmissionDigest,
    finality_observed_boot_session_id: 'boot-session-1',
    finality_observed_monotonic_ns: String(finalityObservedMonotonic),
    finality_observed_at_utc: '2026-01-01T00:00:00.000Z',
    deadline_monotonic_ns: String(finalityDeadlineMonotonic),
    host_binding_digest: facts.bindingDigest,
    runtime_binding_digest: facts.runtimeDigest,
    policy_digest: facts.policyDigest,
    result: 'ON_TIME',
  };
  const insertFinalityTiming = db.prepare(`INSERT INTO sector14_finality_timing_receipts(
    receipt_digest,slot_id,sequence,aggregate_commitment_digest,finalized_aggregate_digest,
    publication_release_subject_digest,publication_release_digest,
    slot_admission_clock_receipt_digest,publication_authorization_status_receipt_digest,
    publication_observed_boot_session_id,publication_observed_monotonic_ns,
    publication_observed_at_utc,publication_aen_event_head_sequence,
    publication_aen_event_head_digest,publication_admission_digest,
    local_admission_boot_session_id,local_admission_observed_monotonic_ns,
    allowed_finality_latency_ns,finality_receipt_digest,finality_validation_admission_digest,
    finality_observed_boot_session_id,finality_observed_monotonic_ns,finality_observed_at_utc,
    deadline_monotonic_ns,host_binding_digest,runtime_binding_digest,policy_digest,result,
    ledger_event_id,ledger_event_hash,receipt_json,created_at
  ) VALUES(
    ?,?,?,?,?,?,?,?,?,?,
    ?,?,?,?,?,?,?,?,?,?,
    ?,?,?,?,?,?,?,?,?,?,
    ?,
    '2026-01-01T00:00:00.000Z'
  )`);
  function admitFinalityTiming(payload, { eventID, eventHash }) {
    const wrapper = {
      schema: 'agng.sector14.finality-timing-receipt.v1', payload,
      signer: { algorithm: 'ED25519', public_key_pem_base64: 'VEVTVA==', public_key_fingerprint_sha256: facts.g0ReceiptFingerprint },
      signature: { state: 'SIGNED', canonicalization: 'AGNG_SORTED_JSON_UTF8_LF_V1', signed_payload_digest: digestCanonical(payload), value_base64: 'c2lnbmF0dXJl' },
    };
    const receiptDigest = digestCanonical(wrapper);
    ledger(db, {
      id: eventID, hash: eventHash, actor: 'MINI/G0',
      type: 'SECTOR14_FINALITY_TIMING_DECIDED', subjectType: 'SECTOR14_AGGREGATE_PUBLIC_COMMITMENT',
      subjectID: commitmentDigest, payloadDigest: receiptDigest,
    });
    insertFinalityTiming.run(
      receiptDigest, payload.slot_id, payload.sequence, payload.aggregate_commitment_digest,
      payload.finalized_aggregate_digest,
      publicationReleaseSubjectDigest, payload.publication_release_digest,
      payload.slot_admission_clock_receipt_digest,
      payload.publication_authorization_status_receipt_digest,
      payload.publication_observed_boot_session_id, payload.publication_observed_monotonic_ns,
      payload.publication_observed_at_utc, payload.publication_aen_event_head_sequence,
      payload.publication_aen_event_head_digest, payload.publication_admission_digest,
      payload.local_admission_boot_session_id, payload.local_admission_observed_monotonic_ns,
      payload.allowed_finality_latency_ns, payload.finality_receipt_digest,
      payload.finality_validation_admission_digest, payload.finality_observed_boot_session_id,
      payload.finality_observed_monotonic_ns, payload.finality_observed_at_utc,
      payload.deadline_monotonic_ns, payload.host_binding_digest,
      payload.runtime_binding_digest, payload.policy_digest, payload.result,
      eventID, eventHash, JSON.stringify(wrapper),
    );
    return receiptDigest;
  }
  db.exec('SAVEPOINT finality_finalized_aggregate_substitution');
  assert.throws(
    () => admitFinalityTiming(
      { ...finalityTimingPayload, finalized_aggregate_digest: hex(998) },
      { eventID: 'event-finality-timing-substituted-aggregate', eventHash: hex(6261) },
    ),
    /SECTOR14_EXACT_FINALITY_TIMING_RECEIPT_REQUIRED/,
  );
  db.exec('ROLLBACK TO finality_finalized_aggregate_substitution');
  db.exec('RELEASE finality_finalized_aggregate_substitution');
  for (const variant of [
    {
      name: 'late', eventID: 'event-finality-timing-late', eventHash: hex(628),
      payload: { ...finalityTimingPayload, finality_observed_monotonic_ns: String(finalityDeadlineMonotonic + 1n), result: 'LATE' },
    },
    {
      name: 'reboot', eventID: 'event-finality-timing-reboot', eventHash: hex(629),
      payload: { ...finalityTimingPayload, finality_observed_boot_session_id: 'boot-session-2', result: 'CLOCK_DOMAIN_CHANGED' },
    },
    {
      name: 'revoked_after_release', eventID: 'event-finality-timing-revoked', eventHash: hex(630),
      payload: finalityTimingPayload, revokeAfterRelease: true,
    },
  ]) {
    db.exec(`SAVEPOINT finality_${variant.name}`);
    if (variant.revokeAfterRelease) revokeAuthorization(db, facts, { suffix: 42 });
    const variantDigest = admitFinalityTiming(variant.payload, variant);
    db.prepare(`INSERT INTO sector14_publication_events(
      event_id,commitment_digest,event_ordinal,state,evidence_digest,
      validation_admission_digest,finality_timing_receipt_digest,evidence_json,
      cosmos_tx_hash,committed_height,committed_block_hash,created_at
    ) VALUES(?, ?,1,'CHAIN_FINAL',?,?,?,'{}',?,?,?,'2026-01-01T00:00:00.000Z')`).run(
      `event-final-${variant.name}`, commitmentDigest, finalityReceiptDigest,
      finalityValidationAdmissionDigest, variantDigest, finalityReceipt.tx_hash,
      finalityReceipt.height, finalityReceipt.block_hash,
    );
    assert.equal(db.prepare('SELECT result FROM sector14_finality_timing_receipts').get().result, variant.payload.result);
    assert.equal(db.prepare("SELECT count(*) AS n FROM sector14_publication_events WHERE state='CHAIN_FINAL'").get().n, 1);
    db.exec(`ROLLBACK TO finality_${variant.name}`);
    db.exec(`RELEASE finality_${variant.name}`);
  }
  const finalityTimingDigest = admitFinalityTiming(finalityTimingPayload, {
    eventID: 'event-finality-timing', eventHash: hex(627),
  });
  db.prepare(`INSERT INTO sector14_publication_events(
    event_id,commitment_digest,event_ordinal,state,evidence_digest,
    validation_admission_digest,finality_timing_receipt_digest,evidence_json,cosmos_tx_hash,committed_height,
    committed_block_hash,created_at
  ) VALUES('event-final',?,1,'CHAIN_FINAL',?,?,?,'{}',?,?,?,
    '2026-01-01T00:00:00.000Z')`).run(
    commitmentDigest, finalityReceiptDigest, finalityValidationAdmissionDigest,
    finalityTimingDigest,
    finalityReceipt.tx_hash, finalityReceipt.height, finalityReceipt.block_hash,
  );
  assert.equal(db.prepare('SELECT count(*) AS n FROM sector14_aggregate_chain_finality').get().n, 1);
  const finalActivationID = 'sector14-final-activation-1';
  const finalActivationRecord = {
    protocol: 'AGNG-SECTOR14-FINAL-ACTIVATION-RECORD/1.0.0',
    final_activation_id: finalActivationID,
    binding_id: facts.bindingID,
    adopted_digests: {
      host_binding_sha256: facts.bindingDigest,
      enforcement_admission_proof_digest_sha256: facts.enforcementAdmissionDigest,
    },
    first_live_slot: {
      aggregate_admission_digest_sha256: aggregateAdmissionDigest,
      aggregate_commitment_digest_sha256: commitmentDigest,
    },
    first_final_commitment: {
      sector12_5_finality_receipt_digest_sha256: finalityReceiptDigest,
      chain_final_event_id: 'event-final',
    },
    computed_terminal: 'LIVE_SECTOR14_LOCAL_TEE',
  };
  const finalActivationJSON = JSON.stringify(finalActivationRecord);
  const finalActivationDigest = digestCanonical(finalActivationRecord);
  const finalActivationObservedMonotonic = String(finalityDeadlineMonotonic + 1n);
  const finalActivationObservedUtc = '2026-01-01T00:00:00.500Z';
  const finalActivationAuthority = admitAuthorizationStatus(db, facts, {
    purpose: 'FINAL_ACTIVATION', effectSubjectType: 'FINAL_ACTIVATION_RECORD',
    effectSubjectDigest: finalActivationDigest,
    checkedMonotonic: BigInt(finalActivationObservedMonotonic),
    checkedUtc: finalActivationObservedUtc, headSequence: triadA0.headSequence,
    headDigest: triadA0.headDigest, suffix: 302,
  });
  const validationReceipt = {
    schema: 'agng.sector14.final-activation-validation-receipt.v1',
    protocol: 'AGNG-SECTOR14-FINAL-ACTIVATION-RECORD/1.0.0',
    final_activation_id: finalActivationID,
    binding_id: facts.bindingID,
    record_digest: finalActivationDigest,
    validated_at_utc: finalActivationObservedUtc,
    validated_boot_session_id: 'boot-session-1',
    validated_monotonic_ns: finalActivationObservedMonotonic,
    enforcement_admission_record_digest: facts.enforcementAdmissionDigest,
    final_activation_authorization_status_receipt_digest: finalActivationAuthority.receiptDigest,
    aggregate_commitment_digest: commitmentDigest,
    slot_admission_clock_receipt_digest: slotClock.receiptDigest,
    finality_timing_receipt_digest: finalityTimingDigest,
    sector12_5_finality_receipt_digest: finalityReceiptDigest,
    chain_final_event_id: 'event-final',
    computed_terminal: 'LIVE_SECTOR14_LOCAL_TEE',
    state: 'FINAL_ACTIVATION_VALIDATED_READY_FOR_DISTINCT_G0_REGISTRATION',
  };
  const validationReceiptDigest = digestCanonical(validationReceipt);
  const validationEventHash = hex(614);
  ledger(db, {
    id: 'event-final-activation-validated', hash: validationEventHash, actor: 'MINI/G0',
    type: 'SECTOR14_FINAL_ACTIVATION_VALIDATED',
    subjectType: 'SECTOR14_FINAL_ACTIVATION_VALIDATION',
    subjectID: finalActivationDigest, payloadDigest: validationReceiptDigest,
  });
  db.prepare(`INSERT INTO sector14_final_activation_validation_receipts(
    validation_receipt_digest,final_activation_digest,final_activation_id,binding_id,
    validated_at_utc,validated_boot_session_id,validated_monotonic_ns,
    enforcement_admission_digest,final_activation_authorization_status_receipt_digest,
    aggregate_commitment_digest,slot_admission_clock_receipt_digest,
    finality_timing_receipt_digest,sector12_5_finality_receipt_digest,chain_final_event_id,
    validator_executable_digest,validator_schema_digest,state,record_json,receipt_json,
    ledger_event_id,ledger_event_hash,created_at
  ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'FINAL_ACTIVATION_VALIDATED_READY_FOR_DISTINCT_G0_REGISTRATION',
    ?,?,'event-final-activation-validated',?,'2026-01-01T00:00:00.000Z')`).run(
    validationReceiptDigest, finalActivationDigest, finalActivationID, facts.bindingID,
    finalActivationObservedUtc, 'boot-session-1', finalActivationObservedMonotonic,
    facts.enforcementAdmissionDigest, finalActivationAuthority.receiptDigest,
    commitmentDigest, slotClock.receiptDigest, finalityTimingDigest, finalityReceiptDigest,
    'event-final', facts.coordinatorExecutableDigest, facts.finalActivationSchemaDigest,
    finalActivationJSON, JSON.stringify(validationReceipt), validationEventHash,
  );
  const finalActivationEventHash = hex(612);
  const makeRegistrationReceipt = ({
    authorizationReceiptDigest, continuousNs, utc, transactionID,
    authorizationPredecessorEvent, activationEvent,
    bootSessionID = 'boot-session-1',
  }) => {
    const body = {
      schema: 'agng.sector14.final-activation-registration-receipt.v1',
      authority: 'MINI/G0', scope: 'FINAL_ACTIVATION_REGISTRATION_ATOMIC',
      state: 'FINAL_ACTIVATION_REGISTERED', transaction_mode: 'BEGIN_IMMEDIATE',
      clock_guard_functions: [
        'sector14_registration_clock_boot_session_id',
        'sector14_registration_clock_continuous_ns',
        'sector14_registration_clock_utc',
      ],
      authorization_and_clock_sampled_inside_transaction: true,
      final_activation_digest: finalActivationDigest,
      validation_receipt_digest: validationReceiptDigest,
      registration_authorization_status_receipt_digest: authorizationReceiptDigest,
      binding_id: facts.bindingID, host_binding_digest: facts.bindingDigest,
      registration_observed_boot_session_id: bootSessionID,
      registration_observed_monotonic_ns: continuousNs,
      registration_observed_utc: utc,
      registration_authorization_predecessor_event_sequence: String(authorizationPredecessorEvent.seq),
      registration_authorization_predecessor_event_digest: authorizationPredecessorEvent.event_hash,
      activation_ledger_event_id: 'event-sector14-live',
      activation_ledger_event_sequence: String(activationEvent.seq),
      activation_ledger_event_hash: activationEvent.event_hash,
      post_activation_ledger_event_head_sequence: String(activationEvent.seq),
      post_activation_ledger_event_head_digest: activationEvent.event_hash,
      g0_transaction_id: transactionID,
    };
    return { ...body, receipt_digest: digestCanonical(body) };
  };
  const readLedgerEvent = (eventID) => db.prepare(
    'SELECT seq,event_hash FROM ledger_events WHERE event_id=?',
  ).get(eventID);
  const finalActivationInsertSql = `INSERT INTO sector14_final_activation_records(
    final_activation_digest,terminal,binding_id,binding_digest,enforcement_admission_digest,
    aggregate_admission_digest,commitment_digest,chain_finality_receipt_digest,
    chain_final_event_id,activation_ledger_event_id,activation_ledger_event_hash,
    validation_receipt_digest,registration_authorization_status_receipt_digest,
    registration_authorization_predecessor_event_sequence,
    registration_authorization_predecessor_event_digest,
    registration_observed_boot_session_id,registration_observed_monotonic_ns,
    registration_observed_utc,activation_ledger_event_sequence,
    post_activation_ledger_event_head_sequence,post_activation_ledger_event_head_digest,
    registration_receipt_digest,registration_g0_transaction_id,
    registration_receipt_json,final_activation_json,created_at
  ) VALUES(?,'LIVE_SECTOR14_LOCAL_TEE',?,?,?,?,?,?,?,'event-sector14-live',?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`;
  const finalActivationArgs = ({
    receipt, recordJSON = finalActivationJSON,
    receiptJSON = JSON.stringify(receipt), createdAt = receipt.registration_observed_utc,
  }) => [
    finalActivationDigest, facts.bindingID, facts.bindingDigest,
    facts.enforcementAdmissionDigest, aggregateAdmissionDigest, commitmentDigest,
    finalityReceiptDigest, 'event-final', receipt.activation_ledger_event_hash,
    validationReceiptDigest, receipt.registration_authorization_status_receipt_digest,
    receipt.registration_authorization_predecessor_event_sequence,
    receipt.registration_authorization_predecessor_event_digest,
    receipt.registration_observed_boot_session_id,
    receipt.registration_observed_monotonic_ns, receipt.registration_observed_utc,
    receipt.activation_ledger_event_sequence,
    receipt.post_activation_ledger_event_head_sequence,
    receipt.post_activation_ledger_event_head_digest,
    receipt.receipt_digest, receipt.g0_transaction_id, receiptJSON, recordJSON, createdAt,
  ];
  const finalActivationAuthorityEvent = readLedgerEvent(finalActivationAuthority.eventID);
  const missingGuardReceipt = makeRegistrationReceipt({
    authorizationReceiptDigest: finalActivationAuthority.receiptDigest,
    continuousNs: finalActivationObservedMonotonic, utc: finalActivationObservedUtc,
    transactionID: 'g0:transaction:missing-clock-guards',
    authorizationPredecessorEvent: finalActivationAuthorityEvent,
    activationEvent: {
      seq: Number(finalActivationAuthorityEvent.seq) + 1,
      event_hash: finalActivationEventHash,
    },
  });
  assert.throws(
    () => db.prepare(finalActivationInsertSql).run(...finalActivationArgs({ receipt: missingGuardReceipt })),
    /no such function: sector14_registration_clock_boot_session_id/,
  );
  // The production G0 writer registers these connection-local callbacks, then
  // captures/memoizes their one native sample only after BEGIN IMMEDIATE.  The
  // fixture follows the same order and advances the source before beginning
  // the registration transaction to exercise stale-lease rejection.
  const registrationClock = {
    bootSessionID: 'boot-session-1',
    continuousNs: String(BigInt(finalActivationObservedMonotonic) + 600_000_000_002n),
    utc: '2026-01-01T00:10:00.502Z',
  };
  db.function('sector14_registration_clock_boot_session_id', () => registrationClock.bootSessionID);
  db.function('sector14_registration_clock_continuous_ns', () => registrationClock.continuousNs);
  db.function('sector14_registration_clock_utc', () => registrationClock.utc);
  const registrationAuthorityBeforeDelay = admitAuthorizationStatus(db, facts, {
    purpose: 'FINAL_ACTIVATION', effectSubjectType: 'FINAL_ACTIVATION_RECORD',
    effectSubjectDigest: finalActivationDigest,
    checkedMonotonic: BigInt(registrationClock.continuousNs),
    checkedUtc: registrationClock.utc, headSequence: triadA0.headSequence,
    headDigest: triadA0.headDigest, suffix: 3304,
  });
  db.exec('BEGIN IMMEDIATE');
  registrationClock.continuousNs = String(BigInt(registrationClock.continuousNs) + 300_000_000_001n);
  registrationClock.utc = '2026-01-01T00:15:00.503Z';
  const registrationObservedMonotonic = registrationClock.continuousNs;
  const registrationObservedUtc = registrationClock.utc;
  const substitutedFinalActivationJSON = JSON.stringify({
    ...finalActivationRecord,
    first_live_slot: {
      ...finalActivationRecord.first_live_slot,
      aggregate_admission_digest_sha256: hex(999),
    },
  });
  const finalActivationInsert = db.prepare(finalActivationInsertSql);
  // A validation-time status receipt is historical eligibility only. Even if
  // the record and grants are unchanged, a once-current receipt cannot license
  // registration after the transaction-scoped native clock advances by more
  // than the 300-second lease.
  db.exec('SAVEPOINT stale_final_activation_registration');
  const registrationAuthorityBeforeDelayEvent = readLedgerEvent(registrationAuthorityBeforeDelay.eventID);
  ledger(db, {
    id: 'event-sector14-live', hash: finalActivationEventHash, actor: 'MINI/G0',
    type: 'SECTOR14_LOCAL_TEE_LIVE', subjectType: 'SECTOR14_FINAL_ACTIVATION',
    subjectID: finalActivationDigest, payloadDigest: finalActivationDigest,
    occurredAt: registrationObservedUtc,
    previousHash: registrationAuthorityBeforeDelayEvent.event_hash,
  });
  const staleActivationEvent = readLedgerEvent('event-sector14-live');
  const registrationReceiptBeforeDelay = makeRegistrationReceipt({
    authorizationReceiptDigest: registrationAuthorityBeforeDelay.receiptDigest,
    continuousNs: registrationObservedMonotonic, utc: registrationObservedUtc,
    transactionID: 'g0:transaction:final-activation:stale',
    authorizationPredecessorEvent: registrationAuthorityBeforeDelayEvent,
    activationEvent: staleActivationEvent,
  });
  assert.throws(
    () => finalActivationInsert.run(...finalActivationArgs({ receipt: registrationReceiptBeforeDelay })),
    /FINAL_ACTIVATION_REQUIRES_TRIAD_AND_CHAIN_FINALITY/,
  );
  db.exec('ROLLBACK TO stale_final_activation_registration');
  db.exec('RELEASE stale_final_activation_registration');

  // The signed authorization keeps its own AEN/runtime lineage floor, but
  // its local admission event must still extend the actual local ledger.  A
  // writer cannot smuggle an arbitrary predecessor hash into a fresh status
  // and then use it as the immediate predecessor of LIVE.
  db.exec('SAVEPOINT malformed_registration_authority_local_predecessor');
  assert.throws(() => admitAuthorizationStatus(db, facts, {
    purpose: 'FINAL_ACTIVATION', effectSubjectType: 'FINAL_ACTIVATION_RECORD',
    effectSubjectDigest: finalActivationDigest,
    checkedMonotonic: BigInt(registrationObservedMonotonic),
    checkedUtc: registrationObservedUtc, headSequence: triadA0.headSequence,
    headDigest: triadA0.headDigest, suffix: 3305, localPreviousHash: hex(9999),
  }), /SECTOR14_AUTHORIZATION_STATUS_REQUIRES_CURRENT_LEDGER_HEAD/);
  db.exec('ROLLBACK TO malformed_registration_authority_local_predecessor');
  db.exec('RELEASE malformed_registration_authority_local_predecessor');

  const registrationAuthority = admitAuthorizationStatus(db, facts, {
    purpose: 'FINAL_ACTIVATION', effectSubjectType: 'FINAL_ACTIVATION_RECORD',
    effectSubjectDigest: finalActivationDigest,
    checkedMonotonic: BigInt(registrationObservedMonotonic),
    checkedUtc: registrationObservedUtc, headSequence: triadA0.headSequence,
    headDigest: triadA0.headDigest, suffix: 305,
  });
  const registrationAuthorityEvent = readLedgerEvent(registrationAuthority.eventID);

  // A fresh authorization is the exact predecessor of registration.  Even a
  // syntactically valid LIVE event cannot skip over an unrelated ledger event.
  db.exec('SAVEPOINT final_activation_registration_interposition');
  const registrationInterpositionHash = hex(9942);
  ledger(db, {
    id: 'event-final-activation-registration-interposed',
    hash: registrationInterpositionHash, actor: 'MINI/G0',
    type: 'SECTOR14_TEST_INTERPOSITION', subjectType: 'SECTOR14_FINAL_ACTIVATION',
    subjectID: finalActivationDigest, payloadDigest: finalActivationDigest,
    previousHash: registrationAuthorityEvent.event_hash,
  });
  ledger(db, {
    id: 'event-sector14-live', hash: finalActivationEventHash, actor: 'MINI/G0',
    type: 'SECTOR14_LOCAL_TEE_LIVE', subjectType: 'SECTOR14_FINAL_ACTIVATION',
    subjectID: finalActivationDigest, payloadDigest: finalActivationDigest,
    occurredAt: registrationObservedUtc, previousHash: registrationInterpositionHash,
  });
  const interposedActivationEvent = readLedgerEvent('event-sector14-live');
  const interposedRegistrationReceipt = makeRegistrationReceipt({
    authorizationReceiptDigest: registrationAuthority.receiptDigest,
    continuousNs: registrationObservedMonotonic, utc: registrationObservedUtc,
    transactionID: 'g0:transaction:final-activation:interposed',
    authorizationPredecessorEvent: registrationAuthorityEvent,
    activationEvent: interposedActivationEvent,
  });
  assert.throws(
    () => finalActivationInsert.run(...finalActivationArgs({ receipt: interposedRegistrationReceipt })),
    /FINAL_ACTIVATION_REQUIRES_TRIAD_AND_CHAIN_FINALITY/,
  );
  db.exec('ROLLBACK TO final_activation_registration_interposition');
  db.exec('RELEASE final_activation_registration_interposition');

  ledger(db, {
    id: 'event-sector14-live', hash: finalActivationEventHash, actor: 'MINI/G0',
    type: 'SECTOR14_LOCAL_TEE_LIVE', subjectType: 'SECTOR14_FINAL_ACTIVATION',
    subjectID: finalActivationDigest, payloadDigest: finalActivationDigest,
    occurredAt: registrationObservedUtc, previousHash: registrationAuthorityEvent.event_hash,
  });
  const activationEvent = readLedgerEvent('event-sector14-live');
  const registrationReceipt = makeRegistrationReceipt({
    authorizationReceiptDigest: registrationAuthority.receiptDigest,
    continuousNs: registrationObservedMonotonic, utc: registrationObservedUtc,
    transactionID: 'g0:transaction:final-activation:committed',
    authorizationPredecessorEvent: registrationAuthorityEvent,
    activationEvent,
  });
  db.exec('SAVEPOINT final_activation_registration_boot_change');
  registrationClock.bootSessionID = 'boot-session-2';
  const bootChangedAuthority = admitAuthorizationStatus(db, facts, {
    purpose: 'FINAL_ACTIVATION', effectSubjectType: 'FINAL_ACTIVATION_RECORD',
    effectSubjectDigest: finalActivationDigest,
    checkedMonotonic: BigInt(registrationObservedMonotonic),
    checkedUtc: registrationObservedUtc, bootSessionID: 'boot-session-2',
    headSequence: triadA0.headSequence, headDigest: triadA0.headDigest, suffix: 306,
  });
  const bootChangedAuthorityEvent = readLedgerEvent(bootChangedAuthority.eventID);
  const bootChangedRegistrationReceipt = makeRegistrationReceipt({
    authorizationReceiptDigest: bootChangedAuthority.receiptDigest,
    continuousNs: registrationObservedMonotonic, utc: registrationObservedUtc,
    transactionID: 'g0:transaction:final-activation:wrong-boot',
    bootSessionID: 'boot-session-2',
    authorizationPredecessorEvent: bootChangedAuthorityEvent,
    activationEvent,
  });
  assert.throws(
    () => finalActivationInsert.run(...finalActivationArgs({ receipt: bootChangedRegistrationReceipt })),
    /FINAL_ACTIVATION_REQUIRES_TRIAD_AND_CHAIN_FINALITY/,
  );
  db.exec('ROLLBACK TO final_activation_registration_boot_change');
  db.exec('RELEASE final_activation_registration_boot_change');
  registrationClock.bootSessionID = 'boot-session-1';
  assert.throws(
    () => finalActivationInsert.run(...finalActivationArgs({
      receipt: registrationReceipt, recordJSON: substitutedFinalActivationJSON,
    })),
    /FINAL_ACTIVATION_REQUIRES_TRIAD_AND_CHAIN_FINALITY/,
  );
  assert.throws(
    () => finalActivationInsert.run(...finalActivationArgs({
      receipt: registrationReceipt,
      receiptJSON: JSON.stringify({ ...registrationReceipt, g0_transaction_id: 'substituted' }),
    })),
    /FINAL_ACTIVATION_REQUIRES_TRIAD_AND_CHAIN_FINALITY/,
  );
  assert.throws(() => db.prepare(
    "UPDATE owner_authorizations SET expires_at='2000-01-01T00:00:00.000Z' WHERE authorization_id=?",
  ).run(facts.activationAuthorization), /REFERENCED_OWNER_AUTHORIZATION_IMMUTABLE/);
  db.exec('SAVEPOINT revoked_between_final_validation_and_registration');
  revokeAuthorization(db, facts, { suffix: 44 });
  assert.throws(
    () => finalActivationInsert.run(...finalActivationArgs({ receipt: registrationReceipt })),
    /FINAL_ACTIVATION_REQUIRES_TRIAD_AND_CHAIN_FINALITY/,
  );
  db.exec('ROLLBACK TO revoked_between_final_validation_and_registration');
  db.exec('RELEASE revoked_between_final_validation_and_registration');
  db.exec('SAVEPOINT final_activation_registration_retry');
  finalActivationInsert.run(...finalActivationArgs({ receipt: registrationReceipt }));
  db.exec('ROLLBACK TO final_activation_registration_retry');
  db.exec('RELEASE final_activation_registration_retry');
  assert.equal(db.prepare('SELECT count(*) AS n FROM sector14_final_activation_records').get().n, 0);
  finalActivationInsert.run(...finalActivationArgs({ receipt: registrationReceipt }));
  db.exec('COMMIT');
  assert.equal(db.prepare('SELECT terminal FROM sector14_final_activation_records').get().terminal, 'LIVE_SECTOR14_LOCAL_TEE');

  const snapshotObservedMonotonic = String(BigInt(registrationObservedMonotonic) + 1000n);
  const snapshotObservedUtc = '2026-01-01T00:15:00.603Z';
  const runtimeHealthObservedMonotonic = String(BigInt(snapshotObservedMonotonic) - 1n);
  const runtimeHealthObservedUtc = '2026-01-01T00:15:00.602Z';
  const runtimeHealthObservation = {
    schema: 'agng.sector14.runtime-health-observation.v1',
    state: 'RECOVERED',
    health_sequence: '1',
    previous_observation_digest: 'GENESIS',
    binding_id: facts.bindingID,
    host_binding_digest: facts.bindingDigest,
    runtime_binding_digest: facts.runtimeDigest,
    cutover_preparation_digest: facts.cutoverPreparationDigest,
    observed_runtime_config_file_sha256: facts.preparedRuntimeFileDigest,
    observed_coordinator_program_arguments_sha256: facts.coordinatorArgumentsDigest,
    observed_watchdog_program_arguments_sha256: facts.watchdogArgumentsDigest,
    observed_g0_writer_binding_digest: facts.g0WriterBindingDigest,
    mismatch_fields: [],
    observed_boot_session_id: 'boot-session-1',
    observed_monotonic_ns: runtimeHealthObservedMonotonic,
    observed_utc: runtimeHealthObservedUtc,
    health_validator_digest: facts.freshnessEvaluatorDigest,
  };
  const runtimeHealthObservationDigest = digestCanonical(runtimeHealthObservation);
  const runtimeHealthEventHash = hex(640);
  ledger(db, {
    id: 'event-current-live-runtime-health', hash: runtimeHealthEventHash, actor: 'MINI/G0',
    type: 'SECTOR14_RUNTIME_HEALTH_OBSERVED',
    subjectType: 'SECTOR14_RUNTIME_HEALTH_OBSERVATION',
    subjectID: runtimeHealthObservationDigest, payloadDigest: runtimeHealthObservationDigest,
    occurredAt: runtimeHealthObservedUtc,
  });
  db.prepare(`INSERT INTO sector14_runtime_health_observations(
    observation_digest,health_sequence,previous_observation_digest,binding_id,
    host_binding_digest,runtime_binding_digest,cutover_preparation_digest,state,
    observed_runtime_config_file_sha256,observed_coordinator_program_arguments_sha256,
    observed_watchdog_program_arguments_sha256,observed_g0_writer_binding_digest,
    mismatch_fields_json,observed_boot_session_id,observed_monotonic_ns,observed_utc,
    health_validator_digest,ledger_event_id,ledger_event_hash,observation_json,created_at
  ) VALUES(?,'1','GENESIS',?,?,?,?, 'RECOVERED',?,?,?,?,?,'boot-session-1',?,?,?,
    'event-current-live-runtime-health',?,?,'2026-01-01T00:15:00.602Z')`).run(
    runtimeHealthObservationDigest, facts.bindingID, facts.bindingDigest, facts.runtimeDigest,
    facts.cutoverPreparationDigest, facts.preparedRuntimeFileDigest,
    facts.coordinatorArgumentsDigest, facts.watchdogArgumentsDigest,
    facts.g0WriterBindingDigest, '[]', runtimeHealthObservedMonotonic,
    runtimeHealthObservedUtc, facts.freshnessEvaluatorDigest, runtimeHealthEventHash,
    JSON.stringify(runtimeHealthObservation),
  );
  const aggregateSourceEvent = db.prepare(
    "SELECT seq,event_hash FROM ledger_events WHERE event_id='event-aggregate-admitted'",
  ).get();
  const snapshotPayload = {
    protocol: 'AGNG-SECTOR14-CURRENT-LIVE-SNAPSHOT/1.0',
    state: 'CURRENT_STATE_SNAPSHOT_AUTHENTICATED', binding_id: facts.bindingID,
    host_binding_digest: facts.bindingDigest, runtime_binding_digest: facts.runtimeDigest,
    policy_digest: facts.policyDigest, protocol_mode: 'SECTOR14_ENFORCED',
    runtime_convergence_state: 'CONVERGED', latest_slot_id: triadA0.slotID,
    latest_sequence: triadA0.sequence,
    latest_root_sequences: { A0: triadA0.sequence, C0: triadC0.sequence, G0: triadG0.sequence },
    latest_local_source_kind: 'GREEN_AGGREGATE',
    latest_local_source_digest: aggregateAdmissionDigest,
    latest_local_source_event_sequence: String(aggregateSourceEvent.seq),
    latest_local_source_event_digest: aggregateSourceEvent.event_hash,
    latest_local_state: 'LOCAL_TRIAD_GREEN_PUBLICATION_ELIGIBLE',
    historical_finalized_aggregate_digest: aggregateAdmissionDigest,
    historical_finality_validation_admission_digest: finalityValidationAdmissionDigest,
    runtime_health_observation_digest: runtimeHealthObservationDigest,
    runtime_health_state: 'CONVERGED',
    final_activation_validation_receipt_digest: validationReceiptDigest,
    final_activation_record_digest: finalActivationDigest,
    final_activation_registration_receipt_digest: registrationReceipt.receipt_digest,
    historical_final_activation_state: 'FINAL_ACTIVATION_REGISTERED',
    no_newer_slot_or_failure: true, current_aen_event_head_sequence: triadA0.headSequence,
    current_aen_event_head_digest: triadA0.headDigest,
    observed_boot_session_id: 'boot-session-1', observed_monotonic_ns: snapshotObservedMonotonic,
    observed_utc: snapshotObservedUtc,
  };
  const signedSnapshot = {
    schema: 'agng.sector14.current-live-state-snapshot-receipt.v1', payload: snapshotPayload,
    signer: { algorithm: 'ED25519', public_key_pem_base64: 'VEVTVA==', public_key_fingerprint_sha256: facts.g0ReceiptFingerprint },
    signature: { state: 'SIGNED', canonicalization: 'AGNG_SORTED_JSON_UTF8_LF_V1', signed_payload_digest: digestCanonical(snapshotPayload), value_base64: 'c2lnbmF0dXJl' },
  };
  const snapshotDigest = digestCanonical(signedSnapshot);
  // The atomic read admits its CURRENT_LIVE_QUERY status before the signed
  // snapshot event.  The snapshot must therefore be the direct ledger
  // predecessor of any decision event; any intervening constitutional event
  // invalidates the compare-and-swap and forces a fresh read.
  const currentLiveAuthority = admitAuthorizationStatus(db, facts, {
    purpose: 'CURRENT_LIVE_QUERY', effectSubjectType: 'CURRENT_LIVE_STATE_SNAPSHOT',
    effectSubjectDigest: snapshotDigest, checkedMonotonic: BigInt(snapshotObservedMonotonic),
    checkedUtc: snapshotObservedUtc, headSequence: triadA0.headSequence,
    headDigest: triadA0.headDigest, suffix: 303,
  });
  const snapshotEventHash = hex(631);
  ledger(db, {
    id: 'event-current-live-snapshot', hash: snapshotEventHash, actor: 'MINI/G0',
    type: 'SECTOR14_CURRENT_LIVE_SNAPSHOT_ADMITTED',
    subjectType: 'SECTOR14_CURRENT_LIVE_STATE_SNAPSHOT', subjectID: snapshotDigest,
    payloadDigest: snapshotDigest,
  });
  const snapshotInsert = db.prepare(`INSERT INTO sector14_current_live_state_snapshot_receipts(
    receipt_digest,binding_id,host_binding_digest,runtime_binding_digest,policy_digest,
    runtime_convergence_state,runtime_health_observation_digest,runtime_health_state,
    latest_local_source_kind,latest_local_source_digest,latest_local_source_event_sequence,
    latest_local_source_event_digest,latest_local_state,latest_slot_id,latest_sequence,
    a0_sequence,c0_sequence,g0_sequence,historical_finalized_aggregate_digest,
    historical_finality_validation_admission_digest,final_activation_validation_receipt_digest,
    final_activation_record_digest,final_activation_registration_receipt_digest,
    no_newer_slot_or_failure,
    current_aen_event_head_sequence,current_aen_event_head_digest,observed_boot_session_id,
    observed_monotonic_ns,observed_utc,ledger_event_id,ledger_event_hash,receipt_json,created_at
  ) VALUES(?,?,?,?,?,?,?,?,?,?,
    ?,?,?,?,?,?,?,?,?,?,
    ?,?,?,?,?,?,?,?,?,?,
    ?,?,
    '2026-01-01T00:00:00.400Z')`);
  // A signed snapshot must carry the AEN head of its selected current source;
  // it cannot splice an arbitrary head onto the same aggregate/triad facts.
  db.exec('SAVEPOINT current_live_snapshot_aen_head_substitution');
  const substitutedSnapshotPayload = {
    ...snapshotPayload,
    current_aen_event_head_digest: hex(699),
  };
  const substitutedSignedSnapshot = {
    ...signedSnapshot,
    payload: substitutedSnapshotPayload,
    signature: {
      ...signedSnapshot.signature,
      signed_payload_digest: digestCanonical(substitutedSnapshotPayload),
    },
  };
  const substitutedSnapshotDigest = digestCanonical(substitutedSignedSnapshot);
  const substitutedSnapshotAuthority = admitAuthorizationStatus(db, facts, {
    purpose: 'CURRENT_LIVE_QUERY', effectSubjectType: 'CURRENT_LIVE_STATE_SNAPSHOT',
    effectSubjectDigest: substitutedSnapshotDigest,
    checkedMonotonic: BigInt(snapshotObservedMonotonic), checkedUtc: snapshotObservedUtc,
    headSequence: triadA0.headSequence, headDigest: triadA0.headDigest, suffix: 3306,
  });
  const substitutedSnapshotEventHash = hex(630);
  ledger(db, {
    id: 'event-current-live-snapshot-aen-head-substituted', hash: substitutedSnapshotEventHash,
    actor: 'MINI/G0', type: 'SECTOR14_CURRENT_LIVE_SNAPSHOT_ADMITTED',
    subjectType: 'SECTOR14_CURRENT_LIVE_STATE_SNAPSHOT', subjectID: substitutedSnapshotDigest,
    payloadDigest: substitutedSnapshotDigest, previousHash: substitutedSnapshotAuthority.eventHash,
  });
  assert.throws(() => snapshotInsert.run(
    substitutedSnapshotDigest, facts.bindingID, facts.bindingDigest, facts.runtimeDigest, facts.policyDigest,
    substitutedSnapshotPayload.runtime_convergence_state, runtimeHealthObservationDigest, 'CONVERGED',
    'GREEN_AGGREGATE', aggregateAdmissionDigest, String(aggregateSourceEvent.seq),
    aggregateSourceEvent.event_hash, 'LOCAL_TRIAD_GREEN_PUBLICATION_ELIGIBLE',
    triadA0.slotID, triadA0.sequence, triadA0.sequence, triadC0.sequence, triadG0.sequence,
    aggregateAdmissionDigest, finalityValidationAdmissionDigest, validationReceiptDigest,
    finalActivationDigest, registrationReceipt.receipt_digest,
    1, triadA0.headSequence, hex(699), 'boot-session-1',
    snapshotObservedMonotonic, snapshotObservedUtc,
    'event-current-live-snapshot-aen-head-substituted', substitutedSnapshotEventHash,
    JSON.stringify(substitutedSignedSnapshot),
  ), /SECTOR14_CURRENT_LIVE_SNAPSHOT_MUST_BE_ATOMIC_LATEST_SOURCE/);
  db.exec('ROLLBACK TO current_live_snapshot_aen_head_substitution');
  db.exec('RELEASE current_live_snapshot_aen_head_substitution');
  snapshotInsert.run(
    snapshotDigest, facts.bindingID, facts.bindingDigest, facts.runtimeDigest, facts.policyDigest,
    snapshotPayload.runtime_convergence_state, runtimeHealthObservationDigest, 'CONVERGED',
    'GREEN_AGGREGATE', aggregateAdmissionDigest, String(aggregateSourceEvent.seq),
    aggregateSourceEvent.event_hash, 'LOCAL_TRIAD_GREEN_PUBLICATION_ELIGIBLE',
    triadA0.slotID, triadA0.sequence, triadA0.sequence, triadC0.sequence, triadG0.sequence,
    aggregateAdmissionDigest, finalityValidationAdmissionDigest, validationReceiptDigest,
    finalActivationDigest, registrationReceipt.receipt_digest,
    1, triadA0.headSequence, triadA0.headDigest, 'boot-session-1',
    snapshotObservedMonotonic, snapshotObservedUtc, 'event-current-live-snapshot',
    snapshotEventHash, JSON.stringify(signedSnapshot),
  );
  const currentLiveBody = {
    schema: 'agng.sector14.current-live-decision.v1',
    assurance_profile: 'HOST_ASSISTED_HARDWARE_BACKED_ATTESTATION_NOT_CONFIDENTIAL_TEE',
    binding_id: facts.bindingID, host_binding_digest: facts.bindingDigest,
    runtime_binding_digest: facts.runtimeDigest, policy_digest: facts.policyDigest,
    observed_boot_session_id: 'boot-session-1', observed_monotonic_ns: snapshotObservedMonotonic,
    observed_utc: snapshotObservedUtc, latest_slot_id: triadA0.slotID,
    latest_sequence: triadA0.sequence,
    latest_local_source_kind: 'GREEN_AGGREGATE',
    latest_local_source_digest: aggregateAdmissionDigest,
    latest_local_source_event_sequence: String(aggregateSourceEvent.seq),
    latest_local_source_event_digest: aggregateSourceEvent.event_hash,
    latest_local_state: 'LOCAL_TRIAD_GREEN_PUBLICATION_ELIGIBLE',
    historical_finalized_aggregate_digest: aggregateAdmissionDigest,
    historical_finality_validation_admission_digest: finalityValidationAdmissionDigest,
    authorization_status_receipt_digest: currentLiveAuthority.receiptDigest,
    current_state_snapshot_receipt_digest: snapshotDigest,
    final_activation_validation_receipt_digest: validationReceiptDigest,
    final_activation_record_digest: finalActivationDigest,
    final_activation_registration_receipt_digest: registrationReceipt.receipt_digest,
    slot_admission_clock_receipt_digest: slotClock.receiptDigest,
    finality_timing_receipt_digest: finalityTimingDigest,
    next_deadline_monotonic_ns: slotClock.payload.next_deadline_monotonic_ns,
    allowed_lateness_ns: slotClock.payload.allowed_lateness_ns,
    freshness_expires_monotonic_ns: String(BigInt(slotClock.payload.next_deadline_monotonic_ns) + 120_000_000_000n),
    result: 'CURRENT_LIVE_GREEN', reasons: [],
  };
  const currentLiveDecision = { ...currentLiveBody, decision_digest: digestCanonical(currentLiveBody) };
  const decisionEventHash = hex(632);
  const currentLiveInsert = db.prepare(`INSERT INTO sector14_current_live_decisions(
    decision_digest,snapshot_receipt_digest,authorization_status_receipt_digest,
    slot_admission_clock_receipt_digest,finality_timing_receipt_digest,
    final_activation_validation_receipt_digest,final_activation_record_digest,
    final_activation_registration_receipt_digest,binding_id,host_binding_digest,
    runtime_binding_digest,policy_digest,observed_boot_session_id,observed_monotonic_ns,
    observed_utc,latest_slot_id,latest_sequence,latest_local_source_kind,
    latest_local_source_digest,latest_local_source_event_sequence,
    latest_local_source_event_digest,latest_local_state,historical_finalized_aggregate_digest,
    historical_finality_validation_admission_digest,next_deadline_monotonic_ns,allowed_lateness_ns,
    freshness_expires_monotonic_ns,result,reasons_json,decision_json,
    ledger_event_id,ledger_event_hash,created_at
  ) VALUES(?,?,?,?,?,?,?,?,?,?,
    ?,?,?,?,?,?,?,?,?,?,
    ?,?,?,?,?,?,?,?,?,?,
    ?,?,
    '2026-01-01T00:00:00.400Z')`);
  const currentLiveArgs = [
    currentLiveDecision.decision_digest, snapshotDigest, currentLiveAuthority.receiptDigest,
    slotClock.receiptDigest, finalityTimingDigest, validationReceiptDigest,
    finalActivationDigest, registrationReceipt.receipt_digest, facts.bindingID,
    facts.bindingDigest, facts.runtimeDigest, facts.policyDigest, 'boot-session-1',
    snapshotObservedMonotonic, snapshotObservedUtc, triadA0.slotID, triadA0.sequence,
    'GREEN_AGGREGATE', aggregateAdmissionDigest, String(aggregateSourceEvent.seq),
    aggregateSourceEvent.event_hash, 'LOCAL_TRIAD_GREEN_PUBLICATION_ELIGIBLE',
    aggregateAdmissionDigest, finalityValidationAdmissionDigest,
    slotClock.payload.next_deadline_monotonic_ns,
    slotClock.payload.allowed_lateness_ns, currentLiveDecision.freshness_expires_monotonic_ns,
    'CURRENT_LIVE_GREEN', '[]', JSON.stringify(currentLiveDecision),
    'event-current-live-decision', decisionEventHash,
  ];
  const currentLiveAdmissionInsert = db.prepare(`INSERT INTO sector14_current_live_decision_admission_receipts(
    receipt_digest,decision_digest,decision_result,snapshot_receipt_digest,
    authorization_status_receipt_digest,authorization_disposition,ledger_event_id,
    ledger_event_hash,ledger_event_head_sequence,ledger_event_head_digest,
    g0_writer_binding_digest,transaction_mode,latest_snapshot_cas,receipt_json,created_at
  ) VALUES(?,?,?,?,?,?,?,?,?,?,?,'BEGIN_IMMEDIATE','EXACT_MATCH',?,'2026-01-01T00:00:00.400Z')`);

  // Admission is an event-type-independent compare-and-swap: any ledger
  // event between the authenticated snapshot and its decision breaks direct
  // succession, even when the decision itself is the current ledger head.
  db.exec('SAVEPOINT current_live_interposed_event');
  const interposedEventHash = hex(9940);
  ledger(db, {
    id: 'event-current-live-interposed', hash: interposedEventHash, actor: 'MINI/G0',
    type: 'SECTOR14_TEST_INTERPOSITION', subjectType: 'SECTOR14_CURRENT_LIVE_STATE_SNAPSHOT',
    subjectID: snapshotDigest, payloadDigest: snapshotDigest, previousHash: snapshotEventHash,
  });
  const interposedDecisionEventHash = hex(9941);
  ledger(db, {
    id: 'event-current-live-decision-interposed', hash: interposedDecisionEventHash,
    actor: 'MINI/G0', type: 'SECTOR14_CURRENT_LIVE_EVALUATED',
    subjectType: 'SECTOR14_CURRENT_LIVE_DECISION',
    subjectID: currentLiveDecision.decision_digest,
    payloadDigest: currentLiveDecision.decision_digest,
    previousHash: interposedEventHash,
  });
  const interposedDecisionArgs = [...currentLiveArgs];
  interposedDecisionArgs[interposedDecisionArgs.length - 2] = 'event-current-live-decision-interposed';
  interposedDecisionArgs[interposedDecisionArgs.length - 1] = interposedDecisionEventHash;
  currentLiveInsert.run(...interposedDecisionArgs);
  const interposedDecisionEvent = db.prepare(
    "SELECT seq,event_hash FROM ledger_events WHERE event_id='event-current-live-decision-interposed'",
  ).get();
  const interposedAdmission = {
    schema: 'agng.sector14.current-live-decision-admission-receipt.v1',
    protocol: 'AGNG-SECTOR14-CURRENT-LIVE-DECISION-ADMISSION/1.0',
    state: 'CURRENT_LIVE_DECISION_DURABLY_ADMITTED',
    decision_digest: currentLiveDecision.decision_digest,
    decision_result: 'CURRENT_LIVE_GREEN',
    snapshot_receipt_digest: snapshotDigest,
    authorization_status_receipt_digest: currentLiveAuthority.receiptDigest,
    authorization_disposition: 'ACTIVE_CURRENT_QUERY',
    ledger_event_id: 'event-current-live-decision-interposed',
    ledger_event_hash: interposedDecisionEvent.event_hash,
    ledger_event_head_sequence: String(interposedDecisionEvent.seq),
    ledger_event_head_digest: interposedDecisionEvent.event_hash,
    g0_writer_binding_digest: facts.g0WriterBindingDigest,
    transaction_mode: 'BEGIN_IMMEDIATE',
    latest_snapshot_cas: 'EXACT_MATCH',
  };
  assert.throws(
    () => currentLiveAdmissionInsert.run(
      digestCanonical(interposedAdmission), currentLiveDecision.decision_digest,
      'CURRENT_LIVE_GREEN', snapshotDigest, currentLiveAuthority.receiptDigest,
      'ACTIVE_CURRENT_QUERY', 'event-current-live-decision-interposed',
      interposedDecisionEvent.event_hash, String(interposedDecisionEvent.seq),
      interposedDecisionEvent.event_hash, facts.g0WriterBindingDigest,
      JSON.stringify(interposedAdmission),
    ),
    /CURRENT_LIVE_DECISION_ADMISSION_EXACT_CAS_REQUIRED/,
  );
  db.exec('ROLLBACK TO current_live_interposed_event');
  db.exec('RELEASE current_live_interposed_event');

  ledger(db, {
    id: 'event-current-live-decision', hash: decisionEventHash, actor: 'MINI/G0',
    type: 'SECTOR14_CURRENT_LIVE_EVALUATED', subjectType: 'SECTOR14_CURRENT_LIVE_DECISION',
    subjectID: currentLiveDecision.decision_digest, payloadDigest: currentLiveDecision.decision_digest,
    previousHash: snapshotEventHash,
  });
  for (const [field, replacement] of [
    ['current_state_snapshot_receipt_digest', hex(990)],
    ['final_activation_validation_receipt_digest', hex(991)],
  ]) {
    const substitutedArgs = [...currentLiveArgs];
    substitutedArgs[substitutedArgs.length - 3] = JSON.stringify({
      ...currentLiveDecision, [field]: replacement,
    });
    assert.throws(
      () => currentLiveInsert.run(...substitutedArgs),
      /CURRENT_LIVE_DECISION_REQUIRES_ATOMIC_CURRENT_EVIDENCE/,
    );
  }
  db.exec('SAVEPOINT current_live_revoked_after_snapshot');
  revokeAuthorization(db, facts, { suffix: 43 });
  assert.throws(() => currentLiveInsert.run(...currentLiveArgs), /CURRENT_LIVE_DECISION_REQUIRES_ATOMIC_CURRENT_EVIDENCE/);
  db.exec('ROLLBACK TO current_live_revoked_after_snapshot');
  db.exec('RELEASE current_live_revoked_after_snapshot');
  currentLiveInsert.run(...currentLiveArgs);
  assert.equal(db.prepare('SELECT result FROM sector14_current_live_decisions').get().result, 'CURRENT_LIVE_GREEN');
  const decisionEvent = db.prepare("SELECT seq,event_hash FROM ledger_events WHERE event_id='event-current-live-decision'").get();
  const currentLiveAdmission = {
    schema: 'agng.sector14.current-live-decision-admission-receipt.v1',
    protocol: 'AGNG-SECTOR14-CURRENT-LIVE-DECISION-ADMISSION/1.0',
    state: 'CURRENT_LIVE_DECISION_DURABLY_ADMITTED',
    decision_digest: currentLiveDecision.decision_digest,
    decision_result: 'CURRENT_LIVE_GREEN',
    snapshot_receipt_digest: snapshotDigest,
    authorization_status_receipt_digest: currentLiveAuthority.receiptDigest,
    authorization_disposition: 'ACTIVE_CURRENT_QUERY',
    ledger_event_id: 'event-current-live-decision',
    ledger_event_hash: decisionEvent.event_hash,
    ledger_event_head_sequence: String(decisionEvent.seq),
    ledger_event_head_digest: decisionEvent.event_hash,
    g0_writer_binding_digest: facts.g0WriterBindingDigest,
    transaction_mode: 'BEGIN_IMMEDIATE',
    latest_snapshot_cas: 'EXACT_MATCH',
  };
  const currentLiveAdmissionDigest = digestCanonical(currentLiveAdmission);
  currentLiveAdmissionInsert.run(
    currentLiveAdmissionDigest, currentLiveDecision.decision_digest, 'CURRENT_LIVE_GREEN',
    snapshotDigest, currentLiveAuthority.receiptDigest, 'ACTIVE_CURRENT_QUERY',
    'event-current-live-decision', decisionEvent.event_hash, String(decisionEvent.seq),
    decisionEvent.event_hash, facts.g0WriterBindingDigest, JSON.stringify(currentLiveAdmission),
  );
  assert.equal(
    db.prepare('SELECT decision_result FROM sector14_current_live_decision_admission_receipts').get().decision_result,
    'CURRENT_LIVE_GREEN',
  );

  // A coordinator failure after the latest admitted clock is explicit,
  // append-only evidence for `no_newer_slot_or_failure=false`. Exercise it in
  // a savepoint so the following independent revocation-RED case starts from
  // the original green current state.
  db.exec('SAVEPOINT current_live_newer_failure');
  const failureObservedMonotonic = String(BigInt(snapshotObservedMonotonic) + 1n);
  const failureObservation = {
    schema: 'agng.sector14.local-failure-observation.v1',
    slot_id: slotClock.successorSlotID,
    error_code: 'INJECTED_SUCCESSOR_FAILURE',
    error_message_digest: hex(636),
    observed_monotonic_ns: failureObservedMonotonic,
    state: 'LOCAL_FAILURE_RECORDED_NOT_ATTESTATION',
  };
  const failureObservationDigest = digestCanonical(failureObservation);
  const failureEventHash = hex(637);
  ledger(db, {
    id: 'event-current-live-newer-failure', hash: failureEventHash, actor: 'MINI/G0',
    type: 'SECTOR14_LOCAL_FAILURE_RECORDED',
    subjectType: 'SECTOR14_LOCAL_FAILURE_OBSERVATION',
    subjectID: failureObservationDigest, payloadDigest: failureObservationDigest,
  });
  db.prepare(`INSERT INTO sector14_local_failure_observations(
    observation_digest,slot_directive_digest,slot_id,binding_id,boot_session_id,
    error_code,error_message_digest,observed_monotonic_ns,state,ledger_event_id,
    ledger_event_hash,observation_json,created_at
  ) VALUES(?,?,?,?,'boot-session-1',?,?,?,'LOCAL_FAILURE_RECORDED_NOT_ATTESTATION',
    'event-current-live-newer-failure',?,?,'2026-01-01T00:15:00.604Z')`).run(
    failureObservationDigest, slotClock.successorDirectiveDigest,
    slotClock.successorSlotID, facts.bindingID, failureObservation.error_code,
    failureObservation.error_message_digest, failureObservedMonotonic,
    failureEventHash, JSON.stringify(failureObservation),
  );
  const failureSnapshotMonotonic = String(BigInt(failureObservedMonotonic) + 1n);
  const failureSnapshotUtc = '2026-01-01T00:15:00.605Z';
  const failureSnapshotPayload = {
    ...snapshotPayload,
    no_newer_slot_or_failure: false,
    observed_monotonic_ns: failureSnapshotMonotonic,
    observed_utc: failureSnapshotUtc,
  };
  const failureSignedSnapshot = {
    ...signedSnapshot,
    payload: failureSnapshotPayload,
    signature: {
      ...signedSnapshot.signature,
      signed_payload_digest: digestCanonical(failureSnapshotPayload),
    },
  };
  const failureSnapshotDigest = digestCanonical(failureSignedSnapshot);
  const failureCurrentLiveAuthority = admitAuthorizationStatus(db, facts, {
    purpose: 'CURRENT_LIVE_QUERY', effectSubjectType: 'CURRENT_LIVE_STATE_SNAPSHOT',
    effectSubjectDigest: failureSnapshotDigest,
    checkedMonotonic: BigInt(failureSnapshotMonotonic), checkedUtc: failureSnapshotUtc,
    headSequence: triadA0.headSequence, headDigest: triadA0.headDigest, suffix: 3404,
  });
  const failureSnapshotEventHash = hex(638);
  ledger(db, {
    id: 'event-current-live-failure-snapshot', hash: failureSnapshotEventHash, actor: 'MINI/G0',
    type: 'SECTOR14_CURRENT_LIVE_SNAPSHOT_ADMITTED',
    subjectType: 'SECTOR14_CURRENT_LIVE_STATE_SNAPSHOT', subjectID: failureSnapshotDigest,
    payloadDigest: failureSnapshotDigest,
  });
  snapshotInsert.run(
    failureSnapshotDigest, facts.bindingID, facts.bindingDigest, facts.runtimeDigest,
    facts.policyDigest, failureSnapshotPayload.runtime_convergence_state,
    runtimeHealthObservationDigest, 'CONVERGED', 'GREEN_AGGREGATE',
    aggregateAdmissionDigest, String(aggregateSourceEvent.seq), aggregateSourceEvent.event_hash,
    'LOCAL_TRIAD_GREEN_PUBLICATION_ELIGIBLE', triadA0.slotID, triadA0.sequence,
    triadA0.sequence, triadC0.sequence, triadG0.sequence, aggregateAdmissionDigest,
    finalityValidationAdmissionDigest, validationReceiptDigest,
    finalActivationDigest, registrationReceipt.receipt_digest,
    0, triadA0.headSequence, triadA0.headDigest,
    'boot-session-1', failureSnapshotMonotonic, failureSnapshotUtc,
    'event-current-live-failure-snapshot', failureSnapshotEventHash,
    JSON.stringify(failureSignedSnapshot),
  );
  const failureCurrentLiveBody = {
    ...currentLiveBody,
    observed_monotonic_ns: failureSnapshotMonotonic,
    observed_utc: failureSnapshotUtc,
    authorization_status_receipt_digest: failureCurrentLiveAuthority.receiptDigest,
    current_state_snapshot_receipt_digest: failureSnapshotDigest,
    result: 'CURRENT_LIVE_RED',
    reasons: ['NEWER_SLOT_OR_FAILURE'],
  };
  const failureCurrentLiveDecision = {
    ...failureCurrentLiveBody,
    decision_digest: digestCanonical(failureCurrentLiveBody),
  };
  const failureDecisionEventHash = hex(639);
  ledger(db, {
    id: 'event-current-live-failure-decision', hash: failureDecisionEventHash, actor: 'MINI/G0',
    type: 'SECTOR14_CURRENT_LIVE_EVALUATED', subjectType: 'SECTOR14_CURRENT_LIVE_DECISION',
    subjectID: failureCurrentLiveDecision.decision_digest,
    payloadDigest: failureCurrentLiveDecision.decision_digest,
    previousHash: failureSnapshotEventHash,
  });
  currentLiveInsert.run(
    failureCurrentLiveDecision.decision_digest, failureSnapshotDigest,
    failureCurrentLiveAuthority.receiptDigest, slotClock.receiptDigest,
    finalityTimingDigest, validationReceiptDigest,
    finalActivationDigest, registrationReceipt.receipt_digest,
    facts.bindingID, facts.bindingDigest,
    facts.runtimeDigest, facts.policyDigest, 'boot-session-1', failureSnapshotMonotonic,
    failureSnapshotUtc, triadA0.slotID, triadA0.sequence, 'GREEN_AGGREGATE',
    aggregateAdmissionDigest, String(aggregateSourceEvent.seq), aggregateSourceEvent.event_hash,
    'LOCAL_TRIAD_GREEN_PUBLICATION_ELIGIBLE', aggregateAdmissionDigest,
    finalityValidationAdmissionDigest, slotClock.payload.next_deadline_monotonic_ns,
    slotClock.payload.allowed_lateness_ns,
    failureCurrentLiveDecision.freshness_expires_monotonic_ns,
    'CURRENT_LIVE_RED', JSON.stringify(failureCurrentLiveDecision.reasons),
    JSON.stringify(failureCurrentLiveDecision), 'event-current-live-failure-decision',
    failureDecisionEventHash,
  );
  const failureDecisionEvent = db.prepare(
    "SELECT seq,event_hash FROM ledger_events WHERE event_id='event-current-live-failure-decision'",
  ).get();
  const failureAdmission = {
    ...currentLiveAdmission,
    decision_digest: failureCurrentLiveDecision.decision_digest,
    decision_result: 'CURRENT_LIVE_RED',
    snapshot_receipt_digest: failureSnapshotDigest,
    authorization_status_receipt_digest: failureCurrentLiveAuthority.receiptDigest,
    ledger_event_id: 'event-current-live-failure-decision',
    ledger_event_hash: failureDecisionEvent.event_hash,
    ledger_event_head_sequence: String(failureDecisionEvent.seq),
    ledger_event_head_digest: failureDecisionEvent.event_hash,
  };
  currentLiveAdmissionInsert.run(
    digestCanonical(failureAdmission), failureCurrentLiveDecision.decision_digest,
    'CURRENT_LIVE_RED', failureSnapshotDigest, failureCurrentLiveAuthority.receiptDigest,
    'ACTIVE_CURRENT_QUERY', 'event-current-live-failure-decision',
    failureDecisionEvent.event_hash, String(failureDecisionEvent.seq),
    failureDecisionEvent.event_hash, facts.g0WriterBindingDigest,
    JSON.stringify(failureAdmission),
  );
  assert.equal(
    db.prepare(`SELECT count(*) AS n FROM sector14_current_live_decision_admission_receipts
      WHERE decision_result='CURRENT_LIVE_RED'`).get().n,
    1,
  );
  db.exec('ROLLBACK TO current_live_newer_failure');
  db.exec('RELEASE current_live_newer_failure');

  // A revocation after a prior green decision must be durably observable as
  // RED.  It uses a newly signed CURRENT_LIVE_QUERY status whose standing
  // projection is the unique latest REVOKED state; no positive effect grant is
  // required for this failure write.
  const revokedStanding = revokeAuthorization(db, facts, { suffix: 45 });
  const redSnapshotMonotonic = String(BigInt(snapshotObservedMonotonic) + 2n);
  const redSnapshotUtc = '2026-01-01T00:15:00.605Z';
  const redSnapshotPayload = {
    ...snapshotPayload,
    observed_monotonic_ns: redSnapshotMonotonic,
    observed_utc: redSnapshotUtc,
  };
  const redSignedSnapshot = {
    ...signedSnapshot,
    payload: redSnapshotPayload,
    signature: {
      ...signedSnapshot.signature,
      signed_payload_digest: digestCanonical(redSnapshotPayload),
    },
  };
  const redSnapshotDigest = digestCanonical(redSignedSnapshot);
  const revokedStandingProjection = {
    authorization_id: facts.standingAuthorization,
    authorization_digest: facts.standingAuthorizationDigest,
    scope: 'AEN_ATTESTATION_COMMITMENT_V1',
    expires_at_utc: facts.grantExpiresAt,
    state_event_sequence: '2',
    state_event_digest: revokedStanding.stateEventDigest,
    state_event_state: 'REVOKED',
    revocation_directive_digest: revokedStanding.wrapperDigest,
    status: 'REVOKED',
  };
  const redCurrentLiveAuthority = admitAuthorizationStatus(db, facts, {
    purpose: 'CURRENT_LIVE_QUERY', effectSubjectType: 'CURRENT_LIVE_STATE_SNAPSHOT',
    effectSubjectDigest: redSnapshotDigest, checkedMonotonic: BigInt(redSnapshotMonotonic),
    checkedUtc: redSnapshotUtc, headSequence: triadA0.headSequence,
    headDigest: triadA0.headDigest, suffix: 304,
    authorizationState: 'AUTHORIZATIONS_INACTIVE',
    standingProjection: revokedStandingProjection,
  });
  const redSnapshotEventHash = hex(634);
  ledger(db, {
    id: 'event-current-live-red-snapshot', hash: redSnapshotEventHash, actor: 'MINI/G0',
    type: 'SECTOR14_CURRENT_LIVE_SNAPSHOT_ADMITTED',
    subjectType: 'SECTOR14_CURRENT_LIVE_STATE_SNAPSHOT', subjectID: redSnapshotDigest,
    payloadDigest: redSnapshotDigest, previousHash: redCurrentLiveAuthority.eventHash,
  });
  snapshotInsert.run(
    redSnapshotDigest, facts.bindingID, facts.bindingDigest, facts.runtimeDigest, facts.policyDigest,
    redSnapshotPayload.runtime_convergence_state,
    runtimeHealthObservationDigest, 'CONVERGED', 'GREEN_AGGREGATE', aggregateAdmissionDigest,
    String(aggregateSourceEvent.seq), aggregateSourceEvent.event_hash,
    'LOCAL_TRIAD_GREEN_PUBLICATION_ELIGIBLE', triadA0.slotID, triadA0.sequence,
    triadA0.sequence, triadC0.sequence, triadG0.sequence, aggregateAdmissionDigest,
    finalityValidationAdmissionDigest, validationReceiptDigest,
    finalActivationDigest, registrationReceipt.receipt_digest,
    1, triadA0.headSequence, triadA0.headDigest, 'boot-session-1',
    redSnapshotMonotonic, redSnapshotUtc, 'event-current-live-red-snapshot',
    redSnapshotEventHash, JSON.stringify(redSignedSnapshot),
  );
  const redCurrentLiveBody = {
    ...currentLiveBody,
    observed_monotonic_ns: redSnapshotMonotonic,
    observed_utc: redSnapshotUtc,
    authorization_status_receipt_digest: redCurrentLiveAuthority.receiptDigest,
    current_state_snapshot_receipt_digest: redSnapshotDigest,
    result: 'CURRENT_LIVE_RED',
    reasons: ['CURRENT_STANDING_AUTHORIZATION_REVOKED'],
  };
  const redCurrentLiveDecision = {
    ...redCurrentLiveBody,
    decision_digest: digestCanonical(redCurrentLiveBody),
  };
  const redDecisionEventHash = hex(635);
  ledger(db, {
    id: 'event-current-live-red-decision', hash: redDecisionEventHash, actor: 'MINI/G0',
    type: 'SECTOR14_CURRENT_LIVE_EVALUATED', subjectType: 'SECTOR14_CURRENT_LIVE_DECISION',
    subjectID: redCurrentLiveDecision.decision_digest,
    payloadDigest: redCurrentLiveDecision.decision_digest,
    previousHash: redSnapshotEventHash,
  });
  currentLiveInsert.run(
    redCurrentLiveDecision.decision_digest, redSnapshotDigest,
    redCurrentLiveAuthority.receiptDigest, slotClock.receiptDigest, finalityTimingDigest,
    validationReceiptDigest, finalActivationDigest, registrationReceipt.receipt_digest,
    facts.bindingID, facts.bindingDigest, facts.runtimeDigest,
    facts.policyDigest, 'boot-session-1', redSnapshotMonotonic, redSnapshotUtc,
    triadA0.slotID, triadA0.sequence, 'GREEN_AGGREGATE', aggregateAdmissionDigest,
    String(aggregateSourceEvent.seq), aggregateSourceEvent.event_hash,
    'LOCAL_TRIAD_GREEN_PUBLICATION_ELIGIBLE', aggregateAdmissionDigest,
    finalityValidationAdmissionDigest, slotClock.payload.next_deadline_monotonic_ns,
    slotClock.payload.allowed_lateness_ns, redCurrentLiveDecision.freshness_expires_monotonic_ns,
    'CURRENT_LIVE_RED', JSON.stringify(redCurrentLiveDecision.reasons),
    JSON.stringify(redCurrentLiveDecision), 'event-current-live-red-decision',
    redDecisionEventHash,
  );
  const redDecisionEvent = db.prepare(
    "SELECT seq,event_hash FROM ledger_events WHERE event_id='event-current-live-red-decision'",
  ).get();
  const redCurrentLiveAdmission = {
    schema: 'agng.sector14.current-live-decision-admission-receipt.v1',
    protocol: 'AGNG-SECTOR14-CURRENT-LIVE-DECISION-ADMISSION/1.0',
    state: 'CURRENT_LIVE_DECISION_DURABLY_ADMITTED',
    decision_digest: redCurrentLiveDecision.decision_digest,
    decision_result: 'CURRENT_LIVE_RED',
    snapshot_receipt_digest: redSnapshotDigest,
    authorization_status_receipt_digest: redCurrentLiveAuthority.receiptDigest,
    authorization_disposition: 'NON_AUTHORIZING_HEALTH_FAILURE',
    ledger_event_id: 'event-current-live-red-decision',
    ledger_event_hash: redDecisionEvent.event_hash,
    ledger_event_head_sequence: String(redDecisionEvent.seq),
    ledger_event_head_digest: redDecisionEvent.event_hash,
    g0_writer_binding_digest: facts.g0WriterBindingDigest,
    transaction_mode: 'BEGIN_IMMEDIATE',
    latest_snapshot_cas: 'EXACT_MATCH',
  };
  const redAdmissionDigest = digestCanonical(redCurrentLiveAdmission);
  currentLiveAdmissionInsert.run(
    redAdmissionDigest, redCurrentLiveDecision.decision_digest, 'CURRENT_LIVE_RED',
    redSnapshotDigest, redCurrentLiveAuthority.receiptDigest,
    'NON_AUTHORIZING_HEALTH_FAILURE', 'event-current-live-red-decision',
    redDecisionEvent.event_hash, String(redDecisionEvent.seq), redDecisionEvent.event_hash,
    facts.g0WriterBindingDigest, JSON.stringify(redCurrentLiveAdmission),
  );
  assert.equal(
    db.prepare(`SELECT count(*) AS n FROM sector14_current_live_decision_admission_receipts
      WHERE decision_result='CURRENT_LIVE_RED'`).get().n,
    1,
  );
  db.exec('SAVEPOINT red_admission_substitution');
  assert.throws(
    () => currentLiveAdmissionInsert.run(
      hex(639), redCurrentLiveDecision.decision_digest, 'CURRENT_LIVE_RED',
      redSnapshotDigest, redCurrentLiveAuthority.receiptDigest,
      'ACTIVE_CURRENT_QUERY', 'event-current-live-red-decision',
      redDecisionEvent.event_hash, String(redDecisionEvent.seq), redDecisionEvent.event_hash,
      facts.g0WriterBindingDigest,
      JSON.stringify({ ...redCurrentLiveAdmission, authorization_disposition: 'ACTIVE_CURRENT_QUERY' }),
    ),
    /CURRENT_LIVE_DECISION_ADMISSION_(?:EXACT_CAS_REQUIRED|REPLACE_FORBIDDEN)/,
  );
  db.exec('ROLLBACK TO red_admission_substitution');
  db.exec('RELEASE red_admission_substitution');
  const currentLiveSnapshotTriggerSql = db.prepare(`SELECT sql FROM sqlite_master
    WHERE type='trigger' AND name='sector14_current_live_snapshot_exact_latest'`).get().sql;
  assert.doesNotMatch(
    currentLiveSnapshotTriggerSql,
    /activation_validation\.aggregate_commitment_digest\s*=\s*commitment\.commitment_digest/,
    'immutable first-slot activation eligibility must not be equated with the latest hourly commitment',
  );

  db.exec('PRAGMA recursive_triggers=OFF; PRAGMA foreign_keys=OFF;');
  assert.throws(
    () => replaceExistingRow(db, 'sector14_final_activation_records', 'final_activation_digest=?', [finalActivationDigest], { terminal: 'FORGED' }),
    /FINAL_ACTIVATION_REPLACE_FORBIDDEN/,
  );
  assert.throws(
    () => replaceExistingRow(db, 'sector14_current_live_state_snapshot_receipts', 'receipt_digest=?', [snapshotDigest], { latest_sequence: '999' }),
    /CURRENT_LIVE_SNAPSHOT_REPLACE_FORBIDDEN/,
  );
  assert.throws(
    () => replaceExistingRow(db, 'sector14_current_live_decisions', 'decision_digest=?', [currentLiveDecision.decision_digest], { result: 'CURRENT_LIVE_RED' }),
    /CURRENT_LIVE_DECISION_REPLACE_FORBIDDEN/,
  );
  assert.throws(
    () => replaceExistingRow(db, 'sector14_current_live_decision_admission_receipts', 'receipt_digest=?', [currentLiveAdmissionDigest], { decision_result: 'CURRENT_LIVE_RED' }),
    /CURRENT_LIVE_DECISION_ADMISSION_REPLACE_FORBIDDEN/,
  );
  db.exec('PRAGMA recursive_triggers=ON; PRAGMA foreign_keys=ON;');

  assert.throws(
    () => db.prepare("UPDATE sector14_runtime_state SET writer_id='MINI/G0:test-writer',local_state='LOCAL_HW_RED',updated_at='x' WHERE root_id='A0'").run(),
    /STATE_ONLY_DOWNGRADE_REQUIRES_CURRENT_LEDGER_EVIDENCE/,
  );
  const replayPayload = {
    ...snapshotPayload, observed_monotonic_ns: String(BigInt(snapshotObservedMonotonic) + 1n),
    observed_utc: '2026-01-01T00:15:00.604Z',
  };
  const replaySnapshot = {
    ...signedSnapshot, payload: replayPayload,
    signature: { ...signedSnapshot.signature, signed_payload_digest: digestCanonical(replayPayload) },
  };
  const replayDigest = digestCanonical(replaySnapshot);
  ledger(db, {
    id: 'event-current-live-replay', hash: hex(633), actor: 'MINI/G0',
    type: 'SECTOR14_CURRENT_LIVE_SNAPSHOT_ADMITTED',
    subjectType: 'SECTOR14_CURRENT_LIVE_STATE_SNAPSHOT', subjectID: replayDigest,
    payloadDigest: replayDigest,
  });
  snapshotInsert.run(
    replayDigest, facts.bindingID, facts.bindingDigest, facts.runtimeDigest, facts.policyDigest,
    replayPayload.runtime_convergence_state,
    runtimeHealthObservationDigest, 'CONVERGED', 'GREEN_AGGREGATE', aggregateAdmissionDigest,
    String(aggregateSourceEvent.seq), aggregateSourceEvent.event_hash,
    'LOCAL_TRIAD_GREEN_PUBLICATION_ELIGIBLE', triadA0.slotID, triadA0.sequence,
    triadA0.sequence, triadC0.sequence, triadG0.sequence, aggregateAdmissionDigest,
    finalityValidationAdmissionDigest, validationReceiptDigest,
    finalActivationDigest, registrationReceipt.receipt_digest,
    1, triadA0.headSequence, triadA0.headDigest, 'boot-session-1',
    replayPayload.observed_monotonic_ns, replayPayload.observed_utc,
    'event-current-live-replay', hex(633), JSON.stringify(replaySnapshot),
  );
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  db.close();
});

test('G0 aggregate admission rejects a cross-root evidence divergence', () => {
  const db = database();
  db.exec(migration);
  const facts = authorizeAndActivate(db);
  const common = {
    sequence: 1, previousDigest: 'GENESIS', monotonic: 1_000_000_000_000n,
    headSequence: 10, headDigest: hex(701), evidenceManifestDigest: hex(702),
  };
  const a0 = admitGreenSlot(db, facts, { ...common, rootID: 'A0', attestationDigest: hex(703) });
  db.exec('SAVEPOINT divergent_manifest');
  assert.throws(() => admitGreenSlot(db, facts, {
    ...common, rootID: 'C0', attestationDigest: hex(704), evidenceManifestDigest: hex(799),
  }), /PRECHECK_SLOT_JOIN_REQUIRED/);
  db.exec('ROLLBACK TO divergent_manifest; RELEASE divergent_manifest');
  const c0 = admitGreenSlot(db, facts, { ...common, rootID: 'C0', attestationDigest: hex(704) });
  const g0 = admitGreenSlot(db, facts, { ...common, rootID: 'G0', attestationDigest: hex(705) });
  const dummyTriadDigest = hex(708);
  const dummyClockDigest = hex(709);
  const dummyStatusDigest = hex(710);
  const divergentAdmission = {
    schema: 'agng.sector14.aggregate-admission-record.v1',
    state: 'G0_AGGREGATE_ADMITTED', slot_id: a0.slotID, binding_id: facts.bindingID,
    local_triad_digest: dummyTriadDigest,
    slot_admission_clock_receipt_digest: dummyClockDigest,
    authorization_status_receipt_digest: dummyStatusDigest,
    a0_attestation_digest: a0.attestationDigest,
    c0_attestation_digest: c0.attestationDigest,
    g0_attestation_digest: g0.attestationDigest,
  };
  const aggregateDigest = digestCanonical(divergentAdmission);
  const eventHash = hex(707);
  ledger(db, {
    id: 'event-divergent-aggregate', hash: eventHash, actor: 'MINI/G0',
    type: 'SECTOR14_TRIAD_AGGREGATE_ADMITTED', subjectType: 'SECTOR14_ATTESTATION_TRIAD',
    subjectID: aggregateDigest, payloadDigest: aggregateDigest,
  });
  assert.throws(() => db.prepare(`INSERT INTO sector14_aggregate_admissions(
    aggregate_admission_digest,slot_id,binding_id,local_triad_digest,
    slot_admission_clock_receipt_digest,authorization_status_receipt_digest,
    a0_attestation_digest,c0_attestation_digest,g0_attestation_digest,
    admission_ledger_event_id,admission_ledger_event_hash,admission_json,created_at
  ) VALUES(?,?,?,?,?,?,?,?,?,'event-divergent-aggregate',?,?,'2026-01-01T00:00:00.000Z')`).run(
    aggregateDigest, a0.slotID, facts.bindingID, dummyTriadDigest, dummyClockDigest,
    dummyStatusDigest,
    a0.attestationDigest, c0.attestationDigest, g0.attestationDigest, eventHash,
    JSON.stringify(divergentAdmission),
  ), /EXACT_TRIAD_REQUIRED/);
  db.close();
});

test('slot clock rechecks finite Owner expiry after status and before commit', () => {
  const db = database();
  db.exec(migration);
  const facts = authorizeAndActivate(db, { grantExpiresAt: '2998-01-01T00:00:00.000Z' });
  const common = {
    sequence: 1, previousDigest: 'GENESIS', monotonic: 1_000_000_000_000n,
    headSequence: 10, headDigest: hex(771), evidenceManifestDigest: hex(772),
  };
  const a0 = admitGreenSlot(db, facts, { ...common, rootID: 'A0', attestationDigest: hex(773) });
  const c0 = admitGreenSlot(db, facts, { ...common, rootID: 'C0', attestationDigest: hex(774) });
  const g0 = admitGreenSlot(db, facts, { ...common, rootID: 'G0', attestationDigest: hex(775) });
  assert.throws(() => admitSlotClock(db, facts, {
    a0, c0, g0, observedMonotonic: 1_000_000_100_000n,
    observedUtc: '2999-01-01T00:00:00.000Z', suffix: 77,
  }), /EXACT_SLOT_ADMISSION_CLOCK_RECEIPT_REQUIRED/);
  assert.equal(db.prepare('SELECT count(*) AS n FROM sector14_slot_admission_clock_receipts').get().n, 0);
  db.close();
});

test('typed root gaps, aggregate gap, and boot transition reject substitution', () => {
  const db = database();
  db.exec(migration);
  const facts = authorizeAndActivate(db);
  const previous = {};
  for (const [index, rootID] of ['A0', 'C0', 'G0'].entries()) {
    previous[rootID] = admitGreenSlot(db, facts, {
      rootID, sequence: 1, previousDigest: 'GENESIS',
      attestationDigest: hex(810 + index), monotonic: 1_000_000_000_000n,
      headSequence: 20, headDigest: hex(820), evidenceManifestDigest: hex(821),
    });
  }

  const gapByRoot = {};
  const currentSlotID = 'hourly:boot-session-2:2';
  for (const [index, rootID] of ['A0', 'C0', 'G0'].entries()) {
    const receipt = {
      schema: 'agng.sector14.gap-receipt.v1',
      assurance_profile: 'HOST_ASSISTED_HARDWARE_BACKED_ATTESTATION_NOT_CONFIDENTIAL_TEE',
      host_id: 'mini-1', host_binding_digest: facts.bindingDigest,
      runtime_binding_digest: facts.runtimeDigest, policy_digest: facts.policyDigest,
      root_id: rootID, previous_boot_session_id: 'boot-session-1',
      current_boot_session_id: 'boot-session-2', previous_slot_id: previous[rootID].slotID,
      current_slot_id: currentSlotID, previous_sequence: '1', current_sequence: '2',
      previous_continuity_kind: 'ADMITTED_ATTESTATION',
      previous_continuity_digest: previous[rootID].attestationDigest,
      expected_deadline_monotonic_ns: previous[rootID].deadline,
      observed_monotonic_ns: '1000', observed_utc: '2026-01-01T00:10:00.000Z',
      interval_ns: '3600000000000', allowed_lateness_ns: '120000000000',
      missed_intervals: '1', aen_epoch_id: 'epoch-1', aen_fence: '1',
      aen_event_head_sequence: '20', aen_event_head_digest: hex(820),
      reason: 'REBOOT', state: 'LOCAL_HW_RED',
    };
    const receiptDigest = digestCanonical(receipt);
    const eventID = `event-root-gap-${rootID}`;
    const eventHash = hex(830 + index);
    ledger(db, {
      id: eventID, hash: eventHash, actor: 'MINI/G0',
      type: 'SECTOR14_ROOT_GAP_ADMITTED', subjectType: 'SECTOR14_ROOT_GAP',
      subjectID: receiptDigest, payloadDigest: receiptDigest,
    });
    const insert = db.prepare(`INSERT INTO sector14_gap_receipts(
      receipt_digest,assurance_profile,host_id,host_binding_digest,runtime_binding_digest,
      policy_digest,root_id,previous_boot_session_id,current_boot_session_id,
      previous_slot_id,current_slot_id,previous_sequence,current_sequence,
      previous_continuity_kind,previous_continuity_digest,
      expected_deadline_monotonic_ns,observed_monotonic_ns,
      observed_utc,interval_ns,allowed_lateness_ns,missed_intervals,aen_epoch_id,
      aen_fence,aen_event_head_sequence,aen_event_head_digest,reason,state,
      ledger_event_id,ledger_event_hash,receipt_json,created_at
    ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'LOCAL_HW_RED',?,?,?,
      '2026-01-01T00:10:00.000Z')`);
    const args = [
      receiptDigest, receipt.assurance_profile, receipt.host_id, receipt.host_binding_digest,
      receipt.runtime_binding_digest, receipt.policy_digest, rootID,
      receipt.previous_boot_session_id, receipt.current_boot_session_id,
      receipt.previous_slot_id, receipt.current_slot_id, receipt.previous_sequence,
      receipt.current_sequence, receipt.previous_continuity_kind,
      receipt.previous_continuity_digest,
      receipt.expected_deadline_monotonic_ns, receipt.observed_monotonic_ns,
      receipt.observed_utc, receipt.interval_ns, receipt.allowed_lateness_ns,
      receipt.missed_intervals, receipt.aen_epoch_id, receipt.aen_fence,
      receipt.aen_event_head_sequence, receipt.aen_event_head_digest, receipt.reason,
      eventID, eventHash,
    ];
    if (rootID === 'A0') {
      assert.throws(
        () => insert.run(...args, JSON.stringify({ ...receipt, previous_sequence: '0' })),
        /ROOT_GAP_EXACT_RECORD/,
      );
    }
    insert.run(...args, JSON.stringify(receipt));
    gapByRoot[rootID] = { receipt, receiptDigest };
  }

  const aggregate = {
    schema: 'agng.sector14.aggregate-gap-receipt.v1',
    assurance_profile: 'HOST_ASSISTED_HARDWARE_BACKED_ATTESTATION_NOT_CONFIDENTIAL_TEE',
    host_id: 'mini-1', host_binding_digest: facts.bindingDigest,
    runtime_binding_digest: facts.runtimeDigest, policy_digest: facts.policyDigest,
    previous_boot_session_id: 'boot-session-1', current_boot_session_id: 'boot-session-2',
    current_slot_id: currentSlotID,
    root_gap_receipt_digests: Object.fromEntries(
      ['A0', 'C0', 'G0'].map((rootID) => [rootID, gapByRoot[rootID].receiptDigest]),
    ),
    aen_epoch_id: 'epoch-1', aen_fence: '1', aen_event_head_sequence: '20',
    aen_event_head_digest: hex(820), observed_utc: '2026-01-01T00:10:00.000Z',
    reason: 'REBOOT', state: 'LOCAL_TRIAD_RED_GAP',
  };
  const aggregateDigest = digestCanonical(aggregate);
  ledger(db, {
    id: 'event-aggregate-gap', hash: hex(840), actor: 'MINI/G0',
    type: 'SECTOR14_AGGREGATE_GAP_ADMITTED', subjectType: 'SECTOR14_AGGREGATE_GAP',
    subjectID: aggregateDigest, payloadDigest: aggregateDigest,
  });
  const insertAggregate = db.prepare(`INSERT INTO sector14_aggregate_gap_receipts(
    receipt_digest,assurance_profile,host_id,host_binding_digest,runtime_binding_digest,
    policy_digest,previous_boot_session_id,current_boot_session_id,current_slot_id,
    a0_gap_receipt_digest,c0_gap_receipt_digest,g0_gap_receipt_digest,aen_epoch_id,
    aen_fence,aen_event_head_sequence,aen_event_head_digest,observed_utc,reason,state,
    ledger_event_id,ledger_event_hash,receipt_json,created_at
  ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'LOCAL_TRIAD_RED_GAP',
    'event-aggregate-gap',?,?, '2026-01-01T00:10:00.000Z')`);
  const aggregateArgs = [
    aggregateDigest, aggregate.assurance_profile, aggregate.host_id,
    aggregate.host_binding_digest, aggregate.runtime_binding_digest, aggregate.policy_digest,
    aggregate.previous_boot_session_id, aggregate.current_boot_session_id,
    aggregate.current_slot_id, gapByRoot.A0.receiptDigest, gapByRoot.C0.receiptDigest,
    gapByRoot.G0.receiptDigest, aggregate.aen_epoch_id, aggregate.aen_fence,
    aggregate.aen_event_head_sequence, aggregate.aen_event_head_digest,
    aggregate.observed_utc, aggregate.reason, hex(840),
  ];
  assert.throws(
    () => insertAggregate.run(...aggregateArgs, JSON.stringify({
      ...aggregate,
      root_gap_receipt_digests: { ...aggregate.root_gap_receipt_digests, C0: gapByRoot.A0.receiptDigest },
    })),
    /AGGREGATE_GAP_EXACT_TRIAD/,
  );
  insertAggregate.run(...aggregateArgs, JSON.stringify(aggregate));

  const transition = {
    schema: 'agng.sector14.boot-transition.v1',
    assurance_profile: 'HOST_ASSISTED_HARDWARE_BACKED_ATTESTATION_NOT_CONFIDENTIAL_TEE',
    host_id: 'mini-1', host_binding_digest: facts.bindingDigest,
    runtime_binding_digest: facts.runtimeDigest, policy_digest: facts.policyDigest,
    previous_boot_session_id: 'boot-session-1', current_boot_session_id: 'boot-session-2',
    previous_root_continuity: Object.fromEntries(
      ['A0', 'C0', 'G0'].map((rootID) => [rootID, {
        kind: 'ADMITTED_ATTESTATION',
        digest: previous[rootID].attestationDigest,
        slot_id: previous[rootID].slotID,
      }]),
    ),
    aggregate_gap_receipt_digest: aggregateDigest, aen_epoch_id: 'epoch-1', aen_fence: '1',
    aen_event_head_sequence: '20', aen_event_head_digest: hex(820), reason: 'REBOOT',
    observed_utc: '2026-01-01T00:10:00.000Z', state: 'LOCAL_HW_RED_BOOT_TRANSITION',
  };
  const transitionDigest = digestCanonical(transition);
  ledger(db, {
    id: 'event-boot-transition', hash: hex(841), actor: 'MINI/G0',
    type: 'SECTOR14_BOOT_TRANSITION_ADMITTED', subjectType: 'SECTOR14_BOOT_TRANSITION',
    subjectID: transitionDigest, payloadDigest: transitionDigest,
  });
  const insertTransition = db.prepare(`INSERT INTO sector14_boot_transitions(
    transition_digest,assurance_profile,host_id,host_binding_digest,runtime_binding_digest,
    policy_digest,previous_boot_session_id,current_boot_session_id,
    a0_previous_continuity_kind,a0_previous_continuity_digest,a0_previous_slot_id,
    c0_previous_continuity_kind,c0_previous_continuity_digest,c0_previous_slot_id,
    g0_previous_continuity_kind,g0_previous_continuity_digest,g0_previous_slot_id,
    aggregate_gap_receipt_digest,aen_epoch_id,aen_fence,aen_event_head_sequence,
    aen_event_head_digest,reason,observed_utc,state,ledger_event_id,ledger_event_hash,
    transition_json,created_at
  ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'LOCAL_HW_RED_BOOT_TRANSITION',
    'event-boot-transition',?,?,'2026-01-01T00:10:00.000Z')`);
  const transitionArgs = [
    transitionDigest, transition.assurance_profile, transition.host_id,
    transition.host_binding_digest, transition.runtime_binding_digest, transition.policy_digest,
    transition.previous_boot_session_id, transition.current_boot_session_id,
    'ADMITTED_ATTESTATION', previous.A0.attestationDigest, previous.A0.slotID,
    'ADMITTED_ATTESTATION', previous.C0.attestationDigest, previous.C0.slotID,
    'ADMITTED_ATTESTATION', previous.G0.attestationDigest, previous.G0.slotID,
    aggregateDigest, transition.aen_epoch_id, transition.aen_fence,
    transition.aen_event_head_sequence, transition.aen_event_head_digest,
    transition.reason, transition.observed_utc, hex(841),
  ];
  assert.throws(
    () => insertTransition.run(...transitionArgs, JSON.stringify({
      ...transition,
      previous_root_continuity: {
        ...transition.previous_root_continuity,
        G0: { ...transition.previous_root_continuity.G0, digest: previous.C0.attestationDigest },
      },
    })),
    /BOOT_TRANSITION_EXACT_GAP/,
  );
  insertTransition.run(...transitionArgs, JSON.stringify(transition));
  assert.equal(db.prepare('SELECT count(*) AS n FROM sector14_gap_receipts').get().n, 3);
  assert.equal(db.prepare('SELECT count(*) AS n FROM sector14_aggregate_gap_receipts').get().n, 1);
  assert.equal(db.prepare('SELECT count(*) AS n FROM sector14_boot_transitions').get().n, 1);
  // These are native-only write surfaces.  Exercise their BEFORE INSERT
  // contracts directly (rather than relying on the in-memory coordinator) so
  // a JSON-shaped substitute cannot pass the new reboot/stale tables.
  assert.throws(() => db.prepare(`INSERT INTO sector14_current_boot_cadence_anchors(
    anchor_digest,boot_transition_digest,aggregate_gap_receipt_digest,binding_id,current_boot_session_id,observed_monotonic_ns,anchor_json,created_at
  ) VALUES(?,?,?,?,?,?,?,'x')`).run(hex(890), transitionDigest, aggregateDigest, facts.bindingID, 'boot-session-2', '1000', '{}'), /CURRENT_BOOT_ANCHOR_EXACT_MEASURED_JOIN_REQUIRED/);
  assert.throws(() => db.prepare(`INSERT INTO sector14_current_boot_cadence_anchor_admissions(
    receipt_digest,anchor_digest,ledger_event_id,ledger_event_hash,receipt_json,created_at
  ) VALUES(?,?,?,?,?,'x')`).run(hex(891), hex(890), 'missing-anchor-event', hex(892), '{}'), /CURRENT_BOOT_ANCHOR_ADMISSION_EXACT_CAS_REQUIRED/);
  assert.throws(() => db.prepare(`INSERT INTO sector14_boot_transition_reanchor_bundles(
    bundle_digest,stale_slot_directive_digest,stale_slot_directive_admission_receipt_digest,aggregate_gap_receipt_digest,boot_transition_digest,current_boot_anchor_digest,current_boot_anchor_admission_receipt_digest,successor_slot_directive_digest,successor_slot_directive_admission_receipt_digest,bundle_json,created_at
  ) VALUES(?,?,?,?,?,?,?,?,?,?,'x')`).run(hex(893), hex(894), hex(895), aggregateDigest, transitionDigest, hex(890), hex(891), hex(896), hex(897), '{}'), /SECTOR14_BOOT_REANCHOR_REQUIRES_ADAPTER_OWNED_ATOMIC_PRIMITIVE/);
  assert.throws(() => db.prepare(`INSERT INTO sector14_boot_transition_reanchor_admissions(
    receipt_digest,bundle_digest,ledger_event_id,ledger_event_hash,receipt_json,created_at
  ) VALUES(?,?,?,?,?,'x')`).run(hex(898), hex(893), 'missing-bundle-event', hex(899), '{}'), /SECTOR14_BOOT_REANCHOR_REQUIRES_ADAPTER_OWNED_ATOMIC_PRIMITIVE/);
  assert.throws(() => db.prepare(`INSERT INTO sector14_stale_slot_directive_gap_closures(
    closure_receipt_digest,slot_directive_digest,slot_directive_admission_receipt_digest,slot_execution_binding_receipt_digest,slot_execution_provenance_evidence_digest,aggregate_gap_receipt_digest,successor_slot_directive_digest,successor_slot_directive_admission_receipt_digest,g0_writer_binding_digest,receipt_json,created_at
  ) VALUES(?,?,?,?,?,?,?,?,?,?,'x')`).run(hex(900), hex(901), hex(902), hex(903), hex(904), aggregateDigest, hex(905), hex(906), facts.g0WriterBindingDigest, '{}'), /STALE_CLOSURE_(?:EXACT_ATOMIC_JOIN_REQUIRED|REQUIRES_ADAPTER_OWNED_ATOMIC_PRIMITIVE)/);
  assert.throws(() => db.prepare(`INSERT INTO sector14_stale_slot_directive_gap_closure_admissions(
    receipt_digest,closure_receipt_digest,slot_directive_digest,aggregate_gap_receipt_digest,successor_slot_directive_digest,successor_slot_directive_admission_receipt_digest,ledger_event_id,ledger_event_hash,receipt_json,created_at
  ) VALUES(?,?,?,?,?,?,?,?,?,'x')`).run(hex(907), hex(900), hex(901), aggregateDigest, hex(905), hex(906), 'missing-closure-event', hex(908), '{}'), /STALE_CLOSURE_(?:ADMISSION_CAS_REQUIRED|REQUIRES_ADAPTER_OWNED_ATOMIC_PRIMITIVE)/);
  assert.throws(() => db.prepare('DELETE FROM sector14_gap_receipts WHERE root_id=?').run('A0'), /append-only/);
  db.close();
});
