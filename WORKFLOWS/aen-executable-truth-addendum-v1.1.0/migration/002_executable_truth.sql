PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;
PRAGMA synchronous = FULL;
PRAGMA busy_timeout = 5000;

-- This migration is additive to AEN-TRIAD/1.0.0. Applying it creates the
-- candidate structures; protocol activation still requires a successor epoch
-- and a fresh exact-digest Owner authorization.

CREATE TABLE IF NOT EXISTS arm_registry (
  arm_id TEXT PRIMARY KEY,
  arm_name TEXT NOT NULL,
  arm_kind TEXT NOT NULL CHECK (arm_kind IN ('CLOUD_APPLICATION', 'PERSONAL_AGENT_DESKTOP', 'EXPLICIT_FUTURE')),
  parent_arm_id TEXT REFERENCES arm_registry(arm_id),
  namespace_prefix TEXT NOT NULL UNIQUE,
  specification_digest TEXT NOT NULL CHECK (length(specification_digest) = 64),
  status TEXT NOT NULL CHECK (status IN ('PROPOSED', 'RATIFIED', 'ACTIVE', 'PARKED', 'SUPERSEDED')),
  owner_authorization_id TEXT REFERENCES owner_authorizations(authorization_id),
  inherits_credentials INTEGER NOT NULL DEFAULT 0 CHECK (inherits_credentials = 0),
  inherits_active_custody INTEGER NOT NULL DEFAULT 0 CHECK (inherits_active_custody = 0),
  created_at TEXT NOT NULL,
  activated_at TEXT,
  superseded_by_arm_id TEXT REFERENCES arm_registry(arm_id)
);

CREATE TABLE IF NOT EXISTS arm_surfaces (
  arm_id TEXT NOT NULL REFERENCES arm_registry(arm_id),
  resource_key TEXT NOT NULL,
  surface_class TEXT NOT NULL CHECK (surface_class IN ('SOURCE', 'DATA', 'CONTROL', 'RUNTIME', 'PROVIDER', 'LEDGER', 'FILESYSTEM', 'PROCESS', 'HOST')),
  state TEXT NOT NULL CHECK (state IN ('AUDIT_REQUIRED', 'PARKED', 'READ_ONLY', 'ACTIVE', 'UNAVAILABLE')),
  effect_classes_json TEXT NOT NULL,
  evidence_digest TEXT CHECK (evidence_digest IS NULL OR length(evidence_digest) = 64),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (arm_id, resource_key),
  CHECK (resource_key LIKE 'arm:' || arm_id || ':%' OR resource_key LIKE 'shared:%')
);

CREATE TABLE IF NOT EXISTS root_capacity_policies (
  root_id TEXT NOT NULL REFERENCES roots(root_id),
  capacity_class TEXT NOT NULL CHECK (capacity_class IN ('LOCAL_MUTATION', 'EXTERNAL_EFFECT', 'VERIFICATION')),
  max_slots INTEGER NOT NULL CHECK (max_slots >= 0),
  policy_digest TEXT NOT NULL CHECK (length(policy_digest) = 64),
  owner_authorization_id TEXT REFERENCES owner_authorizations(authorization_id),
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  status TEXT NOT NULL DEFAULT 'CANDIDATE' CHECK (status IN ('CANDIDATE', 'ACTIVE', 'SUPERSEDED')),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (root_id, capacity_class)
);

CREATE TABLE IF NOT EXISTS endpoints_v2 (
  endpoint_id TEXT PRIMARY KEY,
  accountable_root TEXT NOT NULL REFERENCES roots(root_id),
  parent_endpoint_id TEXT REFERENCES endpoints_v2(endpoint_id),
  endpoint_kind TEXT NOT NULL CHECK (endpoint_kind IN ('ROOT', 'CHILD', 'BOUNDED_OPTIONAL')),
  endpoint_subject TEXT NOT NULL,
  current_parent_fence INTEGER,
  status TEXT NOT NULL CHECK (status IN ('PROPOSED', 'CURRENT', 'STALE', 'RECUSED', 'REVOKED')),
  attestation_digest TEXT NOT NULL CHECK (length(attestation_digest) = 64),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (accountable_root, endpoint_subject),
  CHECK ((endpoint_kind = 'ROOT' AND parent_endpoint_id IS NULL) OR endpoint_kind <> 'ROOT')
);

CREATE TABLE IF NOT EXISTS delegations_v2 (
  delegation_id TEXT PRIMARY KEY,
  parent_root TEXT NOT NULL REFERENCES roots(root_id),
  endpoint_id TEXT NOT NULL REFERENCES endpoints_v2(endpoint_id),
  parent_delegation_id TEXT REFERENCES delegations_v2(delegation_id),
  allowed_resource_prefixes_json TEXT NOT NULL,
  allowed_operations_json TEXT NOT NULL,
  delegation_digest TEXT NOT NULL UNIQUE CHECK (length(delegation_digest) = 64),
  parent_fence INTEGER NOT NULL,
  owner_authorization_id TEXT REFERENCES owner_authorizations(authorization_id),
  status TEXT NOT NULL CHECK (status IN ('PROPOSED', 'CURRENT', 'SUPERSEDED', 'RECUSED', 'REVOKED')),
  valid_from TEXT NOT NULL,
  valid_until TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS standing_eligibility (
  eligibility_id TEXT PRIMARY KEY,
  accountable_root TEXT NOT NULL REFERENCES roots(root_id),
  endpoint_id TEXT NOT NULL REFERENCES endpoints_v2(endpoint_id),
  delegation_id TEXT NOT NULL REFERENCES delegations_v2(delegation_id),
  arm_id TEXT REFERENCES arm_registry(arm_id),
  resource_pattern TEXT NOT NULL,
  operation TEXT NOT NULL CHECK (operation IN ('READ', 'VERIFY', 'GENERATE_CANDIDATE', 'WRITE', 'EXECUTE', 'CONTROL', 'EFFECT')),
  effect_class TEXT NOT NULL,
  eligibility_digest TEXT NOT NULL UNIQUE CHECK (length(eligibility_digest) = 64),
  owner_authorization_id TEXT REFERENCES owner_authorizations(authorization_id),
  status TEXT NOT NULL CHECK (status IN ('PROPOSED', 'ELIGIBLE', 'SUSPENDED', 'SUPERSEDED', 'REVOKED')),
  valid_from TEXT NOT NULL,
  valid_until TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS resource_epochs (
  resource_key TEXT PRIMARY KEY,
  arm_id TEXT REFERENCES arm_registry(arm_id),
  resource_epoch INTEGER NOT NULL DEFAULT 1 CHECK (resource_epoch >= 1),
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  reservation_state TEXT NOT NULL DEFAULT 'FREE' CHECK (reservation_state IN ('FREE', 'LEASED', 'QUARANTINED')),
  current_pen_id TEXT,
  current_effect_claim_id TEXT,
  updated_at TEXT NOT NULL,
  CHECK (arm_id IS NULL OR resource_key LIKE 'arm:' || arm_id || ':%' OR resource_key LIKE 'shared:%')
);

CREATE TABLE IF NOT EXISTS pen_leases (
  pen_id TEXT PRIMARY KEY,
  legacy_token_id TEXT REFERENCES custody_tokens(token_id),
  task_id TEXT REFERENCES tasks(task_id),
  arm_id TEXT REFERENCES arm_registry(arm_id),
  eligibility_id TEXT NOT NULL REFERENCES standing_eligibility(eligibility_id),
  accountable_root TEXT NOT NULL REFERENCES roots(root_id),
  endpoint_id TEXT NOT NULL REFERENCES endpoints_v2(endpoint_id),
  resource_key TEXT NOT NULL REFERENCES resource_epochs(resource_key),
  operation TEXT NOT NULL CHECK (operation IN ('READ', 'VERIFY', 'GENERATE_CANDIDATE', 'WRITE', 'EXECUTE', 'CONTROL', 'EFFECT')),
  capacity_class TEXT NOT NULL CHECK (capacity_class IN ('LOCAL_MUTATION', 'EXTERNAL_EFFECT', 'VERIFICATION')),
  resource_epoch INTEGER NOT NULL CHECK (resource_epoch >= 1),
  expected_revision INTEGER NOT NULL CHECK (expected_revision >= 0),
  fence INTEGER NOT NULL UNIQUE,
  state TEXT NOT NULL CHECK (state IN ('OFFERED', 'ACCEPTED', 'ACTIVE', 'RELEASED', 'REVOKED', 'CONSUMED', 'QUARANTINED')),
  issued_at TEXT NOT NULL,
  accepted_at TEXT,
  active_at TEXT,
  expires_at TEXT NOT NULL,
  closed_at TEXT,
  terminal_receipt_digest TEXT CHECK (terminal_receipt_digest IS NULL OR length(terminal_receipt_digest) = 64),
  CHECK (arm_id IS NULL OR resource_key LIKE 'arm:' || arm_id || ':%' OR resource_key LIKE 'shared:%')
);

CREATE UNIQUE INDEX IF NOT EXISTS one_exclusive_pen_per_resource_v2
  ON pen_leases(resource_key)
  WHERE operation IN ('WRITE', 'EXECUTE', 'CONTROL', 'EFFECT')
    AND state IN ('OFFERED', 'ACCEPTED', 'ACTIVE', 'QUARANTINED');

CREATE INDEX IF NOT EXISTS pen_capacity_lookup_v2
  ON pen_leases(accountable_root, capacity_class, state);

CREATE TRIGGER IF NOT EXISTS pen_insert_requires_current_resource_v2
BEFORE INSERT ON pen_leases
BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM resource_epochs r
    WHERE r.resource_key = NEW.resource_key
      AND r.resource_epoch = NEW.resource_epoch
      AND r.revision = NEW.expected_revision
      AND r.reservation_state <> 'QUARANTINED'
  ) THEN RAISE(ABORT, 'STALE_RESOURCE_EPOCH_OR_REVISION') END;
END;

CREATE TRIGGER IF NOT EXISTS pen_insert_requires_current_authority_v2
BEFORE INSERT ON pen_leases
BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1
    FROM standing_eligibility e
    JOIN endpoints_v2 ep ON ep.endpoint_id = e.endpoint_id
    JOIN delegations_v2 d ON d.delegation_id = e.delegation_id
    WHERE e.eligibility_id = NEW.eligibility_id
      AND e.accountable_root = NEW.accountable_root
      AND e.endpoint_id = NEW.endpoint_id
      AND (e.arm_id IS NULL OR e.arm_id = NEW.arm_id)
      AND e.operation = NEW.operation
      AND e.status = 'ELIGIBLE'
      AND e.valid_from <= datetime('now')
      AND (e.valid_until IS NULL OR e.valid_until > datetime('now'))
      AND ep.accountable_root = NEW.accountable_root
      AND ep.status = 'CURRENT'
      AND d.parent_root = NEW.accountable_root
      AND d.endpoint_id = NEW.endpoint_id
      AND d.status = 'CURRENT'
      AND d.valid_from <= datetime('now')
      AND (d.valid_until IS NULL OR d.valid_until > datetime('now'))
  ) THEN RAISE(ABORT, 'CURRENT_STANDING_ELIGIBILITY_REQUIRED') END;
END;

CREATE TRIGGER IF NOT EXISTS pen_insert_requires_active_capacity_policy_v2
BEFORE INSERT ON pen_leases
WHEN NEW.state IN ('OFFERED', 'ACCEPTED', 'ACTIVE')
BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM root_capacity_policies p
    WHERE p.root_id = NEW.accountable_root
      AND p.capacity_class = NEW.capacity_class
      AND p.status = 'ACTIVE'
  ) THEN RAISE(ABORT, 'NO_ACTIVE_ROOT_CAPACITY_POLICY') END;
  SELECT CASE WHEN (
    SELECT COUNT(*) FROM pen_leases p
    WHERE p.accountable_root = NEW.accountable_root
      AND p.capacity_class = NEW.capacity_class
      AND p.state IN ('OFFERED', 'ACCEPTED', 'ACTIVE')
  ) >= (
    SELECT max_slots FROM root_capacity_policies c
    WHERE c.root_id = NEW.accountable_root
      AND c.capacity_class = NEW.capacity_class
      AND c.status = 'ACTIVE'
  ) THEN RAISE(ABORT, 'ROOT_CAPACITY_EXHAUSTED') END;
END;

CREATE TRIGGER IF NOT EXISTS pen_update_requires_active_capacity_policy_v2
BEFORE UPDATE OF state ON pen_leases
WHEN NEW.state IN ('OFFERED', 'ACCEPTED', 'ACTIVE')
  AND OLD.state NOT IN ('OFFERED', 'ACCEPTED', 'ACTIVE')
BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM root_capacity_policies p
    WHERE p.root_id = NEW.accountable_root
      AND p.capacity_class = NEW.capacity_class
      AND p.status = 'ACTIVE'
  ) THEN RAISE(ABORT, 'NO_ACTIVE_ROOT_CAPACITY_POLICY') END;
  SELECT CASE WHEN (
    SELECT COUNT(*) FROM pen_leases p
    WHERE p.accountable_root = NEW.accountable_root
      AND p.capacity_class = NEW.capacity_class
      AND p.state IN ('OFFERED', 'ACCEPTED', 'ACTIVE')
      AND p.pen_id <> NEW.pen_id
  ) >= (
    SELECT max_slots FROM root_capacity_policies c
    WHERE c.root_id = NEW.accountable_root
      AND c.capacity_class = NEW.capacity_class
      AND c.status = 'ACTIVE'
  ) THEN RAISE(ABORT, 'ROOT_CAPACITY_EXHAUSTED') END;
END;

CREATE TRIGGER IF NOT EXISTS pen_insert_prevents_read_write_overlap_v2
BEFORE INSERT ON pen_leases
WHEN NEW.state IN ('OFFERED', 'ACCEPTED', 'ACTIVE', 'QUARANTINED')
BEGIN
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM pen_leases p
    WHERE p.resource_key = NEW.resource_key
      AND p.state IN ('OFFERED', 'ACCEPTED', 'ACTIVE', 'QUARANTINED')
      AND (NEW.operation IN ('WRITE', 'EXECUTE', 'CONTROL', 'EFFECT')
        OR p.operation IN ('WRITE', 'EXECUTE', 'CONTROL', 'EFFECT'))
  ) THEN RAISE(ABORT, 'INCOMPATIBLE_ACTIVE_PEN') END;
END;

CREATE TRIGGER IF NOT EXISTS pen_update_prevents_read_write_overlap_v2
BEFORE UPDATE OF state, operation, resource_key ON pen_leases
WHEN NEW.state IN ('OFFERED', 'ACCEPTED', 'ACTIVE', 'QUARANTINED')
BEGIN
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM pen_leases p
    WHERE p.resource_key = NEW.resource_key
      AND p.pen_id <> NEW.pen_id
      AND p.state IN ('OFFERED', 'ACCEPTED', 'ACTIVE', 'QUARANTINED')
      AND (NEW.operation IN ('WRITE', 'EXECUTE', 'CONTROL', 'EFFECT')
        OR p.operation IN ('WRITE', 'EXECUTE', 'CONTROL', 'EFFECT'))
  ) THEN RAISE(ABORT, 'INCOMPATIBLE_ACTIVE_PEN') END;
END;

CREATE TRIGGER IF NOT EXISTS pen_identity_is_immutable_v2
BEFORE UPDATE OF accountable_root, endpoint_id, resource_key, operation, capacity_class,
  resource_epoch, expected_revision, fence, eligibility_id ON pen_leases
WHEN OLD.accountable_root <> NEW.accountable_root
  OR OLD.endpoint_id <> NEW.endpoint_id
  OR OLD.resource_key <> NEW.resource_key
  OR OLD.operation <> NEW.operation
  OR OLD.capacity_class <> NEW.capacity_class
  OR OLD.resource_epoch <> NEW.resource_epoch
  OR OLD.expected_revision <> NEW.expected_revision
  OR OLD.fence <> NEW.fence
  OR OLD.eligibility_id <> NEW.eligibility_id
BEGIN
  SELECT RAISE(ABORT, 'PEN_IDENTITY_IS_IMMUTABLE');
END;

CREATE TRIGGER IF NOT EXISTS pen_state_transition_guard_v2
BEFORE UPDATE OF state ON pen_leases
WHEN NOT (
  (OLD.state = 'OFFERED' AND NEW.state IN ('ACCEPTED', 'RELEASED', 'REVOKED')) OR
  (OLD.state = 'ACCEPTED' AND NEW.state IN ('ACTIVE', 'RELEASED', 'REVOKED', 'QUARANTINED')) OR
  (OLD.state = 'ACTIVE' AND NEW.state IN ('RELEASED', 'REVOKED', 'CONSUMED', 'QUARANTINED')) OR
  (OLD.state = 'QUARANTINED' AND NEW.state IN ('RELEASED', 'REVOKED')) OR
  OLD.state = NEW.state
)
BEGIN
  SELECT RAISE(ABORT, 'INVALID_PEN_STATE_TRANSITION');
END;

CREATE TRIGGER IF NOT EXISTS pen_successful_close_requires_terminal_receipt_v2
BEFORE UPDATE OF state ON pen_leases
WHEN NEW.state IN ('RELEASED', 'CONSUMED')
  AND OLD.state NOT IN ('RELEASED', 'REVOKED', 'CONSUMED')
  AND NEW.terminal_receipt_digest IS NULL
BEGIN
  SELECT RAISE(ABORT, 'TYPED_TERMINAL_RECEIPT_REQUIRED_TO_CLOSE_PEN');
END;

CREATE TRIGGER IF NOT EXISTS exclusive_pen_reserves_resource_v2
AFTER INSERT ON pen_leases
WHEN NEW.operation IN ('WRITE', 'EXECUTE', 'CONTROL', 'EFFECT')
  AND NEW.state IN ('OFFERED', 'ACCEPTED', 'ACTIVE')
BEGIN
  UPDATE resource_epochs
  SET reservation_state = 'LEASED', current_pen_id = NEW.pen_id,
      revision = revision + 1, updated_at = datetime('now')
  WHERE resource_key = NEW.resource_key
    AND resource_epoch = NEW.resource_epoch
    AND revision = NEW.expected_revision;
END;

CREATE TRIGGER IF NOT EXISTS exclusive_pen_quarantines_resource_v2
AFTER UPDATE OF state ON pen_leases
WHEN NEW.state = 'QUARANTINED' AND OLD.state <> 'QUARANTINED'
BEGIN
  UPDATE resource_epochs
  SET reservation_state = 'QUARANTINED', current_pen_id = NEW.pen_id,
      revision = revision + 1, updated_at = datetime('now')
  WHERE resource_key = NEW.resource_key;
END;

CREATE TRIGGER IF NOT EXISTS exclusive_pen_releases_resource_v2
AFTER UPDATE OF state ON pen_leases
WHEN NEW.state IN ('RELEASED', 'REVOKED', 'CONSUMED')
  AND OLD.state NOT IN ('RELEASED', 'REVOKED', 'CONSUMED')
BEGIN
  UPDATE resource_epochs
  SET reservation_state = 'FREE', current_pen_id = NULL, updated_at = datetime('now')
  WHERE resource_key = NEW.resource_key
    AND current_pen_id = NEW.pen_id
    AND reservation_state <> 'QUARANTINED';
END;

CREATE TABLE IF NOT EXISTS content_artifacts (
  artifact_digest TEXT PRIMARY KEY CHECK (length(artifact_digest) = 64),
  arm_id TEXT REFERENCES arm_registry(arm_id),
  producer_root TEXT NOT NULL REFERENCES roots(root_id),
  task_id TEXT REFERENCES tasks(task_id),
  media_type TEXT NOT NULL,
  byte_length INTEGER NOT NULL CHECK (byte_length >= 0),
  storage_uri TEXT NOT NULL,
  provenance_digest TEXT NOT NULL CHECK (length(provenance_digest) = 64),
  manifest_json TEXT NOT NULL,
  admission_class TEXT NOT NULL CHECK (admission_class IN ('CANDIDATE', 'EVIDENCE', 'RELEASE', 'CONTEXT', 'RECEIPT')),
  created_at TEXT NOT NULL
);

CREATE TRIGGER IF NOT EXISTS content_artifacts_no_update_v2
BEFORE UPDATE ON content_artifacts
BEGIN
  SELECT RAISE(ABORT, 'content_artifacts is immutable');
END;

CREATE TRIGGER IF NOT EXISTS content_artifacts_no_delete_v2
BEFORE DELETE ON content_artifacts
BEGIN
  SELECT RAISE(ABORT, 'content_artifacts is immutable');
END;

CREATE TABLE IF NOT EXISTS artifact_edges (
  parent_digest TEXT NOT NULL REFERENCES content_artifacts(artifact_digest),
  child_digest TEXT NOT NULL REFERENCES content_artifacts(artifact_digest),
  edge_type TEXT NOT NULL CHECK (edge_type IN ('DERIVED_FROM', 'VERIFIES', 'JOINS', 'SUPERSEDES', 'PACKAGES')),
  edge_receipt_digest TEXT NOT NULL CHECK (length(edge_receipt_digest) = 64),
  created_at TEXT NOT NULL,
  PRIMARY KEY (parent_digest, child_digest, edge_type),
  CHECK (parent_digest <> child_digest)
);

CREATE TABLE IF NOT EXISTS artifact_status_events (
  status_event_id TEXT PRIMARY KEY,
  artifact_digest TEXT NOT NULL REFERENCES content_artifacts(artifact_digest),
  status TEXT NOT NULL CHECK (status IN ('ADMITTED', 'SEALED', 'VERIFIED', 'SUPERSEDED', 'REVOKED')),
  actor_root TEXT REFERENCES roots(root_id),
  owner_authorization_id TEXT REFERENCES owner_authorizations(authorization_id),
  evidence_digest TEXT NOT NULL CHECK (length(evidence_digest) = 64),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS derived_state_observations (
  observation_id TEXT PRIMARY KEY,
  source_artifact_digest TEXT NOT NULL REFERENCES content_artifacts(artifact_digest),
  environment_digest TEXT NOT NULL CHECK (length(environment_digest) = 64),
  dependency_digest TEXT NOT NULL CHECK (length(dependency_digest) = 64),
  derived_artifact_digest TEXT REFERENCES content_artifacts(artifact_digest),
  clean_rebuild INTEGER NOT NULL CHECK (clean_rebuild IN (0, 1)),
  evidence_digest TEXT NOT NULL CHECK (length(evidence_digest) = 64),
  producer_root TEXT NOT NULL REFERENCES roots(root_id),
  verifier_root TEXT REFERENCES roots(root_id),
  observed_at TEXT NOT NULL,
  CHECK (verifier_root IS NULL OR verifier_root <> producer_root)
);

CREATE TABLE IF NOT EXISTS prerequisite_predicates (
  predicate_id TEXT PRIMARY KEY,
  subject_type TEXT NOT NULL CHECK (subject_type IN ('TASK', 'WORK_ORDER', 'EFFECT_CLAIM', 'ARM', 'PROTOCOL')),
  subject_id TEXT NOT NULL,
  predicate_kind TEXT NOT NULL CHECK (predicate_kind IN ('FILE', 'PERMISSION', 'DEPENDENCY', 'ENVIRONMENT', 'SECRET_PRESENCE', 'PROVIDER_STATE', 'CHAIN_STATE', 'OWNER_GATE', 'UPSTREAM_TERMINAL')),
  expected_digest TEXT NOT NULL CHECK (length(expected_digest) = 64),
  freshness_seconds INTEGER NOT NULL CHECK (freshness_seconds >= 0),
  state TEXT NOT NULL CHECK (state IN ('UNVERIFIED', 'VALID', 'INVALID', 'UNAVAILABLE', 'SUPERSEDED')),
  evidence_id TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS evidence_observations_v2 (
  evidence_id TEXT PRIMARY KEY,
  subject_type TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  requirement_key TEXT NOT NULL,
  protocol_epoch_id TEXT NOT NULL REFERENCES epochs(epoch_id),
  resource_epoch INTEGER,
  artifact_digest TEXT REFERENCES content_artifacts(artifact_digest),
  producer_root TEXT NOT NULL REFERENCES roots(root_id),
  verifier_root TEXT REFERENCES roots(root_id),
  observation_state TEXT NOT NULL CHECK (observation_state IN ('VALID', 'INVALID', 'INDETERMINATE', 'SUPERSEDED')),
  evidence_bytes TEXT NOT NULL,
  evidence_digest TEXT NOT NULL CHECK (length(evidence_digest) = 64),
  observed_at TEXT NOT NULL,
  valid_until TEXT,
  CHECK (verifier_root IS NULL OR verifier_root <> producer_root)
);

CREATE TRIGGER IF NOT EXISTS evidence_observations_no_update_v2
BEFORE UPDATE ON evidence_observations_v2
BEGIN
  SELECT RAISE(ABORT, 'evidence_observations_v2 is append-only');
END;

CREATE TRIGGER IF NOT EXISTS evidence_observations_no_delete_v2
BEFORE DELETE ON evidence_observations_v2
BEGIN
  SELECT RAISE(ABORT, 'evidence_observations_v2 is append-only');
END;

CREATE TABLE IF NOT EXISTS terminal_profiles_v2 (
  profile_id TEXT PRIMARY KEY,
  profile_digest TEXT NOT NULL UNIQUE CHECK (length(profile_digest) = 64),
  claim_class TEXT NOT NULL,
  requires_zero_unknown_effects INTEGER NOT NULL DEFAULT 1 CHECK (requires_zero_unknown_effects IN (0, 1)),
  requires_zero_unresolved_core INTEGER NOT NULL DEFAULT 1 CHECK (requires_zero_unresolved_core IN (0, 1)),
  requires_joined_evidence INTEGER NOT NULL DEFAULT 0 CHECK (requires_joined_evidence IN (0, 1)),
  status TEXT NOT NULL CHECK (status IN ('CANDIDATE', 'ACTIVE', 'SUPERSEDED')),
  owner_authorization_id TEXT REFERENCES owner_authorizations(authorization_id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS terminal_requirements_v2 (
  profile_id TEXT NOT NULL REFERENCES terminal_profiles_v2(profile_id),
  requirement_key TEXT NOT NULL,
  required INTEGER NOT NULL DEFAULT 1 CHECK (required IN (0, 1)),
  requires_independent_verifier INTEGER NOT NULL DEFAULT 0 CHECK (requires_independent_verifier IN (0, 1)),
  freshness_seconds INTEGER NOT NULL DEFAULT 0 CHECK (freshness_seconds >= 0),
  PRIMARY KEY (profile_id, requirement_key)
);

CREATE TABLE IF NOT EXISTS terminal_compilations_v2 (
  compilation_id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES terminal_profiles_v2(profile_id),
  subject_type TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  protocol_epoch_id TEXT NOT NULL REFERENCES epochs(epoch_id),
  artifact_digest TEXT REFERENCES content_artifacts(artifact_digest),
  compiled_state TEXT NOT NULL CHECK (compiled_state IN ('GREEN', 'RED', 'BLOCKED', 'QUARANTINED')),
  unresolved_json TEXT NOT NULL,
  map_digest TEXT NOT NULL CHECK (length(map_digest) = 64),
  compiler_root TEXT NOT NULL REFERENCES roots(root_id),
  verifier_root TEXT REFERENCES roots(root_id),
  compiled_at TEXT NOT NULL,
  CHECK (verifier_root IS NULL OR verifier_root <> compiler_root)
);

CREATE TABLE IF NOT EXISTS application_capability_policies (
  policy_id TEXT PRIMARY KEY,
  arm_id TEXT NOT NULL REFERENCES arm_registry(arm_id),
  policy_digest TEXT NOT NULL UNIQUE CHECK (length(policy_digest) = 64),
  auth_claims_digest TEXT NOT NULL CHECK (length(auth_claims_digest) = 64),
  rls_policy_digest TEXT NOT NULL CHECK (length(rls_policy_digest) = 64),
  grants_digest TEXT NOT NULL CHECK (length(grants_digest) = 64),
  operation_schema_digest TEXT NOT NULL CHECK (length(operation_schema_digest) = 64),
  quota_policy_digest TEXT NOT NULL CHECK (length(quota_policy_digest) = 64),
  owner_authorization_id TEXT NOT NULL REFERENCES owner_authorizations(authorization_id),
  status TEXT NOT NULL CHECK (status IN ('CANDIDATE', 'ACTIVE', 'SUSPENDED', 'SUPERSEDED')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS application_capability_uses (
  capability_use_id TEXT PRIMARY KEY,
  policy_id TEXT NOT NULL REFERENCES application_capability_policies(policy_id),
  authenticated_subject_digest TEXT NOT NULL CHECK (length(authenticated_subject_digest) = 64),
  operation TEXT NOT NULL,
  resource_key TEXT NOT NULL,
  request_digest TEXT NOT NULL CHECK (length(request_digest) = 64),
  idempotency_key TEXT NOT NULL UNIQUE,
  state TEXT NOT NULL CHECK (state IN ('ISSUED', 'CONSUMED', 'REJECTED')),
  result_digest TEXT CHECK (result_digest IS NULL OR length(result_digest) = 64),
  issued_at TEXT NOT NULL,
  consumed_at TEXT
);

CREATE TABLE IF NOT EXISTS runtime_capability_policies (
  policy_id TEXT PRIMARY KEY,
  arm_id TEXT NOT NULL REFERENCES arm_registry(arm_id),
  effect_class TEXT NOT NULL,
  target_resource_prefix TEXT NOT NULL,
  input_schema_digest TEXT NOT NULL CHECK (length(input_schema_digest) = 64),
  output_schema_digest TEXT NOT NULL CHECK (length(output_schema_digest) = 64),
  cost_limit_minor_units INTEGER NOT NULL CHECK (cost_limit_minor_units >= 0),
  max_input_bytes INTEGER NOT NULL CHECK (max_input_bytes > 0),
  max_output_bytes INTEGER NOT NULL CHECK (max_output_bytes > 0),
  max_parallel_invocations INTEGER NOT NULL CHECK (max_parallel_invocations > 0),
  idempotency_required INTEGER NOT NULL DEFAULT 1 CHECK (idempotency_required = 1),
  policy_digest TEXT NOT NULL UNIQUE CHECK (length(policy_digest) = 64),
  owner_authorization_id TEXT NOT NULL REFERENCES owner_authorizations(authorization_id),
  status TEXT NOT NULL CHECK (status IN ('CANDIDATE', 'ACTIVE', 'SUSPENDED', 'SUPERSEDED')),
  valid_from TEXT NOT NULL,
  valid_until TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (target_resource_prefix LIKE 'arm:' || arm_id || ':%')
);

CREATE TABLE IF NOT EXISTS runtime_capability_policy_providers (
  policy_id TEXT NOT NULL REFERENCES runtime_capability_policies(policy_id),
  provider_id TEXT NOT NULL CHECK (provider_id IN ('CODEX', 'CLAUDE', 'GROK')),
  PRIMARY KEY (policy_id, provider_id)
);

CREATE TABLE IF NOT EXISTS effect_claims_v2 (
  claim_id TEXT PRIMARY KEY,
  predecessor_claim_id TEXT REFERENCES effect_claims_v2(claim_id),
  arm_id TEXT NOT NULL REFERENCES arm_registry(arm_id),
  task_id TEXT REFERENCES tasks(task_id),
  surface TEXT NOT NULL CHECK (surface IN ('NETLIFY', 'SUPABASE_DATA', 'SUPABASE_CONTROL', 'MODEL_PROVIDER', 'AEN_COSMOS', 'OTHER')),
  effect_class TEXT NOT NULL,
  target_resource TEXT NOT NULL REFERENCES resource_epochs(resource_key),
  pen_id TEXT NOT NULL REFERENCES pen_leases(pen_id),
  provider_id TEXT CHECK (provider_id IS NULL OR provider_id IN ('CODEX', 'CLAUDE', 'GROK')),
  runtime_policy_id TEXT REFERENCES runtime_capability_policies(policy_id),
  candidate_digest TEXT REFERENCES content_artifacts(artifact_digest),
  expected_poststate_json TEXT NOT NULL,
  expected_poststate_digest TEXT NOT NULL CHECK (length(expected_poststate_digest) = 64),
  resource_epoch INTEGER NOT NULL CHECK (resource_epoch >= 1),
  expected_revision INTEGER NOT NULL CHECK (expected_revision >= 0),
  idempotency_key TEXT NOT NULL UNIQUE,
  terminal_profile_id TEXT NOT NULL REFERENCES terminal_profiles_v2(profile_id),
  claim_status TEXT NOT NULL CHECK (claim_status IN ('DRAFT', 'INTENT_RATIFIED', 'CANDIDATE_SEALED', 'PERMITTED', 'ATTEMPTING', 'READBACK_PENDING', 'CLOSED', 'QUARANTINED')),
  intent_authorization_id TEXT REFERENCES owner_authorizations(authorization_id),
  candidate_seal_authorization_id TEXT REFERENCES owner_authorizations(authorization_id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (target_resource LIKE 'arm:' || arm_id || ':%' OR target_resource LIKE 'shared:%')
);

CREATE TRIGGER IF NOT EXISTS effect_claim_insert_requires_exact_pen_v2
BEFORE INSERT ON effect_claims_v2
BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM pen_leases p
    WHERE p.pen_id = NEW.pen_id
      AND p.arm_id = NEW.arm_id
      AND p.resource_key = NEW.target_resource
      AND p.operation = 'EFFECT'
      AND p.capacity_class = 'EXTERNAL_EFFECT'
      AND p.resource_epoch = NEW.resource_epoch
      AND p.expected_revision = NEW.expected_revision
      AND p.state = 'ACTIVE'
  ) THEN RAISE(ABORT, 'EFFECT_CLAIM_REQUIRES_EXACT_ACTIVE_PEN') END;
  SELECT CASE WHEN NEW.claim_status IN ('CANDIDATE_SEALED', 'PERMITTED', 'ATTEMPTING', 'READBACK_PENDING', 'CLOSED', 'QUARANTINED')
    AND NEW.candidate_digest IS NULL
    THEN RAISE(ABORT, 'EXACT_CANDIDATE_REQUIRED') END;
  SELECT CASE WHEN NEW.surface = 'MODEL_PROVIDER' AND (
    NEW.effect_class <> 'MODEL_GENERATION_CANDIDATE_ONLY'
    OR NEW.provider_id IS NULL
    OR NEW.runtime_policy_id IS NULL
  ) THEN RAISE(ABORT, 'MODEL_GENERATION_REQUIRES_PROVIDER_AND_RUNTIME_POLICY') END;
END;

CREATE UNIQUE INDEX IF NOT EXISTS one_active_effect_claim_per_target_v2
  ON effect_claims_v2(target_resource)
  WHERE claim_status IN ('PERMITTED', 'ATTEMPTING', 'READBACK_PENDING', 'QUARANTINED');

CREATE TRIGGER IF NOT EXISTS effect_claim_state_transition_guard_v2
BEFORE UPDATE OF claim_status ON effect_claims_v2
WHEN NOT (
  (OLD.claim_status = 'DRAFT' AND NEW.claim_status = 'INTENT_RATIFIED') OR
  (OLD.claim_status = 'INTENT_RATIFIED' AND NEW.claim_status = 'CANDIDATE_SEALED') OR
  (OLD.claim_status = 'CANDIDATE_SEALED' AND NEW.claim_status = 'PERMITTED') OR
  (OLD.claim_status = 'PERMITTED' AND NEW.claim_status IN ('ATTEMPTING', 'CLOSED', 'QUARANTINED')) OR
  (OLD.claim_status = 'ATTEMPTING' AND NEW.claim_status IN ('READBACK_PENDING', 'CLOSED', 'QUARANTINED')) OR
  (OLD.claim_status = 'READBACK_PENDING' AND NEW.claim_status IN ('CLOSED', 'QUARANTINED')) OR
  (OLD.claim_status = 'QUARANTINED' AND NEW.claim_status IN ('READBACK_PENDING', 'CLOSED')) OR
  OLD.claim_status = NEW.claim_status
)
BEGIN
  SELECT RAISE(ABORT, 'INVALID_EFFECT_CLAIM_TRANSITION');
END;

CREATE TRIGGER IF NOT EXISTS effect_claim_requires_candidate_when_sealed_v2
BEFORE UPDATE OF claim_status ON effect_claims_v2
WHEN NEW.claim_status IN ('CANDIDATE_SEALED', 'PERMITTED', 'ATTEMPTING', 'READBACK_PENDING', 'CLOSED', 'QUARANTINED')
BEGIN
  SELECT CASE WHEN NEW.candidate_digest IS NULL
    THEN RAISE(ABORT, 'EXACT_CANDIDATE_REQUIRED') END;
END;

CREATE TABLE IF NOT EXISTS effect_permits_v2 (
  permit_id TEXT PRIMARY KEY,
  claim_id TEXT NOT NULL UNIQUE REFERENCES effect_claims_v2(claim_id),
  owner_authorization_id TEXT NOT NULL REFERENCES owner_authorizations(authorization_id),
  executor_root TEXT NOT NULL REFERENCES roots(root_id),
  permit_digest TEXT NOT NULL UNIQUE CHECK (length(permit_digest) = 64),
  idempotency_key TEXT NOT NULL UNIQUE,
  resource_epoch INTEGER NOT NULL,
  expected_revision INTEGER NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('ISSUED', 'CLAIMED', 'CONSUMED', 'REVOKED', 'EXPIRED')),
  one_shot INTEGER NOT NULL DEFAULT 1 CHECK (one_shot = 1),
  issued_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  claimed_at TEXT,
  consumed_at TEXT
);

CREATE TRIGGER IF NOT EXISTS effect_permit_binds_exact_claim_v2
BEFORE INSERT ON effect_permits_v2
BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM effect_claims_v2 c
    JOIN pen_leases p ON p.pen_id = c.pen_id
    JOIN resource_epochs r ON r.resource_key = c.target_resource
    WHERE c.claim_id = NEW.claim_id
      AND c.claim_status = 'CANDIDATE_SEALED'
      AND c.candidate_digest IS NOT NULL
      AND c.idempotency_key = NEW.idempotency_key
      AND c.resource_epoch = NEW.resource_epoch
      AND c.expected_revision = NEW.expected_revision
      AND p.accountable_root = NEW.executor_root
      AND p.resource_key = c.target_resource
      AND p.operation = 'EFFECT'
      AND p.capacity_class = 'EXTERNAL_EFFECT'
      AND p.resource_epoch = c.resource_epoch
      AND p.expected_revision = c.expected_revision
      AND p.state = 'ACTIVE'
      AND r.resource_epoch = NEW.resource_epoch
      AND r.revision = NEW.expected_revision + 1
      AND r.reservation_state = 'LEASED'
      AND r.current_pen_id = c.pen_id
      AND (
        c.surface <> 'MODEL_PROVIDER'
        OR EXISTS (
          SELECT 1
          FROM runtime_capability_policies rp
          JOIN runtime_capability_policy_providers rpp ON rpp.policy_id = rp.policy_id
          WHERE rp.policy_id = c.runtime_policy_id
            AND rp.arm_id = c.arm_id
            AND rp.effect_class = c.effect_class
            AND c.target_resource LIKE rp.target_resource_prefix || '%'
            AND rp.owner_authorization_id = NEW.owner_authorization_id
            AND rp.status = 'ACTIVE'
            AND rp.valid_from <= datetime('now')
            AND (rp.valid_until IS NULL OR rp.valid_until > datetime('now'))
            AND rpp.provider_id = c.provider_id
        )
      )
  ) THEN RAISE(ABORT, 'PERMIT_DOES_NOT_BIND_CURRENT_EXACT_CLAIM') END;
END;

CREATE TRIGGER IF NOT EXISTS effect_permit_activates_claim_v2
AFTER INSERT ON effect_permits_v2
WHEN NEW.state IN ('ISSUED', 'CLAIMED')
BEGIN
  UPDATE effect_claims_v2
  SET claim_status = 'PERMITTED', updated_at = datetime('now')
  WHERE claim_id = NEW.claim_id;
END;

CREATE TABLE IF NOT EXISTS effect_attempts_v2 (
  attempt_id TEXT PRIMARY KEY,
  claim_id TEXT NOT NULL UNIQUE REFERENCES effect_claims_v2(claim_id),
  permit_id TEXT NOT NULL UNIQUE REFERENCES effect_permits_v2(permit_id),
  executor_root TEXT NOT NULL REFERENCES roots(root_id),
  idempotency_key TEXT NOT NULL UNIQUE,
  attempt_state TEXT NOT NULL CHECK (attempt_state IN ('NOT_ATTEMPTED', 'ATTEMPTING', 'KNOWN_NONCOMMIT', 'COMMITTED', 'UNKNOWN', 'RECONCILING')),
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  invocation_receipt_digest TEXT CHECK (invocation_receipt_digest IS NULL OR length(invocation_receipt_digest) = 64),
  provider_reference TEXT,
  started_at TEXT,
  updated_at TEXT NOT NULL,
  terminal_at TEXT
);

CREATE TRIGGER IF NOT EXISTS effect_attempt_binds_permit_and_claim_v2
BEFORE INSERT ON effect_attempts_v2
BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM effect_permits_v2 p
    JOIN effect_claims_v2 c ON c.claim_id = p.claim_id
    WHERE p.permit_id = NEW.permit_id
      AND p.claim_id = NEW.claim_id
      AND p.executor_root = NEW.executor_root
      AND p.idempotency_key = NEW.idempotency_key
      AND p.state IN ('ISSUED', 'CLAIMED')
      AND p.expires_at > datetime('now')
      AND c.claim_status = 'PERMITTED'
  ) THEN RAISE(ABORT, 'ATTEMPT_DOES_NOT_BIND_LIVE_PERMIT_AND_CLAIM') END;
END;

CREATE TABLE IF NOT EXISTS effect_state_events_v2 (
  state_event_id TEXT PRIMARY KEY,
  attempt_id TEXT NOT NULL REFERENCES effect_attempts_v2(attempt_id),
  prior_state TEXT,
  new_state TEXT NOT NULL,
  actor_root TEXT REFERENCES roots(root_id),
  evidence_digest TEXT NOT NULL CHECK (length(evidence_digest) = 64),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS quarantine_reservations_v2 (
  reservation_id TEXT PRIMARY KEY,
  resource_key TEXT NOT NULL REFERENCES resource_epochs(resource_key),
  claim_id TEXT NOT NULL REFERENCES effect_claims_v2(claim_id),
  attempt_id TEXT NOT NULL REFERENCES effect_attempts_v2(attempt_id),
  state TEXT NOT NULL CHECK (state IN ('ACTIVE', 'RECONCILED_COMMITTED', 'RECONCILED_NONCOMMIT', 'SUPERSEDED')),
  reason TEXT NOT NULL,
  reconciliation_evidence_digest TEXT CHECK (reconciliation_evidence_digest IS NULL OR length(reconciliation_evidence_digest) = 64),
  release_authorization_id TEXT REFERENCES owner_authorizations(authorization_id),
  created_at TEXT NOT NULL,
  released_at TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS one_active_quarantine_per_resource_v2
  ON quarantine_reservations_v2(resource_key)
  WHERE state = 'ACTIVE';

CREATE TRIGGER IF NOT EXISTS effect_attempt_transition_guard_v2
BEFORE UPDATE OF attempt_state ON effect_attempts_v2
WHEN NOT (
  (OLD.attempt_state = 'NOT_ATTEMPTED' AND NEW.attempt_state = 'ATTEMPTING') OR
  (OLD.attempt_state = 'ATTEMPTING' AND NEW.attempt_state IN ('KNOWN_NONCOMMIT', 'COMMITTED', 'UNKNOWN')) OR
  (OLD.attempt_state = 'UNKNOWN' AND NEW.attempt_state = 'RECONCILING') OR
  (OLD.attempt_state = 'RECONCILING' AND NEW.attempt_state IN ('KNOWN_NONCOMMIT', 'COMMITTED', 'UNKNOWN')) OR
  OLD.attempt_state = NEW.attempt_state
)
BEGIN
  SELECT RAISE(ABORT, 'INVALID_EFFECT_ATTEMPT_TRANSITION');
END;

CREATE TRIGGER IF NOT EXISTS effect_attempt_revision_cas_guard_v2
BEFORE UPDATE OF attempt_state ON effect_attempts_v2
WHEN OLD.attempt_state <> NEW.attempt_state
  AND NEW.revision <> OLD.revision + 1
BEGIN
  SELECT RAISE(ABORT, 'STALE_EFFECT_ATTEMPT_REVISION');
END;

CREATE TRIGGER IF NOT EXISTS effect_attempt_start_requires_live_permit_v2
BEFORE UPDATE OF attempt_state ON effect_attempts_v2
WHEN OLD.attempt_state = 'NOT_ATTEMPTED' AND NEW.attempt_state = 'ATTEMPTING'
BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM effect_permits_v2 p
    JOIN effect_claims_v2 c ON c.claim_id = p.claim_id
    JOIN pen_leases pen ON pen.pen_id = c.pen_id
    JOIN resource_epochs r ON r.resource_key = c.target_resource
    WHERE p.permit_id = NEW.permit_id
      AND p.claim_id = NEW.claim_id
      AND p.state IN ('ISSUED', 'CLAIMED')
      AND p.expires_at > datetime('now')
      AND pen.state = 'ACTIVE'
      AND pen.accountable_root = NEW.executor_root
      AND pen.operation = 'EFFECT'
      AND r.current_pen_id = pen.pen_id
      AND r.reservation_state = 'LEASED'
  ) THEN RAISE(ABORT, 'LIVE_ONE_SHOT_PERMIT_REQUIRED') END;
END;

CREATE TRIGGER IF NOT EXISTS effect_attempt_consumes_permit_v2
AFTER UPDATE OF attempt_state ON effect_attempts_v2
WHEN OLD.attempt_state = 'NOT_ATTEMPTED' AND NEW.attempt_state = 'ATTEMPTING'
BEGIN
  UPDATE effect_permits_v2
  SET state = 'CONSUMED', consumed_at = datetime('now')
  WHERE permit_id = NEW.permit_id;
  UPDATE effect_claims_v2
  SET claim_status = 'ATTEMPTING', updated_at = datetime('now')
  WHERE claim_id = NEW.claim_id;
END;

CREATE TRIGGER IF NOT EXISTS effect_unknown_creates_quarantine_v2
AFTER UPDATE OF attempt_state ON effect_attempts_v2
WHEN NEW.attempt_state = 'UNKNOWN' AND OLD.attempt_state <> 'UNKNOWN'
BEGIN
  INSERT OR IGNORE INTO quarantine_reservations_v2(
    reservation_id, resource_key, claim_id, attempt_id, state, reason, created_at
  )
  SELECT
    'q_' || lower(hex(randomblob(16))),
    c.target_resource,
    c.claim_id,
    NEW.attempt_id,
    'ACTIVE',
    'Effect outcome unknown; independent reconciliation required.',
    datetime('now')
  FROM effect_claims_v2 c
  WHERE c.claim_id = NEW.claim_id;
  UPDATE effect_claims_v2
  SET claim_status = 'QUARANTINED', updated_at = datetime('now')
  WHERE claim_id = NEW.claim_id;
  UPDATE pen_leases
  SET state = 'QUARANTINED', closed_at = datetime('now')
  WHERE pen_id = (SELECT pen_id FROM effect_claims_v2 WHERE claim_id = NEW.claim_id)
    AND state IN ('ACCEPTED', 'ACTIVE');
  UPDATE resource_epochs
  SET reservation_state = 'QUARANTINED', current_effect_claim_id = NEW.claim_id,
      updated_at = datetime('now')
  WHERE resource_key = (SELECT target_resource FROM effect_claims_v2 WHERE claim_id = NEW.claim_id);
END;

CREATE TRIGGER IF NOT EXISTS effect_commit_requires_readback_v2
AFTER UPDATE OF attempt_state ON effect_attempts_v2
WHEN NEW.attempt_state = 'COMMITTED' AND OLD.attempt_state <> 'COMMITTED'
BEGIN
  UPDATE effect_claims_v2
  SET claim_status = 'READBACK_PENDING', updated_at = datetime('now')
  WHERE claim_id = NEW.claim_id;
END;

CREATE TRIGGER IF NOT EXISTS effect_known_noncommit_closes_claim_v2
AFTER UPDATE OF attempt_state ON effect_attempts_v2
WHEN NEW.attempt_state = 'KNOWN_NONCOMMIT' AND OLD.attempt_state <> 'KNOWN_NONCOMMIT'
BEGIN
  UPDATE effect_claims_v2
  SET claim_status = 'CLOSED', updated_at = datetime('now')
  WHERE claim_id = NEW.claim_id;
END;

CREATE TRIGGER IF NOT EXISTS effect_pen_cannot_close_before_claim_terminal_v2
BEFORE UPDATE OF state ON pen_leases
WHEN OLD.operation = 'EFFECT'
  AND (
    NEW.state IN ('RELEASED', 'CONSUMED')
    OR (NEW.state = 'REVOKED' AND OLD.state <> 'QUARANTINED')
  )
  AND EXISTS (
    SELECT 1 FROM effect_claims_v2 c
    WHERE c.pen_id = OLD.pen_id
      AND c.claim_status <> 'CLOSED'
  )
BEGIN
  SELECT RAISE(ABORT, 'ACTIVE_EFFECT_CLAIM_PREVENTS_PEN_CLOSE');
END;

CREATE TABLE IF NOT EXISTS effect_readbacks_v2 (
  readback_id TEXT PRIMARY KEY,
  attempt_id TEXT NOT NULL REFERENCES effect_attempts_v2(attempt_id),
  verifier_root TEXT NOT NULL REFERENCES roots(root_id),
  external_receipt_id TEXT,
  observed_poststate_json TEXT NOT NULL,
  observed_poststate_digest TEXT NOT NULL CHECK (length(observed_poststate_digest) = 64),
  comparison_state TEXT NOT NULL CHECK (comparison_state IN ('MATCH', 'MISMATCH', 'INDETERMINATE')),
  block_height INTEGER,
  app_hash TEXT,
  recovery_proof_digest TEXT CHECK (recovery_proof_digest IS NULL OR length(recovery_proof_digest) = 64),
  observed_at TEXT NOT NULL
);

CREATE TRIGGER IF NOT EXISTS effect_readbacks_no_update_v2
BEFORE UPDATE ON effect_readbacks_v2
BEGIN
  SELECT RAISE(ABORT, 'effect_readbacks_v2 is append-only');
END;

CREATE TRIGGER IF NOT EXISTS effect_readbacks_no_delete_v2
BEFORE DELETE ON effect_readbacks_v2
BEGIN
  SELECT RAISE(ABORT, 'effect_readbacks_v2 is append-only');
END;

CREATE TABLE IF NOT EXISTS broadcast_envelopes_v2 (
  message_id TEXT PRIMARY KEY,
  correlation_id TEXT NOT NULL,
  causation_id TEXT,
  idempotency_key TEXT NOT NULL UNIQUE,
  origin_root TEXT NOT NULL REFERENCES roots(root_id),
  origin_endpoint_id TEXT NOT NULL REFERENCES endpoints_v2(endpoint_id),
  accountable_root TEXT NOT NULL REFERENCES roots(root_id),
  recipients_json TEXT NOT NULL,
  arm_id TEXT REFERENCES arm_registry(arm_id),
  protocol_epoch_id TEXT NOT NULL REFERENCES epochs(epoch_id),
  ledger_head_seq INTEGER NOT NULL CHECK (ledger_head_seq >= 0),
  resource_revisions_json TEXT NOT NULL,
  task_id TEXT REFERENCES tasks(task_id),
  payload_kind TEXT NOT NULL CHECK (payload_kind IN ('CONTEXT_CAPSULE', 'WORK_CANDIDATE', 'EVIDENCE_OFFER', 'RESULT_OFFER', 'CONTROL_REQUEST')),
  package_uri TEXT,
  artifact_digest TEXT REFERENCES content_artifacts(artifact_digest),
  payload_bytes TEXT NOT NULL,
  payload_digest TEXT NOT NULL CHECK (length(payload_digest) = 64),
  authority_digest TEXT NOT NULL CHECK (length(authority_digest) = 64),
  scope_digest TEXT NOT NULL CHECK (length(scope_digest) = 64),
  effect_class TEXT NOT NULL,
  contains_executable_instruction INTEGER NOT NULL DEFAULT 0 CHECK (contains_executable_instruction = 0),
  contains_secret INTEGER NOT NULL DEFAULT 0 CHECK (contains_secret = 0),
  emitted_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TRIGGER IF NOT EXISTS broadcast_envelopes_no_update_v2
BEFORE UPDATE ON broadcast_envelopes_v2
BEGIN
  SELECT RAISE(ABORT, 'broadcast_envelopes_v2 is immutable');
END;

CREATE TRIGGER IF NOT EXISTS broadcast_envelopes_no_delete_v2
BEFORE DELETE ON broadcast_envelopes_v2
BEGIN
  SELECT RAISE(ABORT, 'broadcast_envelopes_v2 is immutable');
END;

CREATE TABLE IF NOT EXISTS broadcast_state_events_v2 (
  event_id TEXT PRIMARY KEY,
  message_id TEXT NOT NULL REFERENCES broadcast_envelopes_v2(message_id),
  recipient_root TEXT NOT NULL REFERENCES roots(root_id),
  state TEXT NOT NULL CHECK (state IN ('EMITTED', 'DELIVERED', 'VERIFIED', 'QUEUED', 'CLAIMED', 'STARTED', 'TERMINAL', 'REJECTED', 'EXPIRED')),
  endpoint_id TEXT REFERENCES endpoints_v2(endpoint_id),
  pen_id TEXT REFERENCES pen_leases(pen_id),
  receipt_digest TEXT NOT NULL CHECK (length(receipt_digest) = 64),
  created_at TEXT NOT NULL,
  UNIQUE (message_id, recipient_root, state)
);

CREATE TABLE IF NOT EXISTS route_amendments_v2 (
  amendment_id TEXT PRIMARY KEY,
  work_order_id TEXT NOT NULL REFERENCES work_orders(work_order_id),
  blocked_path_digest TEXT NOT NULL CHECK (length(blocked_path_digest) = 64),
  proposed_path_digest TEXT NOT NULL CHECK (length(proposed_path_digest) = 64),
  preserved_accountable_office INTEGER NOT NULL CHECK (preserved_accountable_office = 1),
  preserved_forbidden_boundaries INTEGER NOT NULL CHECK (preserved_forbidden_boundaries = 1),
  preserved_effect_class INTEGER NOT NULL CHECK (preserved_effect_class = 1),
  preserved_evidence_predicates INTEGER NOT NULL CHECK (preserved_evidence_predicates = 1),
  preserved_terminal_meaning INTEGER NOT NULL CHECK (preserved_terminal_meaning = 1),
  owner_authorization_id TEXT REFERENCES owner_authorizations(authorization_id),
  verifier_root TEXT NOT NULL REFERENCES roots(root_id),
  evidence_digest TEXT NOT NULL CHECK (length(evidence_digest) = 64),
  status TEXT NOT NULL CHECK (status IN ('PROPOSED', 'VERIFIED', 'ADMITTED', 'REJECTED', 'SUPERSEDED')),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS live_map_snapshots_v2 (
  map_id TEXT PRIMARY KEY,
  protocol_epoch_id TEXT NOT NULL REFERENCES epochs(epoch_id),
  ledger_head_seq INTEGER NOT NULL CHECK (ledger_head_seq >= 0),
  map_json TEXT NOT NULL,
  map_digest TEXT NOT NULL UNIQUE CHECK (length(map_digest) = 64),
  compiler_root TEXT NOT NULL REFERENCES roots(root_id),
  verifier_root TEXT REFERENCES roots(root_id),
  compiled_at TEXT NOT NULL,
  CHECK (verifier_root IS NULL OR verifier_root <> compiler_root)
);

CREATE TRIGGER IF NOT EXISTS live_map_snapshots_no_update_v2
BEFORE UPDATE ON live_map_snapshots_v2
BEGIN
  SELECT RAISE(ABORT, 'live_map_snapshots_v2 is append-only');
END;

CREATE TRIGGER IF NOT EXISTS live_map_snapshots_no_delete_v2
BEFORE DELETE ON live_map_snapshots_v2
BEGIN
  SELECT RAISE(ABORT, 'live_map_snapshots_v2 is append-only');
END;

CREATE INDEX IF NOT EXISTS artifact_task_lookup_v2 ON content_artifacts(task_id, created_at);
CREATE INDEX IF NOT EXISTS evidence_subject_lookup_v2 ON evidence_observations_v2(subject_type, subject_id, requirement_key, observed_at);
CREATE INDEX IF NOT EXISTS effect_claim_target_lookup_v2 ON effect_claims_v2(target_resource, claim_status);
CREATE INDEX IF NOT EXISTS effect_attempt_state_lookup_v2 ON effect_attempts_v2(attempt_state, updated_at);
CREATE INDEX IF NOT EXISTS broadcast_correlation_lookup_v2 ON broadcast_envelopes_v2(correlation_id, emitted_at);
CREATE INDEX IF NOT EXISTS broadcast_state_lookup_v2 ON broadcast_state_events_v2(message_id, recipient_root, created_at);

INSERT OR IGNORE INTO schema_migrations(version, name, applied_at)
VALUES (2, 'executable_truth_addendum', datetime('now'));

INSERT INTO protocol_meta(key, value, updated_at)
VALUES ('candidate_protocol_version', 'AEN-EXECUTABLE-TRUTH/1.1.0', datetime('now'))
ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at;
