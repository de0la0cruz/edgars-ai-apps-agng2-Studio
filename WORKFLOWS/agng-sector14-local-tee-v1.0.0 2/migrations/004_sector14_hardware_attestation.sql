PRAGMA foreign_keys = ON;
-- SQLite suppresses DELETE triggers fired by INSERT OR REPLACE unless
-- recursive triggers are enabled.  Sector 14 uses no-delete triggers as an
-- append-only boundary, so every migration and production G0 connection must
-- set and verify this pragma before accepting work.
PRAGMA recursive_triggers = ON;
PRAGMA journal_mode = WAL;
PRAGMA synchronous = FULL;
PRAGMA busy_timeout = 5000;
BEGIN IMMEDIATE;

-- Refuse a partially ordered or colliding live schema before creating any
-- Sector 14 object. Package digest verification remains an installer gate;
-- schema_migrations itself stores names, not file digests.
CREATE TEMP TABLE sector14_v4_migration_guard (
  ok INTEGER NOT NULL CHECK (ok = 1)
);
INSERT INTO sector14_v4_migration_guard(ok)
SELECT CASE WHEN
  EXISTS (SELECT 1 FROM schema_migrations WHERE version = 1 AND name = 'initial_protocol_schema')
  AND EXISTS (SELECT 1 FROM schema_migrations WHERE version = 2 AND name = 'executable_truth_addendum')
  AND EXISTS (SELECT 1 FROM schema_migrations WHERE version = 3 AND name = 'owner_mobile_execution_bridge_v2')
  AND NOT EXISTS (SELECT 1 FROM schema_migrations WHERE version >= 4)
  AND (SELECT max(version) FROM schema_migrations) = 3
  AND NOT EXISTS (SELECT 1 FROM sqlite_master WHERE lower(name) GLOB 'sector14_*')
THEN 1 ELSE 0 END;
DROP TABLE sector14_v4_migration_guard;

-- Sector 14 is a WRITE_FORWARD successor to nonce-echo root freshness. This
-- migration stages the hardware-bound schema. ENFORCED cutover is a distinct,
-- receipted transaction after the native/Docker/root canaries pass.
CREATE TABLE IF NOT EXISTS sector14_protocol_control (
  singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
  protocol TEXT NOT NULL CHECK (protocol = 'AGNG-SECTOR14-HARDWARE-BOUND-ATTESTATION/1.0'),
  assurance_profile TEXT NOT NULL CHECK (assurance_profile = 'HOST_ASSISTED_HARDWARE_BACKED_ATTESTATION_NOT_CONFIDENTIAL_TEE'),
  mode TEXT NOT NULL CHECK (mode IN ('STAGED', 'ENFORCED', 'REVOKED')),
  legacy_nonce_enabled INTEGER NOT NULL CHECK (legacy_nonce_enabled IN (0, 1)),
  single_writer_id TEXT,
  policy_digest TEXT CHECK (policy_digest IS NULL OR length(policy_digest) = 64),
  cutover_digest TEXT CHECK (cutover_digest IS NULL OR length(cutover_digest) = 64),
  owner_authorization_id TEXT REFERENCES owner_authorizations(authorization_id),
  cutover_ledger_event_id TEXT REFERENCES ledger_events(event_id),
  cutover_ledger_event_hash TEXT CHECK (cutover_ledger_event_hash IS NULL OR length(cutover_ledger_event_hash) = 64),
  prepared_cutover_digest TEXT CHECK (prepared_cutover_digest IS NULL OR length(prepared_cutover_digest) = 64),
  prepared_runtime_binding_digest TEXT CHECK (prepared_runtime_binding_digest IS NULL OR length(prepared_runtime_binding_digest) = 64),
  prepared_runtime_config_path TEXT,
  runtime_convergence_state TEXT NOT NULL DEFAULT 'NOT_PREPARED' CHECK (runtime_convergence_state IN ('NOT_PREPARED', 'PENDING_POSTCOMMIT', 'CONVERGED', 'RED_CUTOVER_RUNTIME_MISMATCH')),
  convergence_receipt_digest TEXT CHECK (convergence_receipt_digest IS NULL OR length(convergence_receipt_digest) = 64),
  activated_at TEXT,
  updated_at TEXT NOT NULL,
  CHECK (mode <> 'ENFORCED' OR legacy_nonce_enabled = 0),
  CHECK (mode <> 'ENFORCED' OR single_writer_id IS NOT NULL),
  CHECK (mode <> 'ENFORCED' OR policy_digest IS NOT NULL),
  CHECK (mode <> 'ENFORCED' OR cutover_digest IS NOT NULL),
  CHECK (mode <> 'ENFORCED' OR owner_authorization_id IS NOT NULL),
  CHECK (mode <> 'ENFORCED' OR cutover_ledger_event_id IS NOT NULL),
  CHECK (mode <> 'ENFORCED' OR cutover_ledger_event_hash IS NOT NULL),
  CHECK (mode <> 'ENFORCED' OR prepared_cutover_digest IS NOT NULL),
  CHECK (mode <> 'ENFORCED' OR prepared_runtime_binding_digest IS NOT NULL),
  CHECK (mode <> 'ENFORCED' OR prepared_runtime_config_path GLOB '/*'),
  CHECK (mode <> 'ENFORCED' OR runtime_convergence_state <> 'NOT_PREPARED'),
  CHECK (runtime_convergence_state NOT IN ('CONVERGED', 'RED_CUTOVER_RUNTIME_MISMATCH') OR convergence_receipt_digest IS NOT NULL),
  CHECK (single_writer_id IS NULL OR single_writer_id GLOB 'MINI/G0:*')
);

INSERT INTO sector14_protocol_control (
  singleton_id, protocol, assurance_profile, mode, legacy_nonce_enabled, updated_at
) VALUES (
  1,
  'AGNG-SECTOR14-HARDWARE-BOUND-ATTESTATION/1.0',
  'HOST_ASSISTED_HARDWARE_BACKED_ATTESTATION_NOT_CONFIDENTIAL_TEE',
  'STAGED',
  1,
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
);

CREATE TABLE IF NOT EXISTS sector14_host_bindings (
  binding_id TEXT PRIMARY KEY,
  binding_digest TEXT NOT NULL UNIQUE CHECK (length(binding_digest) = 64),
  binding_json TEXT NOT NULL CHECK (json_valid(binding_json)),
  host_id TEXT NOT NULL,
  host_role TEXT NOT NULL CHECK (host_role = 'MINI_CANONICAL'),
  public_key_spki_der_base64 TEXT NOT NULL,
  public_key_spki_sha256 TEXT NOT NULL UNIQUE CHECK (length(public_key_spki_sha256) = 64),
  key_application_tag TEXT NOT NULL,
  keychain_access_group TEXT NOT NULL CHECK (length(keychain_access_group) > 0),
  key_accessibility TEXT NOT NULL CHECK (key_accessibility = 'kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly'),
  signer_provider TEXT NOT NULL CHECK (signer_provider = 'APPLE_SECURE_ENCLAVE'),
  signer_assurance TEXT NOT NULL CHECK (signer_assurance = 'NON_EXPORTABLE_P256_KEY_OPERATION'),
  native_attestor_digest TEXT NOT NULL CHECK (length(native_attestor_digest) = 64),
  native_code_signature_digest TEXT NOT NULL CHECK (length(native_code_signature_digest) = 64),
  verifier_image_digest TEXT NOT NULL CHECK (verifier_image_digest GLOB 'sha256:*' AND length(verifier_image_digest) = 71),
  policy_digest TEXT NOT NULL CHECK (length(policy_digest) = 64),
  runtime_binding_digest TEXT NOT NULL CHECK (length(runtime_binding_digest) = 64),
  activation_candidate_digest TEXT NOT NULL CHECK (length(activation_candidate_digest) = 64),
  state TEXT NOT NULL CHECK (state IN ('CANDIDATE', 'CURRENT', 'REVOKED')),
  owner_authorization_id TEXT REFERENCES owner_authorizations(authorization_id),
  standing_publication_authorization_id TEXT REFERENCES owner_authorizations(authorization_id),
  standing_publication_authorization_digest TEXT CHECK (standing_publication_authorization_digest IS NULL OR length(standing_publication_authorization_digest) = 64),
  enforcement_admission_digest TEXT REFERENCES sector14_enforcement_admissions(enforcement_admission_digest),
  activation_ledger_event_id TEXT REFERENCES ledger_events(event_id),
  activation_ledger_event_hash TEXT CHECK (activation_ledger_event_hash IS NULL OR length(activation_ledger_event_hash) = 64),
  revocation_digest TEXT CHECK (revocation_digest IS NULL OR length(revocation_digest) = 64),
  revocation_owner_authorization_id TEXT REFERENCES owner_authorizations(authorization_id),
  revocation_ledger_event_id TEXT REFERENCES ledger_events(event_id),
  revocation_ledger_event_hash TEXT CHECK (revocation_ledger_event_hash IS NULL OR length(revocation_ledger_event_hash) = 64),
  created_at TEXT NOT NULL,
  activated_at TEXT,
  revoked_at TEXT,
  CHECK (state <> 'CURRENT' OR activated_at IS NOT NULL),
  CHECK (state <> 'CURRENT' OR owner_authorization_id IS NOT NULL),
  CHECK (state <> 'CURRENT' OR standing_publication_authorization_id IS NOT NULL),
  CHECK (state <> 'CURRENT' OR standing_publication_authorization_digest IS NOT NULL),
  CHECK (state <> 'CURRENT' OR enforcement_admission_digest IS NOT NULL),
  CHECK (state <> 'CURRENT' OR activation_ledger_event_id IS NOT NULL),
  CHECK (state <> 'CURRENT' OR activation_ledger_event_hash IS NOT NULL),
  CHECK (state <> 'CANDIDATE' OR (owner_authorization_id IS NULL AND standing_publication_authorization_id IS NULL AND standing_publication_authorization_digest IS NULL AND enforcement_admission_digest IS NULL AND activation_ledger_event_id IS NULL AND activation_ledger_event_hash IS NULL AND activated_at IS NULL)),
  CHECK (state = 'REVOKED' OR (revocation_digest IS NULL AND revocation_owner_authorization_id IS NULL AND revocation_ledger_event_id IS NULL AND revocation_ledger_event_hash IS NULL AND revoked_at IS NULL)),
  CHECK (state <> 'REVOKED' OR revoked_at IS NOT NULL),
  CHECK (state <> 'REVOKED' OR revocation_digest IS NOT NULL),
  CHECK (state <> 'REVOKED' OR revocation_owner_authorization_id IS NOT NULL),
  CHECK (state <> 'REVOKED' OR revocation_ledger_event_id IS NOT NULL),
  CHECK (state <> 'REVOKED' OR revocation_ledger_event_hash IS NOT NULL)
);

CREATE UNIQUE INDEX IF NOT EXISTS sector14_one_current_host_binding
  ON sector14_host_bindings((1))
  WHERE state = 'CURRENT';

CREATE TABLE IF NOT EXISTS sector14_root_activation_approvals (
  approval_digest TEXT PRIMARY KEY CHECK (length(approval_digest) = 64),
  binding_id TEXT NOT NULL REFERENCES sector14_host_bindings(binding_id),
  binding_digest TEXT NOT NULL CHECK (length(binding_digest) = 64),
  activation_candidate_digest TEXT NOT NULL CHECK (length(activation_candidate_digest) = 64),
  root_id TEXT NOT NULL CHECK (root_id IN ('A0', 'C0', 'G0')),
  decision TEXT NOT NULL CHECK (decision = 'APPROVE'),
  ledger_event_id TEXT NOT NULL REFERENCES ledger_events(event_id),
  ledger_event_hash TEXT NOT NULL CHECK (length(ledger_event_hash) = 64),
  approval_json TEXT NOT NULL CHECK (json_valid(approval_json)),
  created_at TEXT NOT NULL,
  UNIQUE (binding_id, root_id)
);

CREATE TRIGGER IF NOT EXISTS sector14_root_approval_requires_candidate_and_aen_event
BEFORE INSERT ON sector14_root_activation_approvals
WHEN NOT EXISTS (
  SELECT 1 FROM sector14_host_bindings AS binding
  WHERE binding.binding_id = NEW.binding_id
    AND binding.binding_digest = NEW.binding_digest
    AND binding.activation_candidate_digest = NEW.activation_candidate_digest
    AND binding.state = 'CANDIDATE'
)
OR NOT EXISTS (
  SELECT 1 FROM ledger_events AS event
  WHERE event.event_id = NEW.ledger_event_id
    AND event.event_hash = NEW.ledger_event_hash
    AND event.actor = 'MINI/' || NEW.root_id
    AND event.event_type = 'SECTOR14_ACTIVATION_APPROVED'
    AND event.subject_type = 'SECTOR14_ACTIVATION_CANDIDATE'
    AND event.subject_id = NEW.activation_candidate_digest
    AND event.payload_digest = NEW.approval_digest
)
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_ROOT_ACTIVATION_APPROVAL_JOIN_REQUIRED');
END;

CREATE TABLE IF NOT EXISTS sector14_enforcement_admissions (
  enforcement_admission_digest TEXT PRIMARY KEY CHECK (length(enforcement_admission_digest) = 64),
  binding_id TEXT NOT NULL REFERENCES sector14_host_bindings(binding_id),
  binding_digest TEXT NOT NULL CHECK (length(binding_digest) = 64),
  runtime_binding_digest TEXT NOT NULL CHECK (length(runtime_binding_digest) = 64),
  policy_digest TEXT NOT NULL CHECK (length(policy_digest) = 64),
  activation_candidate_digest TEXT NOT NULL UNIQUE CHECK (length(activation_candidate_digest) = 64),
  owner_activation_authorization_id TEXT NOT NULL REFERENCES owner_authorizations(authorization_id),
  standing_publication_authorization_id TEXT NOT NULL REFERENCES owner_authorizations(authorization_id),
  standing_publication_authorization_digest TEXT NOT NULL CHECK (length(standing_publication_authorization_digest) = 64),
  a0_approval_digest TEXT NOT NULL REFERENCES sector14_root_activation_approvals(approval_digest),
  c0_approval_digest TEXT NOT NULL REFERENCES sector14_root_activation_approvals(approval_digest),
  g0_approval_digest TEXT NOT NULL REFERENCES sector14_root_activation_approvals(approval_digest),
  enrollment_canary_signed_request_digest TEXT NOT NULL CHECK (length(enrollment_canary_signed_request_digest) = 64),
  enrollment_canary_signature_digest TEXT NOT NULL CHECK (length(enrollment_canary_signature_digest) = 64),
  admission_json TEXT NOT NULL CHECK (json_valid(admission_json)),
  created_at TEXT NOT NULL,
  UNIQUE (binding_id)
);

CREATE TRIGGER IF NOT EXISTS sector14_enforcement_admission_requires_exact_candidate
BEFORE INSERT ON sector14_enforcement_admissions
WHEN NOT EXISTS (
  SELECT 1 FROM sector14_host_bindings AS binding
  WHERE binding.binding_id = NEW.binding_id
    AND binding.binding_digest = NEW.binding_digest
    AND binding.runtime_binding_digest = NEW.runtime_binding_digest
    AND binding.policy_digest = NEW.policy_digest
    AND binding.activation_candidate_digest = NEW.activation_candidate_digest
    AND binding.state = 'CANDIDATE'
)
OR NOT EXISTS (
  SELECT 1
  FROM owner_authorizations AS activation_auth
  JOIN owner_requests AS activation_request
    ON activation_request.request_id = activation_auth.request_id
  JOIN owner_authorizations AS standing_auth
    ON standing_auth.authorization_id = NEW.standing_publication_authorization_id
  JOIN owner_requests AS standing_request
    ON standing_request.request_id = standing_auth.request_id
  WHERE activation_auth.authorization_id = NEW.owner_activation_authorization_id
    AND activation_auth.decision = 'APPROVE'
    AND activation_auth.scope = 'SECTOR14_LOCAL_TEE_ACTIVATION'
    AND activation_auth.expires_at IS NOT NULL
    AND julianday(activation_auth.expires_at) > julianday('now')
    AND activation_request.status = 'APPROVED'
    AND activation_request.subject_type = 'SECTOR14_ACTIVATION_CANDIDATE'
    AND activation_request.subject_id = NEW.binding_id
    AND activation_request.payload_digest = NEW.activation_candidate_digest
    AND standing_auth.authorization_digest = NEW.standing_publication_authorization_digest
    AND standing_auth.decision = 'APPROVE'
    AND standing_auth.scope = 'AEN_ATTESTATION_COMMITMENT_V1'
    AND standing_auth.expires_at IS NOT NULL
    AND julianday(standing_auth.expires_at) > julianday('now')
    AND standing_request.status = 'APPROVED'
    AND standing_request.subject_type = 'SECTOR14_PUBLICATION_POLICY'
    AND standing_request.subject_id = NEW.binding_id
    AND standing_request.payload_digest = NEW.policy_digest
)
OR NOT EXISTS (
  SELECT 1
  FROM sector14_root_activation_approvals AS a0
  JOIN sector14_root_activation_approvals AS c0 ON c0.binding_id = a0.binding_id
  JOIN sector14_root_activation_approvals AS g0 ON g0.binding_id = a0.binding_id
  WHERE a0.approval_digest = NEW.a0_approval_digest AND a0.root_id = 'A0'
    AND c0.approval_digest = NEW.c0_approval_digest AND c0.root_id = 'C0'
    AND g0.approval_digest = NEW.g0_approval_digest AND g0.root_id = 'G0'
    AND a0.binding_id = NEW.binding_id
    AND a0.activation_candidate_digest = NEW.activation_candidate_digest
    AND c0.activation_candidate_digest = NEW.activation_candidate_digest
    AND g0.activation_candidate_digest = NEW.activation_candidate_digest
)
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_ENFORCEMENT_ADMISSION_EXACT_CANDIDATE_REQUIRED');
END;

-- Filesystem and launchd cannot switch atomically with SQLite. This immutable
-- PREPARED record binds the exact already-fsynced enforced runtime and both
-- launchd jobs before the database authority cutover. The protocol-control
-- transaction below references this digest and runtime pointer; it never
-- relies on an unreceipted path discovered after COMMIT.
CREATE TABLE IF NOT EXISTS sector14_cutover_preparations (
  preparation_digest TEXT PRIMARY KEY CHECK (length(preparation_digest) = 64),
  preparation_id TEXT NOT NULL UNIQUE,
  enforcement_admission_digest TEXT NOT NULL UNIQUE REFERENCES sector14_enforcement_admissions(enforcement_admission_digest),
  binding_id TEXT NOT NULL UNIQUE REFERENCES sector14_host_bindings(binding_id),
  binding_digest TEXT NOT NULL CHECK (length(binding_digest) = 64),
  policy_digest TEXT NOT NULL CHECK (length(policy_digest) = 64),
  runtime_binding_digest TEXT NOT NULL CHECK (length(runtime_binding_digest) = 64),
  runtime_config_path TEXT NOT NULL CHECK (runtime_config_path GLOB '/*'),
  runtime_config_file_sha256 TEXT NOT NULL CHECK (length(runtime_config_file_sha256) = 64),
  node_runtime_executable_path TEXT NOT NULL CHECK (node_runtime_executable_path GLOB '/*'),
  node_runtime_executable_sha256 TEXT NOT NULL CHECK (length(node_runtime_executable_sha256) = 64),
  node_runtime_code_requirement_sha256 TEXT NOT NULL CHECK (length(node_runtime_code_requirement_sha256) = 64),
  coordinator_cli_path TEXT NOT NULL CHECK (coordinator_cli_path GLOB '/*'),
  coordinator_cli_sha256 TEXT NOT NULL CHECK (length(coordinator_cli_sha256) = 64),
  coordinator_adapter_module_path TEXT NOT NULL CHECK (coordinator_adapter_module_path GLOB '/*'),
  coordinator_adapter_module_sha256 TEXT NOT NULL CHECK (length(coordinator_adapter_module_sha256) = 64),
  watchdog_adapter_module_path TEXT NOT NULL CHECK (watchdog_adapter_module_path GLOB '/*'),
  watchdog_adapter_module_sha256 TEXT NOT NULL CHECK (length(watchdog_adapter_module_sha256) = 64),
  coordinator_launchd_plist_path TEXT NOT NULL CHECK (coordinator_launchd_plist_path GLOB '/*'),
  coordinator_launchd_plist_sha256 TEXT NOT NULL CHECK (length(coordinator_launchd_plist_sha256) = 64),
  watchdog_launchd_plist_path TEXT NOT NULL CHECK (watchdog_launchd_plist_path GLOB '/*'),
  watchdog_launchd_plist_sha256 TEXT NOT NULL CHECK (length(watchdog_launchd_plist_sha256) = 64),
  coordinator_program_arguments_json TEXT NOT NULL CHECK (json_valid(coordinator_program_arguments_json) AND json_type(coordinator_program_arguments_json) = 'array'),
  coordinator_program_arguments_sha256 TEXT NOT NULL CHECK (length(coordinator_program_arguments_sha256) = 64),
  watchdog_program_arguments_json TEXT NOT NULL CHECK (json_valid(watchdog_program_arguments_json) AND json_type(watchdog_program_arguments_json) = 'array'),
  watchdog_program_arguments_sha256 TEXT NOT NULL CHECK (length(watchdog_program_arguments_sha256) = 64),
  verifier_image_digest TEXT NOT NULL CHECK (verifier_image_digest GLOB 'sha256:*' AND length(verifier_image_digest) = 71),
  freshness_evaluator_sha256 TEXT NOT NULL CHECK (length(freshness_evaluator_sha256) = 64),
  g0_writer_identity_digest TEXT NOT NULL CHECK (length(g0_writer_identity_digest) = 64),
  g0_writer_binding_digest TEXT NOT NULL CHECK (length(g0_writer_binding_digest) = 64),
  g0_authority TEXT NOT NULL CHECK (g0_authority = 'MINI/G0'),
  aen_predecessor_epoch_id TEXT NOT NULL REFERENCES epochs(epoch_id),
  aen_predecessor_fence TEXT NOT NULL,
  aen_predecessor_event_head_sequence TEXT NOT NULL,
  aen_predecessor_event_head_digest TEXT NOT NULL CHECK (length(aen_predecessor_event_head_digest) = 64),
  files_fsynced INTEGER NOT NULL CHECK (files_fsynced = 1),
  prepared_artifacts_immutable INTEGER NOT NULL CHECK (prepared_artifacts_immutable = 1),
  recovery_mode TEXT NOT NULL CHECK (recovery_mode = 'FORWARD_ONLY_NO_LEGACY_FALLBACK'),
  legacy_freshness_reactivation_forbidden INTEGER NOT NULL CHECK (legacy_freshness_reactivation_forbidden = 1),
  coordinator_label TEXT NOT NULL CHECK (coordinator_label = 'com.agng.sector14.coordinator'),
  watchdog_label TEXT NOT NULL CHECK (watchdog_label = 'com.agng.sector14.watchdog'),
  state TEXT NOT NULL CHECK (state = 'PREPARED'),
  preparation_ledger_event_id TEXT NOT NULL REFERENCES ledger_events(event_id),
  preparation_ledger_event_hash TEXT NOT NULL CHECK (length(preparation_ledger_event_hash) = 64),
  preparation_json TEXT NOT NULL CHECK (json_valid(preparation_json)),
  created_at_utc TEXT NOT NULL
);

CREATE TRIGGER IF NOT EXISTS sector14_cutover_preparation_requires_exact_admission
BEFORE INSERT ON sector14_cutover_preparations
WHEN (SELECT count(*) FROM json_each(NEW.preparation_json)) <> 40
OR json_extract(NEW.preparation_json, '$.schema') IS NOT 'agng.sector14.cutover-preparation.v1'
OR json_extract(NEW.preparation_json, '$.state') IS NOT NEW.state
OR json_extract(NEW.preparation_json, '$.preparation_id') IS NOT NEW.preparation_id
OR json_extract(NEW.preparation_json, '$.created_at_utc') IS NOT NEW.created_at_utc
OR json_extract(NEW.preparation_json, '$.enforcement_admission_digest') IS NOT NEW.enforcement_admission_digest
OR json_extract(NEW.preparation_json, '$.binding_id') IS NOT NEW.binding_id
OR json_extract(NEW.preparation_json, '$.binding_digest') IS NOT NEW.binding_digest
OR json_extract(NEW.preparation_json, '$.policy_digest') IS NOT NEW.policy_digest
OR json_extract(NEW.preparation_json, '$.runtime_binding_digest') IS NOT NEW.runtime_binding_digest
OR json_extract(NEW.preparation_json, '$.runtime_config_path') IS NOT NEW.runtime_config_path
OR json_extract(NEW.preparation_json, '$.runtime_config_file_sha256') IS NOT NEW.runtime_config_file_sha256
OR json_extract(NEW.preparation_json, '$.node_runtime_executable_path') IS NOT NEW.node_runtime_executable_path
OR json_extract(NEW.preparation_json, '$.node_runtime_executable_sha256') IS NOT NEW.node_runtime_executable_sha256
OR json_extract(NEW.preparation_json, '$.node_runtime_code_requirement_sha256') IS NOT NEW.node_runtime_code_requirement_sha256
OR json_extract(NEW.preparation_json, '$.coordinator_cli_path') IS NOT NEW.coordinator_cli_path
OR json_extract(NEW.preparation_json, '$.coordinator_cli_sha256') IS NOT NEW.coordinator_cli_sha256
OR json_extract(NEW.preparation_json, '$.coordinator_adapter_module_path') IS NOT NEW.coordinator_adapter_module_path
OR json_extract(NEW.preparation_json, '$.coordinator_adapter_module_sha256') IS NOT NEW.coordinator_adapter_module_sha256
OR json_extract(NEW.preparation_json, '$.watchdog_adapter_module_path') IS NOT NEW.watchdog_adapter_module_path
OR json_extract(NEW.preparation_json, '$.watchdog_adapter_module_sha256') IS NOT NEW.watchdog_adapter_module_sha256
OR json_extract(NEW.preparation_json, '$.coordinator_launchd_plist_path') IS NOT NEW.coordinator_launchd_plist_path
OR json_extract(NEW.preparation_json, '$.coordinator_launchd_plist_sha256') IS NOT NEW.coordinator_launchd_plist_sha256
OR json_extract(NEW.preparation_json, '$.watchdog_launchd_plist_path') IS NOT NEW.watchdog_launchd_plist_path
OR json_extract(NEW.preparation_json, '$.watchdog_launchd_plist_sha256') IS NOT NEW.watchdog_launchd_plist_sha256
OR json_extract(NEW.preparation_json, '$.coordinator_program_arguments') <> json(NEW.coordinator_program_arguments_json)
OR json_extract(NEW.preparation_json, '$.coordinator_program_arguments_sha256') IS NOT NEW.coordinator_program_arguments_sha256
OR json_extract(NEW.preparation_json, '$.watchdog_program_arguments') <> json(NEW.watchdog_program_arguments_json)
OR json_extract(NEW.preparation_json, '$.watchdog_program_arguments_sha256') IS NOT NEW.watchdog_program_arguments_sha256
OR json_extract(NEW.preparation_json, '$.verifier_image_digest') IS NOT NEW.verifier_image_digest
OR json_extract(NEW.preparation_json, '$.freshness_evaluator_sha256') IS NOT NEW.freshness_evaluator_sha256
OR json_extract(NEW.preparation_json, '$.g0_writer_identity_digest') IS NOT NEW.g0_writer_identity_digest
OR json_extract(NEW.preparation_json, '$.g0_writer_binding_digest') IS NOT NEW.g0_writer_binding_digest
OR json_extract(NEW.preparation_json, '$.g0_authority') IS NOT NEW.g0_authority
OR (SELECT count(*) FROM json_each(json_extract(NEW.preparation_json, '$.aen_predecessor'))) <> 4
OR json_extract(NEW.preparation_json, '$.aen_predecessor.epoch_id') IS NOT NEW.aen_predecessor_epoch_id
OR json_extract(NEW.preparation_json, '$.aen_predecessor.fence') IS NOT NEW.aen_predecessor_fence
OR json_extract(NEW.preparation_json, '$.aen_predecessor.event_head_sequence') IS NOT NEW.aen_predecessor_event_head_sequence
OR json_extract(NEW.preparation_json, '$.aen_predecessor.event_head_digest') IS NOT NEW.aen_predecessor_event_head_digest
OR json_extract(NEW.preparation_json, '$.files_fsynced') IS NOT 1
OR json_extract(NEW.preparation_json, '$.prepared_artifacts_immutable') IS NOT 1
OR json_extract(NEW.preparation_json, '$.recovery_mode') IS NOT NEW.recovery_mode
OR json_extract(NEW.preparation_json, '$.legacy_freshness_reactivation_forbidden') IS NOT 1
OR json_extract(NEW.preparation_json, '$.coordinator_label') IS NOT NEW.coordinator_label
OR json_extract(NEW.preparation_json, '$.watchdog_label') IS NOT NEW.watchdog_label
OR NOT EXISTS (
  SELECT 1
  FROM sector14_enforcement_admissions AS admission
  JOIN sector14_host_bindings AS binding ON binding.binding_id = admission.binding_id
  WHERE admission.enforcement_admission_digest = NEW.enforcement_admission_digest
    AND admission.binding_id = NEW.binding_id
    AND admission.binding_digest = NEW.binding_digest
    AND admission.policy_digest = NEW.policy_digest
    AND admission.runtime_binding_digest = NEW.runtime_binding_digest
    AND binding.binding_digest = NEW.binding_digest
    AND binding.policy_digest = NEW.policy_digest
    AND binding.runtime_binding_digest = NEW.runtime_binding_digest
    AND json_extract(binding.binding_json, '$.aen.g0_writer_identity_digest_sha256') = NEW.g0_writer_identity_digest
    AND json_extract(binding.binding_json, '$.aen.g0_writer_binding_digest_sha256') = NEW.g0_writer_binding_digest
    AND EXISTS (SELECT 1 FROM epochs AS epoch WHERE epoch.epoch_id = NEW.aen_predecessor_epoch_id AND epoch.status = 'CURRENT')
    AND binding.state = 'CANDIDATE'
)
OR NOT EXISTS (
  SELECT 1 FROM ledger_events AS event
  WHERE event.event_id = NEW.preparation_ledger_event_id
    AND event.event_hash = NEW.preparation_ledger_event_hash
    AND event.actor = 'MINI/G0'
    AND event.event_type = 'SECTOR14_CUTOVER_PREPARED'
    AND event.subject_type = 'SECTOR14_CUTOVER_PREPARATION'
    AND event.subject_id = NEW.preparation_digest
    AND event.payload_digest = NEW.preparation_digest
)
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_CUTOVER_PREPARATION_EXACT_ADMISSION_REQUIRED');
END;

-- A post-COMMIT process switch produces one immutable observation. A mismatch
-- is evidence, never a request to reactivate legacy freshness. Deterministic
-- recovery may later append a CONVERGED receipt for the same PREPARED digest.
CREATE TABLE IF NOT EXISTS sector14_cutover_convergence_receipts (
  receipt_digest TEXT PRIMARY KEY CHECK (length(receipt_digest) = 64),
  receipt_id TEXT NOT NULL UNIQUE,
  preparation_digest TEXT NOT NULL REFERENCES sector14_cutover_preparations(preparation_digest),
  receipt_sequence TEXT NOT NULL CHECK (receipt_sequence IN ('1', '2')),
  previous_convergence_receipt_digest TEXT NOT NULL CHECK (previous_convergence_receipt_digest = 'GENESIS' OR length(previous_convergence_receipt_digest) = 64),
  observed_at_utc TEXT NOT NULL,
  observed_runtime_binding_digest TEXT NOT NULL CHECK (length(observed_runtime_binding_digest) = 64),
  observed_runtime_config_path TEXT NOT NULL CHECK (observed_runtime_config_path GLOB '/*'),
  observed_runtime_config_file_sha256 TEXT NOT NULL CHECK (length(observed_runtime_config_file_sha256) = 64),
  observed_node_runtime_executable_path TEXT NOT NULL CHECK (observed_node_runtime_executable_path GLOB '/*'),
  observed_node_runtime_executable_sha256 TEXT NOT NULL CHECK (length(observed_node_runtime_executable_sha256) = 64),
  observed_node_runtime_code_requirement_sha256 TEXT NOT NULL CHECK (length(observed_node_runtime_code_requirement_sha256) = 64),
  observed_coordinator_cli_path TEXT NOT NULL CHECK (observed_coordinator_cli_path GLOB '/*'),
  observed_coordinator_cli_sha256 TEXT NOT NULL CHECK (length(observed_coordinator_cli_sha256) = 64),
  observed_coordinator_adapter_module_path TEXT NOT NULL CHECK (observed_coordinator_adapter_module_path GLOB '/*'),
  observed_coordinator_adapter_module_sha256 TEXT NOT NULL CHECK (length(observed_coordinator_adapter_module_sha256) = 64),
  observed_watchdog_adapter_module_path TEXT NOT NULL CHECK (observed_watchdog_adapter_module_path GLOB '/*'),
  observed_watchdog_adapter_module_sha256 TEXT NOT NULL CHECK (length(observed_watchdog_adapter_module_sha256) = 64),
  observed_coordinator_launchd_plist_path TEXT NOT NULL CHECK (observed_coordinator_launchd_plist_path GLOB '/*'),
  observed_coordinator_launchd_plist_sha256 TEXT NOT NULL CHECK (length(observed_coordinator_launchd_plist_sha256) = 64),
  observed_watchdog_launchd_plist_path TEXT NOT NULL CHECK (observed_watchdog_launchd_plist_path GLOB '/*'),
  observed_watchdog_launchd_plist_sha256 TEXT NOT NULL CHECK (length(observed_watchdog_launchd_plist_sha256) = 64),
  observed_coordinator_program_arguments_json TEXT NOT NULL CHECK (json_valid(observed_coordinator_program_arguments_json) AND json_type(observed_coordinator_program_arguments_json) = 'array'),
  observed_coordinator_program_arguments_sha256 TEXT NOT NULL CHECK (length(observed_coordinator_program_arguments_sha256) = 64),
  observed_watchdog_program_arguments_json TEXT NOT NULL CHECK (json_valid(observed_watchdog_program_arguments_json) AND json_type(observed_watchdog_program_arguments_json) = 'array'),
  observed_watchdog_program_arguments_sha256 TEXT NOT NULL CHECK (length(observed_watchdog_program_arguments_sha256) = 64),
  observed_verifier_image_digest TEXT NOT NULL CHECK (observed_verifier_image_digest GLOB 'sha256:*' AND length(observed_verifier_image_digest) = 71),
  observed_freshness_evaluator_sha256 TEXT NOT NULL CHECK (length(observed_freshness_evaluator_sha256) = 64),
  observed_g0_writer_binding_digest TEXT NOT NULL CHECK (length(observed_g0_writer_binding_digest) = 64),
  observed_coordinator_label TEXT NOT NULL,
  observed_watchdog_label TEXT NOT NULL,
  observed_coordinator_service_loaded INTEGER NOT NULL CHECK (observed_coordinator_service_loaded IN (0, 1)),
  observed_watchdog_service_loaded INTEGER NOT NULL CHECK (observed_watchdog_service_loaded IN (0, 1)),
  state TEXT NOT NULL CHECK (state IN ('CONVERGED', 'RED_CUTOVER_RUNTIME_MISMATCH')),
  mismatch_fields_json TEXT NOT NULL CHECK (json_valid(mismatch_fields_json) AND json_type(mismatch_fields_json) = 'array'),
  recovery_disposition TEXT NOT NULL CHECK (recovery_disposition IN ('INITIAL_CONVERGENCE', 'FORWARD_RECOVERY_REQUIRED', 'FORWARD_RECOVERY_CONVERGED')),
  append_only INTEGER NOT NULL CHECK (append_only = 1),
  legacy_freshness_reactivated INTEGER NOT NULL CHECK (legacy_freshness_reactivated = 0),
  ledger_event_id TEXT NOT NULL REFERENCES ledger_events(event_id),
  ledger_event_hash TEXT NOT NULL CHECK (length(ledger_event_hash) = 64),
  receipt_json TEXT NOT NULL CHECK (json_valid(receipt_json)),
  created_at TEXT NOT NULL,
  UNIQUE (preparation_digest, state),
  UNIQUE (preparation_digest, receipt_sequence)
);

CREATE TRIGGER IF NOT EXISTS sector14_cutover_convergence_requires_prepared_runtime
BEFORE INSERT ON sector14_cutover_convergence_receipts
WHEN (SELECT count(*) FROM json_each(NEW.receipt_json)) <> 38
OR json_extract(NEW.receipt_json, '$.schema') IS NOT 'agng.sector14.cutover-convergence-receipt.v1'
OR json_extract(NEW.receipt_json, '$.receipt_id') IS NOT NEW.receipt_id
OR json_extract(NEW.receipt_json, '$.preparation_digest') IS NOT NEW.preparation_digest
OR json_extract(NEW.receipt_json, '$.receipt_sequence') IS NOT NEW.receipt_sequence
OR json_extract(NEW.receipt_json, '$.previous_convergence_receipt_digest') IS NOT NEW.previous_convergence_receipt_digest
OR json_extract(NEW.receipt_json, '$.observed_at_utc') IS NOT NEW.observed_at_utc
OR json_extract(NEW.receipt_json, '$.observed_runtime_binding_digest') IS NOT NEW.observed_runtime_binding_digest
OR json_extract(NEW.receipt_json, '$.observed_runtime_config_path') IS NOT NEW.observed_runtime_config_path
OR json_extract(NEW.receipt_json, '$.observed_runtime_config_file_sha256') IS NOT NEW.observed_runtime_config_file_sha256
OR json_extract(NEW.receipt_json, '$.observed_node_runtime_executable_path') IS NOT NEW.observed_node_runtime_executable_path
OR json_extract(NEW.receipt_json, '$.observed_node_runtime_executable_sha256') IS NOT NEW.observed_node_runtime_executable_sha256
OR json_extract(NEW.receipt_json, '$.observed_node_runtime_code_requirement_sha256') IS NOT NEW.observed_node_runtime_code_requirement_sha256
OR json_extract(NEW.receipt_json, '$.observed_coordinator_cli_path') IS NOT NEW.observed_coordinator_cli_path
OR json_extract(NEW.receipt_json, '$.observed_coordinator_cli_sha256') IS NOT NEW.observed_coordinator_cli_sha256
OR json_extract(NEW.receipt_json, '$.observed_coordinator_adapter_module_path') IS NOT NEW.observed_coordinator_adapter_module_path
OR json_extract(NEW.receipt_json, '$.observed_coordinator_adapter_module_sha256') IS NOT NEW.observed_coordinator_adapter_module_sha256
OR json_extract(NEW.receipt_json, '$.observed_watchdog_adapter_module_path') IS NOT NEW.observed_watchdog_adapter_module_path
OR json_extract(NEW.receipt_json, '$.observed_watchdog_adapter_module_sha256') IS NOT NEW.observed_watchdog_adapter_module_sha256
OR json_extract(NEW.receipt_json, '$.observed_coordinator_launchd_plist_path') IS NOT NEW.observed_coordinator_launchd_plist_path
OR json_extract(NEW.receipt_json, '$.observed_coordinator_launchd_plist_sha256') IS NOT NEW.observed_coordinator_launchd_plist_sha256
OR json_extract(NEW.receipt_json, '$.observed_watchdog_launchd_plist_path') IS NOT NEW.observed_watchdog_launchd_plist_path
OR json_extract(NEW.receipt_json, '$.observed_watchdog_launchd_plist_sha256') IS NOT NEW.observed_watchdog_launchd_plist_sha256
OR json_extract(NEW.receipt_json, '$.observed_coordinator_program_arguments') <> json(NEW.observed_coordinator_program_arguments_json)
OR json_extract(NEW.receipt_json, '$.observed_coordinator_program_arguments_sha256') IS NOT NEW.observed_coordinator_program_arguments_sha256
OR json_extract(NEW.receipt_json, '$.observed_watchdog_program_arguments') <> json(NEW.observed_watchdog_program_arguments_json)
OR json_extract(NEW.receipt_json, '$.observed_watchdog_program_arguments_sha256') IS NOT NEW.observed_watchdog_program_arguments_sha256
OR json_extract(NEW.receipt_json, '$.observed_verifier_image_digest') IS NOT NEW.observed_verifier_image_digest
OR json_extract(NEW.receipt_json, '$.observed_freshness_evaluator_sha256') IS NOT NEW.observed_freshness_evaluator_sha256
OR json_extract(NEW.receipt_json, '$.observed_g0_writer_binding_digest') IS NOT NEW.observed_g0_writer_binding_digest
OR json_extract(NEW.receipt_json, '$.observed_coordinator_label') IS NOT NEW.observed_coordinator_label
OR json_extract(NEW.receipt_json, '$.observed_watchdog_label') IS NOT NEW.observed_watchdog_label
OR json_extract(NEW.receipt_json, '$.observed_coordinator_service_loaded') IS NOT NEW.observed_coordinator_service_loaded
OR json_extract(NEW.receipt_json, '$.observed_watchdog_service_loaded') IS NOT NEW.observed_watchdog_service_loaded
OR json_extract(NEW.receipt_json, '$.state') IS NOT NEW.state
OR json_extract(NEW.receipt_json, '$.mismatch_fields') <> json(NEW.mismatch_fields_json)
OR json_extract(NEW.receipt_json, '$.recovery_disposition') IS NOT NEW.recovery_disposition
OR json_extract(NEW.receipt_json, '$.append_only') IS NOT 1
OR json_extract(NEW.receipt_json, '$.legacy_freshness_reactivated') IS NOT 0
OR (NEW.state = 'CONVERGED' AND (json_array_length(NEW.mismatch_fields_json) <> 0 OR NEW.observed_coordinator_service_loaded <> 1 OR NEW.observed_watchdog_service_loaded <> 1))
OR (NEW.state = 'RED_CUTOVER_RUNTIME_MISMATCH' AND (json_array_length(NEW.mismatch_fields_json) = 0 OR NEW.recovery_disposition <> 'FORWARD_RECOVERY_REQUIRED'))
OR (NEW.receipt_sequence = '1' AND NEW.state = 'CONVERGED' AND NEW.recovery_disposition <> 'INITIAL_CONVERGENCE')
OR (NEW.receipt_sequence = '2' AND NEW.state = 'CONVERGED' AND NEW.recovery_disposition <> 'FORWARD_RECOVERY_CONVERGED')
OR NOT (
  (
    NEW.receipt_sequence = '1'
    AND NEW.previous_convergence_receipt_digest = 'GENESIS'
    AND NOT EXISTS (
      SELECT 1 FROM sector14_cutover_convergence_receipts AS prior
      WHERE prior.preparation_digest = NEW.preparation_digest
    )
  )
  OR
  (
    NEW.receipt_sequence = '2'
    AND NEW.state = 'CONVERGED'
    AND EXISTS (
      SELECT 1 FROM sector14_cutover_convergence_receipts AS prior
      WHERE prior.preparation_digest = NEW.preparation_digest
        AND prior.receipt_sequence = '1'
        AND prior.state = 'RED_CUTOVER_RUNTIME_MISMATCH'
        AND prior.receipt_digest = NEW.previous_convergence_receipt_digest
    )
  )
)
OR NOT EXISTS (
  SELECT 1
  FROM sector14_protocol_control AS control
  JOIN sector14_cutover_preparations AS prepared
    ON prepared.preparation_digest = control.prepared_cutover_digest
  WHERE control.singleton_id = 1
    AND control.mode = 'ENFORCED'
    AND prepared.preparation_digest = NEW.preparation_digest
    AND control.prepared_runtime_binding_digest = prepared.runtime_binding_digest
    AND control.prepared_runtime_config_path = prepared.runtime_config_path
    AND (
      (
        NEW.state = 'CONVERGED'
        AND NEW.observed_runtime_binding_digest = prepared.runtime_binding_digest
        AND NEW.observed_runtime_config_path = prepared.runtime_config_path
        AND NEW.observed_runtime_config_file_sha256 = prepared.runtime_config_file_sha256
        AND NEW.observed_node_runtime_executable_path = prepared.node_runtime_executable_path
        AND NEW.observed_node_runtime_executable_sha256 = prepared.node_runtime_executable_sha256
        AND NEW.observed_node_runtime_code_requirement_sha256 = prepared.node_runtime_code_requirement_sha256
        AND NEW.observed_coordinator_cli_path = prepared.coordinator_cli_path
        AND NEW.observed_coordinator_cli_sha256 = prepared.coordinator_cli_sha256
        AND NEW.observed_coordinator_adapter_module_path = prepared.coordinator_adapter_module_path
        AND NEW.observed_coordinator_adapter_module_sha256 = prepared.coordinator_adapter_module_sha256
        AND NEW.observed_watchdog_adapter_module_path = prepared.watchdog_adapter_module_path
        AND NEW.observed_watchdog_adapter_module_sha256 = prepared.watchdog_adapter_module_sha256
        AND NEW.observed_coordinator_launchd_plist_path = prepared.coordinator_launchd_plist_path
        AND NEW.observed_coordinator_launchd_plist_sha256 = prepared.coordinator_launchd_plist_sha256
        AND NEW.observed_watchdog_launchd_plist_path = prepared.watchdog_launchd_plist_path
        AND NEW.observed_watchdog_launchd_plist_sha256 = prepared.watchdog_launchd_plist_sha256
        AND json(NEW.observed_coordinator_program_arguments_json) = json(prepared.coordinator_program_arguments_json)
        AND NEW.observed_coordinator_program_arguments_sha256 = prepared.coordinator_program_arguments_sha256
        AND json(NEW.observed_watchdog_program_arguments_json) = json(prepared.watchdog_program_arguments_json)
        AND NEW.observed_watchdog_program_arguments_sha256 = prepared.watchdog_program_arguments_sha256
        AND NEW.observed_verifier_image_digest = prepared.verifier_image_digest
        AND NEW.observed_freshness_evaluator_sha256 = prepared.freshness_evaluator_sha256
        AND NEW.observed_g0_writer_binding_digest = prepared.g0_writer_binding_digest
        AND NEW.observed_coordinator_label = prepared.coordinator_label
        AND NEW.observed_watchdog_label = prepared.watchdog_label
        AND NEW.observed_coordinator_service_loaded = 1
        AND NEW.observed_watchdog_service_loaded = 1
      )
      OR
      (
        NEW.state = 'RED_CUTOVER_RUNTIME_MISMATCH'
        AND (
          NEW.observed_runtime_binding_digest <> prepared.runtime_binding_digest
          OR NEW.observed_runtime_config_path <> prepared.runtime_config_path
          OR NEW.observed_runtime_config_file_sha256 <> prepared.runtime_config_file_sha256
          OR NEW.observed_node_runtime_executable_path <> prepared.node_runtime_executable_path
          OR NEW.observed_node_runtime_executable_sha256 <> prepared.node_runtime_executable_sha256
          OR NEW.observed_node_runtime_code_requirement_sha256 <> prepared.node_runtime_code_requirement_sha256
          OR NEW.observed_coordinator_cli_path <> prepared.coordinator_cli_path
          OR NEW.observed_coordinator_cli_sha256 <> prepared.coordinator_cli_sha256
          OR NEW.observed_coordinator_adapter_module_path <> prepared.coordinator_adapter_module_path
          OR NEW.observed_coordinator_adapter_module_sha256 <> prepared.coordinator_adapter_module_sha256
          OR NEW.observed_watchdog_adapter_module_path <> prepared.watchdog_adapter_module_path
          OR NEW.observed_watchdog_adapter_module_sha256 <> prepared.watchdog_adapter_module_sha256
          OR NEW.observed_coordinator_launchd_plist_path <> prepared.coordinator_launchd_plist_path
          OR NEW.observed_coordinator_launchd_plist_sha256 <> prepared.coordinator_launchd_plist_sha256
          OR NEW.observed_watchdog_launchd_plist_path <> prepared.watchdog_launchd_plist_path
          OR NEW.observed_watchdog_launchd_plist_sha256 <> prepared.watchdog_launchd_plist_sha256
          OR json(NEW.observed_coordinator_program_arguments_json) <> json(prepared.coordinator_program_arguments_json)
          OR NEW.observed_coordinator_program_arguments_sha256 <> prepared.coordinator_program_arguments_sha256
          OR NEW.observed_watchdog_program_arguments_sha256 <> prepared.watchdog_program_arguments_sha256
          OR NEW.observed_verifier_image_digest <> prepared.verifier_image_digest
          OR NEW.observed_freshness_evaluator_sha256 <> prepared.freshness_evaluator_sha256
          OR NEW.observed_g0_writer_binding_digest <> prepared.g0_writer_binding_digest
          OR NEW.observed_coordinator_label <> prepared.coordinator_label
          OR NEW.observed_watchdog_label <> prepared.watchdog_label
          OR NEW.observed_coordinator_service_loaded <> 1
          OR NEW.observed_watchdog_service_loaded <> 1
        )
      )
    )
)
OR NOT EXISTS (
  SELECT 1 FROM ledger_events AS event
  WHERE event.event_id = NEW.ledger_event_id
    AND event.event_hash = NEW.ledger_event_hash
    AND event.actor = 'MINI/G0'
    AND event.event_type = CASE NEW.state
      WHEN 'CONVERGED' THEN 'SECTOR14_CUTOVER_RUNTIME_CONVERGED'
      ELSE 'SECTOR14_CUTOVER_RUNTIME_MISMATCH'
    END
    AND event.subject_type = 'SECTOR14_CUTOVER_PREPARATION'
    AND event.subject_id = NEW.preparation_digest
    AND event.payload_digest = NEW.receipt_digest
)
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_CUTOVER_CONVERGENCE_EXACT_PREPARED_RUNTIME_REQUIRED');
END;

CREATE TRIGGER IF NOT EXISTS sector14_root_approvals_no_update
BEFORE UPDATE ON sector14_root_activation_approvals BEGIN
  SELECT RAISE(ABORT, 'sector14_root_activation_approvals is append-only');
END;
CREATE TRIGGER IF NOT EXISTS sector14_root_approvals_no_delete
BEFORE DELETE ON sector14_root_activation_approvals BEGIN
  SELECT RAISE(ABORT, 'sector14_root_activation_approvals is append-only');
END;
CREATE TRIGGER IF NOT EXISTS sector14_enforcement_admissions_no_update
BEFORE UPDATE ON sector14_enforcement_admissions BEGIN
  SELECT RAISE(ABORT, 'sector14_enforcement_admissions is append-only');
END;
CREATE TRIGGER IF NOT EXISTS sector14_enforcement_admissions_no_delete
BEFORE DELETE ON sector14_enforcement_admissions BEGIN
  SELECT RAISE(ABORT, 'sector14_enforcement_admissions is append-only');
END;
CREATE TRIGGER IF NOT EXISTS sector14_cutover_preparations_no_update
BEFORE UPDATE ON sector14_cutover_preparations BEGIN
  SELECT RAISE(ABORT, 'sector14_cutover_preparations is append-only');
END;
CREATE TRIGGER IF NOT EXISTS sector14_cutover_preparations_no_delete
BEFORE DELETE ON sector14_cutover_preparations BEGIN
  SELECT RAISE(ABORT, 'sector14_cutover_preparations is append-only');
END;
CREATE TRIGGER IF NOT EXISTS sector14_cutover_convergence_receipts_no_update
BEFORE UPDATE ON sector14_cutover_convergence_receipts BEGIN
  SELECT RAISE(ABORT, 'sector14_cutover_convergence_receipts is append-only');
END;
CREATE TRIGGER IF NOT EXISTS sector14_cutover_convergence_receipts_no_delete
BEFORE DELETE ON sector14_cutover_convergence_receipts BEGIN
  SELECT RAISE(ABORT, 'sector14_cutover_convergence_receipts is append-only');
END;

-- Bindings are inserted as immutable candidates. Activation and revocation
-- are the only row transitions, and each requires an exact Owner request plus
-- its canonical AEN ledger event. A mere non-null authorization FK is never
-- sufficient.
CREATE TRIGGER IF NOT EXISTS sector14_host_binding_insert_candidate_only
BEFORE INSERT ON sector14_host_bindings
WHEN NEW.state <> 'CANDIDATE'
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_HOST_BINDING_MUST_BEGIN_CANDIDATE');
END;

CREATE TRIGGER IF NOT EXISTS sector14_host_binding_core_immutable
BEFORE UPDATE ON sector14_host_bindings
WHEN NEW.binding_id IS NOT OLD.binding_id
  OR NEW.binding_digest IS NOT OLD.binding_digest
  OR NEW.binding_json IS NOT OLD.binding_json
  OR NEW.host_id IS NOT OLD.host_id
  OR NEW.host_role IS NOT OLD.host_role
  OR NEW.public_key_spki_der_base64 IS NOT OLD.public_key_spki_der_base64
  OR NEW.public_key_spki_sha256 IS NOT OLD.public_key_spki_sha256
  OR NEW.key_application_tag IS NOT OLD.key_application_tag
  OR NEW.keychain_access_group IS NOT OLD.keychain_access_group
  OR NEW.key_accessibility IS NOT OLD.key_accessibility
  OR NEW.signer_provider IS NOT OLD.signer_provider
  OR NEW.signer_assurance IS NOT OLD.signer_assurance
  OR NEW.native_attestor_digest IS NOT OLD.native_attestor_digest
  OR NEW.native_code_signature_digest IS NOT OLD.native_code_signature_digest
  OR NEW.verifier_image_digest IS NOT OLD.verifier_image_digest
  OR NEW.policy_digest IS NOT OLD.policy_digest
  OR NEW.runtime_binding_digest IS NOT OLD.runtime_binding_digest
  OR NEW.activation_candidate_digest IS NOT OLD.activation_candidate_digest
  OR NEW.created_at IS NOT OLD.created_at
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_HOST_BINDING_CORE_IMMUTABLE');
END;

CREATE TRIGGER IF NOT EXISTS sector14_host_binding_transition_only
BEFORE UPDATE ON sector14_host_bindings
WHEN NOT (
  (
    OLD.state = 'CANDIDATE' AND NEW.state = 'CURRENT'
    AND NEW.revocation_digest IS OLD.revocation_digest
    AND NEW.revocation_owner_authorization_id IS OLD.revocation_owner_authorization_id
    AND NEW.revocation_ledger_event_id IS OLD.revocation_ledger_event_id
    AND NEW.revocation_ledger_event_hash IS OLD.revocation_ledger_event_hash
    AND NEW.revoked_at IS OLD.revoked_at
  )
  OR
  (
    OLD.state IN ('CANDIDATE', 'CURRENT') AND NEW.state = 'REVOKED'
    AND NEW.owner_authorization_id IS OLD.owner_authorization_id
    AND NEW.standing_publication_authorization_id IS OLD.standing_publication_authorization_id
    AND NEW.standing_publication_authorization_digest IS OLD.standing_publication_authorization_digest
    AND NEW.enforcement_admission_digest IS OLD.enforcement_admission_digest
    AND NEW.activation_ledger_event_id IS OLD.activation_ledger_event_id
    AND NEW.activation_ledger_event_hash IS OLD.activation_ledger_event_hash
    AND NEW.activated_at IS OLD.activated_at
  )
)
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_HOST_BINDING_INVALID_TRANSITION');
END;

CREATE TRIGGER IF NOT EXISTS sector14_host_binding_activation_authorized
BEFORE UPDATE ON sector14_host_bindings
WHEN OLD.state = 'CANDIDATE' AND NEW.state = 'CURRENT'
 AND (
   NEW.activated_at IS NULL
   OR NOT EXISTS (
     SELECT 1
     FROM owner_authorizations AS auth
     JOIN owner_requests AS request ON request.request_id = auth.request_id
     WHERE auth.authorization_id = NEW.owner_authorization_id
       AND auth.decision = 'APPROVE'
       AND auth.scope = 'SECTOR14_LOCAL_TEE_ACTIVATION'
       AND auth.expires_at IS NOT NULL
       AND julianday(auth.expires_at) > julianday('now')
       AND request.status = 'APPROVED'
       AND request.subject_type = 'SECTOR14_ACTIVATION_CANDIDATE'
       AND request.subject_id = NEW.binding_id
       AND request.payload_digest = NEW.activation_candidate_digest
   )
   OR NOT EXISTS (
     SELECT 1
     FROM owner_authorizations AS auth
     JOIN owner_requests AS request ON request.request_id = auth.request_id
     WHERE auth.authorization_id = NEW.standing_publication_authorization_id
       AND auth.authorization_digest = NEW.standing_publication_authorization_digest
       AND auth.decision = 'APPROVE'
       AND auth.scope = 'AEN_ATTESTATION_COMMITMENT_V1'
       AND auth.expires_at IS NOT NULL
       AND julianday(auth.expires_at) > julianday('now')
       AND request.status = 'APPROVED'
       AND request.subject_type = 'SECTOR14_PUBLICATION_POLICY'
       AND request.subject_id = NEW.binding_id
       AND request.payload_digest = NEW.policy_digest
   )
   OR NOT EXISTS (
     SELECT 1 FROM sector14_enforcement_admissions AS activation
     WHERE activation.enforcement_admission_digest = NEW.enforcement_admission_digest
       AND activation.binding_id = NEW.binding_id
       AND activation.binding_digest = NEW.binding_digest
       AND activation.runtime_binding_digest = NEW.runtime_binding_digest
       AND activation.policy_digest = NEW.policy_digest
       AND activation.activation_candidate_digest = NEW.activation_candidate_digest
       AND activation.owner_activation_authorization_id = NEW.owner_authorization_id
       AND activation.standing_publication_authorization_id = NEW.standing_publication_authorization_id
       AND activation.standing_publication_authorization_digest = NEW.standing_publication_authorization_digest
   )
   OR NOT EXISTS (
     SELECT 1 FROM ledger_events AS event
     WHERE event.event_id = NEW.activation_ledger_event_id
       AND event.event_hash = NEW.activation_ledger_event_hash
       AND event.actor = 'MINI/G0'
       AND event.event_type = 'SECTOR14_HOST_BINDING_ACTIVATED'
       AND event.subject_type = 'SECTOR14_HOST_BINDING'
       AND event.subject_id = NEW.binding_id
       AND event.payload_digest = NEW.enforcement_admission_digest
   )
 )
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_HOST_BINDING_ACTIVATION_AUTHORIZATION_REQUIRED');
END;

CREATE TRIGGER IF NOT EXISTS sector14_host_binding_revocation_authorized
BEFORE UPDATE ON sector14_host_bindings
WHEN OLD.state IN ('CANDIDATE', 'CURRENT') AND NEW.state = 'REVOKED'
 AND (
   NEW.revoked_at IS NULL
   OR NOT EXISTS (
     SELECT 1
     FROM owner_authorizations AS auth
     JOIN owner_requests AS request ON request.request_id = auth.request_id
     WHERE auth.authorization_id = NEW.revocation_owner_authorization_id
       AND auth.decision = 'APPROVE'
       AND auth.scope = 'SECTOR14_HOST_BINDING_REVOCATION'
       AND auth.expires_at IS NOT NULL
       AND julianday(auth.expires_at) > julianday('now')
       AND request.status = 'APPROVED'
       AND request.subject_type = 'SECTOR14_HOST_BINDING_REVOCATION'
       AND request.subject_id = NEW.binding_id
       AND request.payload_digest = NEW.revocation_digest
   )
   OR NOT EXISTS (
     SELECT 1 FROM ledger_events AS event
     WHERE event.event_id = NEW.revocation_ledger_event_id
       AND event.event_hash = NEW.revocation_ledger_event_hash
       AND event.actor = 'MINI/G0'
       AND event.event_type = 'SECTOR14_HOST_BINDING_REVOKED'
       AND event.subject_type = 'SECTOR14_HOST_BINDING'
       AND event.subject_id = NEW.binding_id
       AND event.payload_digest = NEW.revocation_digest
   )
 )
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_HOST_BINDING_REVOCATION_AUTHORIZATION_REQUIRED');
END;

CREATE TRIGGER IF NOT EXISTS sector14_host_bindings_no_delete
BEFORE DELETE ON sector14_host_bindings
BEGIN
  SELECT RAISE(ABORT, 'sector14_host_bindings cannot be deleted');
END;

-- Snapshot-relevant binding transitions consume a just-admitted ledger fact;
-- a delayed application of an old activation/revocation event is forbidden.
CREATE TRIGGER IF NOT EXISTS sector14_host_binding_transition_requires_current_ledger_head
BEFORE UPDATE ON sector14_host_bindings
WHEN (OLD.state = 'CANDIDATE' AND NEW.state = 'CURRENT')
 AND NOT EXISTS (
   SELECT 1 FROM ledger_events AS event
   WHERE event.event_id = NEW.activation_ledger_event_id
     AND event.event_hash = NEW.activation_ledger_event_hash
     AND event.seq = (SELECT max(head.seq) FROM ledger_events AS head)
 )
BEGIN SELECT RAISE(ABORT, 'SECTOR14_HOST_BINDING_TRANSITION_REQUIRES_CURRENT_LEDGER_HEAD'); END;
CREATE TRIGGER IF NOT EXISTS sector14_host_binding_revocation_requires_current_ledger_head
BEFORE UPDATE ON sector14_host_bindings
WHEN OLD.state IN ('CANDIDATE','CURRENT') AND NEW.state = 'REVOKED'
 AND NOT EXISTS (
   SELECT 1 FROM ledger_events AS event
   WHERE event.event_id = NEW.revocation_ledger_event_id
     AND event.event_hash = NEW.revocation_ledger_event_hash
     AND event.seq = (SELECT max(head.seq) FROM ledger_events AS head)
 )
BEGIN SELECT RAISE(ABORT, 'SECTOR14_HOST_BINDING_REVOCATION_REQUIRES_CURRENT_LEDGER_HEAD'); END;

-- v1-v3 owner authorizations have no append-only revocation/status registry.
-- Sector 14 supplies that successor without mutating or pretending the
-- predecessor tables already prove current authority.
CREATE TABLE IF NOT EXISTS sector14_authorization_state_events (
  state_event_digest TEXT PRIMARY KEY CHECK (length(state_event_digest) = 64 AND state_event_digest NOT GLOB '*[^0-9a-f]*'),
  binding_id TEXT NOT NULL REFERENCES sector14_host_bindings(binding_id),
  authorization_id TEXT NOT NULL REFERENCES owner_authorizations(authorization_id),
  authorization_digest TEXT NOT NULL CHECK (length(authorization_digest) = 64 AND authorization_digest NOT GLOB '*[^0-9a-f]*'),
  authorization_scope TEXT NOT NULL CHECK (authorization_scope IN ('SECTOR14_LOCAL_TEE_ACTIVATION', 'AEN_ATTESTATION_COMMITMENT_V1')),
  state_sequence TEXT NOT NULL CHECK (state_sequence GLOB '[0-9]*' AND state_sequence NOT GLOB '*[^0-9]*' AND state_sequence NOT GLOB '0*'),
  previous_state_event_digest TEXT NOT NULL CHECK (previous_state_event_digest = 'GENESIS' OR (length(previous_state_event_digest) = 64 AND previous_state_event_digest NOT GLOB '*[^0-9a-f]*')),
  authorization_state TEXT NOT NULL CHECK (authorization_state IN ('ACTIVE', 'REVOKED')),
  revocation_directive_digest TEXT,
  ledger_event_id TEXT NOT NULL REFERENCES ledger_events(event_id),
  ledger_event_hash TEXT NOT NULL CHECK (length(ledger_event_hash) = 64 AND ledger_event_hash NOT GLOB '*[^0-9a-f]*'),
  state_event_json TEXT NOT NULL CHECK (json_valid(state_event_json)),
  created_at TEXT NOT NULL,
  UNIQUE (authorization_id, state_sequence),
  UNIQUE (authorization_id, previous_state_event_digest),
  CHECK ((authorization_state = 'ACTIVE' AND revocation_directive_digest IS NULL) OR (authorization_state = 'REVOKED' AND revocation_directive_digest IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS sector14_authorization_revocation_directives (
  wrapper_digest TEXT PRIMARY KEY CHECK (length(wrapper_digest) = 64 AND wrapper_digest NOT GLOB '*[^0-9a-f]*'),
  directive_digest TEXT NOT NULL UNIQUE CHECK (length(directive_digest) = 64 AND directive_digest NOT GLOB '*[^0-9a-f]*'),
  binding_id TEXT NOT NULL REFERENCES sector14_host_bindings(binding_id),
  host_binding_digest TEXT NOT NULL CHECK (length(host_binding_digest) = 64 AND host_binding_digest NOT GLOB '*[^0-9a-f]*'),
  policy_digest TEXT NOT NULL CHECK (length(policy_digest) = 64 AND policy_digest NOT GLOB '*[^0-9a-f]*'),
  authorization_id TEXT NOT NULL REFERENCES owner_authorizations(authorization_id),
  authorization_digest TEXT NOT NULL CHECK (length(authorization_digest) = 64 AND authorization_digest NOT GLOB '*[^0-9a-f]*'),
  authorization_scope TEXT NOT NULL CHECK (authorization_scope IN ('SECTOR14_LOCAL_TEE_ACTIVATION', 'AEN_ATTESTATION_COMMITMENT_V1')),
  state_sequence TEXT NOT NULL,
  previous_state_event_digest TEXT NOT NULL REFERENCES sector14_authorization_state_events(state_event_digest),
  effective_at_utc TEXT NOT NULL,
  reason_digest TEXT NOT NULL CHECK (length(reason_digest) = 64 AND reason_digest NOT GLOB '*[^0-9a-f]*'),
  owner_request_digest TEXT NOT NULL CHECK (length(owner_request_digest) = 64 AND owner_request_digest NOT GLOB '*[^0-9a-f]*'),
  g0_admission_digest TEXT NOT NULL CHECK (length(g0_admission_digest) = 64 AND g0_admission_digest NOT GLOB '*[^0-9a-f]*'),
  ledger_event_id TEXT NOT NULL REFERENCES ledger_events(event_id),
  ledger_event_hash TEXT NOT NULL CHECK (length(ledger_event_hash) = 64 AND ledger_event_hash NOT GLOB '*[^0-9a-f]*'),
  wrapper_json TEXT NOT NULL CHECK (json_valid(wrapper_json)),
  created_at TEXT NOT NULL,
  UNIQUE (authorization_id, state_sequence)
);

CREATE TRIGGER IF NOT EXISTS sector14_authorization_active_genesis_exact
BEFORE INSERT ON sector14_authorization_state_events
WHEN NEW.authorization_state = 'ACTIVE'
 AND (
   NEW.state_sequence <> '1'
   OR NEW.previous_state_event_digest <> 'GENESIS'
   OR (SELECT count(*) FROM json_each(NEW.state_event_json)) <> 9
   OR json_extract(NEW.state_event_json, '$.schema') IS NOT 'agng.sector14.authorization-state-event.v1'
   OR json_extract(NEW.state_event_json, '$.binding_id') IS NOT NEW.binding_id
   OR json_extract(NEW.state_event_json, '$.authorization_id') IS NOT NEW.authorization_id
   OR json_extract(NEW.state_event_json, '$.authorization_digest') IS NOT NEW.authorization_digest
   OR json_extract(NEW.state_event_json, '$.authorization_scope') IS NOT NEW.authorization_scope
   OR json_extract(NEW.state_event_json, '$.state_sequence') IS NOT NEW.state_sequence
   OR json_extract(NEW.state_event_json, '$.previous_state_event_digest') IS NOT 'GENESIS'
   OR json_extract(NEW.state_event_json, '$.authorization_state') IS NOT 'ACTIVE'
   OR json_type(NEW.state_event_json, '$.revocation_directive_digest') <> 'null'
   OR NOT EXISTS (
     SELECT 1
     FROM sector14_host_bindings AS binding
     JOIN owner_authorizations AS authorization ON authorization.authorization_id = NEW.authorization_id
     JOIN owner_requests AS request ON request.request_id = authorization.request_id
     WHERE binding.binding_id = NEW.binding_id
       AND authorization.authorization_digest = NEW.authorization_digest
       AND authorization.scope = NEW.authorization_scope
       AND authorization.decision = 'APPROVE'
       AND authorization.expires_at IS NOT NULL
       AND request.status = 'APPROVED'
       AND ((NEW.authorization_scope = 'SECTOR14_LOCAL_TEE_ACTIVATION'
         AND request.subject_type = 'SECTOR14_ACTIVATION_CANDIDATE'
         AND request.subject_id = binding.binding_id
         AND request.payload_digest = binding.activation_candidate_digest)
        OR (NEW.authorization_scope = 'AEN_ATTESTATION_COMMITMENT_V1'
         AND request.subject_type = 'SECTOR14_PUBLICATION_POLICY'
         AND request.subject_id = binding.binding_id
         AND request.payload_digest = binding.policy_digest))
   )
   OR NOT EXISTS (
     SELECT 1 FROM ledger_events AS event
     WHERE event.event_id = NEW.ledger_event_id
       AND event.event_hash = NEW.ledger_event_hash
       AND event.actor = 'MINI/G0'
       AND event.event_type = 'SECTOR14_AUTHORIZATION_STATE_ADMITTED'
       AND event.subject_type = 'SECTOR14_AUTHORIZATION_STATE'
       AND event.subject_id = NEW.authorization_id
       AND event.payload_digest = NEW.state_event_digest
   )
 )
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_AUTHORIZATION_ACTIVE_GENESIS_EXACT_REQUIRED');
END;

CREATE TRIGGER IF NOT EXISTS sector14_authorization_revocation_wrapper_exact
BEFORE INSERT ON sector14_authorization_revocation_directives
WHEN (SELECT count(*) FROM json_each(NEW.wrapper_json)) <> 5
OR json_extract(NEW.wrapper_json, '$.schema') IS NOT 'agng.sector14.authorization-revocation-directive.v1'
OR (SELECT count(*) FROM json_each(json_extract(NEW.wrapper_json, '$.directive'))) <> 13
OR json_extract(NEW.wrapper_json, '$.directive.protocol') IS NOT 'AGNG-SECTOR14-AUTHORIZATION-REVOCATION/1.0'
OR json_extract(NEW.wrapper_json, '$.directive.state') IS NOT 'REVOKED'
OR json_extract(NEW.wrapper_json, '$.directive.binding_id') IS NOT NEW.binding_id
OR json_extract(NEW.wrapper_json, '$.directive.host_binding_digest') IS NOT NEW.host_binding_digest
OR json_extract(NEW.wrapper_json, '$.directive.policy_digest') IS NOT NEW.policy_digest
OR json_extract(NEW.wrapper_json, '$.directive.authorization_id') IS NOT NEW.authorization_id
OR json_extract(NEW.wrapper_json, '$.directive.authorization_digest') IS NOT NEW.authorization_digest
OR json_extract(NEW.wrapper_json, '$.directive.authorization_scope') IS NOT NEW.authorization_scope
OR json_extract(NEW.wrapper_json, '$.directive.state_sequence') IS NOT NEW.state_sequence
OR json_extract(NEW.wrapper_json, '$.directive.previous_state_event_digest') IS NOT NEW.previous_state_event_digest
OR json_extract(NEW.wrapper_json, '$.directive.effective_at_utc') IS NOT NEW.effective_at_utc
OR json_extract(NEW.wrapper_json, '$.directive.reason_digest') IS NOT NEW.reason_digest
OR json_extract(NEW.wrapper_json, '$.directive.owner_request_digest') IS NOT NEW.owner_request_digest
OR json_extract(NEW.wrapper_json, '$.owner_signer.algorithm') IS NOT 'ED25519'
OR json_extract(NEW.wrapper_json, '$.owner_signature.state') IS NOT 'SIGNED'
OR json_extract(NEW.wrapper_json, '$.owner_signature.canonicalization') IS NOT 'AGNG_SORTED_JSON_UTF8_LF_V1'
OR json_extract(NEW.wrapper_json, '$.owner_signature.signed_payload_digest') IS NOT NEW.directive_digest
OR json_extract(NEW.wrapper_json, '$.g0_admission.schema') IS NOT 'agng.sector14.g0-authorization-state-admission.v1'
OR json_extract(NEW.wrapper_json, '$.g0_admission.payload.directive_digest') IS NOT NEW.directive_digest
OR json_extract(NEW.wrapper_json, '$.g0_admission.payload.authorization_state') IS NOT 'REVOKED'
OR json_extract(NEW.wrapper_json, '$.g0_admission.payload.event_id') IS NOT NEW.ledger_event_id
OR json_extract(NEW.wrapper_json, '$.g0_admission.payload.event_digest') IS NOT NEW.ledger_event_hash
OR json_extract(NEW.wrapper_json, '$.g0_admission.signature.state') IS NOT 'SIGNED'
OR json_extract(NEW.wrapper_json, '$.g0_admission.signature.canonicalization') IS NOT 'AGNG_SORTED_JSON_UTF8_LF_V1'
OR NOT EXISTS (
  SELECT 1
  FROM sector14_host_bindings AS binding
  JOIN sector14_authorization_state_events AS previous
    ON previous.state_event_digest = NEW.previous_state_event_digest
  JOIN owner_requests AS request ON request.payload_digest = NEW.owner_request_digest
  JOIN owner_authorizations AS revocation_authorization
    ON revocation_authorization.request_id = request.request_id
  WHERE binding.binding_id = NEW.binding_id
    AND binding.binding_digest = NEW.host_binding_digest
    AND binding.policy_digest = NEW.policy_digest
    AND previous.authorization_id = NEW.authorization_id
    AND previous.authorization_digest = NEW.authorization_digest
    AND previous.authorization_scope = NEW.authorization_scope
    AND previous.authorization_state = 'ACTIVE'
    AND NOT EXISTS (SELECT 1 FROM sector14_authorization_state_events AS later WHERE later.previous_state_event_digest = previous.state_event_digest)
    AND request.status = 'APPROVED'
    AND request.subject_type = 'SECTOR14_AUTHORIZATION_REVOCATION'
    AND request.subject_id = NEW.authorization_id
    AND revocation_authorization.decision = 'APPROVE'
    AND revocation_authorization.scope = 'SECTOR14_AUTHORIZATION_REVOCATION_V1'
    AND revocation_authorization.expires_at IS NOT NULL
    AND julianday(revocation_authorization.expires_at) > julianday(NEW.effective_at_utc)
)
OR NOT EXISTS (
  SELECT 1 FROM ledger_events AS event
  WHERE event.event_id = NEW.ledger_event_id
    AND event.event_hash = NEW.ledger_event_hash
    AND event.actor = 'MINI/G0'
    AND event.event_type = 'SECTOR14_AUTHORIZATION_REVOKED'
    AND event.subject_type = 'SECTOR14_AUTHORIZATION_STATE'
    AND event.subject_id = NEW.authorization_id
    AND event.payload_digest = NEW.wrapper_digest
)
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_AUTHORIZATION_REVOCATION_WRAPPER_EXACT_REQUIRED');
END;

CREATE TRIGGER IF NOT EXISTS sector14_authorization_revoked_state_exact
BEFORE INSERT ON sector14_authorization_state_events
WHEN NEW.authorization_state = 'REVOKED'
 AND (
   (SELECT count(*) FROM json_each(NEW.state_event_json)) <> 9
   OR json_extract(NEW.state_event_json, '$.schema') IS NOT 'agng.sector14.authorization-state-event.v1'
   OR json_extract(NEW.state_event_json, '$.binding_id') IS NOT NEW.binding_id
   OR json_extract(NEW.state_event_json, '$.authorization_id') IS NOT NEW.authorization_id
   OR json_extract(NEW.state_event_json, '$.authorization_digest') IS NOT NEW.authorization_digest
   OR json_extract(NEW.state_event_json, '$.authorization_scope') IS NOT NEW.authorization_scope
   OR json_extract(NEW.state_event_json, '$.state_sequence') IS NOT NEW.state_sequence
   OR json_extract(NEW.state_event_json, '$.previous_state_event_digest') IS NOT NEW.previous_state_event_digest
   OR json_extract(NEW.state_event_json, '$.authorization_state') IS NOT 'REVOKED'
   OR json_extract(NEW.state_event_json, '$.revocation_directive_digest') IS NOT NEW.revocation_directive_digest
   OR NOT EXISTS (
     SELECT 1
     FROM sector14_authorization_revocation_directives AS revocation
     JOIN sector14_authorization_state_events AS previous
       ON previous.state_event_digest = NEW.previous_state_event_digest
     WHERE revocation.wrapper_digest = NEW.revocation_directive_digest
       AND revocation.binding_id = NEW.binding_id
       AND revocation.authorization_id = NEW.authorization_id
       AND revocation.authorization_digest = NEW.authorization_digest
       AND revocation.authorization_scope = NEW.authorization_scope
       AND revocation.state_sequence = NEW.state_sequence
       AND revocation.previous_state_event_digest = previous.state_event_digest
       AND previous.authorization_state = 'ACTIVE'
       AND CAST(NEW.state_sequence AS INTEGER) = CAST(previous.state_sequence AS INTEGER) + 1
   )
   OR NOT EXISTS (
     SELECT 1 FROM ledger_events AS event
     WHERE event.event_id = NEW.ledger_event_id
       AND event.event_hash = NEW.ledger_event_hash
       AND event.actor = 'MINI/G0'
       AND event.event_type = 'SECTOR14_AUTHORIZATION_STATE_ADMITTED'
       AND event.subject_type = 'SECTOR14_AUTHORIZATION_STATE'
       AND event.subject_id = NEW.authorization_id
       AND event.payload_digest = NEW.state_event_digest
   )
 )
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_AUTHORIZATION_REVOKED_STATE_EXACT_REQUIRED');
END;

CREATE TABLE IF NOT EXISTS sector14_authorization_status_receipts (
  receipt_digest TEXT PRIMARY KEY CHECK (length(receipt_digest) = 64 AND receipt_digest NOT GLOB '*[^0-9a-f]*'),
  purpose TEXT NOT NULL CHECK (purpose IN ('SLOT_START', 'SLOT_COMMIT', 'PUBLICATION_RELEASE', 'FINAL_ACTIVATION', 'CURRENT_LIVE_QUERY')),
  authorization_state TEXT NOT NULL CHECK (authorization_state IN ('AUTHORIZATIONS_ACTIVE', 'AUTHORIZATIONS_INACTIVE')),
  binding_id TEXT NOT NULL REFERENCES sector14_host_bindings(binding_id),
  host_binding_digest TEXT NOT NULL CHECK (length(host_binding_digest) = 64),
  policy_digest TEXT NOT NULL CHECK (length(policy_digest) = 64),
  runtime_binding_digest TEXT NOT NULL CHECK (length(runtime_binding_digest) = 64),
  enforcement_admission_record_digest TEXT NOT NULL REFERENCES sector14_enforcement_admissions(enforcement_admission_digest),
  effect_subject_type TEXT NOT NULL,
  effect_subject_digest TEXT NOT NULL CHECK (length(effect_subject_digest) = 64),
  checked_at_utc TEXT NOT NULL,
  checked_boot_session_id TEXT NOT NULL,
  checked_monotonic_ns TEXT NOT NULL,
  current_aen_event_head_sequence TEXT NOT NULL,
  current_aen_event_head_digest TEXT NOT NULL CHECK (length(current_aen_event_head_digest) = 64),
  g0_writer_binding_digest TEXT NOT NULL CHECK (length(g0_writer_binding_digest) = 64),
  activation_authorization_id TEXT NOT NULL REFERENCES owner_authorizations(authorization_id),
  activation_state_event_digest TEXT NOT NULL REFERENCES sector14_authorization_state_events(state_event_digest),
  standing_authorization_id TEXT NOT NULL REFERENCES owner_authorizations(authorization_id),
  standing_state_event_digest TEXT NOT NULL REFERENCES sector14_authorization_state_events(state_event_digest),
  ledger_event_id TEXT NOT NULL REFERENCES ledger_events(event_id),
  ledger_event_hash TEXT NOT NULL CHECK (length(ledger_event_hash) = 64),
  receipt_json TEXT NOT NULL CHECK (json_valid(receipt_json)),
  created_at TEXT NOT NULL,
  UNIQUE (purpose, effect_subject_digest, checked_boot_session_id, checked_monotonic_ns)
);

CREATE TRIGGER IF NOT EXISTS sector14_authorization_status_receipt_exact
BEFORE INSERT ON sector14_authorization_status_receipts
WHEN (SELECT count(*) FROM json_each(NEW.receipt_json)) <> 4
OR json_extract(NEW.receipt_json, '$.schema') IS NOT 'agng.sector14.authorization-status-receipt.v1'
OR (SELECT count(*) FROM json_each(json_extract(NEW.receipt_json, '$.payload'))) <> 19
OR json_extract(NEW.receipt_json, '$.payload.protocol') IS NOT 'AGNG-SECTOR14-AUTHORIZATION-STATUS/1.0'
OR json_extract(NEW.receipt_json, '$.payload.purpose') IS NOT NEW.purpose
OR json_extract(NEW.receipt_json, '$.payload.state') IS NOT NEW.authorization_state
OR (NEW.authorization_state = 'AUTHORIZATIONS_INACTIVE' AND NEW.purpose <> 'CURRENT_LIVE_QUERY')
OR json_extract(NEW.receipt_json, '$.payload.binding_id') IS NOT NEW.binding_id
OR json_extract(NEW.receipt_json, '$.payload.host_binding_digest') IS NOT NEW.host_binding_digest
OR json_extract(NEW.receipt_json, '$.payload.policy_digest') IS NOT NEW.policy_digest
OR json_extract(NEW.receipt_json, '$.payload.runtime_binding_digest') IS NOT NEW.runtime_binding_digest
OR json_extract(NEW.receipt_json, '$.payload.enforcement_admission_record_digest') IS NOT NEW.enforcement_admission_record_digest
OR json_extract(NEW.receipt_json, '$.payload.effect_subject_type') IS NOT NEW.effect_subject_type
OR json_extract(NEW.receipt_json, '$.payload.effect_subject_digest') IS NOT NEW.effect_subject_digest
OR json_extract(NEW.receipt_json, '$.payload.checked_at_utc') IS NOT NEW.checked_at_utc
OR json_extract(NEW.receipt_json, '$.payload.checked_boot_session_id') IS NOT NEW.checked_boot_session_id
OR json_extract(NEW.receipt_json, '$.payload.checked_monotonic_ns') IS NOT NEW.checked_monotonic_ns
OR json_extract(NEW.receipt_json, '$.payload.max_age_ns') IS NOT '300000000000'
OR json_extract(NEW.receipt_json, '$.payload.current_aen_event_head_sequence') IS NOT NEW.current_aen_event_head_sequence
OR json_extract(NEW.receipt_json, '$.payload.current_aen_event_head_digest') IS NOT NEW.current_aen_event_head_digest
OR json_extract(NEW.receipt_json, '$.payload.g0_writer_binding_digest') IS NOT NEW.g0_writer_binding_digest
OR (SELECT count(*) FROM json_each(json_extract(NEW.receipt_json, '$.payload.activation'))) <> 9
OR (SELECT count(*) FROM json_each(json_extract(NEW.receipt_json, '$.payload.standing'))) <> 9
OR json_extract(NEW.receipt_json, '$.payload.activation.authorization_id') IS NOT NEW.activation_authorization_id
OR json_extract(NEW.receipt_json, '$.payload.activation.state_event_digest') IS NOT NEW.activation_state_event_digest
OR json_extract(NEW.receipt_json, '$.payload.activation.state_event_sequence') IS NULL
OR json_extract(NEW.receipt_json, '$.payload.activation.authorization_digest') IS NULL
OR json_extract(NEW.receipt_json, '$.payload.activation.scope') IS NOT 'SECTOR14_LOCAL_TEE_ACTIVATION'
OR json_extract(NEW.receipt_json, '$.payload.activation.state_event_state') NOT IN ('ACTIVE', 'REVOKED')
OR json_extract(NEW.receipt_json, '$.payload.activation.status') NOT IN ('ACTIVE', 'EXPIRED', 'REVOKED')
OR json_extract(NEW.receipt_json, '$.payload.standing.authorization_id') IS NOT NEW.standing_authorization_id
OR json_extract(NEW.receipt_json, '$.payload.standing.state_event_digest') IS NOT NEW.standing_state_event_digest
OR json_extract(NEW.receipt_json, '$.payload.standing.state_event_sequence') IS NULL
OR json_extract(NEW.receipt_json, '$.payload.standing.authorization_digest') IS NULL
OR json_extract(NEW.receipt_json, '$.payload.standing.scope') IS NOT 'AEN_ATTESTATION_COMMITMENT_V1'
OR json_extract(NEW.receipt_json, '$.payload.standing.state_event_state') NOT IN ('ACTIVE', 'REVOKED')
OR json_extract(NEW.receipt_json, '$.payload.standing.status') NOT IN ('ACTIVE', 'EXPIRED', 'REVOKED')
OR (
  NEW.authorization_state = 'AUTHORIZATIONS_ACTIVE'
  AND (
    json_extract(NEW.receipt_json, '$.payload.activation.status') <> 'ACTIVE'
    OR json_extract(NEW.receipt_json, '$.payload.standing.status') <> 'ACTIVE'
  )
)
OR (
  NEW.authorization_state = 'AUTHORIZATIONS_INACTIVE'
  AND json_extract(NEW.receipt_json, '$.payload.activation.status') = 'ACTIVE'
  AND json_extract(NEW.receipt_json, '$.payload.standing.status') = 'ACTIVE'
)
OR json_extract(NEW.receipt_json, '$.signer.algorithm') IS NOT 'ED25519'
OR json_type(NEW.receipt_json, '$.signer.public_key_pem_base64') <> 'text'
OR json_type(NEW.receipt_json, '$.signer.public_key_fingerprint_sha256') <> 'text'
OR json_extract(NEW.receipt_json, '$.signature.state') IS NOT 'SIGNED'
OR json_extract(NEW.receipt_json, '$.signature.canonicalization') IS NOT 'AGNG_SORTED_JSON_UTF8_LF_V1'
OR json_type(NEW.receipt_json, '$.signature.signed_payload_digest') <> 'text'
OR json_type(NEW.receipt_json, '$.signature.value_base64') <> 'text'
OR NOT EXISTS (
  SELECT 1
  FROM sector14_host_bindings AS binding
  JOIN sector14_enforcement_admissions AS enforcement
    ON enforcement.enforcement_admission_digest = NEW.enforcement_admission_record_digest
  JOIN owner_authorizations AS activation ON activation.authorization_id = NEW.activation_authorization_id
  JOIN sector14_authorization_state_events AS activation_state ON activation_state.state_event_digest = NEW.activation_state_event_digest
  JOIN owner_authorizations AS standing ON standing.authorization_id = NEW.standing_authorization_id
  JOIN sector14_authorization_state_events AS standing_state ON standing_state.state_event_digest = NEW.standing_state_event_digest
  WHERE binding.binding_id = NEW.binding_id AND binding.state = 'CURRENT'
    AND binding.binding_digest = NEW.host_binding_digest
    AND binding.policy_digest = NEW.policy_digest
    AND binding.runtime_binding_digest = NEW.runtime_binding_digest
    AND enforcement.binding_id = binding.binding_id
    AND activation.authorization_digest = json_extract(NEW.receipt_json, '$.payload.activation.authorization_digest')
    AND activation.scope = 'SECTOR14_LOCAL_TEE_ACTIVATION'
    AND activation.expires_at = json_extract(NEW.receipt_json, '$.payload.activation.expires_at_utc')
    AND activation.expires_at IS NOT NULL
    AND activation_state.authorization_id = activation.authorization_id
    AND activation_state.binding_id = binding.binding_id
    AND activation_state.authorization_digest = activation.authorization_digest
    AND activation_state.authorization_scope = 'SECTOR14_LOCAL_TEE_ACTIVATION'
    AND activation_state.authorization_state = json_extract(NEW.receipt_json, '$.payload.activation.state_event_state')
    AND activation_state.state_sequence = json_extract(NEW.receipt_json, '$.payload.activation.state_event_sequence')
    AND activation_state.state_event_digest = json_extract(NEW.receipt_json, '$.payload.activation.state_event_digest')
    AND (
      (activation_state.revocation_directive_digest IS NULL
       AND json_type(NEW.receipt_json, '$.payload.activation.revocation_directive_digest') = 'null')
      OR activation_state.revocation_directive_digest = json_extract(NEW.receipt_json, '$.payload.activation.revocation_directive_digest')
    )
    AND NOT EXISTS (SELECT 1 FROM sector14_authorization_state_events AS later WHERE later.previous_state_event_digest = activation_state.state_event_digest)
    AND (
      (json_extract(NEW.receipt_json, '$.payload.activation.status') = 'ACTIVE'
       AND activation_state.authorization_state = 'ACTIVE'
       AND activation_state.revocation_directive_digest IS NULL
       AND julianday(activation.expires_at) > julianday(NEW.checked_at_utc))
      OR (json_extract(NEW.receipt_json, '$.payload.activation.status') = 'EXPIRED'
       AND activation_state.authorization_state = 'ACTIVE'
       AND activation_state.revocation_directive_digest IS NULL
       AND julianday(activation.expires_at) <= julianday(NEW.checked_at_utc))
      OR (json_extract(NEW.receipt_json, '$.payload.activation.status') = 'REVOKED'
       AND activation_state.authorization_state = 'REVOKED'
       AND activation_state.revocation_directive_digest IS NOT NULL)
    )
    AND standing.authorization_digest = json_extract(NEW.receipt_json, '$.payload.standing.authorization_digest')
    AND standing.scope = 'AEN_ATTESTATION_COMMITMENT_V1'
    AND standing.expires_at = json_extract(NEW.receipt_json, '$.payload.standing.expires_at_utc')
    AND standing.expires_at IS NOT NULL
    AND standing_state.authorization_id = standing.authorization_id
    AND standing_state.binding_id = binding.binding_id
    AND standing_state.authorization_digest = standing.authorization_digest
    AND standing_state.authorization_scope = 'AEN_ATTESTATION_COMMITMENT_V1'
    AND standing_state.authorization_state = json_extract(NEW.receipt_json, '$.payload.standing.state_event_state')
    AND standing_state.state_sequence = json_extract(NEW.receipt_json, '$.payload.standing.state_event_sequence')
    AND standing_state.state_event_digest = json_extract(NEW.receipt_json, '$.payload.standing.state_event_digest')
    AND (
      (standing_state.revocation_directive_digest IS NULL
       AND json_type(NEW.receipt_json, '$.payload.standing.revocation_directive_digest') = 'null')
      OR standing_state.revocation_directive_digest = json_extract(NEW.receipt_json, '$.payload.standing.revocation_directive_digest')
    )
    AND NOT EXISTS (SELECT 1 FROM sector14_authorization_state_events AS later WHERE later.previous_state_event_digest = standing_state.state_event_digest)
    AND (
      (json_extract(NEW.receipt_json, '$.payload.standing.status') = 'ACTIVE'
       AND standing_state.authorization_state = 'ACTIVE'
       AND standing_state.revocation_directive_digest IS NULL
       AND julianday(standing.expires_at) > julianday(NEW.checked_at_utc))
      OR (json_extract(NEW.receipt_json, '$.payload.standing.status') = 'EXPIRED'
       AND standing_state.authorization_state = 'ACTIVE'
       AND standing_state.revocation_directive_digest IS NULL
       AND julianday(standing.expires_at) <= julianday(NEW.checked_at_utc))
      OR (json_extract(NEW.receipt_json, '$.payload.standing.status') = 'REVOKED'
       AND standing_state.authorization_state = 'REVOKED'
       AND standing_state.revocation_directive_digest IS NOT NULL)
    )
    AND json_extract(binding.binding_json, '$.aen.g0_writer_binding_digest_sha256') = NEW.g0_writer_binding_digest
    AND EXISTS (
      SELECT 1
      FROM json_each(binding.binding_json, '$.aen.root_endpoints') AS endpoint
      WHERE json_extract(endpoint.value, '$.root_id') = 'MINI/G0'
        AND json_extract(endpoint.value, '$.receipt_verification_algorithm') = 'ED25519'
        AND json_extract(endpoint.value, '$.receipt_verification_public_key_fingerprint_sha256') = json_extract(NEW.receipt_json, '$.signer.public_key_fingerprint_sha256')
    )
)
OR NOT EXISTS (
  SELECT 1 FROM ledger_events AS event
  WHERE event.event_id = NEW.ledger_event_id
    AND event.event_hash = NEW.ledger_event_hash
    AND event.actor = 'MINI/G0'
    AND event.event_type = 'SECTOR14_AUTHORIZATION_STATUS_ADMITTED'
    AND event.subject_type = 'SECTOR14_AUTHORIZATION_STATUS'
    AND event.subject_id = NEW.effect_subject_digest
    AND event.payload_digest = NEW.receipt_digest
)
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_FRESH_CURRENT_AUTHORIZATION_STATUS_REQUIRED');
END;

CREATE TRIGGER IF NOT EXISTS sector14_authorization_state_events_no_update BEFORE UPDATE ON sector14_authorization_state_events BEGIN SELECT RAISE(ABORT, 'sector14_authorization_state_events is append-only'); END;
CREATE TRIGGER IF NOT EXISTS sector14_authorization_state_events_no_delete BEFORE DELETE ON sector14_authorization_state_events BEGIN SELECT RAISE(ABORT, 'sector14_authorization_state_events is append-only'); END;
CREATE TRIGGER IF NOT EXISTS sector14_authorization_revocations_no_update BEFORE UPDATE ON sector14_authorization_revocation_directives BEGIN SELECT RAISE(ABORT, 'sector14_authorization_revocation_directives is append-only'); END;
CREATE TRIGGER IF NOT EXISTS sector14_authorization_revocations_no_delete BEFORE DELETE ON sector14_authorization_revocation_directives BEGIN SELECT RAISE(ABORT, 'sector14_authorization_revocation_directives is append-only'); END;
CREATE TRIGGER IF NOT EXISTS sector14_authorization_status_no_update BEFORE UPDATE ON sector14_authorization_status_receipts BEGIN SELECT RAISE(ABORT, 'sector14_authorization_status_receipts is append-only'); END;
CREATE TRIGGER IF NOT EXISTS sector14_authorization_status_no_delete BEFORE DELETE ON sector14_authorization_status_receipts BEGIN SELECT RAISE(ABORT, 'sector14_authorization_status_receipts is append-only'); END;

-- Once predecessor Owner rows participate in the Sector 14 successor state
-- registry they become immutable evidence. Revocation and renewal are new
-- append-only state events; expiry is never rewritten in place.
CREATE TRIGGER IF NOT EXISTS sector14_referenced_owner_authorizations_no_update
BEFORE UPDATE ON owner_authorizations
WHEN EXISTS (
  SELECT 1 FROM sector14_authorization_state_events AS state
  WHERE state.authorization_id = OLD.authorization_id
)
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_REFERENCED_OWNER_AUTHORIZATION_IMMUTABLE');
END;
CREATE TRIGGER IF NOT EXISTS sector14_referenced_owner_authorizations_no_delete
BEFORE DELETE ON owner_authorizations
WHEN EXISTS (
  SELECT 1 FROM sector14_authorization_state_events AS state
  WHERE state.authorization_id = OLD.authorization_id
)
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_REFERENCED_OWNER_AUTHORIZATION_IMMUTABLE');
END;
CREATE TRIGGER IF NOT EXISTS sector14_referenced_owner_requests_no_update
BEFORE UPDATE ON owner_requests
WHEN EXISTS (
  SELECT 1
  FROM owner_authorizations AS authorization
  JOIN sector14_authorization_state_events AS state
    ON state.authorization_id = authorization.authorization_id
  WHERE authorization.request_id = OLD.request_id
)
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_REFERENCED_OWNER_REQUEST_IMMUTABLE');
END;
CREATE TRIGGER IF NOT EXISTS sector14_referenced_owner_requests_no_delete
BEFORE DELETE ON owner_requests
WHEN EXISTS (
  SELECT 1
  FROM owner_authorizations AS authorization
  JOIN sector14_authorization_state_events AS state
    ON state.authorization_id = authorization.authorization_id
  WHERE authorization.request_id = OLD.request_id
)
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_REFERENCED_OWNER_REQUEST_IMMUTABLE');
END;

-- The canonical scheduler never derives an hourly index from process memory.
-- G0 admits one exact digest-bound PENDING directive.  Its canonical digest is
-- validated by the measured adapter; SQLite binds every projected field and
-- the exact G0 ledger event.  Currentness is derived by the absence of a
-- corresponding append-only advancement row below.
CREATE TABLE IF NOT EXISTS sector14_durable_slot_directives (
  directive_digest TEXT PRIMARY KEY CHECK (length(directive_digest) = 64 AND directive_digest NOT GLOB '*[^0-9a-f]*'),
  slot_id TEXT NOT NULL UNIQUE,
  store_scope TEXT NOT NULL CHECK (store_scope = 'CANONICAL_AEN'),
  directive_status TEXT NOT NULL CHECK (directive_status = 'PENDING'),
  host_id TEXT NOT NULL,
  boot_session_id TEXT NOT NULL,
  cadence_index TEXT NOT NULL CHECK (cadence_index GLOB '[0-9]*' AND cadence_index NOT GLOB '*[^0-9]*' AND (cadence_index = '0' OR cadence_index NOT GLOB '0*')),
  deadline_monotonic_ns TEXT NOT NULL CHECK (deadline_monotonic_ns GLOB '[0-9]*' AND deadline_monotonic_ns NOT GLOB '*[^0-9]*' AND (deadline_monotonic_ns = '0' OR deadline_monotonic_ns NOT GLOB '0*')),
  binding_id TEXT NOT NULL REFERENCES sector14_host_bindings(binding_id),
  host_binding_digest TEXT NOT NULL CHECK (length(host_binding_digest) = 64 AND host_binding_digest NOT GLOB '*[^0-9a-f]*'),
  runtime_binding_digest TEXT NOT NULL CHECK (length(runtime_binding_digest) = 64 AND runtime_binding_digest NOT GLOB '*[^0-9a-f]*'),
  policy_digest TEXT NOT NULL CHECK (length(policy_digest) = 64 AND policy_digest NOT GLOB '*[^0-9a-f]*'),
  g0_writer_binding_digest TEXT NOT NULL CHECK (length(g0_writer_binding_digest) = 64 AND g0_writer_binding_digest NOT GLOB '*[^0-9a-f]*'),
  cadence_anchor_monotonic_ns TEXT NOT NULL CHECK (cadence_anchor_monotonic_ns GLOB '[0-9]*' AND cadence_anchor_monotonic_ns NOT GLOB '*[^0-9]*' AND (cadence_anchor_monotonic_ns = '0' OR cadence_anchor_monotonic_ns NOT GLOB '0*')),
  signer_key_fingerprint TEXT NOT NULL CHECK (length(signer_key_fingerprint) = 64 AND signer_key_fingerprint NOT GLOB '*[^0-9a-f]*'),
  aen_epoch_id TEXT NOT NULL REFERENCES epochs(epoch_id),
  aen_fence TEXT NOT NULL CHECK (aen_fence GLOB '[0-9]*' AND aen_fence NOT GLOB '*[^0-9]*' AND (aen_fence = '0' OR aen_fence NOT GLOB '0*')),
  aen_event_head_sequence TEXT NOT NULL CHECK (aen_event_head_sequence GLOB '[0-9]*' AND aen_event_head_sequence NOT GLOB '*[^0-9]*' AND (aen_event_head_sequence = '0' OR aen_event_head_sequence NOT GLOB '0*')),
  aen_event_head_digest TEXT NOT NULL CHECK (length(aen_event_head_digest) = 64 AND aen_event_head_digest NOT GLOB '*[^0-9a-f]*'),
  chain_id TEXT NOT NULL,
  finalized_height TEXT NOT NULL CHECK (finalized_height GLOB '[0-9]*' AND finalized_height NOT GLOB '*[^0-9]*' AND (finalized_height = '0' OR finalized_height NOT GLOB '0*')),
  finalized_block_hash TEXT NOT NULL CHECK (length(finalized_block_hash) = 64 AND finalized_block_hash NOT GLOB '*[^0-9a-f]*'),
  directive_json TEXT NOT NULL CHECK (json_valid(directive_json)),
  ledger_event_id TEXT NOT NULL REFERENCES ledger_events(event_id),
  ledger_event_hash TEXT NOT NULL CHECK (length(ledger_event_hash) = 64 AND ledger_event_hash NOT GLOB '*[^0-9a-f]*'),
  created_at TEXT NOT NULL,
  UNIQUE (directive_digest, slot_id)
);

CREATE TRIGGER IF NOT EXISTS sector14_durable_slot_directive_exact
BEFORE INSERT ON sector14_durable_slot_directives
WHEN (SELECT count(*) FROM json_each(NEW.directive_json)) <> 12
OR json_extract(NEW.directive_json, '$.schema') IS NOT 'agng.sector14.durable-slot-directive.v1'
OR json_extract(NEW.directive_json, '$.authority') IS NOT 'MINI/G0'
OR json_extract(NEW.directive_json, '$.store_scope') IS NOT NEW.store_scope
OR json_extract(NEW.directive_json, '$.durability') IS NOT 'G0_ATOMIC_DURABLE_SLOT_DIRECTIVE'
OR json_extract(NEW.directive_json, '$.directive_status') IS NOT NEW.directive_status
OR json_extract(NEW.directive_json, '$.slot_id') IS NOT NEW.slot_id
OR json_extract(NEW.directive_json, '$.host_id') IS NOT NEW.host_id
OR json_extract(NEW.directive_json, '$.boot_session_id') IS NOT NEW.boot_session_id
OR json_extract(NEW.directive_json, '$.cadence_index') IS NOT NEW.cadence_index
OR json_extract(NEW.directive_json, '$.deadline_monotonic_ns') IS NOT NEW.deadline_monotonic_ns
OR json_extract(NEW.directive_json, '$.directive_digest') IS NOT NEW.directive_digest
OR (SELECT count(*) FROM json_each(json_extract(NEW.directive_json, '$.binding'))) <> 15
OR json_extract(NEW.directive_json, '$.binding.activated') IS NOT 1
OR json_extract(NEW.directive_json, '$.binding.host_id') IS NOT NEW.host_id
OR json_extract(NEW.directive_json, '$.binding.host_binding_digest') IS NOT NEW.host_binding_digest
OR json_extract(NEW.directive_json, '$.binding.policy_digest') IS NOT NEW.policy_digest
OR json_extract(NEW.directive_json, '$.binding.g0_writer_binding_digest') IS NOT NEW.g0_writer_binding_digest
OR json_extract(NEW.directive_json, '$.binding.cadence_anchor_monotonic_ns') IS NOT NEW.cadence_anchor_monotonic_ns
OR json_extract(NEW.directive_json, '$.binding.cadence_boot_session_id') IS NOT NEW.boot_session_id
OR json_extract(NEW.directive_json, '$.binding.signer_key_fingerprint') IS NOT NEW.signer_key_fingerprint
OR json_extract(NEW.directive_json, '$.binding.aen_epoch_id') IS NOT NEW.aen_epoch_id
OR json_extract(NEW.directive_json, '$.binding.aen_fence') IS NOT NEW.aen_fence
OR json_extract(NEW.directive_json, '$.binding.aen_event_head_sequence') IS NOT NEW.aen_event_head_sequence
OR json_extract(NEW.directive_json, '$.binding.aen_event_head_digest') IS NOT NEW.aen_event_head_digest
OR json_extract(NEW.directive_json, '$.binding.chain_id') IS NOT NEW.chain_id
OR json_extract(NEW.directive_json, '$.binding.finalized_height') IS NOT NEW.finalized_height
OR json_extract(NEW.directive_json, '$.binding.finalized_block_hash') IS NOT NEW.finalized_block_hash
OR NOT EXISTS (
  SELECT 1
  FROM sector14_protocol_control AS control
  JOIN sector14_host_bindings AS binding ON binding.binding_id = NEW.binding_id
  WHERE control.singleton_id = 1
    AND control.mode = 'ENFORCED'
    AND control.runtime_convergence_state = 'CONVERGED'
    AND binding.state = 'CURRENT'
    AND binding.host_id = NEW.host_id
    AND binding.binding_digest = NEW.host_binding_digest
    AND binding.runtime_binding_digest = NEW.runtime_binding_digest
    AND binding.policy_digest = NEW.policy_digest
    AND json_extract(binding.binding_json, '$.aen.g0_writer_binding_digest_sha256') = NEW.g0_writer_binding_digest
)
OR NOT EXISTS (
  SELECT 1 FROM ledger_events AS event
  WHERE event.event_id = NEW.ledger_event_id
    AND event.event_hash = NEW.ledger_event_hash
    AND event.actor = 'MINI/G0'
    AND event.event_type = 'SECTOR14_DURABLE_SLOT_DIRECTIVE_ADMITTED'
    AND event.subject_type = 'SECTOR14_DURABLE_SLOT_DIRECTIVE'
    AND event.subject_id = NEW.directive_digest
    AND event.payload_digest = NEW.directive_digest
)
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_EXACT_DURABLE_SLOT_DIRECTIVE_REQUIRED');
END;

CREATE TRIGGER IF NOT EXISTS sector14_durable_slot_directives_no_update
BEFORE UPDATE ON sector14_durable_slot_directives BEGIN
  SELECT RAISE(ABORT, 'sector14_durable_slot_directives is append-only');
END;
CREATE TRIGGER IF NOT EXISTS sector14_durable_slot_directives_no_delete
BEFORE DELETE ON sector14_durable_slot_directives BEGIN
  SELECT RAISE(ABORT, 'sector14_durable_slot_directives is append-only');
END;

-- External admission evidence breaks the directive/event-head digest cycle.
-- The directive embeds the predecessor floor; the typed receipt proves the
-- adjacent preparation/advancement and final directive-admission events.
CREATE TABLE IF NOT EXISTS sector14_durable_slot_directive_admission_receipts (
  receipt_digest TEXT PRIMARY KEY CHECK (length(receipt_digest) = 64 AND receipt_digest NOT GLOB '*[^0-9a-f]*'),
  directive_digest TEXT NOT NULL UNIQUE REFERENCES sector14_durable_slot_directives(directive_digest),
  predecessor_aen_event_head_sequence TEXT NOT NULL CHECK (predecessor_aen_event_head_sequence GLOB '[0-9]*' AND predecessor_aen_event_head_sequence NOT GLOB '*[^0-9]*' AND (predecessor_aen_event_head_sequence = '0' OR predecessor_aen_event_head_sequence NOT GLOB '0*') AND (length(predecessor_aen_event_head_sequence) < 19 OR (length(predecessor_aen_event_head_sequence) = 19 AND predecessor_aen_event_head_sequence <= '9223372036854775806'))),
  predecessor_aen_event_head_digest TEXT NOT NULL CHECK (length(predecessor_aen_event_head_digest) = 64 AND predecessor_aen_event_head_digest NOT GLOB '*[^0-9a-f]*'),
  advancement_event_id TEXT NOT NULL UNIQUE REFERENCES ledger_events(event_id),
  advancement_event_sequence TEXT NOT NULL CHECK (advancement_event_sequence GLOB '[0-9]*' AND advancement_event_sequence NOT GLOB '*[^0-9]*' AND advancement_event_sequence NOT GLOB '0*'),
  advancement_event_hash TEXT NOT NULL UNIQUE CHECK (length(advancement_event_hash) = 64 AND advancement_event_hash NOT GLOB '*[^0-9a-f]*'),
  admission_event_id TEXT NOT NULL UNIQUE REFERENCES ledger_events(event_id),
  admission_event_sequence TEXT NOT NULL CHECK (admission_event_sequence GLOB '[0-9]*' AND admission_event_sequence NOT GLOB '*[^0-9]*' AND admission_event_sequence NOT GLOB '0*'),
  admission_event_hash TEXT NOT NULL UNIQUE CHECK (length(admission_event_hash) = 64 AND admission_event_hash NOT GLOB '*[^0-9a-f]*'),
  post_admission_aen_event_head_sequence TEXT NOT NULL CHECK (post_admission_aen_event_head_sequence GLOB '[0-9]*' AND post_admission_aen_event_head_sequence NOT GLOB '*[^0-9]*' AND post_admission_aen_event_head_sequence NOT GLOB '0*'),
  post_admission_aen_event_head_digest TEXT NOT NULL CHECK (length(post_admission_aen_event_head_digest) = 64 AND post_admission_aen_event_head_digest NOT GLOB '*[^0-9a-f]*'),
  g0_writer_binding_digest TEXT NOT NULL CHECK (length(g0_writer_binding_digest) = 64 AND g0_writer_binding_digest NOT GLOB '*[^0-9a-f]*'),
  receipt_json TEXT NOT NULL CHECK (json_valid(receipt_json)),
  created_at TEXT NOT NULL
);

CREATE TRIGGER IF NOT EXISTS sector14_durable_slot_directive_admission_exact
BEFORE INSERT ON sector14_durable_slot_directive_admission_receipts
WHEN (SELECT count(*) FROM json_each(NEW.receipt_json)) <> 15
OR json_extract(NEW.receipt_json, '$.schema') IS NOT 'agng.sector14.durable-slot-directive-admission-receipt.v1'
OR json_extract(NEW.receipt_json, '$.protocol') IS NOT 'AGNG-SECTOR14-DURABLE-SLOT-DIRECTIVE-ADMISSION/1.0'
OR json_extract(NEW.receipt_json, '$.state') IS NOT 'DURABLE_SLOT_DIRECTIVE_ADMITTED_CURRENT'
OR json_extract(NEW.receipt_json, '$.directive_digest') IS NOT NEW.directive_digest
OR json_extract(NEW.receipt_json, '$.predecessor_aen_event_head_sequence') IS NOT NEW.predecessor_aen_event_head_sequence
OR json_extract(NEW.receipt_json, '$.predecessor_aen_event_head_digest') IS NOT NEW.predecessor_aen_event_head_digest
OR json_extract(NEW.receipt_json, '$.advancement_event_id') IS NOT NEW.advancement_event_id
OR json_extract(NEW.receipt_json, '$.advancement_event_sequence') IS NOT NEW.advancement_event_sequence
OR json_extract(NEW.receipt_json, '$.advancement_event_hash') IS NOT NEW.advancement_event_hash
OR json_extract(NEW.receipt_json, '$.admission_event_id') IS NOT NEW.admission_event_id
OR json_extract(NEW.receipt_json, '$.admission_event_sequence') IS NOT NEW.admission_event_sequence
OR json_extract(NEW.receipt_json, '$.admission_event_hash') IS NOT NEW.admission_event_hash
OR json_extract(NEW.receipt_json, '$.post_admission_aen_event_head_sequence') IS NOT NEW.post_admission_aen_event_head_sequence
OR json_extract(NEW.receipt_json, '$.post_admission_aen_event_head_digest') IS NOT NEW.post_admission_aen_event_head_digest
OR json_extract(NEW.receipt_json, '$.g0_writer_binding_digest') IS NOT NEW.g0_writer_binding_digest
OR NOT EXISTS (
  SELECT 1
  FROM sector14_durable_slot_directives AS directive
  JOIN ledger_events AS advancement ON advancement.event_id = NEW.advancement_event_id
  JOIN ledger_events AS admission ON admission.event_id = NEW.admission_event_id
  WHERE directive.directive_digest = NEW.directive_digest
    AND directive.aen_event_head_sequence = NEW.predecessor_aen_event_head_sequence
    AND directive.aen_event_head_digest = NEW.predecessor_aen_event_head_digest
    AND directive.g0_writer_binding_digest = NEW.g0_writer_binding_digest
    AND advancement.event_hash = NEW.advancement_event_hash
    AND CAST(advancement.seq AS TEXT) = NEW.advancement_event_sequence
    AND advancement.seq = CAST(NEW.predecessor_aen_event_head_sequence AS INTEGER) + 1
    AND advancement.previous_hash = NEW.predecessor_aen_event_head_digest
    AND advancement.actor = 'MINI/G0'
    AND advancement.event_type IN ('SECTOR14_DURABLE_SLOT_DIRECTIVE_PREPARED', 'SECTOR14_SLOT_DIRECTIVE_ADVANCED')
    AND advancement.subject_type IN ('SECTOR14_DURABLE_SLOT_DIRECTIVE', 'SECTOR14_SLOT_DIRECTIVE_ADVANCEMENT')
    AND (
      (advancement.event_type = 'SECTOR14_DURABLE_SLOT_DIRECTIVE_PREPARED'
       AND advancement.subject_id = directive.directive_digest
       AND advancement.payload_digest = directive.directive_digest)
      OR (advancement.event_type = 'SECTOR14_SLOT_DIRECTIVE_ADVANCED'
       AND EXISTS (
         SELECT 1 FROM sector14_slot_directive_advancements AS advance_row
         WHERE advance_row.ledger_event_id = advancement.event_id
           AND advance_row.successor_slot_directive_digest = directive.directive_digest
       ))
    )
    AND admission.event_hash = NEW.admission_event_hash
    AND CAST(admission.seq AS TEXT) = NEW.admission_event_sequence
    AND admission.seq = advancement.seq + 1
    AND admission.previous_hash = advancement.event_hash
    AND admission.actor = 'MINI/G0'
    AND admission.event_type = 'SECTOR14_DURABLE_SLOT_DIRECTIVE_ADMITTED'
    AND admission.subject_type = 'SECTOR14_DURABLE_SLOT_DIRECTIVE'
    AND admission.subject_id = directive.directive_digest
    AND admission.payload_digest = directive.directive_digest
    AND directive.ledger_event_id = admission.event_id
    AND directive.ledger_event_hash = admission.event_hash
    AND NEW.post_admission_aen_event_head_sequence = NEW.admission_event_sequence
    AND NEW.post_admission_aen_event_head_digest = NEW.admission_event_hash
    AND admission.seq = (SELECT max(seq) FROM ledger_events)
    AND NOT EXISTS (
      SELECT 1 FROM sector14_slot_directive_advancements AS consumed
      WHERE consumed.consumed_slot_directive_digest = directive.directive_digest
    )
)
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_DURABLE_SLOT_DIRECTIVE_ADMISSION_EXACT_REQUIRED');
END;

CREATE TRIGGER IF NOT EXISTS sector14_durable_slot_directive_admissions_no_update
BEFORE UPDATE ON sector14_durable_slot_directive_admission_receipts BEGIN
  SELECT RAISE(ABORT, 'sector14_durable_slot_directive_admission_receipts is append-only');
END;
CREATE TRIGGER IF NOT EXISTS sector14_durable_slot_directive_admissions_no_delete
BEFORE DELETE ON sector14_durable_slot_directive_admission_receipts BEGIN
  SELECT RAISE(ABORT, 'sector14_durable_slot_directive_admission_receipts is append-only');
END;

-- A measured Sector12.5 adapter validates the complete adopted predecessor
-- anchor before it can be adopted.  SQLite is the exact projection/event
-- boundary; cryptographic verification remains in the measured adapter.
CREATE TABLE IF NOT EXISTS sector14_predecessor_anchor_validation_admissions (
  validation_admission_digest TEXT PRIMARY KEY CHECK (length(validation_admission_digest) = 64 AND validation_admission_digest NOT GLOB '*[^0-9a-f]*'),
  anchor_digest TEXT NOT NULL UNIQUE CHECK (length(anchor_digest) = 64 AND anchor_digest NOT GLOB '*[^0-9a-f]*'),
  binding_id TEXT NOT NULL UNIQUE REFERENCES sector14_host_bindings(binding_id),
  host_binding_digest TEXT NOT NULL CHECK (length(host_binding_digest) = 64 AND host_binding_digest NOT GLOB '*[^0-9a-f]*'),
  enforcement_admission_record_digest TEXT NOT NULL UNIQUE REFERENCES sector14_enforcement_admissions(enforcement_admission_digest),
  chain_id TEXT NOT NULL,
  trusted_height TEXT NOT NULL CHECK (trusted_height GLOB '[0-9]*' AND trusted_height NOT GLOB '*[^0-9]*' AND trusted_height NOT GLOB '0*'),
  trusted_header_hash TEXT NOT NULL CHECK (length(trusted_header_hash) = 64 AND trusted_header_hash NOT GLOB '*[^0-9a-f]*'),
  trusted_validator_set_hash TEXT NOT NULL CHECK (length(trusted_validator_set_hash) = 64 AND trusted_validator_set_hash NOT GLOB '*[^0-9a-f]*'),
  trusted_app_hash TEXT NOT NULL CHECK (length(trusted_app_hash) = 64 AND trusted_app_hash NOT GLOB '*[^0-9a-f]*'),
  light_client_configuration_digest TEXT NOT NULL CHECK (length(light_client_configuration_digest) = 64 AND light_client_configuration_digest NOT GLOB '*[^0-9a-f]*'),
  sector12_5_binding_digest TEXT NOT NULL CHECK (length(sector12_5_binding_digest) = 64 AND sector12_5_binding_digest NOT GLOB '*[^0-9a-f]*'),
  finality_adapter_executable_digest TEXT NOT NULL CHECK (length(finality_adapter_executable_digest) = 64 AND finality_adapter_executable_digest NOT GLOB '*[^0-9a-f]*'),
  finality_adapter_configuration_digest TEXT NOT NULL CHECK (length(finality_adapter_configuration_digest) = 64 AND finality_adapter_configuration_digest NOT GLOB '*[^0-9a-f]*'),
  verification_key_fingerprint TEXT NOT NULL CHECK (length(verification_key_fingerprint) = 64 AND verification_key_fingerprint NOT GLOB '*[^0-9a-f]*'),
  state TEXT NOT NULL CHECK (state = 'ADOPTED_PREDECESSOR_ANCHOR_CRYPTOGRAPHICALLY_VALIDATED'),
  ledger_event_id TEXT NOT NULL UNIQUE REFERENCES ledger_events(event_id),
  ledger_event_hash TEXT NOT NULL UNIQUE CHECK (length(ledger_event_hash) = 64 AND ledger_event_hash NOT GLOB '*[^0-9a-f]*'),
  validation_json TEXT NOT NULL CHECK (json_valid(validation_json)),
  created_at TEXT NOT NULL
);

CREATE TRIGGER IF NOT EXISTS sector14_predecessor_anchor_validation_exact
BEFORE INSERT ON sector14_predecessor_anchor_validation_admissions
WHEN (SELECT count(*) FROM json_each(NEW.validation_json)) <> 15
OR json_extract(NEW.validation_json, '$.schema') IS NOT 'agng.sector14.predecessor-anchor-validation-admission.v1'
OR json_extract(NEW.validation_json, '$.state') IS NOT NEW.state
OR json_extract(NEW.validation_json, '$.anchor_digest') IS NOT NEW.anchor_digest
OR json_extract(NEW.validation_json, '$.host_binding_digest') IS NOT NEW.host_binding_digest
OR json_extract(NEW.validation_json, '$.enforcement_admission_record_digest') IS NOT NEW.enforcement_admission_record_digest
OR json_extract(NEW.validation_json, '$.chain_id') IS NOT NEW.chain_id
OR json_extract(NEW.validation_json, '$.trusted_height') IS NOT NEW.trusted_height
OR json_extract(NEW.validation_json, '$.trusted_header_hash') IS NOT NEW.trusted_header_hash
OR json_extract(NEW.validation_json, '$.trusted_validator_set_hash') IS NOT NEW.trusted_validator_set_hash
OR json_extract(NEW.validation_json, '$.trusted_app_hash') IS NOT NEW.trusted_app_hash
OR json_extract(NEW.validation_json, '$.light_client_configuration_digest') IS NOT NEW.light_client_configuration_digest
OR json_extract(NEW.validation_json, '$.sector12_5_binding_digest') IS NOT NEW.sector12_5_binding_digest
OR json_extract(NEW.validation_json, '$.finality_adapter_executable_digest') IS NOT NEW.finality_adapter_executable_digest
OR json_extract(NEW.validation_json, '$.finality_adapter_configuration_digest') IS NOT NEW.finality_adapter_configuration_digest
OR json_extract(NEW.validation_json, '$.verification_key_fingerprint') IS NOT NEW.verification_key_fingerprint
OR NOT EXISTS (
  SELECT 1
  FROM sector14_host_bindings AS binding
  JOIN sector14_enforcement_admissions AS enforcement
    ON enforcement.enforcement_admission_digest = NEW.enforcement_admission_record_digest
  WHERE binding.binding_id = NEW.binding_id
    AND binding.binding_digest = NEW.host_binding_digest
    AND enforcement.binding_id = binding.binding_id
    AND json_extract(binding.binding_json, '$.chain.chain_id') = NEW.chain_id
    AND json_extract(binding.binding_json, '$.chain.trusted_height') = NEW.trusted_height
    AND json_extract(binding.binding_json, '$.chain.trusted_header_hash') = NEW.trusted_header_hash
    AND json_extract(binding.binding_json, '$.chain.trusted_validator_set_hash') = NEW.trusted_validator_set_hash
    AND json_extract(binding.binding_json, '$.chain.trusted_app_hash') = NEW.trusted_app_hash
    AND json_extract(binding.binding_json, '$.chain.light_client_configuration_digest_sha256') = NEW.light_client_configuration_digest
    AND json_extract(binding.binding_json, '$.chain.sector12_5_binding_digest_sha256') = NEW.sector12_5_binding_digest
    AND json_extract(binding.binding_json, '$.chain.sector12_5_finality_adapter_executable_digest_sha256') = NEW.finality_adapter_executable_digest
    AND json_extract(binding.binding_json, '$.chain.sector12_5_finality_adapter_configuration_digest_sha256') = NEW.finality_adapter_configuration_digest
    AND json_extract(binding.binding_json, '$.chain.finality_receipt_verification_key_fingerprint_sha256') = NEW.verification_key_fingerprint
)
OR NOT EXISTS (
  SELECT 1 FROM ledger_events AS event
  WHERE event.event_id = NEW.ledger_event_id
    AND event.event_hash = NEW.ledger_event_hash
    AND event.actor = 'MINI/G0'
    AND event.event_type = 'SECTOR14_PREDECESSOR_FINALITY_ANCHOR_VALIDATED'
    AND event.subject_type = 'SECTOR14_PREDECESSOR_FINALITY_ANCHOR'
    AND event.subject_id = NEW.anchor_digest
    AND event.payload_digest = NEW.validation_admission_digest
)
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_PREDECESSOR_ANCHOR_VALIDATION_ADMISSION_REQUIRED');
END;

CREATE TRIGGER IF NOT EXISTS sector14_predecessor_anchor_validation_no_update BEFORE UPDATE ON sector14_predecessor_anchor_validation_admissions BEGIN SELECT RAISE(ABORT, 'sector14_predecessor_anchor_validation_admissions is append-only'); END;
CREATE TRIGGER IF NOT EXISTS sector14_predecessor_anchor_validation_no_delete BEFORE DELETE ON sector14_predecessor_anchor_validation_admissions BEGIN SELECT RAISE(ABORT, 'sector14_predecessor_anchor_validation_admissions is append-only'); END;

CREATE TABLE IF NOT EXISTS sector14_predecessor_anchor_adoptions (
  adoption_digest TEXT PRIMARY KEY CHECK (length(adoption_digest) = 64 AND adoption_digest NOT GLOB '*[^0-9a-f]*'),
  anchor_digest TEXT NOT NULL UNIQUE CHECK (length(anchor_digest) = 64 AND anchor_digest NOT GLOB '*[^0-9a-f]*'),
  validation_admission_digest TEXT NOT NULL UNIQUE REFERENCES sector14_predecessor_anchor_validation_admissions(validation_admission_digest),
  binding_id TEXT NOT NULL UNIQUE REFERENCES sector14_host_bindings(binding_id),
  host_binding_digest TEXT NOT NULL CHECK (length(host_binding_digest) = 64 AND host_binding_digest NOT GLOB '*[^0-9a-f]*'),
  enforcement_admission_record_digest TEXT NOT NULL UNIQUE REFERENCES sector14_enforcement_admissions(enforcement_admission_digest),
  ledger_event_id TEXT NOT NULL UNIQUE REFERENCES ledger_events(event_id),
  ledger_event_hash TEXT NOT NULL UNIQUE CHECK (length(ledger_event_hash) = 64 AND ledger_event_hash NOT GLOB '*[^0-9a-f]*'),
  adoption_json TEXT NOT NULL CHECK (json_valid(adoption_json)),
  created_at TEXT NOT NULL
);

CREATE TRIGGER IF NOT EXISTS sector14_predecessor_anchor_adoption_exact
BEFORE INSERT ON sector14_predecessor_anchor_adoptions
WHEN (SELECT count(*) FROM json_each(NEW.adoption_json)) <> 7
OR json_extract(NEW.adoption_json, '$.schema') IS NOT 'agng.sector14.predecessor-anchor-adoption.v1'
OR json_extract(NEW.adoption_json, '$.state') IS NOT 'ADOPTED_PREDECESSOR_ANCHOR_CURRENT'
OR json_extract(NEW.adoption_json, '$.anchor_digest') IS NOT NEW.anchor_digest
OR json_extract(NEW.adoption_json, '$.validation_admission_digest') IS NOT NEW.validation_admission_digest
OR json_extract(NEW.adoption_json, '$.binding_id') IS NOT NEW.binding_id
OR json_extract(NEW.adoption_json, '$.host_binding_digest') IS NOT NEW.host_binding_digest
OR json_extract(NEW.adoption_json, '$.enforcement_admission_record_digest') IS NOT NEW.enforcement_admission_record_digest
OR NOT EXISTS (
  SELECT 1
  FROM sector14_predecessor_anchor_validation_admissions AS validation
  JOIN sector14_host_bindings AS binding ON binding.binding_id = NEW.binding_id
  WHERE validation.validation_admission_digest = NEW.validation_admission_digest
    AND validation.anchor_digest = NEW.anchor_digest
    AND validation.binding_id = binding.binding_id
    AND validation.host_binding_digest = NEW.host_binding_digest
    AND validation.enforcement_admission_record_digest = NEW.enforcement_admission_record_digest
    AND binding.binding_digest = NEW.host_binding_digest
    AND binding.state = 'CURRENT'
)
OR NOT EXISTS (
  SELECT 1 FROM ledger_events AS event
  WHERE event.event_id = NEW.ledger_event_id
    AND event.event_hash = NEW.ledger_event_hash
    AND event.actor = 'MINI/G0'
    AND event.event_type = 'SECTOR14_PREDECESSOR_FINALITY_ANCHOR_ADOPTED'
    AND event.subject_type = 'SECTOR14_PREDECESSOR_FINALITY_ANCHOR'
    AND event.subject_id = NEW.anchor_digest
    AND event.payload_digest = NEW.adoption_digest
)
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_PREDECESSOR_ANCHOR_ADOPTION_REQUIRED');
END;

CREATE TRIGGER IF NOT EXISTS sector14_predecessor_anchor_adoptions_no_update BEFORE UPDATE ON sector14_predecessor_anchor_adoptions BEGIN SELECT RAISE(ABORT, 'sector14_predecessor_anchor_adoptions is append-only'); END;
CREATE TRIGGER IF NOT EXISTS sector14_predecessor_anchor_adoptions_no_delete BEFORE DELETE ON sector14_predecessor_anchor_adoptions BEGIN SELECT RAISE(ABORT, 'sector14_predecessor_anchor_adoptions is append-only'); END;

-- Bootstrap slots (including failed/red slots before the first eligible
-- Sector14 finality) use the adopted measured predecessor anchor. Once any
-- eligible Sector14 validation exists for the current binding, this arm is
-- permanently unavailable.
CREATE TABLE IF NOT EXISTS sector14_adopted_predecessor_finality_anchors (
  anchor_digest TEXT PRIMARY KEY CHECK (length(anchor_digest) = 64),
  binding_id TEXT NOT NULL UNIQUE REFERENCES sector14_host_bindings(binding_id),
  host_binding_digest TEXT NOT NULL CHECK (length(host_binding_digest) = 64),
  enforcement_admission_record_digest TEXT NOT NULL UNIQUE REFERENCES sector14_enforcement_admissions(enforcement_admission_digest),
  chain_id TEXT NOT NULL,
  trusted_height TEXT NOT NULL,
  trusted_header_hash TEXT NOT NULL CHECK (length(trusted_header_hash) = 64),
  trusted_validator_set_hash TEXT NOT NULL CHECK (length(trusted_validator_set_hash) = 64),
  trusted_app_hash TEXT NOT NULL CHECK (length(trusted_app_hash) = 64),
  light_client_configuration_digest TEXT NOT NULL CHECK (length(light_client_configuration_digest) = 64),
  sector12_5_binding_digest TEXT NOT NULL CHECK (length(sector12_5_binding_digest) = 64),
  finality_adapter_executable_digest TEXT NOT NULL CHECK (length(finality_adapter_executable_digest) = 64),
  finality_adapter_configuration_digest TEXT NOT NULL CHECK (length(finality_adapter_configuration_digest) = 64),
  verification_key_fingerprint TEXT NOT NULL CHECK (length(verification_key_fingerprint) = 64),
  predecessor_anchor_validation_admission_digest TEXT NOT NULL UNIQUE CHECK (length(predecessor_anchor_validation_admission_digest) = 64),
  predecessor_anchor_adoption_event_digest TEXT NOT NULL UNIQUE CHECK (length(predecessor_anchor_adoption_event_digest) = 64),
  ledger_event_id TEXT NOT NULL UNIQUE REFERENCES ledger_events(event_id),
  ledger_event_hash TEXT NOT NULL UNIQUE CHECK (length(ledger_event_hash) = 64),
  anchor_json TEXT NOT NULL CHECK (json_valid(anchor_json)),
  created_at TEXT NOT NULL
);

CREATE TRIGGER IF NOT EXISTS sector14_adopted_predecessor_finality_anchor_exact
BEFORE INSERT ON sector14_adopted_predecessor_finality_anchors
WHEN (SELECT count(*) FROM json_each(NEW.anchor_json)) <> 13
OR json_extract(NEW.anchor_json, '$.schema') IS NOT 'agng.sector14.adopted-predecessor-finality-anchor.v1'
OR json_extract(NEW.anchor_json, '$.host_binding_digest') IS NOT NEW.host_binding_digest
OR json_extract(NEW.anchor_json, '$.enforcement_admission_record_digest') IS NOT NEW.enforcement_admission_record_digest
OR json_extract(NEW.anchor_json, '$.chain_id') IS NOT NEW.chain_id
OR json_extract(NEW.anchor_json, '$.trusted_height') IS NOT NEW.trusted_height
OR json_extract(NEW.anchor_json, '$.trusted_header_hash') IS NOT NEW.trusted_header_hash
OR json_extract(NEW.anchor_json, '$.trusted_validator_set_hash') IS NOT NEW.trusted_validator_set_hash
OR json_extract(NEW.anchor_json, '$.trusted_app_hash') IS NOT NEW.trusted_app_hash
OR json_extract(NEW.anchor_json, '$.light_client_configuration_digest') IS NOT NEW.light_client_configuration_digest
OR json_extract(NEW.anchor_json, '$.sector12_5_binding_digest') IS NOT NEW.sector12_5_binding_digest
OR json_extract(NEW.anchor_json, '$.sector12_5_finality_adapter_executable_digest') IS NOT NEW.finality_adapter_executable_digest
OR json_extract(NEW.anchor_json, '$.sector12_5_finality_adapter_configuration_digest') IS NOT NEW.finality_adapter_configuration_digest
OR json_extract(NEW.anchor_json, '$.finality_receipt_verification_key_fingerprint') IS NOT NEW.verification_key_fingerprint
OR NOT EXISTS (
  SELECT 1
  FROM sector14_host_bindings AS binding
  JOIN sector14_enforcement_admissions AS enforcement
    ON enforcement.enforcement_admission_digest = NEW.enforcement_admission_record_digest
  JOIN sector14_predecessor_anchor_validation_admissions AS validation
    ON validation.validation_admission_digest = NEW.predecessor_anchor_validation_admission_digest
  JOIN sector14_predecessor_anchor_adoptions AS adoption
    ON adoption.adoption_digest = NEW.predecessor_anchor_adoption_event_digest
  WHERE binding.binding_id = NEW.binding_id
    AND binding.binding_digest = NEW.host_binding_digest
    AND enforcement.binding_id = binding.binding_id
    AND validation.anchor_digest = NEW.anchor_digest
    AND validation.binding_id = binding.binding_id
    AND validation.host_binding_digest = binding.binding_digest
    AND validation.enforcement_admission_record_digest = enforcement.enforcement_admission_digest
    AND validation.chain_id = NEW.chain_id
    AND validation.trusted_height = NEW.trusted_height
    AND validation.trusted_header_hash = NEW.trusted_header_hash
    AND validation.trusted_validator_set_hash = NEW.trusted_validator_set_hash
    AND validation.trusted_app_hash = NEW.trusted_app_hash
    AND validation.light_client_configuration_digest = NEW.light_client_configuration_digest
    AND validation.sector12_5_binding_digest = NEW.sector12_5_binding_digest
    AND validation.finality_adapter_executable_digest = NEW.finality_adapter_executable_digest
    AND validation.finality_adapter_configuration_digest = NEW.finality_adapter_configuration_digest
    AND validation.verification_key_fingerprint = NEW.verification_key_fingerprint
    AND validation.state = 'ADOPTED_PREDECESSOR_ANCHOR_CRYPTOGRAPHICALLY_VALIDATED'
    AND adoption.anchor_digest = NEW.anchor_digest
    AND adoption.validation_admission_digest = validation.validation_admission_digest
    AND adoption.binding_id = binding.binding_id
    AND adoption.host_binding_digest = binding.binding_digest
    AND adoption.enforcement_admission_record_digest = enforcement.enforcement_admission_digest
    AND json_extract(binding.binding_json, '$.chain.chain_id') = NEW.chain_id
    AND json_extract(binding.binding_json, '$.chain.trusted_height') = NEW.trusted_height
    AND json_extract(binding.binding_json, '$.chain.trusted_header_hash') = NEW.trusted_header_hash
    AND json_extract(binding.binding_json, '$.chain.trusted_validator_set_hash') = NEW.trusted_validator_set_hash
    AND json_extract(binding.binding_json, '$.chain.trusted_app_hash') = NEW.trusted_app_hash
    AND json_extract(binding.binding_json, '$.chain.light_client_configuration_digest_sha256') = NEW.light_client_configuration_digest
    AND json_extract(binding.binding_json, '$.chain.sector12_5_binding_digest_sha256') = NEW.sector12_5_binding_digest
    AND json_extract(binding.binding_json, '$.chain.sector12_5_finality_adapter_executable_digest_sha256') = NEW.finality_adapter_executable_digest
    AND json_extract(binding.binding_json, '$.chain.sector12_5_finality_adapter_configuration_digest_sha256') = NEW.finality_adapter_configuration_digest
    AND json_extract(binding.binding_json, '$.chain.finality_receipt_verification_key_fingerprint_sha256') = NEW.verification_key_fingerprint
)
OR NOT EXISTS (
  SELECT 1
  FROM sector14_predecessor_anchor_adoptions AS adoption
  WHERE adoption.adoption_digest = NEW.predecessor_anchor_adoption_event_digest
    AND adoption.ledger_event_id = NEW.ledger_event_id
    AND adoption.ledger_event_hash = NEW.ledger_event_hash
)
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_ADOPTED_PREDECESSOR_FINALITY_ANCHOR_REQUIRED');
END;

CREATE TRIGGER IF NOT EXISTS sector14_adopted_predecessor_finality_anchors_no_update BEFORE UPDATE ON sector14_adopted_predecessor_finality_anchors BEGIN SELECT RAISE(ABORT, 'sector14_adopted_predecessor_finality_anchors is append-only'); END;
CREATE TRIGGER IF NOT EXISTS sector14_adopted_predecessor_finality_anchors_no_delete BEFORE DELETE ON sector14_adopted_predecessor_finality_anchors BEGIN SELECT RAISE(ABORT, 'sector14_adopted_predecessor_finality_anchors is append-only'); END;

-- The ancestry admission is the measured light-client boundary for one due
-- directive.  It either proves exact equality with the adopted bootstrap
-- anchor, or proves an authenticated extension to the canonical latest
-- Sector14 validation selected by G0 ledger order.
CREATE TABLE IF NOT EXISTS sector14_finality_ancestry_validation_admissions (
  validation_admission_digest TEXT PRIMARY KEY CHECK (length(validation_admission_digest) = 64 AND validation_admission_digest NOT GLOB '*[^0-9a-f]*'),
  directive_digest TEXT NOT NULL UNIQUE REFERENCES sector14_durable_slot_directives(directive_digest),
  binding_id TEXT NOT NULL REFERENCES sector14_host_bindings(binding_id),
  source_kind TEXT NOT NULL CHECK (source_kind IN ('ADOPTED_ANCHOR_BOOTSTRAP','SECTOR14_VALIDATED_FINALITY')),
  source_digest TEXT NOT NULL CHECK (length(source_digest) = 64 AND source_digest NOT GLOB '*[^0-9a-f]*'),
  floor_chain_id TEXT NOT NULL,
  floor_height TEXT NOT NULL CHECK (floor_height GLOB '[0-9]*' AND floor_height NOT GLOB '*[^0-9]*'),
  floor_block_hash TEXT NOT NULL CHECK (length(floor_block_hash) = 64 AND floor_block_hash NOT GLOB '*[^0-9a-f]*'),
  selected_chain_id TEXT NOT NULL,
  selected_height TEXT NOT NULL CHECK (selected_height GLOB '[0-9]*' AND selected_height NOT GLOB '*[^0-9]*'),
  selected_block_hash TEXT NOT NULL CHECK (length(selected_block_hash) = 64 AND selected_block_hash NOT GLOB '*[^0-9a-f]*'),
  sector12_5_binding_digest TEXT NOT NULL CHECK (length(sector12_5_binding_digest) = 64 AND sector12_5_binding_digest NOT GLOB '*[^0-9a-f]*'),
  finality_adapter_executable_digest TEXT NOT NULL CHECK (length(finality_adapter_executable_digest) = 64 AND finality_adapter_executable_digest NOT GLOB '*[^0-9a-f]*'),
  state TEXT NOT NULL CHECK (state = 'FINALITY_ANCESTRY_VALIDATED'),
  ledger_event_id TEXT NOT NULL UNIQUE REFERENCES ledger_events(event_id),
  ledger_event_hash TEXT NOT NULL UNIQUE CHECK (length(ledger_event_hash) = 64 AND ledger_event_hash NOT GLOB '*[^0-9a-f]*'),
  admission_json TEXT NOT NULL CHECK (json_valid(admission_json)),
  created_at TEXT NOT NULL,
  UNIQUE (directive_digest, source_kind, source_digest)
);

CREATE TRIGGER IF NOT EXISTS sector14_finality_ancestry_validation_exact
BEFORE INSERT ON sector14_finality_ancestry_validation_admissions
WHEN (SELECT count(*) FROM json_each(NEW.admission_json)) <> 14
OR json_extract(NEW.admission_json, '$.schema') IS NOT 'agng.sector14.finality-ancestry-validation-admission.v1'
OR json_extract(NEW.admission_json, '$.state') IS NOT NEW.state
OR json_extract(NEW.admission_json, '$.directive_digest') IS NOT NEW.directive_digest
OR json_extract(NEW.admission_json, '$.binding_id') IS NOT NEW.binding_id
OR json_extract(NEW.admission_json, '$.source_kind') IS NOT NEW.source_kind
OR json_extract(NEW.admission_json, '$.source_digest') IS NOT NEW.source_digest
OR json_extract(NEW.admission_json, '$.floor_chain_id') IS NOT NEW.floor_chain_id
OR json_extract(NEW.admission_json, '$.floor_height') IS NOT NEW.floor_height
OR json_extract(NEW.admission_json, '$.floor_block_hash') IS NOT NEW.floor_block_hash
OR json_extract(NEW.admission_json, '$.selected_chain_id') IS NOT NEW.selected_chain_id
OR json_extract(NEW.admission_json, '$.selected_height') IS NOT NEW.selected_height
OR json_extract(NEW.admission_json, '$.selected_block_hash') IS NOT NEW.selected_block_hash
OR json_extract(NEW.admission_json, '$.sector12_5_binding_digest') IS NOT NEW.sector12_5_binding_digest
OR json_extract(NEW.admission_json, '$.finality_adapter_executable_digest') IS NOT NEW.finality_adapter_executable_digest
OR NEW.selected_chain_id <> NEW.floor_chain_id
OR (length(NEW.selected_height) < length(NEW.floor_height)
    OR (length(NEW.selected_height) = length(NEW.floor_height) AND NEW.selected_height < NEW.floor_height))
OR (NEW.selected_height = NEW.floor_height AND NEW.selected_block_hash <> NEW.floor_block_hash)
OR NOT EXISTS (
  SELECT 1
  FROM sector14_durable_slot_directives AS directive
  JOIN sector14_host_bindings AS binding ON binding.binding_id = NEW.binding_id
  WHERE directive.directive_digest = NEW.directive_digest
    AND directive.binding_id = binding.binding_id
    AND binding.state = 'CURRENT'
    AND directive.chain_id = NEW.floor_chain_id
    AND directive.finalized_height = NEW.floor_height
    AND directive.finalized_block_hash = NEW.floor_block_hash
    AND directive.host_binding_digest = binding.binding_digest
    AND json_extract(binding.binding_json, '$.chain.sector12_5_binding_digest_sha256') = NEW.sector12_5_binding_digest
    AND json_extract(binding.binding_json, '$.chain.sector12_5_finality_adapter_executable_digest_sha256') = NEW.finality_adapter_executable_digest
)
OR (
  NEW.source_kind = 'ADOPTED_ANCHOR_BOOTSTRAP'
  AND NOT EXISTS (
    SELECT 1
    FROM sector14_adopted_predecessor_finality_anchors AS anchor
    WHERE anchor.anchor_digest = NEW.source_digest
      AND anchor.binding_id = NEW.binding_id
      AND anchor.chain_id = NEW.selected_chain_id
      AND anchor.trusted_height = NEW.selected_height
      AND anchor.trusted_header_hash = NEW.selected_block_hash
      AND anchor.sector12_5_binding_digest = NEW.sector12_5_binding_digest
      AND NOT EXISTS (
        SELECT 1
        FROM sector14_finality_validation_admissions AS later_validation
        JOIN sector14_public_commitments AS later_commitment
          ON later_commitment.commitment_digest = later_validation.commitment_digest
        JOIN sector14_aggregate_admissions AS later_aggregate
          ON later_aggregate.aggregate_admission_digest = later_commitment.subject_digest
        WHERE later_aggregate.binding_id = NEW.binding_id
      )
  )
)
OR (
  NEW.source_kind = 'SECTOR14_VALIDATED_FINALITY'
  AND NOT EXISTS (
    SELECT 1
    FROM sector14_finality_validation_admissions AS validation
    JOIN sector14_chain_finality_receipts AS projection
      ON projection.receipt_digest = validation.finality_receipt_digest
    JOIN sector14_sector12_5_full_finality_receipts AS full
      ON full.receipt_digest = validation.full_sector12_5_receipt_digest
    JOIN sector14_public_commitments AS commitment
      ON commitment.commitment_digest = validation.commitment_digest
    JOIN sector14_aggregate_admissions AS aggregate
      ON aggregate.aggregate_admission_digest = commitment.subject_digest
    JOIN ledger_events AS selected_event ON selected_event.event_id = validation.ledger_event_id
    WHERE validation.validation_admission_digest = NEW.source_digest
      AND aggregate.binding_id = NEW.binding_id
      AND projection.chain_id = NEW.selected_chain_id
      AND projection.height = NEW.selected_height
      AND projection.block_hash = NEW.selected_block_hash
      AND projection.sector12_5_binding_digest = NEW.sector12_5_binding_digest
      AND full.verified_header_height = NEW.selected_height
      AND lower(full.verified_header_hash) = NEW.selected_block_hash
      AND (
        -- Reusing the exact current finality at an already-advanced directive
        -- floor is valid.  The receipt's original trusted header predates the
        -- floor, so requiring it to equal the floor would permanently stall
        -- recovery after a non-public RED slot.
        (NEW.selected_height = NEW.floor_height
         AND NEW.selected_block_hash = NEW.floor_block_hash)
        OR
        -- A genuine extension still has to prove that the raw Sector12.5
        -- receipt trusted precisely the directive's predecessor floor.
        (NEW.selected_height <> NEW.floor_height
         AND full.trusted_height = NEW.floor_height
         AND lower(full.trusted_hash) = NEW.floor_block_hash)
      )
      AND validation.finality_adapter_executable_digest = NEW.finality_adapter_executable_digest
      AND NOT EXISTS (
        SELECT 1
        FROM sector14_finality_validation_admissions AS later_validation
        JOIN sector14_public_commitments AS later_commitment
          ON later_commitment.commitment_digest = later_validation.commitment_digest
        JOIN sector14_aggregate_admissions AS later_aggregate
          ON later_aggregate.aggregate_admission_digest = later_commitment.subject_digest
        JOIN ledger_events AS later_event ON later_event.event_id = later_validation.ledger_event_id
        WHERE later_aggregate.binding_id = NEW.binding_id
          AND later_event.seq > selected_event.seq
      )
  )
)
OR NOT EXISTS (
  SELECT 1 FROM ledger_events AS event
  WHERE event.event_id = NEW.ledger_event_id
    AND event.event_hash = NEW.ledger_event_hash
    AND event.actor = 'MINI/G0'
    AND event.event_type = 'SECTOR14_FINALITY_ANCESTRY_VALIDATED'
    AND event.subject_type = 'SECTOR14_FINALITY_ANCESTRY_VALIDATION_ADMISSION'
    AND event.subject_id = NEW.validation_admission_digest
    AND event.payload_digest = NEW.validation_admission_digest
)
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_FINALITY_ANCESTRY_VALIDATION_REQUIRED');
END;

CREATE TRIGGER IF NOT EXISTS sector14_finality_ancestry_validation_no_update BEFORE UPDATE ON sector14_finality_ancestry_validation_admissions BEGIN SELECT RAISE(ABORT, 'sector14_finality_ancestry_validation_admissions is append-only'); END;
CREATE TRIGGER IF NOT EXISTS sector14_finality_ancestry_validation_no_delete BEFORE DELETE ON sector14_finality_ancestry_validation_admissions BEGIN SELECT RAISE(ABORT, 'sector14_finality_ancestry_validation_admissions is append-only'); END;

-- The due-time wrapper is the G0 current-selection receipt.  It is signed
-- while a BEGIN IMMEDIATE snapshot is held, and its admission event must be
-- the immediate successor of the exact AEN head embedded in the payload.
CREATE TABLE IF NOT EXISTS sector14_slot_execution_binding_receipts (
  receipt_digest TEXT PRIMARY KEY CHECK (length(receipt_digest) = 64 AND receipt_digest NOT GLOB '*[^0-9a-f]*'),
  directive_digest TEXT NOT NULL UNIQUE REFERENCES sector14_durable_slot_directives(directive_digest),
  directive_admission_receipt_digest TEXT NOT NULL UNIQUE REFERENCES sector14_durable_slot_directive_admission_receipts(receipt_digest),
  binding_id TEXT NOT NULL REFERENCES sector14_host_bindings(binding_id),
  host_binding_digest TEXT NOT NULL CHECK (length(host_binding_digest) = 64),
  runtime_binding_digest TEXT NOT NULL CHECK (length(runtime_binding_digest) = 64),
  policy_digest TEXT NOT NULL CHECK (length(policy_digest) = 64),
  g0_writer_binding_digest TEXT NOT NULL CHECK (length(g0_writer_binding_digest) = 64),
  cadence_boot_session_id TEXT NOT NULL,
  cadence_anchor_monotonic_ns TEXT NOT NULL CHECK (cadence_anchor_monotonic_ns GLOB '[0-9]*' AND cadence_anchor_monotonic_ns NOT GLOB '*[^0-9]*' AND (cadence_anchor_monotonic_ns = '0' OR cadence_anchor_monotonic_ns NOT GLOB '0*')),
  signer_key_fingerprint TEXT NOT NULL CHECK (length(signer_key_fingerprint) = 64),
  g0_receipt_signer_fingerprint TEXT NOT NULL CHECK (length(g0_receipt_signer_fingerprint) = 64 AND g0_receipt_signer_fingerprint NOT GLOB '*[^0-9a-f]*'),
  aen_epoch_id TEXT NOT NULL REFERENCES epochs(epoch_id),
  aen_fence TEXT NOT NULL CHECK (aen_fence GLOB '[0-9]*' AND aen_fence NOT GLOB '*[^0-9]*' AND (aen_fence = '0' OR aen_fence NOT GLOB '0*')),
  aen_event_head_sequence TEXT NOT NULL CHECK (aen_event_head_sequence GLOB '[0-9]*' AND aen_event_head_sequence NOT GLOB '*[^0-9]*' AND aen_event_head_sequence NOT GLOB '0*' AND (length(aen_event_head_sequence) < 19 OR (length(aen_event_head_sequence) = 19 AND aen_event_head_sequence <= '9223372036854775806'))),
  aen_event_head_digest TEXT NOT NULL CHECK (length(aen_event_head_digest) = 64),
  chain_id TEXT NOT NULL,
  finalized_height TEXT NOT NULL CHECK (finalized_height GLOB '[0-9]*' AND finalized_height NOT GLOB '*[^0-9]*' AND finalized_height NOT GLOB '0*'),
  finalized_block_hash TEXT NOT NULL CHECK (length(finalized_block_hash) = 64),
  sector12_5_binding_digest TEXT NOT NULL CHECK (length(sector12_5_binding_digest) = 64),
  finality_ancestry_validation_admission_digest TEXT NOT NULL UNIQUE REFERENCES sector14_finality_ancestry_validation_admissions(validation_admission_digest),
  finality_source_kind TEXT NOT NULL CHECK (finality_source_kind IN ('ADOPTED_ANCHOR_BOOTSTRAP','SECTOR14_VALIDATED_FINALITY')),
  adopted_predecessor_anchor_digest TEXT,
  predecessor_anchor_validation_admission_digest TEXT,
  predecessor_anchor_adoption_event_digest TEXT,
  aggregate_commitment_digest TEXT,
  finalized_aggregate_digest TEXT,
  finality_projection_digest TEXT,
  sector12_5_full_finality_receipt_digest TEXT,
  signed_validation_wrapper_digest TEXT,
  finality_validation_admission_digest TEXT,
  observed_boot_session_id TEXT NOT NULL,
  observed_monotonic_ns TEXT NOT NULL CHECK (observed_monotonic_ns GLOB '[0-9]*' AND observed_monotonic_ns NOT GLOB '*[^0-9]*' AND (observed_monotonic_ns = '0' OR observed_monotonic_ns NOT GLOB '0*')),
  observed_utc TEXT NOT NULL,
  authorization_status_receipt_digest TEXT NOT NULL REFERENCES sector14_authorization_status_receipts(receipt_digest),
  enforcement_admission_record_digest TEXT NOT NULL REFERENCES sector14_enforcement_admissions(enforcement_admission_digest),
  signed_payload_digest TEXT NOT NULL CHECK (length(signed_payload_digest) = 64),
  ledger_event_id TEXT NOT NULL UNIQUE REFERENCES ledger_events(event_id),
  ledger_event_hash TEXT NOT NULL UNIQUE CHECK (length(ledger_event_hash) = 64),
  receipt_json TEXT NOT NULL CHECK (json_valid(receipt_json)),
  created_at TEXT NOT NULL,
  CHECK (
    (finality_source_kind = 'ADOPTED_ANCHOR_BOOTSTRAP'
      AND adopted_predecessor_anchor_digest IS NOT NULL
      AND predecessor_anchor_validation_admission_digest IS NOT NULL
      AND predecessor_anchor_adoption_event_digest IS NOT NULL
      AND aggregate_commitment_digest IS NULL AND finalized_aggregate_digest IS NULL
      AND finality_projection_digest IS NULL AND sector12_5_full_finality_receipt_digest IS NULL
      AND signed_validation_wrapper_digest IS NULL AND finality_validation_admission_digest IS NULL)
    OR
    (finality_source_kind = 'SECTOR14_VALIDATED_FINALITY'
      AND adopted_predecessor_anchor_digest IS NULL
      AND predecessor_anchor_validation_admission_digest IS NULL
      AND predecessor_anchor_adoption_event_digest IS NULL
      AND aggregate_commitment_digest IS NOT NULL AND finalized_aggregate_digest IS NOT NULL
      AND finality_projection_digest IS NOT NULL AND sector12_5_full_finality_receipt_digest IS NOT NULL
      AND signed_validation_wrapper_digest IS NOT NULL AND finality_validation_admission_digest IS NOT NULL)
  )
);

CREATE TRIGGER IF NOT EXISTS sector14_slot_execution_binding_exact
BEFORE INSERT ON sector14_slot_execution_binding_receipts
WHEN (SELECT count(*) FROM json_each(NEW.receipt_json)) <> 4
OR json_extract(NEW.receipt_json, '$.schema') IS NOT 'agng.sector14.slot-execution-binding-receipt.v1'
OR (SELECT count(*) FROM json_each(json_extract(NEW.receipt_json, '$.payload'))) <> 26
OR json_extract(NEW.receipt_json, '$.payload.protocol') IS NOT 'AGNG-SECTOR14-SLOT-EXECUTION-BINDING/1.0'
OR json_extract(NEW.receipt_json, '$.payload.state') IS NOT 'SLOT_EXECUTION_BINDING_AUTHENTICATED_CURRENT'
OR json_extract(NEW.receipt_json, '$.payload.directive_digest') IS NOT NEW.directive_digest
OR json_extract(NEW.receipt_json, '$.payload.host_binding_digest') IS NOT NEW.host_binding_digest
OR json_extract(NEW.receipt_json, '$.payload.runtime_binding_digest') IS NOT NEW.runtime_binding_digest
OR json_extract(NEW.receipt_json, '$.payload.policy_digest') IS NOT NEW.policy_digest
OR json_extract(NEW.receipt_json, '$.payload.g0_writer_binding_digest') IS NOT NEW.g0_writer_binding_digest
OR json_extract(NEW.receipt_json, '$.payload.cadence_boot_session_id') IS NOT NEW.cadence_boot_session_id
OR json_extract(NEW.receipt_json, '$.payload.cadence_anchor_monotonic_ns') IS NOT NEW.cadence_anchor_monotonic_ns
OR json_extract(NEW.receipt_json, '$.payload.signer_key_fingerprint') IS NOT NEW.signer_key_fingerprint
OR json_extract(NEW.receipt_json, '$.payload.aen_epoch_id') IS NOT NEW.aen_epoch_id
OR json_extract(NEW.receipt_json, '$.payload.aen_fence') IS NOT NEW.aen_fence
OR json_extract(NEW.receipt_json, '$.payload.aen_event_head_sequence') IS NOT NEW.aen_event_head_sequence
OR json_extract(NEW.receipt_json, '$.payload.aen_event_head_digest') IS NOT NEW.aen_event_head_digest
OR json_extract(NEW.receipt_json, '$.payload.chain_id') IS NOT NEW.chain_id
OR json_extract(NEW.receipt_json, '$.payload.finalized_height') IS NOT NEW.finalized_height
OR json_extract(NEW.receipt_json, '$.payload.finalized_block_hash') IS NOT NEW.finalized_block_hash
OR json_extract(NEW.receipt_json, '$.payload.sector12_5_binding_digest') IS NOT NEW.sector12_5_binding_digest
OR json_extract(NEW.receipt_json, '$.payload.finality_ancestry_validation_admission_digest') IS NOT NEW.finality_ancestry_validation_admission_digest
OR json_extract(NEW.receipt_json, '$.payload.finality_provenance.kind') IS NOT NEW.finality_source_kind
OR json_extract(NEW.receipt_json, '$.payload.observed_boot_session_id') IS NOT NEW.observed_boot_session_id
OR json_extract(NEW.receipt_json, '$.payload.observed_monotonic_ns') IS NOT NEW.observed_monotonic_ns
OR json_extract(NEW.receipt_json, '$.payload.observed_utc') IS NOT NEW.observed_utc
OR json_extract(NEW.receipt_json, '$.payload.authorization_status_receipt_digest') IS NOT NEW.authorization_status_receipt_digest
OR json_extract(NEW.receipt_json, '$.payload.enforcement_admission_record_digest') IS NOT NEW.enforcement_admission_record_digest
OR (SELECT count(*) FROM json_each(json_extract(NEW.receipt_json, '$.signer'))) <> 3
OR json_extract(NEW.receipt_json, '$.signer.algorithm') IS NOT 'ED25519'
OR json_extract(NEW.receipt_json, '$.signer.public_key_fingerprint_sha256') IS NOT NEW.g0_receipt_signer_fingerprint
OR (SELECT count(*) FROM json_each(json_extract(NEW.receipt_json, '$.signature'))) <> 4
OR json_extract(NEW.receipt_json, '$.signature.state') IS NOT 'SIGNED'
OR json_extract(NEW.receipt_json, '$.signature.canonicalization') IS NOT 'AGNG_SORTED_JSON_UTF8_LF_V1'
OR json_extract(NEW.receipt_json, '$.signature.signed_payload_digest') IS NOT NEW.signed_payload_digest
OR (
  NEW.finality_source_kind = 'ADOPTED_ANCHOR_BOOTSTRAP'
  AND ((SELECT count(*) FROM json_each(json_extract(NEW.receipt_json, '$.payload.finality_provenance'))) <> 5
    OR json_extract(NEW.receipt_json, '$.payload.finality_provenance.adopted_predecessor_anchor_digest') IS NOT NEW.adopted_predecessor_anchor_digest
    OR json_extract(NEW.receipt_json, '$.payload.finality_provenance.predecessor_anchor_validation_admission_digest') IS NOT NEW.predecessor_anchor_validation_admission_digest
    OR json_extract(NEW.receipt_json, '$.payload.finality_provenance.predecessor_anchor_adoption_event_digest') IS NOT NEW.predecessor_anchor_adoption_event_digest
    OR json_extract(NEW.receipt_json, '$.payload.finality_provenance.no_eligible_sector14_validated_finality_exists') IS NOT 1)
)
OR (
  NEW.finality_source_kind = 'SECTOR14_VALIDATED_FINALITY'
  AND ((SELECT count(*) FROM json_each(json_extract(NEW.receipt_json, '$.payload.finality_provenance'))) <> 7
    OR json_extract(NEW.receipt_json, '$.payload.finality_provenance.aggregate_commitment_digest') IS NOT NEW.aggregate_commitment_digest
    OR json_extract(NEW.receipt_json, '$.payload.finality_provenance.finalized_aggregate_digest') IS NOT NEW.finalized_aggregate_digest
    OR json_extract(NEW.receipt_json, '$.payload.finality_provenance.finality_projection_digest') IS NOT NEW.finality_projection_digest
    OR json_extract(NEW.receipt_json, '$.payload.finality_provenance.sector12_5_full_finality_receipt_digest') IS NOT NEW.sector12_5_full_finality_receipt_digest
    OR json_extract(NEW.receipt_json, '$.payload.finality_provenance.signed_validation_wrapper_digest') IS NOT NEW.signed_validation_wrapper_digest
    OR json_extract(NEW.receipt_json, '$.payload.finality_provenance.finality_validation_admission_digest') IS NOT NEW.finality_validation_admission_digest)
)
OR NOT EXISTS (
  SELECT 1
  FROM sector14_durable_slot_directives AS directive
  JOIN sector14_durable_slot_directive_admission_receipts AS directive_admission
    ON directive_admission.receipt_digest = NEW.directive_admission_receipt_digest
  JOIN sector14_host_bindings AS binding ON binding.binding_id = NEW.binding_id
  JOIN sector14_finality_ancestry_validation_admissions AS ancestry
    ON ancestry.validation_admission_digest = NEW.finality_ancestry_validation_admission_digest
  JOIN sector14_authorization_status_receipts AS authority
    ON authority.receipt_digest = NEW.authorization_status_receipt_digest
  JOIN ledger_events AS authority_event ON authority_event.event_id = authority.ledger_event_id
  JOIN owner_authorizations AS activation_authorization
    ON activation_authorization.authorization_id = authority.activation_authorization_id
  JOIN sector14_authorization_state_events AS activation_state
    ON activation_state.state_event_digest = authority.activation_state_event_digest
  JOIN owner_authorizations AS standing_authorization
    ON standing_authorization.authorization_id = authority.standing_authorization_id
  JOIN sector14_authorization_state_events AS standing_state
    ON standing_state.state_event_digest = authority.standing_state_event_digest
  JOIN sector14_enforcement_admissions AS enforcement
    ON enforcement.enforcement_admission_digest = NEW.enforcement_admission_record_digest
  WHERE directive.directive_digest = NEW.directive_digest
    AND directive_admission.directive_digest = directive.directive_digest
    AND directive.binding_id = binding.binding_id
    AND binding.state = 'CURRENT'
    AND directive.host_id = json_extract(NEW.receipt_json, '$.payload.host_id')
    AND directive.host_binding_digest = NEW.host_binding_digest
    AND directive.runtime_binding_digest = NEW.runtime_binding_digest
    AND directive.policy_digest = NEW.policy_digest
    AND directive.g0_writer_binding_digest = NEW.g0_writer_binding_digest
    AND directive.boot_session_id = NEW.cadence_boot_session_id
    AND directive.cadence_anchor_monotonic_ns = NEW.cadence_anchor_monotonic_ns
    AND directive.signer_key_fingerprint = NEW.signer_key_fingerprint
    AND EXISTS (
      SELECT 1 FROM json_each(json_extract(binding.binding_json, '$.aen.root_endpoints')) AS endpoint
      WHERE json_extract(endpoint.value, '$.root_id') = 'MINI/G0'
        AND json_extract(endpoint.value, '$.receipt_verification_algorithm') = 'ED25519'
        AND json_extract(endpoint.value, '$.receipt_verification_public_key_fingerprint_sha256') = NEW.g0_receipt_signer_fingerprint
    )
    AND directive.aen_epoch_id = NEW.aen_epoch_id
    AND (length(NEW.aen_fence) > length(directive.aen_fence)
      OR (length(NEW.aen_fence) = length(directive.aen_fence) AND NEW.aen_fence >= directive.aen_fence))
    AND (length(NEW.aen_event_head_sequence) > length(directive_admission.post_admission_aen_event_head_sequence)
      OR (length(NEW.aen_event_head_sequence) = length(directive_admission.post_admission_aen_event_head_sequence)
        AND NEW.aen_event_head_sequence >= directive_admission.post_admission_aen_event_head_sequence))
    AND NEW.chain_id = directive.chain_id
    AND (length(NEW.finalized_height) > length(directive.finalized_height)
      OR (length(NEW.finalized_height) = length(directive.finalized_height)
        AND NEW.finalized_height >= directive.finalized_height))
    AND (NEW.finalized_height <> directive.finalized_height OR NEW.finalized_block_hash = directive.finalized_block_hash)
    AND ancestry.directive_digest = directive.directive_digest
    AND ancestry.binding_id = binding.binding_id
    AND ancestry.source_kind = NEW.finality_source_kind
    AND ancestry.selected_chain_id = NEW.chain_id
    AND ancestry.selected_height = NEW.finalized_height
    AND ancestry.selected_block_hash = NEW.finalized_block_hash
    AND ancestry.sector12_5_binding_digest = NEW.sector12_5_binding_digest
    AND authority.purpose = 'SLOT_START'
    AND authority.effect_subject_type = 'DURABLE_SLOT_DIRECTIVE'
    AND authority.effect_subject_digest = directive.directive_digest
    AND authority.authorization_state = 'AUTHORIZATIONS_ACTIVE'
    AND authority.binding_id = binding.binding_id
    AND authority.host_binding_digest = binding.binding_digest
    AND authority.policy_digest = binding.policy_digest
    AND authority.runtime_binding_digest = binding.runtime_binding_digest
    AND authority.enforcement_admission_record_digest = enforcement.enforcement_admission_digest
    AND authority.checked_boot_session_id = NEW.observed_boot_session_id
    AND julianday(authority.checked_at_utc) <= julianday(NEW.observed_utc)
    AND CAST(authority.checked_monotonic_ns AS INTEGER) <= CAST(NEW.observed_monotonic_ns AS INTEGER)
    AND CAST(NEW.observed_monotonic_ns AS INTEGER) - CAST(authority.checked_monotonic_ns AS INTEGER) <= 300000000000
    AND activation_authorization.expires_at IS NOT NULL
    AND julianday(activation_authorization.expires_at) > julianday(NEW.observed_utc)
    AND standing_authorization.expires_at IS NOT NULL
    AND julianday(standing_authorization.expires_at) > julianday(NEW.observed_utc)
    AND activation_state.authorization_id = activation_authorization.authorization_id
    AND activation_state.binding_id = binding.binding_id
    AND activation_state.authorization_state = 'ACTIVE'
    AND activation_state.revocation_directive_digest IS NULL
    AND standing_state.authorization_id = standing_authorization.authorization_id
    AND standing_state.binding_id = binding.binding_id
    AND standing_state.authorization_state = 'ACTIVE'
    AND standing_state.revocation_directive_digest IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM sector14_authorization_state_events AS later
      WHERE later.previous_state_event_digest = activation_state.state_event_digest
    )
    AND NOT EXISTS (
      SELECT 1 FROM sector14_authorization_state_events AS later
      WHERE later.previous_state_event_digest = standing_state.state_event_digest
    )
    AND CAST(authority_event.seq AS TEXT) = NEW.aen_event_head_sequence
    AND authority_event.event_hash = NEW.aen_event_head_digest
    AND (length(authority.current_aen_event_head_sequence) < 19
      OR (length(authority.current_aen_event_head_sequence) = 19
        AND authority.current_aen_event_head_sequence <= '9223372036854775806'))
    AND authority_event.seq = CAST(authority.current_aen_event_head_sequence AS INTEGER) + 1
    AND authority_event.previous_hash = authority.current_aen_event_head_digest
    AND enforcement.binding_id = binding.binding_id
)
OR (
  NEW.finality_source_kind = 'ADOPTED_ANCHOR_BOOTSTRAP'
  AND NOT EXISTS (
    SELECT 1 FROM sector14_adopted_predecessor_finality_anchors AS anchor
    WHERE anchor.anchor_digest = NEW.adopted_predecessor_anchor_digest
      AND anchor.binding_id = NEW.binding_id
      AND anchor.predecessor_anchor_validation_admission_digest = NEW.predecessor_anchor_validation_admission_digest
      AND anchor.predecessor_anchor_adoption_event_digest = NEW.predecessor_anchor_adoption_event_digest
      AND anchor.chain_id = NEW.chain_id
      AND anchor.trusted_height = NEW.finalized_height
      AND anchor.trusted_header_hash = NEW.finalized_block_hash
      AND NOT EXISTS (
        SELECT 1
        FROM sector14_finality_validation_admissions AS validation
        JOIN sector14_public_commitments AS commitment ON commitment.commitment_digest = validation.commitment_digest
        JOIN sector14_aggregate_admissions AS aggregate ON aggregate.aggregate_admission_digest = commitment.subject_digest
        WHERE aggregate.binding_id = NEW.binding_id
      )
  )
)
OR (
  NEW.finality_source_kind = 'SECTOR14_VALIDATED_FINALITY'
  AND NOT EXISTS (
    SELECT 1
    FROM sector14_finality_validation_admissions AS validation
    JOIN sector14_chain_finality_receipts AS projection ON projection.receipt_digest = validation.finality_receipt_digest
    JOIN sector14_finality_ancestry_validation_admissions AS ancestry
      ON ancestry.validation_admission_digest = NEW.finality_ancestry_validation_admission_digest
    WHERE validation.validation_admission_digest = NEW.finality_validation_admission_digest
      AND ancestry.source_kind = 'SECTOR14_VALIDATED_FINALITY'
      AND ancestry.source_digest = validation.validation_admission_digest
      AND validation.commitment_digest = NEW.aggregate_commitment_digest
      AND validation.finalized_aggregate_digest = NEW.finalized_aggregate_digest
      AND validation.finality_receipt_digest = NEW.finality_projection_digest
      AND validation.full_sector12_5_receipt_digest = NEW.sector12_5_full_finality_receipt_digest
      AND validation.signed_validation_wrapper_digest = NEW.signed_validation_wrapper_digest
      AND projection.chain_id = NEW.chain_id
      AND projection.height = NEW.finalized_height
      AND projection.block_hash = NEW.finalized_block_hash
  )
)
OR NOT EXISTS (
  SELECT 1
  FROM ledger_events AS event
  WHERE event.event_id = NEW.ledger_event_id
    AND event.event_hash = NEW.ledger_event_hash
    AND event.actor = 'MINI/G0'
    AND event.event_type = 'SECTOR14_SLOT_EXECUTION_BINDING_ADMITTED'
    AND event.subject_type = 'SECTOR14_SLOT_EXECUTION_BINDING_RECEIPT'
    AND event.subject_id = NEW.receipt_digest
    AND event.payload_digest = NEW.receipt_digest
    AND CAST(event.seq AS TEXT) = CAST(CAST(NEW.aen_event_head_sequence AS INTEGER) + 1 AS TEXT)
    AND event.previous_hash = NEW.aen_event_head_digest
)
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_SLOT_EXECUTION_BINDING_EXACT_CURRENT_REQUIRED');
END;

CREATE TRIGGER IF NOT EXISTS sector14_slot_execution_binding_no_update BEFORE UPDATE ON sector14_slot_execution_binding_receipts BEGIN SELECT RAISE(ABORT, 'sector14_slot_execution_binding_receipts is append-only'); END;
CREATE TRIGGER IF NOT EXISTS sector14_slot_execution_binding_no_delete BEFORE DELETE ON sector14_slot_execution_binding_receipts BEGIN SELECT RAISE(ABORT, 'sector14_slot_execution_binding_receipts is append-only'); END;

CREATE TABLE IF NOT EXISTS sector14_slot_execution_provenance_evidence (
  evidence_digest TEXT PRIMARY KEY CHECK (length(evidence_digest) = 64 AND evidence_digest NOT GLOB '*[^0-9a-f]*'),
  execution_receipt_digest TEXT NOT NULL UNIQUE REFERENCES sector14_slot_execution_binding_receipts(receipt_digest),
  directive_digest TEXT NOT NULL UNIQUE REFERENCES sector14_durable_slot_directives(directive_digest),
  finality_source_kind TEXT NOT NULL CHECK (finality_source_kind IN ('ADOPTED_ANCHOR_BOOTSTRAP','SECTOR14_VALIDATED_FINALITY')),
  finality_ancestry_validation_admission_digest TEXT NOT NULL UNIQUE REFERENCES sector14_finality_ancestry_validation_admissions(validation_admission_digest),
  evidence_json TEXT NOT NULL CHECK (json_valid(evidence_json)),
  ledger_event_id TEXT NOT NULL UNIQUE REFERENCES ledger_events(event_id),
  ledger_event_hash TEXT NOT NULL UNIQUE CHECK (length(ledger_event_hash) = 64 AND ledger_event_hash NOT GLOB '*[^0-9a-f]*'),
  created_at TEXT NOT NULL
);

CREATE TRIGGER IF NOT EXISTS sector14_slot_execution_provenance_evidence_exact
BEFORE INSERT ON sector14_slot_execution_provenance_evidence
WHEN json_extract(NEW.evidence_json, '$.kind') IS NOT NEW.finality_source_kind
OR NOT EXISTS (
  SELECT 1
  FROM sector14_slot_execution_binding_receipts AS execution
  JOIN sector14_finality_ancestry_validation_admissions AS ancestry
    ON ancestry.validation_admission_digest = NEW.finality_ancestry_validation_admission_digest
  WHERE execution.receipt_digest = NEW.execution_receipt_digest
    AND execution.directive_digest = NEW.directive_digest
    AND execution.finality_source_kind = NEW.finality_source_kind
    AND execution.finality_ancestry_validation_admission_digest = ancestry.validation_admission_digest
    AND json_extract(NEW.evidence_json, '$.finality_ancestry_validation_admission') = json(ancestry.admission_json)
)
OR (
  NEW.finality_source_kind = 'ADOPTED_ANCHOR_BOOTSTRAP'
  AND ((SELECT count(*) FROM json_each(NEW.evidence_json)) <> 5
    OR NOT EXISTS (
      SELECT 1
      FROM sector14_slot_execution_binding_receipts AS execution
      JOIN sector14_adopted_predecessor_finality_anchors AS anchor
        ON anchor.anchor_digest = execution.adopted_predecessor_anchor_digest
      JOIN sector14_predecessor_anchor_validation_admissions AS validation
        ON validation.validation_admission_digest = execution.predecessor_anchor_validation_admission_digest
      JOIN sector14_predecessor_anchor_adoptions AS adoption
        ON adoption.adoption_digest = execution.predecessor_anchor_adoption_event_digest
      WHERE execution.receipt_digest = NEW.execution_receipt_digest
        AND json_extract(NEW.evidence_json, '$.adopted_predecessor_anchor') = json(anchor.anchor_json)
        AND json_extract(NEW.evidence_json, '$.predecessor_anchor_validation_admission') = json(validation.validation_json)
        AND json_extract(NEW.evidence_json, '$.predecessor_anchor_adoption') = json(adoption.adoption_json)
    ))
)
OR (
  NEW.finality_source_kind = 'SECTOR14_VALIDATED_FINALITY'
  AND ((SELECT count(*) FROM json_each(NEW.evidence_json)) <> 8
    OR NOT EXISTS (
      SELECT 1
      FROM sector14_slot_execution_binding_receipts AS execution
      JOIN sector14_finality_validation_admissions AS validation
        ON validation.validation_admission_digest = execution.finality_validation_admission_digest
      JOIN sector14_chain_finality_receipts AS projection
        ON projection.receipt_digest = execution.finality_projection_digest
      JOIN sector14_sector12_5_full_finality_receipts AS full
        ON full.receipt_digest = execution.sector12_5_full_finality_receipt_digest
      JOIN sector14_public_commitments AS commitment
        ON commitment.commitment_digest = execution.aggregate_commitment_digest
      WHERE execution.receipt_digest = NEW.execution_receipt_digest
        AND json_extract(NEW.evidence_json, '$.aggregate_commitment') = json(commitment.payload_json)
        AND json_extract(NEW.evidence_json, '$.finality_projection') = json(projection.receipt_json)
        AND json_extract(NEW.evidence_json, '$.sector12_5_full_finality_receipt') = json(full.receipt_json)
        AND json_extract(NEW.evidence_json, '$.finality_validation_admission') = json(validation.validation_json)
        AND json_extract(NEW.evidence_json, '$.finalized_aggregate.finalized_aggregate_digest') = execution.finalized_aggregate_digest
        AND json_extract(NEW.evidence_json, '$.finalized_aggregate.aggregate_commitment_digest') = execution.aggregate_commitment_digest
        AND json_extract(NEW.evidence_json, '$.finalized_aggregate.current_slot_finality') = json(projection.receipt_json)
        AND json_extract(NEW.evidence_json, '$.finalized_aggregate.sector12_5_validation') = json_extract(NEW.evidence_json, '$.signed_validation_wrapper')
        AND json_extract(NEW.evidence_json, '$.signed_validation_wrapper.schema') = 'agng.sector12_5.signed-finality-validation.v1'
        AND json_extract(NEW.evidence_json, '$.signed_validation_wrapper.payload.aggregate_commitment_digest') = execution.aggregate_commitment_digest
        AND json_extract(NEW.evidence_json, '$.signed_validation_wrapper.payload.finality_projection_digest') = execution.finality_projection_digest
        AND json_extract(NEW.evidence_json, '$.signed_validation_wrapper.payload.sector12_5_full_finality_receipt_digest') = execution.sector12_5_full_finality_receipt_digest
        AND json_extract(NEW.evidence_json, '$.signed_validation_wrapper.payload.sector12_5_binding_digest') = execution.sector12_5_binding_digest
    ))
)
OR NOT EXISTS (
  SELECT 1 FROM ledger_events AS event
  WHERE event.event_id = NEW.ledger_event_id
    AND event.event_hash = NEW.ledger_event_hash
    AND event.actor = 'MINI/G0'
    AND event.event_type = 'SECTOR14_SLOT_EXECUTION_PROVENANCE_ADMITTED'
    AND event.subject_type = 'SECTOR14_SLOT_EXECUTION_PROVENANCE_EVIDENCE'
    AND event.subject_id = NEW.evidence_digest
    AND event.payload_digest = NEW.evidence_digest
)
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_SLOT_EXECUTION_PROVENANCE_EVIDENCE_REQUIRED');
END;

CREATE TRIGGER IF NOT EXISTS sector14_slot_execution_provenance_no_update BEFORE UPDATE ON sector14_slot_execution_provenance_evidence BEGIN SELECT RAISE(ABORT, 'sector14_slot_execution_provenance_evidence is append-only'); END;
CREATE TRIGGER IF NOT EXISTS sector14_slot_execution_provenance_no_delete BEFORE DELETE ON sector14_slot_execution_provenance_evidence BEGIN SELECT RAISE(ABORT, 'sector14_slot_execution_provenance_evidence is append-only'); END;

CREATE TABLE IF NOT EXISTS sector14_attestation_slots (
  slot_id TEXT NOT NULL,
  root_id TEXT NOT NULL CHECK (root_id IN ('A0', 'C0', 'G0')),
  slot_directive_digest TEXT NOT NULL REFERENCES sector14_durable_slot_directives(directive_digest),
  slot_directive_admission_receipt_digest TEXT NOT NULL REFERENCES sector14_durable_slot_directive_admission_receipts(receipt_digest),
  slot_execution_binding_receipt_digest TEXT NOT NULL REFERENCES sector14_slot_execution_binding_receipts(receipt_digest),
  slot_execution_provenance_evidence_digest TEXT NOT NULL REFERENCES sector14_slot_execution_provenance_evidence(evidence_digest),
  epoch_id TEXT NOT NULL REFERENCES epochs(epoch_id),
  aen_fence TEXT NOT NULL CHECK (aen_fence GLOB '[0-9]*' AND aen_fence NOT GLOB '*[^0-9]*' AND (aen_fence = '0' OR aen_fence NOT GLOB '0*')),
  aen_event_head_sequence TEXT NOT NULL CHECK (aen_event_head_sequence GLOB '[0-9]*' AND aen_event_head_sequence NOT GLOB '*[^0-9]*' AND (aen_event_head_sequence = '0' OR aen_event_head_sequence NOT GLOB '0*')),
  aen_event_head_digest TEXT NOT NULL CHECK (length(aen_event_head_digest) = 64 AND aen_event_head_digest NOT GLOB '*[^0-9a-f]*'),
  binding_id TEXT NOT NULL REFERENCES sector14_host_bindings(binding_id),
  host_binding_digest TEXT NOT NULL CHECK (length(host_binding_digest) = 64),
  runtime_binding_digest TEXT NOT NULL CHECK (length(runtime_binding_digest) = 64),
  boot_session_id TEXT NOT NULL,
  sequence TEXT NOT NULL CHECK (sequence GLOB '[0-9]*' AND sequence NOT GLOB '*[^0-9]*' AND sequence NOT GLOB '0*'),
  deadline_monotonic_ns TEXT NOT NULL CHECK (deadline_monotonic_ns GLOB '[0-9]*' AND deadline_monotonic_ns NOT GLOB '*[^0-9]*' AND (deadline_monotonic_ns = '0' OR deadline_monotonic_ns NOT GLOB '0*')),
  challenge_nonce TEXT NOT NULL CHECK (length(challenge_nonce) = 64 AND challenge_nonce NOT GLOB '*[^0-9a-f]*'),
  previous_continuity_kind TEXT NOT NULL CHECK (previous_continuity_kind IN ('GENESIS', 'ADMITTED_ATTESTATION', 'ROOT_GAP')),
  previous_continuity_digest TEXT NOT NULL CHECK (previous_continuity_digest = 'GENESIS' OR (length(previous_continuity_digest) = 64 AND previous_continuity_digest NOT GLOB '*[^0-9a-f]*')),
  state TEXT NOT NULL CHECK (state IN ('DUE', 'PRECHECKED', 'SIGNED', 'POSTCHECKED', 'ADMITTED', 'RED', 'QUARANTINED', 'SUPERSEDED')),
  created_at TEXT NOT NULL,
  due_at_utc TEXT,
  closed_at TEXT,
  PRIMARY KEY (slot_id, root_id),
  UNIQUE (root_id, sequence),
  UNIQUE (root_id, challenge_nonce)
);

CREATE INDEX IF NOT EXISTS sector14_slots_due_lookup
  ON sector14_attestation_slots(state, deadline_monotonic_ns, root_id);

CREATE TRIGGER IF NOT EXISTS sector14_slot_requires_pending_directive
BEFORE INSERT ON sector14_attestation_slots
WHEN NOT EXISTS (
  SELECT 1
  FROM sector14_durable_slot_directives AS directive
  JOIN sector14_durable_slot_directive_admission_receipts AS directive_admission
    ON directive_admission.receipt_digest = NEW.slot_directive_admission_receipt_digest
  JOIN sector14_slot_execution_binding_receipts AS execution
    ON execution.receipt_digest = NEW.slot_execution_binding_receipt_digest
  JOIN sector14_slot_execution_provenance_evidence AS provenance
    ON provenance.evidence_digest = NEW.slot_execution_provenance_evidence_digest
  WHERE directive.directive_digest = NEW.slot_directive_digest
    AND directive_admission.directive_digest = directive.directive_digest
    AND execution.directive_digest = directive.directive_digest
    AND execution.directive_admission_receipt_digest = directive_admission.receipt_digest
    AND provenance.execution_receipt_digest = execution.receipt_digest
    AND provenance.directive_digest = directive.directive_digest
    AND directive.slot_id = NEW.slot_id
    AND directive.boot_session_id = NEW.boot_session_id
    AND directive.deadline_monotonic_ns = NEW.deadline_monotonic_ns
    AND directive.binding_id = NEW.binding_id
    AND directive.host_binding_digest = NEW.host_binding_digest
    AND directive.runtime_binding_digest = NEW.runtime_binding_digest
    AND execution.aen_epoch_id = NEW.epoch_id
    AND execution.aen_fence = NEW.aen_fence
    AND execution.aen_event_head_sequence = NEW.aen_event_head_sequence
    AND execution.aen_event_head_digest = NEW.aen_event_head_digest
)
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_SLOT_PENDING_DIRECTIVE_JOIN_REQUIRED');
END;

CREATE TRIGGER IF NOT EXISTS sector14_slot_requires_exact_binding
BEFORE INSERT ON sector14_attestation_slots
WHEN NOT EXISTS (
  SELECT 1 FROM sector14_host_bindings AS binding
  WHERE binding.binding_id = NEW.binding_id
    AND binding.binding_digest = NEW.host_binding_digest
    AND binding.runtime_binding_digest = NEW.runtime_binding_digest
    AND binding.state IN ('CANDIDATE', 'CURRENT')
)
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_SLOT_BINDING_JOIN_REQUIRED');
END;

-- Once enforcement begins, every new slot revalidates both exact Owner
-- grants. Daemon startup authorization is not a standing substitute: expiry,
-- a non-APPROVE decision, a changed request, or a non-CURRENT binding stops
-- canonical scheduling before any receipt or signature can be produced.
CREATE TRIGGER IF NOT EXISTS sector14_enforced_slot_requires_current_authority
BEFORE INSERT ON sector14_attestation_slots
WHEN (SELECT mode FROM sector14_protocol_control WHERE singleton_id = 1) = 'ENFORCED'
 AND (
   (SELECT runtime_convergence_state FROM sector14_protocol_control WHERE singleton_id = 1) <> 'CONVERGED'
   OR NOT EXISTS (
   SELECT 1
   FROM sector14_host_bindings AS binding
   JOIN owner_authorizations AS activation_auth
     ON activation_auth.authorization_id = binding.owner_authorization_id
   JOIN owner_requests AS activation_request
     ON activation_request.request_id = activation_auth.request_id
   JOIN owner_authorizations AS standing_auth
     ON standing_auth.authorization_id = binding.standing_publication_authorization_id
   JOIN owner_requests AS standing_request
     ON standing_request.request_id = standing_auth.request_id
   WHERE binding.binding_id = NEW.binding_id
     AND binding.binding_digest = NEW.host_binding_digest
     AND binding.runtime_binding_digest = NEW.runtime_binding_digest
     AND binding.state = 'CURRENT'
     AND activation_auth.decision = 'APPROVE'
     AND activation_auth.scope = 'SECTOR14_LOCAL_TEE_ACTIVATION'
     AND activation_auth.expires_at IS NOT NULL
     AND julianday(activation_auth.expires_at) > julianday('now')
     AND activation_request.status = 'APPROVED'
     AND activation_request.subject_type = 'SECTOR14_ACTIVATION_CANDIDATE'
     AND activation_request.subject_id = binding.binding_id
     AND activation_request.payload_digest = binding.activation_candidate_digest
     AND standing_auth.authorization_digest = binding.standing_publication_authorization_digest
     AND standing_auth.decision = 'APPROVE'
     AND standing_auth.scope = 'AEN_ATTESTATION_COMMITMENT_V1'
     AND standing_auth.expires_at IS NOT NULL
     AND julianday(standing_auth.expires_at) > julianday('now')
     AND standing_request.status = 'APPROVED'
     AND standing_request.subject_type = 'SECTOR14_PUBLICATION_POLICY'
     AND standing_request.subject_id = binding.binding_id
     AND standing_request.payload_digest = binding.policy_digest
   )
 )
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_SLOT_REQUIRES_CURRENT_OWNER_AUTHORITY');
END;

CREATE TRIGGER IF NOT EXISTS sector14_slot_core_immutable
BEFORE UPDATE ON sector14_attestation_slots
WHEN NEW.slot_id IS NOT OLD.slot_id
  OR NEW.root_id IS NOT OLD.root_id
  OR NEW.slot_directive_digest IS NOT OLD.slot_directive_digest
  OR NEW.slot_directive_admission_receipt_digest IS NOT OLD.slot_directive_admission_receipt_digest
  OR NEW.slot_execution_binding_receipt_digest IS NOT OLD.slot_execution_binding_receipt_digest
  OR NEW.slot_execution_provenance_evidence_digest IS NOT OLD.slot_execution_provenance_evidence_digest
  OR NEW.epoch_id IS NOT OLD.epoch_id
  OR NEW.aen_fence IS NOT OLD.aen_fence
  OR NEW.aen_event_head_sequence IS NOT OLD.aen_event_head_sequence
  OR NEW.aen_event_head_digest IS NOT OLD.aen_event_head_digest
  OR NEW.binding_id IS NOT OLD.binding_id
  OR NEW.host_binding_digest IS NOT OLD.host_binding_digest
  OR NEW.runtime_binding_digest IS NOT OLD.runtime_binding_digest
  OR NEW.boot_session_id IS NOT OLD.boot_session_id
  OR NEW.sequence IS NOT OLD.sequence
  OR NEW.deadline_monotonic_ns IS NOT OLD.deadline_monotonic_ns
  OR NEW.challenge_nonce IS NOT OLD.challenge_nonce
  OR NEW.previous_continuity_kind IS NOT OLD.previous_continuity_kind
  OR NEW.previous_continuity_digest IS NOT OLD.previous_continuity_digest
  OR NEW.created_at IS NOT OLD.created_at
  OR NEW.due_at_utc IS NOT OLD.due_at_utc
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_SLOT_CORE_IMMUTABLE');
END;

CREATE TRIGGER IF NOT EXISTS sector14_slot_forward_transition_only
BEFORE UPDATE ON sector14_attestation_slots
WHEN NOT (
  (OLD.state = 'DUE' AND NEW.state IN ('PRECHECKED', 'RED', 'QUARANTINED', 'SUPERSEDED'))
  OR (OLD.state = 'PRECHECKED' AND NEW.state IN ('SIGNED', 'RED', 'QUARANTINED', 'SUPERSEDED'))
  OR (OLD.state = 'SIGNED' AND NEW.state IN ('POSTCHECKED', 'RED', 'QUARANTINED', 'SUPERSEDED'))
  OR (OLD.state = 'POSTCHECKED' AND NEW.state IN ('ADMITTED', 'RED', 'QUARANTINED', 'SUPERSEDED'))
)
 OR (NEW.state IN ('ADMITTED', 'RED', 'QUARANTINED', 'SUPERSEDED') AND NEW.closed_at IS NULL)
 OR (NEW.state NOT IN ('ADMITTED', 'RED', 'QUARANTINED', 'SUPERSEDED') AND NEW.closed_at IS NOT NULL)
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_SLOT_INVALID_FORWARD_TRANSITION');
END;

CREATE TRIGGER IF NOT EXISTS sector14_slots_no_delete
BEFORE DELETE ON sector14_attestation_slots
BEGIN
  SELECT RAISE(ABORT, 'sector14_attestation_slots cannot be deleted');
END;

-- Measured evidence collection hashes the complete manifest. SQLite stores
-- and G0-admits the exact constitutional slot-binding projection so SEP
-- evidence cannot be replayed under another directive/execution selection.
CREATE TABLE IF NOT EXISTS sector14_evidence_manifest_slot_bindings (
  evidence_manifest_digest TEXT PRIMARY KEY CHECK (length(evidence_manifest_digest) = 64 AND evidence_manifest_digest NOT GLOB '*[^0-9a-f]*'),
  slot_id TEXT NOT NULL UNIQUE,
  slot_directive_digest TEXT NOT NULL REFERENCES sector14_durable_slot_directives(directive_digest),
  slot_directive_admission_receipt_digest TEXT NOT NULL REFERENCES sector14_durable_slot_directive_admission_receipts(receipt_digest),
  slot_execution_binding_receipt_digest TEXT NOT NULL REFERENCES sector14_slot_execution_binding_receipts(receipt_digest),
  slot_execution_provenance_evidence_digest TEXT NOT NULL REFERENCES sector14_slot_execution_provenance_evidence(evidence_digest),
  finality_provenance_digest TEXT NOT NULL CHECK (length(finality_provenance_digest) = 64 AND finality_provenance_digest NOT GLOB '*[^0-9a-f]*'),
  slot_binding_json TEXT NOT NULL CHECK (json_valid(slot_binding_json)),
  ledger_event_id TEXT NOT NULL UNIQUE REFERENCES ledger_events(event_id),
  ledger_event_hash TEXT NOT NULL UNIQUE CHECK (length(ledger_event_hash) = 64 AND ledger_event_hash NOT GLOB '*[^0-9a-f]*'),
  created_at TEXT NOT NULL,
  UNIQUE (slot_directive_digest, slot_execution_binding_receipt_digest)
);

CREATE TRIGGER IF NOT EXISTS sector14_evidence_manifest_slot_binding_exact
BEFORE INSERT ON sector14_evidence_manifest_slot_bindings
WHEN (SELECT count(*) FROM json_each(NEW.slot_binding_json)) <> 5
OR json_extract(NEW.slot_binding_json, '$.slot_directive_digest') IS NOT NEW.slot_directive_digest
OR json_extract(NEW.slot_binding_json, '$.slot_directive_admission_receipt_digest') IS NOT NEW.slot_directive_admission_receipt_digest
OR json_extract(NEW.slot_binding_json, '$.slot_execution_binding_receipt_digest') IS NOT NEW.slot_execution_binding_receipt_digest
OR json_extract(NEW.slot_binding_json, '$.slot_execution_provenance_evidence_digest') IS NOT NEW.slot_execution_provenance_evidence_digest
OR json_extract(NEW.slot_binding_json, '$.finality_provenance_digest') IS NOT NEW.finality_provenance_digest
OR NOT EXISTS (
  SELECT 1
  FROM sector14_durable_slot_directives AS directive
  JOIN sector14_durable_slot_directive_admission_receipts AS admission
    ON admission.receipt_digest = NEW.slot_directive_admission_receipt_digest
  JOIN sector14_slot_execution_binding_receipts AS execution
    ON execution.receipt_digest = NEW.slot_execution_binding_receipt_digest
  JOIN sector14_slot_execution_provenance_evidence AS provenance
    ON provenance.evidence_digest = NEW.slot_execution_provenance_evidence_digest
  WHERE directive.directive_digest = NEW.slot_directive_digest
    AND directive.slot_id = NEW.slot_id
    AND admission.directive_digest = directive.directive_digest
    AND execution.directive_digest = directive.directive_digest
    AND execution.directive_admission_receipt_digest = admission.receipt_digest
    AND provenance.execution_receipt_digest = execution.receipt_digest
)
OR NOT EXISTS (
  SELECT 1 FROM ledger_events AS event
  WHERE event.event_id = NEW.ledger_event_id
    AND event.event_hash = NEW.ledger_event_hash
    AND event.actor = 'MINI/G0'
    AND event.event_type = 'SECTOR14_EVIDENCE_MANIFEST_SLOT_BINDING_ADMITTED'
    AND event.subject_type = 'SECTOR14_EVIDENCE_MANIFEST'
    AND event.subject_id = NEW.evidence_manifest_digest
    AND event.payload_digest = NEW.evidence_manifest_digest
)
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_EVIDENCE_MANIFEST_SLOT_BINDING_REQUIRED');
END;

CREATE TRIGGER IF NOT EXISTS sector14_evidence_manifest_slot_bindings_no_update BEFORE UPDATE ON sector14_evidence_manifest_slot_bindings BEGIN SELECT RAISE(ABORT, 'sector14_evidence_manifest_slot_bindings is append-only'); END;
CREATE TRIGGER IF NOT EXISTS sector14_evidence_manifest_slot_bindings_no_delete BEFORE DELETE ON sector14_evidence_manifest_slot_bindings BEGIN SELECT RAISE(ABORT, 'sector14_evidence_manifest_slot_bindings is append-only'); END;

CREATE TABLE IF NOT EXISTS sector14_precheck_receipts (
  receipt_digest TEXT PRIMARY KEY CHECK (length(receipt_digest) = 64),
  slot_id TEXT NOT NULL,
  root_id TEXT NOT NULL CHECK (root_id IN ('A0', 'C0', 'G0')),
  sequence TEXT NOT NULL CHECK (sequence GLOB '[0-9]*' AND sequence NOT GLOB '*[^0-9]*' AND sequence NOT GLOB '0*'),
  precheck_request_digest TEXT NOT NULL CHECK (length(precheck_request_digest) = 64),
  evidence_manifest_digest TEXT NOT NULL CHECK (length(evidence_manifest_digest) = 64),
  policy_digest TEXT NOT NULL CHECK (length(policy_digest) = 64),
  runtime_binding_digest TEXT NOT NULL CHECK (length(runtime_binding_digest) = 64),
  verifier_image_digest TEXT NOT NULL CHECK (verifier_image_digest GLOB 'sha256:*' AND length(verifier_image_digest) = 71),
  state TEXT NOT NULL CHECK (state IN ('PRECHECK_GREEN', 'PRECHECK_DEGRADED', 'PRECHECK_RED')),
  receipt_json TEXT NOT NULL CHECK (json_valid(receipt_json)),
  created_at TEXT NOT NULL,
  FOREIGN KEY (slot_id, root_id) REFERENCES sector14_attestation_slots(slot_id, root_id),
  UNIQUE (slot_id, root_id)
);

CREATE TRIGGER IF NOT EXISTS sector14_precheck_requires_exact_slot
BEFORE INSERT ON sector14_precheck_receipts
WHEN NOT EXISTS (
  SELECT 1
  FROM sector14_attestation_slots AS slot
  JOIN sector14_evidence_manifest_slot_bindings AS manifest
    ON manifest.evidence_manifest_digest = NEW.evidence_manifest_digest
  WHERE slot.slot_id = NEW.slot_id
    AND slot.root_id = NEW.root_id
    AND slot.sequence = NEW.sequence
    AND slot.runtime_binding_digest = NEW.runtime_binding_digest
    AND manifest.slot_id = slot.slot_id
    AND manifest.slot_directive_digest = slot.slot_directive_digest
    AND manifest.slot_directive_admission_receipt_digest = slot.slot_directive_admission_receipt_digest
    AND manifest.slot_execution_binding_receipt_digest = slot.slot_execution_binding_receipt_digest
    AND manifest.slot_execution_provenance_evidence_digest = slot.slot_execution_provenance_evidence_digest
)
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_PRECHECK_SLOT_JOIN_REQUIRED');
END;

CREATE TABLE IF NOT EXISTS sector14_postcheck_receipts (
  receipt_digest TEXT PRIMARY KEY CHECK (length(receipt_digest) = 64),
  slot_id TEXT NOT NULL,
  root_id TEXT NOT NULL CHECK (root_id IN ('A0', 'C0', 'G0')),
  sequence TEXT NOT NULL CHECK (sequence GLOB '[0-9]*' AND sequence NOT GLOB '*[^0-9]*' AND sequence NOT GLOB '0*'),
  precheck_receipt_digest TEXT NOT NULL REFERENCES sector14_precheck_receipts(receipt_digest),
  runtime_binding_digest TEXT NOT NULL CHECK (length(runtime_binding_digest) = 64),
  signed_request_digest TEXT NOT NULL CHECK (length(signed_request_digest) = 64),
  attestation_digest TEXT NOT NULL CHECK (length(attestation_digest) = 64),
  signer_key_fingerprint TEXT NOT NULL CHECK (length(signer_key_fingerprint) = 64),
  verifier_runtime TEXT NOT NULL CHECK (verifier_runtime = 'DOCKER_DESKTOP_ISOLATED_VERIFIER'),
  local_state TEXT NOT NULL CHECK (local_state IN ('LOCAL_HW_GREEN', 'LOCAL_HW_DEGRADED', 'LOCAL_HW_RED')),
  receipt_json TEXT NOT NULL CHECK (json_valid(receipt_json)),
  created_at TEXT NOT NULL,
  FOREIGN KEY (slot_id, root_id) REFERENCES sector14_attestation_slots(slot_id, root_id),
  UNIQUE (slot_id, root_id)
);

CREATE TRIGGER IF NOT EXISTS sector14_postcheck_requires_exact_precheck
BEFORE INSERT ON sector14_postcheck_receipts
WHEN NOT EXISTS (
  SELECT 1 FROM sector14_precheck_receipts AS pre
  WHERE pre.receipt_digest = NEW.precheck_receipt_digest
    AND pre.slot_id = NEW.slot_id
    AND pre.root_id = NEW.root_id
    AND pre.sequence = NEW.sequence
    AND pre.runtime_binding_digest = NEW.runtime_binding_digest
)
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_POSTCHECK_PRECHECK_JOIN_REQUIRED');
END;

CREATE TABLE IF NOT EXISTS sector14_hardware_attestations (
  attestation_digest TEXT PRIMARY KEY CHECK (length(attestation_digest) = 64),
  slot_id TEXT NOT NULL,
  root_id TEXT NOT NULL CHECK (root_id IN ('A0', 'C0', 'G0')),
  binding_id TEXT NOT NULL REFERENCES sector14_host_bindings(binding_id),
  host_binding_digest TEXT NOT NULL CHECK (length(host_binding_digest) = 64),
  runtime_binding_digest TEXT NOT NULL CHECK (length(runtime_binding_digest) = 64),
  precheck_receipt_digest TEXT NOT NULL REFERENCES sector14_precheck_receipts(receipt_digest),
  signed_request_digest TEXT NOT NULL CHECK (length(signed_request_digest) = 64),
  evidence_manifest_digest TEXT NOT NULL CHECK (length(evidence_manifest_digest) = 64),
  signature_der_base64 TEXT NOT NULL,
  monotonic_continuous_ns TEXT NOT NULL CHECK (monotonic_continuous_ns GLOB '[0-9]*' AND monotonic_continuous_ns NOT GLOB '*[^0-9]*' AND (monotonic_continuous_ns = '0' OR monotonic_continuous_ns NOT GLOB '0*')),
  observed_utc TEXT NOT NULL,
  aen_epoch_id TEXT NOT NULL REFERENCES epochs(epoch_id),
  aen_fence TEXT NOT NULL CHECK (aen_fence GLOB '[0-9]*' AND aen_fence NOT GLOB '*[^0-9]*' AND (aen_fence = '0' OR aen_fence NOT GLOB '0*')),
  aen_event_head_sequence TEXT NOT NULL CHECK (aen_event_head_sequence GLOB '[0-9]*' AND aen_event_head_sequence NOT GLOB '*[^0-9]*' AND (aen_event_head_sequence = '0' OR aen_event_head_sequence NOT GLOB '0*')),
  aen_event_head_digest TEXT NOT NULL CHECK (length(aen_event_head_digest) = 64 AND aen_event_head_digest NOT GLOB '*[^0-9a-f]*'),
  chain_id TEXT NOT NULL,
  finalized_height TEXT NOT NULL CHECK (finalized_height GLOB '[0-9]*' AND finalized_height NOT GLOB '*[^0-9]*' AND (finalized_height = '0' OR finalized_height NOT GLOB '0*')),
  finalized_block_hash TEXT NOT NULL CHECK (length(finalized_block_hash) = 64),
  local_state TEXT NOT NULL CHECK (local_state IN ('LOCAL_HW_GREEN', 'LOCAL_HW_DEGRADED', 'LOCAL_HW_RED')),
  admission_state TEXT NOT NULL CHECK (admission_state IN ('POSTCHECKED', 'ADMITTED', 'REJECTED', 'QUARANTINED')),
  admission_object_digest TEXT CHECK (admission_object_digest IS NULL OR length(admission_object_digest) = 64),
  admission_ledger_event_id TEXT REFERENCES ledger_events(event_id),
  admission_ledger_event_hash TEXT CHECK (admission_ledger_event_hash IS NULL OR length(admission_ledger_event_hash) = 64),
  envelope_json TEXT NOT NULL CHECK (json_valid(envelope_json)),
  postcheck_receipt_digest TEXT NOT NULL REFERENCES sector14_postcheck_receipts(receipt_digest),
  created_at TEXT NOT NULL,
  admitted_at TEXT,
  FOREIGN KEY (slot_id, root_id) REFERENCES sector14_attestation_slots(slot_id, root_id),
  UNIQUE (slot_id, root_id),
  CHECK (admission_state <> 'ADMITTED' OR admitted_at IS NOT NULL),
  CHECK (admission_state <> 'ADMITTED' OR admission_object_digest IS NOT NULL),
  CHECK (admission_state <> 'ADMITTED' OR admission_ledger_event_id IS NOT NULL),
  CHECK (admission_state <> 'ADMITTED' OR admission_ledger_event_hash IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS sector14_attestations_root_sequence
  ON sector14_hardware_attestations(root_id, monotonic_continuous_ns, admission_state);

CREATE TRIGGER IF NOT EXISTS sector14_hardware_requires_joined_postcheck
BEFORE INSERT ON sector14_hardware_attestations
WHEN NOT EXISTS (
  SELECT 1
  FROM sector14_postcheck_receipts AS post
  WHERE post.receipt_digest = NEW.postcheck_receipt_digest
    AND post.slot_id = NEW.slot_id
    AND post.root_id = NEW.root_id
    AND post.precheck_receipt_digest = NEW.precheck_receipt_digest
    AND post.runtime_binding_digest = NEW.runtime_binding_digest
    AND post.signed_request_digest = NEW.signed_request_digest
    AND post.attestation_digest = NEW.attestation_digest
    AND post.local_state = NEW.local_state
    AND EXISTS (
      SELECT 1 FROM sector14_attestation_slots AS slot
      WHERE slot.slot_id = NEW.slot_id
        AND slot.root_id = NEW.root_id
        AND slot.epoch_id = NEW.aen_epoch_id
        AND slot.aen_fence = NEW.aen_fence
        AND slot.aen_event_head_sequence = NEW.aen_event_head_sequence
        AND slot.aen_event_head_digest = NEW.aen_event_head_digest
        AND slot.host_binding_digest = NEW.host_binding_digest
        AND slot.runtime_binding_digest = NEW.runtime_binding_digest
    )
    AND NEW.host_binding_digest = (
      SELECT binding_digest
      FROM sector14_host_bindings
      WHERE binding_id = NEW.binding_id
    )
    AND NEW.runtime_binding_digest = (
      SELECT runtime_binding_digest
      FROM sector14_host_bindings
      WHERE binding_id = NEW.binding_id
    )
    AND post.signer_key_fingerprint = (
      SELECT public_key_spki_sha256
      FROM sector14_host_bindings
      WHERE binding_id = NEW.binding_id
    )
)
OR (
  NEW.admission_state = 'ADMITTED'
  AND NOT EXISTS (
    SELECT 1 FROM ledger_events AS event
    WHERE event.event_id = NEW.admission_ledger_event_id
      AND event.event_hash = NEW.admission_ledger_event_hash
      AND event.actor = 'MINI/G0'
      AND event.event_type = 'SECTOR14_HARDWARE_ATTESTATION_ADMITTED'
      AND event.subject_type = 'SECTOR14_HARDWARE_ATTESTATION'
      AND event.subject_id = NEW.attestation_digest
      AND event.payload_digest = NEW.admission_object_digest
  )
)
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_POSTCHECK_AND_CANONICAL_ADMISSION_JOIN_REQUIRED');
END;

-- The final monotonic sample for a triad is taken inside the same G0
-- transaction that admits the three root results. This signed receipt exists
-- for every triad, including late triads; only ON_TIME can feed an aggregate
-- admission or publication path.
CREATE TABLE IF NOT EXISTS sector14_slot_admission_clock_receipts (
  receipt_digest TEXT PRIMARY KEY CHECK (length(receipt_digest) = 64 AND receipt_digest NOT GLOB '*[^0-9a-f]*'),
  slot_id TEXT NOT NULL,
  sequence TEXT NOT NULL CHECK (sequence GLOB '[0-9]*' AND sequence NOT GLOB '*[^0-9]*' AND sequence NOT GLOB '0*'),
  boot_session_id TEXT NOT NULL,
  slot_plan_digest TEXT NOT NULL CHECK (length(slot_plan_digest) = 64 AND slot_plan_digest NOT GLOB '*[^0-9a-f]*'),
  local_triad_digest TEXT NOT NULL UNIQUE CHECK (length(local_triad_digest) = 64 AND local_triad_digest NOT GLOB '*[^0-9a-f]*'),
  a0_attestation_digest TEXT NOT NULL REFERENCES sector14_hardware_attestations(attestation_digest),
  c0_attestation_digest TEXT NOT NULL REFERENCES sector14_hardware_attestations(attestation_digest),
  g0_attestation_digest TEXT NOT NULL REFERENCES sector14_hardware_attestations(attestation_digest),
  deadline_monotonic_ns TEXT NOT NULL CHECK (deadline_monotonic_ns GLOB '[0-9]*' AND deadline_monotonic_ns NOT GLOB '*[^0-9]*' AND (deadline_monotonic_ns = '0' OR deadline_monotonic_ns NOT GLOB '0*')),
  interval_ns TEXT NOT NULL CHECK (interval_ns GLOB '[0-9]*' AND interval_ns NOT GLOB '*[^0-9]*' AND interval_ns NOT GLOB '0*'),
  allowed_lateness_ns TEXT NOT NULL CHECK (allowed_lateness_ns GLOB '[0-9]*' AND allowed_lateness_ns NOT GLOB '*[^0-9]*' AND (allowed_lateness_ns = '0' OR allowed_lateness_ns NOT GLOB '0*')),
  observed_monotonic_ns TEXT NOT NULL CHECK (observed_monotonic_ns GLOB '[0-9]*' AND observed_monotonic_ns NOT GLOB '*[^0-9]*' AND (observed_monotonic_ns = '0' OR observed_monotonic_ns NOT GLOB '0*')),
  observed_utc TEXT NOT NULL,
  aen_event_head_sequence TEXT NOT NULL CHECK (aen_event_head_sequence GLOB '[0-9]*' AND aen_event_head_sequence NOT GLOB '*[^0-9]*' AND (aen_event_head_sequence = '0' OR aen_event_head_sequence NOT GLOB '0*')),
  aen_event_head_digest TEXT NOT NULL CHECK (length(aen_event_head_digest) = 64 AND aen_event_head_digest NOT GLOB '*[^0-9a-f]*'),
  authorization_status_receipt_digest TEXT NOT NULL REFERENCES sector14_authorization_status_receipts(receipt_digest),
  missed_intervals TEXT NOT NULL CHECK (missed_intervals GLOB '[0-9]*' AND missed_intervals NOT GLOB '*[^0-9]*' AND (missed_intervals = '0' OR missed_intervals NOT GLOB '0*')),
  next_deadline_monotonic_ns TEXT NOT NULL CHECK (next_deadline_monotonic_ns GLOB '[0-9]*' AND next_deadline_monotonic_ns NOT GLOB '*[^0-9]*' AND next_deadline_monotonic_ns NOT GLOB '0*'),
  host_binding_digest TEXT NOT NULL CHECK (length(host_binding_digest) = 64),
  runtime_binding_digest TEXT NOT NULL CHECK (length(runtime_binding_digest) = 64),
  policy_digest TEXT NOT NULL CHECK (length(policy_digest) = 64),
  result TEXT NOT NULL CHECK (result IN ('ON_TIME', 'LATE')),
  ledger_event_id TEXT NOT NULL REFERENCES ledger_events(event_id),
  ledger_event_hash TEXT NOT NULL CHECK (length(ledger_event_hash) = 64),
  receipt_json TEXT NOT NULL CHECK (json_valid(receipt_json)),
  created_at TEXT NOT NULL,
  UNIQUE (slot_id)
);

CREATE TRIGGER IF NOT EXISTS sector14_slot_admission_clock_exact
BEFORE INSERT ON sector14_slot_admission_clock_receipts
WHEN (SELECT count(*) FROM json_each(NEW.receipt_json)) <> 4
OR json_extract(NEW.receipt_json, '$.schema') IS NOT 'agng.sector14.slot-admission-clock-receipt.v1'
OR (SELECT count(*) FROM json_each(json_extract(NEW.receipt_json, '$.payload'))) <> 22
OR json_extract(NEW.receipt_json, '$.payload.protocol') IS NOT 'AGNG-SECTOR14-SLOT-ADMISSION-CLOCK/1.0'
OR json_extract(NEW.receipt_json, '$.payload.state') IS NOT 'SLOT_ADMISSION_CLOCK_DECIDED'
OR json_extract(NEW.receipt_json, '$.payload.slot_id') IS NOT NEW.slot_id
OR json_extract(NEW.receipt_json, '$.payload.sequence') IS NOT NEW.sequence
OR json_extract(NEW.receipt_json, '$.payload.boot_session_id') IS NOT NEW.boot_session_id
OR json_extract(NEW.receipt_json, '$.payload.slot_plan_digest') IS NOT NEW.slot_plan_digest
OR json_extract(NEW.receipt_json, '$.payload.local_triad_digest') IS NOT NEW.local_triad_digest
OR json_extract(NEW.receipt_json, '$.payload.root_attestation_digests.A0') IS NOT NEW.a0_attestation_digest
OR json_extract(NEW.receipt_json, '$.payload.root_attestation_digests.C0') IS NOT NEW.c0_attestation_digest
OR json_extract(NEW.receipt_json, '$.payload.root_attestation_digests.G0') IS NOT NEW.g0_attestation_digest
OR (SELECT count(*) FROM json_each(json_extract(NEW.receipt_json, '$.payload.root_attestation_digests'))) <> 3
OR json_extract(NEW.receipt_json, '$.payload.deadline_monotonic_ns') IS NOT NEW.deadline_monotonic_ns
OR json_extract(NEW.receipt_json, '$.payload.interval_ns') IS NOT NEW.interval_ns
OR json_extract(NEW.receipt_json, '$.payload.allowed_lateness_ns') IS NOT NEW.allowed_lateness_ns
OR json_extract(NEW.receipt_json, '$.payload.observed_monotonic_ns') IS NOT NEW.observed_monotonic_ns
OR json_extract(NEW.receipt_json, '$.payload.observed_utc') IS NOT NEW.observed_utc
OR json_extract(NEW.receipt_json, '$.payload.aen_event_head_sequence') IS NOT NEW.aen_event_head_sequence
OR json_extract(NEW.receipt_json, '$.payload.aen_event_head_digest') IS NOT NEW.aen_event_head_digest
OR json_extract(NEW.receipt_json, '$.payload.authorization_status_receipt_digest') IS NOT NEW.authorization_status_receipt_digest
OR json_extract(NEW.receipt_json, '$.payload.missed_intervals') IS NOT NEW.missed_intervals
OR json_extract(NEW.receipt_json, '$.payload.next_deadline_monotonic_ns') IS NOT NEW.next_deadline_monotonic_ns
OR json_extract(NEW.receipt_json, '$.payload.host_binding_digest') IS NOT NEW.host_binding_digest
OR json_extract(NEW.receipt_json, '$.payload.runtime_binding_digest') IS NOT NEW.runtime_binding_digest
OR json_extract(NEW.receipt_json, '$.payload.policy_digest') IS NOT NEW.policy_digest
OR json_extract(NEW.receipt_json, '$.payload.result') IS NOT NEW.result
OR json_extract(NEW.receipt_json, '$.signer.algorithm') IS NOT 'ED25519'
OR json_extract(NEW.receipt_json, '$.signature.state') IS NOT 'SIGNED'
OR json_extract(NEW.receipt_json, '$.signature.canonicalization') IS NOT 'AGNG_SORTED_JSON_UTF8_LF_V1'
OR NEW.interval_ns <> '3600000000000'
OR NEW.allowed_lateness_ns <> '120000000000'
OR length(NEW.deadline_monotonic_ns) > 18
OR length(NEW.observed_monotonic_ns) > 19
OR length(NEW.next_deadline_monotonic_ns) > 19
OR length(NEW.missed_intervals) > 19
OR (length(NEW.observed_monotonic_ns) = 19 AND NEW.observed_monotonic_ns > '9223372036854775807')
OR (length(NEW.next_deadline_monotonic_ns) = 19 AND NEW.next_deadline_monotonic_ns > '9223372036854775807')
OR (length(NEW.missed_intervals) = 19 AND NEW.missed_intervals > '9223372036854775807')
OR (
  NEW.result = 'ON_TIME' AND (
    CAST(NEW.observed_monotonic_ns AS INTEGER) > CAST(NEW.deadline_monotonic_ns AS INTEGER) + 120000000000
    OR NEW.missed_intervals <> '0'
    OR CAST(NEW.next_deadline_monotonic_ns AS INTEGER) <> CAST(NEW.deadline_monotonic_ns AS INTEGER) + 3600000000000
  )
)
OR (
  NEW.result = 'LATE' AND (
    CAST(NEW.observed_monotonic_ns AS INTEGER) <= CAST(NEW.deadline_monotonic_ns AS INTEGER) + 120000000000
    OR CAST(NEW.missed_intervals AS INTEGER) <> ((CAST(NEW.observed_monotonic_ns AS INTEGER) - CAST(NEW.deadline_monotonic_ns AS INTEGER) - 120000000000 - 1) / 3600000000000) + 1
    OR CAST(NEW.next_deadline_monotonic_ns AS INTEGER) <> CAST(NEW.deadline_monotonic_ns AS INTEGER) + CAST(NEW.missed_intervals AS INTEGER) * 3600000000000
  )
)
OR NOT EXISTS (
  SELECT 1
  FROM sector14_attestation_slots AS a0_slot
  JOIN sector14_attestation_slots AS c0_slot ON c0_slot.slot_id = a0_slot.slot_id AND c0_slot.root_id = 'C0'
  JOIN sector14_attestation_slots AS g0_slot ON g0_slot.slot_id = a0_slot.slot_id AND g0_slot.root_id = 'G0'
  JOIN sector14_hardware_attestations AS a0 ON a0.attestation_digest = NEW.a0_attestation_digest
  JOIN sector14_hardware_attestations AS c0 ON c0.attestation_digest = NEW.c0_attestation_digest
  JOIN sector14_hardware_attestations AS g0 ON g0.attestation_digest = NEW.g0_attestation_digest
  JOIN sector14_host_bindings AS binding ON binding.binding_id = a0_slot.binding_id
  JOIN sector14_authorization_status_receipts AS authority ON authority.receipt_digest = NEW.authorization_status_receipt_digest
  JOIN owner_authorizations AS activation_authorization ON activation_authorization.authorization_id = authority.activation_authorization_id
  JOIN sector14_authorization_state_events AS activation_state ON activation_state.state_event_digest = authority.activation_state_event_digest
  JOIN owner_authorizations AS standing_authorization ON standing_authorization.authorization_id = authority.standing_authorization_id
  JOIN sector14_authorization_state_events AS standing_state ON standing_state.state_event_digest = authority.standing_state_event_digest
  WHERE a0_slot.slot_id = NEW.slot_id AND a0_slot.root_id = 'A0'
    AND a0_slot.state = 'ADMITTED' AND c0_slot.state = 'ADMITTED' AND g0_slot.state = 'ADMITTED'
    AND a0.slot_id = NEW.slot_id AND a0.root_id = 'A0' AND a0.admission_state = 'ADMITTED'
    AND c0.slot_id = NEW.slot_id AND c0.root_id = 'C0' AND c0.admission_state = 'ADMITTED'
    AND g0.slot_id = NEW.slot_id AND g0.root_id = 'G0' AND g0.admission_state = 'ADMITTED'
    AND a0_slot.sequence = NEW.sequence AND c0_slot.sequence = NEW.sequence AND g0_slot.sequence = NEW.sequence
    AND a0_slot.boot_session_id = NEW.boot_session_id AND c0_slot.boot_session_id = NEW.boot_session_id AND g0_slot.boot_session_id = NEW.boot_session_id
    AND a0_slot.deadline_monotonic_ns = NEW.deadline_monotonic_ns AND c0_slot.deadline_monotonic_ns = NEW.deadline_monotonic_ns AND g0_slot.deadline_monotonic_ns = NEW.deadline_monotonic_ns
    AND a0_slot.host_binding_digest = NEW.host_binding_digest AND c0_slot.host_binding_digest = NEW.host_binding_digest AND g0_slot.host_binding_digest = NEW.host_binding_digest
    AND a0_slot.runtime_binding_digest = NEW.runtime_binding_digest AND c0_slot.runtime_binding_digest = NEW.runtime_binding_digest AND g0_slot.runtime_binding_digest = NEW.runtime_binding_digest
    AND a0_slot.aen_event_head_sequence = NEW.aen_event_head_sequence AND c0_slot.aen_event_head_sequence = NEW.aen_event_head_sequence AND g0_slot.aen_event_head_sequence = NEW.aen_event_head_sequence
    AND a0_slot.aen_event_head_digest = NEW.aen_event_head_digest AND c0_slot.aen_event_head_digest = NEW.aen_event_head_digest AND g0_slot.aen_event_head_digest = NEW.aen_event_head_digest
    AND binding.binding_digest = NEW.host_binding_digest AND binding.runtime_binding_digest = NEW.runtime_binding_digest AND binding.policy_digest = NEW.policy_digest AND binding.state = 'CURRENT'
    AND authority.purpose = 'SLOT_COMMIT'
    AND authority.effect_subject_type = 'LOCAL_TRIAD'
    AND authority.effect_subject_digest = NEW.local_triad_digest
    AND authority.binding_id = binding.binding_id
    AND authority.host_binding_digest = NEW.host_binding_digest
    AND authority.runtime_binding_digest = NEW.runtime_binding_digest
    AND authority.policy_digest = NEW.policy_digest
    AND authority.checked_boot_session_id = NEW.boot_session_id
    AND julianday(authority.checked_at_utc) <= julianday(NEW.observed_utc)
    AND CAST(authority.checked_monotonic_ns AS INTEGER) <= CAST(NEW.observed_monotonic_ns AS INTEGER)
    AND CAST(NEW.observed_monotonic_ns AS INTEGER) - CAST(authority.checked_monotonic_ns AS INTEGER) <= 300000000000
    AND authority.current_aen_event_head_sequence = NEW.aen_event_head_sequence
    AND authority.current_aen_event_head_digest = NEW.aen_event_head_digest
    AND activation_authorization.expires_at IS NOT NULL AND julianday(activation_authorization.expires_at) > julianday(NEW.observed_utc)
    AND standing_authorization.expires_at IS NOT NULL AND julianday(standing_authorization.expires_at) > julianday(NEW.observed_utc)
    AND activation_state.authorization_id = activation_authorization.authorization_id
    AND activation_state.binding_id = binding.binding_id
    AND activation_state.authorization_state = 'ACTIVE'
    AND activation_state.revocation_directive_digest IS NULL
    AND standing_state.authorization_id = standing_authorization.authorization_id
    AND standing_state.binding_id = binding.binding_id
    AND standing_state.authorization_state = 'ACTIVE'
    AND standing_state.revocation_directive_digest IS NULL
    AND NOT EXISTS (SELECT 1 FROM sector14_authorization_state_events AS later WHERE later.previous_state_event_digest = activation_state.state_event_digest)
    AND NOT EXISTS (SELECT 1 FROM sector14_authorization_state_events AS later WHERE later.previous_state_event_digest = standing_state.state_event_digest)
    AND CAST(a0.monotonic_continuous_ns AS INTEGER) <= CAST(NEW.observed_monotonic_ns AS INTEGER)
    AND CAST(c0.monotonic_continuous_ns AS INTEGER) <= CAST(NEW.observed_monotonic_ns AS INTEGER)
    AND CAST(g0.monotonic_continuous_ns AS INTEGER) <= CAST(NEW.observed_monotonic_ns AS INTEGER)
    AND NOT EXISTS (
      SELECT 1 FROM sector14_authorization_status_receipts AS newer
      WHERE newer.purpose = authority.purpose
        AND newer.effect_subject_digest = authority.effect_subject_digest
        AND newer.checked_boot_session_id = authority.checked_boot_session_id
        AND (length(newer.checked_monotonic_ns) > length(authority.checked_monotonic_ns)
          OR (length(newer.checked_monotonic_ns) = length(authority.checked_monotonic_ns) AND newer.checked_monotonic_ns > authority.checked_monotonic_ns))
    )
    AND EXISTS (
      SELECT 1 FROM json_each(binding.binding_json, '$.aen.root_endpoints') AS endpoint
      WHERE json_extract(endpoint.value, '$.root_id') = 'MINI/G0'
        AND json_extract(endpoint.value, '$.receipt_verification_algorithm') = 'ED25519'
        AND json_extract(endpoint.value, '$.receipt_verification_public_key_fingerprint_sha256') = json_extract(NEW.receipt_json, '$.signer.public_key_fingerprint_sha256')
    )
)
OR NOT EXISTS (
  SELECT 1 FROM ledger_events AS event
  WHERE event.event_id = NEW.ledger_event_id
    AND event.event_hash = NEW.ledger_event_hash
    AND event.actor = 'MINI/G0'
    AND event.event_type = 'SECTOR14_SLOT_ADMISSION_CLOCK_DECIDED'
    AND event.subject_type = 'SECTOR14_LOCAL_TRIAD'
    AND event.subject_id = NEW.local_triad_digest
    AND event.payload_digest = NEW.receipt_digest
)
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_EXACT_SLOT_ADMISSION_CLOCK_RECEIPT_REQUIRED');
END;

CREATE TRIGGER IF NOT EXISTS sector14_slot_clock_no_update BEFORE UPDATE ON sector14_slot_admission_clock_receipts BEGIN SELECT RAISE(ABORT, 'sector14_slot_admission_clock_receipts is append-only'); END;
CREATE TRIGGER IF NOT EXISTS sector14_slot_clock_no_delete BEFORE DELETE ON sector14_slot_admission_clock_receipts BEGIN SELECT RAISE(ABORT, 'sector14_slot_admission_clock_receipts is append-only'); END;

-- Append-only compare-and-swap from the consumed pending directive to the
-- exact successor derived from the committed triad's next deadline.
CREATE TABLE IF NOT EXISTS sector14_slot_directive_advancements (
  advancement_digest TEXT PRIMARY KEY CHECK (length(advancement_digest) = 64 AND advancement_digest NOT GLOB '*[^0-9a-f]*'),
  consumed_slot_directive_digest TEXT NOT NULL UNIQUE REFERENCES sector14_durable_slot_directives(directive_digest),
  consumed_cadence_index TEXT NOT NULL CHECK (consumed_cadence_index GLOB '[0-9]*' AND consumed_cadence_index NOT GLOB '*[^0-9]*' AND (consumed_cadence_index = '0' OR consumed_cadence_index NOT GLOB '0*')),
  slot_id TEXT NOT NULL UNIQUE,
  slot_plan_digest TEXT NOT NULL UNIQUE CHECK (length(slot_plan_digest) = 64 AND slot_plan_digest NOT GLOB '*[^0-9a-f]*'),
  slot_admission_clock_receipt_digest TEXT NOT NULL UNIQUE REFERENCES sector14_slot_admission_clock_receipts(receipt_digest),
  successor_slot_directive_digest TEXT NOT NULL UNIQUE REFERENCES sector14_durable_slot_directives(directive_digest),
  successor_slot_id TEXT NOT NULL UNIQUE,
  successor_cadence_index TEXT NOT NULL CHECK (successor_cadence_index GLOB '[0-9]*' AND successor_cadence_index NOT GLOB '*[^0-9]*' AND successor_cadence_index NOT GLOB '0*'),
  successor_deadline_monotonic_ns TEXT NOT NULL CHECK (successor_deadline_monotonic_ns GLOB '[0-9]*' AND successor_deadline_monotonic_ns NOT GLOB '*[^0-9]*' AND successor_deadline_monotonic_ns NOT GLOB '0*'),
  g0_writer_binding_digest TEXT NOT NULL CHECK (length(g0_writer_binding_digest) = 64 AND g0_writer_binding_digest NOT GLOB '*[^0-9a-f]*'),
  ledger_event_id TEXT NOT NULL REFERENCES ledger_events(event_id),
  ledger_event_hash TEXT NOT NULL CHECK (length(ledger_event_hash) = 64 AND ledger_event_hash NOT GLOB '*[^0-9a-f]*'),
  advancement_json TEXT NOT NULL CHECK (json_valid(advancement_json)),
  created_at TEXT NOT NULL,
  CHECK (consumed_slot_directive_digest <> successor_slot_directive_digest),
  CHECK (slot_id <> successor_slot_id)
);

CREATE TRIGGER IF NOT EXISTS sector14_slot_directive_advancement_exact
BEFORE INSERT ON sector14_slot_directive_advancements
WHEN (SELECT count(*) FROM json_each(NEW.advancement_json)) <> 13
OR json_extract(NEW.advancement_json, '$.schema') IS NOT 'agng.sector14.slot-directive-advancement.v1'
OR json_extract(NEW.advancement_json, '$.state') IS NOT 'SLOT_DIRECTIVE_CONSUMED_SUCCESSOR_PERSISTED'
OR json_extract(NEW.advancement_json, '$.consumed_slot_directive_digest') IS NOT NEW.consumed_slot_directive_digest
OR json_extract(NEW.advancement_json, '$.consumed_cadence_index') IS NOT NEW.consumed_cadence_index
OR json_extract(NEW.advancement_json, '$.slot_id') IS NOT NEW.slot_id
OR json_extract(NEW.advancement_json, '$.slot_plan_digest') IS NOT NEW.slot_plan_digest
OR json_extract(NEW.advancement_json, '$.slot_admission_clock_receipt_digest') IS NOT NEW.slot_admission_clock_receipt_digest
OR json_extract(NEW.advancement_json, '$.successor_slot_directive_digest') IS NOT NEW.successor_slot_directive_digest
OR json_extract(NEW.advancement_json, '$.successor_slot_id') IS NOT NEW.successor_slot_id
OR json_extract(NEW.advancement_json, '$.successor_cadence_index') IS NOT NEW.successor_cadence_index
OR json_extract(NEW.advancement_json, '$.successor_deadline_monotonic_ns') IS NOT NEW.successor_deadline_monotonic_ns
OR json_extract(NEW.advancement_json, '$.g0_writer_binding_digest') IS NOT NEW.g0_writer_binding_digest
OR json_extract(NEW.advancement_json, '$.advancement_digest') IS NOT NEW.advancement_digest
OR NOT (
  length(NEW.successor_cadence_index) > length(NEW.consumed_cadence_index)
  OR (length(NEW.successor_cadence_index) = length(NEW.consumed_cadence_index)
      AND NEW.successor_cadence_index > NEW.consumed_cadence_index)
)
OR NOT EXISTS (
  SELECT 1
  FROM sector14_durable_slot_directives AS consumed
  JOIN sector14_slot_admission_clock_receipts AS clock
    ON clock.receipt_digest = NEW.slot_admission_clock_receipt_digest
  JOIN sector14_durable_slot_directives AS successor
    ON successor.directive_digest = NEW.successor_slot_directive_digest
  JOIN sector14_attestation_slots AS a0 ON a0.slot_id = consumed.slot_id AND a0.root_id = 'A0'
  JOIN sector14_attestation_slots AS c0 ON c0.slot_id = consumed.slot_id AND c0.root_id = 'C0'
  JOIN sector14_attestation_slots AS g0 ON g0.slot_id = consumed.slot_id AND g0.root_id = 'G0'
  WHERE consumed.directive_digest = NEW.consumed_slot_directive_digest
    AND consumed.slot_id = NEW.slot_id
    AND consumed.cadence_index = NEW.consumed_cadence_index
    AND consumed.g0_writer_binding_digest = NEW.g0_writer_binding_digest
    AND clock.slot_id = NEW.slot_id
    AND clock.slot_plan_digest = NEW.slot_plan_digest
    AND clock.deadline_monotonic_ns = consumed.deadline_monotonic_ns
    AND clock.next_deadline_monotonic_ns = NEW.successor_deadline_monotonic_ns
    AND clock.host_binding_digest = consumed.host_binding_digest
    AND clock.runtime_binding_digest = consumed.runtime_binding_digest
    AND clock.policy_digest = consumed.policy_digest
    AND a0.slot_directive_digest = consumed.directive_digest
    AND c0.slot_directive_digest = consumed.directive_digest
    AND g0.slot_directive_digest = consumed.directive_digest
    AND successor.slot_id = NEW.successor_slot_id
    AND successor.cadence_index = NEW.successor_cadence_index
    AND successor.deadline_monotonic_ns = NEW.successor_deadline_monotonic_ns
    AND successor.host_id = consumed.host_id
    AND successor.boot_session_id = consumed.boot_session_id
    AND successor.binding_id = consumed.binding_id
    AND successor.host_binding_digest = consumed.host_binding_digest
    AND successor.runtime_binding_digest = consumed.runtime_binding_digest
    AND successor.policy_digest = consumed.policy_digest
    AND successor.g0_writer_binding_digest = consumed.g0_writer_binding_digest
    AND successor.cadence_anchor_monotonic_ns = consumed.cadence_anchor_monotonic_ns
    AND successor.signer_key_fingerprint = consumed.signer_key_fingerprint
    AND successor.aen_epoch_id = consumed.aen_epoch_id
    AND (length(successor.aen_fence) > length(consumed.aen_fence)
      OR (length(successor.aen_fence) = length(consumed.aen_fence)
        AND successor.aen_fence >= consumed.aen_fence))
    AND (length(successor.aen_event_head_sequence) > length(consumed.aen_event_head_sequence)
      OR (length(successor.aen_event_head_sequence) = length(consumed.aen_event_head_sequence)
        AND successor.aen_event_head_sequence >= consumed.aen_event_head_sequence))
    AND (successor.aen_event_head_sequence <> consumed.aen_event_head_sequence
      OR successor.aen_event_head_digest = consumed.aen_event_head_digest)
    AND successor.chain_id = consumed.chain_id
    AND (length(successor.finalized_height) > length(consumed.finalized_height)
      OR (length(successor.finalized_height) = length(consumed.finalized_height)
        AND successor.finalized_height >= consumed.finalized_height))
    AND (successor.finalized_height <> consumed.finalized_height
      OR successor.finalized_block_hash = consumed.finalized_block_hash)
)
OR NOT EXISTS (
  SELECT 1 FROM ledger_events AS event
  WHERE event.event_id = NEW.ledger_event_id
    AND event.event_hash = NEW.ledger_event_hash
    AND event.actor = 'MINI/G0'
    AND event.event_type = 'SECTOR14_SLOT_DIRECTIVE_ADVANCED'
    AND event.subject_type = 'SECTOR14_SLOT_DIRECTIVE_ADVANCEMENT'
    AND event.subject_id = NEW.advancement_digest
    AND event.payload_digest = NEW.advancement_digest
)
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_SLOT_DIRECTIVE_CAS_CONFLICT');
END;

CREATE TRIGGER IF NOT EXISTS sector14_slot_directive_advancements_no_update
BEFORE UPDATE ON sector14_slot_directive_advancements BEGIN
  SELECT RAISE(ABORT, 'sector14_slot_directive_advancements is append-only');
END;
CREATE TRIGGER IF NOT EXISTS sector14_slot_directive_advancements_no_delete
BEFORE DELETE ON sector14_slot_directive_advancements BEGIN
  SELECT RAISE(ABORT, 'sector14_slot_directive_advancements is append-only');
END;

-- A signature/postcheck can be locally green yet miss the atomic G0 commit
-- deadline. The effective RED downgrade is represented by this typed,
-- append-only, canonically journaled timing receipt; the original postcheck is
-- never rewritten. Runtime RED advancement must join this exact record.
CREATE TABLE IF NOT EXISTS sector14_commit_timing_receipts (
  receipt_digest TEXT PRIMARY KEY CHECK (length(receipt_digest) = 64),
  assurance_profile TEXT NOT NULL CHECK (assurance_profile = 'HOST_ASSISTED_HARDWARE_BACKED_ATTESTATION_NOT_CONFIDENTIAL_TEE'),
  slot_id TEXT NOT NULL,
  root_id TEXT NOT NULL CHECK (root_id IN ('A0', 'C0', 'G0')),
  sequence TEXT NOT NULL CHECK (sequence GLOB '[0-9]*' AND sequence NOT GLOB '*[^0-9]*' AND sequence NOT GLOB '0*'),
  attestation_digest TEXT NOT NULL REFERENCES sector14_hardware_attestations(attestation_digest),
  signed_request_digest TEXT NOT NULL CHECK (length(signed_request_digest) = 64),
  postcheck_receipt_digest TEXT NOT NULL REFERENCES sector14_postcheck_receipts(receipt_digest),
  previous_attestation_digest TEXT NOT NULL CHECK (previous_attestation_digest = 'GENESIS' OR length(previous_attestation_digest) = 64),
  host_binding_digest TEXT NOT NULL CHECK (length(host_binding_digest) = 64),
  runtime_binding_digest TEXT NOT NULL CHECK (length(runtime_binding_digest) = 64),
  policy_digest TEXT NOT NULL CHECK (length(policy_digest) = 64),
  deadline_monotonic_ns TEXT NOT NULL CHECK (deadline_monotonic_ns GLOB '[0-9]*' AND deadline_monotonic_ns NOT GLOB '*[^0-9]*' AND (deadline_monotonic_ns = '0' OR deadline_monotonic_ns NOT GLOB '0*')),
  signed_observed_monotonic_ns TEXT NOT NULL CHECK (signed_observed_monotonic_ns GLOB '[0-9]*' AND signed_observed_monotonic_ns NOT GLOB '*[^0-9]*' AND (signed_observed_monotonic_ns = '0' OR signed_observed_monotonic_ns NOT GLOB '0*')),
  observed_monotonic_ns TEXT NOT NULL CHECK (observed_monotonic_ns GLOB '[0-9]*' AND observed_monotonic_ns NOT GLOB '*[^0-9]*' AND (observed_monotonic_ns = '0' OR observed_monotonic_ns NOT GLOB '0*')),
  interval_ns TEXT NOT NULL CHECK (interval_ns GLOB '[0-9]*' AND interval_ns NOT GLOB '*[^0-9]*' AND interval_ns NOT GLOB '0*'),
  allowed_lateness_ns TEXT NOT NULL CHECK (allowed_lateness_ns GLOB '[0-9]*' AND allowed_lateness_ns NOT GLOB '*[^0-9]*' AND (allowed_lateness_ns = '0' OR allowed_lateness_ns NOT GLOB '0*')),
  missed_intervals TEXT NOT NULL CHECK (missed_intervals GLOB '[0-9]*' AND missed_intervals NOT GLOB '*[^0-9]*' AND missed_intervals NOT GLOB '0*'),
  next_deadline_monotonic_ns TEXT NOT NULL CHECK (next_deadline_monotonic_ns GLOB '[0-9]*' AND next_deadline_monotonic_ns NOT GLOB '*[^0-9]*' AND next_deadline_monotonic_ns NOT GLOB '0*'),
  state TEXT NOT NULL CHECK (state = 'LOCAL_HW_RED_COMMIT_DEADLINE_EXPIRED'),
  ledger_event_id TEXT NOT NULL REFERENCES ledger_events(event_id),
  ledger_event_hash TEXT NOT NULL CHECK (length(ledger_event_hash) = 64),
  receipt_json TEXT NOT NULL CHECK (json_valid(receipt_json)),
  created_at TEXT NOT NULL,
  FOREIGN KEY (slot_id, root_id) REFERENCES sector14_attestation_slots(slot_id, root_id),
  UNIQUE (slot_id, root_id)
);

CREATE TRIGGER IF NOT EXISTS sector14_commit_timing_receipt_requires_exact_late_admission
BEFORE INSERT ON sector14_commit_timing_receipts
WHEN json_extract(NEW.receipt_json, '$.schema') IS NOT 'agng.sector14.commit-timing-receipt.v1'
OR json_extract(NEW.receipt_json, '$.assurance_profile') IS NOT NEW.assurance_profile
OR json_extract(NEW.receipt_json, '$.slot_id') IS NOT NEW.slot_id
OR json_extract(NEW.receipt_json, '$.root_id') IS NOT NEW.root_id
OR json_extract(NEW.receipt_json, '$.sequence') IS NOT NEW.sequence
OR json_extract(NEW.receipt_json, '$.attestation_digest') IS NOT NEW.attestation_digest
OR json_extract(NEW.receipt_json, '$.signed_request_digest') IS NOT NEW.signed_request_digest
OR json_extract(NEW.receipt_json, '$.postcheck_receipt_digest') IS NOT NEW.postcheck_receipt_digest
OR json_extract(NEW.receipt_json, '$.previous_attestation_digest') IS NOT NEW.previous_attestation_digest
OR json_extract(NEW.receipt_json, '$.host_binding_digest') IS NOT NEW.host_binding_digest
OR json_extract(NEW.receipt_json, '$.runtime_binding_digest') IS NOT NEW.runtime_binding_digest
OR json_extract(NEW.receipt_json, '$.policy_digest') IS NOT NEW.policy_digest
OR json_extract(NEW.receipt_json, '$.deadline_monotonic_ns') IS NOT NEW.deadline_monotonic_ns
OR json_extract(NEW.receipt_json, '$.signed_observed_monotonic_ns') IS NOT NEW.signed_observed_monotonic_ns
OR json_extract(NEW.receipt_json, '$.observed_monotonic_ns') IS NOT NEW.observed_monotonic_ns
OR json_extract(NEW.receipt_json, '$.interval_ns') IS NOT NEW.interval_ns
OR json_extract(NEW.receipt_json, '$.allowed_lateness_ns') IS NOT NEW.allowed_lateness_ns
OR json_extract(NEW.receipt_json, '$.missed_intervals') IS NOT NEW.missed_intervals
OR json_extract(NEW.receipt_json, '$.next_deadline_monotonic_ns') IS NOT NEW.next_deadline_monotonic_ns
OR json_extract(NEW.receipt_json, '$.state') IS NOT NEW.state
OR (SELECT count(*) FROM json_each(NEW.receipt_json)) <> 20
-- SQLite INTEGER arithmetic is exact here. The explicit bounds prevent
-- saturation while covering more than thirty years of continuous M4 uptime.
OR length(NEW.deadline_monotonic_ns) > 18
OR length(NEW.allowed_lateness_ns) > 18
OR length(NEW.interval_ns) > 18
OR length(NEW.signed_observed_monotonic_ns) > 19
OR length(NEW.observed_monotonic_ns) > 19
OR length(NEW.next_deadline_monotonic_ns) > 19
OR length(NEW.missed_intervals) > 19
OR (length(NEW.signed_observed_monotonic_ns) = 19 AND NEW.signed_observed_monotonic_ns > '9223372036854775807')
OR (length(NEW.observed_monotonic_ns) = 19 AND NEW.observed_monotonic_ns > '9223372036854775807')
OR (length(NEW.next_deadline_monotonic_ns) = 19 AND NEW.next_deadline_monotonic_ns > '9223372036854775807')
OR (length(NEW.missed_intervals) = 19 AND NEW.missed_intervals > '9223372036854775807')
OR CAST(NEW.interval_ns AS INTEGER) < 1
OR CAST(NEW.missed_intervals AS INTEGER) < 1
OR CAST(NEW.deadline_monotonic_ns AS INTEGER) + CAST(NEW.allowed_lateness_ns AS INTEGER) >= 9223372036854775807
OR CAST(NEW.observed_monotonic_ns AS INTEGER) <= CAST(NEW.deadline_monotonic_ns AS INTEGER) + CAST(NEW.allowed_lateness_ns AS INTEGER)
OR CAST(NEW.observed_monotonic_ns AS INTEGER) < CAST(NEW.signed_observed_monotonic_ns AS INTEGER)
OR CAST(NEW.missed_intervals AS INTEGER) <> (
  (CAST(NEW.observed_monotonic_ns AS INTEGER) - CAST(NEW.deadline_monotonic_ns AS INTEGER) - CAST(NEW.allowed_lateness_ns AS INTEGER) - 1)
  / CAST(NEW.interval_ns AS INTEGER)
) + 1
OR CAST(NEW.missed_intervals AS INTEGER) > (
  (9223372036854775807 - CAST(NEW.deadline_monotonic_ns AS INTEGER)) / CAST(NEW.interval_ns AS INTEGER)
)
OR CAST(NEW.next_deadline_monotonic_ns AS INTEGER) <>
  CAST(NEW.deadline_monotonic_ns AS INTEGER) + CAST(NEW.missed_intervals AS INTEGER) * CAST(NEW.interval_ns AS INTEGER)
OR NOT EXISTS (
  SELECT 1
  FROM sector14_attestation_slots AS slot
  JOIN sector14_hardware_attestations AS attestation
    ON attestation.attestation_digest = NEW.attestation_digest
  JOIN sector14_postcheck_receipts AS postcheck
    ON postcheck.receipt_digest = NEW.postcheck_receipt_digest
  JOIN sector14_host_bindings AS binding
    ON binding.binding_id = attestation.binding_id
  WHERE slot.slot_id = NEW.slot_id
    AND slot.root_id = NEW.root_id
    AND slot.sequence = NEW.sequence
    AND slot.deadline_monotonic_ns = NEW.deadline_monotonic_ns
    AND slot.previous_continuity_kind = 'ADMITTED_ATTESTATION'
    AND slot.previous_continuity_digest = NEW.previous_attestation_digest
    AND slot.host_binding_digest = NEW.host_binding_digest
    AND slot.runtime_binding_digest = NEW.runtime_binding_digest
    AND slot.state = 'ADMITTED'
    AND attestation.slot_id = NEW.slot_id
    AND attestation.root_id = NEW.root_id
    AND attestation.signed_request_digest = NEW.signed_request_digest
    AND attestation.postcheck_receipt_digest = NEW.postcheck_receipt_digest
    AND attestation.host_binding_digest = NEW.host_binding_digest
    AND attestation.runtime_binding_digest = NEW.runtime_binding_digest
    AND attestation.monotonic_continuous_ns = NEW.signed_observed_monotonic_ns
    AND attestation.admission_state = 'ADMITTED'
    AND binding.binding_digest = NEW.host_binding_digest
    AND binding.runtime_binding_digest = NEW.runtime_binding_digest
    AND json_type(binding.binding_json, '$.clock.interval_seconds') = 'integer'
    AND json_type(binding.binding_json, '$.clock.allowed_lateness_seconds') = 'integer'
    AND CAST(NEW.interval_ns AS INTEGER) = json_extract(binding.binding_json, '$.clock.interval_seconds') * 1000000000
    AND CAST(NEW.allowed_lateness_ns AS INTEGER) = json_extract(binding.binding_json, '$.clock.allowed_lateness_seconds') * 1000000000
    AND postcheck.slot_id = NEW.slot_id
    AND postcheck.root_id = NEW.root_id
    AND postcheck.sequence = NEW.sequence
    AND postcheck.signed_request_digest = NEW.signed_request_digest
    AND postcheck.attestation_digest = NEW.attestation_digest
    AND postcheck.runtime_binding_digest = NEW.runtime_binding_digest
    AND EXISTS (
      SELECT 1 FROM sector14_precheck_receipts AS precheck
      WHERE precheck.receipt_digest = attestation.precheck_receipt_digest
        AND precheck.policy_digest = NEW.policy_digest
        AND precheck.runtime_binding_digest = NEW.runtime_binding_digest
    )
)
OR NOT EXISTS (
  SELECT 1 FROM ledger_events AS event
  WHERE event.event_id = NEW.ledger_event_id
    AND event.event_hash = NEW.ledger_event_hash
    AND event.actor = 'MINI/G0'
    AND event.event_type = 'SECTOR14_COMMIT_DEADLINE_EXPIRED'
    AND event.subject_type = 'SECTOR14_COMMIT_TIMING_RECEIPT'
    AND event.subject_id = NEW.receipt_digest
    AND event.payload_digest = NEW.receipt_digest
)
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_COMMIT_TIMING_RECEIPT_EXACT_LATE_ADMISSION_REQUIRED');
END;

-- Canonical gap continuity uses the exact three executable records validated by
-- src/gap.mjs. Every digest is computed by the measured G0 adapter over the
-- AGNG canonical JSON line before this transaction; SQLite binds every typed
-- field and the exact MINI/G0 ledger event, but does not pretend to implement
-- SHA-256 itself.
CREATE TABLE IF NOT EXISTS sector14_gap_receipts (
  receipt_digest TEXT PRIMARY KEY CHECK (length(receipt_digest) = 64 AND receipt_digest NOT GLOB '*[^0-9a-f]*'),
  assurance_profile TEXT NOT NULL CHECK (assurance_profile = 'HOST_ASSISTED_HARDWARE_BACKED_ATTESTATION_NOT_CONFIDENTIAL_TEE'),
  host_id TEXT NOT NULL,
  host_binding_digest TEXT NOT NULL CHECK (length(host_binding_digest) = 64 AND host_binding_digest NOT GLOB '*[^0-9a-f]*'),
  runtime_binding_digest TEXT NOT NULL CHECK (length(runtime_binding_digest) = 64 AND runtime_binding_digest NOT GLOB '*[^0-9a-f]*'),
  policy_digest TEXT NOT NULL CHECK (length(policy_digest) = 64 AND policy_digest NOT GLOB '*[^0-9a-f]*'),
  root_id TEXT NOT NULL CHECK (root_id IN ('A0', 'C0', 'G0')),
  previous_boot_session_id TEXT NOT NULL,
  current_boot_session_id TEXT NOT NULL,
  previous_slot_id TEXT,
  current_slot_id TEXT NOT NULL,
  previous_sequence TEXT NOT NULL CHECK (previous_sequence GLOB '[0-9]*' AND previous_sequence NOT GLOB '*[^0-9]*' AND (previous_sequence = '0' OR previous_sequence NOT GLOB '0*')),
  current_sequence TEXT NOT NULL CHECK (current_sequence GLOB '[0-9]*' AND current_sequence NOT GLOB '*[^0-9]*' AND current_sequence NOT GLOB '0*'),
  -- Typed predecessor: an admitted hardware attestation or an admitted root
  -- gap.  It cannot be a foreign key to either table because the evidence
  -- union is intentionally closed by the exact trigger below.
  previous_continuity_kind TEXT NOT NULL CHECK (previous_continuity_kind IN ('GENESIS', 'ADMITTED_ATTESTATION', 'ROOT_GAP')),
  previous_continuity_digest TEXT NOT NULL CHECK (previous_continuity_digest = 'GENESIS' OR (length(previous_continuity_digest) = 64 AND previous_continuity_digest NOT GLOB '*[^0-9a-f]*')),
  expected_deadline_monotonic_ns TEXT NOT NULL CHECK (expected_deadline_monotonic_ns GLOB '[0-9]*' AND expected_deadline_monotonic_ns NOT GLOB '*[^0-9]*' AND (expected_deadline_monotonic_ns = '0' OR expected_deadline_monotonic_ns NOT GLOB '0*')),
  observed_monotonic_ns TEXT NOT NULL CHECK (observed_monotonic_ns GLOB '[0-9]*' AND observed_monotonic_ns NOT GLOB '*[^0-9]*' AND (observed_monotonic_ns = '0' OR observed_monotonic_ns NOT GLOB '0*')),
  observed_utc TEXT NOT NULL,
  interval_ns TEXT NOT NULL CHECK (interval_ns GLOB '[0-9]*' AND interval_ns NOT GLOB '*[^0-9]*' AND interval_ns NOT GLOB '0*'),
  allowed_lateness_ns TEXT NOT NULL CHECK (allowed_lateness_ns GLOB '[0-9]*' AND allowed_lateness_ns NOT GLOB '*[^0-9]*' AND (allowed_lateness_ns = '0' OR allowed_lateness_ns NOT GLOB '0*')),
  missed_intervals TEXT NOT NULL CHECK (missed_intervals GLOB '[0-9]*' AND missed_intervals NOT GLOB '*[^0-9]*' AND missed_intervals NOT GLOB '0*'),
  aen_epoch_id TEXT NOT NULL REFERENCES epochs(epoch_id),
  aen_fence TEXT NOT NULL CHECK (aen_fence GLOB '[0-9]*' AND aen_fence NOT GLOB '*[^0-9]*' AND (aen_fence = '0' OR aen_fence NOT GLOB '0*')),
  aen_event_head_sequence TEXT NOT NULL CHECK (aen_event_head_sequence GLOB '[0-9]*' AND aen_event_head_sequence NOT GLOB '*[^0-9]*' AND (aen_event_head_sequence = '0' OR aen_event_head_sequence NOT GLOB '0*')),
  aen_event_head_digest TEXT NOT NULL CHECK (length(aen_event_head_digest) = 64 AND aen_event_head_digest NOT GLOB '*[^0-9a-f]*'),
  reason TEXT NOT NULL CHECK (reason IN ('SLEEP_RESUME', 'PROCESS_DOWN', 'POWER_CYCLE', 'REBOOT', 'WATCHDOG_MISS', 'COMMIT_DEADLINE_EXPIRED', 'STALE_EXECUTION_BINDING', 'UNKNOWN')),
  state TEXT NOT NULL CHECK (state = 'LOCAL_HW_RED'),
  ledger_event_id TEXT NOT NULL REFERENCES ledger_events(event_id),
  ledger_event_hash TEXT NOT NULL CHECK (length(ledger_event_hash) = 64 AND ledger_event_hash NOT GLOB '*[^0-9a-f]*'),
  receipt_json TEXT NOT NULL CHECK (json_valid(receipt_json)),
  created_at TEXT NOT NULL,
  UNIQUE (root_id, current_slot_id)
);

CREATE TABLE IF NOT EXISTS sector14_aggregate_gap_receipts (
  receipt_digest TEXT PRIMARY KEY CHECK (length(receipt_digest) = 64 AND receipt_digest NOT GLOB '*[^0-9a-f]*'),
  assurance_profile TEXT NOT NULL CHECK (assurance_profile = 'HOST_ASSISTED_HARDWARE_BACKED_ATTESTATION_NOT_CONFIDENTIAL_TEE'),
  host_id TEXT NOT NULL,
  host_binding_digest TEXT NOT NULL CHECK (length(host_binding_digest) = 64 AND host_binding_digest NOT GLOB '*[^0-9a-f]*'),
  runtime_binding_digest TEXT NOT NULL CHECK (length(runtime_binding_digest) = 64 AND runtime_binding_digest NOT GLOB '*[^0-9a-f]*'),
  policy_digest TEXT NOT NULL CHECK (length(policy_digest) = 64 AND policy_digest NOT GLOB '*[^0-9a-f]*'),
  previous_boot_session_id TEXT NOT NULL,
  current_boot_session_id TEXT NOT NULL,
  current_slot_id TEXT NOT NULL UNIQUE,
  a0_gap_receipt_digest TEXT NOT NULL UNIQUE REFERENCES sector14_gap_receipts(receipt_digest),
  c0_gap_receipt_digest TEXT NOT NULL UNIQUE REFERENCES sector14_gap_receipts(receipt_digest),
  g0_gap_receipt_digest TEXT NOT NULL UNIQUE REFERENCES sector14_gap_receipts(receipt_digest),
  aen_epoch_id TEXT NOT NULL REFERENCES epochs(epoch_id),
  aen_fence TEXT NOT NULL CHECK (aen_fence GLOB '[0-9]*' AND aen_fence NOT GLOB '*[^0-9]*' AND (aen_fence = '0' OR aen_fence NOT GLOB '0*')),
  aen_event_head_sequence TEXT NOT NULL CHECK (aen_event_head_sequence GLOB '[0-9]*' AND aen_event_head_sequence NOT GLOB '*[^0-9]*' AND (aen_event_head_sequence = '0' OR aen_event_head_sequence NOT GLOB '0*')),
  aen_event_head_digest TEXT NOT NULL CHECK (length(aen_event_head_digest) = 64 AND aen_event_head_digest NOT GLOB '*[^0-9a-f]*'),
  observed_utc TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('SLEEP_RESUME', 'PROCESS_DOWN', 'POWER_CYCLE', 'REBOOT', 'WATCHDOG_MISS', 'COMMIT_DEADLINE_EXPIRED', 'STALE_EXECUTION_BINDING', 'UNKNOWN')),
  state TEXT NOT NULL CHECK (state = 'LOCAL_TRIAD_RED_GAP'),
  ledger_event_id TEXT NOT NULL REFERENCES ledger_events(event_id),
  ledger_event_hash TEXT NOT NULL CHECK (length(ledger_event_hash) = 64 AND ledger_event_hash NOT GLOB '*[^0-9a-f]*'),
  receipt_json TEXT NOT NULL CHECK (json_valid(receipt_json)),
  created_at TEXT NOT NULL,
  CHECK (a0_gap_receipt_digest <> c0_gap_receipt_digest AND a0_gap_receipt_digest <> g0_gap_receipt_digest AND c0_gap_receipt_digest <> g0_gap_receipt_digest)
);

CREATE TABLE IF NOT EXISTS sector14_boot_transitions (
  transition_digest TEXT PRIMARY KEY CHECK (length(transition_digest) = 64 AND transition_digest NOT GLOB '*[^0-9a-f]*'),
  assurance_profile TEXT NOT NULL CHECK (assurance_profile = 'HOST_ASSISTED_HARDWARE_BACKED_ATTESTATION_NOT_CONFIDENTIAL_TEE'),
  host_id TEXT NOT NULL,
  host_binding_digest TEXT NOT NULL CHECK (length(host_binding_digest) = 64 AND host_binding_digest NOT GLOB '*[^0-9a-f]*'),
  runtime_binding_digest TEXT NOT NULL CHECK (length(runtime_binding_digest) = 64 AND runtime_binding_digest NOT GLOB '*[^0-9a-f]*'),
  policy_digest TEXT NOT NULL CHECK (length(policy_digest) = 64 AND policy_digest NOT GLOB '*[^0-9a-f]*'),
  previous_boot_session_id TEXT NOT NULL,
  current_boot_session_id TEXT NOT NULL,
  a0_previous_continuity_kind TEXT NOT NULL CHECK (a0_previous_continuity_kind IN ('ADMITTED_ATTESTATION', 'ROOT_GAP')),
  a0_previous_continuity_digest TEXT NOT NULL CHECK (length(a0_previous_continuity_digest) = 64 AND a0_previous_continuity_digest NOT GLOB '*[^0-9a-f]*'),
  a0_previous_slot_id TEXT NOT NULL,
  c0_previous_continuity_kind TEXT NOT NULL CHECK (c0_previous_continuity_kind IN ('ADMITTED_ATTESTATION', 'ROOT_GAP')),
  c0_previous_continuity_digest TEXT NOT NULL CHECK (length(c0_previous_continuity_digest) = 64 AND c0_previous_continuity_digest NOT GLOB '*[^0-9a-f]*'),
  c0_previous_slot_id TEXT NOT NULL,
  g0_previous_continuity_kind TEXT NOT NULL CHECK (g0_previous_continuity_kind IN ('ADMITTED_ATTESTATION', 'ROOT_GAP')),
  g0_previous_continuity_digest TEXT NOT NULL CHECK (length(g0_previous_continuity_digest) = 64 AND g0_previous_continuity_digest NOT GLOB '*[^0-9a-f]*'),
  g0_previous_slot_id TEXT NOT NULL,
  aggregate_gap_receipt_digest TEXT NOT NULL UNIQUE REFERENCES sector14_aggregate_gap_receipts(receipt_digest),
  aen_epoch_id TEXT NOT NULL REFERENCES epochs(epoch_id),
  aen_fence TEXT NOT NULL CHECK (aen_fence GLOB '[0-9]*' AND aen_fence NOT GLOB '*[^0-9]*' AND (aen_fence = '0' OR aen_fence NOT GLOB '0*')),
  aen_event_head_sequence TEXT NOT NULL CHECK (aen_event_head_sequence GLOB '[0-9]*' AND aen_event_head_sequence NOT GLOB '*[^0-9]*' AND (aen_event_head_sequence = '0' OR aen_event_head_sequence NOT GLOB '0*')),
  aen_event_head_digest TEXT NOT NULL CHECK (length(aen_event_head_digest) = 64 AND aen_event_head_digest NOT GLOB '*[^0-9a-f]*'),
  reason TEXT NOT NULL CHECK (reason IN ('REBOOT', 'POWER_CYCLE')),
  observed_utc TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state = 'LOCAL_HW_RED_BOOT_TRANSITION'),
  ledger_event_id TEXT NOT NULL REFERENCES ledger_events(event_id),
  ledger_event_hash TEXT NOT NULL CHECK (length(ledger_event_hash) = 64 AND ledger_event_hash NOT GLOB '*[^0-9a-f]*'),
  transition_json TEXT NOT NULL CHECK (json_valid(transition_json)),
  created_at TEXT NOT NULL,
  UNIQUE (previous_boot_session_id, current_boot_session_id),
  CHECK (previous_boot_session_id <> current_boot_session_id)
);

CREATE TRIGGER IF NOT EXISTS sector14_root_gap_requires_exact_record_and_aen_event
BEFORE INSERT ON sector14_gap_receipts
WHEN (SELECT count(*) FROM json_each(NEW.receipt_json)) <> 27
OR json_extract(NEW.receipt_json, '$.schema') IS NOT 'agng.sector14.gap-receipt.v1'
OR json_extract(NEW.receipt_json, '$.assurance_profile') IS NOT NEW.assurance_profile
OR json_extract(NEW.receipt_json, '$.host_id') IS NOT NEW.host_id
OR json_extract(NEW.receipt_json, '$.host_binding_digest') IS NOT NEW.host_binding_digest
OR json_extract(NEW.receipt_json, '$.runtime_binding_digest') IS NOT NEW.runtime_binding_digest
OR json_extract(NEW.receipt_json, '$.policy_digest') IS NOT NEW.policy_digest
OR json_extract(NEW.receipt_json, '$.root_id') IS NOT NEW.root_id
OR json_extract(NEW.receipt_json, '$.previous_boot_session_id') IS NOT NEW.previous_boot_session_id
OR json_extract(NEW.receipt_json, '$.current_boot_session_id') IS NOT NEW.current_boot_session_id
OR json_extract(NEW.receipt_json, '$.previous_slot_id') IS NOT NEW.previous_slot_id
OR json_extract(NEW.receipt_json, '$.current_slot_id') IS NOT NEW.current_slot_id
OR json_extract(NEW.receipt_json, '$.previous_sequence') IS NOT NEW.previous_sequence
OR json_extract(NEW.receipt_json, '$.current_sequence') IS NOT NEW.current_sequence
OR json_extract(NEW.receipt_json, '$.previous_continuity_kind') IS NOT NEW.previous_continuity_kind
OR json_extract(NEW.receipt_json, '$.previous_continuity_digest') IS NOT NEW.previous_continuity_digest
OR json_extract(NEW.receipt_json, '$.expected_deadline_monotonic_ns') IS NOT NEW.expected_deadline_monotonic_ns
OR json_extract(NEW.receipt_json, '$.observed_monotonic_ns') IS NOT NEW.observed_monotonic_ns
OR json_extract(NEW.receipt_json, '$.observed_utc') IS NOT NEW.observed_utc
OR json_extract(NEW.receipt_json, '$.interval_ns') IS NOT NEW.interval_ns
OR json_extract(NEW.receipt_json, '$.allowed_lateness_ns') IS NOT NEW.allowed_lateness_ns
OR json_extract(NEW.receipt_json, '$.missed_intervals') IS NOT NEW.missed_intervals
OR json_extract(NEW.receipt_json, '$.aen_epoch_id') IS NOT NEW.aen_epoch_id
OR json_extract(NEW.receipt_json, '$.aen_fence') IS NOT NEW.aen_fence
OR json_extract(NEW.receipt_json, '$.aen_event_head_sequence') IS NOT NEW.aen_event_head_sequence
OR json_extract(NEW.receipt_json, '$.aen_event_head_digest') IS NOT NEW.aen_event_head_digest
OR json_extract(NEW.receipt_json, '$.reason') IS NOT NEW.reason
OR json_extract(NEW.receipt_json, '$.state') IS NOT NEW.state
OR length(NEW.previous_sequence) > 18
OR length(NEW.current_sequence) > 18
OR CAST(NEW.current_sequence AS INTEGER) <> CAST(NEW.previous_sequence AS INTEGER) + 1
OR length(NEW.expected_deadline_monotonic_ns) > 18
OR length(NEW.allowed_lateness_ns) > 18
OR length(NEW.interval_ns) > 18
OR length(NEW.observed_monotonic_ns) > 19
OR length(NEW.missed_intervals) > 19
OR (length(NEW.observed_monotonic_ns) = 19 AND NEW.observed_monotonic_ns > '9223372036854775807')
OR (length(NEW.missed_intervals) = 19 AND NEW.missed_intervals > '9223372036854775807')
OR CAST(NEW.interval_ns AS INTEGER) < 1
OR CAST(NEW.missed_intervals AS INTEGER) < 1
OR (NEW.previous_continuity_kind = 'GENESIS' AND (
  NEW.previous_continuity_digest <> 'GENESIS' OR NEW.previous_sequence <> '0' OR NEW.previous_slot_id IS NOT NULL
))
OR (NEW.previous_continuity_kind <> 'GENESIS' AND (
  NEW.previous_continuity_digest = 'GENESIS' OR NEW.previous_sequence = '0'
  OR NEW.previous_slot_id IS NULL OR NEW.previous_slot_id = NEW.current_slot_id
))
OR ((SELECT mode FROM sector14_protocol_control WHERE singleton_id = 1) = 'ENFORCED'
    AND NEW.previous_continuity_kind = 'GENESIS')
OR ((NEW.reason IN ('REBOOT', 'POWER_CYCLE')) <> (NEW.previous_boot_session_id <> NEW.current_boot_session_id))
OR (
  NEW.previous_boot_session_id = NEW.current_boot_session_id
  AND (
    CAST(NEW.expected_deadline_monotonic_ns AS INTEGER) + CAST(NEW.allowed_lateness_ns AS INTEGER) >= 9223372036854775807
    OR CAST(NEW.observed_monotonic_ns AS INTEGER) <= CAST(NEW.expected_deadline_monotonic_ns AS INTEGER) + CAST(NEW.allowed_lateness_ns AS INTEGER)
    OR CAST(NEW.missed_intervals AS INTEGER) <> (
      (CAST(NEW.observed_monotonic_ns AS INTEGER) - CAST(NEW.expected_deadline_monotonic_ns AS INTEGER) - CAST(NEW.allowed_lateness_ns AS INTEGER) - 1)
      / CAST(NEW.interval_ns AS INTEGER)
    ) + 1
  )
)
OR NOT (
  (NEW.previous_continuity_kind = 'GENESIS' AND NEW.previous_continuity_digest = 'GENESIS'
   AND NEW.previous_sequence = '0' AND NEW.previous_slot_id IS NULL)
  OR EXISTS (
    SELECT 1
    FROM sector14_hardware_attestations AS attestation
    JOIN sector14_attestation_slots AS slot
      ON slot.slot_id = attestation.slot_id AND slot.root_id = attestation.root_id
    JOIN sector14_host_bindings AS binding ON binding.binding_id = attestation.binding_id
    WHERE NEW.previous_continuity_kind = 'ADMITTED_ATTESTATION'
      AND attestation.attestation_digest = NEW.previous_continuity_digest
      AND attestation.root_id = NEW.root_id AND attestation.admission_state = 'ADMITTED'
      AND slot.slot_id IS NEW.previous_slot_id AND slot.sequence = NEW.previous_sequence
      AND slot.boot_session_id = NEW.previous_boot_session_id
      AND binding.state = 'CURRENT' AND binding.host_id = NEW.host_id
      AND binding.binding_digest = NEW.host_binding_digest
      AND binding.runtime_binding_digest = NEW.runtime_binding_digest AND binding.policy_digest = NEW.policy_digest
      AND CAST(NEW.interval_ns AS INTEGER) = json_extract(binding.binding_json, '$.clock.interval_seconds') * 1000000000
      AND CAST(NEW.allowed_lateness_ns AS INTEGER) = json_extract(binding.binding_json, '$.clock.allowed_lateness_seconds') * 1000000000
  )
  OR EXISTS (
    SELECT 1
    FROM sector14_gap_receipts AS previous_gap
    JOIN sector14_host_bindings AS binding ON binding.binding_digest = previous_gap.host_binding_digest
    WHERE NEW.previous_continuity_kind = 'ROOT_GAP'
      AND previous_gap.receipt_digest = NEW.previous_continuity_digest
      AND previous_gap.root_id = NEW.root_id AND previous_gap.current_slot_id IS NEW.previous_slot_id
      AND previous_gap.current_sequence = NEW.previous_sequence
      AND previous_gap.current_boot_session_id = NEW.previous_boot_session_id
      AND previous_gap.host_id = NEW.host_id AND previous_gap.runtime_binding_digest = NEW.runtime_binding_digest
      AND previous_gap.policy_digest = NEW.policy_digest AND binding.state = 'CURRENT'
      AND CAST(NEW.interval_ns AS INTEGER) = CAST(previous_gap.interval_ns AS INTEGER)
      AND CAST(NEW.allowed_lateness_ns AS INTEGER) = CAST(previous_gap.allowed_lateness_ns AS INTEGER)
  )
)
OR NOT EXISTS (
  SELECT 1 FROM ledger_events AS event
  WHERE event.event_id = NEW.ledger_event_id
    AND event.event_hash = NEW.ledger_event_hash
    AND event.actor = 'MINI/G0'
    AND event.event_type = 'SECTOR14_ROOT_GAP_ADMITTED'
    AND event.subject_type = 'SECTOR14_ROOT_GAP'
    AND event.subject_id = NEW.receipt_digest
    AND event.payload_digest = NEW.receipt_digest
)
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_ROOT_GAP_EXACT_RECORD_AND_AEN_EVENT_REQUIRED');
END;

CREATE TRIGGER IF NOT EXISTS sector14_aggregate_gap_requires_exact_triad_and_aen_event
BEFORE INSERT ON sector14_aggregate_gap_receipts
WHEN (SELECT count(*) FROM json_each(NEW.receipt_json)) <> 17
OR json_extract(NEW.receipt_json, '$.schema') IS NOT 'agng.sector14.aggregate-gap-receipt.v1'
OR json_extract(NEW.receipt_json, '$.assurance_profile') IS NOT NEW.assurance_profile
OR json_extract(NEW.receipt_json, '$.host_id') IS NOT NEW.host_id
OR json_extract(NEW.receipt_json, '$.host_binding_digest') IS NOT NEW.host_binding_digest
OR json_extract(NEW.receipt_json, '$.runtime_binding_digest') IS NOT NEW.runtime_binding_digest
OR json_extract(NEW.receipt_json, '$.policy_digest') IS NOT NEW.policy_digest
OR json_extract(NEW.receipt_json, '$.previous_boot_session_id') IS NOT NEW.previous_boot_session_id
OR json_extract(NEW.receipt_json, '$.current_boot_session_id') IS NOT NEW.current_boot_session_id
OR json_extract(NEW.receipt_json, '$.current_slot_id') IS NOT NEW.current_slot_id
OR json_extract(NEW.receipt_json, '$.root_gap_receipt_digests.A0') IS NOT NEW.a0_gap_receipt_digest
OR json_extract(NEW.receipt_json, '$.root_gap_receipt_digests.C0') IS NOT NEW.c0_gap_receipt_digest
OR json_extract(NEW.receipt_json, '$.root_gap_receipt_digests.G0') IS NOT NEW.g0_gap_receipt_digest
OR (SELECT count(*) FROM json_each(json_extract(NEW.receipt_json, '$.root_gap_receipt_digests'))) <> 3
OR json_extract(NEW.receipt_json, '$.aen_epoch_id') IS NOT NEW.aen_epoch_id
OR json_extract(NEW.receipt_json, '$.aen_fence') IS NOT NEW.aen_fence
OR json_extract(NEW.receipt_json, '$.aen_event_head_sequence') IS NOT NEW.aen_event_head_sequence
OR json_extract(NEW.receipt_json, '$.aen_event_head_digest') IS NOT NEW.aen_event_head_digest
OR json_extract(NEW.receipt_json, '$.observed_utc') IS NOT NEW.observed_utc
OR json_extract(NEW.receipt_json, '$.reason') IS NOT NEW.reason
OR json_extract(NEW.receipt_json, '$.state') IS NOT NEW.state
OR ((NEW.reason IN ('REBOOT', 'POWER_CYCLE')) <> (NEW.previous_boot_session_id <> NEW.current_boot_session_id))
OR NOT EXISTS (
  SELECT 1
  FROM sector14_gap_receipts AS a0
  JOIN sector14_gap_receipts AS c0 ON c0.receipt_digest = NEW.c0_gap_receipt_digest
  JOIN sector14_gap_receipts AS g0 ON g0.receipt_digest = NEW.g0_gap_receipt_digest
  WHERE a0.receipt_digest = NEW.a0_gap_receipt_digest
    AND a0.root_id = 'A0' AND c0.root_id = 'C0' AND g0.root_id = 'G0'
    AND a0.host_id = NEW.host_id AND c0.host_id = NEW.host_id AND g0.host_id = NEW.host_id
    AND a0.host_binding_digest = NEW.host_binding_digest AND c0.host_binding_digest = NEW.host_binding_digest AND g0.host_binding_digest = NEW.host_binding_digest
    AND a0.runtime_binding_digest = NEW.runtime_binding_digest AND c0.runtime_binding_digest = NEW.runtime_binding_digest AND g0.runtime_binding_digest = NEW.runtime_binding_digest
    AND a0.policy_digest = NEW.policy_digest AND c0.policy_digest = NEW.policy_digest AND g0.policy_digest = NEW.policy_digest
    AND a0.previous_boot_session_id = NEW.previous_boot_session_id AND c0.previous_boot_session_id = NEW.previous_boot_session_id AND g0.previous_boot_session_id = NEW.previous_boot_session_id
    AND a0.current_boot_session_id = NEW.current_boot_session_id AND c0.current_boot_session_id = NEW.current_boot_session_id AND g0.current_boot_session_id = NEW.current_boot_session_id
    AND a0.current_slot_id = NEW.current_slot_id AND c0.current_slot_id = NEW.current_slot_id AND g0.current_slot_id = NEW.current_slot_id
    AND a0.aen_epoch_id = NEW.aen_epoch_id AND c0.aen_epoch_id = NEW.aen_epoch_id AND g0.aen_epoch_id = NEW.aen_epoch_id
    AND a0.aen_fence = NEW.aen_fence AND c0.aen_fence = NEW.aen_fence AND g0.aen_fence = NEW.aen_fence
    AND a0.aen_event_head_sequence = NEW.aen_event_head_sequence AND c0.aen_event_head_sequence = NEW.aen_event_head_sequence AND g0.aen_event_head_sequence = NEW.aen_event_head_sequence
    AND a0.aen_event_head_digest = NEW.aen_event_head_digest AND c0.aen_event_head_digest = NEW.aen_event_head_digest AND g0.aen_event_head_digest = NEW.aen_event_head_digest
    AND a0.observed_utc = NEW.observed_utc AND c0.observed_utc = NEW.observed_utc AND g0.observed_utc = NEW.observed_utc
    AND a0.reason = NEW.reason AND c0.reason = NEW.reason AND g0.reason = NEW.reason
)
OR NOT EXISTS (
  SELECT 1 FROM ledger_events AS event
  WHERE event.event_id = NEW.ledger_event_id
    AND event.event_hash = NEW.ledger_event_hash
    AND event.actor = 'MINI/G0'
    AND event.event_type = 'SECTOR14_AGGREGATE_GAP_ADMITTED'
    AND event.subject_type = 'SECTOR14_AGGREGATE_GAP'
    AND event.subject_id = NEW.receipt_digest
    AND event.payload_digest = NEW.receipt_digest
)
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_AGGREGATE_GAP_EXACT_TRIAD_AND_AEN_EVENT_REQUIRED');
END;

CREATE TRIGGER IF NOT EXISTS sector14_boot_transition_requires_exact_gap_and_aen_event
BEFORE INSERT ON sector14_boot_transitions
WHEN (SELECT count(*) FROM json_each(NEW.transition_json)) <> 17
OR json_extract(NEW.transition_json, '$.schema') IS NOT 'agng.sector14.boot-transition.v1'
OR json_extract(NEW.transition_json, '$.assurance_profile') IS NOT NEW.assurance_profile
OR json_extract(NEW.transition_json, '$.host_id') IS NOT NEW.host_id
OR json_extract(NEW.transition_json, '$.host_binding_digest') IS NOT NEW.host_binding_digest
OR json_extract(NEW.transition_json, '$.runtime_binding_digest') IS NOT NEW.runtime_binding_digest
OR json_extract(NEW.transition_json, '$.policy_digest') IS NOT NEW.policy_digest
OR json_extract(NEW.transition_json, '$.previous_boot_session_id') IS NOT NEW.previous_boot_session_id
OR json_extract(NEW.transition_json, '$.current_boot_session_id') IS NOT NEW.current_boot_session_id
OR json_extract(NEW.transition_json, '$.previous_root_continuity.A0.kind') IS NOT NEW.a0_previous_continuity_kind
OR json_extract(NEW.transition_json, '$.previous_root_continuity.A0.digest') IS NOT NEW.a0_previous_continuity_digest
OR json_extract(NEW.transition_json, '$.previous_root_continuity.A0.slot_id') IS NOT NEW.a0_previous_slot_id
OR json_extract(NEW.transition_json, '$.previous_root_continuity.C0.kind') IS NOT NEW.c0_previous_continuity_kind
OR json_extract(NEW.transition_json, '$.previous_root_continuity.C0.digest') IS NOT NEW.c0_previous_continuity_digest
OR json_extract(NEW.transition_json, '$.previous_root_continuity.C0.slot_id') IS NOT NEW.c0_previous_slot_id
OR json_extract(NEW.transition_json, '$.previous_root_continuity.G0.kind') IS NOT NEW.g0_previous_continuity_kind
OR json_extract(NEW.transition_json, '$.previous_root_continuity.G0.digest') IS NOT NEW.g0_previous_continuity_digest
OR json_extract(NEW.transition_json, '$.previous_root_continuity.G0.slot_id') IS NOT NEW.g0_previous_slot_id
OR (SELECT count(*) FROM json_each(json_extract(NEW.transition_json, '$.previous_root_continuity'))) <> 3
OR json_extract(NEW.transition_json, '$.aggregate_gap_receipt_digest') IS NOT NEW.aggregate_gap_receipt_digest
OR json_extract(NEW.transition_json, '$.aen_epoch_id') IS NOT NEW.aen_epoch_id
OR json_extract(NEW.transition_json, '$.aen_fence') IS NOT NEW.aen_fence
OR json_extract(NEW.transition_json, '$.aen_event_head_sequence') IS NOT NEW.aen_event_head_sequence
OR json_extract(NEW.transition_json, '$.aen_event_head_digest') IS NOT NEW.aen_event_head_digest
OR json_extract(NEW.transition_json, '$.reason') IS NOT NEW.reason
OR json_extract(NEW.transition_json, '$.observed_utc') IS NOT NEW.observed_utc
OR json_extract(NEW.transition_json, '$.state') IS NOT NEW.state
OR NOT EXISTS (
  SELECT 1
  FROM sector14_aggregate_gap_receipts AS aggregate_gap
  JOIN sector14_gap_receipts AS a0 ON a0.receipt_digest = aggregate_gap.a0_gap_receipt_digest
  JOIN sector14_gap_receipts AS c0 ON c0.receipt_digest = aggregate_gap.c0_gap_receipt_digest
  JOIN sector14_gap_receipts AS g0 ON g0.receipt_digest = aggregate_gap.g0_gap_receipt_digest
  WHERE aggregate_gap.receipt_digest = NEW.aggregate_gap_receipt_digest
    AND aggregate_gap.host_id = NEW.host_id
    AND aggregate_gap.host_binding_digest = NEW.host_binding_digest
    AND aggregate_gap.runtime_binding_digest = NEW.runtime_binding_digest
    AND aggregate_gap.policy_digest = NEW.policy_digest
    AND aggregate_gap.previous_boot_session_id = NEW.previous_boot_session_id
    AND aggregate_gap.current_boot_session_id = NEW.current_boot_session_id
    AND aggregate_gap.aen_epoch_id = NEW.aen_epoch_id
    AND aggregate_gap.aen_fence = NEW.aen_fence
    AND aggregate_gap.aen_event_head_sequence = NEW.aen_event_head_sequence
    AND aggregate_gap.aen_event_head_digest = NEW.aen_event_head_digest
    AND aggregate_gap.observed_utc = NEW.observed_utc
    AND aggregate_gap.reason = NEW.reason
    AND a0.previous_continuity_kind = NEW.a0_previous_continuity_kind
    AND a0.previous_continuity_digest = NEW.a0_previous_continuity_digest
    AND a0.previous_slot_id = NEW.a0_previous_slot_id
    AND c0.previous_continuity_kind = NEW.c0_previous_continuity_kind
    AND c0.previous_continuity_digest = NEW.c0_previous_continuity_digest
    AND c0.previous_slot_id = NEW.c0_previous_slot_id
    AND g0.previous_continuity_kind = NEW.g0_previous_continuity_kind
    AND g0.previous_continuity_digest = NEW.g0_previous_continuity_digest
    AND g0.previous_slot_id = NEW.g0_previous_slot_id
)
OR NOT EXISTS (
  SELECT 1 FROM ledger_events AS event
  WHERE event.event_id = NEW.ledger_event_id
    AND event.event_hash = NEW.ledger_event_hash
    AND event.actor = 'MINI/G0'
    AND event.event_type = 'SECTOR14_BOOT_TRANSITION_ADMITTED'
    AND event.subject_type = 'SECTOR14_BOOT_TRANSITION'
    AND event.subject_id = NEW.transition_digest
    AND event.payload_digest = NEW.transition_digest
)
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_BOOT_TRANSITION_EXACT_GAP_AND_AEN_EVENT_REQUIRED');
END;

CREATE TABLE IF NOT EXISTS sector14_attestation_event_details (
  ledger_event_id TEXT PRIMARY KEY REFERENCES ledger_events(event_id),
  ledger_event_hash TEXT NOT NULL UNIQUE CHECK (length(ledger_event_hash) = 64),
  event_kind TEXT NOT NULL CHECK (event_kind IN ('SLOT_DUE', 'PRECHECK', 'SIGNED', 'POSTCHECK', 'ADMITTED', 'GAP', 'BOOT_TRANSITION', 'QUARANTINE', 'PUBLIC_COMMITMENT', 'CHAIN_FINAL')),
  root_id TEXT CHECK (root_id IS NULL OR root_id IN ('A0', 'C0', 'G0')),
  subject_digest TEXT NOT NULL CHECK (length(subject_digest) = 64),
  detail_json TEXT NOT NULL CHECK (json_valid(detail_json)),
  created_at TEXT NOT NULL
);

CREATE TRIGGER IF NOT EXISTS sector14_event_detail_requires_aen_event
BEFORE INSERT ON sector14_attestation_event_details
WHEN NOT EXISTS (
  SELECT 1 FROM ledger_events AS event
  WHERE event.event_id = NEW.ledger_event_id
    AND event.event_hash = NEW.ledger_event_hash
)
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_CANONICAL_AEN_EVENT_REQUIRED');
END;

CREATE TABLE IF NOT EXISTS sector14_public_commitments (
  commitment_digest TEXT PRIMARY KEY CHECK (length(commitment_digest) = 64),
  slot_id TEXT NOT NULL,
  commitment_kind TEXT NOT NULL CHECK (commitment_kind IN ('ROOT', 'AGGREGATE')),
  root_id TEXT CHECK (root_id IS NULL OR root_id IN ('A0', 'C0', 'G0')),
  subject_digest TEXT NOT NULL CHECK (length(subject_digest) = 64),
  payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
  classification TEXT NOT NULL CHECK (classification = 'PUBLIC_REDACTED_COMMITMENT'),
  admission_ledger_event_id TEXT NOT NULL REFERENCES ledger_events(event_id),
  admission_ledger_event_hash TEXT NOT NULL CHECK (length(admission_ledger_event_hash) = 64),
  created_at TEXT NOT NULL,
  CHECK ((commitment_kind = 'ROOT' AND root_id IS NOT NULL) OR (commitment_kind = 'AGGREGATE' AND root_id IS NULL))
);

CREATE TRIGGER IF NOT EXISTS sector14_public_commitment_requires_exact_projection_and_g0_event
BEFORE INSERT ON sector14_public_commitments
WHEN (
  NEW.commitment_kind = 'ROOT'
  AND (
    (SELECT count(*) FROM json_each(NEW.payload_json)) <> 22
    OR json_extract(NEW.payload_json, '$.schema') IS NOT 'agng.sector14.public-commitment.v1'
    OR json_extract(NEW.payload_json, '$.assurance_profile') IS NOT 'HOST_ASSISTED_HARDWARE_BACKED_ATTESTATION_NOT_CONFIDENTIAL_TEE'
    OR json_extract(NEW.payload_json, '$.commitment_digest') IS NOT NEW.commitment_digest
    OR json_extract(NEW.payload_json, '$.slot_id') IS NOT NEW.slot_id
    OR json_extract(NEW.payload_json, '$.root_id') IS NOT NEW.root_id
    OR json_extract(NEW.payload_json, '$.attestation_digest') IS NOT NEW.subject_digest
    OR json_extract(NEW.payload_json, '$.local_state') IS NOT 'LOCAL_HW_GREEN'
    OR json_extract(NEW.payload_json, '$.postcheck_state') IS NOT 'LOCAL_HW_GREEN'
    OR (SELECT count(*) FROM json_each(json_extract(NEW.payload_json, '$.predecessor_chain_anchor'))) <> 4
    OR json_extract(NEW.payload_json, '$.predecessor_chain_anchor.state') IS NOT 'PREDECESSOR_CHAIN_FINAL_GREEN'
    OR NOT EXISTS (
      SELECT 1
      FROM sector14_hardware_attestations AS attestation
      JOIN sector14_attestation_slots AS slot
        ON slot.slot_id = attestation.slot_id AND slot.root_id = attestation.root_id
      JOIN sector14_postcheck_receipts AS postcheck
        ON postcheck.receipt_digest = attestation.postcheck_receipt_digest
      JOIN sector14_precheck_receipts AS precheck
        ON precheck.receipt_digest = attestation.precheck_receipt_digest
      WHERE attestation.attestation_digest = NEW.subject_digest
        AND attestation.slot_id = NEW.slot_id
        AND attestation.root_id = NEW.root_id
        AND attestation.local_state = 'LOCAL_HW_GREEN'
        AND attestation.admission_state = 'ADMITTED'
        AND postcheck.local_state = 'LOCAL_HW_GREEN'
        AND json_extract(NEW.payload_json, '$.signed_request_digest') = attestation.signed_request_digest
        AND json_extract(NEW.payload_json, '$.signer_key_fingerprint') = postcheck.signer_key_fingerprint
        AND json_extract(NEW.payload_json, '$.host_binding_digest') = attestation.host_binding_digest
        AND json_extract(NEW.payload_json, '$.sequence') = slot.sequence
        AND json_extract(NEW.payload_json, '$.observed_utc') = attestation.observed_utc
        AND json_extract(NEW.payload_json, '$.policy_digest') = precheck.policy_digest
        AND json_extract(NEW.payload_json, '$.evidence_manifest_digest') = attestation.evidence_manifest_digest
        AND json_extract(NEW.payload_json, '$.aen_epoch_id') = attestation.aen_epoch_id
        AND json_extract(NEW.payload_json, '$.aen_fence') = attestation.aen_fence
        AND json_extract(NEW.payload_json, '$.aen_event_head_sequence') = attestation.aen_event_head_sequence
        AND json_extract(NEW.payload_json, '$.aen_event_head_digest') = attestation.aen_event_head_digest
        AND json_extract(NEW.payload_json, '$.predecessor_chain_anchor.chain_id') = attestation.chain_id
        AND json_extract(NEW.payload_json, '$.predecessor_chain_anchor.height') = attestation.finalized_height
        AND json_extract(NEW.payload_json, '$.predecessor_chain_anchor.block_hash') = attestation.finalized_block_hash
    )
  )
)
OR (
  NEW.commitment_kind = 'AGGREGATE'
  AND (
    (SELECT count(*) FROM json_each(NEW.payload_json)) <> 18
    OR json_extract(NEW.payload_json, '$.schema') IS NOT 'agng.sector14.aggregate-public-commitment.v1'
    OR json_extract(NEW.payload_json, '$.assurance_profile') IS NOT 'HOST_ASSISTED_HARDWARE_BACKED_ATTESTATION_NOT_CONFIDENTIAL_TEE'
    OR json_extract(NEW.payload_json, '$.aggregate_commitment_digest') IS NOT NEW.commitment_digest
    OR json_extract(NEW.payload_json, '$.slot_id') IS NOT NEW.slot_id
    OR json_extract(NEW.payload_json, '$.chain_state') IS NOT 'CHAIN_PENDING'
    OR json_extract(NEW.payload_json, '$.aggregate_state') IS NOT 'AEN_HOURLY_ATTESTATION_LOCAL_GREEN_CHAIN_PENDING'
    OR (SELECT count(*) FROM json_each(json_extract(NEW.payload_json, '$.root_commitment_digests'))) <> 3
    OR json_extract(NEW.payload_json, '$.root_commitment_digests[0].root_id') IS NOT 'A0'
    OR json_extract(NEW.payload_json, '$.root_commitment_digests[1].root_id') IS NOT 'C0'
    OR json_extract(NEW.payload_json, '$.root_commitment_digests[2].root_id') IS NOT 'G0'
    OR json_extract(NEW.payload_json, '$.root_commitment_digests[0].local_state') IS NOT 'LOCAL_HW_GREEN'
    OR json_extract(NEW.payload_json, '$.root_commitment_digests[1].local_state') IS NOT 'LOCAL_HW_GREEN'
    OR json_extract(NEW.payload_json, '$.root_commitment_digests[2].local_state') IS NOT 'LOCAL_HW_GREEN'
    OR (SELECT count(*) FROM json_each(json_extract(NEW.payload_json, '$.predecessor_chain_anchor'))) <> 4
    OR json_extract(NEW.payload_json, '$.predecessor_chain_anchor.state') IS NOT 'PREDECESSOR_CHAIN_FINAL_GREEN'
    OR NOT EXISTS (
      SELECT 1
      FROM sector14_aggregate_admissions AS aggregate
      JOIN sector14_public_commitments AS a0
        ON a0.commitment_digest = json_extract(NEW.payload_json, '$.root_commitment_digests[0].commitment_digest')
      JOIN sector14_public_commitments AS c0
        ON c0.commitment_digest = json_extract(NEW.payload_json, '$.root_commitment_digests[1].commitment_digest')
      JOIN sector14_public_commitments AS g0
        ON g0.commitment_digest = json_extract(NEW.payload_json, '$.root_commitment_digests[2].commitment_digest')
      WHERE aggregate.aggregate_admission_digest = NEW.subject_digest
        AND aggregate.slot_id = NEW.slot_id
        AND a0.commitment_kind = 'ROOT' AND a0.root_id = 'A0' AND a0.subject_digest = aggregate.a0_attestation_digest
        AND c0.commitment_kind = 'ROOT' AND c0.root_id = 'C0' AND c0.subject_digest = aggregate.c0_attestation_digest
        AND g0.commitment_kind = 'ROOT' AND g0.root_id = 'G0' AND g0.subject_digest = aggregate.g0_attestation_digest
        AND json_extract(NEW.payload_json, '$.sequence') = json_extract(a0.payload_json, '$.sequence')
        AND json_extract(NEW.payload_json, '$.sequence') = json_extract(c0.payload_json, '$.sequence')
        AND json_extract(NEW.payload_json, '$.sequence') = json_extract(g0.payload_json, '$.sequence')
        AND json_extract(NEW.payload_json, '$.boot_session_digest') = json_extract(a0.payload_json, '$.boot_session_digest')
        AND json_extract(NEW.payload_json, '$.boot_session_digest') = json_extract(c0.payload_json, '$.boot_session_digest')
        AND json_extract(NEW.payload_json, '$.boot_session_digest') = json_extract(g0.payload_json, '$.boot_session_digest')
        AND json_extract(NEW.payload_json, '$.host_binding_digest') = json_extract(a0.payload_json, '$.host_binding_digest')
        AND json_extract(NEW.payload_json, '$.host_binding_digest') = json_extract(c0.payload_json, '$.host_binding_digest')
        AND json_extract(NEW.payload_json, '$.host_binding_digest') = json_extract(g0.payload_json, '$.host_binding_digest')
        AND json_extract(NEW.payload_json, '$.policy_digest') = json_extract(a0.payload_json, '$.policy_digest')
        AND json_extract(NEW.payload_json, '$.policy_digest') = json_extract(c0.payload_json, '$.policy_digest')
        AND json_extract(NEW.payload_json, '$.policy_digest') = json_extract(g0.payload_json, '$.policy_digest')
        AND json_extract(NEW.payload_json, '$.evidence_manifest_digest') = json_extract(a0.payload_json, '$.evidence_manifest_digest')
        AND json_extract(NEW.payload_json, '$.evidence_manifest_digest') = json_extract(c0.payload_json, '$.evidence_manifest_digest')
        AND json_extract(NEW.payload_json, '$.evidence_manifest_digest') = json_extract(g0.payload_json, '$.evidence_manifest_digest')
        AND json_extract(NEW.payload_json, '$.predecessor_chain_anchor') = json_extract(a0.payload_json, '$.predecessor_chain_anchor')
        AND json_extract(NEW.payload_json, '$.predecessor_chain_anchor') = json_extract(c0.payload_json, '$.predecessor_chain_anchor')
        AND json_extract(NEW.payload_json, '$.predecessor_chain_anchor') = json_extract(g0.payload_json, '$.predecessor_chain_anchor')
    )
  )
)
OR NOT EXISTS (
  SELECT 1 FROM ledger_events AS event
  WHERE event.event_id = NEW.admission_ledger_event_id
    AND event.event_hash = NEW.admission_ledger_event_hash
    AND event.actor = 'MINI/G0'
    AND event.event_type = CASE NEW.commitment_kind
      WHEN 'ROOT' THEN 'SECTOR14_ROOT_PUBLIC_COMMITMENT_ADMITTED'
      ELSE 'SECTOR14_AGGREGATE_PUBLIC_COMMITMENT_ADMITTED'
    END
    AND event.subject_type = CASE NEW.commitment_kind
      WHEN 'ROOT' THEN 'SECTOR14_ROOT_PUBLIC_COMMITMENT'
      ELSE 'SECTOR14_AGGREGATE_PUBLIC_COMMITMENT'
    END
    AND event.subject_id = NEW.commitment_digest
    AND event.payload_digest = NEW.commitment_digest
)
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_PUBLIC_COMMITMENT_EXACT_PROJECTION_AND_G0_EVENT_REQUIRED');
END;

-- Preserve the actual full Sector 12.5 receipt, not a Sector 14-invented
-- surrogate. Its canonical digest is distinct from the derived 17-field
-- Sector 14 aggregate-chain-finality projection below.
CREATE TABLE IF NOT EXISTS sector14_sector12_5_full_finality_receipts (
  receipt_digest TEXT PRIMARY KEY CHECK (length(receipt_digest) = 64 AND receipt_digest NOT GLOB '*[^0-9a-f]*'),
  finality_id TEXT NOT NULL UNIQUE CHECK (finality_id GLOB 's125final_[0-9a-f]*' AND length(finality_id) = 42),
  attempt_id TEXT NOT NULL CHECK (attempt_id GLOB 's125attempt_[0-9a-f]*' AND length(attempt_id) = 44),
  release_sha256 TEXT NOT NULL CHECK (length(release_sha256) = 64 AND release_sha256 NOT GLOB '*[^0-9a-f]*'),
  tx_hash TEXT NOT NULL CHECK (length(tx_hash) = 64 AND tx_hash NOT GLOB '*[^0-9A-F]*'),
  chain_id TEXT NOT NULL,
  observed_at_utc TEXT NOT NULL,
  commit_height TEXT NOT NULL CHECK (commit_height GLOB '[0-9]*' AND commit_height NOT GLOB '*[^0-9]*' AND commit_height NOT GLOB '0*'),
  commit_block_hash TEXT NOT NULL CHECK (length(commit_block_hash) = 64 AND commit_block_hash NOT GLOB '*[^0-9A-F]*'),
  commit_tx_index INTEGER NOT NULL CHECK (commit_tx_index >= 0),
  commit_code INTEGER NOT NULL CHECK (commit_code = 0),
  commit_gas_wanted TEXT NOT NULL CHECK (commit_gas_wanted GLOB '[0-9]*' AND commit_gas_wanted NOT GLOB '*[^0-9]*'),
  commit_gas_used TEXT NOT NULL CHECK (commit_gas_used GLOB '[0-9]*' AND commit_gas_used NOT GLOB '*[^0-9]*'),
  commit_tx_result_sha256 TEXT NOT NULL CHECK (length(commit_tx_result_sha256) = 64 AND commit_tx_result_sha256 NOT GLOB '*[^0-9a-f]*'),
  query_descriptor_sha256 TEXT NOT NULL CHECK (length(query_descriptor_sha256) = 64 AND query_descriptor_sha256 NOT GLOB '*[^0-9a-f]*'),
  expected_value_sha256 TEXT NOT NULL CHECK (length(expected_value_sha256) = 64 AND expected_value_sha256 NOT GLOB '*[^0-9a-f]*'),
  observed_value_sha256 TEXT NOT NULL CHECK (length(observed_value_sha256) = 64 AND observed_value_sha256 NOT GLOB '*[^0-9a-f]*'),
  proof_ops_sha256 TEXT NOT NULL CHECK (length(proof_ops_sha256) = 64 AND proof_ops_sha256 NOT GLOB '*[^0-9a-f]*'),
  query_height TEXT NOT NULL CHECK (query_height GLOB '[0-9]*' AND query_height NOT GLOB '*[^0-9]*'),
  trusted_height TEXT NOT NULL CHECK (trusted_height GLOB '[0-9]*' AND trusted_height NOT GLOB '*[^0-9]*'),
  trusted_hash TEXT NOT NULL CHECK (length(trusted_hash) = 64 AND trusted_hash NOT GLOB '*[^0-9A-F]*'),
  verified_header_height TEXT NOT NULL CHECK (verified_header_height GLOB '[0-9]*' AND verified_header_height NOT GLOB '*[^0-9]*'),
  verified_header_hash TEXT NOT NULL CHECK (length(verified_header_hash) = 64 AND verified_header_hash NOT GLOB '*[^0-9A-F]*'),
  witness_ids_json TEXT NOT NULL CHECK (json_valid(witness_ids_json) AND json_type(witness_ids_json) = 'array'),
  next_header_height TEXT NOT NULL CHECK (next_header_height GLOB '[0-9]*' AND next_header_height NOT GLOB '*[^0-9]*'),
  next_header_app_hash TEXT NOT NULL CHECK (length(next_header_app_hash) = 64 AND next_header_app_hash NOT GLOB '*[^0-9A-F]*'),
  closure_root_endpoint TEXT NOT NULL,
  write_forward_receipt_sha256 TEXT NOT NULL CHECK (length(write_forward_receipt_sha256) = 64 AND write_forward_receipt_sha256 NOT GLOB '*[^0-9a-f]*'),
  receipt_json TEXT NOT NULL CHECK (json_valid(receipt_json)),
  created_at TEXT NOT NULL
);

CREATE TRIGGER IF NOT EXISTS sector14_full_sector12_5_finality_receipt_exact
BEFORE INSERT ON sector14_sector12_5_full_finality_receipts
WHEN (SELECT count(*) FROM json_each(NEW.receipt_json)) <> 15
OR json_extract(NEW.receipt_json, '$.schemaVersion') IS NOT '1.0'
OR json_extract(NEW.receipt_json, '$.documentClass') IS NOT 'SECTOR12_5_CHAIN_FINALITY_RECEIPT'
OR json_extract(NEW.receipt_json, '$.protocol') IS NOT 'AGNG-SECTOR12.5-AIR-AEN-PUBLICATION-RING/1.0.0'
OR json_extract(NEW.receipt_json, '$.finalityId') IS NOT NEW.finality_id
OR json_extract(NEW.receipt_json, '$.attemptId') IS NOT NEW.attempt_id
OR json_extract(NEW.receipt_json, '$.releaseSha256') IS NOT NEW.release_sha256
OR json_extract(NEW.receipt_json, '$.txHash') IS NOT NEW.tx_hash
OR json_extract(NEW.receipt_json, '$.chainId') IS NOT NEW.chain_id
OR json_extract(NEW.receipt_json, '$.observedAtUtc') IS NOT NEW.observed_at_utc
OR (SELECT count(*) FROM json_each(json_extract(NEW.receipt_json, '$.commit'))) <> 7
OR json_extract(NEW.receipt_json, '$.commit.height') IS NOT NEW.commit_height
OR json_extract(NEW.receipt_json, '$.commit.blockHash') IS NOT NEW.commit_block_hash
OR json_extract(NEW.receipt_json, '$.commit.txIndex') IS NOT NEW.commit_tx_index
OR json_extract(NEW.receipt_json, '$.commit.code') IS NOT NEW.commit_code
OR json_extract(NEW.receipt_json, '$.commit.gasWanted') IS NOT NEW.commit_gas_wanted
OR json_extract(NEW.receipt_json, '$.commit.gasUsed') IS NOT NEW.commit_gas_used
OR json_extract(NEW.receipt_json, '$.commit.txResultSha256') IS NOT NEW.commit_tx_result_sha256
OR (SELECT count(*) FROM json_each(json_extract(NEW.receipt_json, '$.stateReadback'))) <> 5
OR json_extract(NEW.receipt_json, '$.stateReadback.queryDescriptorSha256') IS NOT NEW.query_descriptor_sha256
OR json_extract(NEW.receipt_json, '$.stateReadback.expectedValueSha256') IS NOT NEW.expected_value_sha256
OR json_extract(NEW.receipt_json, '$.stateReadback.observedValueSha256') IS NOT NEW.observed_value_sha256
OR json_extract(NEW.receipt_json, '$.stateReadback.proofOpsSha256') IS NOT NEW.proof_ops_sha256
OR json_extract(NEW.receipt_json, '$.stateReadback.queryHeight') IS NOT NEW.query_height
OR NEW.expected_value_sha256 <> NEW.observed_value_sha256
OR (length(NEW.query_height) < length(NEW.commit_height) OR (length(NEW.query_height) = length(NEW.commit_height) AND NEW.query_height < NEW.commit_height))
OR (SELECT count(*) FROM json_each(json_extract(NEW.receipt_json, '$.lightClient'))) <> 6
OR json_extract(NEW.receipt_json, '$.lightClient.verified') IS NOT 1
OR json_extract(NEW.receipt_json, '$.lightClient.trustedHeight') IS NOT NEW.trusted_height
OR json_extract(NEW.receipt_json, '$.lightClient.trustedHash') IS NOT NEW.trusted_hash
OR json_extract(NEW.receipt_json, '$.lightClient.verifiedHeaderHeight') IS NOT NEW.verified_header_height
OR json_extract(NEW.receipt_json, '$.lightClient.verifiedHeaderHash') IS NOT NEW.verified_header_hash
OR json_extract(NEW.receipt_json, '$.lightClient.witnessIds') <> json(NEW.witness_ids_json)
OR (SELECT count(*) FROM json_each(json_extract(NEW.receipt_json, '$.nextHeader'))) <> 3
OR json_extract(NEW.receipt_json, '$.nextHeader.height') IS NOT NEW.next_header_height
OR json_extract(NEW.receipt_json, '$.nextHeader.appHash') IS NOT NEW.next_header_app_hash
OR json_extract(NEW.receipt_json, '$.nextHeader.verified') IS NOT 1
OR (SELECT count(*) FROM json_each(json_extract(NEW.receipt_json, '$.closure'))) <> 3
OR json_extract(NEW.receipt_json, '$.closure.state') IS NOT 'AEN_COSMOS_EVENT_FINAL'
OR json_extract(NEW.receipt_json, '$.closure.rootEndpoint') IS NOT NEW.closure_root_endpoint
OR json_extract(NEW.receipt_json, '$.closure.writeForwardReceiptSha256') IS NOT NEW.write_forward_receipt_sha256
OR (SELECT count(*) FROM json_each(json_extract(NEW.receipt_json, '$.authorityAssertions'))) <> 4
OR json_extract(NEW.receipt_json, '$.authorityAssertions.blockCommitted') IS NOT 1
OR json_extract(NEW.receipt_json, '$.authorityAssertions.applicationStateProved') IS NOT 1
OR json_extract(NEW.receipt_json, '$.authorityAssertions.airApprovalGranted') IS NOT 0
OR json_extract(NEW.receipt_json, '$.authorityAssertions.standingWriteAuthorityCreated') IS NOT 0
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_ACTUAL_FULL_SECTOR12_5_FINALITY_RECEIPT_REQUIRED');
END;

-- This is the exact 17-field canonical projection consumed by
-- finalizeAggregate()/validateFinalActivationRecord(). Its digest is distinct
-- from the raw Sector 12.5 receipt digest above.
CREATE TABLE IF NOT EXISTS sector14_chain_finality_receipts (
  receipt_digest TEXT PRIMARY KEY CHECK (length(receipt_digest) = 64),
  aggregate_commitment_digest TEXT NOT NULL UNIQUE REFERENCES sector14_public_commitments(commitment_digest),
  status TEXT NOT NULL CHECK (status = 'CHAIN_FINAL_GREEN'),
  chain_id TEXT NOT NULL,
  height TEXT NOT NULL CHECK (height GLOB '[0-9]*' AND height NOT GLOB '*[^0-9]*' AND height NOT GLOB '0*'),
  block_hash TEXT NOT NULL CHECK (length(block_hash) = 64),
  app_hash TEXT NOT NULL CHECK (length(app_hash) = 64),
  tx_hash TEXT NOT NULL CHECK (length(tx_hash) = 64),
  committed_code INTEGER NOT NULL CHECK (committed_code = 0),
  application_readback_verified INTEGER NOT NULL CHECK (application_readback_verified = 1),
  header_app_hash_verified INTEGER NOT NULL CHECK (header_app_hash_verified = 1),
  sector12_5_observed_at_utc TEXT NOT NULL,
  sector12_5_binding_digest TEXT NOT NULL CHECK (length(sector12_5_binding_digest) = 64),
  sector12_5_full_finality_receipt_digest TEXT NOT NULL UNIQUE REFERENCES sector14_sector12_5_full_finality_receipts(receipt_digest),
  sector12_5_validation_bundle_digest TEXT NOT NULL CHECK (length(sector12_5_validation_bundle_digest) = 64),
  sector12_5_release_digest TEXT NOT NULL CHECK (length(sector12_5_release_digest) = 64),
  sector12_5_attempt_digest TEXT NOT NULL CHECK (length(sector12_5_attempt_digest) = 64),
  receipt_json TEXT NOT NULL CHECK (json_valid(receipt_json)),
  created_at TEXT NOT NULL
);

CREATE TRIGGER IF NOT EXISTS sector14_chain_finality_projection_exact
BEFORE INSERT ON sector14_chain_finality_receipts
WHEN (SELECT count(*) FROM json_each(NEW.receipt_json)) <> 17
OR json_extract(NEW.receipt_json, '$.schema') IS NOT 'agng.sector14.aggregate-chain-finality-receipt.v1'
OR json_extract(NEW.receipt_json, '$.aggregate_commitment_digest') IS NOT NEW.aggregate_commitment_digest
OR json_extract(NEW.receipt_json, '$.status') IS NOT NEW.status
OR json_extract(NEW.receipt_json, '$.chain_id') IS NOT NEW.chain_id
OR json_extract(NEW.receipt_json, '$.height') IS NOT NEW.height
OR json_extract(NEW.receipt_json, '$.block_hash') IS NOT NEW.block_hash
OR json_extract(NEW.receipt_json, '$.app_hash') IS NOT NEW.app_hash
OR json_extract(NEW.receipt_json, '$.tx_hash') IS NOT NEW.tx_hash
OR json_extract(NEW.receipt_json, '$.committed_code') IS NOT NEW.committed_code
OR json_extract(NEW.receipt_json, '$.application_readback_verified') IS NOT NEW.application_readback_verified
OR json_extract(NEW.receipt_json, '$.header_app_hash_verified') IS NOT NEW.header_app_hash_verified
OR json_extract(NEW.receipt_json, '$.sector12_5_observed_at_utc') IS NOT NEW.sector12_5_observed_at_utc
OR json_extract(NEW.receipt_json, '$.sector12_5_binding_digest') IS NOT NEW.sector12_5_binding_digest
OR json_extract(NEW.receipt_json, '$.sector12_5_full_finality_receipt_digest') IS NOT NEW.sector12_5_full_finality_receipt_digest
OR json_extract(NEW.receipt_json, '$.sector12_5_validation_bundle_digest') IS NOT NEW.sector12_5_validation_bundle_digest
OR json_extract(NEW.receipt_json, '$.sector12_5_release_digest') IS NOT NEW.sector12_5_release_digest
OR json_extract(NEW.receipt_json, '$.sector12_5_attempt_digest') IS NOT NEW.sector12_5_attempt_digest
OR NOT EXISTS (
  SELECT 1
  FROM sector14_public_commitments AS commitment
  JOIN sector14_sector12_5_full_finality_receipts AS full
    ON full.receipt_digest = NEW.sector12_5_full_finality_receipt_digest
  JOIN sector14_host_bindings AS binding ON binding.state = 'CURRENT'
  WHERE commitment.commitment_digest = NEW.aggregate_commitment_digest
    AND commitment.commitment_kind = 'AGGREGATE'
    AND full.chain_id = NEW.chain_id
    AND full.commit_height = NEW.height
    AND lower(full.commit_block_hash) = NEW.block_hash
    AND lower(full.next_header_app_hash) = NEW.app_hash
    AND lower(full.tx_hash) = NEW.tx_hash
    AND full.commit_code = NEW.committed_code
    AND full.observed_at_utc = NEW.sector12_5_observed_at_utc
    AND full.expected_value_sha256 = full.observed_value_sha256
    AND NEW.application_readback_verified = 1
    AND NEW.header_app_hash_verified = 1
    AND full.release_sha256 = NEW.sector12_5_release_digest
    AND json_extract(binding.binding_json, '$.chain.sector12_5_binding_digest_sha256') = NEW.sector12_5_binding_digest
)
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_AGGREGATE_CHAIN_FINALITY_PROJECTION_REQUIRED');
END;

-- The measured Sector 12.5 validator performs signature/light-client
-- cryptography outside SQLite. SQLite admits only its exact typed result,
-- bound to the current host's measured adapter and a canonical G0 ledger event.
CREATE TABLE IF NOT EXISTS sector14_finality_validation_admissions (
  validation_admission_digest TEXT PRIMARY KEY CHECK (length(validation_admission_digest) = 64),
  finality_receipt_digest TEXT NOT NULL UNIQUE REFERENCES sector14_chain_finality_receipts(receipt_digest),
  full_sector12_5_receipt_digest TEXT NOT NULL UNIQUE REFERENCES sector14_sector12_5_full_finality_receipts(receipt_digest),
  commitment_digest TEXT NOT NULL UNIQUE REFERENCES sector14_public_commitments(commitment_digest),
  sector12_5_binding_digest TEXT NOT NULL CHECK (length(sector12_5_binding_digest) = 64),
  signed_validation_wrapper_digest TEXT NOT NULL CHECK (length(signed_validation_wrapper_digest) = 64),
  validation_receipt_digest TEXT NOT NULL CHECK (length(validation_receipt_digest) = 64),
  finalized_aggregate_digest TEXT NOT NULL CHECK (length(finalized_aggregate_digest) = 64),
  finality_adapter_executable_digest TEXT NOT NULL CHECK (length(finality_adapter_executable_digest) = 64),
  finality_adapter_configuration_digest TEXT NOT NULL CHECK (length(finality_adapter_configuration_digest) = 64),
  verification_key_fingerprint TEXT NOT NULL CHECK (length(verification_key_fingerprint) = 64),
  state TEXT NOT NULL CHECK (state = 'SECTOR12_5_FINALITY_CRYPTOGRAPHICALLY_VALIDATED'),
  ledger_event_id TEXT NOT NULL REFERENCES ledger_events(event_id),
  ledger_event_hash TEXT NOT NULL CHECK (length(ledger_event_hash) = 64),
  validation_json TEXT NOT NULL CHECK (json_valid(validation_json)),
  created_at TEXT NOT NULL
);

CREATE TRIGGER IF NOT EXISTS sector14_finality_validation_requires_measured_adapter
BEFORE INSERT ON sector14_finality_validation_admissions
WHEN (SELECT count(*) FROM json_each(NEW.validation_json)) <> 12
OR json_extract(NEW.validation_json, '$.schema') IS NOT 'agng.sector14.sector12_5-finality-validation-admission.v1'
OR json_extract(NEW.validation_json, '$.finality_receipt_digest') IS NOT NEW.finality_receipt_digest
OR json_extract(NEW.validation_json, '$.full_sector12_5_receipt_digest') IS NOT NEW.full_sector12_5_receipt_digest
OR json_extract(NEW.validation_json, '$.commitment_digest') IS NOT NEW.commitment_digest
OR json_extract(NEW.validation_json, '$.sector12_5_binding_digest') IS NOT NEW.sector12_5_binding_digest
OR json_extract(NEW.validation_json, '$.signed_validation_wrapper_digest') IS NOT NEW.signed_validation_wrapper_digest
OR json_extract(NEW.validation_json, '$.validation_receipt_digest') IS NOT NEW.validation_receipt_digest
OR json_extract(NEW.validation_json, '$.finalized_aggregate_digest') IS NOT NEW.finalized_aggregate_digest
OR json_extract(NEW.validation_json, '$.finality_adapter_executable_digest') IS NOT NEW.finality_adapter_executable_digest
OR json_extract(NEW.validation_json, '$.finality_adapter_configuration_digest') IS NOT NEW.finality_adapter_configuration_digest
OR json_extract(NEW.validation_json, '$.verification_key_fingerprint') IS NOT NEW.verification_key_fingerprint
OR json_extract(NEW.validation_json, '$.state') IS NOT NEW.state
OR NOT EXISTS (
  SELECT 1
  FROM sector14_chain_finality_receipts AS receipt
  JOIN sector14_sector12_5_full_finality_receipts AS full
    ON full.receipt_digest = NEW.full_sector12_5_receipt_digest
  JOIN sector14_host_bindings AS binding ON binding.state = 'CURRENT'
  WHERE receipt.receipt_digest = NEW.finality_receipt_digest
    AND receipt.aggregate_commitment_digest = NEW.commitment_digest
    AND receipt.sector12_5_full_finality_receipt_digest = full.receipt_digest
    AND receipt.sector12_5_binding_digest = NEW.sector12_5_binding_digest
    AND json_extract(binding.binding_json, '$.chain.finality_receipt_verification_key_fingerprint_sha256') = NEW.verification_key_fingerprint
    AND json_extract(binding.binding_json, '$.chain.sector12_5_binding_digest_sha256') = NEW.sector12_5_binding_digest
    AND json_extract(binding.binding_json, '$.chain.sector12_5_finality_adapter_executable_digest_sha256') = NEW.finality_adapter_executable_digest
    AND json_extract(binding.binding_json, '$.chain.sector12_5_finality_adapter_configuration_digest_sha256') = NEW.finality_adapter_configuration_digest
)
OR NOT EXISTS (
  SELECT 1 FROM ledger_events AS event
  WHERE event.event_id = NEW.ledger_event_id
    AND event.event_hash = NEW.ledger_event_hash
    AND event.actor = 'MINI/G0'
    AND event.event_type = 'SECTOR14_SECTOR12_5_FINALITY_VALIDATED'
    AND event.subject_type = 'SECTOR14_FINALITY_VALIDATION_ADMISSION'
    AND event.subject_id = NEW.validation_admission_digest
    AND event.payload_digest = NEW.validation_admission_digest
)
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_FINALITY_MEASURED_VALIDATION_ADMISSION_REQUIRED');
END;

CREATE TABLE IF NOT EXISTS sector14_publication_release_subjects (
  subject_digest TEXT PRIMARY KEY CHECK (length(subject_digest) = 64 AND subject_digest NOT GLOB '*[^0-9a-f]*'),
  aggregate_commitment_digest TEXT NOT NULL REFERENCES sector14_public_commitments(commitment_digest),
  release_digest TEXT NOT NULL UNIQUE CHECK (length(release_digest) = 64 AND release_digest NOT GLOB '*[^0-9a-f]*'),
  subject_json TEXT NOT NULL CHECK (json_valid(subject_json)),
  ledger_event_id TEXT NOT NULL REFERENCES ledger_events(event_id),
  ledger_event_hash TEXT NOT NULL CHECK (length(ledger_event_hash) = 64),
  created_at TEXT NOT NULL,
  UNIQUE (aggregate_commitment_digest, release_digest)
);
CREATE TRIGGER IF NOT EXISTS sector14_publication_release_subject_exact
BEFORE INSERT ON sector14_publication_release_subjects
WHEN (SELECT count(*) FROM json_each(NEW.subject_json)) <> 3
OR json_extract(NEW.subject_json, '$.schema') IS NOT 'agng.sector14.publication-release-subject.v1'
OR json_extract(NEW.subject_json, '$.aggregate_commitment_digest') IS NOT NEW.aggregate_commitment_digest
OR json_extract(NEW.subject_json, '$.release_digest') IS NOT NEW.release_digest
OR NOT EXISTS (
  SELECT 1 FROM sector14_public_commitments AS commitment
  WHERE commitment.commitment_digest = NEW.aggregate_commitment_digest
    AND commitment.commitment_kind = 'AGGREGATE'
)
OR NOT EXISTS (
  SELECT 1 FROM ledger_events AS event
  WHERE event.event_id = NEW.ledger_event_id
    AND event.event_hash = NEW.ledger_event_hash
    AND event.actor = 'MINI/G0'
    AND event.event_type = 'SECTOR14_PUBLICATION_RELEASE_BOUND'
    AND event.subject_type = 'SECTOR12_5_PUBLICATION_RELEASE'
    AND event.subject_id = NEW.subject_digest
    AND event.payload_digest = NEW.subject_digest
)
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_EXACT_PUBLICATION_RELEASE_SUBJECT_REQUIRED');
END;
CREATE TRIGGER IF NOT EXISTS sector14_publication_release_subjects_no_update BEFORE UPDATE ON sector14_publication_release_subjects BEGIN SELECT RAISE(ABORT, 'sector14_publication_release_subjects is append-only'); END;
CREATE TRIGGER IF NOT EXISTS sector14_publication_release_subjects_no_delete BEFORE DELETE ON sector14_publication_release_subjects BEGIN SELECT RAISE(ABORT, 'sector14_publication_release_subjects is append-only'); END;

-- Finality is timely only when a fresh PUBLICATION_RELEASE authorization, the
-- local triad commit, publication admission, and measured Sector 12.5 result
-- are observed in one continuous-time domain and in that exact order.
CREATE TABLE IF NOT EXISTS sector14_finality_timing_receipts (
  receipt_digest TEXT PRIMARY KEY CHECK (length(receipt_digest) = 64 AND receipt_digest NOT GLOB '*[^0-9a-f]*'),
  slot_id TEXT NOT NULL,
  sequence TEXT NOT NULL CHECK (sequence GLOB '[0-9]*' AND sequence NOT GLOB '*[^0-9]*' AND sequence NOT GLOB '0*'),
  aggregate_commitment_digest TEXT NOT NULL UNIQUE REFERENCES sector14_public_commitments(commitment_digest),
  finalized_aggregate_digest TEXT NOT NULL CHECK (length(finalized_aggregate_digest) = 64 AND finalized_aggregate_digest NOT GLOB '*[^0-9a-f]*'),
  publication_release_subject_digest TEXT NOT NULL REFERENCES sector14_publication_release_subjects(subject_digest),
  publication_release_digest TEXT NOT NULL CHECK (length(publication_release_digest) = 64),
  slot_admission_clock_receipt_digest TEXT NOT NULL REFERENCES sector14_slot_admission_clock_receipts(receipt_digest),
  publication_authorization_status_receipt_digest TEXT NOT NULL REFERENCES sector14_authorization_status_receipts(receipt_digest),
  publication_observed_boot_session_id TEXT NOT NULL,
  publication_observed_monotonic_ns TEXT NOT NULL CHECK (publication_observed_monotonic_ns GLOB '[0-9]*' AND publication_observed_monotonic_ns NOT GLOB '*[^0-9]*' AND (publication_observed_monotonic_ns = '0' OR publication_observed_monotonic_ns NOT GLOB '0*')),
  publication_observed_at_utc TEXT NOT NULL,
  publication_aen_event_head_sequence TEXT NOT NULL CHECK (publication_aen_event_head_sequence GLOB '[0-9]*' AND publication_aen_event_head_sequence NOT GLOB '*[^0-9]*' AND (publication_aen_event_head_sequence = '0' OR publication_aen_event_head_sequence NOT GLOB '0*')),
  publication_aen_event_head_digest TEXT NOT NULL CHECK (length(publication_aen_event_head_digest) = 64),
  publication_admission_digest TEXT NOT NULL REFERENCES sector14_aggregate_admissions(aggregate_admission_digest),
  local_admission_boot_session_id TEXT NOT NULL,
  local_admission_observed_monotonic_ns TEXT NOT NULL CHECK (local_admission_observed_monotonic_ns GLOB '[0-9]*' AND local_admission_observed_monotonic_ns NOT GLOB '*[^0-9]*' AND (local_admission_observed_monotonic_ns = '0' OR local_admission_observed_monotonic_ns NOT GLOB '0*')),
  allowed_finality_latency_ns TEXT NOT NULL CHECK (allowed_finality_latency_ns = '1800000000000'),
  finality_receipt_digest TEXT NOT NULL UNIQUE REFERENCES sector14_chain_finality_receipts(receipt_digest),
  finality_validation_admission_digest TEXT NOT NULL UNIQUE REFERENCES sector14_finality_validation_admissions(validation_admission_digest),
  finality_observed_boot_session_id TEXT NOT NULL,
  finality_observed_monotonic_ns TEXT NOT NULL CHECK (finality_observed_monotonic_ns GLOB '[0-9]*' AND finality_observed_monotonic_ns NOT GLOB '*[^0-9]*' AND (finality_observed_monotonic_ns = '0' OR finality_observed_monotonic_ns NOT GLOB '0*')),
  finality_observed_at_utc TEXT NOT NULL,
  deadline_monotonic_ns TEXT NOT NULL CHECK (deadline_monotonic_ns GLOB '[0-9]*' AND deadline_monotonic_ns NOT GLOB '*[^0-9]*' AND deadline_monotonic_ns NOT GLOB '0*'),
  host_binding_digest TEXT NOT NULL CHECK (length(host_binding_digest) = 64),
  runtime_binding_digest TEXT NOT NULL CHECK (length(runtime_binding_digest) = 64),
  policy_digest TEXT NOT NULL CHECK (length(policy_digest) = 64),
  result TEXT NOT NULL CHECK (result IN ('ON_TIME', 'LATE', 'CLOCK_DOMAIN_CHANGED')),
  ledger_event_id TEXT NOT NULL REFERENCES ledger_events(event_id),
  ledger_event_hash TEXT NOT NULL CHECK (length(ledger_event_hash) = 64),
  receipt_json TEXT NOT NULL CHECK (json_valid(receipt_json)),
  created_at TEXT NOT NULL
);

CREATE TRIGGER IF NOT EXISTS sector14_finality_timing_exact
BEFORE INSERT ON sector14_finality_timing_receipts
WHEN (SELECT count(*) FROM json_each(NEW.receipt_json)) <> 4
OR json_extract(NEW.receipt_json, '$.schema') IS NOT 'agng.sector14.finality-timing-receipt.v1'
OR (SELECT count(*) FROM json_each(json_extract(NEW.receipt_json, '$.payload'))) <> 28
OR json_extract(NEW.receipt_json, '$.payload.protocol') IS NOT 'AGNG-SECTOR14-FINALITY-TIMING/1.0'
OR json_extract(NEW.receipt_json, '$.payload.state') IS NOT 'FINALITY_TIMING_DECIDED'
OR json_extract(NEW.receipt_json, '$.payload.slot_id') IS NOT NEW.slot_id
OR json_extract(NEW.receipt_json, '$.payload.sequence') IS NOT NEW.sequence
OR json_extract(NEW.receipt_json, '$.payload.aggregate_commitment_digest') IS NOT NEW.aggregate_commitment_digest
OR json_extract(NEW.receipt_json, '$.payload.finalized_aggregate_digest') IS NOT NEW.finalized_aggregate_digest
OR json_extract(NEW.receipt_json, '$.payload.publication_release_digest') IS NOT NEW.publication_release_digest
OR json_extract(NEW.receipt_json, '$.payload.slot_admission_clock_receipt_digest') IS NOT NEW.slot_admission_clock_receipt_digest
OR json_extract(NEW.receipt_json, '$.payload.publication_authorization_status_receipt_digest') IS NOT NEW.publication_authorization_status_receipt_digest
OR json_extract(NEW.receipt_json, '$.payload.publication_observed_boot_session_id') IS NOT NEW.publication_observed_boot_session_id
OR json_extract(NEW.receipt_json, '$.payload.publication_observed_monotonic_ns') IS NOT NEW.publication_observed_monotonic_ns
OR json_extract(NEW.receipt_json, '$.payload.publication_observed_at_utc') IS NOT NEW.publication_observed_at_utc
OR json_extract(NEW.receipt_json, '$.payload.publication_aen_event_head_sequence') IS NOT NEW.publication_aen_event_head_sequence
OR json_extract(NEW.receipt_json, '$.payload.publication_aen_event_head_digest') IS NOT NEW.publication_aen_event_head_digest
OR json_extract(NEW.receipt_json, '$.payload.publication_admission_digest') IS NOT NEW.publication_admission_digest
OR json_extract(NEW.receipt_json, '$.payload.local_admission_boot_session_id') IS NOT NEW.local_admission_boot_session_id
OR json_extract(NEW.receipt_json, '$.payload.local_admission_observed_monotonic_ns') IS NOT NEW.local_admission_observed_monotonic_ns
OR json_extract(NEW.receipt_json, '$.payload.allowed_finality_latency_ns') IS NOT NEW.allowed_finality_latency_ns
OR json_extract(NEW.receipt_json, '$.payload.finality_receipt_digest') IS NOT NEW.finality_receipt_digest
OR json_extract(NEW.receipt_json, '$.payload.finality_validation_admission_digest') IS NOT NEW.finality_validation_admission_digest
OR json_extract(NEW.receipt_json, '$.payload.finality_observed_boot_session_id') IS NOT NEW.finality_observed_boot_session_id
OR json_extract(NEW.receipt_json, '$.payload.finality_observed_monotonic_ns') IS NOT NEW.finality_observed_monotonic_ns
OR json_extract(NEW.receipt_json, '$.payload.finality_observed_at_utc') IS NOT NEW.finality_observed_at_utc
OR json_extract(NEW.receipt_json, '$.payload.deadline_monotonic_ns') IS NOT NEW.deadline_monotonic_ns
OR json_extract(NEW.receipt_json, '$.payload.host_binding_digest') IS NOT NEW.host_binding_digest
OR json_extract(NEW.receipt_json, '$.payload.runtime_binding_digest') IS NOT NEW.runtime_binding_digest
OR json_extract(NEW.receipt_json, '$.payload.policy_digest') IS NOT NEW.policy_digest
OR json_extract(NEW.receipt_json, '$.payload.result') IS NOT NEW.result
OR json_extract(NEW.receipt_json, '$.signer.algorithm') IS NOT 'ED25519'
OR json_extract(NEW.receipt_json, '$.signature.state') IS NOT 'SIGNED'
OR json_extract(NEW.receipt_json, '$.signature.canonicalization') IS NOT 'AGNG_SORTED_JSON_UTF8_LF_V1'
OR length(NEW.local_admission_observed_monotonic_ns) > 19
OR length(NEW.publication_observed_monotonic_ns) > 19
OR length(NEW.finality_observed_monotonic_ns) > 19
OR length(NEW.deadline_monotonic_ns) > 19
OR CAST(NEW.deadline_monotonic_ns AS INTEGER) <> CAST(NEW.local_admission_observed_monotonic_ns AS INTEGER) + 1800000000000
OR (
  NEW.result = 'CLOCK_DOMAIN_CHANGED'
  AND NEW.local_admission_boot_session_id = NEW.publication_observed_boot_session_id
  AND NEW.publication_observed_boot_session_id = NEW.finality_observed_boot_session_id
)
OR (
  NEW.result <> 'CLOCK_DOMAIN_CHANGED'
  AND (NEW.local_admission_boot_session_id <> NEW.publication_observed_boot_session_id
    OR NEW.publication_observed_boot_session_id <> NEW.finality_observed_boot_session_id)
)
OR (
  NEW.result <> 'CLOCK_DOMAIN_CHANGED'
  AND (CAST(NEW.publication_observed_monotonic_ns AS INTEGER) < CAST(NEW.local_admission_observed_monotonic_ns AS INTEGER)
    OR CAST(NEW.finality_observed_monotonic_ns AS INTEGER) < CAST(NEW.publication_observed_monotonic_ns AS INTEGER))
)
OR (NEW.result = 'ON_TIME' AND CAST(NEW.finality_observed_monotonic_ns AS INTEGER) > CAST(NEW.deadline_monotonic_ns AS INTEGER))
OR (NEW.result = 'LATE' AND CAST(NEW.finality_observed_monotonic_ns AS INTEGER) <= CAST(NEW.deadline_monotonic_ns AS INTEGER))
OR (julianday(NEW.finality_observed_at_utc) < julianday(NEW.publication_observed_at_utc))
OR NOT EXISTS (
  SELECT 1
  FROM sector14_slot_admission_clock_receipts AS clock
  JOIN sector14_public_commitments AS commitment ON commitment.commitment_digest = NEW.aggregate_commitment_digest
  JOIN sector14_publication_release_subjects AS release_subject ON release_subject.subject_digest = NEW.publication_release_subject_digest
  JOIN sector14_aggregate_admissions AS aggregate ON aggregate.aggregate_admission_digest = NEW.publication_admission_digest
  JOIN sector14_authorization_status_receipts AS authority ON authority.receipt_digest = NEW.publication_authorization_status_receipt_digest
  JOIN sector14_chain_finality_receipts AS finality ON finality.receipt_digest = NEW.finality_receipt_digest
  JOIN sector14_sector12_5_full_finality_receipts AS full ON full.receipt_digest = finality.sector12_5_full_finality_receipt_digest
  JOIN sector14_finality_validation_admissions AS validation ON validation.validation_admission_digest = NEW.finality_validation_admission_digest
  JOIN sector14_host_bindings AS binding ON binding.binding_digest = NEW.host_binding_digest
  JOIN ledger_events AS publication_event ON publication_event.event_id = commitment.admission_ledger_event_id
  WHERE clock.receipt_digest = NEW.slot_admission_clock_receipt_digest
    AND clock.slot_id = NEW.slot_id AND clock.sequence = NEW.sequence
    AND clock.result = 'ON_TIME'
    AND clock.boot_session_id = NEW.local_admission_boot_session_id
    AND clock.observed_monotonic_ns = NEW.local_admission_observed_monotonic_ns
    AND clock.host_binding_digest = NEW.host_binding_digest
    AND clock.runtime_binding_digest = NEW.runtime_binding_digest
    AND clock.policy_digest = NEW.policy_digest
    AND aggregate.slot_id = NEW.slot_id
    AND commitment.commitment_kind = 'AGGREGATE'
    AND commitment.slot_id = NEW.slot_id
    AND commitment.subject_digest = aggregate.aggregate_admission_digest
    AND release_subject.aggregate_commitment_digest = commitment.commitment_digest
    AND release_subject.release_digest = NEW.publication_release_digest
    AND publication_event.event_hash = commitment.admission_ledger_event_hash
    AND publication_event.actor = 'MINI/G0'
    AND publication_event.event_type = 'SECTOR14_AGGREGATE_PUBLIC_COMMITMENT_ADMITTED'
    AND publication_event.subject_type = 'SECTOR14_AGGREGATE_PUBLIC_COMMITMENT'
    AND publication_event.subject_id = commitment.commitment_digest
    AND publication_event.payload_digest = NEW.aggregate_commitment_digest
    AND authority.purpose = 'PUBLICATION_RELEASE'
    AND authority.effect_subject_type = 'SECTOR12_5_PUBLICATION_RELEASE'
    AND authority.effect_subject_digest = release_subject.subject_digest
    AND authority.checked_boot_session_id = NEW.publication_observed_boot_session_id
    AND authority.checked_monotonic_ns = NEW.publication_observed_monotonic_ns
    AND authority.checked_at_utc = NEW.publication_observed_at_utc
    AND authority.current_aen_event_head_sequence = NEW.publication_aen_event_head_sequence
    AND authority.current_aen_event_head_digest = NEW.publication_aen_event_head_digest
    AND authority.host_binding_digest = NEW.host_binding_digest
    AND authority.runtime_binding_digest = NEW.runtime_binding_digest
    AND authority.policy_digest = NEW.policy_digest
    AND finality.aggregate_commitment_digest = NEW.aggregate_commitment_digest
    AND finality.sector12_5_observed_at_utc = full.observed_at_utc
    AND full.release_sha256 = NEW.publication_release_digest
    AND julianday(full.observed_at_utc) <= julianday(NEW.finality_observed_at_utc)
    AND validation.finality_receipt_digest = NEW.finality_receipt_digest
    AND validation.full_sector12_5_receipt_digest = full.receipt_digest
    AND validation.commitment_digest = NEW.aggregate_commitment_digest
    AND validation.finalized_aggregate_digest = NEW.finalized_aggregate_digest
    AND binding.state = 'CURRENT'
    AND binding.runtime_binding_digest = NEW.runtime_binding_digest
    AND binding.policy_digest = NEW.policy_digest
    AND EXISTS (
      SELECT 1 FROM json_each(binding.binding_json, '$.aen.root_endpoints') AS endpoint
      WHERE json_extract(endpoint.value, '$.root_id') = 'MINI/G0'
        AND json_extract(endpoint.value, '$.receipt_verification_algorithm') = 'ED25519'
        AND json_extract(endpoint.value, '$.receipt_verification_public_key_fingerprint_sha256') = json_extract(NEW.receipt_json, '$.signer.public_key_fingerprint_sha256')
    )
)
OR NOT EXISTS (
  SELECT 1 FROM ledger_events AS event
  WHERE event.event_id = NEW.ledger_event_id
    AND event.event_hash = NEW.ledger_event_hash
    AND event.actor = 'MINI/G0'
    AND event.event_type = 'SECTOR14_FINALITY_TIMING_DECIDED'
    AND event.subject_type = 'SECTOR14_AGGREGATE_PUBLIC_COMMITMENT'
    AND event.subject_id = NEW.aggregate_commitment_digest
    AND event.payload_digest = NEW.receipt_digest
)
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_EXACT_FINALITY_TIMING_RECEIPT_REQUIRED');
END;

CREATE TRIGGER IF NOT EXISTS sector14_finality_timing_no_update BEFORE UPDATE ON sector14_finality_timing_receipts BEGIN SELECT RAISE(ABORT, 'sector14_finality_timing_receipts is append-only'); END;
CREATE TRIGGER IF NOT EXISTS sector14_finality_timing_no_delete BEFORE DELETE ON sector14_finality_timing_receipts BEGIN SELECT RAISE(ABORT, 'sector14_finality_timing_receipts is append-only'); END;

CREATE TABLE IF NOT EXISTS sector14_publication_events (
  event_id TEXT PRIMARY KEY,
  commitment_digest TEXT NOT NULL REFERENCES sector14_public_commitments(commitment_digest),
  event_ordinal INTEGER NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('ROOT_APPROVED', 'SIGNED', 'BROADCAST', 'CHAIN_FINAL', 'UNKNOWN', 'QUARANTINED')),
  evidence_digest TEXT NOT NULL CHECK (length(evidence_digest) = 64),
  validation_admission_digest TEXT REFERENCES sector14_finality_validation_admissions(validation_admission_digest),
  finality_timing_receipt_digest TEXT REFERENCES sector14_finality_timing_receipts(receipt_digest),
  evidence_json TEXT NOT NULL CHECK (json_valid(evidence_json)),
  cosmos_tx_hash TEXT,
  committed_height TEXT,
  committed_block_hash TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (commitment_digest, event_ordinal),
  CHECK (state <> 'CHAIN_FINAL' OR (validation_admission_digest IS NOT NULL AND finality_timing_receipt_digest IS NOT NULL))
);

CREATE TRIGGER IF NOT EXISTS sector14_chain_final_event_requires_typed_receipt
BEFORE INSERT ON sector14_publication_events
WHEN NEW.state = 'CHAIN_FINAL'
 AND NOT EXISTS (
   SELECT 1 FROM sector14_chain_finality_receipts AS receipt
   WHERE receipt.receipt_digest = NEW.evidence_digest
     AND receipt.aggregate_commitment_digest = NEW.commitment_digest
     AND receipt.tx_hash = NEW.cosmos_tx_hash
     AND receipt.height = NEW.committed_height
     AND receipt.block_hash = NEW.committed_block_hash
     AND EXISTS (
       SELECT 1 FROM sector14_finality_timing_receipts AS timing
       WHERE timing.receipt_digest = NEW.finality_timing_receipt_digest
         AND timing.aggregate_commitment_digest = NEW.commitment_digest
         AND timing.finality_receipt_digest = receipt.receipt_digest
         AND timing.finality_validation_admission_digest = NEW.validation_admission_digest
     )
     AND EXISTS (
       SELECT 1 FROM sector14_finality_validation_admissions AS validation
       WHERE validation.validation_admission_digest = NEW.validation_admission_digest
         AND validation.finality_receipt_digest = receipt.receipt_digest
         AND validation.commitment_digest = receipt.aggregate_commitment_digest
         AND validation.state = 'SECTOR12_5_FINALITY_CRYPTOGRAPHICALLY_VALIDATED'
     )
 )
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_CHAIN_FINAL_TYPED_RECEIPT_REQUIRED');
END;

-- G0 admits the exact three-root local result as one immutable aggregate only
-- after all three postchecked attestations are locally green and admitted.
-- This is still pre-LIVE evidence; chain finality and a distinct final
-- activation record remain required.
CREATE TABLE IF NOT EXISTS sector14_aggregate_admissions (
  aggregate_admission_digest TEXT PRIMARY KEY CHECK (length(aggregate_admission_digest) = 64),
  slot_id TEXT NOT NULL,
  binding_id TEXT NOT NULL REFERENCES sector14_host_bindings(binding_id),
  local_triad_digest TEXT NOT NULL UNIQUE REFERENCES sector14_slot_admission_clock_receipts(local_triad_digest),
  slot_admission_clock_receipt_digest TEXT NOT NULL UNIQUE REFERENCES sector14_slot_admission_clock_receipts(receipt_digest),
  authorization_status_receipt_digest TEXT NOT NULL REFERENCES sector14_authorization_status_receipts(receipt_digest),
  a0_attestation_digest TEXT NOT NULL REFERENCES sector14_hardware_attestations(attestation_digest),
  c0_attestation_digest TEXT NOT NULL REFERENCES sector14_hardware_attestations(attestation_digest),
  g0_attestation_digest TEXT NOT NULL REFERENCES sector14_hardware_attestations(attestation_digest),
  admission_ledger_event_id TEXT NOT NULL REFERENCES ledger_events(event_id),
  admission_ledger_event_hash TEXT NOT NULL CHECK (length(admission_ledger_event_hash) = 64),
  admission_json TEXT NOT NULL CHECK (json_valid(admission_json)),
  created_at TEXT NOT NULL,
  UNIQUE (slot_id, binding_id),
  UNIQUE (a0_attestation_digest, c0_attestation_digest, g0_attestation_digest)
);

CREATE TRIGGER IF NOT EXISTS sector14_aggregate_admission_requires_exact_triad
BEFORE INSERT ON sector14_aggregate_admissions
WHEN (SELECT count(*) FROM json_each(NEW.admission_json)) <> 10
OR json_extract(NEW.admission_json, '$.schema') IS NOT 'agng.sector14.aggregate-admission-record.v1'
OR json_extract(NEW.admission_json, '$.state') IS NOT 'G0_AGGREGATE_ADMITTED'
OR json_extract(NEW.admission_json, '$.slot_id') IS NOT NEW.slot_id
OR json_extract(NEW.admission_json, '$.binding_id') IS NOT NEW.binding_id
OR json_extract(NEW.admission_json, '$.local_triad_digest') IS NOT NEW.local_triad_digest
OR json_extract(NEW.admission_json, '$.slot_admission_clock_receipt_digest') IS NOT NEW.slot_admission_clock_receipt_digest
OR json_extract(NEW.admission_json, '$.authorization_status_receipt_digest') IS NOT NEW.authorization_status_receipt_digest
OR json_extract(NEW.admission_json, '$.a0_attestation_digest') IS NOT NEW.a0_attestation_digest
OR json_extract(NEW.admission_json, '$.c0_attestation_digest') IS NOT NEW.c0_attestation_digest
OR json_extract(NEW.admission_json, '$.g0_attestation_digest') IS NOT NEW.g0_attestation_digest
OR NOT EXISTS (
  SELECT 1
  FROM sector14_host_bindings AS binding
  JOIN sector14_hardware_attestations AS a0
    ON a0.attestation_digest = NEW.a0_attestation_digest
  JOIN sector14_hardware_attestations AS c0
    ON c0.attestation_digest = NEW.c0_attestation_digest
  JOIN sector14_hardware_attestations AS g0
    ON g0.attestation_digest = NEW.g0_attestation_digest
  JOIN sector14_attestation_slots AS a0_slot
    ON a0_slot.slot_id = a0.slot_id AND a0_slot.root_id = 'A0'
  JOIN sector14_attestation_slots AS c0_slot
    ON c0_slot.slot_id = c0.slot_id AND c0_slot.root_id = 'C0'
  JOIN sector14_attestation_slots AS g0_slot
    ON g0_slot.slot_id = g0.slot_id AND g0_slot.root_id = 'G0'
  JOIN sector14_postcheck_receipts AS a0_post
    ON a0_post.receipt_digest = a0.postcheck_receipt_digest
  JOIN sector14_postcheck_receipts AS c0_post
    ON c0_post.receipt_digest = c0.postcheck_receipt_digest
  JOIN sector14_postcheck_receipts AS g0_post
    ON g0_post.receipt_digest = g0.postcheck_receipt_digest
  JOIN sector14_runtime_state AS a0_runtime ON a0_runtime.root_id = 'A0'
  JOIN sector14_runtime_state AS c0_runtime ON c0_runtime.root_id = 'C0'
  JOIN sector14_runtime_state AS g0_runtime ON g0_runtime.root_id = 'G0'
  JOIN sector14_slot_admission_clock_receipts AS clock
    ON clock.receipt_digest = NEW.slot_admission_clock_receipt_digest
  JOIN sector14_slot_directive_advancements AS directive_advance
    ON directive_advance.slot_admission_clock_receipt_digest = clock.receipt_digest
  JOIN sector14_authorization_status_receipts AS authority
    ON authority.receipt_digest = NEW.authorization_status_receipt_digest
  JOIN sector14_authorization_state_events AS activation_state
    ON activation_state.state_event_digest = authority.activation_state_event_digest
  JOIN sector14_authorization_state_events AS standing_state
    ON standing_state.state_event_digest = authority.standing_state_event_digest
  JOIN owner_authorizations AS activation_auth
    ON activation_auth.authorization_id = binding.owner_authorization_id
  JOIN owner_requests AS activation_request
    ON activation_request.request_id = activation_auth.request_id
  JOIN owner_authorizations AS standing_auth
    ON standing_auth.authorization_id = binding.standing_publication_authorization_id
  JOIN owner_requests AS standing_request
    ON standing_request.request_id = standing_auth.request_id
  WHERE binding.binding_id = NEW.binding_id
    AND binding.state = 'CURRENT'
    AND a0.slot_id = NEW.slot_id AND a0.root_id = 'A0'
    AND c0.slot_id = NEW.slot_id AND c0.root_id = 'C0'
    AND g0.slot_id = NEW.slot_id AND g0.root_id = 'G0'
    AND a0.binding_id = NEW.binding_id
    AND c0.binding_id = NEW.binding_id
    AND g0.binding_id = NEW.binding_id
    AND a0.local_state = 'LOCAL_HW_GREEN' AND a0.admission_state = 'ADMITTED'
    AND c0.local_state = 'LOCAL_HW_GREEN' AND c0.admission_state = 'ADMITTED'
    AND g0.local_state = 'LOCAL_HW_GREEN' AND g0.admission_state = 'ADMITTED'
    AND a0_slot.state = 'ADMITTED' AND c0_slot.state = 'ADMITTED' AND g0_slot.state = 'ADMITTED'
    AND a0_slot.sequence = c0_slot.sequence AND a0_slot.sequence = g0_slot.sequence
    AND a0_slot.boot_session_id = c0_slot.boot_session_id AND a0_slot.boot_session_id = g0_slot.boot_session_id
    AND a0_slot.deadline_monotonic_ns = c0_slot.deadline_monotonic_ns AND a0_slot.deadline_monotonic_ns = g0_slot.deadline_monotonic_ns
    AND a0_slot.epoch_id = c0_slot.epoch_id AND a0_slot.epoch_id = g0_slot.epoch_id
    AND a0_slot.aen_fence = c0_slot.aen_fence AND a0_slot.aen_fence = g0_slot.aen_fence
    AND a0_slot.aen_event_head_sequence = c0_slot.aen_event_head_sequence AND a0_slot.aen_event_head_sequence = g0_slot.aen_event_head_sequence
    AND a0_slot.aen_event_head_digest = c0_slot.aen_event_head_digest AND a0_slot.aen_event_head_digest = g0_slot.aen_event_head_digest
    AND a0.evidence_manifest_digest = c0.evidence_manifest_digest AND a0.evidence_manifest_digest = g0.evidence_manifest_digest
    AND a0.chain_id = c0.chain_id AND a0.chain_id = g0.chain_id
    AND a0.finalized_height = c0.finalized_height AND a0.finalized_height = g0.finalized_height
    AND a0.finalized_block_hash = c0.finalized_block_hash AND a0.finalized_block_hash = g0.finalized_block_hash
    AND a0_post.signer_key_fingerprint = c0_post.signer_key_fingerprint
    AND a0_post.signer_key_fingerprint = g0_post.signer_key_fingerprint
    AND a0_runtime.binding_id = NEW.binding_id AND a0_runtime.local_state = 'LOCAL_HW_GREEN'
    AND c0_runtime.binding_id = NEW.binding_id AND c0_runtime.local_state = 'LOCAL_HW_GREEN'
    AND g0_runtime.binding_id = NEW.binding_id AND g0_runtime.local_state = 'LOCAL_HW_GREEN'
    AND a0_runtime.last_attestation_digest = NEW.a0_attestation_digest
    AND c0_runtime.last_attestation_digest = NEW.c0_attestation_digest
    AND g0_runtime.last_attestation_digest = NEW.g0_attestation_digest
    AND a0_runtime.last_sequence = a0_slot.sequence
    AND c0_runtime.last_sequence = c0_slot.sequence
    AND g0_runtime.last_sequence = g0_slot.sequence
    AND clock.local_triad_digest = NEW.local_triad_digest
    AND clock.slot_id = NEW.slot_id
    AND clock.result = 'ON_TIME'
    AND clock.authorization_status_receipt_digest = authority.receipt_digest
    AND clock.a0_attestation_digest = NEW.a0_attestation_digest
    AND clock.c0_attestation_digest = NEW.c0_attestation_digest
    AND clock.g0_attestation_digest = NEW.g0_attestation_digest
    AND clock.host_binding_digest = binding.binding_digest
    AND clock.runtime_binding_digest = binding.runtime_binding_digest
    AND clock.policy_digest = binding.policy_digest
    AND directive_advance.slot_id = NEW.slot_id
    AND directive_advance.slot_plan_digest = clock.slot_plan_digest
    AND directive_advance.consumed_slot_directive_digest = a0_slot.slot_directive_digest
    AND c0_slot.slot_directive_digest = directive_advance.consumed_slot_directive_digest
    AND g0_slot.slot_directive_digest = directive_advance.consumed_slot_directive_digest
    AND authority.purpose = 'SLOT_COMMIT'
    AND authority.effect_subject_type = 'LOCAL_TRIAD'
    AND authority.effect_subject_digest = NEW.local_triad_digest
    AND authority.binding_id = binding.binding_id
    AND authority.activation_authorization_id = activation_auth.authorization_id
    AND authority.standing_authorization_id = standing_auth.authorization_id
    AND activation_state.authorization_id = activation_auth.authorization_id
    AND activation_state.authorization_state = 'ACTIVE'
    AND activation_state.revocation_directive_digest IS NULL
    AND standing_state.authorization_id = standing_auth.authorization_id
    AND standing_state.authorization_state = 'ACTIVE'
    AND standing_state.revocation_directive_digest IS NULL
    AND NOT EXISTS (SELECT 1 FROM sector14_authorization_state_events AS later WHERE later.previous_state_event_digest = activation_state.state_event_digest)
    AND NOT EXISTS (SELECT 1 FROM sector14_authorization_state_events AS later WHERE later.previous_state_event_digest = standing_state.state_event_digest)
    AND NOT EXISTS (
      SELECT 1 FROM sector14_commit_timing_receipts AS timing
      WHERE timing.slot_id = NEW.slot_id
        AND timing.root_id IN ('A0', 'C0', 'G0')
    )
    AND activation_auth.decision = 'APPROVE'
    AND activation_auth.scope = 'SECTOR14_LOCAL_TEE_ACTIVATION'
    AND activation_auth.expires_at IS NOT NULL
    AND julianday(activation_auth.expires_at) > julianday('now')
    AND activation_request.status = 'APPROVED'
    AND activation_request.subject_type = 'SECTOR14_ACTIVATION_CANDIDATE'
    AND activation_request.subject_id = binding.binding_id
    AND activation_request.payload_digest = binding.activation_candidate_digest
    AND standing_auth.authorization_digest = binding.standing_publication_authorization_digest
    AND standing_auth.decision = 'APPROVE'
    AND standing_auth.scope = 'AEN_ATTESTATION_COMMITMENT_V1'
    AND standing_auth.expires_at IS NOT NULL
    AND julianday(standing_auth.expires_at) > julianday('now')
    AND standing_request.status = 'APPROVED'
    AND standing_request.subject_type = 'SECTOR14_PUBLICATION_POLICY'
    AND standing_request.subject_id = binding.binding_id
    AND standing_request.payload_digest = binding.policy_digest
)
OR NOT EXISTS (
  SELECT 1 FROM ledger_events AS event
  WHERE event.event_id = NEW.admission_ledger_event_id
    AND event.event_hash = NEW.admission_ledger_event_hash
    AND event.actor = 'MINI/G0'
    AND event.event_type = 'SECTOR14_TRIAD_AGGREGATE_ADMITTED'
    AND event.subject_type = 'SECTOR14_ATTESTATION_TRIAD'
    AND event.subject_id = NEW.aggregate_admission_digest
    AND event.payload_digest = NEW.aggregate_admission_digest
)
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_G0_AGGREGATE_ADMISSION_EXACT_TRIAD_REQUIRED');
END;

CREATE TRIGGER IF NOT EXISTS sector14_aggregate_admissions_no_update
BEFORE UPDATE ON sector14_aggregate_admissions BEGIN
  SELECT RAISE(ABORT, 'sector14_aggregate_admissions is append-only');
END;
CREATE TRIGGER IF NOT EXISTS sector14_aggregate_admissions_no_delete
BEFORE DELETE ON sector14_aggregate_admissions BEGIN
  SELECT RAISE(ABORT, 'sector14_aggregate_admissions is append-only');
END;

-- validateFinalActivationRecord() is the executable schema/cryptographic join
-- boundary. Its canonical receipt is admitted by G0 before the distinct LIVE
-- registration row; SQL binds the exact validated record bytes and receipt.
CREATE TABLE IF NOT EXISTS sector14_final_activation_validation_receipts (
  validation_receipt_digest TEXT PRIMARY KEY CHECK (length(validation_receipt_digest) = 64),
  final_activation_digest TEXT NOT NULL UNIQUE CHECK (length(final_activation_digest) = 64),
  final_activation_id TEXT NOT NULL,
  binding_id TEXT NOT NULL REFERENCES sector14_host_bindings(binding_id),
  validated_at_utc TEXT NOT NULL,
  validated_boot_session_id TEXT NOT NULL,
  validated_monotonic_ns TEXT NOT NULL CHECK (validated_monotonic_ns GLOB '[0-9]*' AND validated_monotonic_ns NOT GLOB '*[^0-9]*' AND (validated_monotonic_ns = '0' OR validated_monotonic_ns NOT GLOB '0*')),
  enforcement_admission_digest TEXT NOT NULL REFERENCES sector14_enforcement_admissions(enforcement_admission_digest),
  final_activation_authorization_status_receipt_digest TEXT NOT NULL REFERENCES sector14_authorization_status_receipts(receipt_digest),
  aggregate_commitment_digest TEXT NOT NULL REFERENCES sector14_public_commitments(commitment_digest),
  slot_admission_clock_receipt_digest TEXT REFERENCES sector14_slot_admission_clock_receipts(receipt_digest),
  finality_timing_receipt_digest TEXT REFERENCES sector14_finality_timing_receipts(receipt_digest),
  sector12_5_finality_receipt_digest TEXT NOT NULL REFERENCES sector14_chain_finality_receipts(receipt_digest),
  chain_final_event_id TEXT NOT NULL REFERENCES sector14_publication_events(event_id),
  validator_executable_digest TEXT NOT NULL CHECK (length(validator_executable_digest) = 64),
  validator_schema_digest TEXT NOT NULL CHECK (length(validator_schema_digest) = 64),
  state TEXT NOT NULL CHECK (state = 'FINAL_ACTIVATION_VALIDATED_READY_FOR_DISTINCT_G0_REGISTRATION'),
  record_json TEXT NOT NULL CHECK (json_valid(record_json)),
  receipt_json TEXT NOT NULL CHECK (json_valid(receipt_json)),
  ledger_event_id TEXT NOT NULL REFERENCES ledger_events(event_id),
  ledger_event_hash TEXT NOT NULL CHECK (length(ledger_event_hash) = 64),
  created_at TEXT NOT NULL
);

CREATE TRIGGER IF NOT EXISTS sector14_final_activation_validation_requires_exact_record
BEFORE INSERT ON sector14_final_activation_validation_receipts
WHEN (SELECT count(*) FROM json_each(NEW.receipt_json)) <> 17
OR json_extract(NEW.receipt_json, '$.schema') IS NOT 'agng.sector14.final-activation-validation-receipt.v1'
OR json_extract(NEW.receipt_json, '$.protocol') IS NOT 'AGNG-SECTOR14-FINAL-ACTIVATION-RECORD/1.0.0'
OR json_extract(NEW.receipt_json, '$.final_activation_id') IS NOT NEW.final_activation_id
OR json_extract(NEW.receipt_json, '$.binding_id') IS NOT NEW.binding_id
OR json_extract(NEW.receipt_json, '$.record_digest') IS NOT NEW.final_activation_digest
OR json_extract(NEW.receipt_json, '$.validated_at_utc') IS NOT NEW.validated_at_utc
OR json_extract(NEW.receipt_json, '$.validated_boot_session_id') IS NOT NEW.validated_boot_session_id
OR json_extract(NEW.receipt_json, '$.validated_monotonic_ns') IS NOT NEW.validated_monotonic_ns
OR json_extract(NEW.receipt_json, '$.enforcement_admission_record_digest') IS NOT NEW.enforcement_admission_digest
OR json_extract(NEW.receipt_json, '$.final_activation_authorization_status_receipt_digest') IS NOT NEW.final_activation_authorization_status_receipt_digest
OR json_extract(NEW.receipt_json, '$.aggregate_commitment_digest') IS NOT NEW.aggregate_commitment_digest
OR json_extract(NEW.receipt_json, '$.slot_admission_clock_receipt_digest') IS NOT NEW.slot_admission_clock_receipt_digest
OR json_extract(NEW.receipt_json, '$.finality_timing_receipt_digest') IS NOT NEW.finality_timing_receipt_digest
OR json_extract(NEW.receipt_json, '$.sector12_5_finality_receipt_digest') IS NOT NEW.sector12_5_finality_receipt_digest
OR json_extract(NEW.receipt_json, '$.chain_final_event_id') IS NOT NEW.chain_final_event_id
OR json_extract(NEW.receipt_json, '$.computed_terminal') IS NOT 'LIVE_SECTOR14_LOCAL_TEE'
OR json_extract(NEW.receipt_json, '$.state') IS NOT NEW.state
OR json_extract(NEW.record_json, '$.protocol') IS NOT 'AGNG-SECTOR14-FINAL-ACTIVATION-RECORD/1.0.0'
OR json_extract(NEW.record_json, '$.final_activation_id') IS NOT NEW.final_activation_id
OR json_extract(NEW.record_json, '$.binding_id') IS NOT NEW.binding_id
OR json_extract(NEW.record_json, '$.computed_terminal') IS NOT 'LIVE_SECTOR14_LOCAL_TEE'
OR NOT EXISTS (
  SELECT 1
  FROM sector14_host_bindings AS binding
  JOIN sector14_enforcement_admissions AS admission
    ON admission.enforcement_admission_digest = NEW.enforcement_admission_digest
  JOIN sector14_chain_finality_receipts AS finality
    ON finality.receipt_digest = NEW.sector12_5_finality_receipt_digest
  JOIN sector14_slot_admission_clock_receipts AS clock
    ON clock.receipt_digest = NEW.slot_admission_clock_receipt_digest
  JOIN sector14_publication_events AS chain_event
    ON chain_event.event_id = NEW.chain_final_event_id
  JOIN sector14_finality_timing_receipts AS timing
    ON timing.receipt_digest = NEW.finality_timing_receipt_digest
  JOIN sector14_authorization_status_receipts AS authority
    ON authority.receipt_digest = NEW.final_activation_authorization_status_receipt_digest
  JOIN owner_authorizations AS activation_authorization
    ON activation_authorization.authorization_id = authority.activation_authorization_id
  JOIN sector14_authorization_state_events AS activation_state
    ON activation_state.state_event_digest = authority.activation_state_event_digest
  JOIN owner_authorizations AS standing_authorization
    ON standing_authorization.authorization_id = authority.standing_authorization_id
  JOIN sector14_authorization_state_events AS standing_state
    ON standing_state.state_event_digest = authority.standing_state_event_digest
  JOIN sector14_runtime_state AS g0_runtime ON g0_runtime.root_id = 'G0'
  WHERE binding.binding_id = NEW.binding_id
    AND binding.state = 'CURRENT'
    AND admission.binding_id = binding.binding_id
    AND finality.aggregate_commitment_digest = NEW.aggregate_commitment_digest
    AND clock.slot_id = timing.slot_id
    AND clock.receipt_digest = timing.slot_admission_clock_receipt_digest
    AND clock.result = 'ON_TIME'
    AND chain_event.commitment_digest = NEW.aggregate_commitment_digest
    AND chain_event.evidence_digest = finality.receipt_digest
    AND chain_event.state = 'CHAIN_FINAL'
    AND chain_event.finality_timing_receipt_digest = timing.receipt_digest
    AND timing.aggregate_commitment_digest = NEW.aggregate_commitment_digest
    AND timing.finality_receipt_digest = finality.receipt_digest
    AND timing.result = 'ON_TIME'
    AND authority.purpose = 'FINAL_ACTIVATION'
    AND authority.effect_subject_type = 'FINAL_ACTIVATION_RECORD'
    AND authority.effect_subject_digest = NEW.final_activation_digest
    AND authority.binding_id = binding.binding_id
    AND authority.host_binding_digest = binding.binding_digest
    AND authority.runtime_binding_digest = binding.runtime_binding_digest
    AND authority.policy_digest = binding.policy_digest
    AND authority.checked_at_utc = NEW.validated_at_utc
    AND authority.checked_boot_session_id = NEW.validated_boot_session_id
    AND authority.checked_monotonic_ns = NEW.validated_monotonic_ns
    AND authority.current_aen_event_head_sequence = g0_runtime.aen_event_head_sequence
    AND authority.current_aen_event_head_digest = g0_runtime.aen_event_head_digest
    AND activation_authorization.expires_at IS NOT NULL
    AND julianday(activation_authorization.expires_at) > julianday(NEW.validated_at_utc)
    AND standing_authorization.expires_at IS NOT NULL
    AND julianday(standing_authorization.expires_at) > julianday(NEW.validated_at_utc)
    AND activation_state.authorization_state = 'ACTIVE'
    AND activation_state.revocation_directive_digest IS NULL
    AND standing_state.authorization_state = 'ACTIVE'
    AND standing_state.revocation_directive_digest IS NULL
    AND NOT EXISTS (SELECT 1 FROM sector14_authorization_state_events AS later WHERE later.previous_state_event_digest = activation_state.state_event_digest)
    AND NOT EXISTS (SELECT 1 FROM sector14_authorization_state_events AS later WHERE later.previous_state_event_digest = standing_state.state_event_digest)
    AND json_extract(binding.binding_json, '$.components.coordinator_executable_digest_sha256') = NEW.validator_executable_digest
    AND json_extract(binding.binding_json, '$.components.final_activation_schema_digest_sha256') = NEW.validator_schema_digest
)
OR NOT EXISTS (
  SELECT 1 FROM ledger_events AS event
  WHERE event.event_id = NEW.ledger_event_id
    AND event.event_hash = NEW.ledger_event_hash
    AND event.actor = 'MINI/G0'
    AND event.event_type = 'SECTOR14_FINAL_ACTIVATION_VALIDATED'
    AND event.subject_type = 'SECTOR14_FINAL_ACTIVATION_VALIDATION'
    AND event.subject_id = NEW.final_activation_digest
    AND event.payload_digest = NEW.validation_receipt_digest
)
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_FINAL_ACTIVATION_EXECUTABLE_VALIDATION_REQUIRED');
END;

-- This is the only typed SQL home for the external terminal
-- LIVE_SECTOR14_LOCAL_TEE. It cannot exist during bootstrap enforcement: it
-- joins the current three-root runtime result, authenticated G0 aggregate,
-- public aggregate commitment, typed Sector 12.5 finality receipt, CHAIN_FINAL
-- event, and canonical G0 final-activation event.  The production G0 adapter
-- must register the three sector14_registration_clock_* SQL functions on its
-- private writer connection.  After BEGIN IMMEDIATE, the adapter captures one
-- native clock sample inside that transaction and memoizes it behind all three
-- functions through COMMIT.  A
-- generic SQLite connection has no such functions and therefore fails closed;
-- inserted timestamps are never treated as a current-clock source.
CREATE TABLE IF NOT EXISTS sector14_final_activation_records (
  final_activation_digest TEXT PRIMARY KEY CHECK (length(final_activation_digest) = 64),
  terminal TEXT NOT NULL CHECK (terminal = 'LIVE_SECTOR14_LOCAL_TEE'),
  binding_id TEXT NOT NULL REFERENCES sector14_host_bindings(binding_id),
  binding_digest TEXT NOT NULL CHECK (length(binding_digest) = 64),
  enforcement_admission_digest TEXT NOT NULL REFERENCES sector14_enforcement_admissions(enforcement_admission_digest),
  aggregate_admission_digest TEXT NOT NULL REFERENCES sector14_aggregate_admissions(aggregate_admission_digest),
  commitment_digest TEXT NOT NULL REFERENCES sector14_public_commitments(commitment_digest),
  chain_finality_receipt_digest TEXT NOT NULL REFERENCES sector14_chain_finality_receipts(receipt_digest),
  chain_final_event_id TEXT NOT NULL REFERENCES sector14_publication_events(event_id),
  activation_ledger_event_id TEXT NOT NULL REFERENCES ledger_events(event_id),
  activation_ledger_event_hash TEXT NOT NULL CHECK (length(activation_ledger_event_hash) = 64),
  validation_receipt_digest TEXT NOT NULL REFERENCES sector14_final_activation_validation_receipts(validation_receipt_digest),
  registration_authorization_status_receipt_digest TEXT NOT NULL REFERENCES sector14_authorization_status_receipts(receipt_digest),
  registration_authorization_predecessor_event_sequence TEXT NOT NULL CHECK (registration_authorization_predecessor_event_sequence GLOB '[1-9][0-9]*'),
  registration_authorization_predecessor_event_digest TEXT NOT NULL CHECK (length(registration_authorization_predecessor_event_digest) = 64 AND registration_authorization_predecessor_event_digest NOT GLOB '*[^0-9a-f]*'),
  registration_observed_boot_session_id TEXT NOT NULL,
  registration_observed_monotonic_ns TEXT NOT NULL CHECK (registration_observed_monotonic_ns GLOB '[0-9]*' AND registration_observed_monotonic_ns NOT GLOB '*[^0-9]*' AND (registration_observed_monotonic_ns = '0' OR registration_observed_monotonic_ns NOT GLOB '0*')),
  registration_observed_utc TEXT NOT NULL,
  activation_ledger_event_sequence TEXT NOT NULL CHECK (activation_ledger_event_sequence GLOB '[1-9][0-9]*'),
  post_activation_ledger_event_head_sequence TEXT NOT NULL CHECK (post_activation_ledger_event_head_sequence GLOB '[1-9][0-9]*'),
  post_activation_ledger_event_head_digest TEXT NOT NULL CHECK (length(post_activation_ledger_event_head_digest) = 64 AND post_activation_ledger_event_head_digest NOT GLOB '*[^0-9a-f]*'),
  registration_receipt_digest TEXT NOT NULL UNIQUE CHECK (length(registration_receipt_digest) = 64 AND registration_receipt_digest NOT GLOB '*[^0-9a-f]*'),
  registration_g0_transaction_id TEXT NOT NULL UNIQUE,
  registration_receipt_json TEXT NOT NULL CHECK (json_valid(registration_receipt_json)),
  final_activation_json TEXT NOT NULL CHECK (json_valid(final_activation_json)),
  created_at TEXT NOT NULL,
  UNIQUE (binding_id)
);

CREATE TRIGGER IF NOT EXISTS sector14_final_activation_requires_local_and_chain_evidence
BEFORE INSERT ON sector14_final_activation_records
WHEN json_extract(NEW.final_activation_json, '$.protocol') IS NOT 'AGNG-SECTOR14-FINAL-ACTIVATION-RECORD/1.0.0'
OR json_extract(NEW.final_activation_json, '$.computed_terminal') IS NOT NEW.terminal
OR json_extract(NEW.final_activation_json, '$.adopted_digests.host_binding_sha256') IS NOT NEW.binding_digest
OR json_extract(NEW.final_activation_json, '$.adopted_digests.enforcement_admission_proof_digest_sha256') IS NOT NEW.enforcement_admission_digest
OR json_extract(NEW.final_activation_json, '$.first_live_slot.aggregate_admission_digest_sha256') IS NOT NEW.aggregate_admission_digest
OR json_extract(NEW.final_activation_json, '$.first_live_slot.aggregate_commitment_digest_sha256') IS NOT NEW.commitment_digest
OR json_extract(NEW.final_activation_json, '$.first_final_commitment.sector12_5_finality_receipt_digest_sha256') IS NOT NEW.chain_finality_receipt_digest
OR json_extract(NEW.final_activation_json, '$.first_final_commitment.chain_final_event_id') IS NOT NEW.chain_final_event_id
OR (SELECT count(*) FROM json_each(NEW.registration_receipt_json)) <> 24
OR json_extract(NEW.registration_receipt_json, '$.schema') IS NOT 'agng.sector14.final-activation-registration-receipt.v1'
OR json_extract(NEW.registration_receipt_json, '$.authority') IS NOT 'MINI/G0'
OR json_extract(NEW.registration_receipt_json, '$.scope') IS NOT 'FINAL_ACTIVATION_REGISTRATION_ATOMIC'
OR json_extract(NEW.registration_receipt_json, '$.state') IS NOT 'FINAL_ACTIVATION_REGISTERED'
OR json_extract(NEW.registration_receipt_json, '$.transaction_mode') IS NOT 'BEGIN_IMMEDIATE'
OR (SELECT count(*) FROM json_each(json_extract(NEW.registration_receipt_json, '$.clock_guard_functions'))) <> 3
OR json_extract(NEW.registration_receipt_json, '$.clock_guard_functions[0]') IS NOT 'sector14_registration_clock_boot_session_id'
OR json_extract(NEW.registration_receipt_json, '$.clock_guard_functions[1]') IS NOT 'sector14_registration_clock_continuous_ns'
OR json_extract(NEW.registration_receipt_json, '$.clock_guard_functions[2]') IS NOT 'sector14_registration_clock_utc'
OR json_extract(NEW.registration_receipt_json, '$.authorization_and_clock_sampled_inside_transaction') IS NOT 1
OR json_extract(NEW.registration_receipt_json, '$.final_activation_digest') IS NOT NEW.final_activation_digest
OR json_extract(NEW.registration_receipt_json, '$.validation_receipt_digest') IS NOT NEW.validation_receipt_digest
OR json_extract(NEW.registration_receipt_json, '$.registration_authorization_status_receipt_digest') IS NOT NEW.registration_authorization_status_receipt_digest
OR json_extract(NEW.registration_receipt_json, '$.binding_id') IS NOT NEW.binding_id
OR json_extract(NEW.registration_receipt_json, '$.host_binding_digest') IS NOT NEW.binding_digest
OR json_extract(NEW.registration_receipt_json, '$.registration_observed_boot_session_id') IS NOT NEW.registration_observed_boot_session_id
OR json_extract(NEW.registration_receipt_json, '$.registration_observed_monotonic_ns') IS NOT NEW.registration_observed_monotonic_ns
OR json_extract(NEW.registration_receipt_json, '$.registration_observed_utc') IS NOT NEW.registration_observed_utc
OR json_extract(NEW.registration_receipt_json, '$.registration_authorization_predecessor_event_sequence') IS NOT NEW.registration_authorization_predecessor_event_sequence
OR json_extract(NEW.registration_receipt_json, '$.registration_authorization_predecessor_event_digest') IS NOT NEW.registration_authorization_predecessor_event_digest
OR json_extract(NEW.registration_receipt_json, '$.activation_ledger_event_id') IS NOT NEW.activation_ledger_event_id
OR json_extract(NEW.registration_receipt_json, '$.activation_ledger_event_sequence') IS NOT NEW.activation_ledger_event_sequence
OR json_extract(NEW.registration_receipt_json, '$.activation_ledger_event_hash') IS NOT NEW.activation_ledger_event_hash
OR json_extract(NEW.registration_receipt_json, '$.post_activation_ledger_event_head_sequence') IS NOT NEW.post_activation_ledger_event_head_sequence
OR json_extract(NEW.registration_receipt_json, '$.post_activation_ledger_event_head_digest') IS NOT NEW.post_activation_ledger_event_head_digest
OR json_extract(NEW.registration_receipt_json, '$.g0_transaction_id') IS NOT NEW.registration_g0_transaction_id
OR json_extract(NEW.registration_receipt_json, '$.receipt_digest') IS NOT NEW.registration_receipt_digest
OR sector14_registration_clock_boot_session_id() IS NOT NEW.registration_observed_boot_session_id
OR sector14_registration_clock_continuous_ns() IS NOT NEW.registration_observed_monotonic_ns
OR sector14_registration_clock_utc() IS NOT NEW.registration_observed_utc
OR NEW.created_at IS NOT NEW.registration_observed_utc
OR (SELECT mode FROM sector14_protocol_control WHERE singleton_id = 1) <> 'ENFORCED'
OR (SELECT runtime_convergence_state FROM sector14_protocol_control WHERE singleton_id = 1) <> 'CONVERGED'
OR NOT EXISTS (
  SELECT 1
  FROM sector14_host_bindings AS binding
  JOIN owner_authorizations AS activation_auth
    ON activation_auth.authorization_id = binding.owner_authorization_id
  JOIN owner_requests AS activation_request
    ON activation_request.request_id = activation_auth.request_id
  JOIN owner_authorizations AS standing_auth
    ON standing_auth.authorization_id = binding.standing_publication_authorization_id
  JOIN owner_requests AS standing_request
    ON standing_request.request_id = standing_auth.request_id
  WHERE binding.binding_id = NEW.binding_id
    AND binding.state = 'CURRENT'
    AND activation_auth.decision = 'APPROVE'
    AND activation_auth.scope = 'SECTOR14_LOCAL_TEE_ACTIVATION'
    AND activation_auth.expires_at IS NOT NULL
    AND julianday(activation_auth.expires_at) > julianday('now')
    AND activation_request.status = 'APPROVED'
    AND activation_request.subject_type = 'SECTOR14_ACTIVATION_CANDIDATE'
    AND activation_request.subject_id = binding.binding_id
    AND activation_request.payload_digest = binding.activation_candidate_digest
    AND standing_auth.authorization_digest = binding.standing_publication_authorization_digest
    AND standing_auth.decision = 'APPROVE'
    AND standing_auth.scope = 'AEN_ATTESTATION_COMMITMENT_V1'
    AND standing_auth.expires_at IS NOT NULL
    AND julianday(standing_auth.expires_at) > julianday('now')
    AND standing_request.status = 'APPROVED'
    AND standing_request.subject_type = 'SECTOR14_PUBLICATION_POLICY'
    AND standing_request.subject_id = binding.binding_id
    AND standing_request.payload_digest = binding.policy_digest
)
OR NOT EXISTS (
  SELECT 1
  FROM sector14_host_bindings AS binding
  JOIN sector14_enforcement_admissions AS admission
    ON admission.enforcement_admission_digest = NEW.enforcement_admission_digest
  JOIN sector14_aggregate_admissions AS aggregate
    ON aggregate.aggregate_admission_digest = NEW.aggregate_admission_digest
  JOIN sector14_public_commitments AS commitment
    ON commitment.commitment_digest = NEW.commitment_digest
  JOIN sector14_chain_finality_receipts AS finality
    ON finality.receipt_digest = NEW.chain_finality_receipt_digest
  JOIN sector14_publication_events AS final_event
    ON final_event.event_id = NEW.chain_final_event_id
  JOIN sector14_finality_timing_receipts AS timing
    ON timing.receipt_digest = final_event.finality_timing_receipt_digest
  JOIN sector14_authorization_status_receipts AS registration_authority
    ON registration_authority.receipt_digest = NEW.registration_authorization_status_receipt_digest
  JOIN owner_authorizations AS registration_activation
    ON registration_activation.authorization_id = registration_authority.activation_authorization_id
  JOIN sector14_authorization_state_events AS registration_activation_state
    ON registration_activation_state.state_event_digest = registration_authority.activation_state_event_digest
  JOIN owner_authorizations AS registration_standing
    ON registration_standing.authorization_id = registration_authority.standing_authorization_id
  JOIN sector14_authorization_state_events AS registration_standing_state
    ON registration_standing_state.state_event_digest = registration_authority.standing_state_event_digest
  JOIN sector14_runtime_state AS registration_g0_runtime ON registration_g0_runtime.root_id = 'G0'
  JOIN sector14_runtime_state AS a0_runtime ON a0_runtime.root_id = 'A0'
  JOIN sector14_runtime_state AS c0_runtime ON c0_runtime.root_id = 'C0'
  JOIN sector14_runtime_state AS g0_runtime ON g0_runtime.root_id = 'G0'
  WHERE binding.binding_id = NEW.binding_id
    AND binding.binding_digest = NEW.binding_digest
    AND binding.state = 'CURRENT'
    AND admission.binding_id = NEW.binding_id
    AND aggregate.binding_id = NEW.binding_id
    AND commitment.commitment_kind = 'AGGREGATE'
    AND commitment.slot_id = aggregate.slot_id
    AND commitment.subject_digest = aggregate.aggregate_admission_digest
    AND finality.aggregate_commitment_digest = commitment.commitment_digest
    AND final_event.commitment_digest = commitment.commitment_digest
    AND final_event.state = 'CHAIN_FINAL'
    AND final_event.evidence_digest = finality.receipt_digest
    AND timing.aggregate_commitment_digest = commitment.commitment_digest
    AND timing.finality_receipt_digest = finality.receipt_digest
    AND timing.result = 'ON_TIME'
    AND registration_authority.purpose = 'FINAL_ACTIVATION'
    AND registration_authority.effect_subject_type = 'FINAL_ACTIVATION_RECORD'
    AND registration_authority.effect_subject_digest = NEW.final_activation_digest
    AND registration_authority.binding_id = binding.binding_id
    AND registration_authority.host_binding_digest = binding.binding_digest
    AND registration_authority.runtime_binding_digest = binding.runtime_binding_digest
    AND registration_authority.policy_digest = binding.policy_digest
    AND registration_authority.checked_boot_session_id = NEW.registration_observed_boot_session_id
    AND registration_authority.checked_monotonic_ns = NEW.registration_observed_monotonic_ns
    AND registration_authority.checked_at_utc = NEW.registration_observed_utc
    AND registration_authority.current_aen_event_head_sequence = registration_g0_runtime.aen_event_head_sequence
    AND registration_authority.current_aen_event_head_digest = registration_g0_runtime.aen_event_head_digest
    AND registration_activation.expires_at IS NOT NULL
    AND julianday(registration_activation.expires_at) > julianday(NEW.registration_observed_utc)
    AND registration_standing.expires_at IS NOT NULL
    AND julianday(registration_standing.expires_at) > julianday(NEW.registration_observed_utc)
    AND registration_activation_state.authorization_state = 'ACTIVE'
    AND registration_activation_state.revocation_directive_digest IS NULL
    AND registration_standing_state.authorization_state = 'ACTIVE'
    AND registration_standing_state.revocation_directive_digest IS NULL
    AND NOT EXISTS (SELECT 1 FROM sector14_authorization_state_events AS later WHERE later.previous_state_event_digest = registration_activation_state.state_event_digest)
    AND NOT EXISTS (SELECT 1 FROM sector14_authorization_state_events AS later WHERE later.previous_state_event_digest = registration_standing_state.state_event_digest)
    AND a0_runtime.binding_id = NEW.binding_id
    AND c0_runtime.binding_id = NEW.binding_id
    AND g0_runtime.binding_id = NEW.binding_id
    AND a0_runtime.local_state = 'LOCAL_HW_GREEN'
    AND c0_runtime.local_state = 'LOCAL_HW_GREEN'
    AND g0_runtime.local_state = 'LOCAL_HW_GREEN'
    AND a0_runtime.last_attestation_digest = aggregate.a0_attestation_digest
    AND c0_runtime.last_attestation_digest = aggregate.c0_attestation_digest
    AND g0_runtime.last_attestation_digest = aggregate.g0_attestation_digest
)
OR NOT EXISTS (
  SELECT 1 FROM sector14_final_activation_validation_receipts AS validation
  WHERE validation.validation_receipt_digest = NEW.validation_receipt_digest
    AND validation.final_activation_digest = NEW.final_activation_digest
    AND validation.binding_id = NEW.binding_id
    AND validation.enforcement_admission_digest = NEW.enforcement_admission_digest
    AND validation.aggregate_commitment_digest = NEW.commitment_digest
    AND validation.sector12_5_finality_receipt_digest = NEW.chain_finality_receipt_digest
    AND validation.chain_final_event_id = NEW.chain_final_event_id
    -- Validation and registration are distinct authority-bearing effects.  The
    -- immutable validation receipt keeps its historical FINAL_ACTIVATION
    -- status proof; registration must bind a newly sampled status receipt for
    -- the same record instead of replaying the validation-time lease.
    AND validation.final_activation_authorization_status_receipt_digest <> NEW.registration_authorization_status_receipt_digest
    AND validation.validated_boot_session_id = NEW.registration_observed_boot_session_id
    AND (
      length(NEW.registration_observed_monotonic_ns) > length(validation.validated_monotonic_ns)
      OR (
        length(NEW.registration_observed_monotonic_ns) = length(validation.validated_monotonic_ns)
        AND NEW.registration_observed_monotonic_ns > validation.validated_monotonic_ns
      )
    )
    AND julianday(NEW.registration_observed_utc) >= julianday(validation.validated_at_utc)
    AND validation.record_json = NEW.final_activation_json
    AND validation.state = 'FINAL_ACTIVATION_VALIDATED_READY_FOR_DISTINCT_G0_REGISTRATION'
)
OR NOT EXISTS (
  SELECT 1 FROM ledger_events AS event
  WHERE event.event_id = NEW.activation_ledger_event_id
    AND event.event_hash = NEW.activation_ledger_event_hash
    AND event.actor = 'MINI/G0'
    AND event.event_type = 'SECTOR14_LOCAL_TEE_LIVE'
    AND event.subject_type = 'SECTOR14_FINAL_ACTIVATION'
    AND event.subject_id = NEW.final_activation_digest
    AND event.payload_digest = NEW.final_activation_digest
    AND event.occurred_at = NEW.registration_observed_utc
)
OR NOT EXISTS (
  SELECT 1
  FROM sector14_authorization_status_receipts AS registration_status
  JOIN ledger_events AS status_event
    ON status_event.event_id = registration_status.ledger_event_id
  JOIN ledger_events AS activation_event
    ON activation_event.event_id = NEW.activation_ledger_event_id
  WHERE registration_status.receipt_digest = NEW.registration_authorization_status_receipt_digest
    AND status_event.event_hash = registration_status.ledger_event_hash
    AND CAST(status_event.seq AS TEXT) = NEW.registration_authorization_predecessor_event_sequence
    AND status_event.event_hash = NEW.registration_authorization_predecessor_event_digest
    AND activation_event.event_hash = NEW.activation_ledger_event_hash
    AND CAST(activation_event.seq AS TEXT) = NEW.activation_ledger_event_sequence
    AND activation_event.seq = status_event.seq + 1
    AND activation_event.previous_hash = status_event.event_hash
    AND NEW.post_activation_ledger_event_head_sequence = NEW.activation_ledger_event_sequence
    AND NEW.post_activation_ledger_event_head_digest = NEW.activation_ledger_event_hash
    AND activation_event.seq = (SELECT max(head.seq) FROM ledger_events AS head)
)
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_FINAL_ACTIVATION_REQUIRES_TRIAD_AND_CHAIN_FINALITY');
END;

CREATE TRIGGER IF NOT EXISTS sector14_final_activation_records_no_update
BEFORE UPDATE ON sector14_final_activation_records BEGIN
  SELECT RAISE(ABORT, 'sector14_final_activation_records is append-only');
END;
CREATE TRIGGER IF NOT EXISTS sector14_final_activation_records_no_delete
BEFORE DELETE ON sector14_final_activation_records BEGIN
  SELECT RAISE(ABORT, 'sector14_final_activation_records is append-only');
END;

CREATE TABLE IF NOT EXISTS sector14_runtime_state (
  root_id TEXT PRIMARY KEY CHECK (root_id IN ('A0', 'C0', 'G0')),
  writer_id TEXT NOT NULL,
  binding_id TEXT REFERENCES sector14_host_bindings(binding_id),
  boot_session_id TEXT,
  aen_epoch_id TEXT REFERENCES epochs(epoch_id),
  aen_fence TEXT CHECK (aen_fence IS NULL OR (aen_fence GLOB '[0-9]*' AND aen_fence NOT GLOB '*[^0-9]*' AND (aen_fence = '0' OR aen_fence NOT GLOB '0*'))),
  aen_event_head_sequence TEXT CHECK (aen_event_head_sequence IS NULL OR (aen_event_head_sequence GLOB '[0-9]*' AND aen_event_head_sequence NOT GLOB '*[^0-9]*' AND (aen_event_head_sequence = '0' OR aen_event_head_sequence NOT GLOB '0*'))),
  aen_event_head_digest TEXT CHECK (aen_event_head_digest IS NULL OR (length(aen_event_head_digest) = 64 AND aen_event_head_digest NOT GLOB '*[^0-9a-f]*')),
  last_sequence TEXT NOT NULL DEFAULT '0' CHECK (last_sequence GLOB '[0-9]*' AND last_sequence NOT GLOB '*[^0-9]*' AND (last_sequence = '0' OR last_sequence NOT GLOB '0*')),
  last_continuity_kind TEXT CHECK (last_continuity_kind IS NULL OR last_continuity_kind IN ('ADMITTED_ATTESTATION', 'ROOT_GAP')),
  last_slot_id TEXT,
  last_attestation_digest TEXT CHECK (last_attestation_digest IS NULL OR (length(last_attestation_digest) = 64 AND last_attestation_digest NOT GLOB '*[^0-9a-f]*')),
  last_monotonic_continuous_ns TEXT CHECK (last_monotonic_continuous_ns IS NULL OR (last_monotonic_continuous_ns GLOB '[0-9]*' AND last_monotonic_continuous_ns NOT GLOB '*[^0-9]*' AND (last_monotonic_continuous_ns = '0' OR last_monotonic_continuous_ns NOT GLOB '0*'))),
  next_deadline_monotonic_ns TEXT CHECK (next_deadline_monotonic_ns IS NULL OR (next_deadline_monotonic_ns GLOB '[0-9]*' AND next_deadline_monotonic_ns NOT GLOB '*[^0-9]*' AND (next_deadline_monotonic_ns = '0' OR next_deadline_monotonic_ns NOT GLOB '0*'))),
  local_state TEXT NOT NULL DEFAULT 'LOCAL_HW_RED' CHECK (local_state IN ('LOCAL_HW_GREEN', 'LOCAL_HW_DEGRADED', 'LOCAL_HW_RED')),
  updated_at TEXT NOT NULL,
  CHECK (
    (last_sequence = '0' AND last_continuity_kind IS NULL AND last_slot_id IS NULL AND last_attestation_digest IS NULL)
    OR
    (last_sequence <> '0' AND last_continuity_kind IN ('ADMITTED_ATTESTATION', 'ROOT_GAP')
     AND last_slot_id IS NOT NULL AND length(last_slot_id) > 0 AND last_attestation_digest IS NOT NULL)
  )
);

INSERT OR IGNORE INTO sector14_runtime_state (root_id, writer_id, updated_at)
VALUES
  ('A0', 'UNBOUND', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('C0', 'UNBOUND', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('G0', 'UNBOUND', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));

-- Append-only evidence. State changes are new events/attestations, never edits.
CREATE TRIGGER IF NOT EXISTS sector14_prechecks_no_update
BEFORE UPDATE ON sector14_precheck_receipts BEGIN
  SELECT RAISE(ABORT, 'sector14_precheck_receipts is append-only');
END;
CREATE TRIGGER IF NOT EXISTS sector14_prechecks_no_delete
BEFORE DELETE ON sector14_precheck_receipts BEGIN
  SELECT RAISE(ABORT, 'sector14_precheck_receipts is append-only');
END;
CREATE TRIGGER IF NOT EXISTS sector14_postchecks_no_update
BEFORE UPDATE ON sector14_postcheck_receipts BEGIN
  SELECT RAISE(ABORT, 'sector14_postcheck_receipts is append-only');
END;
CREATE TRIGGER IF NOT EXISTS sector14_postchecks_no_delete
BEFORE DELETE ON sector14_postcheck_receipts BEGIN
  SELECT RAISE(ABORT, 'sector14_postcheck_receipts is append-only');
END;
CREATE TRIGGER IF NOT EXISTS sector14_attestations_no_update
BEFORE UPDATE ON sector14_hardware_attestations BEGIN
  SELECT RAISE(ABORT, 'sector14_hardware_attestations is append-only');
END;
CREATE TRIGGER IF NOT EXISTS sector14_attestations_no_delete
BEFORE DELETE ON sector14_hardware_attestations BEGIN
  SELECT RAISE(ABORT, 'sector14_hardware_attestations is append-only');
END;
CREATE TRIGGER IF NOT EXISTS sector14_commit_timing_receipts_no_update
BEFORE UPDATE ON sector14_commit_timing_receipts BEGIN
  SELECT RAISE(ABORT, 'sector14_commit_timing_receipts is append-only');
END;
CREATE TRIGGER IF NOT EXISTS sector14_commit_timing_receipts_no_delete
BEFORE DELETE ON sector14_commit_timing_receipts BEGIN
  SELECT RAISE(ABORT, 'sector14_commit_timing_receipts is append-only');
END;
CREATE TRIGGER IF NOT EXISTS sector14_gaps_no_update
BEFORE UPDATE ON sector14_gap_receipts BEGIN
  SELECT RAISE(ABORT, 'sector14_gap_receipts is append-only');
END;
CREATE TRIGGER IF NOT EXISTS sector14_gaps_no_delete
BEFORE DELETE ON sector14_gap_receipts BEGIN
  SELECT RAISE(ABORT, 'sector14_gap_receipts is append-only');
END;
CREATE TRIGGER IF NOT EXISTS sector14_aggregate_gaps_no_update
BEFORE UPDATE ON sector14_aggregate_gap_receipts BEGIN
  SELECT RAISE(ABORT, 'sector14_aggregate_gap_receipts is append-only');
END;
CREATE TRIGGER IF NOT EXISTS sector14_aggregate_gaps_no_delete
BEFORE DELETE ON sector14_aggregate_gap_receipts BEGIN
  SELECT RAISE(ABORT, 'sector14_aggregate_gap_receipts is append-only');
END;
CREATE TRIGGER IF NOT EXISTS sector14_boot_transitions_no_update
BEFORE UPDATE ON sector14_boot_transitions BEGIN
  SELECT RAISE(ABORT, 'sector14_boot_transitions is append-only');
END;
CREATE TRIGGER IF NOT EXISTS sector14_boot_transitions_no_delete
BEFORE DELETE ON sector14_boot_transitions BEGIN
  SELECT RAISE(ABORT, 'sector14_boot_transitions is append-only');
END;
CREATE TRIGGER IF NOT EXISTS sector14_events_no_update
BEFORE UPDATE ON sector14_attestation_event_details BEGIN
  SELECT RAISE(ABORT, 'sector14_attestation_event_details is append-only');
END;
CREATE TRIGGER IF NOT EXISTS sector14_events_no_delete
BEFORE DELETE ON sector14_attestation_event_details BEGIN
  SELECT RAISE(ABORT, 'sector14_attestation_event_details is append-only');
END;
CREATE TRIGGER IF NOT EXISTS sector14_commitments_no_update
BEFORE UPDATE ON sector14_public_commitments BEGIN
  SELECT RAISE(ABORT, 'sector14_public_commitments is append-only');
END;
CREATE TRIGGER IF NOT EXISTS sector14_commitments_no_delete
BEFORE DELETE ON sector14_public_commitments BEGIN
  SELECT RAISE(ABORT, 'sector14_public_commitments is append-only');
END;
CREATE TRIGGER IF NOT EXISTS sector14_finality_receipts_no_update
BEFORE UPDATE ON sector14_chain_finality_receipts BEGIN
  SELECT RAISE(ABORT, 'sector14_chain_finality_receipts is append-only');
END;
CREATE TRIGGER IF NOT EXISTS sector14_finality_receipts_no_delete
BEFORE DELETE ON sector14_chain_finality_receipts BEGIN
  SELECT RAISE(ABORT, 'sector14_chain_finality_receipts is append-only');
END;
CREATE TRIGGER IF NOT EXISTS sector14_full_sector12_5_finality_receipts_no_update
BEFORE UPDATE ON sector14_sector12_5_full_finality_receipts BEGIN
  SELECT RAISE(ABORT, 'sector14_sector12_5_full_finality_receipts is append-only');
END;
CREATE TRIGGER IF NOT EXISTS sector14_full_sector12_5_finality_receipts_no_delete
BEFORE DELETE ON sector14_sector12_5_full_finality_receipts BEGIN
  SELECT RAISE(ABORT, 'sector14_sector12_5_full_finality_receipts is append-only');
END;
CREATE TRIGGER IF NOT EXISTS sector14_finality_validation_admissions_no_update
BEFORE UPDATE ON sector14_finality_validation_admissions BEGIN
  SELECT RAISE(ABORT, 'sector14_finality_validation_admissions is append-only');
END;
CREATE TRIGGER IF NOT EXISTS sector14_finality_validation_admissions_no_delete
BEFORE DELETE ON sector14_finality_validation_admissions BEGIN
  SELECT RAISE(ABORT, 'sector14_finality_validation_admissions is append-only');
END;
CREATE TRIGGER IF NOT EXISTS sector14_final_activation_validation_receipts_no_update
BEFORE UPDATE ON sector14_final_activation_validation_receipts BEGIN
  SELECT RAISE(ABORT, 'sector14_final_activation_validation_receipts is append-only');
END;
CREATE TRIGGER IF NOT EXISTS sector14_final_activation_validation_receipts_no_delete
BEFORE DELETE ON sector14_final_activation_validation_receipts BEGIN
  SELECT RAISE(ABORT, 'sector14_final_activation_validation_receipts is append-only');
END;
CREATE TRIGGER IF NOT EXISTS sector14_publication_events_no_update
BEFORE UPDATE ON sector14_publication_events BEGIN
  SELECT RAISE(ABORT, 'sector14_publication_events is append-only');
END;
CREATE TRIGGER IF NOT EXISTS sector14_publication_events_no_delete
BEFORE DELETE ON sector14_publication_events BEGIN
  SELECT RAISE(ABORT, 'sector14_publication_events is append-only');
END;

-- Enforced mode is the deprecation gate. The Owner cutover must first prove
-- there is no in-flight legacy challenge. No migration silently clears one.
CREATE TRIGGER IF NOT EXISTS sector14_protocol_transition_only
BEFORE UPDATE ON sector14_protocol_control
WHEN NOT (
  (
    OLD.mode = 'STAGED' AND NEW.mode = 'ENFORCED'
    AND OLD.runtime_convergence_state = 'NOT_PREPARED'
    AND NEW.runtime_convergence_state = 'PENDING_POSTCOMMIT'
    AND NEW.convergence_receipt_digest IS NULL
  )
  OR
  (
    OLD.mode = 'ENFORCED' AND NEW.mode = 'ENFORCED'
    AND (
      (OLD.runtime_convergence_state = 'PENDING_POSTCOMMIT' AND NEW.runtime_convergence_state IN ('CONVERGED', 'RED_CUTOVER_RUNTIME_MISMATCH'))
      OR (OLD.runtime_convergence_state = 'RED_CUTOVER_RUNTIME_MISMATCH' AND NEW.runtime_convergence_state = 'CONVERGED')
    )
    AND NEW.convergence_receipt_digest IS NOT NULL
  )
)
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_PROTOCOL_TRANSITION_REQUIRES_SUCCESSOR');
END;

CREATE TRIGGER IF NOT EXISTS sector14_protocol_convergence_update_core_immutable
BEFORE UPDATE ON sector14_protocol_control
WHEN OLD.mode = 'ENFORCED' AND NEW.mode = 'ENFORCED'
 AND (
   NEW.singleton_id IS NOT OLD.singleton_id
   OR NEW.protocol IS NOT OLD.protocol
   OR NEW.assurance_profile IS NOT OLD.assurance_profile
   OR NEW.legacy_nonce_enabled IS NOT OLD.legacy_nonce_enabled
   OR NEW.single_writer_id IS NOT OLD.single_writer_id
   OR NEW.policy_digest IS NOT OLD.policy_digest
   OR NEW.cutover_digest IS NOT OLD.cutover_digest
   OR NEW.owner_authorization_id IS NOT OLD.owner_authorization_id
   OR NEW.cutover_ledger_event_id IS NOT OLD.cutover_ledger_event_id
   OR NEW.cutover_ledger_event_hash IS NOT OLD.cutover_ledger_event_hash
   OR NEW.prepared_cutover_digest IS NOT OLD.prepared_cutover_digest
   OR NEW.prepared_runtime_binding_digest IS NOT OLD.prepared_runtime_binding_digest
   OR NEW.prepared_runtime_config_path IS NOT OLD.prepared_runtime_config_path
   OR NEW.activated_at IS NOT OLD.activated_at
 )
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_PROTOCOL_CONVERGENCE_CORE_IMMUTABLE');
END;

CREATE TRIGGER IF NOT EXISTS sector14_protocol_convergence_receipt_required
BEFORE UPDATE ON sector14_protocol_control
WHEN OLD.mode = 'ENFORCED' AND NEW.mode = 'ENFORCED'
 AND NOT EXISTS (
   SELECT 1
   FROM sector14_cutover_convergence_receipts AS receipt
   JOIN sector14_cutover_preparations AS prepared
     ON prepared.preparation_digest = receipt.preparation_digest
   WHERE receipt.receipt_digest = NEW.convergence_receipt_digest
     AND receipt.state = NEW.runtime_convergence_state
     AND receipt.preparation_digest = NEW.prepared_cutover_digest
     AND (
       (
         OLD.runtime_convergence_state = 'PENDING_POSTCOMMIT'
         AND receipt.receipt_sequence = '1'
         AND receipt.previous_convergence_receipt_digest = 'GENESIS'
       )
       OR
       (
         OLD.runtime_convergence_state = 'RED_CUTOVER_RUNTIME_MISMATCH'
         AND receipt.receipt_sequence = '2'
         AND receipt.previous_convergence_receipt_digest = OLD.convergence_receipt_digest
         AND EXISTS (
           SELECT 1 FROM sector14_cutover_convergence_receipts AS prior
           WHERE prior.receipt_digest = OLD.convergence_receipt_digest
             AND prior.preparation_digest = receipt.preparation_digest
             AND prior.receipt_sequence = '1'
             AND prior.state = 'RED_CUTOVER_RUNTIME_MISMATCH'
         )
       )
     )
     AND prepared.runtime_binding_digest = NEW.prepared_runtime_binding_digest
     AND prepared.runtime_config_path = NEW.prepared_runtime_config_path
 )
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_PROTOCOL_CONVERGENCE_RECEIPT_REQUIRED');
END;

CREATE TRIGGER IF NOT EXISTS sector14_protocol_enforcement_authorized
BEFORE UPDATE ON sector14_protocol_control
WHEN OLD.mode = 'STAGED' AND NEW.mode = 'ENFORCED'
 AND (
   NEW.legacy_nonce_enabled <> 0
   OR NEW.activated_at IS NULL
   OR NEW.single_writer_id NOT GLOB 'MINI/G0:*'
   OR NEW.policy_digest IS NULL
   OR NEW.runtime_convergence_state <> 'PENDING_POSTCOMMIT'
   OR NEW.convergence_receipt_digest IS NOT NULL
   OR NEW.prepared_cutover_digest IS NULL
   OR NEW.prepared_runtime_binding_digest IS NULL
   OR NEW.prepared_runtime_config_path IS NULL
   OR NOT EXISTS (
     SELECT 1 FROM sector14_host_bindings AS binding
     WHERE binding.state = 'CURRENT'
       AND binding.policy_digest = NEW.policy_digest
       AND binding.activation_candidate_digest = NEW.cutover_digest
       AND binding.owner_authorization_id = NEW.owner_authorization_id
       AND binding.enforcement_admission_digest IS NOT NULL
   )
   OR NOT EXISTS (
     SELECT 1
     FROM sector14_cutover_preparations AS prepared
     JOIN sector14_host_bindings AS binding ON binding.binding_id = prepared.binding_id
     WHERE prepared.preparation_digest = NEW.prepared_cutover_digest
       AND prepared.enforcement_admission_digest = binding.enforcement_admission_digest
       AND prepared.binding_digest = binding.binding_digest
       AND prepared.runtime_binding_digest = NEW.prepared_runtime_binding_digest
       AND prepared.runtime_config_path = NEW.prepared_runtime_config_path
       AND binding.activation_candidate_digest = NEW.cutover_digest
       AND binding.policy_digest = NEW.policy_digest
       AND binding.state = 'CURRENT'
   )
   OR NOT EXISTS (
     SELECT 1
     FROM owner_authorizations AS auth
     JOIN owner_requests AS request ON request.request_id = auth.request_id
     JOIN sector14_host_bindings AS binding ON binding.state = 'CURRENT'
     WHERE auth.authorization_id = NEW.owner_authorization_id
       AND auth.authorization_id = binding.owner_authorization_id
       AND auth.decision = 'APPROVE'
       AND auth.scope = 'SECTOR14_LOCAL_TEE_ACTIVATION'
       AND auth.expires_at IS NOT NULL
       AND julianday(auth.expires_at) > julianday('now')
       AND request.status = 'APPROVED'
       AND request.subject_type = 'SECTOR14_ACTIVATION_CANDIDATE'
       AND request.subject_id = binding.binding_id
       AND request.payload_digest = NEW.cutover_digest
   )
   OR NOT EXISTS (
     SELECT 1
     FROM sector14_host_bindings AS binding
     JOIN owner_authorizations AS standing_auth
       ON standing_auth.authorization_id = binding.standing_publication_authorization_id
     JOIN owner_requests AS standing_request
       ON standing_request.request_id = standing_auth.request_id
     WHERE binding.state = 'CURRENT'
       AND binding.policy_digest = NEW.policy_digest
       AND standing_auth.authorization_digest = binding.standing_publication_authorization_digest
       AND standing_auth.decision = 'APPROVE'
       AND standing_auth.scope = 'AEN_ATTESTATION_COMMITMENT_V1'
       AND standing_auth.expires_at IS NOT NULL
       AND julianday(standing_auth.expires_at) > julianday('now')
       AND standing_request.status = 'APPROVED'
       AND standing_request.subject_type = 'SECTOR14_PUBLICATION_POLICY'
       AND standing_request.subject_id = binding.binding_id
       AND standing_request.payload_digest = NEW.policy_digest
   )
   OR NOT EXISTS (
     SELECT 1 FROM ledger_events AS event
     WHERE event.event_id = NEW.cutover_ledger_event_id
       AND event.event_hash = NEW.cutover_ledger_event_hash
       AND event.actor = 'MINI/G0'
       AND event.event_type = 'SECTOR14_PROTOCOL_ENFORCED'
       AND event.subject_type = 'SECTOR14_ACTIVATION_CANDIDATE'
       AND event.subject_id = NEW.cutover_digest
       AND event.payload_digest = NEW.cutover_digest
   )
 )
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_PROTOCOL_ENFORCEMENT_OWNER_AUTHORIZATION_REQUIRED');
END;

CREATE TRIGGER IF NOT EXISTS sector14_protocol_control_no_delete
BEFORE DELETE ON sector14_protocol_control
BEGIN
  SELECT RAISE(ABORT, 'sector14_protocol_control cannot be deleted');
END;

CREATE TRIGGER IF NOT EXISTS sector14_enforcement_requires_no_legacy_challenge
BEFORE UPDATE OF mode ON sector14_protocol_control
WHEN NEW.mode = 'ENFORCED' AND EXISTS (
  SELECT 1 FROM roots
  WHERE status = 'CHALLENGED'
     OR challenge_nonce IS NOT NULL
     OR challenge_issued_at IS NOT NULL
)
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_BLOCKED_INFLIGHT_LEGACY_CHALLENGE');
END;

CREATE TRIGGER IF NOT EXISTS sector14_forbid_legacy_nonce_update
BEFORE UPDATE OF status, challenge_nonce, challenge_issued_at, challenge_verified_at ON roots
WHEN (SELECT mode FROM sector14_protocol_control WHERE singleton_id = 1) = 'ENFORCED'
 AND (
   NEW.status = 'CHALLENGED'
   OR NEW.challenge_nonce IS NOT NULL
   OR NEW.challenge_issued_at IS NOT NULL
 )
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_LEGACY_NONCE_ATTESTATION_DEPRECATED');
END;

CREATE TRIGGER IF NOT EXISTS sector14_hardware_required_for_attested_root
BEFORE UPDATE OF status ON roots
WHEN (SELECT mode FROM sector14_protocol_control WHERE singleton_id = 1) = 'ENFORCED'
 AND NEW.status = 'ATTESTED'
 AND NOT EXISTS (
   SELECT 1
   FROM sector14_runtime_state AS runtime
   JOIN sector14_hardware_attestations AS h
     ON h.attestation_digest = runtime.last_attestation_digest
   JOIN sector14_attestation_slots AS s
     ON s.slot_id = h.slot_id AND s.root_id = h.root_id
   WHERE runtime.root_id = NEW.root_id
     AND runtime.local_state = 'LOCAL_HW_GREEN'
     AND h.root_id = NEW.root_id
     AND s.epoch_id = NEW.current_epoch_id
     AND h.local_state = 'LOCAL_HW_GREEN'
     AND h.admission_state = 'ADMITTED'
 )
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_HARDWARE_ATTESTATION_REQUIRED');
END;

CREATE VIEW IF NOT EXISTS sector14_current_root_assurance AS
SELECT
  r.root_id,
  r.current_epoch_id,
  rs.local_state,
  rs.last_sequence,
  rs.last_continuity_kind,
  rs.last_slot_id,
  rs.last_attestation_digest,
  rs.next_deadline_monotonic_ns,
  pc.mode AS sector14_mode,
  pc.legacy_nonce_enabled
FROM roots AS r
JOIN sector14_runtime_state AS rs ON rs.root_id = r.root_id
JOIN sector14_protocol_control AS pc ON pc.singleton_id = 1;

-- This view is evidence, not a cached GREEN flag. Even roots.status=ATTESTED
-- is only a compatibility projection over the current runtime row. The service
-- must compare the
-- current mach_continuous_time observation to next_deadline_monotonic_ns and
-- join the current-slot postcheck plus chain-finality event before returning
-- AEN hourly GREEN. A stale roots.status value is never sufficient.
CREATE VIEW IF NOT EXISTS sector14_freshness_inputs AS
SELECT
  rs.root_id,
  rs.boot_session_id,
  rs.aen_epoch_id,
  rs.aen_fence,
  rs.aen_event_head_sequence,
  rs.aen_event_head_digest,
  rs.last_sequence,
  rs.last_continuity_kind,
  rs.last_slot_id,
  rs.last_attestation_digest,
  rs.last_monotonic_continuous_ns,
  rs.next_deadline_monotonic_ns,
  rs.local_state,
  h.slot_id AS last_attestation_slot_id,
  h.postcheck_receipt_digest,
  h.admission_state,
  h.finalized_height,
  h.finalized_block_hash
FROM sector14_runtime_state AS rs
LEFT JOIN sector14_hardware_attestations AS h
  ON h.attestation_digest = rs.last_attestation_digest;

-- Aggregate public-chain state is derived from immutable records; it is not a
-- mutable per-root cache. Consumers must still choose the current aggregate
-- slot according to the admitted triad/runtime state.
CREATE VIEW IF NOT EXISTS sector14_aggregate_chain_finality AS
SELECT
  commitment.slot_id,
  commitment.commitment_digest,
  event.event_id,
  receipt.receipt_digest AS evidence_digest,
  receipt.tx_hash AS cosmos_tx_hash,
  receipt.height AS committed_height,
  receipt.block_hash AS committed_block_hash,
  receipt.app_hash AS committed_app_hash,
  validation.signed_validation_wrapper_digest AS validator_signature_digest,
  receipt.created_at
FROM sector14_public_commitments AS commitment
JOIN sector14_publication_events AS event
  ON event.commitment_digest = commitment.commitment_digest
JOIN sector14_chain_finality_receipts AS receipt
  ON receipt.receipt_digest = event.evidence_digest
 AND receipt.aggregate_commitment_digest = commitment.commitment_digest
JOIN sector14_finality_validation_admissions AS validation
  ON validation.validation_admission_digest = event.validation_admission_digest
 AND validation.finality_receipt_digest = receipt.receipt_digest
WHERE commitment.commitment_kind = 'AGGREGATE'
  AND event.state = 'CHAIN_FINAL';

CREATE TRIGGER IF NOT EXISTS sector14_green_runtime_requires_g0_single_writer
BEFORE UPDATE ON sector14_runtime_state
WHEN NEW.local_state = 'LOCAL_HW_GREEN'
 AND (
   (SELECT mode FROM sector14_protocol_control WHERE singleton_id = 1) <> 'ENFORCED'
   OR NEW.writer_id <> (SELECT single_writer_id FROM sector14_protocol_control WHERE singleton_id = 1)
   OR NEW.writer_id NOT GLOB 'MINI/G0:*'
   OR NEW.binding_id IS NULL
   OR NEW.last_continuity_kind <> 'ADMITTED_ATTESTATION'
   OR NEW.last_slot_id IS NULL
   OR NOT (
     length(NEW.last_sequence) > length(OLD.last_sequence)
     OR (length(NEW.last_sequence) = length(OLD.last_sequence) AND NEW.last_sequence > OLD.last_sequence)
   )
   OR NEW.next_deadline_monotonic_ns IS NULL
   OR NOT (
     length(NEW.next_deadline_monotonic_ns) > length(NEW.last_monotonic_continuous_ns)
     OR (
       length(NEW.next_deadline_monotonic_ns) = length(NEW.last_monotonic_continuous_ns)
       AND NEW.next_deadline_monotonic_ns > NEW.last_monotonic_continuous_ns
     )
   )
   OR (
     OLD.aen_fence IS NOT NULL
     AND NOT (
       length(NEW.aen_fence) > length(OLD.aen_fence)
       OR (length(NEW.aen_fence) = length(OLD.aen_fence) AND NEW.aen_fence >= OLD.aen_fence)
     )
   )
   OR (
     OLD.aen_event_head_sequence IS NOT NULL
     AND NOT (
       length(NEW.aen_event_head_sequence) > length(OLD.aen_event_head_sequence)
       OR (
         length(NEW.aen_event_head_sequence) = length(OLD.aen_event_head_sequence)
         AND NEW.aen_event_head_sequence >= OLD.aen_event_head_sequence
       )
     )
   )
   OR (
     OLD.aen_event_head_sequence IS NOT NULL
     AND NEW.aen_event_head_sequence = OLD.aen_event_head_sequence
     AND NEW.aen_event_head_digest <> OLD.aen_event_head_digest
   )
   OR (
     OLD.boot_session_id IS NOT NULL
     AND NEW.boot_session_id = OLD.boot_session_id
     AND NOT (
       length(NEW.last_monotonic_continuous_ns) > length(OLD.last_monotonic_continuous_ns)
       OR (
         length(NEW.last_monotonic_continuous_ns) = length(OLD.last_monotonic_continuous_ns)
         AND NEW.last_monotonic_continuous_ns > OLD.last_monotonic_continuous_ns
       )
     )
   )
   OR (
     OLD.boot_session_id IS NOT NULL
     AND NEW.boot_session_id <> OLD.boot_session_id
     AND NOT EXISTS (
       SELECT 1 FROM sector14_boot_transitions AS transition
       WHERE transition.previous_boot_session_id = OLD.boot_session_id
         AND transition.current_boot_session_id = NEW.boot_session_id
         AND CASE NEW.root_id
           WHEN 'A0' THEN transition.a0_previous_continuity_kind
           WHEN 'C0' THEN transition.c0_previous_continuity_kind
           WHEN 'G0' THEN transition.g0_previous_continuity_kind
         END = OLD.last_continuity_kind
         AND CASE NEW.root_id
           WHEN 'A0' THEN transition.a0_previous_continuity_digest
           WHEN 'C0' THEN transition.c0_previous_continuity_digest
           WHEN 'G0' THEN transition.g0_previous_continuity_digest
         END = OLD.last_attestation_digest
         AND CASE NEW.root_id
           WHEN 'A0' THEN transition.a0_previous_slot_id
           WHEN 'C0' THEN transition.c0_previous_slot_id
           WHEN 'G0' THEN transition.g0_previous_slot_id
         END = OLD.last_slot_id
     )
   )
   OR NOT EXISTS (
     SELECT 1 FROM sector14_host_bindings AS binding
     WHERE binding.binding_id = NEW.binding_id
       AND binding.state = 'CURRENT'
   )
   OR NOT EXISTS (
     SELECT 1
     FROM sector14_hardware_attestations AS attestation
     JOIN sector14_attestation_slots AS slot
       ON slot.slot_id = attestation.slot_id
      AND slot.root_id = attestation.root_id
     WHERE attestation.attestation_digest = NEW.last_attestation_digest
       AND attestation.root_id = NEW.root_id
       AND attestation.binding_id = NEW.binding_id
       AND attestation.local_state = 'LOCAL_HW_GREEN'
       AND attestation.admission_state = 'ADMITTED'
       AND attestation.monotonic_continuous_ns = NEW.last_monotonic_continuous_ns
       AND attestation.aen_epoch_id = NEW.aen_epoch_id
       AND attestation.aen_fence = NEW.aen_fence
       AND attestation.aen_event_head_sequence = NEW.aen_event_head_sequence
       AND attestation.aen_event_head_digest = NEW.aen_event_head_digest
       AND slot.state = 'ADMITTED'
       AND NEW.last_slot_id = slot.slot_id
       AND slot.sequence = NEW.last_sequence
       AND slot.boot_session_id = NEW.boot_session_id
       AND slot.previous_continuity_kind = COALESCE(OLD.last_continuity_kind, 'GENESIS')
       AND slot.previous_continuity_digest = COALESCE(OLD.last_attestation_digest, 'GENESIS')
   )
 )
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_G0_SINGLE_WRITER_REQUIRED_FOR_GREEN');
END;

-- A watchdog may degrade or redden a row without inventing a new attestation,
-- but that observation is state-only. A signed/admitted RED or DEGRADED slot
-- may advance continuity only through the same exact evidence and predecessor
-- joins as GREEN. This preserves the real RED_GAP digest for the next slot
-- without opening a reset-and-replay path.
CREATE TRIGGER IF NOT EXISTS sector14_state_only_observation_cannot_improve
BEFORE UPDATE ON sector14_runtime_state
WHEN NEW.binding_id IS OLD.binding_id
 AND NEW.boot_session_id IS OLD.boot_session_id
 AND NEW.aen_epoch_id IS OLD.aen_epoch_id
 AND NEW.aen_fence IS OLD.aen_fence
 AND NEW.aen_event_head_sequence IS OLD.aen_event_head_sequence
 AND NEW.aen_event_head_digest IS OLD.aen_event_head_digest
 AND NEW.last_sequence IS OLD.last_sequence
 AND NEW.last_continuity_kind IS OLD.last_continuity_kind
 AND NEW.last_slot_id IS OLD.last_slot_id
 AND NEW.last_attestation_digest IS OLD.last_attestation_digest
 AND NEW.last_monotonic_continuous_ns IS OLD.last_monotonic_continuous_ns
 AND NEW.next_deadline_monotonic_ns IS OLD.next_deadline_monotonic_ns
 AND (CASE NEW.local_state WHEN 'LOCAL_HW_GREEN' THEN 2 WHEN 'LOCAL_HW_DEGRADED' THEN 1 ELSE 0 END)
   > (CASE OLD.local_state WHEN 'LOCAL_HW_GREEN' THEN 2 WHEN 'LOCAL_HW_DEGRADED' THEN 1 ELSE 0 END)
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_STATE_ONLY_OBSERVATION_CANNOT_IMPROVE');
END;

CREATE TRIGGER IF NOT EXISTS sector14_non_green_runtime_advance_requires_evidence
BEFORE UPDATE ON sector14_runtime_state
WHEN NEW.local_state <> 'LOCAL_HW_GREEN'
 AND (
   NEW.root_id IS NOT OLD.root_id
   OR NEW.binding_id IS NOT OLD.binding_id
   OR NEW.boot_session_id IS NOT OLD.boot_session_id
   OR NEW.aen_epoch_id IS NOT OLD.aen_epoch_id
   OR NEW.aen_fence IS NOT OLD.aen_fence
   OR NEW.aen_event_head_sequence IS NOT OLD.aen_event_head_sequence
   OR NEW.aen_event_head_digest IS NOT OLD.aen_event_head_digest
   OR NEW.last_sequence IS NOT OLD.last_sequence
   OR NEW.last_continuity_kind IS NOT OLD.last_continuity_kind
   OR NEW.last_slot_id IS NOT OLD.last_slot_id
   OR NEW.last_attestation_digest IS NOT OLD.last_attestation_digest
   OR NEW.last_monotonic_continuous_ns IS NOT OLD.last_monotonic_continuous_ns
   OR NEW.next_deadline_monotonic_ns IS NOT OLD.next_deadline_monotonic_ns
 )
 AND (
   NEW.binding_id IS NULL
   OR NEW.last_continuity_kind NOT IN ('ADMITTED_ATTESTATION', 'ROOT_GAP')
   OR NEW.last_slot_id IS NULL
   OR NOT (
     length(NEW.last_sequence) > length(OLD.last_sequence)
     OR (length(NEW.last_sequence) = length(OLD.last_sequence) AND NEW.last_sequence > OLD.last_sequence)
   )
   OR NEW.last_monotonic_continuous_ns IS NULL
   OR NEW.next_deadline_monotonic_ns IS NULL
   OR NOT (
     length(NEW.next_deadline_monotonic_ns) > length(NEW.last_monotonic_continuous_ns)
     OR (
       length(NEW.next_deadline_monotonic_ns) = length(NEW.last_monotonic_continuous_ns)
       AND NEW.next_deadline_monotonic_ns > NEW.last_monotonic_continuous_ns
     )
   )
   OR (
     OLD.aen_fence IS NOT NULL
     AND NOT (
       length(NEW.aen_fence) > length(OLD.aen_fence)
       OR (length(NEW.aen_fence) = length(OLD.aen_fence) AND NEW.aen_fence >= OLD.aen_fence)
     )
   )
   OR (
     OLD.aen_event_head_sequence IS NOT NULL
     AND NOT (
       length(NEW.aen_event_head_sequence) > length(OLD.aen_event_head_sequence)
       OR (
         length(NEW.aen_event_head_sequence) = length(OLD.aen_event_head_sequence)
         AND NEW.aen_event_head_sequence >= OLD.aen_event_head_sequence
       )
     )
   )
   OR (
     OLD.aen_event_head_sequence IS NOT NULL
     AND NEW.aen_event_head_sequence = OLD.aen_event_head_sequence
     AND NEW.aen_event_head_digest <> OLD.aen_event_head_digest
   )
   OR (
     OLD.boot_session_id IS NOT NULL
     AND NEW.boot_session_id = OLD.boot_session_id
     AND NOT (
       length(NEW.last_monotonic_continuous_ns) > length(OLD.last_monotonic_continuous_ns)
       OR (
         length(NEW.last_monotonic_continuous_ns) = length(OLD.last_monotonic_continuous_ns)
         AND NEW.last_monotonic_continuous_ns > OLD.last_monotonic_continuous_ns
       )
     )
   )
   OR (
     OLD.boot_session_id IS NOT NULL
     AND NEW.boot_session_id <> OLD.boot_session_id
     AND NOT EXISTS (
       SELECT 1 FROM sector14_boot_transitions AS transition
       WHERE transition.previous_boot_session_id = OLD.boot_session_id
         AND transition.current_boot_session_id = NEW.boot_session_id
         AND CASE NEW.root_id
           WHEN 'A0' THEN transition.a0_previous_continuity_kind
           WHEN 'C0' THEN transition.c0_previous_continuity_kind
           WHEN 'G0' THEN transition.g0_previous_continuity_kind
         END = OLD.last_continuity_kind
         AND CASE NEW.root_id
           WHEN 'A0' THEN transition.a0_previous_continuity_digest
           WHEN 'C0' THEN transition.c0_previous_continuity_digest
           WHEN 'G0' THEN transition.g0_previous_continuity_digest
         END = OLD.last_attestation_digest
         AND CASE NEW.root_id
           WHEN 'A0' THEN transition.a0_previous_slot_id
           WHEN 'C0' THEN transition.c0_previous_slot_id
           WHEN 'G0' THEN transition.g0_previous_slot_id
         END = OLD.last_slot_id
     )
   )
   OR NOT EXISTS (
     SELECT 1 FROM sector14_host_bindings AS binding
     WHERE binding.binding_id = NEW.binding_id
       AND binding.state = 'CURRENT'
   )
   OR NOT (
     EXISTS (
     SELECT 1
     FROM sector14_hardware_attestations AS attestation
     JOIN sector14_attestation_slots AS slot
       ON slot.slot_id = attestation.slot_id
      AND slot.root_id = attestation.root_id
     WHERE attestation.attestation_digest = NEW.last_attestation_digest
       AND attestation.root_id = NEW.root_id
       AND attestation.binding_id = NEW.binding_id
       AND (
         attestation.local_state = NEW.local_state
         OR (
           NEW.local_state = 'LOCAL_HW_RED'
           AND EXISTS (
             SELECT 1 FROM sector14_commit_timing_receipts AS timing
             WHERE timing.slot_id = slot.slot_id
               AND timing.root_id = slot.root_id
               AND timing.sequence = slot.sequence
               AND timing.attestation_digest = attestation.attestation_digest
               AND timing.signed_request_digest = attestation.signed_request_digest
               AND timing.postcheck_receipt_digest = attestation.postcheck_receipt_digest
               AND timing.deadline_monotonic_ns = slot.deadline_monotonic_ns
               AND timing.next_deadline_monotonic_ns = NEW.next_deadline_monotonic_ns
               AND timing.state = 'LOCAL_HW_RED_COMMIT_DEADLINE_EXPIRED'
           )
         )
       )
       AND attestation.admission_state = 'ADMITTED'
       AND attestation.monotonic_continuous_ns = NEW.last_monotonic_continuous_ns
       AND attestation.aen_epoch_id = NEW.aen_epoch_id
       AND attestation.aen_fence = NEW.aen_fence
       AND attestation.aen_event_head_sequence = NEW.aen_event_head_sequence
       AND attestation.aen_event_head_digest = NEW.aen_event_head_digest
       AND NEW.last_continuity_kind = 'ADMITTED_ATTESTATION'
       AND slot.state = 'ADMITTED'
       AND NEW.last_slot_id = slot.slot_id
       AND slot.sequence = NEW.last_sequence
       AND slot.boot_session_id = NEW.boot_session_id
       AND slot.previous_continuity_kind = COALESCE(OLD.last_continuity_kind, 'GENESIS')
       AND slot.previous_continuity_digest = COALESCE(OLD.last_attestation_digest, 'GENESIS')
     )
     OR EXISTS (
       SELECT 1
       FROM sector14_gap_receipts AS gap
       WHERE NEW.last_continuity_kind = 'ROOT_GAP'
         AND gap.receipt_digest = NEW.last_attestation_digest
         AND gap.root_id = NEW.root_id
         AND gap.current_slot_id = NEW.last_slot_id
         AND gap.current_sequence = NEW.last_sequence
         AND gap.current_boot_session_id = NEW.boot_session_id
         AND gap.runtime_binding_digest = (
           SELECT runtime_binding_digest FROM sector14_host_bindings
           WHERE binding_id = NEW.binding_id AND state = 'CURRENT'
         )
         AND gap.policy_digest = (SELECT policy_digest FROM sector14_host_bindings WHERE binding_id = NEW.binding_id)
         AND gap.aen_epoch_id = NEW.aen_epoch_id
         AND gap.aen_fence = NEW.aen_fence
         AND gap.aen_event_head_sequence = NEW.aen_event_head_sequence
         AND gap.aen_event_head_digest = NEW.aen_event_head_digest
         AND gap.observed_monotonic_ns = NEW.last_monotonic_continuous_ns
         AND NEW.local_state = 'LOCAL_HW_RED'
     )
   )
 )
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_NON_GREEN_RUNTIME_ADVANCE_REQUIRES_ADMITTED_EVIDENCE');
END;

-- Control-plane changes participate in the same ledger CAS as CURRENT_LIVE.
-- Their evidence event must be the head at the transition, never a delayed
-- row referring to a historical receipt.
CREATE TRIGGER IF NOT EXISTS sector14_protocol_control_transition_requires_current_ledger_head
BEFORE UPDATE ON sector14_protocol_control
WHEN (OLD.mode IS NOT NEW.mode OR OLD.runtime_convergence_state IS NOT NEW.runtime_convergence_state)
 AND (
   (OLD.mode = 'STAGED' AND NEW.mode = 'ENFORCED'
    AND EXISTS (SELECT 1 FROM sector14_host_bindings WHERE state = 'CURRENT' AND policy_digest = NEW.policy_digest))
   OR
   (OLD.mode = 'ENFORCED' AND NEW.mode = 'ENFORCED'
    AND NEW.convergence_receipt_digest IS NOT NULL
    AND EXISTS (SELECT 1 FROM sector14_cutover_convergence_receipts WHERE receipt_digest = NEW.convergence_receipt_digest))
 )
 AND NOT (
   (OLD.mode = 'STAGED' AND NEW.mode = 'ENFORCED' AND EXISTS (
     SELECT 1 FROM ledger_events AS event
     WHERE event.event_id = NEW.cutover_ledger_event_id
       AND event.event_hash = NEW.cutover_ledger_event_hash
       AND event.seq = (SELECT max(head.seq) FROM ledger_events AS head)
   ))
   OR
   (OLD.mode = 'ENFORCED' AND NEW.mode = 'ENFORCED' AND EXISTS (
     SELECT 1
     FROM sector14_cutover_convergence_receipts AS receipt
     JOIN ledger_events AS event ON event.event_id = receipt.ledger_event_id
     WHERE receipt.receipt_digest = NEW.convergence_receipt_digest
       AND event.event_hash = receipt.ledger_event_hash
       AND event.seq = (SELECT max(head.seq) FROM ledger_events AS head)
   ))
 )
BEGIN SELECT RAISE(ABORT, 'SECTOR14_PROTOCOL_CONTROL_TRANSITION_REQUIRES_CURRENT_LEDGER_HEAD'); END;

CREATE TRIGGER IF NOT EXISTS sector14_runtime_state_requires_g0_writer
BEFORE UPDATE ON sector14_runtime_state
WHEN (SELECT mode FROM sector14_protocol_control WHERE singleton_id = 1) <> 'ENFORCED'
  OR (SELECT runtime_convergence_state FROM sector14_protocol_control WHERE singleton_id = 1) <> 'CONVERGED'
  OR NEW.writer_id <> (SELECT single_writer_id FROM sector14_protocol_control WHERE singleton_id = 1)
  OR NEW.writer_id NOT GLOB 'MINI/G0:*'
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_RUNTIME_UPDATE_REQUIRES_ENFORCED_G0_WRITER');
END;

-- A state-only degradation affects the CURRENT_LIVE predicate.  It may not
-- be a silent row mutation: it consumes an immediately-current signed health
-- or failure observation, so a snapshot/decision adjacency CAS sees it.
CREATE TRIGGER IF NOT EXISTS sector14_state_only_downgrade_requires_current_ledger_evidence
BEFORE UPDATE ON sector14_runtime_state
WHEN NEW.local_state IS NOT OLD.local_state
 AND NEW.binding_id IS OLD.binding_id
 AND NEW.boot_session_id IS OLD.boot_session_id
 AND NEW.aen_epoch_id IS OLD.aen_epoch_id
 AND NEW.aen_fence IS OLD.aen_fence
 AND NEW.aen_event_head_sequence IS OLD.aen_event_head_sequence
 AND NEW.aen_event_head_digest IS OLD.aen_event_head_digest
 AND NEW.last_sequence IS OLD.last_sequence
 AND NEW.last_continuity_kind IS OLD.last_continuity_kind
 AND NEW.last_slot_id IS OLD.last_slot_id
 AND NEW.last_attestation_digest IS OLD.last_attestation_digest
 AND NEW.last_monotonic_continuous_ns IS OLD.last_monotonic_continuous_ns
 AND NEW.next_deadline_monotonic_ns IS OLD.next_deadline_monotonic_ns
 AND (CASE NEW.local_state WHEN 'LOCAL_HW_GREEN' THEN 2 WHEN 'LOCAL_HW_DEGRADED' THEN 1 ELSE 0 END)
   < (CASE OLD.local_state WHEN 'LOCAL_HW_GREEN' THEN 2 WHEN 'LOCAL_HW_DEGRADED' THEN 1 ELSE 0 END)
 AND NOT EXISTS (
   SELECT 1
   FROM sector14_runtime_health_observations AS health
   JOIN ledger_events AS event ON event.event_id = health.ledger_event_id
   WHERE health.binding_id = NEW.binding_id
     AND health.state = 'DRIFTED'
     AND event.event_hash = health.ledger_event_hash
     AND event.seq = (SELECT max(head.seq) FROM ledger_events AS head)
 )
 AND NOT EXISTS (
   SELECT 1
   FROM sector14_local_failure_observations AS failure
   JOIN ledger_events AS event ON event.event_id = failure.ledger_event_id
   WHERE failure.binding_id = NEW.binding_id
     AND event.event_hash = failure.ledger_event_hash
     AND event.seq = (SELECT max(head.seq) FROM ledger_events AS head)
 )
BEGIN SELECT RAISE(ABORT, 'SECTOR14_STATE_ONLY_DOWNGRADE_REQUIRES_CURRENT_LEDGER_EVIDENCE'); END;

CREATE TRIGGER IF NOT EXISTS sector14_runtime_update_requires_current_authority
BEFORE UPDATE ON sector14_runtime_state
WHEN NOT (
  NEW.local_state <> 'LOCAL_HW_GREEN'
  AND NEW.binding_id IS OLD.binding_id
  AND NEW.boot_session_id IS OLD.boot_session_id
  AND NEW.aen_epoch_id IS OLD.aen_epoch_id
  AND NEW.aen_fence IS OLD.aen_fence
  AND NEW.aen_event_head_sequence IS OLD.aen_event_head_sequence
  AND NEW.aen_event_head_digest IS OLD.aen_event_head_digest
  AND NEW.last_sequence IS OLD.last_sequence
  AND NEW.last_attestation_digest IS OLD.last_attestation_digest
  AND NEW.last_monotonic_continuous_ns IS OLD.last_monotonic_continuous_ns
  AND NEW.next_deadline_monotonic_ns IS OLD.next_deadline_monotonic_ns
  AND (CASE NEW.local_state WHEN 'LOCAL_HW_GREEN' THEN 2 WHEN 'LOCAL_HW_DEGRADED' THEN 1 ELSE 0 END)
    <= (CASE OLD.local_state WHEN 'LOCAL_HW_GREEN' THEN 2 WHEN 'LOCAL_HW_DEGRADED' THEN 1 ELSE 0 END)
)
AND NOT EXISTS (
  SELECT 1
  FROM sector14_host_bindings AS binding
  JOIN owner_authorizations AS activation_auth
    ON activation_auth.authorization_id = binding.owner_authorization_id
  JOIN owner_requests AS activation_request
    ON activation_request.request_id = activation_auth.request_id
  JOIN owner_authorizations AS standing_auth
    ON standing_auth.authorization_id = binding.standing_publication_authorization_id
  JOIN owner_requests AS standing_request
    ON standing_request.request_id = standing_auth.request_id
  WHERE binding.binding_id = NEW.binding_id
    AND binding.state = 'CURRENT'
    AND activation_auth.decision = 'APPROVE'
    AND activation_auth.scope = 'SECTOR14_LOCAL_TEE_ACTIVATION'
    AND activation_auth.expires_at IS NOT NULL
    AND julianday(activation_auth.expires_at) > julianday('now')
    AND activation_request.status = 'APPROVED'
    AND activation_request.subject_type = 'SECTOR14_ACTIVATION_CANDIDATE'
    AND activation_request.subject_id = binding.binding_id
    AND activation_request.payload_digest = binding.activation_candidate_digest
    AND standing_auth.authorization_digest = binding.standing_publication_authorization_digest
    AND standing_auth.decision = 'APPROVE'
    AND standing_auth.scope = 'AEN_ATTESTATION_COMMITMENT_V1'
    AND standing_auth.expires_at IS NOT NULL
    AND julianday(standing_auth.expires_at) > julianday('now')
    AND standing_request.status = 'APPROVED'
    AND standing_request.subject_type = 'SECTOR14_PUBLICATION_POLICY'
    AND standing_request.subject_id = binding.binding_id
    AND standing_request.payload_digest = binding.policy_digest
)
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_RUNTIME_UPDATE_REQUIRES_CURRENT_OWNER_AUTHORITY');
END;

-- The three runtime rows are seeded before these triggers. Their identities
-- cannot be deleted/reinserted to bypass the UPDATE evidence guard.
CREATE TRIGGER IF NOT EXISTS sector14_runtime_state_no_insert
BEFORE INSERT ON sector14_runtime_state
BEGIN
  SELECT RAISE(ABORT, 'sector14_runtime_state identities are fixed');
END;

CREATE TRIGGER IF NOT EXISTS sector14_runtime_state_no_delete
BEFORE DELETE ON sector14_runtime_state
BEGIN
  SELECT RAISE(ABORT, 'sector14_runtime_state identities cannot be deleted');
END;

-- Expected coordinator failures are canonical health evidence, not hardware
-- attestations.  The six-field core record stays exact; external columns bind
-- it to the durable directive/current binding and canonical G0 event so a
-- signed `no_newer_slot_or_failure=false` snapshot cannot self-assert failure.
CREATE TABLE IF NOT EXISTS sector14_local_failure_observations (
  observation_digest TEXT PRIMARY KEY CHECK (length(observation_digest) = 64 AND observation_digest NOT GLOB '*[^0-9a-f]*'),
  slot_directive_digest TEXT NOT NULL REFERENCES sector14_durable_slot_directives(directive_digest),
  slot_id TEXT NOT NULL,
  binding_id TEXT NOT NULL REFERENCES sector14_host_bindings(binding_id),
  boot_session_id TEXT NOT NULL,
  error_code TEXT NOT NULL,
  error_message_digest TEXT NOT NULL CHECK (length(error_message_digest) = 64 AND error_message_digest NOT GLOB '*[^0-9a-f]*'),
  observed_monotonic_ns TEXT NOT NULL CHECK (observed_monotonic_ns GLOB '[0-9]*' AND observed_monotonic_ns NOT GLOB '*[^0-9]*' AND (observed_monotonic_ns = '0' OR observed_monotonic_ns NOT GLOB '0*')),
  state TEXT NOT NULL CHECK (state = 'LOCAL_FAILURE_RECORDED_NOT_ATTESTATION'),
  ledger_event_id TEXT NOT NULL UNIQUE REFERENCES ledger_events(event_id),
  ledger_event_hash TEXT NOT NULL UNIQUE CHECK (length(ledger_event_hash) = 64 AND ledger_event_hash NOT GLOB '*[^0-9a-f]*'),
  observation_json TEXT NOT NULL CHECK (json_valid(observation_json)),
  created_at TEXT NOT NULL,
  UNIQUE (slot_id, error_code, observed_monotonic_ns)
);

CREATE TRIGGER IF NOT EXISTS sector14_local_failure_observation_exact
BEFORE INSERT ON sector14_local_failure_observations
WHEN (SELECT count(*) FROM json_each(NEW.observation_json)) <> 6
OR json_extract(NEW.observation_json, '$.schema') IS NOT 'agng.sector14.local-failure-observation.v1'
OR json_extract(NEW.observation_json, '$.slot_id') IS NOT NEW.slot_id
OR json_extract(NEW.observation_json, '$.error_code') IS NOT NEW.error_code
OR json_extract(NEW.observation_json, '$.error_message_digest') IS NOT NEW.error_message_digest
OR json_extract(NEW.observation_json, '$.observed_monotonic_ns') IS NOT NEW.observed_monotonic_ns
OR json_extract(NEW.observation_json, '$.state') IS NOT NEW.state
OR length(NEW.observed_monotonic_ns) > 19
OR (length(NEW.observed_monotonic_ns) = 19 AND NEW.observed_monotonic_ns > '9223372036854775807')
OR NOT EXISTS (
  SELECT 1
  FROM sector14_durable_slot_directives AS directive
  JOIN sector14_host_bindings AS binding ON binding.binding_id = NEW.binding_id
  WHERE directive.directive_digest = NEW.slot_directive_digest
    AND directive.slot_id = NEW.slot_id
    AND directive.binding_id = binding.binding_id
    AND directive.boot_session_id = NEW.boot_session_id
    AND binding.state = 'CURRENT'
)
OR NOT EXISTS (
  SELECT 1 FROM ledger_events AS event
  WHERE event.event_id = NEW.ledger_event_id
    AND event.event_hash = NEW.ledger_event_hash
    AND event.actor = 'MINI/G0'
    AND event.event_type = 'SECTOR14_LOCAL_FAILURE_RECORDED'
    AND event.subject_type = 'SECTOR14_LOCAL_FAILURE_OBSERVATION'
    AND event.subject_id = NEW.observation_digest
    AND event.payload_digest = NEW.observation_digest
)
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_LOCAL_FAILURE_OBSERVATION_EXACT_REQUIRED');
END;

CREATE TRIGGER IF NOT EXISTS sector14_local_failure_observations_no_update
BEFORE UPDATE ON sector14_local_failure_observations BEGIN
  SELECT RAISE(ABORT, 'sector14_local_failure_observations is append-only');
END;
CREATE TRIGGER IF NOT EXISTS sector14_local_failure_observations_no_delete
BEFORE DELETE ON sector14_local_failure_observations BEGIN
  SELECT RAISE(ABORT, 'sector14_local_failure_observations is append-only');
END;

-- Historical final activation is never a current-health cache. Every current
-- LIVE query first admits one G0-signed snapshot of the latest database state
-- at an independently supplied native continuous-clock observation. The
-- Runtime convergence at cutover is historical.  Subsequent filesystem or
-- launchd drift is represented by this separate immutable chain, so a later
-- recovery never rewrites the cutover receipt and an observed mismatch can be
-- carried into CURRENT_LIVE_RED without reopening legacy freshness.
CREATE TABLE IF NOT EXISTS sector14_runtime_health_observations (
  observation_digest TEXT PRIMARY KEY CHECK (length(observation_digest) = 64 AND observation_digest NOT GLOB '*[^0-9a-f]*'),
  health_sequence TEXT NOT NULL CHECK (health_sequence GLOB '[0-9]*' AND health_sequence NOT GLOB '*[^0-9]*' AND health_sequence NOT GLOB '0*'),
  previous_observation_digest TEXT NOT NULL CHECK (previous_observation_digest = 'GENESIS' OR (length(previous_observation_digest) = 64 AND previous_observation_digest NOT GLOB '*[^0-9a-f]*')),
  binding_id TEXT NOT NULL REFERENCES sector14_host_bindings(binding_id),
  host_binding_digest TEXT NOT NULL CHECK (length(host_binding_digest) = 64 AND host_binding_digest NOT GLOB '*[^0-9a-f]*'),
  runtime_binding_digest TEXT NOT NULL CHECK (length(runtime_binding_digest) = 64 AND runtime_binding_digest NOT GLOB '*[^0-9a-f]*'),
  cutover_preparation_digest TEXT NOT NULL REFERENCES sector14_cutover_preparations(preparation_digest),
  state TEXT NOT NULL CHECK (state IN ('DRIFTED', 'RECOVERED')),
  observed_runtime_config_file_sha256 TEXT NOT NULL CHECK (length(observed_runtime_config_file_sha256) = 64 AND observed_runtime_config_file_sha256 NOT GLOB '*[^0-9a-f]*'),
  observed_coordinator_program_arguments_sha256 TEXT NOT NULL CHECK (length(observed_coordinator_program_arguments_sha256) = 64 AND observed_coordinator_program_arguments_sha256 NOT GLOB '*[^0-9a-f]*'),
  observed_watchdog_program_arguments_sha256 TEXT NOT NULL CHECK (length(observed_watchdog_program_arguments_sha256) = 64 AND observed_watchdog_program_arguments_sha256 NOT GLOB '*[^0-9a-f]*'),
  observed_g0_writer_binding_digest TEXT NOT NULL CHECK (length(observed_g0_writer_binding_digest) = 64 AND observed_g0_writer_binding_digest NOT GLOB '*[^0-9a-f]*'),
  mismatch_fields_json TEXT NOT NULL CHECK (json_valid(mismatch_fields_json) AND json_type(mismatch_fields_json) = 'array'),
  observed_boot_session_id TEXT NOT NULL,
  observed_monotonic_ns TEXT NOT NULL CHECK (observed_monotonic_ns GLOB '[0-9]*' AND observed_monotonic_ns NOT GLOB '*[^0-9]*' AND (observed_monotonic_ns = '0' OR observed_monotonic_ns NOT GLOB '0*')),
  observed_utc TEXT NOT NULL,
  health_validator_digest TEXT NOT NULL CHECK (length(health_validator_digest) = 64 AND health_validator_digest NOT GLOB '*[^0-9a-f]*'),
  ledger_event_id TEXT NOT NULL UNIQUE REFERENCES ledger_events(event_id),
  ledger_event_hash TEXT NOT NULL UNIQUE CHECK (length(ledger_event_hash) = 64 AND ledger_event_hash NOT GLOB '*[^0-9a-f]*'),
  observation_json TEXT NOT NULL CHECK (json_valid(observation_json)),
  created_at TEXT NOT NULL,
  UNIQUE (binding_id, health_sequence)
);

CREATE TRIGGER IF NOT EXISTS sector14_runtime_health_observation_exact_chain
BEFORE INSERT ON sector14_runtime_health_observations
WHEN (SELECT count(*) FROM json_each(NEW.observation_json)) <> 17
OR json_extract(NEW.observation_json, '$.schema') IS NOT 'agng.sector14.runtime-health-observation.v1'
OR json_extract(NEW.observation_json, '$.state') IS NOT NEW.state
OR json_extract(NEW.observation_json, '$.health_sequence') IS NOT NEW.health_sequence
OR json_extract(NEW.observation_json, '$.previous_observation_digest') IS NOT NEW.previous_observation_digest
OR json_extract(NEW.observation_json, '$.binding_id') IS NOT NEW.binding_id
OR json_extract(NEW.observation_json, '$.host_binding_digest') IS NOT NEW.host_binding_digest
OR json_extract(NEW.observation_json, '$.runtime_binding_digest') IS NOT NEW.runtime_binding_digest
OR json_extract(NEW.observation_json, '$.cutover_preparation_digest') IS NOT NEW.cutover_preparation_digest
OR json_extract(NEW.observation_json, '$.observed_runtime_config_file_sha256') IS NOT NEW.observed_runtime_config_file_sha256
OR json_extract(NEW.observation_json, '$.observed_coordinator_program_arguments_sha256') IS NOT NEW.observed_coordinator_program_arguments_sha256
OR json_extract(NEW.observation_json, '$.observed_watchdog_program_arguments_sha256') IS NOT NEW.observed_watchdog_program_arguments_sha256
OR json_extract(NEW.observation_json, '$.observed_g0_writer_binding_digest') IS NOT NEW.observed_g0_writer_binding_digest
OR json_type(NEW.observation_json, '$.mismatch_fields') IS NOT 'array'
OR json_extract(NEW.observation_json, '$.mismatch_fields') IS NOT json(NEW.mismatch_fields_json)
OR json_extract(NEW.observation_json, '$.observed_boot_session_id') IS NOT NEW.observed_boot_session_id
OR json_extract(NEW.observation_json, '$.observed_monotonic_ns') IS NOT NEW.observed_monotonic_ns
OR json_extract(NEW.observation_json, '$.observed_utc') IS NOT NEW.observed_utc
OR json_extract(NEW.observation_json, '$.health_validator_digest') IS NOT NEW.health_validator_digest
OR length(NEW.health_sequence) > 18
OR length(NEW.observed_monotonic_ns) > 19
OR (length(NEW.observed_monotonic_ns) = 19 AND NEW.observed_monotonic_ns > '9223372036854775807')
OR julianday(NEW.observed_utc) IS NULL
OR EXISTS (
  SELECT 1 FROM json_each(NEW.mismatch_fields_json)
  WHERE type <> 'text' OR value NOT IN (
    'runtime_config_file_sha256',
    'coordinator_program_arguments_sha256',
    'watchdog_program_arguments_sha256',
    'g0_writer_binding_digest'
  )
)
OR (SELECT count(*) FROM json_each(NEW.mismatch_fields_json)) <>
   (SELECT count(DISTINCT value) FROM json_each(NEW.mismatch_fields_json))
OR NOT EXISTS (
  SELECT 1
  FROM sector14_protocol_control AS control
  JOIN sector14_host_bindings AS binding ON binding.binding_id = NEW.binding_id
  JOIN sector14_cutover_preparations AS preparation
    ON preparation.preparation_digest = NEW.cutover_preparation_digest
  WHERE control.singleton_id = 1
    AND control.mode = 'ENFORCED'
    AND control.prepared_cutover_digest = preparation.preparation_digest
    AND control.prepared_runtime_binding_digest = NEW.runtime_binding_digest
    AND binding.state = 'CURRENT'
    AND binding.binding_digest = NEW.host_binding_digest
    AND binding.runtime_binding_digest = NEW.runtime_binding_digest
    AND preparation.binding_id = binding.binding_id
    AND preparation.binding_digest = binding.binding_digest
    AND preparation.runtime_binding_digest = binding.runtime_binding_digest
    AND json(NEW.mismatch_fields_json) = (
      SELECT json_group_array(field)
      FROM (
        SELECT 'runtime_config_file_sha256' AS field, 1 AS ordinal
        WHERE NEW.observed_runtime_config_file_sha256 <> preparation.runtime_config_file_sha256
        UNION ALL
        SELECT 'coordinator_program_arguments_sha256', 2
        WHERE NEW.observed_coordinator_program_arguments_sha256 <> preparation.coordinator_program_arguments_sha256
        UNION ALL
        SELECT 'watchdog_program_arguments_sha256', 3
        WHERE NEW.observed_watchdog_program_arguments_sha256 <> preparation.watchdog_program_arguments_sha256
        UNION ALL
        SELECT 'g0_writer_binding_digest', 4
        WHERE NEW.observed_g0_writer_binding_digest <> preparation.g0_writer_binding_digest
        ORDER BY ordinal
      )
    )
    AND NEW.health_validator_digest = preparation.freshness_evaluator_sha256
    AND (
      (NEW.state = 'RECOVERED'
       AND json_array_length(NEW.mismatch_fields_json) = 0
       AND NEW.observed_runtime_config_file_sha256 = preparation.runtime_config_file_sha256
       AND NEW.observed_coordinator_program_arguments_sha256 = preparation.coordinator_program_arguments_sha256
       AND NEW.observed_watchdog_program_arguments_sha256 = preparation.watchdog_program_arguments_sha256
       AND NEW.observed_g0_writer_binding_digest = preparation.g0_writer_binding_digest)
      OR (NEW.state = 'DRIFTED' AND json_array_length(NEW.mismatch_fields_json) > 0)
    )
)
OR NOT (
  (NEW.health_sequence = '1'
   AND NEW.previous_observation_digest = 'GENESIS'
   AND NEW.state = 'RECOVERED'
   AND NOT EXISTS (SELECT 1 FROM sector14_runtime_health_observations WHERE binding_id = NEW.binding_id))
  OR EXISTS (
    SELECT 1
    FROM sector14_runtime_health_observations AS previous
    WHERE previous.binding_id = NEW.binding_id
      AND previous.observation_digest = NEW.previous_observation_digest
      AND CAST(NEW.health_sequence AS INTEGER) = CAST(previous.health_sequence AS INTEGER) + 1
      AND NOT EXISTS (
        SELECT 1 FROM sector14_runtime_health_observations AS later
        WHERE later.binding_id = previous.binding_id
          AND (length(later.health_sequence) > length(previous.health_sequence)
            OR (length(later.health_sequence) = length(previous.health_sequence)
                AND later.health_sequence > previous.health_sequence))
      )
      AND julianday(NEW.observed_utc) >= julianday(previous.observed_utc)
      AND (NEW.observed_boot_session_id <> previous.observed_boot_session_id
        OR length(NEW.observed_monotonic_ns) > length(previous.observed_monotonic_ns)
        OR (length(NEW.observed_monotonic_ns) = length(previous.observed_monotonic_ns)
            AND NEW.observed_monotonic_ns > previous.observed_monotonic_ns))
  )
)
OR NOT EXISTS (
  SELECT 1 FROM ledger_events AS event
  WHERE event.event_id = NEW.ledger_event_id
    AND event.event_hash = NEW.ledger_event_hash
    AND event.actor = 'MINI/G0'
    AND event.event_type = 'SECTOR14_RUNTIME_HEALTH_OBSERVED'
    AND event.subject_type = 'SECTOR14_RUNTIME_HEALTH_OBSERVATION'
    AND event.subject_id = NEW.observation_digest
    AND event.payload_digest = NEW.observation_digest
    AND event.seq = (SELECT max(head_event.seq) FROM ledger_events AS head_event)
)
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_RUNTIME_HEALTH_EXACT_CHAIN_AND_OBSERVATION_REQUIRED');
END;

CREATE TRIGGER IF NOT EXISTS sector14_runtime_health_observations_no_update
BEFORE UPDATE ON sector14_runtime_health_observations BEGIN
  SELECT RAISE(ABORT, 'sector14_runtime_health_observations is append-only');
END;
CREATE TRIGGER IF NOT EXISTS sector14_runtime_health_observations_no_delete
BEFORE DELETE ON sector14_runtime_health_observations BEGIN
  SELECT RAISE(ABORT, 'sector14_runtime_health_observations is append-only');
END;

-- A single read-only projection gives the current-LIVE transaction one
-- canonical event-order domain across successful aggregates, admitted
-- non-public triads, and typed aggregate gaps.  The underlying rows retain
-- their exact source-specific evidence; this view supplies only the common
-- selector fields that are signed into the 28-key state snapshot.
CREATE VIEW IF NOT EXISTS sector14_current_live_local_sources AS
SELECT
  aggregate.binding_id AS binding_id,
  'GREEN_AGGREGATE' AS source_kind,
  aggregate.aggregate_admission_digest AS source_digest,
  CAST(event.seq AS TEXT) AS source_event_sequence,
  event.event_hash AS source_event_digest,
  aggregate.slot_id AS slot_id,
  clock.sequence AS sequence,
  clock.sequence AS a0_sequence,
  clock.sequence AS c0_sequence,
  clock.sequence AS g0_sequence,
  'LOCAL_TRIAD_GREEN_PUBLICATION_ELIGIBLE' AS local_state,
  clock.aen_event_head_sequence AS aen_event_head_sequence,
  clock.aen_event_head_digest AS aen_event_head_digest,
  clock.boot_session_id AS boot_session_id,
  clock.observed_monotonic_ns AS observed_monotonic_ns,
  clock.observed_utc AS observed_utc,
  event.seq AS source_event_ordinal
FROM sector14_aggregate_admissions AS aggregate
JOIN sector14_slot_admission_clock_receipts AS clock
  ON clock.receipt_digest = aggregate.slot_admission_clock_receipt_digest
JOIN ledger_events AS event ON event.event_id = aggregate.admission_ledger_event_id
WHERE event.event_hash = aggregate.admission_ledger_event_hash

UNION ALL

SELECT
  a0.binding_id,
  'ADMITTED_GREEN_TRIAD_BLOCKED',
  clock.receipt_digest,
  CAST(event.seq AS TEXT),
  event.event_hash,
  clock.slot_id,
  clock.sequence,
  clock.sequence,
  clock.sequence,
  clock.sequence,
  'LOCAL_TRIAD_GREEN_PREDECESSOR_FINALITY_BLOCKED',
  clock.aen_event_head_sequence,
  clock.aen_event_head_digest,
  clock.boot_session_id,
  clock.observed_monotonic_ns,
  clock.observed_utc,
  event.seq
FROM sector14_slot_admission_clock_receipts AS clock
JOIN sector14_hardware_attestations AS a0
  ON a0.attestation_digest = clock.a0_attestation_digest AND a0.root_id = 'A0'
JOIN sector14_hardware_attestations AS c0
  ON c0.attestation_digest = clock.c0_attestation_digest AND c0.root_id = 'C0'
JOIN sector14_hardware_attestations AS g0
  ON g0.attestation_digest = clock.g0_attestation_digest AND g0.root_id = 'G0'
JOIN ledger_events AS event ON event.event_id = clock.ledger_event_id
WHERE event.event_hash = clock.ledger_event_hash
  AND a0.admission_state = 'ADMITTED'
  AND c0.admission_state = 'ADMITTED'
  AND g0.admission_state = 'ADMITTED'
  AND a0.slot_id = clock.slot_id AND c0.slot_id = clock.slot_id AND g0.slot_id = clock.slot_id
  AND a0.binding_id = c0.binding_id AND a0.binding_id = g0.binding_id
  AND a0.local_state = 'LOCAL_HW_GREEN'
  AND c0.local_state = 'LOCAL_HW_GREEN'
  AND g0.local_state = 'LOCAL_HW_GREEN'
  AND NOT EXISTS (
    SELECT 1 FROM sector14_aggregate_admissions AS aggregate
    WHERE aggregate.slot_admission_clock_receipt_digest = clock.receipt_digest
  )

UNION ALL

SELECT
  a0.binding_id,
  'ADMITTED_NON_GREEN_TRIAD',
  clock.receipt_digest,
  CAST(event.seq AS TEXT),
  event.event_hash,
  clock.slot_id,
  clock.sequence,
  clock.sequence,
  clock.sequence,
  clock.sequence,
  'LOCAL_TRIAD_ADMITTED_NOT_PUBLIC',
  clock.aen_event_head_sequence,
  clock.aen_event_head_digest,
  clock.boot_session_id,
  clock.observed_monotonic_ns,
  clock.observed_utc,
  event.seq
FROM sector14_slot_admission_clock_receipts AS clock
JOIN sector14_hardware_attestations AS a0
  ON a0.attestation_digest = clock.a0_attestation_digest AND a0.root_id = 'A0'
JOIN sector14_hardware_attestations AS c0
  ON c0.attestation_digest = clock.c0_attestation_digest AND c0.root_id = 'C0'
JOIN sector14_hardware_attestations AS g0
  ON g0.attestation_digest = clock.g0_attestation_digest AND g0.root_id = 'G0'
JOIN ledger_events AS event ON event.event_id = clock.ledger_event_id
WHERE event.event_hash = clock.ledger_event_hash
  AND a0.admission_state = 'ADMITTED'
  AND c0.admission_state = 'ADMITTED'
  AND g0.admission_state = 'ADMITTED'
  AND a0.slot_id = clock.slot_id AND c0.slot_id = clock.slot_id AND g0.slot_id = clock.slot_id
  AND a0.binding_id = c0.binding_id AND a0.binding_id = g0.binding_id
  AND (a0.local_state <> 'LOCAL_HW_GREEN'
    OR c0.local_state <> 'LOCAL_HW_GREEN'
    OR g0.local_state <> 'LOCAL_HW_GREEN')
  AND NOT EXISTS (
    SELECT 1 FROM sector14_aggregate_admissions AS aggregate
    WHERE aggregate.slot_admission_clock_receipt_digest = clock.receipt_digest
  )

UNION ALL

SELECT
  binding.binding_id,
  'AGGREGATE_GAP',
  aggregate_gap.receipt_digest,
  CAST(event.seq AS TEXT),
  event.event_hash,
  aggregate_gap.current_slot_id,
  a0_gap.current_sequence,
  a0_gap.current_sequence,
  c0_gap.current_sequence,
  g0_gap.current_sequence,
  'LOCAL_TRIAD_RED_GAP',
  aggregate_gap.aen_event_head_sequence,
  aggregate_gap.aen_event_head_digest,
  aggregate_gap.current_boot_session_id,
  a0_gap.observed_monotonic_ns,
  aggregate_gap.observed_utc,
  event.seq
FROM sector14_aggregate_gap_receipts AS aggregate_gap
JOIN sector14_gap_receipts AS a0_gap
  ON a0_gap.receipt_digest = aggregate_gap.a0_gap_receipt_digest AND a0_gap.root_id = 'A0'
JOIN sector14_gap_receipts AS c0_gap
  ON c0_gap.receipt_digest = aggregate_gap.c0_gap_receipt_digest AND c0_gap.root_id = 'C0'
JOIN sector14_gap_receipts AS g0_gap
  ON g0_gap.receipt_digest = aggregate_gap.g0_gap_receipt_digest AND g0_gap.root_id = 'G0'
JOIN sector14_host_bindings AS binding
  ON binding.binding_digest = aggregate_gap.host_binding_digest
JOIN ledger_events AS event ON event.event_id = aggregate_gap.ledger_event_id
WHERE event.event_hash = aggregate_gap.ledger_event_hash
  AND a0_gap.current_sequence = c0_gap.current_sequence
  AND a0_gap.current_sequence = g0_gap.current_sequence;

-- insert trigger re-reads the current binding, runtime triad, aggregate,
-- finality, convergence, and final-activation evidence in the same SQLite
-- transaction; a previously signed snapshot cannot hide a newer slot/failure.
CREATE TABLE IF NOT EXISTS sector14_current_live_state_snapshot_receipts (
  receipt_digest TEXT PRIMARY KEY CHECK (length(receipt_digest) = 64 AND receipt_digest NOT GLOB '*[^0-9a-f]*'),
  binding_id TEXT NOT NULL REFERENCES sector14_host_bindings(binding_id),
  host_binding_digest TEXT NOT NULL CHECK (length(host_binding_digest) = 64),
  runtime_binding_digest TEXT NOT NULL CHECK (length(runtime_binding_digest) = 64),
  policy_digest TEXT NOT NULL CHECK (length(policy_digest) = 64),
  runtime_convergence_state TEXT NOT NULL CHECK (runtime_convergence_state IN ('CONVERGED', 'PENDING_POSTCOMMIT', 'RED_CUTOVER_RUNTIME_MISMATCH')),
  runtime_health_observation_digest TEXT NOT NULL REFERENCES sector14_runtime_health_observations(observation_digest),
  runtime_health_state TEXT NOT NULL CHECK (runtime_health_state IN ('CONVERGED', 'DRIFTED', 'UNKNOWN')),
  latest_local_source_kind TEXT NOT NULL CHECK (latest_local_source_kind IN ('GREEN_AGGREGATE', 'ADMITTED_GREEN_TRIAD_BLOCKED', 'ADMITTED_NON_GREEN_TRIAD', 'AGGREGATE_GAP')),
  latest_local_source_digest TEXT NOT NULL CHECK (length(latest_local_source_digest) = 64 AND latest_local_source_digest NOT GLOB '*[^0-9a-f]*'),
  latest_local_source_event_sequence TEXT NOT NULL CHECK (latest_local_source_event_sequence GLOB '[0-9]*' AND latest_local_source_event_sequence NOT GLOB '*[^0-9]*' AND latest_local_source_event_sequence NOT GLOB '0*'),
  latest_local_source_event_digest TEXT NOT NULL CHECK (length(latest_local_source_event_digest) = 64 AND latest_local_source_event_digest NOT GLOB '*[^0-9a-f]*'),
  latest_local_state TEXT NOT NULL CHECK (latest_local_state IN ('LOCAL_TRIAD_GREEN_PUBLICATION_ELIGIBLE', 'LOCAL_TRIAD_GREEN_PREDECESSOR_FINALITY_BLOCKED', 'LOCAL_TRIAD_ADMITTED_NOT_PUBLIC', 'LOCAL_TRIAD_RED_GAP')),
  latest_slot_id TEXT NOT NULL,
  latest_sequence TEXT NOT NULL CHECK (latest_sequence GLOB '[0-9]*' AND latest_sequence NOT GLOB '*[^0-9]*' AND latest_sequence NOT GLOB '0*'),
  a0_sequence TEXT NOT NULL,
  c0_sequence TEXT NOT NULL,
  g0_sequence TEXT NOT NULL,
  historical_finalized_aggregate_digest TEXT NOT NULL CHECK (length(historical_finalized_aggregate_digest) = 64 AND historical_finalized_aggregate_digest NOT GLOB '*[^0-9a-f]*'),
  historical_finality_validation_admission_digest TEXT NOT NULL REFERENCES sector14_finality_validation_admissions(validation_admission_digest),
  final_activation_validation_receipt_digest TEXT NOT NULL REFERENCES sector14_final_activation_validation_receipts(validation_receipt_digest),
  final_activation_record_digest TEXT NOT NULL REFERENCES sector14_final_activation_records(final_activation_digest),
  final_activation_registration_receipt_digest TEXT NOT NULL REFERENCES sector14_final_activation_records(registration_receipt_digest),
  no_newer_slot_or_failure INTEGER NOT NULL CHECK (no_newer_slot_or_failure IN (0, 1)),
  current_aen_event_head_sequence TEXT NOT NULL CHECK (current_aen_event_head_sequence GLOB '[0-9]*' AND current_aen_event_head_sequence NOT GLOB '*[^0-9]*' AND (current_aen_event_head_sequence = '0' OR current_aen_event_head_sequence NOT GLOB '0*')),
  current_aen_event_head_digest TEXT NOT NULL CHECK (length(current_aen_event_head_digest) = 64),
  observed_boot_session_id TEXT NOT NULL,
  observed_monotonic_ns TEXT NOT NULL CHECK (observed_monotonic_ns GLOB '[0-9]*' AND observed_monotonic_ns NOT GLOB '*[^0-9]*' AND (observed_monotonic_ns = '0' OR observed_monotonic_ns NOT GLOB '0*')),
  observed_utc TEXT NOT NULL,
  ledger_event_id TEXT NOT NULL REFERENCES ledger_events(event_id),
  ledger_event_hash TEXT NOT NULL CHECK (length(ledger_event_hash) = 64),
  receipt_json TEXT NOT NULL CHECK (json_valid(receipt_json)),
  created_at TEXT NOT NULL,
  UNIQUE (binding_id, observed_boot_session_id, observed_monotonic_ns)
);

CREATE TRIGGER IF NOT EXISTS sector14_current_live_snapshot_exact_latest
BEFORE INSERT ON sector14_current_live_state_snapshot_receipts
WHEN (SELECT count(*) FROM json_each(NEW.receipt_json)) <> 4
OR json_extract(NEW.receipt_json, '$.schema') IS NOT 'agng.sector14.current-live-state-snapshot-receipt.v1'
OR (SELECT count(*) FROM json_each(json_extract(NEW.receipt_json, '$.payload'))) <> 23
OR json_extract(NEW.receipt_json, '$.payload.protocol') IS NOT 'AGNG-SECTOR14-CURRENT-LIVE-SNAPSHOT/1.0'
OR json_extract(NEW.receipt_json, '$.payload.state') IS NOT 'CURRENT_STATE_SNAPSHOT_AUTHENTICATED'
OR json_extract(NEW.receipt_json, '$.payload.binding_id') IS NOT NEW.binding_id
OR json_extract(NEW.receipt_json, '$.payload.host_binding_digest') IS NOT NEW.host_binding_digest
OR json_extract(NEW.receipt_json, '$.payload.runtime_binding_digest') IS NOT NEW.runtime_binding_digest
OR json_extract(NEW.receipt_json, '$.payload.policy_digest') IS NOT NEW.policy_digest
OR json_extract(NEW.receipt_json, '$.payload.protocol_mode') IS NOT 'SECTOR14_ENFORCED'
OR json_extract(NEW.receipt_json, '$.payload.runtime_convergence_state') IS NOT NEW.runtime_convergence_state
OR json_extract(NEW.receipt_json, '$.payload.runtime_health_observation_digest') IS NOT NEW.runtime_health_observation_digest
OR json_extract(NEW.receipt_json, '$.payload.runtime_health_state') IS NOT NEW.runtime_health_state
OR json_extract(NEW.receipt_json, '$.payload.latest_slot_id') IS NOT NEW.latest_slot_id
OR json_extract(NEW.receipt_json, '$.payload.latest_sequence') IS NOT NEW.latest_sequence
OR json_extract(NEW.receipt_json, '$.payload.latest_triad_digest') IS NOT NEW.latest_triad_digest
OR (SELECT count(*) FROM json_each(json_extract(NEW.receipt_json, '$.payload.latest_root_sequences'))) <> 3
OR json_extract(NEW.receipt_json, '$.payload.latest_root_sequences.A0') IS NOT NEW.a0_sequence
OR json_extract(NEW.receipt_json, '$.payload.latest_root_sequences.C0') IS NOT NEW.c0_sequence
OR json_extract(NEW.receipt_json, '$.payload.latest_root_sequences.G0') IS NOT NEW.g0_sequence
OR json_extract(NEW.receipt_json, '$.payload.finalized_aggregate_digest') IS NOT NEW.finalized_aggregate_digest
OR json_extract(NEW.receipt_json, '$.payload.final_activation_validation_receipt_digest') IS NOT NEW.final_activation_validation_receipt_digest
OR json_extract(NEW.receipt_json, '$.payload.historical_final_activation_state') IS NOT 'FINAL_ACTIVATION_VALIDATED_READY_FOR_DISTINCT_G0_REGISTRATION'
OR json_extract(NEW.receipt_json, '$.payload.no_newer_slot_or_failure') IS NOT NEW.no_newer_slot_or_failure
OR json_extract(NEW.receipt_json, '$.payload.current_aen_event_head_sequence') IS NOT NEW.current_aen_event_head_sequence
OR json_extract(NEW.receipt_json, '$.payload.current_aen_event_head_digest') IS NOT NEW.current_aen_event_head_digest
OR json_extract(NEW.receipt_json, '$.payload.observed_boot_session_id') IS NOT NEW.observed_boot_session_id
OR json_extract(NEW.receipt_json, '$.payload.observed_monotonic_ns') IS NOT NEW.observed_monotonic_ns
OR json_extract(NEW.receipt_json, '$.payload.observed_utc') IS NOT NEW.observed_utc
OR (SELECT count(*) FROM json_each(json_extract(NEW.receipt_json, '$.signer'))) <> 3
OR json_extract(NEW.receipt_json, '$.signer.algorithm') IS NOT 'ED25519'
OR json_type(NEW.receipt_json, '$.signer.public_key_pem_base64') <> 'text'
OR json_type(NEW.receipt_json, '$.signer.public_key_fingerprint_sha256') <> 'text'
OR (SELECT count(*) FROM json_each(json_extract(NEW.receipt_json, '$.signature'))) <> 4
OR json_extract(NEW.receipt_json, '$.signature.state') IS NOT 'SIGNED'
OR json_extract(NEW.receipt_json, '$.signature.canonicalization') IS NOT 'AGNG_SORTED_JSON_UTF8_LF_V1'
OR json_type(NEW.receipt_json, '$.signature.signed_payload_digest') <> 'text'
OR json_type(NEW.receipt_json, '$.signature.value_base64') <> 'text'
OR NEW.a0_sequence <> NEW.latest_sequence
OR NEW.c0_sequence <> NEW.latest_sequence
OR NEW.g0_sequence <> NEW.latest_sequence
OR length(NEW.observed_monotonic_ns) > 19
OR (length(NEW.observed_monotonic_ns) = 19 AND NEW.observed_monotonic_ns > '9223372036854775807')
OR NOT EXISTS (
  SELECT 1
  FROM sector14_protocol_control AS control
  JOIN sector14_host_bindings AS binding ON binding.binding_id = NEW.binding_id
  JOIN sector14_runtime_health_observations AS runtime_health
    ON runtime_health.observation_digest = NEW.runtime_health_observation_digest
  JOIN sector14_runtime_state AS a0_runtime ON a0_runtime.root_id = 'A0'
  JOIN sector14_runtime_state AS c0_runtime ON c0_runtime.root_id = 'C0'
  JOIN sector14_runtime_state AS g0_runtime ON g0_runtime.root_id = 'G0'
  JOIN sector14_aggregate_admissions AS aggregate ON aggregate.slot_id = NEW.latest_slot_id
  JOIN sector14_slot_admission_clock_receipts AS clock ON clock.receipt_digest = aggregate.slot_admission_clock_receipt_digest
  JOIN sector14_public_commitments AS commitment
    ON commitment.commitment_kind = 'AGGREGATE'
   AND commitment.slot_id = aggregate.slot_id
   AND commitment.subject_digest = aggregate.aggregate_admission_digest
  JOIN sector14_chain_finality_receipts AS finality ON finality.aggregate_commitment_digest = commitment.commitment_digest
  JOIN sector14_finality_validation_admissions AS finality_validation
    ON finality_validation.finality_receipt_digest = finality.receipt_digest
  JOIN sector14_publication_events AS chain_event
    ON chain_event.commitment_digest = commitment.commitment_digest AND chain_event.state = 'CHAIN_FINAL'
  JOIN sector14_finality_timing_receipts AS finality_timing
    ON finality_timing.receipt_digest = chain_event.finality_timing_receipt_digest
  JOIN sector14_final_activation_validation_receipts AS activation_validation
    ON activation_validation.validation_receipt_digest = NEW.final_activation_validation_receipt_digest
  JOIN sector14_final_activation_records AS activation_record
    ON activation_record.validation_receipt_digest = activation_validation.validation_receipt_digest
  WHERE control.singleton_id = 1
    AND control.mode = 'ENFORCED'
    AND control.runtime_convergence_state = NEW.runtime_convergence_state
    AND runtime_health.binding_id = binding.binding_id
    AND runtime_health.host_binding_digest = binding.binding_digest
    AND runtime_health.runtime_binding_digest = binding.runtime_binding_digest
    AND runtime_health.cutover_preparation_digest = control.prepared_cutover_digest
    AND NEW.runtime_health_state = CASE runtime_health.state
      WHEN 'RECOVERED' THEN 'CONVERGED' ELSE 'DRIFTED' END
    AND NOT EXISTS (
      SELECT 1 FROM sector14_runtime_health_observations AS newer_runtime_health
      WHERE newer_runtime_health.binding_id = runtime_health.binding_id
        AND (length(newer_runtime_health.health_sequence) > length(runtime_health.health_sequence)
          OR (length(newer_runtime_health.health_sequence) = length(runtime_health.health_sequence)
              AND newer_runtime_health.health_sequence > runtime_health.health_sequence))
    )
    AND julianday(runtime_health.observed_utc) <= julianday(NEW.observed_utc)
    AND (runtime_health.observed_boot_session_id <> NEW.observed_boot_session_id
      OR length(runtime_health.observed_monotonic_ns) < length(NEW.observed_monotonic_ns)
      OR (length(runtime_health.observed_monotonic_ns) = length(NEW.observed_monotonic_ns)
          AND runtime_health.observed_monotonic_ns <= NEW.observed_monotonic_ns))
    AND binding.state = 'CURRENT'
    AND binding.binding_digest = NEW.host_binding_digest
    AND binding.runtime_binding_digest = NEW.runtime_binding_digest
    AND binding.policy_digest = NEW.policy_digest
    AND a0_runtime.binding_id = binding.binding_id AND c0_runtime.binding_id = binding.binding_id AND g0_runtime.binding_id = binding.binding_id
    -- A GREEN aggregate cannot be replayed once the mutable root state has
    -- already advanced to a red/degraded local condition.  A durable RED
    -- snapshot must instead select its admitted non-green/gap source.
    AND (source.source_kind <> 'GREEN_AGGREGATE' OR (
      a0_runtime.local_state = 'LOCAL_HW_GREEN'
      AND c0_runtime.local_state = 'LOCAL_HW_GREEN'
      AND g0_runtime.local_state = 'LOCAL_HW_GREEN'
    ))
    AND (
      (NEW.no_newer_slot_or_failure = 1
       AND a0_runtime.local_state = 'LOCAL_HW_GREEN'
       AND c0_runtime.local_state = 'LOCAL_HW_GREEN'
       AND g0_runtime.local_state = 'LOCAL_HW_GREEN')
      OR NEW.no_newer_slot_or_failure = 0
    )
    AND a0_runtime.last_sequence = NEW.latest_sequence AND c0_runtime.last_sequence = NEW.latest_sequence AND g0_runtime.last_sequence = NEW.latest_sequence
    AND a0_runtime.last_attestation_digest = aggregate.a0_attestation_digest
    AND c0_runtime.last_attestation_digest = aggregate.c0_attestation_digest
    AND g0_runtime.last_attestation_digest = aggregate.g0_attestation_digest
    AND a0_runtime.aen_event_head_sequence = NEW.current_aen_event_head_sequence
    AND c0_runtime.aen_event_head_sequence = NEW.current_aen_event_head_sequence
    AND g0_runtime.aen_event_head_sequence = NEW.current_aen_event_head_sequence
    AND a0_runtime.aen_event_head_digest = NEW.current_aen_event_head_digest
    AND c0_runtime.aen_event_head_digest = NEW.current_aen_event_head_digest
    AND g0_runtime.aen_event_head_digest = NEW.current_aen_event_head_digest
    AND aggregate.local_triad_digest = NEW.latest_triad_digest
    AND clock.slot_id = NEW.latest_slot_id AND clock.sequence = NEW.latest_sequence AND clock.result = 'ON_TIME'
    AND clock.local_triad_digest = NEW.latest_triad_digest
    AND clock.host_binding_digest = NEW.host_binding_digest
    AND clock.runtime_binding_digest = NEW.runtime_binding_digest
    AND clock.policy_digest = NEW.policy_digest
    AND finality_validation.finalized_aggregate_digest = NEW.finalized_aggregate_digest
    AND finality_timing.finality_receipt_digest = finality.receipt_digest
    AND finality_timing.slot_id = NEW.latest_slot_id AND finality_timing.sequence = NEW.latest_sequence
    AND finality_timing.result = 'ON_TIME'
    AND activation_validation.binding_id = binding.binding_id
    -- Final activation is immutable first-slot eligibility.  It must not be
    -- equated with the latest hourly commitment; the latest aggregate,
    -- finality and timing rows above are revalidated independently.
    AND activation_validation.state = 'FINAL_ACTIVATION_VALIDATED_READY_FOR_DISTINCT_G0_REGISTRATION'
    AND activation_record.binding_id = binding.binding_id
    AND activation_record.terminal = 'LIVE_SECTOR14_LOCAL_TEE'
    AND (
      (NEW.no_newer_slot_or_failure = 1 AND NOT EXISTS (
        SELECT 1
        FROM sector14_local_failure_observations AS failure
        JOIN sector14_durable_slot_directives AS failure_directive
          ON failure_directive.directive_digest = failure.slot_directive_digest
        WHERE failure.binding_id = binding.binding_id
          AND failure.boot_session_id = NEW.observed_boot_session_id
          AND failure_directive.binding_id = binding.binding_id
          AND (
            length(failure.observed_monotonic_ns) > length(clock.observed_monotonic_ns)
            OR (length(failure.observed_monotonic_ns) = length(clock.observed_monotonic_ns)
                AND failure.observed_monotonic_ns > clock.observed_monotonic_ns)
          )
          AND (
            length(failure.observed_monotonic_ns) < length(NEW.observed_monotonic_ns)
            OR (length(failure.observed_monotonic_ns) = length(NEW.observed_monotonic_ns)
                AND failure.observed_monotonic_ns <= NEW.observed_monotonic_ns)
          )
      ))
      OR (NEW.no_newer_slot_or_failure = 0 AND EXISTS (
        SELECT 1
        FROM sector14_local_failure_observations AS failure
        JOIN sector14_durable_slot_directives AS failure_directive
          ON failure_directive.directive_digest = failure.slot_directive_digest
        WHERE failure.binding_id = binding.binding_id
          AND failure.boot_session_id = NEW.observed_boot_session_id
          AND failure_directive.binding_id = binding.binding_id
          AND (
            length(failure.observed_monotonic_ns) > length(clock.observed_monotonic_ns)
            OR (length(failure.observed_monotonic_ns) = length(clock.observed_monotonic_ns)
                AND failure.observed_monotonic_ns > clock.observed_monotonic_ns)
          )
          AND (
            length(failure.observed_monotonic_ns) < length(NEW.observed_monotonic_ns)
            OR (length(failure.observed_monotonic_ns) = length(NEW.observed_monotonic_ns)
                AND failure.observed_monotonic_ns <= NEW.observed_monotonic_ns)
          )
      ))
    )
    AND NOT EXISTS (
      SELECT 1 FROM sector14_slot_admission_clock_receipts AS newer_clock
      WHERE length(newer_clock.sequence) > length(NEW.latest_sequence)
         OR (length(newer_clock.sequence) = length(NEW.latest_sequence) AND newer_clock.sequence > NEW.latest_sequence)
    )
    AND EXISTS (
      SELECT 1 FROM json_each(binding.binding_json, '$.aen.root_endpoints') AS endpoint
      WHERE json_extract(endpoint.value, '$.root_id') = 'MINI/G0'
        AND json_extract(endpoint.value, '$.receipt_verification_algorithm') = 'ED25519'
        AND json_extract(endpoint.value, '$.receipt_verification_public_key_fingerprint_sha256') = json_extract(NEW.receipt_json, '$.signer.public_key_fingerprint_sha256')
    )
)
OR NOT EXISTS (
  SELECT 1 FROM ledger_events AS event
  WHERE event.event_id = NEW.ledger_event_id
    AND event.event_hash = NEW.ledger_event_hash
    AND event.actor = 'MINI/G0'
    AND event.event_type = 'SECTOR14_CURRENT_LIVE_SNAPSHOT_ADMITTED'
    AND event.subject_type = 'SECTOR14_CURRENT_LIVE_STATE_SNAPSHOT'
    AND event.subject_id = NEW.receipt_digest
    AND event.payload_digest = NEW.receipt_digest
)
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_CURRENT_LIVE_SNAPSHOT_MUST_BE_ATOMIC_LATEST_STATE');
END;

-- Replace the pre-union snapshot trigger above.  The former version assumed
-- every latest local state was an aggregate and therefore let an older green
-- aggregate mask a later admitted RED/gap.  This guard selects one exact
-- source row across all four mutually exclusive source kinds.
DROP TRIGGER IF EXISTS sector14_current_live_snapshot_exact_latest;
CREATE TRIGGER sector14_current_live_snapshot_exact_latest
BEFORE INSERT ON sector14_current_live_state_snapshot_receipts
WHEN (SELECT count(*) FROM json_each(NEW.receipt_json)) <> 4
OR json_extract(NEW.receipt_json, '$.schema') IS NOT 'agng.sector14.current-live-state-snapshot-receipt.v1'
OR (SELECT count(*) FROM json_each(json_extract(NEW.receipt_json, '$.payload'))) <> 30
OR json_extract(NEW.receipt_json, '$.payload.protocol') IS NOT 'AGNG-SECTOR14-CURRENT-LIVE-SNAPSHOT/1.0'
OR json_extract(NEW.receipt_json, '$.payload.state') IS NOT 'CURRENT_STATE_SNAPSHOT_AUTHENTICATED'
OR json_extract(NEW.receipt_json, '$.payload.binding_id') IS NOT NEW.binding_id
OR json_extract(NEW.receipt_json, '$.payload.host_binding_digest') IS NOT NEW.host_binding_digest
OR json_extract(NEW.receipt_json, '$.payload.runtime_binding_digest') IS NOT NEW.runtime_binding_digest
OR json_extract(NEW.receipt_json, '$.payload.policy_digest') IS NOT NEW.policy_digest
OR json_extract(NEW.receipt_json, '$.payload.protocol_mode') IS NOT 'SECTOR14_ENFORCED'
OR json_extract(NEW.receipt_json, '$.payload.runtime_convergence_state') IS NOT NEW.runtime_convergence_state
OR json_extract(NEW.receipt_json, '$.payload.latest_slot_id') IS NOT NEW.latest_slot_id
OR json_extract(NEW.receipt_json, '$.payload.latest_sequence') IS NOT NEW.latest_sequence
OR (SELECT count(*) FROM json_each(json_extract(NEW.receipt_json, '$.payload.latest_root_sequences'))) <> 3
OR json_extract(NEW.receipt_json, '$.payload.latest_root_sequences.A0') IS NOT NEW.a0_sequence
OR json_extract(NEW.receipt_json, '$.payload.latest_root_sequences.C0') IS NOT NEW.c0_sequence
OR json_extract(NEW.receipt_json, '$.payload.latest_root_sequences.G0') IS NOT NEW.g0_sequence
OR json_extract(NEW.receipt_json, '$.payload.latest_local_source_kind') IS NOT NEW.latest_local_source_kind
OR json_extract(NEW.receipt_json, '$.payload.latest_local_source_digest') IS NOT NEW.latest_local_source_digest
OR json_extract(NEW.receipt_json, '$.payload.latest_local_source_event_sequence') IS NOT NEW.latest_local_source_event_sequence
OR json_extract(NEW.receipt_json, '$.payload.latest_local_source_event_digest') IS NOT NEW.latest_local_source_event_digest
OR json_extract(NEW.receipt_json, '$.payload.latest_local_state') IS NOT NEW.latest_local_state
OR json_extract(NEW.receipt_json, '$.payload.historical_finalized_aggregate_digest') IS NOT NEW.historical_finalized_aggregate_digest
OR json_extract(NEW.receipt_json, '$.payload.historical_finality_validation_admission_digest') IS NOT NEW.historical_finality_validation_admission_digest
OR json_extract(NEW.receipt_json, '$.payload.runtime_health_observation_digest') IS NOT NEW.runtime_health_observation_digest
OR json_extract(NEW.receipt_json, '$.payload.runtime_health_state') IS NOT NEW.runtime_health_state
OR json_extract(NEW.receipt_json, '$.payload.final_activation_validation_receipt_digest') IS NOT NEW.final_activation_validation_receipt_digest
OR json_extract(NEW.receipt_json, '$.payload.final_activation_record_digest') IS NOT NEW.final_activation_record_digest
OR json_extract(NEW.receipt_json, '$.payload.final_activation_registration_receipt_digest') IS NOT NEW.final_activation_registration_receipt_digest
OR json_extract(NEW.receipt_json, '$.payload.historical_final_activation_state') IS NOT 'FINAL_ACTIVATION_REGISTERED'
OR json_extract(NEW.receipt_json, '$.payload.no_newer_slot_or_failure') IS NOT NEW.no_newer_slot_or_failure
OR json_extract(NEW.receipt_json, '$.payload.current_aen_event_head_sequence') IS NOT NEW.current_aen_event_head_sequence
OR json_extract(NEW.receipt_json, '$.payload.current_aen_event_head_digest') IS NOT NEW.current_aen_event_head_digest
OR json_extract(NEW.receipt_json, '$.payload.observed_boot_session_id') IS NOT NEW.observed_boot_session_id
OR json_extract(NEW.receipt_json, '$.payload.observed_monotonic_ns') IS NOT NEW.observed_monotonic_ns
OR json_extract(NEW.receipt_json, '$.payload.observed_utc') IS NOT NEW.observed_utc
OR (SELECT count(*) FROM json_each(json_extract(NEW.receipt_json, '$.signer'))) <> 3
OR json_extract(NEW.receipt_json, '$.signer.algorithm') IS NOT 'ED25519'
OR json_type(NEW.receipt_json, '$.signer.public_key_pem_base64') IS NOT 'text'
OR json_type(NEW.receipt_json, '$.signer.public_key_fingerprint_sha256') IS NOT 'text'
OR (SELECT count(*) FROM json_each(json_extract(NEW.receipt_json, '$.signature'))) <> 4
OR json_extract(NEW.receipt_json, '$.signature.state') IS NOT 'SIGNED'
OR json_extract(NEW.receipt_json, '$.signature.canonicalization') IS NOT 'AGNG_SORTED_JSON_UTF8_LF_V1'
OR json_type(NEW.receipt_json, '$.signature.signed_payload_digest') IS NOT 'text'
OR json_type(NEW.receipt_json, '$.signature.value_base64') IS NOT 'text'
OR NEW.a0_sequence <> NEW.latest_sequence OR NEW.c0_sequence <> NEW.latest_sequence OR NEW.g0_sequence <> NEW.latest_sequence
OR length(NEW.observed_monotonic_ns) > 19
OR (length(NEW.observed_monotonic_ns) = 19 AND NEW.observed_monotonic_ns > '9223372036854775807')
OR NOT EXISTS (
  SELECT 1
  FROM sector14_protocol_control AS control
  JOIN sector14_host_bindings AS binding ON binding.binding_id = NEW.binding_id
  JOIN sector14_current_live_local_sources AS source ON source.binding_id = binding.binding_id
  JOIN sector14_runtime_health_observations AS health ON health.observation_digest = NEW.runtime_health_observation_digest
  JOIN sector14_runtime_state AS a0_runtime ON a0_runtime.root_id = 'A0'
  JOIN sector14_runtime_state AS c0_runtime ON c0_runtime.root_id = 'C0'
  JOIN sector14_runtime_state AS g0_runtime ON g0_runtime.root_id = 'G0'
  JOIN sector14_finality_validation_admissions AS historical_finality
    ON historical_finality.validation_admission_digest = NEW.historical_finality_validation_admission_digest
  JOIN sector14_public_commitments AS historical_commitment
    ON historical_commitment.commitment_digest = historical_finality.commitment_digest
  JOIN sector14_aggregate_admissions AS historical_aggregate
    ON historical_aggregate.aggregate_admission_digest = historical_commitment.subject_digest
  JOIN ledger_events AS snapshot_event ON snapshot_event.event_id = NEW.ledger_event_id
  JOIN sector14_final_activation_validation_receipts AS activation
    ON activation.validation_receipt_digest = NEW.final_activation_validation_receipt_digest
  JOIN sector14_final_activation_records AS activation_record
    ON activation_record.validation_receipt_digest = activation.validation_receipt_digest
  WHERE control.singleton_id = 1 AND control.mode = 'ENFORCED'
    AND binding.state = 'CURRENT' AND binding.binding_digest = NEW.host_binding_digest
    AND binding.runtime_binding_digest = NEW.runtime_binding_digest AND binding.policy_digest = NEW.policy_digest
    AND control.runtime_convergence_state = NEW.runtime_convergence_state
    AND a0_runtime.binding_id = binding.binding_id AND c0_runtime.binding_id = binding.binding_id AND g0_runtime.binding_id = binding.binding_id
    -- A historic GREEN aggregate cannot mask a root that has since advanced
    -- to a red/degraded runtime row.  Persisted RED must select the newer
    -- admitted non-green/gap source instead of replaying this aggregate.
    AND (source.source_kind <> 'GREEN_AGGREGATE' OR (
      a0_runtime.local_state = 'LOCAL_HW_GREEN'
      AND c0_runtime.local_state = 'LOCAL_HW_GREEN'
      AND g0_runtime.local_state = 'LOCAL_HW_GREEN'
    ))
    AND source.source_kind = NEW.latest_local_source_kind
    AND source.source_digest = NEW.latest_local_source_digest
    AND source.source_event_sequence = NEW.latest_local_source_event_sequence
    AND source.source_event_digest = NEW.latest_local_source_event_digest
    AND source.local_state = NEW.latest_local_state
    AND source.slot_id = NEW.latest_slot_id AND source.sequence = NEW.latest_sequence
    AND source.a0_sequence = NEW.a0_sequence AND source.c0_sequence = NEW.c0_sequence AND source.g0_sequence = NEW.g0_sequence
    -- The signed snapshot may not invent a different AEN head while reusing
    -- an otherwise valid local source.  The selected clock/gap source is the
    -- authoritative AEN lineage for this observation.
    AND source.aen_event_head_sequence = NEW.current_aen_event_head_sequence
    AND source.aen_event_head_digest = NEW.current_aen_event_head_digest
    AND a0_runtime.last_sequence = source.a0_sequence
    AND c0_runtime.last_sequence = source.c0_sequence
    AND g0_runtime.last_sequence = source.g0_sequence
    AND a0_runtime.last_slot_id = source.slot_id
    AND c0_runtime.last_slot_id = source.slot_id
    AND g0_runtime.last_slot_id = source.slot_id
    AND a0_runtime.boot_session_id = source.boot_session_id
    AND c0_runtime.boot_session_id = source.boot_session_id
    AND g0_runtime.boot_session_id = source.boot_session_id
    AND a0_runtime.aen_event_head_sequence = source.aen_event_head_sequence
    AND c0_runtime.aen_event_head_sequence = source.aen_event_head_sequence
    AND g0_runtime.aen_event_head_sequence = source.aen_event_head_sequence
    AND a0_runtime.aen_event_head_digest = source.aen_event_head_digest
    AND c0_runtime.aen_event_head_digest = source.aen_event_head_digest
    AND g0_runtime.aen_event_head_digest = source.aen_event_head_digest
    AND (
      (
        source.source_kind = 'GREEN_AGGREGATE'
        AND EXISTS (
          SELECT 1
          FROM sector14_aggregate_admissions AS selected_aggregate
          WHERE selected_aggregate.aggregate_admission_digest = source.source_digest
            AND a0_runtime.last_continuity_kind = 'ADMITTED_ATTESTATION'
            AND c0_runtime.last_continuity_kind = 'ADMITTED_ATTESTATION'
            AND g0_runtime.last_continuity_kind = 'ADMITTED_ATTESTATION'
            AND a0_runtime.last_attestation_digest = selected_aggregate.a0_attestation_digest
            AND c0_runtime.last_attestation_digest = selected_aggregate.c0_attestation_digest
            AND g0_runtime.last_attestation_digest = selected_aggregate.g0_attestation_digest
        )
      )
      OR (
        source.source_kind IN ('ADMITTED_GREEN_TRIAD_BLOCKED', 'ADMITTED_NON_GREEN_TRIAD')
        AND EXISTS (
          SELECT 1
          FROM sector14_slot_admission_clock_receipts AS selected_clock
          WHERE selected_clock.receipt_digest = source.source_digest
            AND a0_runtime.last_continuity_kind = 'ADMITTED_ATTESTATION'
            AND c0_runtime.last_continuity_kind = 'ADMITTED_ATTESTATION'
            AND g0_runtime.last_continuity_kind = 'ADMITTED_ATTESTATION'
            AND a0_runtime.last_attestation_digest = selected_clock.a0_attestation_digest
            AND c0_runtime.last_attestation_digest = selected_clock.c0_attestation_digest
            AND g0_runtime.last_attestation_digest = selected_clock.g0_attestation_digest
        )
      )
      OR (
        source.source_kind = 'AGGREGATE_GAP'
        AND EXISTS (
          SELECT 1
          FROM sector14_aggregate_gap_receipts AS selected_gap
          WHERE selected_gap.receipt_digest = source.source_digest
            AND a0_runtime.last_continuity_kind = 'ROOT_GAP'
            AND c0_runtime.last_continuity_kind = 'ROOT_GAP'
            AND g0_runtime.last_continuity_kind = 'ROOT_GAP'
            AND a0_runtime.last_attestation_digest = selected_gap.a0_gap_receipt_digest
            AND c0_runtime.last_attestation_digest = selected_gap.c0_gap_receipt_digest
            AND g0_runtime.last_attestation_digest = selected_gap.g0_gap_receipt_digest
        )
      )
    )
    AND julianday(source.observed_utc) <= julianday(NEW.observed_utc)
    AND (source.boot_session_id <> NEW.observed_boot_session_id OR CAST(source.observed_monotonic_ns AS INTEGER) <= CAST(NEW.observed_monotonic_ns AS INTEGER))
    AND NOT EXISTS (
      SELECT 1 FROM sector14_current_live_local_sources AS later
      WHERE later.binding_id = source.binding_id AND later.source_event_ordinal > source.source_event_ordinal
    )
    AND health.binding_id = binding.binding_id AND health.host_binding_digest = binding.binding_digest
    AND health.runtime_binding_digest = binding.runtime_binding_digest
    AND health.cutover_preparation_digest = control.prepared_cutover_digest
    -- A prior-boot or stale health row is evidence of uncertainty only.  It
    -- must never be normalized into present-boot convergence (or drift).
    AND (
      (NEW.runtime_health_state = 'CONVERGED' AND health.state = 'RECOVERED'
       AND health.observed_boot_session_id = NEW.observed_boot_session_id
       AND julianday(health.observed_utc) <= julianday(NEW.observed_utc)
       AND CAST(health.observed_monotonic_ns AS INTEGER) <= CAST(NEW.observed_monotonic_ns AS INTEGER)
       AND CAST(NEW.observed_monotonic_ns AS INTEGER) - CAST(health.observed_monotonic_ns AS INTEGER) <= 300000000000)
      OR (NEW.runtime_health_state = 'DRIFTED' AND health.state = 'DRIFTED'
          AND health.observed_boot_session_id = NEW.observed_boot_session_id
          AND julianday(health.observed_utc) <= julianday(NEW.observed_utc)
          AND CAST(health.observed_monotonic_ns AS INTEGER) <= CAST(NEW.observed_monotonic_ns AS INTEGER)
          AND CAST(NEW.observed_monotonic_ns AS INTEGER) - CAST(health.observed_monotonic_ns AS INTEGER) <= 300000000000)
      OR (NEW.runtime_health_state = 'UNKNOWN' AND (
          health.observed_boot_session_id <> NEW.observed_boot_session_id
          OR julianday(health.observed_utc) > julianday(NEW.observed_utc)
          OR CAST(health.observed_monotonic_ns AS INTEGER) > CAST(NEW.observed_monotonic_ns AS INTEGER)
          OR CAST(NEW.observed_monotonic_ns AS INTEGER) - CAST(health.observed_monotonic_ns AS INTEGER) > 300000000000
      ))
    )
    AND NOT EXISTS (
      SELECT 1 FROM sector14_runtime_health_observations AS later_health
      WHERE later_health.binding_id = health.binding_id
        AND CAST(later_health.health_sequence AS INTEGER) > CAST(health.health_sequence AS INTEGER)
    )
    AND historical_finality.finalized_aggregate_digest = NEW.historical_finalized_aggregate_digest
    AND historical_commitment.commitment_kind = 'AGGREGATE'
    AND historical_commitment.slot_id = historical_aggregate.slot_id
    AND historical_aggregate.binding_id = binding.binding_id
    AND NOT EXISTS (
      SELECT 1 FROM sector14_finality_validation_admissions AS later_validation
      JOIN ledger_events AS later_validation_event ON later_validation_event.event_id = later_validation.ledger_event_id
      JOIN ledger_events AS historical_validation_event ON historical_validation_event.event_id = historical_finality.ledger_event_id
      JOIN sector14_public_commitments AS later_commitment
        ON later_commitment.commitment_digest = later_validation.commitment_digest
      JOIN sector14_aggregate_admissions AS later_aggregate
        ON later_aggregate.aggregate_admission_digest = later_commitment.subject_digest
      WHERE later_validation_event.seq > historical_validation_event.seq
        AND later_aggregate.binding_id = binding.binding_id
    )
    -- "no newer" is a freshness fact about the selected source, not a
    -- disguised green flag.  A newest admitted RED source can truthfully have
    -- no later source/failure and must remain durable RED for its own reason.
    -- The view's maximal event selector proves the source half; this exact
    -- iff supplies the otherwise-unrepresented local-failure half.
    AND (
      NEW.no_newer_slot_or_failure = 1
    ) = NOT EXISTS (
      SELECT 1
      FROM sector14_local_failure_observations AS failure
      JOIN ledger_events AS failure_event ON failure_event.event_id = failure.ledger_event_id
      WHERE failure.binding_id = binding.binding_id
        AND failure_event.event_hash = failure.ledger_event_hash
        AND failure_event.seq > CAST(source.source_event_sequence AS INTEGER)
        AND failure_event.seq < snapshot_event.seq
    )
    AND EXISTS (
      SELECT 1 FROM json_each(binding.binding_json, '$.aen.root_endpoints') AS endpoint
      WHERE json_extract(endpoint.value, '$.root_id') = 'MINI/G0'
        AND json_extract(endpoint.value, '$.receipt_verification_algorithm') = 'ED25519'
        AND json_extract(endpoint.value, '$.receipt_verification_public_key_fingerprint_sha256') = json_extract(NEW.receipt_json, '$.signer.public_key_fingerprint_sha256')
    )
    AND activation.binding_id = binding.binding_id
    AND activation.state = 'FINAL_ACTIVATION_VALIDATED_READY_FOR_DISTINCT_G0_REGISTRATION'
    -- Validation is only preparatory.  CURRENT_LIVE requires the distinct,
    -- durable MINI/G0 registration record and its exact binding, otherwise a
    -- ready-for-registration receipt could be replayed as a live terminal.
    AND activation_record.terminal = 'LIVE_SECTOR14_LOCAL_TEE'
    AND activation_record.binding_id = binding.binding_id
    AND activation_record.final_activation_digest = activation.final_activation_digest
    AND activation_record.final_activation_digest = NEW.final_activation_record_digest
    AND activation_record.registration_receipt_digest = NEW.final_activation_registration_receipt_digest
)
OR NOT EXISTS (
  SELECT 1 FROM ledger_events AS event
  WHERE event.event_id = NEW.ledger_event_id AND event.event_hash = NEW.ledger_event_hash
    AND event.actor = 'MINI/G0' AND event.event_type = 'SECTOR14_CURRENT_LIVE_SNAPSHOT_ADMITTED'
    AND event.subject_type = 'SECTOR14_CURRENT_LIVE_STATE_SNAPSHOT' AND event.subject_id = NEW.receipt_digest
    AND event.payload_digest = NEW.receipt_digest
    AND event.seq = (SELECT max(head.seq) FROM ledger_events AS head)
)
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_CURRENT_LIVE_SNAPSHOT_MUST_BE_ATOMIC_LATEST_SOURCE');
END;

CREATE TRIGGER IF NOT EXISTS sector14_current_live_snapshots_no_update
BEFORE UPDATE ON sector14_current_live_state_snapshot_receipts BEGIN
  SELECT RAISE(ABORT, 'sector14_current_live_state_snapshot_receipts is append-only');
END;
CREATE TRIGGER IF NOT EXISTS sector14_current_live_snapshots_no_delete
BEFORE DELETE ON sector14_current_live_state_snapshot_receipts BEGIN
  SELECT RAISE(ABORT, 'sector14_current_live_state_snapshot_receipts is append-only');
END;

-- The decision is a computed, append-only observation rather than a new
-- authority signature. A GREEN row must join the exact atomic snapshot, a
-- CURRENT_LIVE_QUERY authorization sampled at the identical native clock
-- observation, the latest on-time slot/finality receipts, and the historical
-- validated final activation. RED observations remain persistable after an
-- expiry/revocation so failure truth is never suppressed by an authority gate.
CREATE TABLE IF NOT EXISTS sector14_current_live_decisions (
  decision_digest TEXT PRIMARY KEY CHECK (length(decision_digest) = 64 AND decision_digest NOT GLOB '*[^0-9a-f]*'),
  snapshot_receipt_digest TEXT NOT NULL REFERENCES sector14_current_live_state_snapshot_receipts(receipt_digest),
  authorization_status_receipt_digest TEXT NOT NULL REFERENCES sector14_authorization_status_receipts(receipt_digest),
  slot_admission_clock_receipt_digest TEXT REFERENCES sector14_slot_admission_clock_receipts(receipt_digest),
  finality_timing_receipt_digest TEXT REFERENCES sector14_finality_timing_receipts(receipt_digest),
  final_activation_validation_receipt_digest TEXT NOT NULL REFERENCES sector14_final_activation_validation_receipts(validation_receipt_digest),
  final_activation_record_digest TEXT NOT NULL REFERENCES sector14_final_activation_records(final_activation_digest),
  final_activation_registration_receipt_digest TEXT NOT NULL REFERENCES sector14_final_activation_records(registration_receipt_digest),
  binding_id TEXT NOT NULL REFERENCES sector14_host_bindings(binding_id),
  host_binding_digest TEXT NOT NULL CHECK (length(host_binding_digest) = 64),
  runtime_binding_digest TEXT NOT NULL CHECK (length(runtime_binding_digest) = 64),
  policy_digest TEXT NOT NULL CHECK (length(policy_digest) = 64),
  observed_boot_session_id TEXT NOT NULL,
  observed_monotonic_ns TEXT NOT NULL,
  observed_utc TEXT NOT NULL,
  latest_slot_id TEXT NOT NULL,
  latest_sequence TEXT NOT NULL,
  latest_local_source_kind TEXT NOT NULL CHECK (latest_local_source_kind IN ('GREEN_AGGREGATE','ADMITTED_GREEN_TRIAD_BLOCKED','ADMITTED_NON_GREEN_TRIAD','AGGREGATE_GAP')),
  latest_local_source_digest TEXT NOT NULL CHECK (length(latest_local_source_digest) = 64),
  latest_local_source_event_sequence TEXT NOT NULL,
  latest_local_source_event_digest TEXT NOT NULL CHECK (length(latest_local_source_event_digest) = 64),
  latest_local_state TEXT NOT NULL CHECK (latest_local_state IN ('LOCAL_TRIAD_GREEN_PUBLICATION_ELIGIBLE','LOCAL_TRIAD_GREEN_PREDECESSOR_FINALITY_BLOCKED','LOCAL_TRIAD_ADMITTED_NOT_PUBLIC','LOCAL_TRIAD_RED_GAP')),
  historical_finalized_aggregate_digest TEXT NOT NULL CHECK (length(historical_finalized_aggregate_digest) = 64),
  historical_finality_validation_admission_digest TEXT NOT NULL REFERENCES sector14_finality_validation_admissions(validation_admission_digest),
  next_deadline_monotonic_ns TEXT,
  allowed_lateness_ns TEXT CHECK (allowed_lateness_ns = '120000000000'),
  freshness_expires_monotonic_ns TEXT,
  result TEXT NOT NULL CHECK (result IN ('CURRENT_LIVE_GREEN', 'CURRENT_LIVE_RED')),
  reasons_json TEXT NOT NULL CHECK (json_valid(reasons_json) AND json_type(reasons_json) = 'array'),
  decision_json TEXT NOT NULL CHECK (json_valid(decision_json)),
  ledger_event_id TEXT NOT NULL REFERENCES ledger_events(event_id),
  ledger_event_hash TEXT NOT NULL CHECK (length(ledger_event_hash) = 64),
  created_at TEXT NOT NULL,
  UNIQUE (snapshot_receipt_digest, authorization_status_receipt_digest)
);

CREATE TRIGGER IF NOT EXISTS sector14_current_live_decision_exact
BEFORE INSERT ON sector14_current_live_decisions
WHEN (SELECT count(*) FROM json_each(NEW.decision_json)) <> 24
OR json_extract(NEW.decision_json, '$.schema') IS NOT 'agng.sector14.current-live-decision.v1'
OR json_extract(NEW.decision_json, '$.assurance_profile') IS NOT 'HOST_ASSISTED_HARDWARE_BACKED_ATTESTATION_NOT_CONFIDENTIAL_TEE'
OR json_extract(NEW.decision_json, '$.binding_id') IS NOT NEW.binding_id
OR json_extract(NEW.decision_json, '$.host_binding_digest') IS NOT NEW.host_binding_digest
OR json_extract(NEW.decision_json, '$.runtime_binding_digest') IS NOT NEW.runtime_binding_digest
OR json_extract(NEW.decision_json, '$.policy_digest') IS NOT NEW.policy_digest
OR json_extract(NEW.decision_json, '$.observed_boot_session_id') IS NOT NEW.observed_boot_session_id
OR json_extract(NEW.decision_json, '$.observed_monotonic_ns') IS NOT NEW.observed_monotonic_ns
OR json_extract(NEW.decision_json, '$.observed_utc') IS NOT NEW.observed_utc
OR json_extract(NEW.decision_json, '$.latest_slot_id') IS NOT NEW.latest_slot_id
OR json_extract(NEW.decision_json, '$.latest_sequence') IS NOT NEW.latest_sequence
OR json_extract(NEW.decision_json, '$.latest_triad_digest') IS NOT NEW.latest_triad_digest
OR json_extract(NEW.decision_json, '$.finalized_aggregate_digest') IS NOT NEW.finalized_aggregate_digest
OR json_extract(NEW.decision_json, '$.authorization_status_receipt_digest') IS NOT NEW.authorization_status_receipt_digest
OR json_extract(NEW.decision_json, '$.current_state_snapshot_receipt_digest') IS NOT NEW.snapshot_receipt_digest
OR json_extract(NEW.decision_json, '$.final_activation_validation_receipt_digest') IS NOT NEW.final_activation_validation_receipt_digest
OR json_extract(NEW.decision_json, '$.slot_admission_clock_receipt_digest') IS NOT NEW.slot_admission_clock_receipt_digest
OR json_extract(NEW.decision_json, '$.finality_timing_receipt_digest') IS NOT NEW.finality_timing_receipt_digest
OR json_extract(NEW.decision_json, '$.next_deadline_monotonic_ns') IS NOT NEW.next_deadline_monotonic_ns
OR json_extract(NEW.decision_json, '$.allowed_lateness_ns') IS NOT NEW.allowed_lateness_ns
OR json_extract(NEW.decision_json, '$.freshness_expires_monotonic_ns') IS NOT NEW.freshness_expires_monotonic_ns
OR json_extract(NEW.decision_json, '$.result') IS NOT NEW.result
OR json_type(NEW.decision_json, '$.reasons') IS NOT 'array'
OR json_extract(NEW.decision_json, '$.reasons') IS NOT json(NEW.reasons_json)
OR json_extract(NEW.decision_json, '$.decision_digest') IS NOT NEW.decision_digest
OR length(NEW.observed_monotonic_ns) > 19
OR length(NEW.next_deadline_monotonic_ns) > 19
OR length(NEW.freshness_expires_monotonic_ns) > 19
OR CAST(NEW.freshness_expires_monotonic_ns AS INTEGER) <> CAST(NEW.next_deadline_monotonic_ns AS INTEGER) + 120000000000
OR (NEW.result = 'CURRENT_LIVE_GREEN' AND json_array_length(NEW.reasons_json) <> 0)
OR (NEW.result = 'CURRENT_LIVE_RED' AND json_array_length(NEW.reasons_json) = 0)
OR (
  NEW.result = 'CURRENT_LIVE_GREEN'
  AND NOT EXISTS (
    SELECT 1
    FROM sector14_current_live_state_snapshot_receipts AS snapshot
    JOIN sector14_authorization_status_receipts AS authority
      ON authority.receipt_digest = NEW.authorization_status_receipt_digest
    JOIN sector14_authorization_state_events AS activation_state
      ON activation_state.state_event_digest = authority.activation_state_event_digest
    JOIN sector14_authorization_state_events AS standing_state
      ON standing_state.state_event_digest = authority.standing_state_event_digest
    JOIN owner_authorizations AS activation
      ON activation.authorization_id = authority.activation_authorization_id
    JOIN owner_authorizations AS standing
      ON standing.authorization_id = authority.standing_authorization_id
    JOIN sector14_slot_admission_clock_receipts AS clock
      ON clock.receipt_digest = NEW.slot_admission_clock_receipt_digest
    JOIN sector14_finality_timing_receipts AS timing
      ON timing.receipt_digest = NEW.finality_timing_receipt_digest
    JOIN sector14_finality_validation_admissions AS finality_validation
      ON finality_validation.finality_receipt_digest = timing.finality_receipt_digest
    JOIN sector14_final_activation_validation_receipts AS final_activation
      ON final_activation.validation_receipt_digest = NEW.final_activation_validation_receipt_digest
    JOIN sector14_host_bindings AS binding ON binding.binding_id = NEW.binding_id
    JOIN sector14_protocol_control AS control ON control.singleton_id = 1
    WHERE snapshot.receipt_digest = NEW.snapshot_receipt_digest
      AND snapshot.binding_id = NEW.binding_id
      AND snapshot.host_binding_digest = NEW.host_binding_digest
      AND snapshot.runtime_binding_digest = NEW.runtime_binding_digest
      AND snapshot.policy_digest = NEW.policy_digest
      AND snapshot.observed_boot_session_id = NEW.observed_boot_session_id
      AND snapshot.observed_monotonic_ns = NEW.observed_monotonic_ns
      AND snapshot.observed_utc = NEW.observed_utc
      AND snapshot.latest_slot_id = NEW.latest_slot_id
      AND snapshot.latest_sequence = NEW.latest_sequence
      AND snapshot.latest_triad_digest = NEW.latest_triad_digest
      AND snapshot.finalized_aggregate_digest = NEW.finalized_aggregate_digest
      AND snapshot.final_activation_validation_receipt_digest = NEW.final_activation_validation_receipt_digest
      AND authority.purpose = 'CURRENT_LIVE_QUERY'
      AND authority.effect_subject_type = 'CURRENT_LIVE_STATE_SNAPSHOT'
      AND authority.effect_subject_digest = NEW.snapshot_receipt_digest
      AND authority.binding_id = NEW.binding_id
      AND authority.host_binding_digest = NEW.host_binding_digest
      AND authority.runtime_binding_digest = NEW.runtime_binding_digest
      AND authority.policy_digest = NEW.policy_digest
      AND authority.checked_boot_session_id = NEW.observed_boot_session_id
      AND authority.checked_monotonic_ns = NEW.observed_monotonic_ns
      AND authority.checked_at_utc = NEW.observed_utc
      AND authority.current_aen_event_head_sequence = snapshot.current_aen_event_head_sequence
      AND authority.current_aen_event_head_digest = snapshot.current_aen_event_head_digest
      AND activation.expires_at IS NOT NULL AND julianday(activation.expires_at) > julianday(NEW.observed_utc)
      AND standing.expires_at IS NOT NULL AND julianday(standing.expires_at) > julianday(NEW.observed_utc)
      AND activation_state.authorization_state = 'ACTIVE' AND activation_state.revocation_directive_digest IS NULL
      AND standing_state.authorization_state = 'ACTIVE' AND standing_state.revocation_directive_digest IS NULL
      AND NOT EXISTS (SELECT 1 FROM sector14_authorization_state_events AS later WHERE later.previous_state_event_digest = activation_state.state_event_digest)
      AND NOT EXISTS (SELECT 1 FROM sector14_authorization_state_events AS later WHERE later.previous_state_event_digest = standing_state.state_event_digest)
      AND clock.slot_id = NEW.latest_slot_id AND clock.sequence = NEW.latest_sequence
      AND clock.local_triad_digest = NEW.latest_triad_digest AND clock.result = 'ON_TIME'
      AND clock.receipt_digest = NEW.slot_admission_clock_receipt_digest
      AND clock.boot_session_id = NEW.observed_boot_session_id
      AND clock.next_deadline_monotonic_ns = NEW.next_deadline_monotonic_ns
      AND clock.allowed_lateness_ns = NEW.allowed_lateness_ns
      AND CAST(NEW.observed_monotonic_ns AS INTEGER) <= CAST(NEW.freshness_expires_monotonic_ns AS INTEGER)
      AND timing.slot_id = NEW.latest_slot_id AND timing.sequence = NEW.latest_sequence
      AND timing.slot_admission_clock_receipt_digest = clock.receipt_digest
      AND timing.result = 'ON_TIME'
      AND finality_validation.finalized_aggregate_digest = NEW.finalized_aggregate_digest
      AND final_activation.validation_receipt_digest = snapshot.final_activation_validation_receipt_digest
      AND final_activation.state = 'FINAL_ACTIVATION_VALIDATED_READY_FOR_DISTINCT_G0_REGISTRATION'
      AND binding.state = 'CURRENT'
      AND binding.binding_digest = NEW.host_binding_digest
      AND binding.runtime_binding_digest = NEW.runtime_binding_digest
      AND binding.policy_digest = NEW.policy_digest
      AND control.mode = 'ENFORCED' AND control.runtime_convergence_state = 'CONVERGED'
  )
)
OR NOT EXISTS (
  SELECT 1 FROM ledger_events AS event
  WHERE event.event_id = NEW.ledger_event_id
    AND event.event_hash = NEW.ledger_event_hash
    AND event.actor = 'MINI/G0'
    AND event.event_type = 'SECTOR14_CURRENT_LIVE_EVALUATED'
    AND event.subject_type = 'SECTOR14_CURRENT_LIVE_DECISION'
    AND event.subject_id = NEW.decision_digest
    AND event.payload_digest = NEW.decision_digest
)
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_CURRENT_LIVE_DECISION_REQUIRES_ATOMIC_CURRENT_EVIDENCE');
END;

CREATE TRIGGER IF NOT EXISTS sector14_current_live_decisions_no_update
BEFORE UPDATE ON sector14_current_live_decisions BEGIN
  SELECT RAISE(ABORT, 'sector14_current_live_decisions is append-only');
END;
CREATE TRIGGER IF NOT EXISTS sector14_current_live_decisions_no_delete
BEFORE DELETE ON sector14_current_live_decisions BEGIN
  SELECT RAISE(ABORT, 'sector14_current_live_decisions is append-only');
END;

-- A computed decision is not durable canonical state until the measured G0
-- writer compare-and-swaps the exact latest signed snapshot and admits the
-- decision event in the same BEGIN IMMEDIATE transaction.  RED decisions for
-- expected authorization-health failures deliberately accept a signed
-- AUTHORIZATIONS_INACTIVE current-query receipt; malformed or cross-bound
-- evidence remains inadmissible.
CREATE TABLE IF NOT EXISTS sector14_current_live_decision_admission_receipts (
  receipt_digest TEXT PRIMARY KEY CHECK (length(receipt_digest) = 64 AND receipt_digest NOT GLOB '*[^0-9a-f]*'),
  decision_digest TEXT NOT NULL UNIQUE REFERENCES sector14_current_live_decisions(decision_digest),
  decision_result TEXT NOT NULL CHECK (decision_result IN ('CURRENT_LIVE_GREEN', 'CURRENT_LIVE_RED')),
  snapshot_receipt_digest TEXT NOT NULL REFERENCES sector14_current_live_state_snapshot_receipts(receipt_digest),
  authorization_status_receipt_digest TEXT NOT NULL REFERENCES sector14_authorization_status_receipts(receipt_digest),
  authorization_disposition TEXT NOT NULL CHECK (authorization_disposition IN ('ACTIVE_CURRENT_QUERY', 'NON_AUTHORIZING_HEALTH_FAILURE')),
  ledger_event_id TEXT NOT NULL UNIQUE REFERENCES ledger_events(event_id),
  ledger_event_hash TEXT NOT NULL UNIQUE CHECK (length(ledger_event_hash) = 64 AND ledger_event_hash NOT GLOB '*[^0-9a-f]*'),
  ledger_event_head_sequence TEXT NOT NULL CHECK (ledger_event_head_sequence GLOB '[0-9]*' AND ledger_event_head_sequence NOT GLOB '*[^0-9]*' AND ledger_event_head_sequence NOT GLOB '0*'),
  ledger_event_head_digest TEXT NOT NULL CHECK (length(ledger_event_head_digest) = 64 AND ledger_event_head_digest NOT GLOB '*[^0-9a-f]*'),
  g0_writer_binding_digest TEXT NOT NULL CHECK (length(g0_writer_binding_digest) = 64 AND g0_writer_binding_digest NOT GLOB '*[^0-9a-f]*'),
  transaction_mode TEXT NOT NULL CHECK (transaction_mode = 'BEGIN_IMMEDIATE'),
  latest_snapshot_cas TEXT NOT NULL CHECK (latest_snapshot_cas = 'EXACT_MATCH'),
  receipt_json TEXT NOT NULL CHECK (json_valid(receipt_json)),
  created_at TEXT NOT NULL
);

-- The decision carries a typed latest source and an independent historical
-- finality lineage.  Only GREEN_AGGREGATE may require current clock/finality;
-- RED is deliberately persistable for non-green/gap sources without inventing
-- a triad digest or a current publication.
DROP TRIGGER IF EXISTS sector14_current_live_decision_exact;
CREATE TRIGGER sector14_current_live_decision_exact
BEFORE INSERT ON sector14_current_live_decisions
WHEN (SELECT count(*) FROM json_each(NEW.decision_json)) <> 31
OR json_extract(NEW.decision_json, '$.schema') IS NOT 'agng.sector14.current-live-decision.v1'
OR json_extract(NEW.decision_json, '$.assurance_profile') IS NOT 'HOST_ASSISTED_HARDWARE_BACKED_ATTESTATION_NOT_CONFIDENTIAL_TEE'
OR json_extract(NEW.decision_json, '$.binding_id') IS NOT NEW.binding_id
OR json_extract(NEW.decision_json, '$.host_binding_digest') IS NOT NEW.host_binding_digest
OR json_extract(NEW.decision_json, '$.runtime_binding_digest') IS NOT NEW.runtime_binding_digest
OR json_extract(NEW.decision_json, '$.policy_digest') IS NOT NEW.policy_digest
OR json_extract(NEW.decision_json, '$.observed_boot_session_id') IS NOT NEW.observed_boot_session_id
OR json_extract(NEW.decision_json, '$.observed_monotonic_ns') IS NOT NEW.observed_monotonic_ns
OR json_extract(NEW.decision_json, '$.observed_utc') IS NOT NEW.observed_utc
OR json_extract(NEW.decision_json, '$.latest_slot_id') IS NOT NEW.latest_slot_id
OR json_extract(NEW.decision_json, '$.latest_sequence') IS NOT NEW.latest_sequence
OR json_extract(NEW.decision_json, '$.latest_local_source_kind') IS NOT NEW.latest_local_source_kind
OR json_extract(NEW.decision_json, '$.latest_local_source_digest') IS NOT NEW.latest_local_source_digest
OR json_extract(NEW.decision_json, '$.latest_local_source_event_sequence') IS NOT NEW.latest_local_source_event_sequence
OR json_extract(NEW.decision_json, '$.latest_local_source_event_digest') IS NOT NEW.latest_local_source_event_digest
OR json_extract(NEW.decision_json, '$.latest_local_state') IS NOT NEW.latest_local_state
OR json_extract(NEW.decision_json, '$.historical_finalized_aggregate_digest') IS NOT NEW.historical_finalized_aggregate_digest
OR json_extract(NEW.decision_json, '$.historical_finality_validation_admission_digest') IS NOT NEW.historical_finality_validation_admission_digest
OR json_extract(NEW.decision_json, '$.authorization_status_receipt_digest') IS NOT NEW.authorization_status_receipt_digest
OR json_extract(NEW.decision_json, '$.current_state_snapshot_receipt_digest') IS NOT NEW.snapshot_receipt_digest
OR json_extract(NEW.decision_json, '$.final_activation_validation_receipt_digest') IS NOT NEW.final_activation_validation_receipt_digest
OR json_extract(NEW.decision_json, '$.final_activation_record_digest') IS NOT NEW.final_activation_record_digest
OR json_extract(NEW.decision_json, '$.final_activation_registration_receipt_digest') IS NOT NEW.final_activation_registration_receipt_digest
OR json_extract(NEW.decision_json, '$.slot_admission_clock_receipt_digest') IS NOT NEW.slot_admission_clock_receipt_digest
OR json_extract(NEW.decision_json, '$.finality_timing_receipt_digest') IS NOT NEW.finality_timing_receipt_digest
OR json_extract(NEW.decision_json, '$.next_deadline_monotonic_ns') IS NOT NEW.next_deadline_monotonic_ns
OR json_extract(NEW.decision_json, '$.allowed_lateness_ns') IS NOT NEW.allowed_lateness_ns
OR json_extract(NEW.decision_json, '$.freshness_expires_monotonic_ns') IS NOT NEW.freshness_expires_monotonic_ns
OR json_extract(NEW.decision_json, '$.result') IS NOT NEW.result
OR json_type(NEW.decision_json, '$.reasons') IS NOT 'array'
OR json_extract(NEW.decision_json, '$.reasons') IS NOT json(NEW.reasons_json)
OR json_extract(NEW.decision_json, '$.decision_digest') IS NOT NEW.decision_digest
OR (NEW.result = 'CURRENT_LIVE_GREEN' AND json_array_length(NEW.reasons_json) <> 0)
OR (NEW.result = 'CURRENT_LIVE_RED' AND json_array_length(NEW.reasons_json) = 0)
OR EXISTS (SELECT 1 FROM json_each(NEW.reasons_json) WHERE type <> 'text')
OR (SELECT count(*) FROM json_each(NEW.reasons_json)) <> (SELECT count(DISTINCT value) FROM json_each(NEW.reasons_json))
OR EXISTS (
  SELECT 1 FROM json_each(NEW.reasons_json)
  WHERE value NOT IN (
    'CURRENT_ACTIVATION_AUTHORIZATION_REVOKED', 'CURRENT_ACTIVATION_AUTHORIZATION_EXPIRED',
    'CURRENT_STANDING_AUTHORIZATION_REVOKED', 'CURRENT_STANDING_AUTHORIZATION_EXPIRED',
    'CURRENT_RUNTIME_NOT_CONVERGED', 'NEWER_SLOT_OR_FAILURE',
    'LATEST_LOCAL_SOURCE_ADMITTED_NON_GREEN_TRIAD',
    'LATEST_LOCAL_SOURCE_ADMITTED_GREEN_TRIAD_BLOCKED',
    'LATEST_LOCAL_SOURCE_AGGREGATE_GAP',
    'LATEST_GREEN_AGGREGATE_FINALITY_PENDING', 'LATEST_SLOT_NOT_ON_TIME',
    'LATEST_FINALITY_NOT_ON_TIME', 'LATEST_SLOT_SUBSTITUTION',
    'HISTORICAL_FINALITY_SUBSTITUTION', 'CURRENT_BOOT_DIFFERS_FROM_LATEST_SLOT',
    'LATEST_TRIAD_EXPIRED'
  )
)
OR (
  (NEW.result = 'CURRENT_LIVE_GREEN' AND (
    NEW.latest_local_source_kind <> 'GREEN_AGGREGATE' OR NEW.slot_admission_clock_receipt_digest IS NULL
    OR NEW.finality_timing_receipt_digest IS NULL OR NEW.next_deadline_monotonic_ns IS NULL
    OR NEW.allowed_lateness_ns IS NOT '120000000000' OR NEW.freshness_expires_monotonic_ns IS NULL
  ))
  OR (NEW.result = 'CURRENT_LIVE_RED' AND NEW.latest_local_source_kind <> 'GREEN_AGGREGATE' AND (
    NEW.slot_admission_clock_receipt_digest IS NOT NULL OR NEW.finality_timing_receipt_digest IS NOT NULL
    OR NEW.next_deadline_monotonic_ns IS NOT NULL OR NEW.allowed_lateness_ns IS NOT NULL OR NEW.freshness_expires_monotonic_ns IS NOT NULL
  ))
)
-- A latest green aggregate without a complete committed-finality timing
-- proof is a durable RED condition, not permission to synthesize a clock.
-- Conversely a green-source RED which *does* carry timing must bind that
-- timing exactly below; the pending token cannot be used to hide it.
OR (NEW.latest_local_source_kind = 'GREEN_AGGREGATE'
    AND NEW.result = 'CURRENT_LIVE_RED'
    AND (
      (
        (NEW.slot_admission_clock_receipt_digest IS NULL
         OR NEW.finality_timing_receipt_digest IS NULL
         OR NEW.next_deadline_monotonic_ns IS NULL
         OR NEW.allowed_lateness_ns IS NULL
         OR NEW.freshness_expires_monotonic_ns IS NULL)
        AND NOT (NEW.slot_admission_clock_receipt_digest IS NULL
                 AND NEW.finality_timing_receipt_digest IS NULL
                 AND NEW.next_deadline_monotonic_ns IS NULL
                 AND NEW.allowed_lateness_ns IS NULL
                 AND NEW.freshness_expires_monotonic_ns IS NULL)
      )
      OR (
        NEW.slot_admission_clock_receipt_digest IS NULL
        AND NEW.finality_timing_receipt_digest IS NULL
        AND NEW.next_deadline_monotonic_ns IS NULL
        AND NEW.allowed_lateness_ns IS NULL
        AND NEW.freshness_expires_monotonic_ns IS NULL
        AND json_extract(NEW.reasons_json, '$[0]') IS NOT 'LATEST_GREEN_AGGREGATE_FINALITY_PENDING'
      )
      OR (
        NEW.slot_admission_clock_receipt_digest IS NOT NULL
        AND NEW.finality_timing_receipt_digest IS NOT NULL
        AND NEW.next_deadline_monotonic_ns IS NOT NULL
        AND NEW.allowed_lateness_ns IS NOT NULL
        AND NEW.freshness_expires_monotonic_ns IS NOT NULL
        AND EXISTS (SELECT 1 FROM json_each(NEW.reasons_json)
                    WHERE value = 'LATEST_GREEN_AGGREGATE_FINALITY_PENDING')
      )
    )
)
-- Each RED reason is a typed assertion, not discretionary prose.  Preserve
-- the JavaScript evaluator's revoked-over-expired precedence for each Owner
-- grant and make every clock/finality/boot/freshness reason biconditional
-- with the exact admitted evidence selected above.
OR NOT EXISTS (
  SELECT 1
  FROM sector14_authorization_status_receipts AS authority
  WHERE authority.receipt_digest = NEW.authorization_status_receipt_digest
    AND (
      (EXISTS (SELECT 1 FROM json_each(NEW.reasons_json)
               WHERE value = 'CURRENT_ACTIVATION_AUTHORIZATION_REVOKED')) =
        (json_extract(authority.receipt_json, '$.payload.activation.state_event_state') = 'REVOKED')
      AND
      (EXISTS (SELECT 1 FROM json_each(NEW.reasons_json)
               WHERE value = 'CURRENT_ACTIVATION_AUTHORIZATION_EXPIRED')) =
        (json_extract(authority.receipt_json, '$.payload.activation.state_event_state') <> 'REVOKED'
         AND julianday(json_extract(authority.receipt_json, '$.payload.activation.expires_at_utc')) <= julianday(NEW.observed_utc))
      AND
      (EXISTS (SELECT 1 FROM json_each(NEW.reasons_json)
               WHERE value = 'CURRENT_STANDING_AUTHORIZATION_REVOKED')) =
        (json_extract(authority.receipt_json, '$.payload.standing.state_event_state') = 'REVOKED')
      AND
      (EXISTS (SELECT 1 FROM json_each(NEW.reasons_json)
               WHERE value = 'CURRENT_STANDING_AUTHORIZATION_EXPIRED')) =
        (json_extract(authority.receipt_json, '$.payload.standing.state_event_state') <> 'REVOKED'
         AND julianday(json_extract(authority.receipt_json, '$.payload.standing.expires_at_utc')) <= julianday(NEW.observed_utc))
    )
)
OR NOT EXISTS (
  SELECT 1
  FROM sector14_current_live_state_snapshot_receipts AS snapshot
  JOIN sector14_authorization_status_receipts AS authority ON authority.receipt_digest = NEW.authorization_status_receipt_digest
  JOIN sector14_authorization_state_events AS activation_state ON activation_state.state_event_digest = authority.activation_state_event_digest
  JOIN sector14_authorization_state_events AS standing_state ON standing_state.state_event_digest = authority.standing_state_event_digest
  JOIN owner_authorizations AS activation_authorization ON activation_authorization.authorization_id = authority.activation_authorization_id
  JOIN owner_authorizations AS standing_authorization ON standing_authorization.authorization_id = authority.standing_authorization_id
  JOIN sector14_finality_validation_admissions AS historical ON historical.validation_admission_digest = NEW.historical_finality_validation_admission_digest
  JOIN sector14_final_activation_validation_receipts AS activation ON activation.validation_receipt_digest = NEW.final_activation_validation_receipt_digest
  JOIN sector14_final_activation_records AS activation_record
    ON activation_record.final_activation_digest = NEW.final_activation_record_digest
  WHERE snapshot.receipt_digest = NEW.snapshot_receipt_digest
    AND snapshot.binding_id = NEW.binding_id AND snapshot.host_binding_digest = NEW.host_binding_digest
    AND snapshot.runtime_binding_digest = NEW.runtime_binding_digest AND snapshot.policy_digest = NEW.policy_digest
    AND snapshot.observed_boot_session_id = NEW.observed_boot_session_id
    AND snapshot.observed_monotonic_ns = NEW.observed_monotonic_ns AND snapshot.observed_utc = NEW.observed_utc
    AND snapshot.latest_slot_id = NEW.latest_slot_id AND snapshot.latest_sequence = NEW.latest_sequence
    AND snapshot.latest_local_source_kind = NEW.latest_local_source_kind
    AND snapshot.latest_local_source_digest = NEW.latest_local_source_digest
    AND snapshot.latest_local_source_event_sequence = NEW.latest_local_source_event_sequence
    AND snapshot.latest_local_source_event_digest = NEW.latest_local_source_event_digest
    AND snapshot.latest_local_state = NEW.latest_local_state
    AND snapshot.historical_finalized_aggregate_digest = NEW.historical_finalized_aggregate_digest
    AND snapshot.historical_finality_validation_admission_digest = NEW.historical_finality_validation_admission_digest
    AND snapshot.final_activation_validation_receipt_digest = NEW.final_activation_validation_receipt_digest
    AND snapshot.final_activation_record_digest = NEW.final_activation_record_digest
    AND snapshot.final_activation_registration_receipt_digest = NEW.final_activation_registration_receipt_digest
    AND historical.finalized_aggregate_digest = NEW.historical_finalized_aggregate_digest
    AND activation.state = 'FINAL_ACTIVATION_VALIDATED_READY_FOR_DISTINCT_G0_REGISTRATION'
    AND activation_record.validation_receipt_digest = activation.validation_receipt_digest
    AND activation_record.registration_receipt_digest = NEW.final_activation_registration_receipt_digest
    AND activation_record.terminal = 'LIVE_SECTOR14_LOCAL_TEE'
    AND authority.purpose = 'CURRENT_LIVE_QUERY' AND authority.effect_subject_type = 'CURRENT_LIVE_STATE_SNAPSHOT'
    AND authority.effect_subject_digest = NEW.snapshot_receipt_digest
    AND authority.binding_id = NEW.binding_id AND authority.host_binding_digest = NEW.host_binding_digest
    AND authority.runtime_binding_digest = NEW.runtime_binding_digest AND authority.policy_digest = NEW.policy_digest
    AND authority.checked_boot_session_id = NEW.observed_boot_session_id
    AND authority.checked_monotonic_ns = NEW.observed_monotonic_ns AND authority.checked_at_utc = NEW.observed_utc
    -- RED is durable failure truth, not permission to replay a superseded
    -- ACTIVE status.  Both outcome colors must bind the exact latest Owner
    -- state leaves referenced by the signed query status.
    AND NOT EXISTS (SELECT 1 FROM sector14_authorization_state_events AS later WHERE later.previous_state_event_digest = activation_state.state_event_digest)
    AND NOT EXISTS (SELECT 1 FROM sector14_authorization_state_events AS later WHERE later.previous_state_event_digest = standing_state.state_event_digest)
    AND (NEW.result = 'CURRENT_LIVE_RED' OR (
      authority.authorization_state = 'AUTHORIZATIONS_ACTIVE'
      AND activation_authorization.expires_at IS NOT NULL AND julianday(activation_authorization.expires_at) > julianday(NEW.observed_utc)
      AND standing_authorization.expires_at IS NOT NULL AND julianday(standing_authorization.expires_at) > julianday(NEW.observed_utc)
      AND activation_state.authorization_state = 'ACTIVE' AND activation_state.revocation_directive_digest IS NULL
      AND standing_state.authorization_state = 'ACTIVE' AND standing_state.revocation_directive_digest IS NULL
    ))
)
OR (NEW.latest_local_source_kind = 'GREEN_AGGREGATE'
    AND NEW.slot_admission_clock_receipt_digest IS NOT NULL
    AND NEW.finality_timing_receipt_digest IS NOT NULL
    AND NEW.next_deadline_monotonic_ns IS NOT NULL
    AND NEW.allowed_lateness_ns IS NOT NULL
    AND NEW.freshness_expires_monotonic_ns IS NOT NULL
    AND NOT EXISTS (
  SELECT 1 FROM sector14_slot_admission_clock_receipts AS clock
  JOIN sector14_finality_timing_receipts AS timing ON timing.receipt_digest = NEW.finality_timing_receipt_digest
  JOIN sector14_aggregate_admissions AS aggregate
    ON aggregate.aggregate_admission_digest = NEW.latest_local_source_digest
  JOIN sector14_finality_validation_admissions AS validation
    ON validation.validation_admission_digest = NEW.historical_finality_validation_admission_digest
  WHERE clock.receipt_digest = NEW.slot_admission_clock_receipt_digest
    AND clock.slot_id = NEW.latest_slot_id AND clock.sequence = NEW.latest_sequence
    AND aggregate.slot_admission_clock_receipt_digest = clock.receipt_digest
    AND aggregate.slot_id = NEW.latest_slot_id AND aggregate.binding_id = NEW.binding_id
    AND timing.slot_admission_clock_receipt_digest = clock.receipt_digest
    AND timing.publication_admission_digest = aggregate.aggregate_admission_digest
    AND timing.finality_validation_admission_digest = validation.validation_admission_digest
    AND timing.finalized_aggregate_digest = NEW.historical_finalized_aggregate_digest
    AND clock.next_deadline_monotonic_ns = NEW.next_deadline_monotonic_ns
    AND clock.allowed_lateness_ns = NEW.allowed_lateness_ns
    AND CAST(NEW.freshness_expires_monotonic_ns AS INTEGER) =
        CAST(clock.next_deadline_monotonic_ns AS INTEGER) + CAST(clock.allowed_lateness_ns AS INTEGER)
    AND (NEW.result = 'CURRENT_LIVE_RED' OR (
      clock.result = 'ON_TIME' AND timing.result = 'ON_TIME'
      AND CAST(NEW.observed_monotonic_ns AS INTEGER) <= CAST(NEW.freshness_expires_monotonic_ns AS INTEGER)
    ))
))
OR (NEW.latest_local_source_kind = 'GREEN_AGGREGATE'
    AND NEW.slot_admission_clock_receipt_digest IS NOT NULL
    AND NEW.finality_timing_receipt_digest IS NOT NULL
    AND NEW.next_deadline_monotonic_ns IS NOT NULL
    AND NEW.allowed_lateness_ns IS NOT NULL
    AND NEW.freshness_expires_monotonic_ns IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM sector14_slot_admission_clock_receipts AS clock
      JOIN sector14_finality_timing_receipts AS timing
        ON timing.receipt_digest = NEW.finality_timing_receipt_digest
      WHERE clock.receipt_digest = NEW.slot_admission_clock_receipt_digest
        AND (
          (EXISTS (SELECT 1 FROM json_each(NEW.reasons_json)
                   WHERE value = 'LATEST_SLOT_NOT_ON_TIME')) <> (clock.result <> 'ON_TIME')
          OR
          (EXISTS (SELECT 1 FROM json_each(NEW.reasons_json)
                   WHERE value = 'LATEST_FINALITY_NOT_ON_TIME')) <> (timing.result <> 'ON_TIME')
          OR
          (EXISTS (SELECT 1 FROM json_each(NEW.reasons_json)
                   WHERE value = 'CURRENT_BOOT_DIFFERS_FROM_LATEST_SLOT')) <> (NEW.observed_boot_session_id <> clock.boot_session_id)
          OR
          (EXISTS (SELECT 1 FROM json_each(NEW.reasons_json)
                   WHERE value = 'LATEST_TRIAD_EXPIRED')) <>
            (CAST(NEW.observed_monotonic_ns AS INTEGER) > CAST(NEW.freshness_expires_monotonic_ns AS INTEGER))
          OR EXISTS (SELECT 1 FROM json_each(NEW.reasons_json)
                     WHERE value IN ('LATEST_SLOT_SUBSTITUTION', 'HISTORICAL_FINALITY_SUBSTITUTION'))
        )
    )
)
OR (NEW.latest_local_source_kind = 'GREEN_AGGREGATE'
    AND NEW.slot_admission_clock_receipt_digest IS NULL
    AND NEW.finality_timing_receipt_digest IS NULL
    AND NEW.next_deadline_monotonic_ns IS NULL
    AND NEW.allowed_lateness_ns IS NULL
    AND NEW.freshness_expires_monotonic_ns IS NULL
    AND EXISTS (
      SELECT 1 FROM json_each(NEW.reasons_json)
      WHERE value IN (
        'LATEST_SLOT_NOT_ON_TIME', 'LATEST_FINALITY_NOT_ON_TIME',
        'CURRENT_BOOT_DIFFERS_FROM_LATEST_SLOT', 'LATEST_TRIAD_EXPIRED',
        'LATEST_SLOT_SUBSTITUTION', 'HISTORICAL_FINALITY_SUBSTITUTION'
      )
    )
)
OR (NEW.latest_local_source_kind <> 'GREEN_AGGREGATE'
    AND EXISTS (
      SELECT 1 FROM json_each(NEW.reasons_json)
      WHERE value IN (
        'LATEST_GREEN_AGGREGATE_FINALITY_PENDING',
        'LATEST_SLOT_NOT_ON_TIME', 'LATEST_FINALITY_NOT_ON_TIME',
        'CURRENT_BOOT_DIFFERS_FROM_LATEST_SLOT', 'LATEST_TRIAD_EXPIRED',
        'LATEST_SLOT_SUBSTITUTION', 'HISTORICAL_FINALITY_SUBSTITUTION'
      )
    )
)
OR (NEW.latest_local_source_kind = 'GREEN_AGGREGATE'
    AND NEW.result = 'CURRENT_LIVE_RED'
    AND NEW.slot_admission_clock_receipt_digest IS NULL
    AND EXISTS (
      SELECT 1
      FROM sector14_public_commitments AS commitment
      WHERE commitment.commitment_kind = 'AGGREGATE'
        AND commitment.subject_digest = NEW.latest_local_source_digest
        AND commitment.slot_id = NEW.latest_slot_id
    )
)
OR NOT EXISTS (
  SELECT 1 FROM ledger_events AS event
  WHERE event.event_id = NEW.ledger_event_id AND event.event_hash = NEW.ledger_event_hash
    AND event.actor = 'MINI/G0' AND event.event_type = 'SECTOR14_CURRENT_LIVE_EVALUATED'
    AND event.subject_type = 'SECTOR14_CURRENT_LIVE_DECISION' AND event.subject_id = NEW.decision_digest
    AND event.payload_digest = NEW.decision_digest
)
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_CURRENT_LIVE_DECISION_REQUIRES_ATOMIC_CURRENT_EVIDENCE');
END;

CREATE TRIGGER IF NOT EXISTS sector14_current_live_decision_admission_exact
BEFORE INSERT ON sector14_current_live_decision_admission_receipts
WHEN (SELECT count(*) FROM json_each(NEW.receipt_json)) <> 15
OR json_extract(NEW.receipt_json, '$.schema') IS NOT 'agng.sector14.current-live-decision-admission-receipt.v1'
OR json_extract(NEW.receipt_json, '$.protocol') IS NOT 'AGNG-SECTOR14-CURRENT-LIVE-DECISION-ADMISSION/1.0'
OR json_extract(NEW.receipt_json, '$.state') IS NOT 'CURRENT_LIVE_DECISION_DURABLY_ADMITTED'
OR json_extract(NEW.receipt_json, '$.decision_digest') IS NOT NEW.decision_digest
OR json_extract(NEW.receipt_json, '$.decision_result') IS NOT NEW.decision_result
OR json_extract(NEW.receipt_json, '$.snapshot_receipt_digest') IS NOT NEW.snapshot_receipt_digest
OR json_extract(NEW.receipt_json, '$.authorization_status_receipt_digest') IS NOT NEW.authorization_status_receipt_digest
OR json_extract(NEW.receipt_json, '$.authorization_disposition') IS NOT NEW.authorization_disposition
OR json_extract(NEW.receipt_json, '$.ledger_event_id') IS NOT NEW.ledger_event_id
OR json_extract(NEW.receipt_json, '$.ledger_event_hash') IS NOT NEW.ledger_event_hash
OR json_extract(NEW.receipt_json, '$.ledger_event_head_sequence') IS NOT NEW.ledger_event_head_sequence
OR json_extract(NEW.receipt_json, '$.ledger_event_head_digest') IS NOT NEW.ledger_event_head_digest
OR json_extract(NEW.receipt_json, '$.g0_writer_binding_digest') IS NOT NEW.g0_writer_binding_digest
OR json_extract(NEW.receipt_json, '$.transaction_mode') IS NOT NEW.transaction_mode
OR json_extract(NEW.receipt_json, '$.latest_snapshot_cas') IS NOT NEW.latest_snapshot_cas
OR NOT EXISTS (
  SELECT 1
  FROM sector14_current_live_decisions AS decision
  JOIN sector14_current_live_state_snapshot_receipts AS snapshot
    ON snapshot.receipt_digest = NEW.snapshot_receipt_digest
  JOIN sector14_authorization_status_receipts AS authority
    ON authority.receipt_digest = NEW.authorization_status_receipt_digest
  JOIN ledger_events AS snapshot_event ON snapshot_event.event_id = snapshot.ledger_event_id
  JOIN ledger_events AS decision_event ON decision_event.event_id = NEW.ledger_event_id
  JOIN sector14_host_bindings AS binding ON binding.binding_id = decision.binding_id
  WHERE decision.decision_digest = NEW.decision_digest
    AND decision.result = NEW.decision_result
    AND decision.snapshot_receipt_digest = snapshot.receipt_digest
    AND decision.authorization_status_receipt_digest = authority.receipt_digest
    AND decision.ledger_event_id = decision_event.event_id
    AND decision.ledger_event_hash = decision_event.event_hash
    AND snapshot.binding_id = decision.binding_id
    AND snapshot.host_binding_digest = decision.host_binding_digest
    AND snapshot.runtime_binding_digest = decision.runtime_binding_digest
    AND snapshot.policy_digest = decision.policy_digest
    AND snapshot.observed_boot_session_id = decision.observed_boot_session_id
    AND snapshot.observed_monotonic_ns = decision.observed_monotonic_ns
    AND snapshot.observed_utc = decision.observed_utc
    AND authority.purpose = 'CURRENT_LIVE_QUERY'
    AND authority.effect_subject_type = 'CURRENT_LIVE_STATE_SNAPSHOT'
    AND authority.effect_subject_digest = snapshot.receipt_digest
    AND authority.binding_id = decision.binding_id
    AND authority.host_binding_digest = decision.host_binding_digest
    AND authority.runtime_binding_digest = decision.runtime_binding_digest
    AND authority.policy_digest = decision.policy_digest
    AND authority.checked_boot_session_id = decision.observed_boot_session_id
    AND authority.checked_monotonic_ns = decision.observed_monotonic_ns
    AND authority.checked_at_utc = decision.observed_utc
    AND authority.current_aen_event_head_sequence = snapshot.current_aen_event_head_sequence
    AND authority.current_aen_event_head_digest = snapshot.current_aen_event_head_digest
    AND binding.state = 'CURRENT'
    AND binding.binding_digest = decision.host_binding_digest
    AND binding.runtime_binding_digest = decision.runtime_binding_digest
    AND binding.policy_digest = decision.policy_digest
    AND decision_event.event_hash = NEW.ledger_event_hash
    AND CAST(decision_event.seq AS TEXT) = NEW.ledger_event_head_sequence
    AND decision_event.event_hash = NEW.ledger_event_head_digest
    AND decision_event.actor = 'MINI/G0'
    AND decision_event.event_type = 'SECTOR14_CURRENT_LIVE_EVALUATED'
    AND decision_event.subject_type = 'SECTOR14_CURRENT_LIVE_DECISION'
    AND decision_event.subject_id = decision.decision_digest
    AND decision_event.payload_digest = decision.decision_digest
    -- The authenticated atomic state read is the direct predecessor of this
    -- admission.  Any source/gap/failure/health/auth/binding/finality event
    -- interposed after the snapshot forces a fresh read rather than allowing
    -- an old GREEN decision to become the ledger head.
    AND decision_event.seq = snapshot_event.seq + 1
    AND decision_event.previous_hash = snapshot_event.event_hash
    AND decision_event.seq = (SELECT max(head_event.seq) FROM ledger_events AS head_event)
    AND NEW.g0_writer_binding_digest = json_extract(binding.binding_json, '$.aen.g0_writer_binding_digest_sha256')
    AND (
      EXISTS (
        SELECT 1 FROM json_each(decision.reasons_json)
        WHERE value = 'NEWER_SLOT_OR_FAILURE'
      )
    ) = (snapshot.no_newer_slot_or_failure = 0)
    AND (
      EXISTS (
        SELECT 1 FROM json_each(decision.reasons_json)
        WHERE value = 'CURRENT_RUNTIME_NOT_CONVERGED'
      )
    ) = (snapshot.runtime_convergence_state <> 'CONVERGED' OR snapshot.runtime_health_state <> 'CONVERGED')
    AND (
      (snapshot.latest_local_source_kind = 'GREEN_AGGREGATE'
       AND NOT EXISTS (SELECT 1 FROM json_each(decision.reasons_json)
                       WHERE value GLOB 'LATEST_LOCAL_SOURCE_*'))
      OR
      (snapshot.latest_local_source_kind <> 'GREEN_AGGREGATE'
       AND EXISTS (SELECT 1 FROM json_each(decision.reasons_json)
                   WHERE value = 'LATEST_LOCAL_SOURCE_' || snapshot.latest_local_source_kind)
       AND NOT EXISTS (SELECT 1 FROM json_each(decision.reasons_json)
                       WHERE value GLOB 'LATEST_LOCAL_SOURCE_*'
                         AND value <> 'LATEST_LOCAL_SOURCE_' || snapshot.latest_local_source_kind))
    )
    AND NOT EXISTS (
      SELECT 1
      FROM sector14_current_live_state_snapshot_receipts AS newer_snapshot
      JOIN ledger_events AS newer_event ON newer_event.event_id = newer_snapshot.ledger_event_id
      WHERE newer_snapshot.binding_id = snapshot.binding_id
        AND newer_event.seq > snapshot_event.seq
    )
    AND (
      (decision.result = 'CURRENT_LIVE_GREEN'
       AND authority.authorization_state = 'AUTHORIZATIONS_ACTIVE'
       AND NEW.authorization_disposition = 'ACTIVE_CURRENT_QUERY')
      OR (decision.result = 'CURRENT_LIVE_RED'
       AND NOT EXISTS (
         SELECT 1 FROM json_each(decision.reasons_json)
         WHERE value IN (
           'CURRENT_ACTIVATION_AUTHORIZATION_REVOKED',
           'CURRENT_ACTIVATION_AUTHORIZATION_EXPIRED',
           'CURRENT_STANDING_AUTHORIZATION_REVOKED',
           'CURRENT_STANDING_AUTHORIZATION_EXPIRED'
         )
       )
       AND authority.authorization_state = 'AUTHORIZATIONS_ACTIVE'
       AND NEW.authorization_disposition = 'ACTIVE_CURRENT_QUERY')
      OR (decision.result = 'CURRENT_LIVE_RED'
       AND EXISTS (
         SELECT 1 FROM json_each(decision.reasons_json)
         WHERE value IN (
           'CURRENT_ACTIVATION_AUTHORIZATION_REVOKED',
           'CURRENT_ACTIVATION_AUTHORIZATION_EXPIRED',
           'CURRENT_STANDING_AUTHORIZATION_REVOKED',
           'CURRENT_STANDING_AUTHORIZATION_EXPIRED'
         )
       )
       AND authority.authorization_state = 'AUTHORIZATIONS_INACTIVE'
       AND NEW.authorization_disposition = 'NON_AUTHORIZING_HEALTH_FAILURE')
    )
)
BEGIN
  SELECT RAISE(ABORT, 'SECTOR14_CURRENT_LIVE_DECISION_ADMISSION_EXACT_CAS_REQUIRED');
END;

CREATE TRIGGER IF NOT EXISTS sector14_current_live_decision_admissions_no_update
BEFORE UPDATE ON sector14_current_live_decision_admission_receipts BEGIN
  SELECT RAISE(ABORT, 'sector14_current_live_decision_admission_receipts is append-only');
END;
CREATE TRIGGER IF NOT EXISTS sector14_current_live_decision_admissions_no_delete
BEFORE DELETE ON sector14_current_live_decision_admission_receipts BEGIN
  SELECT RAISE(ABORT, 'sector14_current_live_decision_admission_receipts is append-only');
END;

-- A stale execution lease is not merely a runtime exception.  The canonical
-- SQLite path records the exact close, triad of typed gaps, and the successor
-- directive *with its own admission* before the old pending cadence can be
-- considered consumed.  This is deliberately separate from normal committed
-- slot advancement, which requires a slot clock and public-finality path.
CREATE TABLE IF NOT EXISTS sector14_stale_slot_directive_gap_closures (
  closure_receipt_digest TEXT PRIMARY KEY CHECK (length(closure_receipt_digest) = 64 AND closure_receipt_digest NOT GLOB '*[^0-9a-f]*'),
  slot_directive_digest TEXT NOT NULL UNIQUE REFERENCES sector14_durable_slot_directives(directive_digest),
  slot_directive_admission_receipt_digest TEXT NOT NULL REFERENCES sector14_durable_slot_directive_admission_receipts(receipt_digest),
  slot_execution_binding_receipt_digest TEXT NOT NULL REFERENCES sector14_slot_execution_binding_receipts(receipt_digest),
  slot_execution_provenance_evidence_digest TEXT NOT NULL REFERENCES sector14_slot_execution_provenance_evidence(evidence_digest),
  aggregate_gap_receipt_digest TEXT NOT NULL UNIQUE REFERENCES sector14_aggregate_gap_receipts(receipt_digest),
  successor_slot_directive_digest TEXT NOT NULL UNIQUE REFERENCES sector14_durable_slot_directives(directive_digest),
  successor_slot_directive_admission_receipt_digest TEXT NOT NULL REFERENCES sector14_durable_slot_directive_admission_receipts(receipt_digest),
  g0_writer_binding_digest TEXT NOT NULL CHECK (length(g0_writer_binding_digest) = 64 AND g0_writer_binding_digest NOT GLOB '*[^0-9a-f]*'),
  receipt_json TEXT NOT NULL CHECK (json_valid(receipt_json)),
  created_at TEXT NOT NULL,
  CHECK (slot_directive_digest <> successor_slot_directive_digest)
);

CREATE TRIGGER IF NOT EXISTS sector14_stale_slot_directive_gap_closure_exact
BEFORE INSERT ON sector14_stale_slot_directive_gap_closures
WHEN (SELECT count(*) FROM json_each(NEW.receipt_json)) <> 34
OR json_extract(NEW.receipt_json, '$.schema') IS NOT 'agng.sector14.stale-slot-directive-gap-closure.v1'
OR json_extract(NEW.receipt_json, '$.assurance_profile') IS NOT 'HOST_ASSISTED_HARDWARE_BACKED_ATTESTATION_NOT_CONFIDENTIAL_TEE'
OR json_extract(NEW.receipt_json, '$.protocol') IS NOT 'AGNG-SECTOR14-STALE-SLOT-DIRECTIVE-GAP-CLOSURE/1.0'
OR json_extract(NEW.receipt_json, '$.state') IS NOT 'STALE_EXECUTION_BINDING_RED_GAP_DURABLY_CLOSED'
OR json_extract(NEW.receipt_json, '$.reason') IS NOT 'STALE_EXECUTION_BINDING'
OR json_extract(NEW.receipt_json, '$.no_public_commitment') IS NOT 1
OR json_extract(NEW.receipt_json, '$.slot_directive_digest') IS NOT NEW.slot_directive_digest
OR json_extract(NEW.receipt_json, '$.slot_directive_admission_receipt_digest') IS NOT NEW.slot_directive_admission_receipt_digest
OR json_extract(NEW.receipt_json, '$.slot_execution_binding_receipt_digest') IS NOT NEW.slot_execution_binding_receipt_digest
OR json_extract(NEW.receipt_json, '$.slot_execution_provenance_evidence_digest') IS NOT NEW.slot_execution_provenance_evidence_digest
OR json_extract(NEW.receipt_json, '$.aggregate_gap_receipt_digest') IS NOT NEW.aggregate_gap_receipt_digest
OR json_extract(NEW.receipt_json, '$.successor_slot_directive_digest') IS NOT NEW.successor_slot_directive_digest
OR json_extract(NEW.receipt_json, '$.successor_slot_directive_admission_receipt_digest') IS NOT NEW.successor_slot_directive_admission_receipt_digest
OR json_extract(NEW.receipt_json, '$.g0_writer_binding_digest') IS NOT NEW.g0_writer_binding_digest
OR json_type(NEW.receipt_json, '$.previous_root_state_digests') IS NOT 'object'
OR json_type(NEW.receipt_json, '$.next_root_state_digests') IS NOT 'object'
OR json_type(NEW.receipt_json, '$.root_gap_receipt_digests') IS NOT 'object'
OR json_type(NEW.receipt_json, '$.persisted_partial_phase_digests') IS NOT 'object'
OR json_type(NEW.receipt_json, '$.persisted_evidence_manifest_digest') NOT IN ('null','text')
OR json_type(NEW.receipt_json, '$.persisted_slot_plan_digest') NOT IN ('null','text')
OR (json_type(NEW.receipt_json, '$.persisted_evidence_manifest_digest') = 'text'
    AND (length(json_extract(NEW.receipt_json, '$.persisted_evidence_manifest_digest')) <> 64
         OR json_extract(NEW.receipt_json, '$.persisted_evidence_manifest_digest') GLOB '*[^0-9a-f]*'))
OR (json_type(NEW.receipt_json, '$.persisted_slot_plan_digest') = 'text'
    AND (length(json_extract(NEW.receipt_json, '$.persisted_slot_plan_digest')) <> 64
         OR json_extract(NEW.receipt_json, '$.persisted_slot_plan_digest') GLOB '*[^0-9a-f]*'))
OR (SELECT count(*) FROM json_each(json_extract(NEW.receipt_json, '$.previous_root_state_digests'))) <> 3
OR (SELECT count(*) FROM json_each(json_extract(NEW.receipt_json, '$.next_root_state_digests'))) <> 3
OR (SELECT count(*) FROM json_each(json_extract(NEW.receipt_json, '$.root_gap_receipt_digests'))) <> 3
OR (SELECT count(*) FROM json_each(json_extract(NEW.receipt_json, '$.persisted_partial_phase_digests'))) <> 3
OR EXISTS (SELECT 1 FROM json_each(json_extract(NEW.receipt_json, '$.previous_root_state_digests'))
           WHERE key NOT IN ('A0','C0','G0') OR type <> 'text' OR length(value) <> 64 OR value GLOB '*[^0-9a-f]*')
OR EXISTS (SELECT 1 FROM json_each(json_extract(NEW.receipt_json, '$.next_root_state_digests'))
           WHERE key NOT IN ('A0','C0','G0') OR type <> 'text' OR length(value) <> 64 OR value GLOB '*[^0-9a-f]*')
OR EXISTS (SELECT 1 FROM json_each(json_extract(NEW.receipt_json, '$.root_gap_receipt_digests'))
           WHERE key NOT IN ('A0','C0','G0') OR type <> 'text' OR length(value) <> 64 OR value GLOB '*[^0-9a-f]*')
OR EXISTS (SELECT 1 FROM json_each(json_extract(NEW.receipt_json, '$.persisted_partial_phase_digests'))
           WHERE key NOT IN ('A0','C0','G0') OR (type = 'text' AND (length(value) <> 64 OR value GLOB '*[^0-9a-f]*')) OR type NOT IN ('text','null'))
-- A closure may only claim an artifact that has an independently durable,
-- typed projection.  There is no generic artifact bucket in the canonical
-- store: unsupported plan/partial artifacts fail closed rather than allowing
-- an arbitrary digest map to become an admitted continuity fact.  A persisted
-- evidence manifest is the one existing durable artifact type and must bind
-- the exact consumed directive/execution/provenance tuple below.
OR json_extract(NEW.receipt_json, '$.persisted_slot_plan_digest') IS NOT NULL
OR EXISTS (SELECT 1 FROM json_each(json_extract(NEW.receipt_json, '$.persisted_partial_phase_digests'))
           WHERE type = 'text')
OR NOT EXISTS (
  SELECT 1
  FROM sector14_durable_slot_directives AS stale
  JOIN sector14_durable_slot_directive_admission_receipts AS stale_admission
    ON stale_admission.receipt_digest = NEW.slot_directive_admission_receipt_digest
   AND stale_admission.directive_digest = stale.directive_digest
  JOIN sector14_slot_execution_binding_receipts AS execution
    ON execution.receipt_digest = NEW.slot_execution_binding_receipt_digest
   AND execution.directive_digest = stale.directive_digest
   AND execution.directive_admission_receipt_digest = stale_admission.receipt_digest
  JOIN sector14_slot_execution_provenance_evidence AS provenance
    ON provenance.evidence_digest = NEW.slot_execution_provenance_evidence_digest
   AND provenance.execution_receipt_digest = execution.receipt_digest
   AND provenance.directive_digest = stale.directive_digest
  JOIN sector14_aggregate_gap_receipts AS gap
    ON gap.receipt_digest = NEW.aggregate_gap_receipt_digest
   AND gap.current_slot_id = stale.slot_id AND gap.reason = 'STALE_EXECUTION_BINDING'
  JOIN sector14_gap_receipts AS a0_gap ON a0_gap.receipt_digest = gap.a0_gap_receipt_digest
  JOIN sector14_gap_receipts AS c0_gap ON c0_gap.receipt_digest = gap.c0_gap_receipt_digest
  JOIN sector14_gap_receipts AS g0_gap ON g0_gap.receipt_digest = gap.g0_gap_receipt_digest
  JOIN sector14_durable_slot_directives AS successor
    ON successor.directive_digest = NEW.successor_slot_directive_digest
  JOIN sector14_durable_slot_directive_admission_receipts AS successor_admission
    ON successor_admission.receipt_digest = NEW.successor_slot_directive_admission_receipt_digest
   AND successor_admission.directive_digest = successor.directive_digest
  WHERE stale.directive_digest = NEW.slot_directive_digest
    AND json_extract(NEW.receipt_json, '$.slot_id') = stale.slot_id
    AND json_extract(NEW.receipt_json, '$.host_id') = stale.host_id
    AND json_extract(NEW.receipt_json, '$.boot_session_id') = stale.boot_session_id
    AND json_extract(NEW.receipt_json, '$.consumed_cadence_index') = stale.cadence_index
    AND json_extract(NEW.receipt_json, '$.deadline_monotonic_ns') = stale.deadline_monotonic_ns
    AND json_extract(NEW.receipt_json, '$.interval_ns') = CAST(json_extract((SELECT binding_json FROM sector14_host_bindings WHERE binding_id = stale.binding_id), '$.clock.interval_seconds') * 1000000000 AS TEXT)
    AND json_extract(NEW.receipt_json, '$.allowed_lateness_ns') = CAST(json_extract((SELECT binding_json FROM sector14_host_bindings WHERE binding_id = stale.binding_id), '$.clock.allowed_lateness_seconds') * 1000000000 AS TEXT)
    AND json_extract(NEW.receipt_json, '$.observed_monotonic_ns') = a0_gap.observed_monotonic_ns
    AND json_extract(NEW.receipt_json, '$.observed_utc') = a0_gap.observed_utc
    AND json_extract(NEW.receipt_json, '$.missed_intervals') = a0_gap.missed_intervals
    AND a0_gap.root_id = 'A0' AND c0_gap.root_id = 'C0' AND g0_gap.root_id = 'G0'
    AND gap.host_id = stale.host_id
    AND gap.previous_boot_session_id = stale.boot_session_id
    AND gap.current_boot_session_id = stale.boot_session_id
    AND gap.host_binding_digest = execution.host_binding_digest
    AND gap.runtime_binding_digest = execution.runtime_binding_digest
    AND gap.policy_digest = execution.policy_digest
    AND gap.aen_epoch_id = execution.aen_epoch_id
    AND gap.aen_fence = execution.aen_fence
    AND gap.aen_event_head_sequence = execution.aen_event_head_sequence
    AND gap.aen_event_head_digest = execution.aen_event_head_digest
    AND c0_gap.host_id = a0_gap.host_id AND g0_gap.host_id = a0_gap.host_id
    AND a0_gap.host_id = stale.host_id
    AND a0_gap.host_binding_digest = execution.host_binding_digest AND c0_gap.host_binding_digest = execution.host_binding_digest AND g0_gap.host_binding_digest = execution.host_binding_digest
    AND a0_gap.runtime_binding_digest = execution.runtime_binding_digest AND c0_gap.runtime_binding_digest = execution.runtime_binding_digest AND g0_gap.runtime_binding_digest = execution.runtime_binding_digest
    AND a0_gap.policy_digest = execution.policy_digest AND c0_gap.policy_digest = execution.policy_digest AND g0_gap.policy_digest = execution.policy_digest
    AND a0_gap.previous_boot_session_id = stale.boot_session_id AND c0_gap.previous_boot_session_id = stale.boot_session_id AND g0_gap.previous_boot_session_id = stale.boot_session_id
    AND a0_gap.current_boot_session_id = stale.boot_session_id AND c0_gap.current_boot_session_id = stale.boot_session_id AND g0_gap.current_boot_session_id = stale.boot_session_id
    AND a0_gap.aen_epoch_id = execution.aen_epoch_id AND c0_gap.aen_epoch_id = execution.aen_epoch_id AND g0_gap.aen_epoch_id = execution.aen_epoch_id
    AND a0_gap.aen_fence = execution.aen_fence AND c0_gap.aen_fence = execution.aen_fence AND g0_gap.aen_fence = execution.aen_fence
    AND a0_gap.aen_event_head_sequence = execution.aen_event_head_sequence AND c0_gap.aen_event_head_sequence = execution.aen_event_head_sequence AND g0_gap.aen_event_head_sequence = execution.aen_event_head_sequence
    AND a0_gap.aen_event_head_digest = execution.aen_event_head_digest AND c0_gap.aen_event_head_digest = execution.aen_event_head_digest AND g0_gap.aen_event_head_digest = execution.aen_event_head_digest
    AND c0_gap.current_slot_id = a0_gap.current_slot_id AND g0_gap.current_slot_id = a0_gap.current_slot_id
    AND c0_gap.observed_monotonic_ns = a0_gap.observed_monotonic_ns AND g0_gap.observed_monotonic_ns = a0_gap.observed_monotonic_ns
    AND c0_gap.observed_utc = a0_gap.observed_utc AND g0_gap.observed_utc = a0_gap.observed_utc
    AND c0_gap.interval_ns = a0_gap.interval_ns AND g0_gap.interval_ns = a0_gap.interval_ns
    AND c0_gap.allowed_lateness_ns = a0_gap.allowed_lateness_ns AND g0_gap.allowed_lateness_ns = a0_gap.allowed_lateness_ns
    AND c0_gap.missed_intervals = a0_gap.missed_intervals AND g0_gap.missed_intervals = a0_gap.missed_intervals
    AND json_extract(NEW.receipt_json, '$.root_gap_receipt_digests.A0') = a0_gap.receipt_digest
    AND json_extract(NEW.receipt_json, '$.root_gap_receipt_digests.C0') = c0_gap.receipt_digest
    AND json_extract(NEW.receipt_json, '$.root_gap_receipt_digests.G0') = g0_gap.receipt_digest
    AND CAST(json_extract(NEW.receipt_json, '$.observed_monotonic_ns') AS INTEGER) > CAST(stale.deadline_monotonic_ns AS INTEGER) + CAST(json_extract(NEW.receipt_json, '$.allowed_lateness_ns') AS INTEGER)
    AND CAST(json_extract(NEW.receipt_json, '$.missed_intervals') AS INTEGER) = ((CAST(json_extract(NEW.receipt_json, '$.observed_monotonic_ns') AS INTEGER) - CAST(stale.deadline_monotonic_ns AS INTEGER) - CAST(json_extract(NEW.receipt_json, '$.allowed_lateness_ns') AS INTEGER) - 1) / CAST(json_extract(NEW.receipt_json, '$.interval_ns') AS INTEGER)) + 1
    AND successor.host_id = stale.host_id AND successor.boot_session_id = stale.boot_session_id
    AND successor.binding_id = stale.binding_id
    AND successor.slot_id = json_extract(NEW.receipt_json, '$.successor_slot_id')
    AND successor.cadence_index = json_extract(NEW.receipt_json, '$.successor_cadence_index')
    AND successor.deadline_monotonic_ns = json_extract(NEW.receipt_json, '$.successor_deadline_monotonic_ns')
    AND CAST(successor.cadence_index AS INTEGER) = CAST(stale.cadence_index AS INTEGER) + CAST(json_extract(NEW.receipt_json, '$.missed_intervals') AS INTEGER)
    AND CAST(successor.deadline_monotonic_ns AS INTEGER) = CAST(stale.deadline_monotonic_ns AS INTEGER) + CAST(json_extract(NEW.receipt_json, '$.missed_intervals') AS INTEGER) * CAST(json_extract(NEW.receipt_json, '$.interval_ns') AS INTEGER)
    AND successor.g0_writer_binding_digest = NEW.g0_writer_binding_digest
    AND stale.g0_writer_binding_digest = NEW.g0_writer_binding_digest
    AND (
      json_extract(NEW.receipt_json, '$.persisted_evidence_manifest_digest') IS NULL
      OR EXISTS (
        SELECT 1
        FROM sector14_evidence_manifest_slot_bindings AS manifest
        WHERE manifest.evidence_manifest_digest = json_extract(NEW.receipt_json, '$.persisted_evidence_manifest_digest')
          AND manifest.slot_directive_digest = stale.directive_digest
          AND manifest.slot_execution_binding_receipt_digest = execution.receipt_digest
          AND manifest.slot_execution_provenance_evidence_digest = provenance.evidence_digest
      )
    )
)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_STALE_CLOSURE_EXACT_ATOMIC_JOIN_REQUIRED'); END;

CREATE TABLE IF NOT EXISTS sector14_stale_slot_directive_gap_closure_admissions (
  receipt_digest TEXT PRIMARY KEY CHECK (length(receipt_digest) = 64 AND receipt_digest NOT GLOB '*[^0-9a-f]*'),
  closure_receipt_digest TEXT NOT NULL UNIQUE REFERENCES sector14_stale_slot_directive_gap_closures(closure_receipt_digest),
  slot_directive_digest TEXT NOT NULL REFERENCES sector14_durable_slot_directives(directive_digest),
  aggregate_gap_receipt_digest TEXT NOT NULL REFERENCES sector14_aggregate_gap_receipts(receipt_digest),
  successor_slot_directive_digest TEXT NOT NULL REFERENCES sector14_durable_slot_directives(directive_digest),
  successor_slot_directive_admission_receipt_digest TEXT NOT NULL REFERENCES sector14_durable_slot_directive_admission_receipts(receipt_digest),
  ledger_event_id TEXT NOT NULL UNIQUE REFERENCES ledger_events(event_id),
  ledger_event_hash TEXT NOT NULL UNIQUE CHECK (length(ledger_event_hash) = 64 AND ledger_event_hash NOT GLOB '*[^0-9a-f]*'),
  receipt_json TEXT NOT NULL CHECK (json_valid(receipt_json)),
  created_at TEXT NOT NULL
);

CREATE TRIGGER IF NOT EXISTS sector14_stale_slot_directive_gap_closure_admission_exact
BEFORE INSERT ON sector14_stale_slot_directive_gap_closure_admissions
WHEN (SELECT count(*) FROM json_each(NEW.receipt_json)) <> 20
OR json_extract(NEW.receipt_json, '$.schema') IS NOT 'agng.sector14.stale-slot-directive-gap-closure-admission-receipt.v1'
OR json_extract(NEW.receipt_json, '$.assurance_profile') IS NOT 'HOST_ASSISTED_HARDWARE_BACKED_ATTESTATION_NOT_CONFIDENTIAL_TEE'
OR json_extract(NEW.receipt_json, '$.protocol') IS NOT 'AGNG-SECTOR14-STALE-SLOT-DIRECTIVE-GAP-CLOSURE-ADMISSION/1.0'
OR json_extract(NEW.receipt_json, '$.state') IS NOT 'STALE_SLOT_DIRECTIVE_GAP_CLOSURE_DURABLY_ADMITTED'
OR json_extract(NEW.receipt_json, '$.closure_receipt_digest') IS NOT NEW.closure_receipt_digest
OR json_extract(NEW.receipt_json, '$.slot_directive_digest') IS NOT NEW.slot_directive_digest
OR json_extract(NEW.receipt_json, '$.aggregate_gap_receipt_digest') IS NOT NEW.aggregate_gap_receipt_digest
OR json_extract(NEW.receipt_json, '$.successor_slot_directive_digest') IS NOT NEW.successor_slot_directive_digest
OR json_extract(NEW.receipt_json, '$.successor_slot_directive_admission_receipt_digest') IS NOT NEW.successor_slot_directive_admission_receipt_digest
OR json_extract(NEW.receipt_json, '$.transaction_mode') IS NOT 'BEGIN_IMMEDIATE'
OR json_extract(NEW.receipt_json, '$.pending_directive_cas') IS NOT 'EXACT_CONSUME_AND_SUCCESSOR_INSERT'
OR json_extract(NEW.receipt_json, '$.no_public_commitment') IS NOT 1
OR NOT EXISTS (
  SELECT 1 FROM sector14_stale_slot_directive_gap_closures AS closure
  JOIN sector14_durable_slot_directive_admission_receipts AS successor_admission
    ON successor_admission.receipt_digest = NEW.successor_slot_directive_admission_receipt_digest
  JOIN ledger_events AS event ON event.event_id = NEW.ledger_event_id
  WHERE closure.closure_receipt_digest = NEW.closure_receipt_digest
    AND closure.slot_directive_digest = NEW.slot_directive_digest
    AND closure.aggregate_gap_receipt_digest = NEW.aggregate_gap_receipt_digest
    AND closure.successor_slot_directive_digest = NEW.successor_slot_directive_digest
    AND closure.successor_slot_directive_admission_receipt_digest = NEW.successor_slot_directive_admission_receipt_digest
    AND event.event_hash = NEW.ledger_event_hash
    AND event.actor = 'MINI/G0'
    AND event.event_type = 'SECTOR14_STALE_SLOT_DIRECTIVE_GAP_CLOSURE_ADMITTED'
    AND event.subject_type = 'SECTOR14_STALE_SLOT_DIRECTIVE_GAP_CLOSURE'
    AND event.subject_id = NEW.closure_receipt_digest AND event.payload_digest = NEW.closure_receipt_digest
    AND event.seq = (SELECT max(head.seq) FROM ledger_events AS head)
    AND json_extract(NEW.receipt_json, '$.admission_event_id') = event.event_id
    AND CAST(json_extract(NEW.receipt_json, '$.admission_event_sequence') AS INTEGER) = event.seq
    AND json_extract(NEW.receipt_json, '$.admission_event_hash') = event.event_hash
    AND json_extract(NEW.receipt_json, '$.predecessor_aen_event_head_sequence') = successor_admission.post_admission_aen_event_head_sequence
    AND json_extract(NEW.receipt_json, '$.predecessor_aen_event_head_digest') = successor_admission.post_admission_aen_event_head_digest
    AND event.seq = CAST(json_extract(NEW.receipt_json, '$.predecessor_aen_event_head_sequence') AS INTEGER) + 1
    AND event.previous_hash = json_extract(NEW.receipt_json, '$.predecessor_aen_event_head_digest')
    AND json_extract(NEW.receipt_json, '$.post_admission_aen_event_head_sequence') = CAST(event.seq AS TEXT)
    AND json_extract(NEW.receipt_json, '$.post_admission_aen_event_head_digest') = event.event_hash
    AND json_extract(NEW.receipt_json, '$.g0_writer_binding_digest') = closure.g0_writer_binding_digest
)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_STALE_CLOSURE_ADMISSION_CAS_REQUIRED'); END;

CREATE TRIGGER IF NOT EXISTS sector14_stale_slot_directive_gap_closures_no_update BEFORE UPDATE ON sector14_stale_slot_directive_gap_closures BEGIN SELECT RAISE(ABORT, 'sector14 stale closures are append-only'); END;
CREATE TRIGGER IF NOT EXISTS sector14_stale_slot_directive_gap_closures_no_delete BEFORE DELETE ON sector14_stale_slot_directive_gap_closures BEGIN SELECT RAISE(ABORT, 'sector14 stale closures are append-only'); END;
CREATE TRIGGER IF NOT EXISTS sector14_stale_slot_directive_gap_closure_admissions_no_update BEFORE UPDATE ON sector14_stale_slot_directive_gap_closure_admissions BEGIN SELECT RAISE(ABORT, 'sector14 stale closure admissions are append-only'); END;
CREATE TRIGGER IF NOT EXISTS sector14_stale_slot_directive_gap_closure_admissions_no_delete BEFORE DELETE ON sector14_stale_slot_directive_gap_closure_admissions BEGIN SELECT RAISE(ABORT, 'sector14 stale closure admissions are append-only'); END;

-- Full predecessor/successor root-state objects and persisted plan/partial
-- artifacts are not yet projected as independently verified canonical rows in
-- this SQLite ledger.  Refuse to misrepresent shape-checked digests as native
-- custody: a measured adapter-owned atomic closure primitive is required until
-- the successor migration supplies those typed durable projections.
CREATE TRIGGER IF NOT EXISTS sector14_stale_closure_requires_adapter_owned_atomic_primitive
BEFORE INSERT ON sector14_stale_slot_directive_gap_closures
WHEN 1
BEGIN SELECT RAISE(ABORT, 'SECTOR14_STALE_CLOSURE_REQUIRES_ADAPTER_OWNED_ATOMIC_PRIMITIVE'); END;
CREATE TRIGGER IF NOT EXISTS sector14_stale_closure_admission_requires_adapter_owned_atomic_primitive
BEFORE INSERT ON sector14_stale_slot_directive_gap_closure_admissions
WHEN 1
BEGIN SELECT RAISE(ABORT, 'SECTOR14_STALE_CLOSURE_REQUIRES_ADAPTER_OWNED_ATOMIC_PRIMITIVE'); END;

-- A reboot is a new monotonic-clock domain.  The reanchor bundle is the
-- native durable handoff from the stale directive to a newly measured boot
-- anchor and first full-interval successor; its later admission is a distinct
-- non-circular G0 CAS record.
CREATE TABLE IF NOT EXISTS sector14_current_boot_cadence_anchors (
  anchor_digest TEXT PRIMARY KEY CHECK (length(anchor_digest) = 64 AND anchor_digest NOT GLOB '*[^0-9a-f]*'),
  boot_transition_digest TEXT NOT NULL REFERENCES sector14_boot_transitions(transition_digest),
  aggregate_gap_receipt_digest TEXT NOT NULL REFERENCES sector14_aggregate_gap_receipts(receipt_digest),
  binding_id TEXT NOT NULL REFERENCES sector14_host_bindings(binding_id),
  current_boot_session_id TEXT NOT NULL,
  observed_monotonic_ns TEXT NOT NULL,
  anchor_json TEXT NOT NULL CHECK (json_valid(anchor_json)),
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sector14_current_boot_cadence_anchor_admissions (
  receipt_digest TEXT PRIMARY KEY CHECK (length(receipt_digest) = 64 AND receipt_digest NOT GLOB '*[^0-9a-f]*'),
  anchor_digest TEXT NOT NULL UNIQUE REFERENCES sector14_current_boot_cadence_anchors(anchor_digest),
  ledger_event_id TEXT NOT NULL UNIQUE REFERENCES ledger_events(event_id),
  ledger_event_hash TEXT NOT NULL UNIQUE CHECK (length(ledger_event_hash) = 64 AND ledger_event_hash NOT GLOB '*[^0-9a-f]*'),
  receipt_json TEXT NOT NULL CHECK (json_valid(receipt_json)), created_at TEXT NOT NULL
);
-- A current-boot anchor is measured evidence, not a convenient JSON marker.
-- Its only authority is the current binding plus the typed reboot gap and
-- transition that moved the monotonic-clock domain; its admission below then
-- proves the one-step G0 ledger handoff before a successor directive exists.
CREATE TRIGGER IF NOT EXISTS sector14_current_boot_cadence_anchor_exact
BEFORE INSERT ON sector14_current_boot_cadence_anchors
WHEN (SELECT count(*) FROM json_each(NEW.anchor_json)) <> 27
OR json_extract(NEW.anchor_json, '$.schema') IS NOT 'agng.sector14.current-boot-cadence-anchor.v1'
OR json_extract(NEW.anchor_json, '$.assurance_profile') IS NOT 'HOST_ASSISTED_HARDWARE_BACKED_ATTESTATION_NOT_CONFIDENTIAL_TEE'
OR json_extract(NEW.anchor_json, '$.protocol') IS NOT 'AGNG-SECTOR14-CURRENT-BOOT-CADENCE-ANCHOR/1.0'
OR json_extract(NEW.anchor_json, '$.state') IS NOT 'CURRENT_BOOT_CADENCE_ANCHOR_MEASURED'
OR json_extract(NEW.anchor_json, '$.binding_id') IS NOT NEW.binding_id
OR json_extract(NEW.anchor_json, '$.current_boot_session_id') IS NOT NEW.current_boot_session_id
OR json_extract(NEW.anchor_json, '$.boot_transition_digest') IS NOT NEW.boot_transition_digest
OR json_extract(NEW.anchor_json, '$.aggregate_gap_receipt_digest') IS NOT NEW.aggregate_gap_receipt_digest
OR json_extract(NEW.anchor_json, '$.observed_monotonic_ns') IS NOT NEW.observed_monotonic_ns
OR json_extract(NEW.anchor_json, '$.cadence_anchor_monotonic_ns') IS NOT NEW.observed_monotonic_ns
OR json_extract(NEW.anchor_json, '$.no_public_commitment') IS NOT 1
OR json_extract(NEW.anchor_json, '$.observed_monotonic_ns') NOT GLOB '[0-9]*'
OR json_extract(NEW.anchor_json, '$.observed_monotonic_ns') GLOB '*[^0-9]*'
OR json_extract(NEW.anchor_json, '$.observed_monotonic_ns') GLOB '0[0-9]*'
OR length(json_extract(NEW.anchor_json, '$.observed_monotonic_ns')) > 19
OR (length(json_extract(NEW.anchor_json, '$.observed_monotonic_ns')) = 19
    AND json_extract(NEW.anchor_json, '$.observed_monotonic_ns') > '9223372036854775807')
OR json_type(NEW.anchor_json, '$.observed_utc') IS NOT 'text'
OR julianday(json_extract(NEW.anchor_json, '$.observed_utc')) IS NULL
OR NOT EXISTS (
  SELECT 1
  FROM sector14_host_bindings AS binding
  JOIN sector14_boot_transitions AS transition
    ON transition.transition_digest = NEW.boot_transition_digest
  JOIN sector14_aggregate_gap_receipts AS gap
    ON gap.receipt_digest = NEW.aggregate_gap_receipt_digest
  WHERE binding.binding_id = NEW.binding_id
    AND binding.state = 'CURRENT'
    AND transition.aggregate_gap_receipt_digest = gap.receipt_digest
    AND gap.reason IN ('REBOOT', 'POWER_CYCLE')
    AND transition.current_boot_session_id = NEW.current_boot_session_id
    AND json_extract(NEW.anchor_json, '$.host_id') = binding.host_id
    AND json_extract(NEW.anchor_json, '$.host_binding_digest') = binding.binding_digest
    AND json_extract(NEW.anchor_json, '$.runtime_binding_digest') = binding.runtime_binding_digest
    AND json_extract(NEW.anchor_json, '$.policy_digest') = binding.policy_digest
    AND json_extract(NEW.anchor_json, '$.previous_boot_session_id') = transition.previous_boot_session_id
    AND json_extract(NEW.anchor_json, '$.current_boot_session_id') = transition.current_boot_session_id
    AND json_extract(NEW.anchor_json, '$.aen_epoch_id') = transition.aen_epoch_id
    AND json_extract(NEW.anchor_json, '$.aen_fence') = transition.aen_fence
    AND json_extract(NEW.anchor_json, '$.aen_event_head_sequence') = transition.aen_event_head_sequence
    AND json_extract(NEW.anchor_json, '$.aen_event_head_digest') = transition.aen_event_head_digest
    AND json_extract(NEW.anchor_json, '$.g0_writer_binding_digest') = json_extract(binding.binding_json, '$.aen.g0_writer_binding_digest_sha256')
    -- The bootstrap binding supplies identity, not an eternal chain floor.
    -- A reboot anchor is later consumed only by the reanchor bundle, which
    -- binds its chain tuple to the exact stale directive.  Pinning it here to
    -- bootstrap height would deadlock every legitimate post-finality reboot.
    AND CAST(json_extract(NEW.anchor_json, '$.interval_ns') AS INTEGER) = json_extract(binding.binding_json, '$.clock.interval_seconds') * 1000000000
    AND CAST(json_extract(NEW.anchor_json, '$.allowed_lateness_ns') AS INTEGER) = json_extract(binding.binding_json, '$.clock.allowed_lateness_seconds') * 1000000000
)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_CURRENT_BOOT_ANCHOR_EXACT_MEASURED_JOIN_REQUIRED'); END;

CREATE TRIGGER IF NOT EXISTS sector14_current_boot_cadence_anchor_admission_exact
BEFORE INSERT ON sector14_current_boot_cadence_anchor_admissions
WHEN (SELECT count(*) FROM json_each(NEW.receipt_json)) <> 15
OR json_extract(NEW.receipt_json, '$.schema') IS NOT 'agng.sector14.current-boot-cadence-anchor-admission-receipt.v1'
OR json_extract(NEW.receipt_json, '$.protocol') IS NOT 'AGNG-SECTOR14-CURRENT-BOOT-CADENCE-ANCHOR-ADMISSION/1.0'
OR json_extract(NEW.receipt_json, '$.state') IS NOT 'CURRENT_BOOT_CADENCE_ANCHOR_ADMITTED'
OR json_extract(NEW.receipt_json, '$.anchor_digest') IS NOT NEW.anchor_digest
OR json_extract(NEW.receipt_json, '$.transaction_mode') IS NOT 'BEGIN_IMMEDIATE'
OR NOT EXISTS (
  SELECT 1
  FROM sector14_current_boot_cadence_anchors AS anchor
  JOIN sector14_boot_transitions AS transition ON transition.transition_digest = anchor.boot_transition_digest
  JOIN ledger_events AS event ON event.event_id = NEW.ledger_event_id
  WHERE anchor.anchor_digest = NEW.anchor_digest
    AND transition.aggregate_gap_receipt_digest = anchor.aggregate_gap_receipt_digest
    AND json_extract(NEW.receipt_json, '$.boot_transition_digest') = anchor.boot_transition_digest
    AND json_extract(NEW.receipt_json, '$.aggregate_gap_receipt_digest') = anchor.aggregate_gap_receipt_digest
    AND json_extract(NEW.receipt_json, '$.predecessor_aen_event_head_sequence') = json_extract(anchor.anchor_json, '$.aen_event_head_sequence')
    AND json_extract(NEW.receipt_json, '$.predecessor_aen_event_head_digest') = json_extract(anchor.anchor_json, '$.aen_event_head_digest')
    AND json_extract(NEW.receipt_json, '$.g0_writer_binding_digest') = json_extract(anchor.anchor_json, '$.g0_writer_binding_digest')
    AND event.event_hash = NEW.ledger_event_hash
    AND event.actor = 'MINI/G0'
    AND event.event_type = 'SECTOR14_CURRENT_BOOT_CADENCE_ANCHOR_ADMITTED'
    AND event.subject_type = 'SECTOR14_CURRENT_BOOT_CADENCE_ANCHOR'
    AND event.subject_id = anchor.anchor_digest AND event.payload_digest = anchor.anchor_digest
    AND event.seq = CAST(json_extract(NEW.receipt_json, '$.predecessor_aen_event_head_sequence') AS INTEGER) + 1
    AND event.previous_hash = json_extract(NEW.receipt_json, '$.predecessor_aen_event_head_digest')
    AND CAST(event.seq AS TEXT) = json_extract(NEW.receipt_json, '$.admission_event_sequence')
    AND event.event_id = json_extract(NEW.receipt_json, '$.admission_event_id')
    AND event.event_hash = json_extract(NEW.receipt_json, '$.admission_event_hash')
    AND json_extract(NEW.receipt_json, '$.post_admission_aen_event_head_sequence') = CAST(event.seq AS TEXT)
    AND json_extract(NEW.receipt_json, '$.post_admission_aen_event_head_digest') = event.event_hash
    AND event.seq = (SELECT max(head.seq) FROM ledger_events AS head)
)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_CURRENT_BOOT_ANCHOR_ADMISSION_EXACT_CAS_REQUIRED'); END;
CREATE TABLE IF NOT EXISTS sector14_boot_transition_reanchor_bundles (
  bundle_digest TEXT PRIMARY KEY CHECK (length(bundle_digest) = 64 AND bundle_digest NOT GLOB '*[^0-9a-f]*'),
  stale_slot_directive_digest TEXT NOT NULL UNIQUE REFERENCES sector14_durable_slot_directives(directive_digest),
  stale_slot_directive_admission_receipt_digest TEXT NOT NULL REFERENCES sector14_durable_slot_directive_admission_receipts(receipt_digest),
  aggregate_gap_receipt_digest TEXT NOT NULL UNIQUE REFERENCES sector14_aggregate_gap_receipts(receipt_digest),
  boot_transition_digest TEXT NOT NULL UNIQUE REFERENCES sector14_boot_transitions(transition_digest),
  current_boot_anchor_digest TEXT NOT NULL UNIQUE REFERENCES sector14_current_boot_cadence_anchors(anchor_digest),
  current_boot_anchor_admission_receipt_digest TEXT NOT NULL UNIQUE REFERENCES sector14_current_boot_cadence_anchor_admissions(receipt_digest),
  successor_slot_directive_digest TEXT NOT NULL UNIQUE REFERENCES sector14_durable_slot_directives(directive_digest),
  successor_slot_directive_admission_receipt_digest TEXT NOT NULL REFERENCES sector14_durable_slot_directive_admission_receipts(receipt_digest),
  bundle_json TEXT NOT NULL CHECK (json_valid(bundle_json)), created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sector14_boot_transition_reanchor_admissions (
  receipt_digest TEXT PRIMARY KEY CHECK (length(receipt_digest) = 64 AND receipt_digest NOT GLOB '*[^0-9a-f]*'),
  bundle_digest TEXT NOT NULL UNIQUE REFERENCES sector14_boot_transition_reanchor_bundles(bundle_digest),
  ledger_event_id TEXT NOT NULL UNIQUE REFERENCES ledger_events(event_id),
  ledger_event_hash TEXT NOT NULL UNIQUE CHECK (length(ledger_event_hash) = 64 AND ledger_event_hash NOT GLOB '*[^0-9a-f]*'),
  receipt_json TEXT NOT NULL CHECK (json_valid(receipt_json)), created_at TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS sector14_boot_transition_reanchor_bundle_exact
BEFORE INSERT ON sector14_boot_transition_reanchor_bundles
WHEN (SELECT count(*) FROM json_each(NEW.bundle_json)) <> 26
OR json_extract(NEW.bundle_json, '$.schema') IS NOT 'agng.sector14.boot-transition-reanchor-bundle.v1'
OR json_extract(NEW.bundle_json, '$.assurance_profile') IS NOT 'HOST_ASSISTED_HARDWARE_BACKED_ATTESTATION_NOT_CONFIDENTIAL_TEE'
OR json_extract(NEW.bundle_json, '$.protocol') IS NOT 'AGNG-SECTOR14-BOOT-TRANSITION-REANCHOR/1.0'
OR json_extract(NEW.bundle_json, '$.state') IS NOT 'BOOT_TRANSITION_RED_GAP_REANCHORED'
OR json_extract(NEW.bundle_json, '$.no_public_commitment') IS NOT 1
OR json_extract(NEW.bundle_json, '$.stale_slot_directive_digest') IS NOT NEW.stale_slot_directive_digest
OR json_extract(NEW.bundle_json, '$.stale_slot_directive_admission_receipt_digest') IS NOT NEW.stale_slot_directive_admission_receipt_digest
OR json_extract(NEW.bundle_json, '$.aggregate_gap_receipt_digest') IS NOT NEW.aggregate_gap_receipt_digest
OR json_extract(NEW.bundle_json, '$.boot_transition_digest') IS NOT NEW.boot_transition_digest
OR json_extract(NEW.bundle_json, '$.current_boot_anchor_digest') IS NOT NEW.current_boot_anchor_digest
OR json_extract(NEW.bundle_json, '$.current_boot_anchor_admission_receipt_digest') IS NOT NEW.current_boot_anchor_admission_receipt_digest
OR json_extract(NEW.bundle_json, '$.successor_slot_directive_digest') IS NOT NEW.successor_slot_directive_digest
OR json_extract(NEW.bundle_json, '$.successor_slot_directive_admission_receipt_digest') IS NOT NEW.successor_slot_directive_admission_receipt_digest
OR NOT EXISTS (
  SELECT 1 FROM sector14_durable_slot_directives AS stale
  JOIN sector14_durable_slot_directive_admission_receipts AS stale_admission ON stale_admission.receipt_digest = NEW.stale_slot_directive_admission_receipt_digest
  JOIN sector14_aggregate_gap_receipts AS gap ON gap.receipt_digest = NEW.aggregate_gap_receipt_digest
  JOIN sector14_boot_transitions AS transition ON transition.transition_digest = NEW.boot_transition_digest AND transition.aggregate_gap_receipt_digest = gap.receipt_digest
  JOIN sector14_current_boot_cadence_anchors AS anchor ON anchor.anchor_digest = NEW.current_boot_anchor_digest
  JOIN sector14_current_boot_cadence_anchor_admissions AS anchor_admission ON anchor_admission.receipt_digest = NEW.current_boot_anchor_admission_receipt_digest AND anchor_admission.anchor_digest = anchor.anchor_digest
  JOIN sector14_durable_slot_directives AS successor ON successor.directive_digest = NEW.successor_slot_directive_digest
  JOIN sector14_durable_slot_directive_admission_receipts AS successor_admission ON successor_admission.receipt_digest = NEW.successor_slot_directive_admission_receipt_digest AND successor_admission.directive_digest = successor.directive_digest
  WHERE stale.directive_digest = NEW.stale_slot_directive_digest
    AND stale_admission.directive_digest = stale.directive_digest
    AND gap.reason IN ('REBOOT', 'POWER_CYCLE')
    AND transition.previous_boot_session_id = stale.boot_session_id
    AND anchor.boot_transition_digest = transition.transition_digest AND anchor.aggregate_gap_receipt_digest = gap.receipt_digest
    AND anchor.current_boot_session_id = successor.boot_session_id
    AND successor.binding_id = stale.binding_id AND successor.cadence_index = '1'
    AND json_extract(NEW.bundle_json, '$.host_id') = stale.host_id
    AND json_extract(NEW.bundle_json, '$.binding_id') = stale.binding_id
    AND json_extract(NEW.bundle_json, '$.previous_boot_session_id') = stale.boot_session_id
    AND json_extract(NEW.bundle_json, '$.current_boot_session_id') = successor.boot_session_id
    AND json_extract(NEW.bundle_json, '$.g0_writer_binding_digest') = stale.g0_writer_binding_digest
    AND json_extract(NEW.bundle_json, '$.root_gap_receipt_digests.A0') = gap.a0_gap_receipt_digest
    AND json_extract(NEW.bundle_json, '$.root_gap_receipt_digests.C0') = gap.c0_gap_receipt_digest
    AND json_extract(NEW.bundle_json, '$.root_gap_receipt_digests.G0') = gap.g0_gap_receipt_digest
    AND (SELECT count(*) FROM json_each(json_extract(NEW.bundle_json, '$.root_gap_receipt_digests'))) = 3
    AND (SELECT count(*) FROM json_each(json_extract(NEW.bundle_json, '$.root_gap_receipts'))) = 3
    AND EXISTS (SELECT 1 FROM json_each(json_extract(NEW.bundle_json, '$.root_gap_receipts')) AS item
                WHERE json(item.value) = json((SELECT receipt_json FROM sector14_gap_receipts WHERE receipt_digest = gap.a0_gap_receipt_digest)))
    AND EXISTS (SELECT 1 FROM json_each(json_extract(NEW.bundle_json, '$.root_gap_receipts')) AS item
                WHERE json(item.value) = json((SELECT receipt_json FROM sector14_gap_receipts WHERE receipt_digest = gap.c0_gap_receipt_digest)))
    AND EXISTS (SELECT 1 FROM json_each(json_extract(NEW.bundle_json, '$.root_gap_receipts')) AS item
                WHERE json(item.value) = json((SELECT receipt_json FROM sector14_gap_receipts WHERE receipt_digest = gap.g0_gap_receipt_digest)))
    AND json_extract(anchor.anchor_json, '$.host_id') = stale.host_id
    AND json_extract(anchor.anchor_json, '$.binding_id') = stale.binding_id
    AND json_extract(anchor.anchor_json, '$.previous_boot_session_id') = stale.boot_session_id
    AND json_extract(anchor.anchor_json, '$.current_boot_session_id') = successor.boot_session_id
    AND json_extract(anchor.anchor_json, '$.runtime_binding_digest') = stale.runtime_binding_digest
    AND json_extract(anchor.anchor_json, '$.policy_digest') = stale.policy_digest
    AND json_extract(anchor.anchor_json, '$.g0_writer_binding_digest') = stale.g0_writer_binding_digest
    AND json_extract(anchor.anchor_json, '$.chain_id') = stale.chain_id
    AND json_extract(anchor.anchor_json, '$.finalized_height') = stale.finalized_height
    AND json_extract(anchor.anchor_json, '$.finalized_block_hash') = stale.finalized_block_hash
    AND json_extract(anchor.anchor_json, '$.observed_monotonic_ns') = (SELECT observed_monotonic_ns FROM sector14_gap_receipts WHERE receipt_digest = gap.a0_gap_receipt_digest)
    AND json_extract(anchor.anchor_json, '$.observed_utc') = (SELECT observed_utc FROM sector14_gap_receipts WHERE receipt_digest = gap.a0_gap_receipt_digest)
    AND json_extract(anchor.anchor_json, '$.cadence_anchor_monotonic_ns') = json_extract(anchor.anchor_json, '$.observed_monotonic_ns')
    AND successor.host_binding_digest = json_extract(anchor.anchor_json, '$.host_binding_digest')
    AND successor.runtime_binding_digest = json_extract(anchor.anchor_json, '$.runtime_binding_digest')
    AND successor.policy_digest = json_extract(anchor.anchor_json, '$.policy_digest')
    AND successor.g0_writer_binding_digest = json_extract(anchor.anchor_json, '$.g0_writer_binding_digest')
    AND successor.cadence_anchor_monotonic_ns = json_extract(anchor.anchor_json, '$.cadence_anchor_monotonic_ns')
    AND successor.aen_epoch_id = json_extract(anchor.anchor_json, '$.aen_epoch_id')
    AND successor.aen_fence = json_extract(anchor.anchor_json, '$.aen_fence')
    AND successor.aen_event_head_sequence = json_extract(anchor_admission.receipt_json, '$.post_admission_aen_event_head_sequence')
    AND successor.aen_event_head_digest = json_extract(anchor_admission.receipt_json, '$.post_admission_aen_event_head_digest')
    AND successor.chain_id = json_extract(anchor.anchor_json, '$.chain_id')
    AND successor.finalized_height = json_extract(anchor.anchor_json, '$.finalized_height')
    AND successor.finalized_block_hash = json_extract(anchor.anchor_json, '$.finalized_block_hash')
    AND CAST(successor.deadline_monotonic_ns AS INTEGER) = CAST(json_extract(anchor.anchor_json, '$.cadence_anchor_monotonic_ns') AS INTEGER) + CAST(json_extract(anchor.anchor_json, '$.interval_ns') AS INTEGER)
    AND json(json_extract(NEW.bundle_json, '$.aggregate_gap_receipt')) = json(gap.receipt_json)
    AND json(json_extract(NEW.bundle_json, '$.boot_transition')) = json(transition.transition_json)
    AND json(json_extract(NEW.bundle_json, '$.current_boot_anchor')) = json(anchor.anchor_json)
    AND json(json_extract(NEW.bundle_json, '$.current_boot_anchor_admission_receipt')) = json(anchor_admission.receipt_json)
    AND json(json_extract(NEW.bundle_json, '$.successor_slot_directive')) = json(successor.directive_json)
    AND json(json_extract(NEW.bundle_json, '$.successor_slot_directive_admission_receipt')) = json(successor_admission.receipt_json)
    AND json_extract(NEW.bundle_json, '$.no_public_commitment') IS 1
)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_BOOT_REANCHOR_BUNDLE_EXACT_ATOMIC_JOIN_REQUIRED'); END;
CREATE TRIGGER IF NOT EXISTS sector14_boot_transition_reanchor_admission_exact
BEFORE INSERT ON sector14_boot_transition_reanchor_admissions
WHEN (SELECT count(*) FROM json_each(NEW.receipt_json)) <> 19
OR json_extract(NEW.receipt_json, '$.schema') IS NOT 'agng.sector14.boot-transition-reanchor-admission-receipt.v1'
OR json_extract(NEW.receipt_json, '$.protocol') IS NOT 'AGNG-SECTOR14-BOOT-TRANSITION-REANCHOR-ADMISSION/1.0'
OR json_extract(NEW.receipt_json, '$.state') IS NOT 'BOOT_TRANSITION_REANCHOR_BUNDLE_ADMITTED_CURRENT'
OR json_extract(NEW.receipt_json, '$.bundle_digest') IS NOT NEW.bundle_digest
OR json_extract(NEW.receipt_json, '$.stale_slot_directive_digest') IS NOT (
  SELECT stale_slot_directive_digest FROM sector14_boot_transition_reanchor_bundles
  WHERE bundle_digest = NEW.bundle_digest
)
OR json_extract(NEW.receipt_json, '$.stale_slot_directive_admission_receipt_digest') IS NOT (
  SELECT stale_slot_directive_admission_receipt_digest FROM sector14_boot_transition_reanchor_bundles
  WHERE bundle_digest = NEW.bundle_digest
)
OR json_extract(NEW.receipt_json, '$.successor_slot_directive_digest') IS NOT (
  SELECT successor_slot_directive_digest FROM sector14_boot_transition_reanchor_bundles
  WHERE bundle_digest = NEW.bundle_digest
)
OR json_extract(NEW.receipt_json, '$.successor_slot_directive_admission_receipt_digest') IS NOT (
  SELECT successor_slot_directive_admission_receipt_digest FROM sector14_boot_transition_reanchor_bundles
  WHERE bundle_digest = NEW.bundle_digest
)
OR json_extract(NEW.receipt_json, '$.transaction_mode') IS NOT 'BEGIN_IMMEDIATE'
OR json_extract(NEW.receipt_json, '$.pending_directive_cas') IS NOT 'EXACT_PENDING_TO_CONSUMED'
OR json_extract(NEW.receipt_json, '$.no_public_commitment') IS NOT 1
OR NOT EXISTS (
  SELECT 1 FROM sector14_boot_transition_reanchor_bundles AS bundle
  JOIN sector14_durable_slot_directive_admission_receipts AS successor_admission
    ON successor_admission.receipt_digest = bundle.successor_slot_directive_admission_receipt_digest
  JOIN ledger_events AS event ON event.event_id = NEW.ledger_event_id
  WHERE bundle.bundle_digest = NEW.bundle_digest AND event.event_hash = NEW.ledger_event_hash
    AND event.actor = 'MINI/G0' AND event.event_type = 'SECTOR14_BOOT_TRANSITION_REANCHOR_ADMITTED'
    AND event.subject_type = 'SECTOR14_BOOT_TRANSITION_REANCHOR_BUNDLE'
    AND event.subject_id = bundle.bundle_digest AND event.payload_digest = bundle.bundle_digest
    AND event.seq = (SELECT max(head.seq) FROM ledger_events AS head)
    AND json_extract(NEW.receipt_json, '$.predecessor_aen_event_head_sequence') = successor_admission.post_admission_aen_event_head_sequence
    AND json_extract(NEW.receipt_json, '$.predecessor_aen_event_head_digest') = successor_admission.post_admission_aen_event_head_digest
    AND json_extract(NEW.receipt_json, '$.admission_event_id') = event.event_id
    AND json_extract(NEW.receipt_json, '$.admission_event_sequence') = CAST(event.seq AS TEXT)
    AND json_extract(NEW.receipt_json, '$.admission_event_hash') = event.event_hash
    AND event.seq = CAST(json_extract(NEW.receipt_json, '$.predecessor_aen_event_head_sequence') AS INTEGER) + 1
    AND event.previous_hash = json_extract(NEW.receipt_json, '$.predecessor_aen_event_head_digest')
    AND json_extract(NEW.receipt_json, '$.post_admission_aen_event_head_sequence') = CAST(event.seq AS TEXT)
    AND json_extract(NEW.receipt_json, '$.post_admission_aen_event_head_digest') = event.event_hash
    AND json_extract(NEW.receipt_json, '$.g0_writer_binding_digest') = successor_admission.g0_writer_binding_digest
)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_BOOT_REANCHOR_ADMISSION_CAS_REQUIRED'); END;
-- SQLite has no typed reboot advancement record that atomically consumes the
-- stale pending directive while admitting the fresh-boot successor.  Do not
-- allow the bundle tables to create two simultaneously current directives.
-- The measured adapter-owned `atomicBootTransitionReanchor` primitive is the
-- only authorized writer until that successor migration exists.
CREATE TRIGGER IF NOT EXISTS sector14_boot_reanchor_requires_adapter_owned_atomic_primitive
BEFORE INSERT ON sector14_boot_transition_reanchor_bundles
WHEN 1
BEGIN SELECT RAISE(ABORT, 'SECTOR14_BOOT_REANCHOR_REQUIRES_ADAPTER_OWNED_ATOMIC_PRIMITIVE'); END;
CREATE TRIGGER IF NOT EXISTS sector14_boot_reanchor_admission_requires_adapter_owned_atomic_primitive
BEFORE INSERT ON sector14_boot_transition_reanchor_admissions
WHEN 1
BEGIN SELECT RAISE(ABORT, 'SECTOR14_BOOT_REANCHOR_REQUIRES_ADAPTER_OWNED_ATOMIC_PRIMITIVE'); END;
CREATE TRIGGER IF NOT EXISTS sector14_current_boot_cadence_anchors_no_update BEFORE UPDATE ON sector14_current_boot_cadence_anchors BEGIN SELECT RAISE(ABORT, 'sector14 current boot anchors are append-only'); END;
CREATE TRIGGER IF NOT EXISTS sector14_current_boot_cadence_anchors_no_delete BEFORE DELETE ON sector14_current_boot_cadence_anchors BEGIN SELECT RAISE(ABORT, 'sector14 current boot anchors are append-only'); END;
CREATE TRIGGER IF NOT EXISTS sector14_current_boot_cadence_anchor_admissions_no_update BEFORE UPDATE ON sector14_current_boot_cadence_anchor_admissions BEGIN SELECT RAISE(ABORT, 'sector14 current boot anchor admissions are append-only'); END;
CREATE TRIGGER IF NOT EXISTS sector14_current_boot_cadence_anchor_admissions_no_delete BEFORE DELETE ON sector14_current_boot_cadence_anchor_admissions BEGIN SELECT RAISE(ABORT, 'sector14 current boot anchor admissions are append-only'); END;
CREATE TRIGGER IF NOT EXISTS sector14_boot_transition_reanchor_bundles_no_update BEFORE UPDATE ON sector14_boot_transition_reanchor_bundles BEGIN SELECT RAISE(ABORT, 'sector14 boot reanchor bundles are append-only'); END;
CREATE TRIGGER IF NOT EXISTS sector14_boot_transition_reanchor_bundles_no_delete BEFORE DELETE ON sector14_boot_transition_reanchor_bundles BEGIN SELECT RAISE(ABORT, 'sector14 boot reanchor bundles are append-only'); END;
CREATE TRIGGER IF NOT EXISTS sector14_boot_transition_reanchor_admissions_no_update BEFORE UPDATE ON sector14_boot_transition_reanchor_admissions BEGIN SELECT RAISE(ABORT, 'sector14 boot reanchor admissions are append-only'); END;
CREATE TRIGGER IF NOT EXISTS sector14_boot_transition_reanchor_admissions_no_delete BEFORE DELETE ON sector14_boot_transition_reanchor_admissions BEGIN SELECT RAISE(ABORT, 'sector14 boot reanchor admissions are append-only'); END;

-- `INSERT OR REPLACE` is implemented as a conflicting-row DELETE followed by
-- an INSERT.  SQLite may suppress the DELETE triggers when
-- `recursive_triggers` is disabled, so every constitutional identity also has
-- a BEFORE INSERT collision guard.  These guards are deliberately independent
-- of the connection pragma: a caller cannot turn an append-only record or a
-- state-machine identity into an in-place replacement by changing PRAGMAs.
CREATE TRIGGER IF NOT EXISTS sector14_owner_requests_no_replace
BEFORE INSERT ON owner_requests
WHEN EXISTS (SELECT 1 FROM owner_requests WHERE request_id = NEW.request_id)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_OWNER_REQUEST_REPLACE_FORBIDDEN'); END;

CREATE TRIGGER IF NOT EXISTS sector14_owner_authorizations_no_replace
BEFORE INSERT ON owner_authorizations
WHEN EXISTS (SELECT 1 FROM owner_authorizations WHERE authorization_id = NEW.authorization_id)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_OWNER_AUTHORIZATION_REPLACE_FORBIDDEN'); END;

CREATE TRIGGER IF NOT EXISTS sector14_ledger_events_no_replace
BEFORE INSERT ON ledger_events
WHEN EXISTS (
  SELECT 1 FROM ledger_events
  WHERE seq = NEW.seq OR event_id = NEW.event_id OR event_hash = NEW.event_hash
)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_LEDGER_EVENT_REPLACE_FORBIDDEN'); END;

-- Every ledger event is an append-only constitutional predecessor.  This is
-- deliberately stronger than a per-reference check: a transaction must not
-- race a reference insert with mutation of the event it is about to consume.
CREATE TRIGGER IF NOT EXISTS sector14_ledger_events_no_update
BEFORE UPDATE ON ledger_events
BEGIN SELECT RAISE(ABORT, 'SECTOR14_LEDGER_EVENT_UPDATE_FORBIDDEN'); END;

CREATE TRIGGER IF NOT EXISTS sector14_ledger_events_no_delete
BEFORE DELETE ON ledger_events
BEGIN SELECT RAISE(ABORT, 'SECTOR14_LEDGER_EVENT_DELETE_FORBIDDEN'); END;

CREATE TRIGGER IF NOT EXISTS sector14_protocol_control_no_replace
BEFORE INSERT ON sector14_protocol_control
WHEN EXISTS (SELECT 1 FROM sector14_protocol_control WHERE singleton_id = NEW.singleton_id)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_PROTOCOL_CONTROL_REPLACE_FORBIDDEN'); END;

CREATE TRIGGER IF NOT EXISTS sector14_host_bindings_no_replace
BEFORE INSERT ON sector14_host_bindings
WHEN EXISTS (
  SELECT 1 FROM sector14_host_bindings
  WHERE binding_id = NEW.binding_id
     OR binding_digest = NEW.binding_digest
     OR public_key_spki_sha256 = NEW.public_key_spki_sha256
)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_HOST_BINDING_REPLACE_FORBIDDEN'); END;

CREATE TRIGGER IF NOT EXISTS sector14_root_activation_approvals_no_replace
BEFORE INSERT ON sector14_root_activation_approvals
WHEN EXISTS (
  SELECT 1 FROM sector14_root_activation_approvals
  WHERE approval_digest = NEW.approval_digest
     OR (binding_id = NEW.binding_id AND root_id = NEW.root_id)
)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_ROOT_APPROVAL_REPLACE_FORBIDDEN'); END;

CREATE TRIGGER IF NOT EXISTS sector14_enforcement_admissions_no_replace
BEFORE INSERT ON sector14_enforcement_admissions
WHEN EXISTS (
  SELECT 1 FROM sector14_enforcement_admissions
  WHERE enforcement_admission_digest = NEW.enforcement_admission_digest
     OR activation_candidate_digest = NEW.activation_candidate_digest
     OR binding_id = NEW.binding_id
)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_ENFORCEMENT_ADMISSION_REPLACE_FORBIDDEN'); END;

CREATE TRIGGER IF NOT EXISTS sector14_cutover_preparations_no_replace
BEFORE INSERT ON sector14_cutover_preparations
WHEN EXISTS (
  SELECT 1 FROM sector14_cutover_preparations
  WHERE preparation_digest = NEW.preparation_digest
     OR preparation_id = NEW.preparation_id
     OR enforcement_admission_digest = NEW.enforcement_admission_digest
     OR binding_id = NEW.binding_id
)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_CUTOVER_PREPARATION_REPLACE_FORBIDDEN'); END;

CREATE TRIGGER IF NOT EXISTS sector14_cutover_convergence_no_replace
BEFORE INSERT ON sector14_cutover_convergence_receipts
WHEN EXISTS (
  SELECT 1 FROM sector14_cutover_convergence_receipts
  WHERE receipt_digest = NEW.receipt_digest
     OR receipt_id = NEW.receipt_id
     OR (preparation_digest = NEW.preparation_digest AND state = NEW.state)
     OR (preparation_digest = NEW.preparation_digest AND receipt_sequence = NEW.receipt_sequence)
)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_CUTOVER_CONVERGENCE_REPLACE_FORBIDDEN'); END;

CREATE TRIGGER IF NOT EXISTS sector14_authorization_state_events_no_replace
BEFORE INSERT ON sector14_authorization_state_events
WHEN EXISTS (
  SELECT 1 FROM sector14_authorization_state_events
  WHERE state_event_digest = NEW.state_event_digest
     OR (authorization_id = NEW.authorization_id AND state_sequence = NEW.state_sequence)
     OR (authorization_id = NEW.authorization_id AND previous_state_event_digest = NEW.previous_state_event_digest)
)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_AUTHORIZATION_STATE_REPLACE_FORBIDDEN'); END;

CREATE TRIGGER IF NOT EXISTS sector14_authorization_revocations_no_replace
BEFORE INSERT ON sector14_authorization_revocation_directives
WHEN EXISTS (
  SELECT 1 FROM sector14_authorization_revocation_directives
  WHERE wrapper_digest = NEW.wrapper_digest
     OR directive_digest = NEW.directive_digest
     OR (authorization_id = NEW.authorization_id AND state_sequence = NEW.state_sequence)
)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_AUTHORIZATION_REVOCATION_REPLACE_FORBIDDEN'); END;

CREATE TRIGGER IF NOT EXISTS sector14_authorization_status_no_replace
BEFORE INSERT ON sector14_authorization_status_receipts
WHEN EXISTS (
  SELECT 1 FROM sector14_authorization_status_receipts
  WHERE receipt_digest = NEW.receipt_digest
     OR (purpose = NEW.purpose
         AND effect_subject_digest = NEW.effect_subject_digest
         AND checked_boot_session_id = NEW.checked_boot_session_id
         AND checked_monotonic_ns = NEW.checked_monotonic_ns)
)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_AUTHORIZATION_STATUS_REPLACE_FORBIDDEN'); END;

CREATE TRIGGER IF NOT EXISTS sector14_durable_slot_directives_no_replace
BEFORE INSERT ON sector14_durable_slot_directives
WHEN EXISTS (
  SELECT 1 FROM sector14_durable_slot_directives
  WHERE directive_digest = NEW.directive_digest
     OR slot_id = NEW.slot_id
     OR (host_id = NEW.host_id
         AND boot_session_id = NEW.boot_session_id
         AND cadence_index = NEW.cadence_index)
)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_DURABLE_SLOT_DIRECTIVE_REPLACE_FORBIDDEN'); END;

CREATE TRIGGER IF NOT EXISTS sector14_durable_slot_directive_admissions_no_replace
BEFORE INSERT ON sector14_durable_slot_directive_admission_receipts
WHEN EXISTS (
  SELECT 1 FROM sector14_durable_slot_directive_admission_receipts
  WHERE receipt_digest = NEW.receipt_digest
     OR directive_digest = NEW.directive_digest
     OR advancement_event_id = NEW.advancement_event_id
     OR advancement_event_hash = NEW.advancement_event_hash
     OR admission_event_id = NEW.admission_event_id
     OR admission_event_hash = NEW.admission_event_hash
)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_DURABLE_SLOT_DIRECTIVE_ADMISSION_REPLACE_FORBIDDEN'); END;

CREATE TRIGGER IF NOT EXISTS sector14_predecessor_anchor_validations_no_replace
BEFORE INSERT ON sector14_predecessor_anchor_validation_admissions
WHEN EXISTS (
  SELECT 1 FROM sector14_predecessor_anchor_validation_admissions
  WHERE validation_admission_digest = NEW.validation_admission_digest
     OR anchor_digest = NEW.anchor_digest
     OR binding_id = NEW.binding_id
     OR enforcement_admission_record_digest = NEW.enforcement_admission_record_digest
     OR ledger_event_id = NEW.ledger_event_id
     OR ledger_event_hash = NEW.ledger_event_hash
)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_PREDECESSOR_ANCHOR_VALIDATION_REPLACE_FORBIDDEN'); END;

CREATE TRIGGER IF NOT EXISTS sector14_predecessor_anchor_adoptions_no_replace
BEFORE INSERT ON sector14_predecessor_anchor_adoptions
WHEN EXISTS (
  SELECT 1 FROM sector14_predecessor_anchor_adoptions
  WHERE adoption_digest = NEW.adoption_digest
     OR anchor_digest = NEW.anchor_digest
     OR validation_admission_digest = NEW.validation_admission_digest
     OR binding_id = NEW.binding_id
     OR enforcement_admission_record_digest = NEW.enforcement_admission_record_digest
     OR ledger_event_id = NEW.ledger_event_id
     OR ledger_event_hash = NEW.ledger_event_hash
)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_PREDECESSOR_ANCHOR_ADOPTION_REPLACE_FORBIDDEN'); END;

CREATE TRIGGER IF NOT EXISTS sector14_adopted_predecessor_anchors_no_replace
BEFORE INSERT ON sector14_adopted_predecessor_finality_anchors
WHEN EXISTS (
  SELECT 1 FROM sector14_adopted_predecessor_finality_anchors
  WHERE anchor_digest = NEW.anchor_digest
     OR binding_id = NEW.binding_id
     OR enforcement_admission_record_digest = NEW.enforcement_admission_record_digest
     OR predecessor_anchor_validation_admission_digest = NEW.predecessor_anchor_validation_admission_digest
     OR predecessor_anchor_adoption_event_digest = NEW.predecessor_anchor_adoption_event_digest
     OR ledger_event_id = NEW.ledger_event_id
     OR ledger_event_hash = NEW.ledger_event_hash
)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_ADOPTED_PREDECESSOR_ANCHOR_REPLACE_FORBIDDEN'); END;

CREATE TRIGGER IF NOT EXISTS sector14_finality_ancestry_validations_no_replace
BEFORE INSERT ON sector14_finality_ancestry_validation_admissions
WHEN EXISTS (
  SELECT 1 FROM sector14_finality_ancestry_validation_admissions
  WHERE validation_admission_digest = NEW.validation_admission_digest
     OR directive_digest = NEW.directive_digest
     OR ledger_event_id = NEW.ledger_event_id
     OR ledger_event_hash = NEW.ledger_event_hash
     OR (directive_digest = NEW.directive_digest
         AND source_kind = NEW.source_kind AND source_digest = NEW.source_digest)
)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_FINALITY_ANCESTRY_VALIDATION_REPLACE_FORBIDDEN'); END;

CREATE TRIGGER IF NOT EXISTS sector14_slot_execution_bindings_no_replace
BEFORE INSERT ON sector14_slot_execution_binding_receipts
WHEN EXISTS (
  SELECT 1 FROM sector14_slot_execution_binding_receipts
  WHERE receipt_digest = NEW.receipt_digest
     OR directive_digest = NEW.directive_digest
     OR directive_admission_receipt_digest = NEW.directive_admission_receipt_digest
     OR finality_ancestry_validation_admission_digest = NEW.finality_ancestry_validation_admission_digest
     OR ledger_event_id = NEW.ledger_event_id
     OR ledger_event_hash = NEW.ledger_event_hash
)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_SLOT_EXECUTION_BINDING_REPLACE_FORBIDDEN'); END;

CREATE TRIGGER IF NOT EXISTS sector14_slot_execution_provenance_no_replace
BEFORE INSERT ON sector14_slot_execution_provenance_evidence
WHEN EXISTS (
  SELECT 1 FROM sector14_slot_execution_provenance_evidence
  WHERE evidence_digest = NEW.evidence_digest
     OR execution_receipt_digest = NEW.execution_receipt_digest
     OR directive_digest = NEW.directive_digest
     OR finality_ancestry_validation_admission_digest = NEW.finality_ancestry_validation_admission_digest
     OR ledger_event_id = NEW.ledger_event_id
     OR ledger_event_hash = NEW.ledger_event_hash
)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_SLOT_EXECUTION_PROVENANCE_REPLACE_FORBIDDEN'); END;

CREATE TRIGGER IF NOT EXISTS sector14_evidence_manifest_slot_bindings_no_replace
BEFORE INSERT ON sector14_evidence_manifest_slot_bindings
WHEN EXISTS (
  SELECT 1 FROM sector14_evidence_manifest_slot_bindings
  WHERE evidence_manifest_digest = NEW.evidence_manifest_digest
     OR slot_id = NEW.slot_id
     OR ledger_event_id = NEW.ledger_event_id
     OR ledger_event_hash = NEW.ledger_event_hash
     OR (slot_directive_digest = NEW.slot_directive_digest
         AND slot_execution_binding_receipt_digest = NEW.slot_execution_binding_receipt_digest)
)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_EVIDENCE_MANIFEST_SLOT_BINDING_REPLACE_FORBIDDEN'); END;

CREATE TRIGGER IF NOT EXISTS sector14_attestation_slots_no_replace
BEFORE INSERT ON sector14_attestation_slots
WHEN EXISTS (
  SELECT 1 FROM sector14_attestation_slots
  WHERE (slot_id = NEW.slot_id AND root_id = NEW.root_id)
     OR (root_id = NEW.root_id AND sequence = NEW.sequence)
     OR (root_id = NEW.root_id AND challenge_nonce = NEW.challenge_nonce)
)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_ATTESTATION_SLOT_REPLACE_FORBIDDEN'); END;

CREATE TRIGGER IF NOT EXISTS sector14_prechecks_no_replace
BEFORE INSERT ON sector14_precheck_receipts
WHEN EXISTS (
  SELECT 1 FROM sector14_precheck_receipts
  WHERE receipt_digest = NEW.receipt_digest
     OR (slot_id = NEW.slot_id AND root_id = NEW.root_id)
)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_PRECHECK_REPLACE_FORBIDDEN'); END;

CREATE TRIGGER IF NOT EXISTS sector14_postchecks_no_replace
BEFORE INSERT ON sector14_postcheck_receipts
WHEN EXISTS (
  SELECT 1 FROM sector14_postcheck_receipts
  WHERE receipt_digest = NEW.receipt_digest
     OR (slot_id = NEW.slot_id AND root_id = NEW.root_id)
)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_POSTCHECK_REPLACE_FORBIDDEN'); END;

CREATE TRIGGER IF NOT EXISTS sector14_hardware_attestations_no_replace
BEFORE INSERT ON sector14_hardware_attestations
WHEN EXISTS (
  SELECT 1 FROM sector14_hardware_attestations
  WHERE attestation_digest = NEW.attestation_digest
     OR (slot_id = NEW.slot_id AND root_id = NEW.root_id)
)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_HARDWARE_ATTESTATION_REPLACE_FORBIDDEN'); END;

CREATE TRIGGER IF NOT EXISTS sector14_slot_clock_no_replace
BEFORE INSERT ON sector14_slot_admission_clock_receipts
WHEN EXISTS (
  SELECT 1 FROM sector14_slot_admission_clock_receipts
  WHERE receipt_digest = NEW.receipt_digest
     OR slot_id = NEW.slot_id
     OR local_triad_digest = NEW.local_triad_digest
)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_SLOT_CLOCK_REPLACE_FORBIDDEN'); END;

CREATE TRIGGER IF NOT EXISTS sector14_slot_directive_advancements_no_replace
BEFORE INSERT ON sector14_slot_directive_advancements
WHEN EXISTS (
  SELECT 1 FROM sector14_slot_directive_advancements
  WHERE advancement_digest = NEW.advancement_digest
     OR consumed_slot_directive_digest = NEW.consumed_slot_directive_digest
     OR slot_id = NEW.slot_id
     OR slot_plan_digest = NEW.slot_plan_digest
     OR slot_admission_clock_receipt_digest = NEW.slot_admission_clock_receipt_digest
     OR successor_slot_directive_digest = NEW.successor_slot_directive_digest
     OR successor_slot_id = NEW.successor_slot_id
)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_SLOT_DIRECTIVE_ADVANCEMENT_REPLACE_FORBIDDEN'); END;

CREATE TRIGGER IF NOT EXISTS sector14_commit_timing_no_replace
BEFORE INSERT ON sector14_commit_timing_receipts
WHEN EXISTS (
  SELECT 1 FROM sector14_commit_timing_receipts
  WHERE receipt_digest = NEW.receipt_digest
     OR (slot_id = NEW.slot_id AND root_id = NEW.root_id)
)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_COMMIT_TIMING_REPLACE_FORBIDDEN'); END;

CREATE TRIGGER IF NOT EXISTS sector14_gap_receipts_no_replace
BEFORE INSERT ON sector14_gap_receipts
WHEN EXISTS (
  SELECT 1 FROM sector14_gap_receipts
  WHERE receipt_digest = NEW.receipt_digest
     OR (root_id = NEW.root_id AND current_slot_id = NEW.current_slot_id)
)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_GAP_RECEIPT_REPLACE_FORBIDDEN'); END;

CREATE TRIGGER IF NOT EXISTS sector14_aggregate_gap_no_replace
BEFORE INSERT ON sector14_aggregate_gap_receipts
WHEN EXISTS (
  SELECT 1 FROM sector14_aggregate_gap_receipts
  WHERE receipt_digest = NEW.receipt_digest
     OR current_slot_id = NEW.current_slot_id
     OR a0_gap_receipt_digest = NEW.a0_gap_receipt_digest
     OR c0_gap_receipt_digest = NEW.c0_gap_receipt_digest
     OR g0_gap_receipt_digest = NEW.g0_gap_receipt_digest
)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_AGGREGATE_GAP_REPLACE_FORBIDDEN'); END;

CREATE TRIGGER IF NOT EXISTS sector14_boot_transitions_no_replace
BEFORE INSERT ON sector14_boot_transitions
WHEN EXISTS (
  SELECT 1 FROM sector14_boot_transitions
  WHERE transition_digest = NEW.transition_digest
     OR aggregate_gap_receipt_digest = NEW.aggregate_gap_receipt_digest
     OR (previous_boot_session_id = NEW.previous_boot_session_id
         AND current_boot_session_id = NEW.current_boot_session_id)
)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_BOOT_TRANSITION_REPLACE_FORBIDDEN'); END;

CREATE TRIGGER IF NOT EXISTS sector14_attestation_event_details_no_replace
BEFORE INSERT ON sector14_attestation_event_details
WHEN EXISTS (
  SELECT 1 FROM sector14_attestation_event_details
  WHERE ledger_event_id = NEW.ledger_event_id OR ledger_event_hash = NEW.ledger_event_hash
)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_ATTESTATION_EVENT_DETAIL_REPLACE_FORBIDDEN'); END;

CREATE TRIGGER IF NOT EXISTS sector14_public_commitments_no_replace
BEFORE INSERT ON sector14_public_commitments
WHEN EXISTS (SELECT 1 FROM sector14_public_commitments WHERE commitment_digest = NEW.commitment_digest)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_PUBLIC_COMMITMENT_REPLACE_FORBIDDEN'); END;

CREATE TRIGGER IF NOT EXISTS sector14_full_finality_no_replace
BEFORE INSERT ON sector14_sector12_5_full_finality_receipts
WHEN EXISTS (
  SELECT 1 FROM sector14_sector12_5_full_finality_receipts
  WHERE receipt_digest = NEW.receipt_digest OR finality_id = NEW.finality_id
)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_FULL_FINALITY_REPLACE_FORBIDDEN'); END;

CREATE TRIGGER IF NOT EXISTS sector14_chain_finality_no_replace
BEFORE INSERT ON sector14_chain_finality_receipts
WHEN EXISTS (
  SELECT 1 FROM sector14_chain_finality_receipts
  WHERE receipt_digest = NEW.receipt_digest
     OR aggregate_commitment_digest = NEW.aggregate_commitment_digest
     OR sector12_5_full_finality_receipt_digest = NEW.sector12_5_full_finality_receipt_digest
)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_CHAIN_FINALITY_REPLACE_FORBIDDEN'); END;

CREATE TRIGGER IF NOT EXISTS sector14_finality_validation_no_replace
BEFORE INSERT ON sector14_finality_validation_admissions
WHEN EXISTS (
  SELECT 1 FROM sector14_finality_validation_admissions
  WHERE validation_admission_digest = NEW.validation_admission_digest
     OR finality_receipt_digest = NEW.finality_receipt_digest
     OR full_sector12_5_receipt_digest = NEW.full_sector12_5_receipt_digest
     OR commitment_digest = NEW.commitment_digest
)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_FINALITY_VALIDATION_REPLACE_FORBIDDEN'); END;

CREATE TRIGGER IF NOT EXISTS sector14_publication_release_subjects_no_replace
BEFORE INSERT ON sector14_publication_release_subjects
WHEN EXISTS (
  SELECT 1 FROM sector14_publication_release_subjects
  WHERE subject_digest = NEW.subject_digest
     OR release_digest = NEW.release_digest
     OR (aggregate_commitment_digest = NEW.aggregate_commitment_digest
         AND release_digest = NEW.release_digest)
)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_PUBLICATION_RELEASE_SUBJECT_REPLACE_FORBIDDEN'); END;

CREATE TRIGGER IF NOT EXISTS sector14_finality_timing_no_replace
BEFORE INSERT ON sector14_finality_timing_receipts
WHEN EXISTS (
  SELECT 1 FROM sector14_finality_timing_receipts
  WHERE receipt_digest = NEW.receipt_digest
     OR aggregate_commitment_digest = NEW.aggregate_commitment_digest
     OR finality_receipt_digest = NEW.finality_receipt_digest
     OR finality_validation_admission_digest = NEW.finality_validation_admission_digest
)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_FINALITY_TIMING_REPLACE_FORBIDDEN'); END;

CREATE TRIGGER IF NOT EXISTS sector14_publication_events_no_replace
BEFORE INSERT ON sector14_publication_events
WHEN EXISTS (
  SELECT 1 FROM sector14_publication_events
  WHERE event_id = NEW.event_id
     OR (commitment_digest = NEW.commitment_digest AND event_ordinal = NEW.event_ordinal)
)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_PUBLICATION_EVENT_REPLACE_FORBIDDEN'); END;

CREATE TRIGGER IF NOT EXISTS sector14_aggregate_admissions_no_replace
BEFORE INSERT ON sector14_aggregate_admissions
WHEN EXISTS (
  SELECT 1 FROM sector14_aggregate_admissions
  WHERE aggregate_admission_digest = NEW.aggregate_admission_digest
     OR local_triad_digest = NEW.local_triad_digest
     OR slot_admission_clock_receipt_digest = NEW.slot_admission_clock_receipt_digest
     OR (slot_id = NEW.slot_id AND binding_id = NEW.binding_id)
     OR (a0_attestation_digest = NEW.a0_attestation_digest
         AND c0_attestation_digest = NEW.c0_attestation_digest
         AND g0_attestation_digest = NEW.g0_attestation_digest)
)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_AGGREGATE_ADMISSION_REPLACE_FORBIDDEN'); END;

CREATE TRIGGER IF NOT EXISTS sector14_final_activation_validation_no_replace
BEFORE INSERT ON sector14_final_activation_validation_receipts
WHEN EXISTS (
  SELECT 1 FROM sector14_final_activation_validation_receipts
  WHERE validation_receipt_digest = NEW.validation_receipt_digest
     OR final_activation_digest = NEW.final_activation_digest
)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_FINAL_ACTIVATION_VALIDATION_REPLACE_FORBIDDEN'); END;

CREATE TRIGGER IF NOT EXISTS sector14_final_activation_records_no_replace
BEFORE INSERT ON sector14_final_activation_records
WHEN EXISTS (
  SELECT 1 FROM sector14_final_activation_records
  WHERE final_activation_digest = NEW.final_activation_digest
     OR registration_receipt_digest = NEW.registration_receipt_digest
     OR registration_g0_transaction_id = NEW.registration_g0_transaction_id
     OR binding_id = NEW.binding_id
)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_FINAL_ACTIVATION_REPLACE_FORBIDDEN'); END;

CREATE TRIGGER IF NOT EXISTS sector14_runtime_state_no_replace
BEFORE INSERT ON sector14_runtime_state
WHEN EXISTS (SELECT 1 FROM sector14_runtime_state WHERE root_id = NEW.root_id)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_RUNTIME_STATE_REPLACE_FORBIDDEN'); END;

CREATE TRIGGER IF NOT EXISTS sector14_runtime_health_observations_no_replace
BEFORE INSERT ON sector14_runtime_health_observations
WHEN EXISTS (
  SELECT 1 FROM sector14_runtime_health_observations
  WHERE observation_digest = NEW.observation_digest
     OR (binding_id = NEW.binding_id AND health_sequence = NEW.health_sequence)
     OR ledger_event_id = NEW.ledger_event_id
     OR ledger_event_hash = NEW.ledger_event_hash
)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_RUNTIME_HEALTH_OBSERVATION_REPLACE_FORBIDDEN'); END;

CREATE TRIGGER IF NOT EXISTS sector14_local_failure_observations_no_replace
BEFORE INSERT ON sector14_local_failure_observations
WHEN EXISTS (
  SELECT 1 FROM sector14_local_failure_observations
  WHERE observation_digest = NEW.observation_digest
     OR ledger_event_id = NEW.ledger_event_id
     OR ledger_event_hash = NEW.ledger_event_hash
     OR (slot_id = NEW.slot_id
         AND error_code = NEW.error_code
         AND observed_monotonic_ns = NEW.observed_monotonic_ns)
)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_LOCAL_FAILURE_OBSERVATION_REPLACE_FORBIDDEN'); END;

CREATE TRIGGER IF NOT EXISTS sector14_current_live_snapshots_no_replace
BEFORE INSERT ON sector14_current_live_state_snapshot_receipts
WHEN EXISTS (
  SELECT 1 FROM sector14_current_live_state_snapshot_receipts
  WHERE receipt_digest = NEW.receipt_digest
     OR (binding_id = NEW.binding_id
         AND observed_boot_session_id = NEW.observed_boot_session_id
         AND observed_monotonic_ns = NEW.observed_monotonic_ns)
)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_CURRENT_LIVE_SNAPSHOT_REPLACE_FORBIDDEN'); END;

CREATE TRIGGER IF NOT EXISTS sector14_current_live_decisions_no_replace
BEFORE INSERT ON sector14_current_live_decisions
WHEN EXISTS (
  SELECT 1 FROM sector14_current_live_decisions
  WHERE decision_digest = NEW.decision_digest
     OR (snapshot_receipt_digest = NEW.snapshot_receipt_digest
         AND authorization_status_receipt_digest = NEW.authorization_status_receipt_digest)
)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_CURRENT_LIVE_DECISION_REPLACE_FORBIDDEN'); END;

CREATE TRIGGER IF NOT EXISTS sector14_current_live_decision_admissions_no_replace
BEFORE INSERT ON sector14_current_live_decision_admission_receipts
WHEN EXISTS (
  SELECT 1 FROM sector14_current_live_decision_admission_receipts
  WHERE receipt_digest = NEW.receipt_digest
     OR decision_digest = NEW.decision_digest
     OR ledger_event_id = NEW.ledger_event_id
     OR ledger_event_hash = NEW.ledger_event_hash
)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_CURRENT_LIVE_DECISION_ADMISSION_REPLACE_FORBIDDEN'); END;

CREATE TRIGGER IF NOT EXISTS sector14_stale_closures_no_replace
BEFORE INSERT ON sector14_stale_slot_directive_gap_closures
WHEN EXISTS (SELECT 1 FROM sector14_stale_slot_directive_gap_closures
             WHERE closure_receipt_digest = NEW.closure_receipt_digest
                OR slot_directive_digest = NEW.slot_directive_digest
                OR aggregate_gap_receipt_digest = NEW.aggregate_gap_receipt_digest
                OR successor_slot_directive_digest = NEW.successor_slot_directive_digest)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_STALE_CLOSURE_REPLACE_FORBIDDEN'); END;

CREATE TRIGGER IF NOT EXISTS sector14_stale_closure_admissions_no_replace
BEFORE INSERT ON sector14_stale_slot_directive_gap_closure_admissions
WHEN EXISTS (SELECT 1 FROM sector14_stale_slot_directive_gap_closure_admissions
             WHERE receipt_digest = NEW.receipt_digest
                OR closure_receipt_digest = NEW.closure_receipt_digest
                OR ledger_event_id = NEW.ledger_event_id
                OR ledger_event_hash = NEW.ledger_event_hash)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_STALE_CLOSURE_ADMISSION_REPLACE_FORBIDDEN'); END;

CREATE TRIGGER IF NOT EXISTS sector14_boot_reanchor_bundles_no_replace
BEFORE INSERT ON sector14_boot_transition_reanchor_bundles
WHEN EXISTS (SELECT 1 FROM sector14_boot_transition_reanchor_bundles
             WHERE bundle_digest = NEW.bundle_digest
                OR stale_slot_directive_digest = NEW.stale_slot_directive_digest
                OR aggregate_gap_receipt_digest = NEW.aggregate_gap_receipt_digest
                OR boot_transition_digest = NEW.boot_transition_digest
                OR current_boot_anchor_digest = NEW.current_boot_anchor_digest
                OR current_boot_anchor_admission_receipt_digest = NEW.current_boot_anchor_admission_receipt_digest
                OR successor_slot_directive_digest = NEW.successor_slot_directive_digest)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_BOOT_REANCHOR_BUNDLE_REPLACE_FORBIDDEN'); END;

CREATE TRIGGER IF NOT EXISTS sector14_boot_reanchor_admissions_no_replace
BEFORE INSERT ON sector14_boot_transition_reanchor_admissions
WHEN EXISTS (SELECT 1 FROM sector14_boot_transition_reanchor_admissions
             WHERE receipt_digest = NEW.receipt_digest
                OR bundle_digest = NEW.bundle_digest
                OR ledger_event_id = NEW.ledger_event_id
                OR ledger_event_hash = NEW.ledger_event_hash)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_BOOT_REANCHOR_ADMISSION_REPLACE_FORBIDDEN'); END;

CREATE TRIGGER IF NOT EXISTS sector14_current_boot_anchor_no_replace
BEFORE INSERT ON sector14_current_boot_cadence_anchors
WHEN EXISTS (SELECT 1 FROM sector14_current_boot_cadence_anchors
             WHERE anchor_digest = NEW.anchor_digest)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_CURRENT_BOOT_ANCHOR_REPLACE_FORBIDDEN'); END;

CREATE TRIGGER IF NOT EXISTS sector14_current_boot_anchor_admission_no_replace
BEFORE INSERT ON sector14_current_boot_cadence_anchor_admissions
WHEN EXISTS (SELECT 1 FROM sector14_current_boot_cadence_anchor_admissions
             WHERE receipt_digest = NEW.receipt_digest
                OR anchor_digest = NEW.anchor_digest
                OR ledger_event_id = NEW.ledger_event_id
                OR ledger_event_hash = NEW.ledger_event_hash)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_CURRENT_BOOT_ANCHOR_ADMISSION_REPLACE_FORBIDDEN'); END;

-- Every input that can alter a signed CURRENT_LIVE read is admitted while its
-- own MINI/G0 event is the ledger head.  This closes the delayed-row form of
-- TOCTOU: an event cannot be prepared, superseded, and applied later without
-- creating an event between the subsequent snapshot and decision.
CREATE TRIGGER IF NOT EXISTS sector14_authorization_state_requires_current_ledger_head
BEFORE INSERT ON sector14_authorization_state_events
WHEN NOT EXISTS (SELECT 1 FROM ledger_events AS event
                 WHERE event.event_id = NEW.ledger_event_id
                   AND event.event_hash = NEW.ledger_event_hash
                   AND event.seq = (SELECT max(head.seq) FROM ledger_events AS head))
BEGIN SELECT RAISE(ABORT, 'SECTOR14_AUTHORIZATION_STATE_REQUIRES_CURRENT_LEDGER_HEAD'); END;
CREATE TRIGGER IF NOT EXISTS sector14_authorization_status_requires_current_ledger_head
BEFORE INSERT ON sector14_authorization_status_receipts
WHEN NOT EXISTS (
  -- The signed status receipt carries the AEN/runtime lineage floor.  Its
  -- local admission is a separate ledger-domain edge and therefore must
  -- point to the real immediately preceding local event, not merely contain
  -- an arbitrary hash supplied by the writer.  The final LIVE registration
  -- then consumes this exact local status event as its predecessor.
  SELECT 1
  FROM ledger_events AS event
  JOIN ledger_events AS predecessor ON predecessor.seq = event.seq - 1
  WHERE event.event_id = NEW.ledger_event_id
    AND event.event_hash = NEW.ledger_event_hash
    AND event.previous_hash = predecessor.event_hash
    AND event.seq = (SELECT max(head.seq) FROM ledger_events AS head)
)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_AUTHORIZATION_STATUS_REQUIRES_CURRENT_LEDGER_HEAD'); END;
CREATE TRIGGER IF NOT EXISTS sector14_root_gap_requires_current_ledger_head
BEFORE INSERT ON sector14_gap_receipts
WHEN NOT EXISTS (SELECT 1 FROM ledger_events AS event
                 WHERE event.event_id = NEW.ledger_event_id
                   AND event.event_hash = NEW.ledger_event_hash
                   AND event.seq = (SELECT max(head.seq) FROM ledger_events AS head))
BEGIN SELECT RAISE(ABORT, 'SECTOR14_ROOT_GAP_REQUIRES_CURRENT_LEDGER_HEAD'); END;
CREATE TRIGGER IF NOT EXISTS sector14_aggregate_gap_requires_current_ledger_head
BEFORE INSERT ON sector14_aggregate_gap_receipts
WHEN NOT EXISTS (SELECT 1 FROM ledger_events AS event
                 WHERE event.event_id = NEW.ledger_event_id
                   AND event.event_hash = NEW.ledger_event_hash
                   AND event.seq = (SELECT max(head.seq) FROM ledger_events AS head))
BEGIN SELECT RAISE(ABORT, 'SECTOR14_AGGREGATE_GAP_REQUIRES_CURRENT_LEDGER_HEAD'); END;
CREATE TRIGGER IF NOT EXISTS sector14_aggregate_admission_requires_current_ledger_head
BEFORE INSERT ON sector14_aggregate_admissions
WHEN NOT EXISTS (SELECT 1 FROM ledger_events AS event
                 WHERE event.event_id = NEW.admission_ledger_event_id
                   AND event.event_hash = NEW.admission_ledger_event_hash
                   AND event.seq = (SELECT max(head.seq) FROM ledger_events AS head))
BEGIN SELECT RAISE(ABORT, 'SECTOR14_AGGREGATE_ADMISSION_REQUIRES_CURRENT_LEDGER_HEAD'); END;
CREATE TRIGGER IF NOT EXISTS sector14_finality_validation_requires_current_ledger_head
BEFORE INSERT ON sector14_finality_validation_admissions
WHEN NOT EXISTS (SELECT 1 FROM ledger_events AS event
                 WHERE event.event_id = NEW.ledger_event_id
                   AND event.event_hash = NEW.ledger_event_hash
                   AND event.seq = (SELECT max(head.seq) FROM ledger_events AS head))
BEGIN SELECT RAISE(ABORT, 'SECTOR14_FINALITY_VALIDATION_REQUIRES_CURRENT_LEDGER_HEAD'); END;
CREATE TRIGGER IF NOT EXISTS sector14_finality_timing_requires_current_ledger_head
BEFORE INSERT ON sector14_finality_timing_receipts
WHEN NOT EXISTS (SELECT 1 FROM ledger_events AS event
                 WHERE event.event_id = NEW.ledger_event_id
                   AND event.event_hash = NEW.ledger_event_hash
                   AND event.seq = (SELECT max(head.seq) FROM ledger_events AS head))
BEGIN SELECT RAISE(ABORT, 'SECTOR14_FINALITY_TIMING_REQUIRES_CURRENT_LEDGER_HEAD'); END;
CREATE TRIGGER IF NOT EXISTS sector14_local_failure_requires_current_ledger_head
BEFORE INSERT ON sector14_local_failure_observations
WHEN NOT EXISTS (SELECT 1 FROM ledger_events AS event
                 WHERE event.event_id = NEW.ledger_event_id
                   AND event.event_hash = NEW.ledger_event_hash
                   AND event.seq = (SELECT max(head.seq) FROM ledger_events AS head))
BEGIN SELECT RAISE(ABORT, 'SECTOR14_LOCAL_FAILURE_REQUIRES_CURRENT_LEDGER_HEAD'); END;
CREATE TRIGGER IF NOT EXISTS sector14_slot_clock_requires_current_ledger_head
BEFORE INSERT ON sector14_slot_admission_clock_receipts
WHEN NOT EXISTS (SELECT 1 FROM ledger_events AS event
                 WHERE event.event_id = NEW.ledger_event_id
                   AND event.event_hash = NEW.ledger_event_hash
                   AND event.seq = (SELECT max(head.seq) FROM ledger_events AS head))
BEGIN SELECT RAISE(ABORT, 'SECTOR14_SLOT_CLOCK_REQUIRES_CURRENT_LEDGER_HEAD'); END;
CREATE TRIGGER IF NOT EXISTS sector14_public_commitment_requires_current_ledger_head
BEFORE INSERT ON sector14_public_commitments
WHEN NOT EXISTS (SELECT 1 FROM ledger_events AS event
                 WHERE event.event_id = NEW.admission_ledger_event_id
                   AND event.event_hash = NEW.admission_ledger_event_hash
                   AND event.seq = (SELECT max(head.seq) FROM ledger_events AS head))
BEGIN SELECT RAISE(ABORT, 'SECTOR14_PUBLIC_COMMITMENT_REQUIRES_CURRENT_LEDGER_HEAD'); END;
CREATE TRIGGER IF NOT EXISTS sector14_runtime_evidence_advance_requires_current_ledger_head
BEFORE UPDATE ON sector14_runtime_state
WHEN (NEW.last_attestation_digest IS NOT OLD.last_attestation_digest
      OR NEW.last_slot_id IS NOT OLD.last_slot_id
      OR NEW.last_sequence IS NOT OLD.last_sequence)
 AND NOT (
   (NEW.last_continuity_kind = 'ADMITTED_ATTESTATION' AND EXISTS (
     SELECT 1 FROM sector14_hardware_attestations AS attestation
     JOIN ledger_events AS event ON event.event_id = attestation.admission_ledger_event_id
     WHERE attestation.attestation_digest = NEW.last_attestation_digest
       AND event.event_hash = attestation.admission_ledger_event_hash
       AND event.seq = (SELECT max(head.seq) FROM ledger_events AS head)
   ))
   OR
   (NEW.last_continuity_kind = 'ROOT_GAP' AND EXISTS (
     SELECT 1 FROM sector14_gap_receipts AS gap
     JOIN ledger_events AS event ON event.event_id = gap.ledger_event_id
     WHERE gap.receipt_digest = NEW.last_attestation_digest
       AND event.event_hash = gap.ledger_event_hash
       AND event.seq = (SELECT max(head.seq) FROM ledger_events AS head)
   ))
   OR
   -- A late commit-timing receipt is the authoritative RED interpretation of
   -- the *same* admitted hardware attestation.  It is emitted after the
   -- attestation admission, so requiring the latter to remain the ledger head
   -- would make the lawful deadline-expiry transition impossible.  Accept only
   -- this exact current-head timing event, bound all the way back to the slot
   -- and the runtime row being advanced.
   (NEW.last_continuity_kind = 'ADMITTED_ATTESTATION'
    AND NEW.local_state = 'LOCAL_HW_RED'
    AND EXISTS (
      SELECT 1
      FROM sector14_commit_timing_receipts AS timing
      JOIN sector14_hardware_attestations AS attestation
        ON attestation.attestation_digest = timing.attestation_digest
      JOIN sector14_attestation_slots AS slot
        ON slot.slot_id = timing.slot_id AND slot.root_id = timing.root_id
      JOIN ledger_events AS event ON event.event_id = timing.ledger_event_id
      WHERE timing.attestation_digest = NEW.last_attestation_digest
        AND timing.root_id = NEW.root_id
        AND timing.sequence = NEW.last_sequence
        AND timing.next_deadline_monotonic_ns = NEW.next_deadline_monotonic_ns
        AND timing.state = 'LOCAL_HW_RED_COMMIT_DEADLINE_EXPIRED'
        AND attestation.root_id = NEW.root_id
        AND attestation.slot_id = NEW.last_slot_id
        AND slot.sequence = NEW.last_sequence
        AND slot.deadline_monotonic_ns = timing.deadline_monotonic_ns
        AND event.event_hash = timing.ledger_event_hash
        AND event.seq = (SELECT max(head.seq) FROM ledger_events AS head)
    ))
 )
BEGIN SELECT RAISE(ABORT, 'SECTOR14_RUNTIME_EVIDENCE_ADVANCE_REQUIRES_CURRENT_LEDGER_HEAD'); END;

-- Sector 14 owns only its v4 migration identity.  Preserve predecessor
-- migration ownership while preventing a later writer from erasing or
-- relabelling the constitutional schema version, including via REPLACE with
-- recursive triggers disabled.
CREATE TRIGGER IF NOT EXISTS sector14_schema_migration_v4_no_update
BEFORE UPDATE ON schema_migrations
WHEN OLD.version = 4
BEGIN SELECT RAISE(ABORT, 'SECTOR14_SCHEMA_MIGRATION_V4_IMMUTABLE'); END;

CREATE TRIGGER IF NOT EXISTS sector14_schema_migration_v4_no_delete
BEFORE DELETE ON schema_migrations
WHEN OLD.version = 4
BEGIN SELECT RAISE(ABORT, 'SECTOR14_SCHEMA_MIGRATION_V4_IMMUTABLE'); END;

CREATE TRIGGER IF NOT EXISTS sector14_schema_migration_v4_no_replace
BEFORE INSERT ON schema_migrations
WHEN NEW.version = 4 AND EXISTS (SELECT 1 FROM schema_migrations WHERE version = 4)
BEGIN SELECT RAISE(ABORT, 'SECTOR14_SCHEMA_MIGRATION_V4_REPLACE_FORBIDDEN'); END;

INSERT INTO schema_migrations (version, name, applied_at)
VALUES (4, 'sector14_hardware_attestation_successor', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
COMMIT;
