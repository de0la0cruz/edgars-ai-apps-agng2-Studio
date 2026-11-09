import { generateKeyPairSync } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { canonicalJson, sha256 } from "../src/canonical.mjs";
import { AenExecutiveLedger, buildDelegationRecord } from "../src/aen-executive.mjs";
import { inspectRequest } from "../src/gateway.mjs";
import { openRequest } from "../src/request.mjs";
import { testConfiguration, writeInputs, commitSyntheticProductionDecision } from "./helpers.mjs";

const FIXTURE_ROOT = resolve(new URL("./fixtures", import.meta.url).pathname);
const ADAPTER = resolve(FIXTURE_ROOT, "effect-adapter.mjs");
const BASE_SCHEMA = resolve(FIXTURE_ROOT, "aen-v1-executive-base.sql");
const GATES = [
  "E1_TRIAD_CURRENT", "E2_LINEAGE_INTACT", "E3_VALIDATORS_INDEPENDENT",
  "E4_OWNER_AUTHORIZED", "E5_SECRETS_PREFLIGHTED", "E6_TARGET_PREFLIGHTED", "E7_ROLLBACK_REHEARSED",
];

export async function createExecutiveFixture(options = {}) {
  const configuration = await testConfiguration();
  const databasePath = resolve(configuration.paths.worktree, "aen-continuity.sqlite3");
  configuration.trust.aenDatabasePath = databasePath;
  configuration.trust.aenOwnerKeyDir = resolve(configuration.paths.worktree, "owner-keys-not-used");
  configuration.trust.effectRegistrySha256 = "e".repeat(64);
  const ownerKeys = generateKeyPairSync("ed25519", {
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  const db = new DatabaseSync(databasePath, { open: true, readOnly: false, allowExtension: false });
  db.exec(await readFile(BASE_SCHEMA, "utf8"));
  seedCurrentAenState(db, configuration, ownerKeys.publicKey, options);
  db.close();

  const delegationLedger = new AenExecutiveLedger(configuration);
  try {
    delegationLedger.applyMigration();
    const record = buildDelegationRecord(configuration, {
      now: new Date(Date.now() - 1000),
      expiresAtUtc: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
    });
    delegationLedger.ratifyDelegation(record, { privateKeyPem: ownerKeys.privateKey, publicKeyPem: ownerKeys.publicKey });
  } finally {
    delegationLedger.close();
  }

  const readLedger = new AenExecutiveLedger(configuration);
  const ledgerHead = readLedger.verifyLedgerChain();
  readLedger.close();
  const spec = await externalSpec(configuration, ledgerHead, options);
  insertOwnerRequest(configuration, spec);
  const { specPath, contextPath } = await writeInputs(configuration, spec);
  const opened = await openRequest({ specPath, contextPath, configuration, noPush: true });
  const inspection = await inspectRequest(configuration, opened.requestId);
  const decision = await commitSyntheticProductionDecision(configuration, inspection, {
    status: options.mobileStatus || "APPROVED",
    route: options.mobileStatus && options.mobileStatus !== "APPROVED" ? "" : "ROUTE:G0",
    body: options.mobileStatus && options.mobileStatus !== "APPROVED" ? "No execution" : "Execute exact sealed plan",
  });
  return {
    configuration,
    databasePath,
    ownerKeys,
    spec,
    specPath,
    contextPath,
    opened,
    inspection,
    decision,
    registry: registryFor(spec.executionPlan),
    statePath: options.statePath || resolve(configuration.paths.worktree, "effect-state.txt"),
    counterPath: options.counterPath || resolve(configuration.paths.worktree, "effect-count.txt"),
  };
}

export async function externalSpec(configuration, ledgerHead, options = {}) {
  const effectClass = options.effectClass || "NETLIFY_PROD_REQUEST";
  const surface = options.surface || "NETLIFY";
  const operation = options.operation || "PROD_DEPLOY";
  const environment = options.environment || "PRODUCTION";
  const aenRequestId = options.aenRequestId || "req_22222222222222222222222222222222";
  const subjectSha256 = options.subjectSha256 || "3".repeat(64);
  const exactTarget = options.exactTarget || "netlify-site:regular-exchange:production";
  const idempotencyKey = options.idempotencyKey || "idem_44444444444444444444444444444444";
  const targetScope = {
    surface,
    operation,
    environment,
    exactTarget,
    artifactSha256: subjectSha256,
    idempotencyKey,
    resourceRevision: options.resourceRevision || "release-r1",
    custodyResource: options.custodyResource || `surface:${surface}:${environment.toLowerCase()}`,
  };
  const targetScopeSha256 = sha256(canonicalJson(targetScope));
  const gateBundle = {
    schemaVersion: "2.0",
    documentClass: "AEN_EXTERNAL_GATE_BUNDLE",
    capturedAtUtc: new Date().toISOString(),
    surface,
    epochId: configuration.host.aen.expectedEpochId,
    epochFence: configuration.host.aen.expectedFence,
    ledgerHeadSeq: ledgerHead.head_seq,
    ledgerHeadHash: ledgerHead.head_hash,
    triadState: "GREEN",
    ledgerValid: true,
    gates: GATES.map((gate) => ({
      gate,
      state: gate === "E4_OWNER_AUTHORIZED" ? "PENDING_OWNER_MOBILE" : "GREEN",
      evidenceSha256: gateDigest(surface, gate),
      observedAtUtc: new Date().toISOString(),
    })),
  };
  const gateBundleSha256 = sha256(canonicalJson(gateBundle));
  const expectedPoststate = options.expectedPoststate || `release:${subjectSha256}`;
  const expectedPoststateSha256 = sha256(Buffer.from(expectedPoststate));
  const statePath = options.statePath || resolve(configuration.paths.worktree, "effect-state.txt");
  const counterPath = options.counterPath || resolve(configuration.paths.worktree, "effect-count.txt");
  const nodeSha256 = sha256(await readFile(process.execPath));
  const common = [statePath, counterPath, effectClass, surface, operation, environment, idempotencyKey, expectedPoststateSha256];
  const plan = {
    schemaVersion: "2.0",
    documentClass: "OWNER_MOBILE_EXECUTION_PLAN",
    planId: options.planId || "plan_55555555555555555555555555555555",
    effectClass,
    surface,
    operation,
    environment,
    executorRoot: "G0",
    adapterId: options.adapterId || "TEST_NETLIFY_PROD",
    subjectSha256,
    targetScopeSha256,
    gateBundleSha256,
    aenRequestId,
    taskId: options.taskId || "task_exec_test",
    idempotencyKey,
    resourceRevision: targetScope.resourceRevision,
    custodyResource: targetScope.custodyResource,
    command: {
      executablePath: process.execPath,
      executableSha256: nodeSha256,
      argv: [ADAPTER, "effect", ...common],
      cwd: configuration.host.worktreeAbsPath,
      environmentKeys: [],
      timeoutSeconds: 5,
      outputContract: "EFFECT_COMMAND_V1",
    },
    readback: {
      executablePath: process.execPath,
      executableSha256: nodeSha256,
      argv: [ADAPTER, "readback", ...common, options.readbackResult || "COMMITTED"],
      cwd: configuration.host.worktreeAbsPath,
      environmentKeys: [],
      timeoutSeconds: 5,
      outputContract: "EFFECT_READBACK_V1",
    },
    expectedPoststate,
    expectedPoststateSha256,
    rollbackEvidenceSha256: "6".repeat(64),
  };
  return {
    schemaVersion: "2.0",
    documentClass: "C0_OWNER_MOBILE_OPEN_SPEC",
    mode: "BINARY",
    effectClass,
    subjectSummary: `Execute ${effectClass} for exact sealed candidate`,
    subjectSha256,
    targetScope,
    targetScopeSha256,
    exactTarget,
    aenRequestId,
    gateBundle,
    gateBundleSha256,
    executionPlan: plan,
    executionPlanSha256: sha256(canonicalJson(plan)),
    allowedRoutes: ["ROUTE:G0"],
    suggestedRoute: "ROUTE:G0",
    priority: 1,
    pushSafe: false,
  };
}

function registryFor(plan) {
  return {
    schemaVersion: "2.0",
    documentClass: "OWNER_MOBILE_EFFECT_REGISTRY",
    protocol: "AGNG-C0-OWNER-MOBILE-EXECUTIVE-BRIDGE/2.0.1",
    state: "ACTIVE_OWNER_SEALED",
    registryId: "registry_77777777777777777777777777777777",
    sealedAtUtc: new Date().toISOString(),
    entries: [{
      adapterId: plan.adapterId,
      effectClass: plan.effectClass,
      executorRoot: "G0",
      command: {
        executablePath: plan.command.executablePath,
        executableSha256: plan.command.executableSha256,
        argvPrefix: plan.command.argv.slice(0, 2),
        outputContract: "EFFECT_COMMAND_V1",
      },
      readback: {
        executablePath: plan.readback.executablePath,
        executableSha256: plan.readback.executableSha256,
        argvPrefix: plan.readback.argv.slice(0, 2),
        outputContract: "EFFECT_READBACK_V1",
      },
      allowedEnvironmentKeys: [],
      allowedCwdRoots: [plan.command.cwd],
      maximumTimeoutSeconds: 10,
      enabled: true,
    }],
  };
}

function seedCurrentAenState(db, configuration, ownerPublicKeyPem) {
  const now = new Date().toISOString();
  const expires = new Date(Date.now() + 3600 * 1000).toISOString();
  const epoch = configuration.host.aen.expectedEpochId;
  const ownerKeyId = sha256(Buffer.from(ownerPublicKeyPem));
  const insertMeta = db.prepare("INSERT INTO protocol_meta(key, value, updated_at) VALUES (?, ?, ?)");
  insertMeta.run("owner_public_key_pem", ownerPublicKeyPem, now);
  insertMeta.run("owner_key_id", ownerKeyId, now);
  db.prepare("INSERT INTO epochs(epoch_id, fence, status, created_at) VALUES (?, ?, 'CURRENT', ?)").run(epoch, configuration.host.aen.expectedFence, now);
  const rootInsert = db.prepare("INSERT INTO roots(root_id, display_name, status, endpoint_subject, current_epoch_id, last_attested_at) VALUES (?, ?, 'ATTESTED', ?, ?, ?)");
  for (const root of ["A0", "C0", "G0"]) rootInsert.run(root, root, `agentastic://fixture/${root}`, epoch, now);
  db.prepare("INSERT INTO workflows VALUES ('wf_exec', 'Executive fixture', 'one shot', 'ACTIVE', NULL, 'C0', NULL, ?, ?)").run(now, now);
  db.prepare("INSERT INTO work_orders VALUES ('wo_exec', 'wf_exec', 'External effect', 'OWNER_ONLY', 2, 'ACTIVE', ?, ?)").run(now, now);
  db.prepare("INSERT INTO waves VALUES ('wave_exec', 'wo_exec', 1, 'Execute', 'ACTIVE', ?, ?)").run(now, now);
  db.prepare("INSERT INTO lanes VALUES ('lane_exec', 'wave_exec', 'external', 'External', 'ACTIVE', NULL, 1, ?)").run(now);
  db.prepare("INSERT INTO tasks VALUES ('task_exec_test', 'wave_exec', 'lane_exec', 'exec', 'Execute exact effect', 'fixture', 'G0', 'EXTERNAL', 'RUNNING', 1, 2, NULL, ?, 0, NULL, ?, ?)").run(now, now, now);
  db.prepare("INSERT INTO custody_tokens VALUES ('ct_99999999999999999999999999999999', 'task_exec_test', 'G0', 'surface:NETLIFY:production', 'EXECUTE', 'ACCEPTED', ?, 99, ?, ?, ?, NULL, 'fixture')").run(epoch, now, now, expires);
  const pairs = [["A0-C0", "A0", "C0", "G0"], ["A0-G0", "A0", "G0", "C0"], ["C0-G0", "C0", "G0", "A0"]];
  const pairInsert = db.prepare("INSERT INTO handshakes VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'SEALED', '{}', ?, ?, ?)");
  pairs.forEach(([key, left, right, validator], index) => pairInsert.run(`hs_${index}`, epoch, key, left, right, left, validator, 200 + index, sha256(Buffer.from(key)), now, now));
  const readinessInsert = db.prepare("INSERT INTO readiness_evidence VALUES (?, ?, ?, ?, '{}', ?, 'VALID', ?, ?, ?)");
  let evidenceIndex = 0;
  for (const gate of ["W5_RECOVERY_RESTART", "W6_CUSTODY_ACCEPTANCE", "W7_LINEAGE_READBACK", "W8_VALIDATOR_INDEPENDENCE"]) {
    for (const root of ["A0", "C0", "G0"]) {
      const validator = ["A0", "C0", "G0"].find((candidate) => candidate !== root);
      readinessInsert.run(`re_${evidenceIndex++}`, epoch, gate, root, sha256(Buffer.from(`${gate}:${root}`)), validator, now, now);
    }
  }
  const gateInsert = db.prepare("INSERT INTO external_gates(surface, gate, state, evidence_digest, updated_at) VALUES ('NETLIFY', ?, ?, ?, ?)");
  for (const gate of GATES) gateInsert.run(gate, gate === "E4_OWNER_AUTHORIZED" ? "PENDING" : "GREEN", gateDigest("NETLIFY", gate), now);
  appendTestEvent(db, { actor: "SYSTEM", eventType: "AEN_EXECUTIVE_FIXTURE_READY", subjectType: "workflow", subjectId: "wf_exec", payload: { epoch } });
}

function insertOwnerRequest(configuration, spec) {
  const db = new DatabaseSync(configuration.trust.aenDatabasePath, { open: true, readOnly: false, allowExtension: false });
  const binding = {
    subjectSha256: spec.subjectSha256,
    targetScopeSha256: spec.targetScopeSha256,
    gateBundleSha256: spec.gateBundleSha256,
    executionPlanSha256: spec.executionPlanSha256,
    taskId: spec.executionPlan.taskId,
    idempotencyKey: spec.targetScope.idempotencyKey,
    resourceRevision: spec.targetScope.resourceRevision, custodyResource: spec.targetScope.custodyResource,
  };
  const surface = spec.targetScope.surface === "MODEL_PROVIDER" ? "OTHER" : spec.targetScope.surface;
  const payload = canonicalJson({
    surface,
    intent: "Execute exact Owner-mobile bound effect",
    evidence: { owner_mobile_binding_sha256: sha256(canonicalJson(binding)) },
    execution_requested: false,
    execution_performed: false,
  });
  db.prepare("INSERT INTO owner_requests(request_id, request_type, subject_type, subject_id, requested_by, status, payload_json, payload_digest, created_at) VALUES (?, 'EXTERNAL_ACTION', 'surface', ?, 'C0', 'PENDING', ?, ?, ?)")
    .run(spec.aenRequestId, surface, payload, sha256(Buffer.from(payload)), new Date().toISOString());
  appendTestEvent(db, { actor: "C0", eventType: "OWNER_REQUESTED", subjectType: "surface", subjectId: surface, payload: { request_id: spec.aenRequestId, request_type: "EXTERNAL_ACTION", payload_digest: sha256(Buffer.from(payload)) } });
  db.close();
}

function appendTestEvent(db, event) {
  const previous = db.prepare("SELECT seq, event_hash FROM ledger_events ORDER BY seq DESC LIMIT 1").get() || { seq: 0, event_hash: "0".repeat(64) };
  const seq = Number(previous.seq) + 1;
  const eventId = `evt_test_${String(seq).padStart(8, "0")}`;
  const occurredAt = new Date().toISOString();
  const payloadJson = canonicalJson(event.payload || {});
  const payloadDigest = sha256(Buffer.from(payloadJson));
  const eventHash = sha256(Buffer.from(canonicalJson({ seq, event_id: eventId, previous_hash: previous.event_hash, occurred_at: occurredAt, actor: event.actor, event_type: event.eventType, subject_type: event.subjectType, subject_id: event.subjectId, payload_digest: payloadDigest })));
  db.prepare("INSERT INTO ledger_events(seq, event_id, previous_hash, event_hash, occurred_at, actor, event_type, subject_type, subject_id, payload_json, payload_digest) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .run(seq, eventId, previous.event_hash, eventHash, occurredAt, event.actor, event.eventType, event.subjectType, event.subjectId, payloadJson, payloadDigest);
}

function gateDigest(surface, gate) {
  return sha256(Buffer.from(`${surface}:${gate}:GREEN:2026-08-14`));
}
