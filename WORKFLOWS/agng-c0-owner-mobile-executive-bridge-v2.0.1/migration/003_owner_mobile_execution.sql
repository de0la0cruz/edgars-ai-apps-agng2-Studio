PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS owner_mobile_delegations (
  delegation_id TEXT PRIMARY KEY,
  protocol TEXT NOT NULL,
  decision_public_key_pem TEXT NOT NULL,
  decision_public_key_sha256 TEXT NOT NULL,
  policy_sha256 TEXT NOT NULL,
  effect_registry_sha256 TEXT NOT NULL,
  root_trust_sha256 TEXT NOT NULL,
  allowed_effect_classes_json TEXT NOT NULL,
  max_permit_ttl_seconds INTEGER NOT NULL CHECK(max_permit_ttl_seconds BETWEEN 60 AND 3600),
  state TEXT NOT NULL CHECK(state IN ('ACTIVE', 'REVOKED', 'SUPERSEDED')),
  valid_from_utc TEXT NOT NULL,
  expires_at_utc TEXT NOT NULL,
  owner_authorization_payload_json TEXT NOT NULL,
  owner_signature_b64 TEXT NOT NULL,
  owner_key_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS one_active_owner_mobile_delegation
  ON owner_mobile_delegations(state) WHERE state = 'ACTIVE';

CREATE TABLE IF NOT EXISTS owner_mobile_delegation_revocations (
  revocation_id TEXT PRIMARY KEY,
  delegation_id TEXT NOT NULL UNIQUE REFERENCES owner_mobile_delegations(delegation_id),
  owner_authorization_payload_json TEXT NOT NULL,
  authorization_digest TEXT NOT NULL UNIQUE,
  owner_signature_b64 TEXT NOT NULL,
  owner_key_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS owner_mobile_effect_permits (
  permit_id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL UNIQUE REFERENCES owner_requests(request_id),
  delegation_id TEXT NOT NULL REFERENCES owner_mobile_delegations(delegation_id),
  task_id TEXT NOT NULL REFERENCES tasks(task_id),
  executor_root TEXT NOT NULL CHECK(executor_root IN ('C0', 'A0', 'G0')),
  effect_class TEXT NOT NULL,
  surface TEXT NOT NULL,
  operation TEXT NOT NULL,
  environment TEXT NOT NULL,
  subject_sha256 TEXT NOT NULL,
  target_scope_sha256 TEXT NOT NULL,
  gate_bundle_sha256 TEXT NOT NULL,
  execution_plan_sha256 TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  resource_revision TEXT NOT NULL,
  custody_resource TEXT NOT NULL,
  epoch_id TEXT NOT NULL REFERENCES epochs(epoch_id),
  epoch_fence INTEGER NOT NULL,
  authorized_ledger_head_seq INTEGER NOT NULL,
  authorized_ledger_head_hash TEXT NOT NULL,
  signed_decision_json TEXT NOT NULL,
  signed_decision_sha256 TEXT NOT NULL UNIQUE,
  state TEXT NOT NULL CHECK(state IN (
    'AUTHORIZED', 'CLAIMED', 'DISPATCHED', 'COMMITTED',
    'KNOWN_NONCOMMIT', 'UNKNOWN_QUARANTINED', 'REJECTED'
  )),
  authorized_at TEXT NOT NULL,
  claimed_at TEXT,
  dispatched_at TEXT,
  closed_at TEXT,
  claim_nonce TEXT,
  effect_receipt_sha256 TEXT
);

CREATE INDEX IF NOT EXISTS owner_mobile_effect_permit_state
  ON owner_mobile_effect_permits(state, surface, operation);

CREATE TABLE IF NOT EXISTS owner_mobile_effect_receipts (
  receipt_id TEXT PRIMARY KEY,
  permit_id TEXT NOT NULL REFERENCES owner_mobile_effect_permits(permit_id),
  terminal TEXT NOT NULL CHECK(terminal IN ('COMMITTED', 'KNOWN_NONCOMMIT', 'UNKNOWN_QUARANTINED')),
  execution_exit_code INTEGER,
  execution_stdout_sha256 TEXT,
  execution_stderr_sha256 TEXT,
  readback_json TEXT,
  readback_sha256 TEXT,
  observed_poststate_sha256 TEXT,
  receipt_json TEXT NOT NULL,
  receipt_sha256 TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  UNIQUE(permit_id)
);

INSERT INTO schema_migrations(version, name, applied_at)
SELECT 3, 'owner_mobile_execution_bridge_v2', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE NOT EXISTS (SELECT 1 FROM schema_migrations WHERE version = 3);
