import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";

const Z = "0".repeat(64);
const A = "a".repeat(64);
const B = "b".repeat(64);

function baseDatabase() {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL);
    CREATE TABLE protocol_meta(key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE epochs(epoch_id TEXT PRIMARY KEY, fence INTEGER NOT NULL UNIQUE, status TEXT NOT NULL, created_at TEXT NOT NULL, closed_at TEXT);
    CREATE TABLE roots(root_id TEXT PRIMARY KEY, display_name TEXT, status TEXT, endpoint_subject TEXT, current_epoch_id TEXT, challenge_nonce TEXT, challenge_issued_at TEXT, challenge_verified_at TEXT, last_attested_at TEXT);
    CREATE TABLE owner_authorizations(authorization_id TEXT PRIMARY KEY);
    CREATE TABLE work_orders(work_order_id TEXT PRIMARY KEY);
    CREATE TABLE tasks(task_id TEXT PRIMARY KEY);
    CREATE TABLE custody_tokens(token_id TEXT PRIMARY KEY);
    INSERT INTO schema_migrations VALUES(1, 'initial_protocol_schema', datetime('now'));
    INSERT INTO epochs(epoch_id, fence, status, created_at) VALUES('e1', 1, 'CURRENT', datetime('now'));
    INSERT INTO roots(root_id, display_name, status, current_epoch_id) VALUES
      ('C0', 'Codex Root', 'ATTESTED', 'e1'),
      ('A0', 'Claude Root', 'ATTESTED', 'e1'),
      ('G0', 'Grok Root', 'ATTESTED', 'e1');
    INSERT INTO owner_authorizations VALUES('auth1');
  `);
  return db;
}

test("migration 002 applies to the v1 contract and creates its core guards", async () => {
  const db = baseDatabase();
  const migration = await readFile("migration/002_executable_truth.sql", "utf8");
  db.exec(migration);

  const migrationRow = db.prepare("SELECT * FROM schema_migrations WHERE version = 2").get();
  assert.equal(migrationRow.name, "executable_truth_addendum");
  const required = [
    "arm_registry",
    "standing_eligibility",
    "resource_epochs",
    "pen_leases",
    "content_artifacts",
    "effect_claims_v2",
    "effect_attempts_v2",
    "quarantine_reservations_v2",
    "broadcast_envelopes_v2",
    "live_map_snapshots_v2",
  ];
  const tables = new Set(
    db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name),
  );
  for (const name of required) assert.equal(tables.has(name), true, `missing ${name}`);

  db.exec(`
    INSERT INTO arm_registry(arm_id, arm_name, arm_kind, namespace_prefix, specification_digest, status, owner_authorization_id, created_at)
    VALUES('A', 'Regular Exchange', 'CLOUD_APPLICATION', 'arm:A:', '${A}', 'RATIFIED', 'auth1', datetime('now'));
    INSERT INTO root_capacity_policies(root_id, capacity_class, max_slots, policy_digest, owner_authorization_id, status, updated_at)
    VALUES('C0', 'LOCAL_MUTATION', 1, '${A}', 'auth1', 'ACTIVE', datetime('now'));
    INSERT INTO endpoints_v2(endpoint_id, accountable_root, endpoint_kind, endpoint_subject, status, attestation_digest, created_at, updated_at)
    VALUES('ep-c0', 'C0', 'ROOT', 'agentastic://test/C0', 'CURRENT', '${A}', datetime('now'), datetime('now'));
    INSERT INTO delegations_v2(delegation_id, parent_root, endpoint_id, allowed_resource_prefixes_json, allowed_operations_json, delegation_digest, parent_fence, owner_authorization_id, status, valid_from, created_at)
    VALUES('d-c0', 'C0', 'ep-c0', '["arm:A:"]', '["WRITE"]', '${B}', 1, 'auth1', 'CURRENT', datetime('now'), datetime('now'));
    INSERT INTO standing_eligibility(eligibility_id, accountable_root, endpoint_id, delegation_id, arm_id, resource_pattern, operation, effect_class, eligibility_digest, owner_authorization_id, status, valid_from, created_at)
    VALUES('elig-c0', 'C0', 'ep-c0', 'd-c0', 'A', 'arm:A:source:%', 'WRITE', 'LOCAL_SOURCE_MUTATION', '${Z}', 'auth1', 'ELIGIBLE', datetime('now'), datetime('now'));
    INSERT INTO resource_epochs(resource_key, arm_id, updated_at) VALUES
      ('arm:A:source:one', 'A', datetime('now')),
      ('arm:A:source:two', 'A', datetime('now'));
    INSERT INTO pen_leases(pen_id, arm_id, eligibility_id, accountable_root, endpoint_id, resource_key, operation, capacity_class, resource_epoch, expected_revision, fence, state, issued_at, expires_at)
    VALUES('p1', 'A', 'elig-c0', 'C0', 'ep-c0', 'arm:A:source:one', 'WRITE', 'LOCAL_MUTATION', 1, 0, 100, 'OFFERED', datetime('now'), '2099-01-01T00:00:00Z');
  `);

  assert.throws(
    () => db.exec(`
      INSERT INTO pen_leases(pen_id, arm_id, eligibility_id, accountable_root, endpoint_id, resource_key, operation, capacity_class, resource_epoch, expected_revision, fence, state, issued_at, expires_at)
      VALUES('p2', 'A', 'elig-c0', 'C0', 'ep-c0', 'arm:A:source:two', 'WRITE', 'LOCAL_MUTATION', 1, 0, 101, 'OFFERED', datetime('now'), '2099-01-01T00:00:00Z');
    `),
    /ROOT_CAPACITY_EXHAUSTED/,
  );
  assert.throws(
    () => db.exec("UPDATE pen_leases SET state = 'RELEASED' WHERE pen_id = 'p1'"),
    /TYPED_TERMINAL_RECEIPT_REQUIRED/,
  );

  db.exec(`
    INSERT INTO content_artifacts(artifact_digest, arm_id, producer_root, media_type, byte_length, storage_uri, provenance_digest, manifest_json, admission_class, created_at)
    VALUES('${A}', 'A', 'C0', 'application/json', 2, 'cas://sha256/${A}', '${B}', '{}', 'CANDIDATE', datetime('now'));
  `);
  assert.throws(
    () => db.exec(`UPDATE content_artifacts SET byte_length = 3 WHERE artifact_digest = '${A}'`),
    /immutable/,
  );

  db.close();
});

test("UNKNOWN effect automatically creates durable quarantine and consumes permit", async () => {
  const db = baseDatabase();
  db.exec(await readFile("migration/002_executable_truth.sql", "utf8"));
  db.exec(`
    INSERT INTO arm_registry(arm_id, arm_name, arm_kind, namespace_prefix, specification_digest, status, owner_authorization_id, created_at)
    VALUES('A', 'Regular Exchange', 'CLOUD_APPLICATION', 'arm:A:', '${A}', 'RATIFIED', 'auth1', datetime('now'));
    INSERT INTO root_capacity_policies(root_id, capacity_class, max_slots, policy_digest, owner_authorization_id, status, updated_at)
    VALUES('C0', 'EXTERNAL_EFFECT', 1, '${A}', 'auth1', 'ACTIVE', datetime('now'));
    INSERT INTO endpoints_v2(endpoint_id, accountable_root, endpoint_kind, endpoint_subject, status, attestation_digest, created_at, updated_at)
    VALUES('ep-c0', 'C0', 'ROOT', 'agentastic://test/C0', 'CURRENT', '${A}', datetime('now'), datetime('now'));
    INSERT INTO delegations_v2(delegation_id, parent_root, endpoint_id, allowed_resource_prefixes_json, allowed_operations_json, delegation_digest, parent_fence, owner_authorization_id, status, valid_from, created_at)
    VALUES('d-c0', 'C0', 'ep-c0', '["arm:A:"]', '["EFFECT"]', '${B}', 1, 'auth1', 'CURRENT', datetime('now'), datetime('now'));
    INSERT INTO standing_eligibility(eligibility_id, accountable_root, endpoint_id, delegation_id, arm_id, resource_pattern, operation, effect_class, eligibility_digest, owner_authorization_id, status, valid_from, created_at)
    VALUES('elig-fx-c0', 'C0', 'ep-c0', 'd-c0', 'A', 'arm:A:netlify:%', 'EFFECT', 'PRODUCTION_PUBLICATION', '${Z}', 'auth1', 'ELIGIBLE', datetime('now'), datetime('now'));
    INSERT INTO resource_epochs(resource_key, arm_id, updated_at)
    VALUES('arm:A:netlify:production', 'A', datetime('now'));
    INSERT INTO pen_leases(pen_id, arm_id, eligibility_id, accountable_root, endpoint_id, resource_key, operation, capacity_class, resource_epoch, expected_revision, fence, state, issued_at, expires_at)
    VALUES('pen-fx1', 'A', 'elig-fx-c0', 'C0', 'ep-c0', 'arm:A:netlify:production', 'EFFECT', 'EXTERNAL_EFFECT', 1, 0, 200, 'ACTIVE', datetime('now'), '2099-01-01T00:00:00Z');
    INSERT INTO content_artifacts(artifact_digest, arm_id, producer_root, media_type, byte_length, storage_uri, provenance_digest, manifest_json, admission_class, created_at)
    VALUES('${A}', 'A', 'C0', 'application/octet-stream', 1, 'cas://sha256/${A}', '${B}', '{}', 'RELEASE', datetime('now'));
    INSERT INTO terminal_profiles_v2(profile_id, profile_digest, claim_class, status, owner_authorization_id, created_at)
    VALUES('release-live', '${A}', 'RELEASE', 'ACTIVE', 'auth1', datetime('now'));
    INSERT INTO effect_claims_v2(claim_id, arm_id, surface, effect_class, target_resource, pen_id, provider_id, runtime_policy_id, candidate_digest, expected_poststate_json, expected_poststate_digest, resource_epoch, expected_revision, idempotency_key, terminal_profile_id, claim_status, intent_authorization_id, candidate_seal_authorization_id, created_at, updated_at)
    VALUES('fx1', 'A', 'NETLIFY', 'PRODUCTION_PUBLICATION', 'arm:A:netlify:production', 'pen-fx1', NULL, NULL, '${A}', '{}', '${B}', 1, 0, 'key-fx1', 'release-live', 'CANDIDATE_SEALED', 'auth1', 'auth1', datetime('now'), datetime('now'));
    INSERT INTO effect_permits_v2(permit_id, claim_id, owner_authorization_id, executor_root, permit_digest, idempotency_key, resource_epoch, expected_revision, state, issued_at, expires_at)
    VALUES('permit1', 'fx1', 'auth1', 'C0', '${A}', 'key-fx1', 1, 0, 'ISSUED', datetime('now'), '2099-01-01T00:00:00Z');
    INSERT INTO effect_attempts_v2(attempt_id, claim_id, permit_id, executor_root, idempotency_key, attempt_state, updated_at)
    VALUES('attempt1', 'fx1', 'permit1', 'C0', 'key-fx1', 'NOT_ATTEMPTED', datetime('now'));
    UPDATE effect_attempts_v2 SET attempt_state = 'ATTEMPTING', revision = revision + 1, updated_at = datetime('now') WHERE attempt_id = 'attempt1' AND revision = 0;
    UPDATE effect_attempts_v2 SET attempt_state = 'UNKNOWN', revision = revision + 1, updated_at = datetime('now') WHERE attempt_id = 'attempt1' AND revision = 1;
  `);
  assert.equal(db.prepare("SELECT state FROM effect_permits_v2 WHERE permit_id = 'permit1'").get().state, "CONSUMED");
  assert.equal(db.prepare("SELECT claim_status FROM effect_claims_v2 WHERE claim_id = 'fx1'").get().claim_status, "QUARANTINED");
  assert.equal(db.prepare("SELECT state FROM quarantine_reservations_v2 WHERE claim_id = 'fx1'").get().state, "ACTIVE");
  assert.equal(db.prepare("SELECT reservation_state FROM resource_epochs WHERE resource_key = 'arm:A:netlify:production'").get().reservation_state, "QUARANTINED");
  assert.equal(db.prepare("SELECT state FROM pen_leases WHERE pen_id = 'pen-fx1'").get().state, "QUARANTINED");
  assert.throws(
    () => db.exec(`UPDATE pen_leases SET state = 'RELEASED', terminal_receipt_digest = '${A}' WHERE pen_id = 'pen-fx1'`),
    /ACTIVE_EFFECT_CLAIM_PREVENTS_PEN_CLOSE/,
  );
  assert.throws(
    () => db.exec("UPDATE effect_attempts_v2 SET attempt_state = 'ATTEMPTING', revision = revision + 1 WHERE attempt_id = 'attempt1'"),
    /INVALID_EFFECT_ATTEMPT_TRANSITION/,
  );
  db.close();
});

test("routine model generation still requires an active policy, allowed provider, and effect pen", async () => {
  const db = baseDatabase();
  db.exec(await readFile("migration/002_executable_truth.sql", "utf8"));
  db.exec(`
    INSERT INTO arm_registry(arm_id, arm_name, arm_kind, namespace_prefix, specification_digest, status, owner_authorization_id, created_at)
    VALUES('A', 'Regular Exchange', 'CLOUD_APPLICATION', 'arm:A:', '${A}', 'RATIFIED', 'auth1', datetime('now'));
    INSERT INTO root_capacity_policies(root_id, capacity_class, max_slots, policy_digest, owner_authorization_id, status, updated_at)
    VALUES('C0', 'EXTERNAL_EFFECT', 1, '${A}', 'auth1', 'ACTIVE', datetime('now'));
    INSERT INTO endpoints_v2(endpoint_id, accountable_root, endpoint_kind, endpoint_subject, status, attestation_digest, created_at, updated_at)
    VALUES('ep-c0', 'C0', 'ROOT', 'agentastic://test/C0', 'CURRENT', '${A}', datetime('now'), datetime('now'));
    INSERT INTO delegations_v2(delegation_id, parent_root, endpoint_id, allowed_resource_prefixes_json, allowed_operations_json, delegation_digest, parent_fence, owner_authorization_id, status, valid_from, created_at)
    VALUES('d-c0', 'C0', 'ep-c0', '["arm:A:model-provider:invocation:"]', '["EFFECT"]', '${B}', 1, 'auth1', 'CURRENT', datetime('now'), datetime('now'));
    INSERT INTO standing_eligibility(eligibility_id, accountable_root, endpoint_id, delegation_id, arm_id, resource_pattern, operation, effect_class, eligibility_digest, owner_authorization_id, status, valid_from, created_at)
    VALUES('elig-model-c0', 'C0', 'ep-c0', 'd-c0', 'A', 'arm:A:model-provider:invocation:%', 'EFFECT', 'MODEL_GENERATION_CANDIDATE_ONLY', '${Z}', 'auth1', 'ELIGIBLE', datetime('now'), datetime('now'));
    INSERT INTO resource_epochs(resource_key, arm_id, updated_at)
    VALUES('arm:A:model-provider:invocation:parable-1', 'A', datetime('now'));
    INSERT INTO pen_leases(pen_id, arm_id, eligibility_id, accountable_root, endpoint_id, resource_key, operation, capacity_class, resource_epoch, expected_revision, fence, state, issued_at, expires_at)
    VALUES('pen-model-1', 'A', 'elig-model-c0', 'C0', 'ep-c0', 'arm:A:model-provider:invocation:parable-1', 'EFFECT', 'EXTERNAL_EFFECT', 1, 0, 300, 'ACTIVE', datetime('now'), '2099-01-01T00:00:00Z');
    INSERT INTO content_artifacts(artifact_digest, arm_id, producer_root, media_type, byte_length, storage_uri, provenance_digest, manifest_json, admission_class, created_at)
    VALUES('${A}', 'A', 'C0', 'application/json', 1, 'cas://sha256/${A}', '${B}', '{}', 'CANDIDATE', datetime('now'));
    INSERT INTO terminal_profiles_v2(profile_id, profile_digest, claim_class, status, owner_authorization_id, created_at)
    VALUES('candidate-sealed', '${A}', 'MODEL_GENERATION_CANDIDATE', 'ACTIVE', 'auth1', datetime('now'));
    INSERT INTO runtime_capability_policies(policy_id, arm_id, effect_class, target_resource_prefix, input_schema_digest, output_schema_digest, cost_limit_minor_units, max_input_bytes, max_output_bytes, max_parallel_invocations, policy_digest, owner_authorization_id, status, valid_from, created_at, updated_at)
    VALUES('rp1', 'A', 'MODEL_GENERATION_CANDIDATE_ONLY', 'arm:A:model-provider:invocation:', '${A}', '${B}', 100, 1024, 2048, 1, '${Z}', 'auth1', 'ACTIVE', datetime('now'), datetime('now'), datetime('now'));
    INSERT INTO runtime_capability_policy_providers(policy_id, provider_id) VALUES('rp1', 'CLAUDE');
    INSERT INTO effect_claims_v2(claim_id, arm_id, surface, effect_class, target_resource, pen_id, provider_id, runtime_policy_id, candidate_digest, expected_poststate_json, expected_poststate_digest, resource_epoch, expected_revision, idempotency_key, terminal_profile_id, claim_status, intent_authorization_id, candidate_seal_authorization_id, created_at, updated_at)
    VALUES('model-fx1', 'A', 'MODEL_PROVIDER', 'MODEL_GENERATION_CANDIDATE_ONLY', 'arm:A:model-provider:invocation:parable-1', 'pen-model-1', 'CLAUDE', 'rp1', '${A}', '{}', '${B}', 1, 0, 'model-key-1', 'candidate-sealed', 'CANDIDATE_SEALED', 'auth1', 'auth1', datetime('now'), datetime('now'));
    INSERT INTO effect_permits_v2(permit_id, claim_id, owner_authorization_id, executor_root, permit_digest, idempotency_key, resource_epoch, expected_revision, state, issued_at, expires_at)
    VALUES('model-permit-1', 'model-fx1', 'auth1', 'C0', '${A}', 'model-key-1', 1, 0, 'ISSUED', datetime('now'), '2099-01-01T00:00:00Z');
  `);
  assert.equal(db.prepare("SELECT claim_status FROM effect_claims_v2 WHERE claim_id = 'model-fx1'").get().claim_status, "PERMITTED");
  assert.throws(
    () => db.exec(`
      INSERT INTO effect_claims_v2(claim_id, arm_id, surface, effect_class, target_resource, pen_id, provider_id, runtime_policy_id, candidate_digest, expected_poststate_json, expected_poststate_digest, resource_epoch, expected_revision, idempotency_key, terminal_profile_id, claim_status, intent_authorization_id, candidate_seal_authorization_id, created_at, updated_at)
      VALUES('model-fx2', 'A', 'MODEL_PROVIDER', 'MODEL_GENERATION_CANDIDATE_ONLY', 'arm:A:model-provider:invocation:parable-1', 'pen-model-1', 'GROK', NULL, '${A}', '{}', '${B}', 1, 0, 'model-key-2', 'candidate-sealed', 'CANDIDATE_SEALED', 'auth1', 'auth1', datetime('now'), datetime('now'));
    `),
    /MODEL_GENERATION_REQUIRES_PROVIDER_AND_RUNTIME_POLICY/,
  );
  db.close();
});
