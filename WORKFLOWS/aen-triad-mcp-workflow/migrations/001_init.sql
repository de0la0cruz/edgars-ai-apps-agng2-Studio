PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;
PRAGMA synchronous = FULL;
PRAGMA busy_timeout = 5000;

CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS protocol_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS epochs (
  epoch_id TEXT PRIMARY KEY,
  fence INTEGER NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('CURRENT', 'SUPERSEDED', 'CLOSED')),
  created_at TEXT NOT NULL,
  closed_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS one_current_epoch ON epochs(status) WHERE status = 'CURRENT';

CREATE TABLE IF NOT EXISTS roots (
  root_id TEXT PRIMARY KEY CHECK (root_id IN ('C0', 'A0', 'G0', 'R0')),
  display_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'UNATTESTED' CHECK (status IN ('UNATTESTED', 'CHALLENGED', 'ATTESTED', 'STALE', 'REVOKED')),
  endpoint_subject TEXT,
  current_epoch_id TEXT REFERENCES epochs(epoch_id),
  challenge_nonce TEXT,
  challenge_issued_at TEXT,
  challenge_verified_at TEXT,
  last_attested_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS unique_current_endpoint_subject
  ON roots(current_epoch_id, endpoint_subject)
  WHERE endpoint_subject IS NOT NULL AND status = 'ATTESTED';

CREATE TABLE IF NOT EXISTS owner_requests (
  request_id TEXT PRIMARY KEY,
  request_type TEXT NOT NULL,
  subject_type TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  requested_by TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED')),
  payload_json TEXT NOT NULL,
  payload_digest TEXT NOT NULL,
  created_at TEXT NOT NULL,
  decided_at TEXT
);

CREATE TABLE IF NOT EXISTS owner_authorizations (
  authorization_id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL REFERENCES owner_requests(request_id),
  decision TEXT NOT NULL CHECK (decision IN ('APPROVE', 'REJECT')),
  scope TEXT NOT NULL,
  reason TEXT,
  authorization_digest TEXT NOT NULL,
  authorization_payload_json TEXT NOT NULL,
  signature_b64 TEXT NOT NULL,
  key_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT
);

CREATE TABLE IF NOT EXISTS workflows (
  workflow_id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  intent TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'APPROVED', 'ACTIVE', 'PAUSED', 'COMPLETED', 'CANCELLED', 'DEAD')),
  status_reason TEXT,
  proposed_by TEXT NOT NULL,
  owner_request_id TEXT REFERENCES owner_requests(request_id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS work_orders (
  work_order_id TEXT PRIMARY KEY,
  workflow_id TEXT NOT NULL REFERENCES workflows(workflow_id),
  title TEXT NOT NULL,
  allocation_mode TEXT NOT NULL DEFAULT 'AUTO_SAFE' CHECK (allocation_mode IN ('AUTO_SAFE', 'OWNER_ONLY')),
  receipt_quorum INTEGER NOT NULL DEFAULT 2 CHECK (receipt_quorum BETWEEN 1 AND 2),
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'APPROVED', 'ACTIVE', 'PAUSED', 'COMPLETED', 'CANCELLED', 'DEAD')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS waves (
  wave_id TEXT PRIMARY KEY,
  work_order_id TEXT NOT NULL REFERENCES work_orders(work_order_id),
  ordinal INTEGER NOT NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'READY', 'ACTIVE', 'BLOCKED', 'PAUSED', 'COMPLETED', 'CANCELLED', 'DEAD')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(work_order_id, ordinal)
);

CREATE TABLE IF NOT EXISTS lanes (
  lane_id TEXT PRIMARY KEY,
  wave_id TEXT NOT NULL REFERENCES waves(wave_id),
  lane_key TEXT NOT NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'ACTIVE', 'BLOCKED', 'PAUSED', 'DEAD', 'COMPLETE')),
  status_reason TEXT,
  owner_controlled INTEGER NOT NULL DEFAULT 1 CHECK (owner_controlled IN (0, 1)),
  updated_at TEXT NOT NULL,
  UNIQUE(wave_id, lane_key)
);

CREATE TABLE IF NOT EXISTS tasks (
  task_id TEXT PRIMARY KEY,
  wave_id TEXT NOT NULL REFERENCES waves(wave_id),
  lane_id TEXT NOT NULL REFERENCES lanes(lane_id),
  client_task_key TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  preferred_root TEXT CHECK (preferred_root IN ('C0', 'A0', 'G0', 'R0')),
  risk TEXT NOT NULL DEFAULT 'LOCAL_LOW' CHECK (risk IN ('LOCAL_LOW', 'LOCAL_HIGH', 'EXTERNAL')),
  status TEXT NOT NULL DEFAULT 'PROPOSED' CHECK (status IN ('PROPOSED', 'WAITING', 'READY', 'CUSTODY_OFFERED', 'CLAIMED', 'RUNNING', 'BLOCKED', 'PAUSED', 'AWAITING_RECEIPTS', 'SUCCEEDED', 'FAILED', 'CANCELLED', 'DEAD')),
  critical_path_rank INTEGER NOT NULL DEFAULT 0,
  receipt_quorum INTEGER NOT NULL DEFAULT 2 CHECK (receipt_quorum BETWEEN 1 AND 2),
  result_publication_id TEXT,
  heartbeat_at TEXT,
  owner_hold INTEGER NOT NULL DEFAULT 0 CHECK (owner_hold IN (0, 1)),
  status_reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(wave_id, client_task_key)
);

CREATE TABLE IF NOT EXISTS task_dependencies (
  task_id TEXT NOT NULL REFERENCES tasks(task_id),
  depends_on_task_id TEXT NOT NULL REFERENCES tasks(task_id),
  PRIMARY KEY(task_id, depends_on_task_id),
  CHECK(task_id <> depends_on_task_id)
);

CREATE TABLE IF NOT EXISTS task_scopes (
  task_id TEXT NOT NULL REFERENCES tasks(task_id),
  resource TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('READ', 'WRITE', 'EXECUTE', 'CONTROL')),
  PRIMARY KEY(task_id, resource, mode)
);

CREATE TABLE IF NOT EXISTS custody_tokens (
  token_id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(task_id),
  holder_root TEXT NOT NULL CHECK (holder_root IN ('C0', 'A0', 'G0', 'R0')),
  resource TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('READ', 'WRITE', 'EXECUTE', 'CONTROL')),
  state TEXT NOT NULL DEFAULT 'OFFERED' CHECK (state IN ('OFFERED', 'ACCEPTED', 'STALE', 'RELEASED', 'REVOKED', 'CONSUMED')),
  epoch_id TEXT NOT NULL REFERENCES epochs(epoch_id),
  fence INTEGER NOT NULL UNIQUE,
  issued_at TEXT NOT NULL,
  accepted_at TEXT,
  expires_at TEXT,
  released_at TEXT,
  acceptance_subject TEXT
);
CREATE INDEX IF NOT EXISTS custody_active_lookup ON custody_tokens(state, resource);

CREATE TABLE IF NOT EXISTS publications (
  publication_id TEXT PRIMARY KEY,
  task_id TEXT REFERENCES tasks(task_id),
  origin_root TEXT NOT NULL CHECK (origin_root IN ('C0', 'A0', 'G0', 'R0')),
  kind TEXT NOT NULL,
  payload_bytes TEXT NOT NULL,
  payload_digest TEXT NOT NULL,
  semantic_outcome_established INTEGER NOT NULL DEFAULT 0 CHECK (semantic_outcome_established = 0),
  custody_transferred INTEGER NOT NULL DEFAULT 0 CHECK (custody_transferred = 0),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS peach_receipts (
  receipt_id TEXT PRIMARY KEY,
  publication_id TEXT NOT NULL REFERENCES publications(publication_id),
  origin_root TEXT NOT NULL CHECK (origin_root IN ('C0', 'A0', 'G0', 'R0')),
  recipient_root TEXT NOT NULL CHECK (recipient_root IN ('C0', 'A0', 'G0', 'R0')),
  stage TEXT NOT NULL CHECK (stage IN ('RECEIVED', 'VERIFIED_ACCEPTED')),
  payload_digest TEXT NOT NULL,
  endpoint_subject TEXT NOT NULL,
  created_at TEXT NOT NULL,
  CHECK(origin_root <> recipient_root),
  UNIQUE(publication_id, recipient_root, stage)
);

CREATE TABLE IF NOT EXISTS handshakes (
  handshake_id TEXT PRIMARY KEY,
  epoch_id TEXT NOT NULL REFERENCES epochs(epoch_id),
  pair_key TEXT NOT NULL,
  left_root TEXT NOT NULL CHECK (left_root IN ('C0', 'A0', 'G0', 'R0')),
  right_root TEXT NOT NULL CHECK (right_root IN ('C0', 'A0', 'G0', 'R0')),
  proposer_root TEXT NOT NULL CHECK (proposer_root IN ('C0', 'A0', 'G0', 'R0')),
  validator_root TEXT NOT NULL CHECK (validator_root IN ('C0', 'A0', 'G0', 'R0')),
  fence INTEGER NOT NULL UNIQUE,
  state TEXT NOT NULL DEFAULT 'PUBLISHED' CHECK (state IN ('PUBLISHED', 'ACKED', 'READBACK_READY', 'SEALED', 'SUPERSEDED', 'FAILED')),
  payload_bytes TEXT NOT NULL,
  payload_digest TEXT NOT NULL,
  created_at TEXT NOT NULL,
  sealed_at TEXT,
  CHECK(left_root <> right_root),
  CHECK(validator_root <> left_root AND validator_root <> right_root)
);

CREATE TABLE IF NOT EXISTS handshake_receipts (
  receipt_id TEXT PRIMARY KEY,
  handshake_id TEXT NOT NULL REFERENCES handshakes(handshake_id),
  root_id TEXT NOT NULL CHECK (root_id IN ('C0', 'A0', 'G0', 'R0')),
  kind TEXT NOT NULL CHECK (kind IN ('ACK', 'READBACK')),
  own_subject TEXT NOT NULL,
  peer_subject TEXT,
  payload_digest TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(handshake_id, root_id, kind)
);

CREATE TABLE IF NOT EXISTS handshake_validations (
  validation_id TEXT PRIMARY KEY,
  handshake_id TEXT NOT NULL UNIQUE REFERENCES handshakes(handshake_id),
  validator_root TEXT NOT NULL CHECK (validator_root IN ('C0', 'A0', 'G0', 'R0')),
  left_subject TEXT NOT NULL,
  right_subject TEXT NOT NULL,
  payload_digest TEXT NOT NULL,
  valid INTEGER NOT NULL CHECK (valid IN (0, 1)),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS readiness_evidence (
  evidence_id TEXT PRIMARY KEY,
  epoch_id TEXT NOT NULL REFERENCES epochs(epoch_id),
  gate TEXT NOT NULL CHECK (gate IN ('W5_RECOVERY_RESTART', 'W6_CUSTODY_ACCEPTANCE', 'W7_LINEAGE_READBACK', 'W8_VALIDATOR_INDEPENDENCE')),
  root_id TEXT NOT NULL CHECK (root_id IN ('C0', 'A0', 'G0', 'R0')),
  evidence_bytes TEXT NOT NULL,
  evidence_digest TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'PENDING' CHECK (state IN ('PENDING', 'VALID', 'INVALID', 'SUPERSEDED')),
  validator_root TEXT CHECK (validator_root IN ('C0', 'A0', 'G0', 'R0')),
  created_at TEXT NOT NULL,
  validated_at TEXT,
  CHECK(validator_root IS NULL OR validator_root <> root_id)
);

CREATE TABLE IF NOT EXISTS external_gates (
  surface TEXT NOT NULL CHECK (surface IN ('AEN_COSMOS', 'SUPABASE', 'NETLIFY', 'OTHER')),
  gate TEXT NOT NULL CHECK (gate IN ('E1_TRIAD_CURRENT', 'E2_LINEAGE_INTACT', 'E3_VALIDATORS_INDEPENDENT', 'E4_OWNER_AUTHORIZED', 'E5_SECRETS_PREFLIGHTED', 'E6_TARGET_PREFLIGHTED', 'E7_ROLLBACK_REHEARSED')),
  state TEXT NOT NULL DEFAULT 'PARKED' CHECK (state IN ('PARKED', 'PENDING', 'GREEN', 'RED')),
  evidence_digest TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(surface, gate)
);

CREATE TABLE IF NOT EXISTS chain_state (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  network_name TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('LOCAL_PROVISIONAL', 'ANCHOR_READY', 'COSMOS_LIVE')),
  chain_id TEXT,
  rpc_endpoint TEXT,
  owner_authorization_id TEXT REFERENCES owner_authorizations(authorization_id),
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS anchor_outbox (
  batch_id TEXT PRIMARY KEY,
  from_seq INTEGER NOT NULL,
  to_seq INTEGER NOT NULL,
  head_hash TEXT NOT NULL,
  manifest_json TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'PREPARED' CHECK (state IN ('PREPARED', 'AUTHORIZED', 'BROADCAST', 'CONFIRMED', 'REJECTED')),
  created_at TEXT NOT NULL,
  broadcast_at TEXT
);

CREATE TABLE IF NOT EXISTS ledger_events (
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

CREATE TRIGGER IF NOT EXISTS ledger_events_no_update
BEFORE UPDATE ON ledger_events
BEGIN
  SELECT RAISE(ABORT, 'ledger_events is append-only');
END;

CREATE TRIGGER IF NOT EXISTS ledger_events_no_delete
BEFORE DELETE ON ledger_events
BEGIN
  SELECT RAISE(ABORT, 'ledger_events is append-only');
END;

CREATE INDEX IF NOT EXISTS tasks_state_lookup ON tasks(status, critical_path_rank DESC);
CREATE INDEX IF NOT EXISTS receipts_publication_lookup ON peach_receipts(publication_id, stage);
CREATE INDEX IF NOT EXISTS handshakes_pair_lookup ON handshakes(epoch_id, pair_key, state);
CREATE INDEX IF NOT EXISTS readiness_lookup ON readiness_evidence(epoch_id, gate, root_id, state);
