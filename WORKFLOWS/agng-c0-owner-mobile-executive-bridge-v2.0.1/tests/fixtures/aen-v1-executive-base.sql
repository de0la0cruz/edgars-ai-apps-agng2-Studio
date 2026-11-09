PRAGMA foreign_keys = ON;

CREATE TABLE schema_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  applied_at TEXT NOT NULL
);

CREATE TABLE protocol_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE epochs (
  epoch_id TEXT PRIMARY KEY,
  fence INTEGER NOT NULL UNIQUE,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  closed_at TEXT
);

CREATE TABLE roots (
  root_id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  status TEXT NOT NULL,
  endpoint_subject TEXT,
  current_epoch_id TEXT REFERENCES epochs(epoch_id),
  challenge_nonce TEXT,
  challenge_issued_at TEXT,
  challenge_verified_at TEXT,
  last_attested_at TEXT
);

CREATE TABLE owner_requests (
  request_id TEXT PRIMARY KEY,
  request_type TEXT NOT NULL,
  subject_type TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  requested_by TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING',
  payload_json TEXT NOT NULL,
  payload_digest TEXT NOT NULL,
  created_at TEXT NOT NULL,
  decided_at TEXT
);

CREATE TABLE owner_authorizations (
  authorization_id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL REFERENCES owner_requests(request_id),
  decision TEXT NOT NULL,
  scope TEXT NOT NULL,
  reason TEXT,
  authorization_digest TEXT NOT NULL,
  authorization_payload_json TEXT NOT NULL,
  signature_b64 TEXT NOT NULL,
  key_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT
);

CREATE TABLE workflows (
  workflow_id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  intent TEXT NOT NULL,
  status TEXT NOT NULL,
  status_reason TEXT,
  proposed_by TEXT NOT NULL,
  owner_request_id TEXT REFERENCES owner_requests(request_id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE work_orders (
  work_order_id TEXT PRIMARY KEY,
  workflow_id TEXT NOT NULL REFERENCES workflows(workflow_id),
  title TEXT NOT NULL,
  allocation_mode TEXT NOT NULL,
  receipt_quorum INTEGER NOT NULL,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE waves (
  wave_id TEXT PRIMARY KEY,
  work_order_id TEXT NOT NULL REFERENCES work_orders(work_order_id),
  ordinal INTEGER NOT NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE lanes (
  lane_id TEXT PRIMARY KEY,
  wave_id TEXT NOT NULL REFERENCES waves(wave_id),
  lane_key TEXT NOT NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL,
  status_reason TEXT,
  owner_controlled INTEGER NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE tasks (
  task_id TEXT PRIMARY KEY,
  wave_id TEXT NOT NULL REFERENCES waves(wave_id),
  lane_id TEXT NOT NULL REFERENCES lanes(lane_id),
  client_task_key TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  preferred_root TEXT,
  risk TEXT NOT NULL,
  status TEXT NOT NULL,
  critical_path_rank INTEGER NOT NULL,
  receipt_quorum INTEGER NOT NULL,
  result_publication_id TEXT,
  heartbeat_at TEXT,
  owner_hold INTEGER NOT NULL,
  status_reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE custody_tokens (
  token_id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(task_id),
  holder_root TEXT NOT NULL,
  resource TEXT NOT NULL,
  mode TEXT NOT NULL,
  state TEXT NOT NULL,
  epoch_id TEXT NOT NULL REFERENCES epochs(epoch_id),
  fence INTEGER NOT NULL UNIQUE,
  issued_at TEXT NOT NULL,
  accepted_at TEXT,
  expires_at TEXT,
  released_at TEXT,
  acceptance_subject TEXT
);

CREATE TABLE handshakes (
  handshake_id TEXT PRIMARY KEY,
  epoch_id TEXT NOT NULL REFERENCES epochs(epoch_id),
  pair_key TEXT NOT NULL,
  left_root TEXT NOT NULL,
  right_root TEXT NOT NULL,
  proposer_root TEXT NOT NULL,
  validator_root TEXT NOT NULL,
  fence INTEGER NOT NULL UNIQUE,
  state TEXT NOT NULL,
  payload_bytes TEXT NOT NULL,
  payload_digest TEXT NOT NULL,
  created_at TEXT NOT NULL,
  sealed_at TEXT
);

CREATE TABLE readiness_evidence (
  evidence_id TEXT PRIMARY KEY,
  epoch_id TEXT NOT NULL REFERENCES epochs(epoch_id),
  gate TEXT NOT NULL,
  root_id TEXT NOT NULL,
  evidence_bytes TEXT NOT NULL,
  evidence_digest TEXT NOT NULL,
  state TEXT NOT NULL,
  validator_root TEXT,
  created_at TEXT NOT NULL,
  validated_at TEXT
);

CREATE TABLE external_gates (
  surface TEXT NOT NULL,
  gate TEXT NOT NULL,
  state TEXT NOT NULL,
  evidence_digest TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(surface, gate)
);

CREATE TABLE ledger_events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id TEXT NOT NULL UNIQUE,
  previous_hash TEXT NOT NULL,
  event_hash TEXT NOT NULL UNIQUE,
  occurred_at TEXT NOT NULL,
  actor TEXT NOT NULL,
  event_type TEXT NOT NULL,
  subject_type TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  payload_digest TEXT NOT NULL
);

CREATE TRIGGER ledger_events_no_update BEFORE UPDATE ON ledger_events
BEGIN SELECT RAISE(ABORT, 'ledger_events is append-only'); END;

CREATE TRIGGER ledger_events_no_delete BEFORE DELETE ON ledger_events
BEGIN SELECT RAISE(ABORT, 'ledger_events is append-only'); END;

INSERT INTO schema_migrations(version, name, applied_at)
VALUES (1, 'aen_triad_mcp_v1_test_compatibility', '2026-08-14T00:00:00.000Z');
