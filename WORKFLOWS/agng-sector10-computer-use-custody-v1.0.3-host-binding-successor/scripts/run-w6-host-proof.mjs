#!/usr/bin/env node
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { open, lstat, mkdtemp, readFile, readdir, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, relative, resolve, sep } from "node:path";
import { performance } from "node:perf_hooks";

import { CustodyBroker } from "../src/broker.mjs";
import {
  assertNoSymlinkComponents,
  canonicalize,
  cloneJson,
  parseJsonStrict,
  readRegularFile,
  sha256Bytes,
  sha256Json
} from "../src/canonical.mjs";
import { validateConfigObject } from "../src/config.mjs";
import { CustodyEngine } from "../src/engine.mjs";
import { CustodyJournal, JOURNAL_ZERO_HASH, makeJournalEvent, MAX_JOURNAL_EVENT_BYTES } from "../src/journal.mjs";

const PACKAGE_ROOT = resolve(new URL("..", import.meta.url).pathname);
const SOURCE_DIRECTORY = resolve(PACKAGE_ROOT, "src");
const SUITE_SOURCE_PATH = resolve(PACKAGE_ROOT, "scripts/run-w6-host-proof.mjs");
const RECEIPT_CLASS = "AGNG_SECTOR10_W6_HOST_PROOF_RECEIPT";
const PASS_TERMINAL = "SECTOR10_W6_HOST_PROOF_GREEN_NON_EFFECTFUL";
const FAIL_TERMINAL = "SECTOR10_W6_HOST_PROOF_FAILED_NON_EFFECTFUL";
const FIXED_TIME = "2026-08-15T12:00:00.000Z";
const ZERO_EFFECTS = Object.freeze({
  actuatorInvocations: 0,
  authorityEstablished: false,
  clipboardReads: 0,
  clipboardWrites: 0,
  custodyTransferred: false,
  externalEffects: 0,
  externalEffectsAuthorized: false,
  externalNetworkRequests: 0,
  guiEventsPosted: 0,
  hostConfigurationMutations: 0,
  runtimeActivated: false,
  semanticOutcomeEstablished: false,
  socketsListened: 0,
  subprocessesSpawned: 0,
  syntheticActiveFixtureOnly: true,
  tccMutations: 0,
  tccPrompts: 0
});

let claimSequence = 1_000;
let readbackSequence = 1;

function activeFixtureConfig(candidate, tempRoot) {
  const config = cloneJson(candidate);
  const ownerKey = generateKeyPairSync("ed25519").publicKey;
  config.roots = config.roots.map((root) => ({
    ...root,
    publicKeyPem: generateKeyPairSync("ed25519").publicKey.export({ type: "spki", format: "pem" })
  }));
  config.ownerActivationPublicKeyPem = ownerKey.export({ type: "spki", format: "pem" });
  config.runtimeMode = "ACTIVE";
  config.allowActivation = true;
  config.journalDirectory = resolve(tempRoot, "base-journal");
  config.socketPath = resolve(tempRoot, "base.sock");
  config.policy.requireSignedCommands = false;
  config.activation = {
    recordSha256: "a".repeat(64),
    verificationReceiptSha256: "b".repeat(64),
    aenApprovalReceiptSha256: "c".repeat(64),
    activatedAtUtc: FIXED_TIME,
    authorizationStrength: "PROCEDURAL_OWNER_KEY_SIGNATURE_OPAQUE_AEN_RECEIPT_DIGEST",
    ownerKeyId: "owner_w6_non_authority_fixture",
    ownerPublicKeySpkiSha256: sha256Bytes(ownerKey.export({ type: "spki", format: "der" })),
    enforcementByResource: config.resourceCatalog
      .filter(({ kind }) => kind !== "DYNAMIC_TEMPLATE")
      .map(({ resourceId }) => ({
        resourceId,
        level: "COOPERATIVE_FENCED",
        bypassCount: 1,
        evidenceSha256: "e".repeat(64)
      }))
      .sort((left, right) => left.resourceId.localeCompare(right.resourceId)),
    weakestEnforcementLevel: "COOPERATIVE_FENCED"
  };
  validateConfigObject(config);
  return config;
}

function rootEndpoint(config, rootId) {
  const root = config.roots.find((entry) => entry.rootId === rootId);
  assert.ok(root, `configured root ${rootId}`);
  return root.endpointId;
}

function claimFor(config, resources, overrides = {}) {
  const number = claimSequence++;
  const rootId = overrides.rootId ?? ["C0", "A0", "G0"][number % 3];
  const command = {
    requestId: `w6_request_${number}`,
    idempotencyKey: `w6_idem_${number}`,
    rootId,
    endpointId: rootEndpoint(config, rootId),
    workOrderId: "wo_sector10_w6_non_effectful",
    taskId: `w6_task_${number}`,
    protocolEpoch: config.epochId,
    aenBindingSha256: "1".repeat(64),
    operationClass: "W6_NON_EFFECTFUL_FIXTURE",
    operationIntentSha256: "2".repeat(64),
    expectedPoststateSha256: "3".repeat(64),
    readbackClass: "W6_INDEPENDENT_READBACK_FIXTURE",
    priorityClass: "NORMAL",
    leaseTtlMs: 20_000,
    hardTtlMs: 60_000,
    resources,
    ...overrides,
    rootId,
    endpointId: rootEndpoint(config, rootId),
    resources
  };
  delete command.payloadSha256;
  command.payloadSha256 = sha256Json(command);
  return command;
}

function accept(engine, lease) {
  return engine.accept({
    leaseId: lease.leaseId,
    rootId: lease.rootId,
    endpointId: lease.endpointId,
    offerScopeDigestSha256: lease.scopeDigestSha256
  });
}

function independentReadback(engine, lease, outcome = "LOCAL_POSTSTATE_ESTABLISHED", overrides = {}) {
  const verifier = engine.config.roots.find(({ rootId, endpointId }) => rootId !== lease.rootId || endpointId !== lease.endpointId);
  const now = engine.clock().getTime();
  const command = {
    readbackId: `readback_${(readbackSequence++).toString(16).padStart(32, "0")}`,
    leaseId: lease.leaseId,
    verifierRootId: verifier.rootId,
    verifierEndpointId: verifier.endpointId,
    protocolEpoch: engine.config.epochId,
    outcome,
    operationIntentSha256: lease.operationIntentSha256,
    expectedPoststateSha256: lease.expectedPoststateSha256,
    resources: lease.resources.map(({ resourceId, fence }) => ({ resourceId, fence })),
    readbackSha256: "4".repeat(64),
    independenceEvidenceSha256: "5".repeat(64),
    aenBindingSha256: "6".repeat(64),
    observedAtUtc: new Date(now - 1_000).toISOString(),
    expiresAtUtc: new Date(now + 60_000).toISOString(),
    ...overrides
  };
  return engine.submitReadback(command, { verifierAuthorizationEnvelopeSha256: "7".repeat(64) });
}

function closeLease(engine, lease, outcome = "LOCAL_POSTSTATE_ESTABLISHED") {
  const readback = independentReadback(engine, lease, outcome);
  return engine.close({
    leaseId: lease.leaseId,
    rootId: lease.rootId,
    endpointId: lease.endpointId,
    outcome,
    readbackId: readback.readbackId,
    readbackReceiptSha256: readback.readbackReceiptSha256
  });
}

function registerFileset(engine, paths, evidenceCharacter = "8") {
  const normalized = paths.map((path) => path.replace(/[A-Z]/gu, (character) => String.fromCharCode(character.charCodeAt(0) + 32))).sort();
  const metadata = {
    paths: normalized,
    renameBoundary: null,
    caseSensitive: false,
    worktreeRealpathSha256: sha256Bytes(Buffer.from(engine.config.worktreeAbsPath.normalize("NFC"), "utf8"))
  };
  const resourceId = `FILESET:${sha256Json(metadata)}`;
  engine.registerResourceInstance({
    resourceId,
    templateId: "FILESET:*",
    capacity: 1,
    allowedModes: ["SHARED_READ", "EXCLUSIVE_WRITE"],
    metadata,
    registrationEvidenceSha256: evidenceCharacter.repeat(64)
  });
  return resourceId;
}

function expectCode(callback, expected) {
  assert.throws(callback, (error) => error?.code === expected, expected);
  return { rejectedWith: expected };
}

async function expectCodeAsync(callback, expected) {
  await assert.rejects(callback, (error) => error?.code === expected, expected);
  return { rejectedWith: expected };
}

function terminalIds(config) {
  return config.resourceCatalog.filter(({ resourceId }) => resourceId.startsWith("TERMINAL:")).map(({ resourceId }) => resourceId);
}

function engineContext(context, options = {}) {
  const config = cloneJson(context.fixtureConfig);
  if (options.configure) options.configure(config);
  return {
    config,
    engine: new CustodyEngine(config, {
      clock: options.clock,
      monotonicClock: options.monotonicClock,
      bootId: options.bootId
    })
  };
}

function handoffSetup(context) {
  const { config, engine } = engineContext(context, { bootId: "boot_w6_handoff_source" });
  const resources = [{ resourceId: "GUI_SESSION:edgardelacruz", mode: "EXCLUSIVE", units: 1 }];
  const predecessor = accept(engine, engine.claim(claimFor(config, resources, { rootId: "C0" })));
  const successorClaim = claimFor(config, resources, { rootId: "A0" });
  return { config, engine, resources, predecessor, successorClaim };
}

function completeHandoff(setup) {
  const { engine, predecessor, successorClaim } = setup;
  engine.beginDrain({
    leaseId: predecessor.leaseId,
    rootId: predecessor.rootId,
    endpointId: predecessor.endpointId,
    checkpointSha256: "8".repeat(64)
  });
  const readback = independentReadback(engine, predecessor);
  const acceptance = engine.prepareHandoffSuccessor(
    { predecessorLeaseId: predecessor.leaseId, successorClaim },
    { successorAuthorizationEnvelopeSha256: "9".repeat(64) }
  );
  const transfer = engine.atomicHandoff({
    predecessorLeaseId: predecessor.leaseId,
    successorAcceptanceId: acceptance.acceptanceId,
    successorClaimSha256: acceptance.successorClaimSha256,
    successorAuthorizationEnvelopeSha256: acceptance.successorAuthorizationEnvelopeSha256,
    predecessorCheckpointSha256: "8".repeat(64),
    predecessorReadbackId: readback.readbackId,
    predecessorReadbackReceiptSha256: readback.readbackReceiptSha256
  }, { predecessorAuthorizationEnvelopeSha256: "a".repeat(64) });
  return { acceptance, transfer };
}

function journalPath(context, label) {
  const path = resolve(context.tempRoot, label, "journal");
  context.journalDirectories.add(path);
  return path;
}

function brokerConfig(context, label) {
  const config = cloneJson(context.fixtureConfig);
  const root = resolve(context.tempRoot, label);
  config.journalDirectory = journalPath(context, label);
  config.socketPath = resolve(root, "custody.sock");
  return config;
}

function unsignedEnvelope(config, payload, commandCharacter = "a") {
  return {
    protocolVersion: "AGNG-SECTOR10-CUSTODY/1",
    operation: "CLAIM",
    commandId: `cmd_${commandCharacter.repeat(32)}`,
    rootId: payload.rootId,
    endpointId: payload.endpointId,
    issuedAtUtc: new Date(Date.now() - 1_000).toISOString(),
    expiresAtUtc: new Date(Date.now() + 60_000).toISOString(),
    payload,
    payloadSha256: sha256Json(payload),
    signatureBase64Url: "UNSIGNED_CANDIDATE"
  };
}

const CASES = [
  {
    caseId: "gui_exclusive_serializes", category: "CONFLICT_DOMAIN", run(context) {
      const { config, engine } = engineContext(context);
      const resource = [{ resourceId: "GUI_SESSION:edgardelacruz", mode: "EXCLUSIVE", units: 1 }];
      assert.equal(engine.claim(claimFor(config, resource)).state, "OFFERED");
      const blocked = engine.claim(claimFor(config, resource));
      assert.equal(blocked.terminal, "CUSTODY_QUEUED");
      return { terminal: blocked.terminal, allocated: blocked.resourcesAllocated };
    }
  },
  {
    caseId: "terminal_same_serializes", category: "CONFLICT_DOMAIN", run(context) {
      const { config, engine } = engineContext(context);
      const terminal = terminalIds(config)[0];
      const resource = [{ resourceId: terminal, mode: "EXCLUSIVE_WRITE", units: 1 }];
      engine.claim(claimFor(config, resource));
      const blocked = engine.claim(claimFor(config, resource));
      assert.equal(blocked.terminal, "CUSTODY_QUEUED");
      return { terminal, result: blocked.terminal };
    }
  },
  {
    caseId: "terminal_disjoint_concurrent", category: "CONCURRENCY", async run(context) {
      const { config, engine } = engineContext(context);
      const [left, right] = terminalIds(config);
      const results = await Promise.all([
        Promise.resolve().then(() => engine.claim(claimFor(config, [{ resourceId: left, mode: "EXCLUSIVE_WRITE", units: 1 }]))),
        Promise.resolve().then(() => engine.claim(claimFor(config, [{ resourceId: right, mode: "EXCLUSIVE_WRITE", units: 1 }])))
      ]);
      assert.deepEqual(results.map(({ state }) => state), ["OFFERED", "OFFERED"]);
      return { offered: results.length, distinctResources: true };
    }
  },
  {
    caseId: "multi_resource_no_partial_grant", category: "CONFLICT_DOMAIN", run(context) {
      const { config, engine } = engineContext(context);
      const terminal = terminalIds(config)[0];
      engine.claim(claimFor(config, [{ resourceId: "GUI_SESSION:edgardelacruz", mode: "EXCLUSIVE", units: 1 }]));
      const blocked = engine.claim(claimFor(config, [
        { resourceId: "GUI_SESSION:edgardelacruz", mode: "EXCLUSIVE", units: 1 },
        { resourceId: terminal, mode: "EXCLUSIVE_WRITE", units: 1 }
      ]));
      assert.equal(blocked.resourcesAllocated, 0);
      assert.equal(engine.resources.get(terminal).fence, 0);
      return { resourcesAllocated: 0, untouchedFence: 0 };
    }
  },
  {
    caseId: "shared_reads_compatible", category: "CONCURRENCY", run(context) {
      const { config, engine } = engineContext(context);
      const resource = [{ resourceId: terminalIds(config)[0], mode: "SHARED_READ", units: 1 }];
      const first = engine.claim(claimFor(config, resource));
      const second = engine.claim(claimFor(config, resource));
      assert.equal(first.state, "OFFERED");
      assert.equal(second.state, "OFFERED");
      return { simultaneousOffers: 2 };
    }
  },
  {
    caseId: "counted_capacity_aggregate", category: "CONFLICT_DOMAIN", run(context) {
      const { config, engine } = engineContext(context, { configure(candidate) {
        candidate.resourceCatalog.push({ resourceId: "CPU_SLOT:w6", kind: "COUNTED_CAPACITY", capacity: 2, allowedModes: ["COUNTED"] });
      } });
      const resource = [{ resourceId: "CPU_SLOT:w6", mode: "COUNTED", units: 1 }];
      assert.equal(engine.claim(claimFor(config, resource)).state, "OFFERED");
      assert.equal(engine.claim(claimFor(config, resource)).state, "OFFERED");
      assert.equal(engine.claim(claimFor(config, resource)).terminal, "CUSTODY_QUEUED");
      return { capacity: 2, offered: 2 };
    }
  },
  {
    caseId: "fileset_parent_child_conflict", category: "CONFLICT_DOMAIN", run(context) {
      const { config, engine } = engineContext(context);
      const parent = registerFileset(engine, ["apps/web"], "8");
      const child = registerFileset(engine, ["apps/web/src/App.tsx"], "9");
      engine.claim(claimFor(config, [{ resourceId: parent, mode: "EXCLUSIVE_WRITE", units: 1 }]));
      const result = engine.claim(claimFor(config, [{ resourceId: child, mode: "EXCLUSIVE_WRITE", units: 1 }]));
      assert.equal(result.terminal, "CUSTODY_QUEUED");
      return { parent, child, result: result.terminal };
    }
  },
  {
    caseId: "fileset_disjoint_concurrent", category: "CONCURRENCY", run(context) {
      const { config, engine } = engineContext(context);
      const left = registerFileset(engine, ["apps/web"], "8");
      const right = registerFileset(engine, ["packages/ledger/index.mjs"], "9");
      const first = engine.claim(claimFor(config, [{ resourceId: left, mode: "EXCLUSIVE_WRITE", units: 1 }]));
      const second = engine.claim(claimFor(config, [{ resourceId: right, mode: "EXCLUSIVE_WRITE", units: 1 }]));
      assert.equal(first.state, "OFFERED");
      assert.equal(second.state, "OFFERED");
      return { disjointOffers: 2 };
    }
  },
  {
    caseId: "fileset_casefold_overlap", category: "CONFLICT_DOMAIN", run(context) {
      const { config, engine } = engineContext(context);
      const parent = registerFileset(engine, ["Apps/Web"], "8");
      const child = registerFileset(engine, ["apps/web/src/index.ts"], "9");
      engine.claim(claimFor(config, [{ resourceId: parent, mode: "EXCLUSIVE_WRITE", units: 1 }]));
      const blocked = engine.claim(claimFor(config, [{ resourceId: child, mode: "EXCLUSIVE_WRITE", units: 1 }]));
      assert.equal(blocked.terminal, "CUSTODY_QUEUED");
      return { caseSensitive: false, result: blocked.terminal };
    }
  },
  {
    caseId: "aged_writer_conflict_barrier", category: "FAIRNESS", run(context) {
      let now = new Date(FIXED_TIME);
      let monotonicNow = 0;
      const { config, engine } = engineContext(context, {
        clock: () => now,
        monotonicClock: () => monotonicNow,
        configure(candidate) { candidate.policy.queueAgingMs = 100; }
      });
      const [left, right] = terminalIds(config);
      accept(engine, engine.claim(claimFor(config, [{ resourceId: left, mode: "SHARED_READ", units: 1 }])));
      engine.claim(claimFor(config, [
        { resourceId: left, mode: "EXCLUSIVE_WRITE", units: 1 },
        { resourceId: right, mode: "EXCLUSIVE_WRITE", units: 1 }
      ], { priorityClass: "BACKGROUND" }));
      now = new Date("2026-08-15T12:00:00.201Z");
      monotonicNow = 201;
      const lateReader = engine.claim(claimFor(config, [{ resourceId: right, mode: "SHARED_READ", units: 1 }], { priorityClass: "CRITICAL_PATH" }));
      assert.equal(lateReader.terminal, "CUSTODY_QUEUED");
      return { agedMilliseconds: 201, result: lateReader.terminal };
    }
  },
  {
    caseId: "aged_writer_eventually_offered", category: "FAIRNESS", run(context) {
      let now = new Date(FIXED_TIME);
      let monotonicNow = 0;
      const { config, engine } = engineContext(context, {
        clock: () => now,
        monotonicClock: () => monotonicNow,
        configure(candidate) { candidate.policy.queueAgingMs = 100; }
      });
      const resourceId = terminalIds(config)[0];
      const current = accept(engine, engine.claim(claimFor(config, [{ resourceId, mode: "SHARED_READ", units: 1 }])));
      const writerCommand = claimFor(config, [{ resourceId, mode: "EXCLUSIVE_WRITE", units: 1 }], { priorityClass: "BACKGROUND" });
      assert.equal(engine.claim(writerCommand).terminal, "CUSTODY_QUEUED");
      now = new Date("2026-08-15T12:00:00.201Z");
      monotonicNow = 201;
      closeLease(engine, current);
      const writer = engine.status().leases.find(({ requestId }) => requestId === writerCommand.requestId);
      assert.equal(writer.state, "OFFERED");
      return { result: writer.state };
    }
  },
  {
    caseId: "aged_writer_disjoint_bypass", category: "FAIRNESS", run(context) {
      let monotonicNow = 0;
      const { config, engine } = engineContext(context, {
        monotonicClock: () => monotonicNow,
        configure(candidate) { candidate.policy.queueAgingMs = 100; }
      });
      const [left, middle, disjoint] = terminalIds(config);
      accept(engine, engine.claim(claimFor(config, [{ resourceId: left, mode: "SHARED_READ", units: 1 }])));
      engine.claim(claimFor(config, [
        { resourceId: left, mode: "EXCLUSIVE_WRITE", units: 1 },
        { resourceId: middle, mode: "EXCLUSIVE_WRITE", units: 1 }
      ], { priorityClass: "BACKGROUND" }));
      monotonicNow = 201;
      const result = engine.claim(claimFor(config, [{ resourceId: disjoint, mode: "EXCLUSIVE_WRITE", units: 1 }]));
      assert.equal(result.state, "OFFERED");
      return { disjointResult: result.state };
    }
  },
  {
    caseId: "queue_deadline_known_noncommit", category: "FAIRNESS", run(context) {
      let now = new Date(FIXED_TIME);
      let monotonicNow = 0;
      const { config, engine } = engineContext(context, { clock: () => now, monotonicClock: () => monotonicNow });
      const resource = [{ resourceId: "GUI_SESSION:edgardelacruz", mode: "EXCLUSIVE", units: 1 }];
      accept(engine, engine.claim(claimFor(config, resource, { leaseTtlMs: 120_000, hardTtlMs: 180_000 })));
      const queued = claimFor(config, resource, { leaseTtlMs: 20_000, hardTtlMs: 60_000 });
      engine.claim(queued);
      now = new Date("2026-08-15T12:01:01.000Z");
      monotonicNow = 61_000;
      engine.expire();
      const retry = engine.claim(queued);
      assert.equal(retry.terminal, "CUSTODY_QUEUE_EXPIRED_KNOWN_NONCOMMIT");
      return { result: retry.terminal };
    }
  },
  {
    caseId: "idempotent_exact_replay", category: "FENCE_REPLAY", run(context) {
      const { config, engine } = engineContext(context);
      const command = claimFor(config, [{ resourceId: "GUI_SESSION:edgardelacruz", mode: "EXCLUSIVE", units: 1 }]);
      const first = engine.claim(command);
      const replay = engine.claim(command);
      assert.equal(replay.leaseId, first.leaseId);
      return { stableLease: true };
    }
  },
  {
    caseId: "idempotent_divergent_replay_rejected", category: "FENCE_REPLAY", run(context) {
      const { config, engine } = engineContext(context);
      const resource = [{ resourceId: "GUI_SESSION:edgardelacruz", mode: "EXCLUSIVE", units: 1 }];
      const first = claimFor(config, resource);
      engine.claim(first);
      const divergent = { ...first, operationIntentSha256: "f".repeat(64) };
      delete divergent.payloadSha256;
      divergent.payloadSha256 = sha256Json(divergent);
      return expectCode(() => engine.claim(divergent), "IDEMPOTENCY_DIGEST_CONFLICT_QUARANTINED");
    }
  },
  {
    caseId: "stale_epoch_rejected", category: "FENCE_REPLAY", run(context) {
      const { config, engine } = engineContext(context);
      const command = claimFor(config, [{ resourceId: "GUI_SESSION:edgardelacruz", mode: "EXCLUSIVE", units: 1 }], { protocolEpoch: "epoch_stale_w6" });
      return expectCode(() => engine.claim(command), "STALE_PROTOCOL_EPOCH");
    }
  },
  {
    caseId: "stale_fence_rejected", category: "FENCE_REPLAY", run(context) {
      const { config, engine } = engineContext(context);
      const resourceId = "GUI_SESSION:edgardelacruz";
      const lease = accept(engine, engine.claim(claimFor(config, [{ resourceId, mode: "EXCLUSIVE", units: 1 }])));
      return expectCode(() => engine.validateMutation({
        leaseId: lease.leaseId,
        rootId: lease.rootId,
        endpointId: lease.endpointId,
        protocolEpoch: config.epochId,
        resourceId,
        fence: lease.resources[0].fence + 1,
        operationDigestSha256: lease.operationIntentSha256
      }), "STALE_RESOURCE_FENCE");
    }
  },
  {
    caseId: "released_lease_replay_rejected", category: "FENCE_REPLAY", run(context) {
      const { config, engine } = engineContext(context);
      const resourceId = "GUI_SESSION:edgardelacruz";
      const lease = accept(engine, engine.claim(claimFor(config, [{ resourceId, mode: "EXCLUSIVE", units: 1 }])));
      closeLease(engine, lease);
      return expectCode(() => engine.validateMutation({
        leaseId: lease.leaseId,
        rootId: lease.rootId,
        endpointId: lease.endpointId,
        protocolEpoch: config.epochId,
        resourceId,
        fence: lease.resources[0].fence,
        operationDigestSha256: lease.operationIntentSha256
      }), "STALE_OR_INACTIVE_LEASE");
    }
  },
  {
    caseId: "monotonic_expiry_defeats_wall_clock_rollback", category: "FENCE_REPLAY", run(context) {
      let now = new Date(FIXED_TIME);
      let monotonicNow = 0;
      const { config, engine } = engineContext(context, { clock: () => now, monotonicClock: () => monotonicNow });
      const resourceId = "GUI_SESSION:edgardelacruz";
      const lease = accept(engine, engine.claim(claimFor(config, [{ resourceId, mode: "EXCLUSIVE", units: 1 }], { leaseTtlMs: 20_000, hardTtlMs: 40_000 })));
      now = new Date("2026-08-15T11:00:00.000Z");
      monotonicNow = 41_000;
      return expectCode(() => engine.validateMutation({
        leaseId: lease.leaseId,
        rootId: lease.rootId,
        endpointId: lease.endpointId,
        protocolEpoch: config.epochId,
        resourceId,
        fence: lease.resources[0].fence,
        operationDigestSha256: lease.operationIntentSha256
      }), "LEASE_EXPIRED");
    }
  },
  {
    caseId: "transaction_snapshot_restore_exact", category: "ROLLBACK", run(context) {
      const { config, engine } = engineContext(context);
      engine.claim(claimFor(config, [{ resourceId: terminalIds(config)[0], mode: "EXCLUSIVE_WRITE", units: 1 }]));
      const snapshot = engine.transactionSnapshot();
      const before = sha256Json(engine.exportState());
      engine.claim(claimFor(config, [{ resourceId: terminalIds(config)[1], mode: "EXCLUSIVE_WRITE", units: 1 }]));
      engine.restoreTransactionSnapshot(snapshot);
      assert.equal(sha256Json(engine.exportState()), before);
      return { restoredStateSha256: before };
    }
  },
  {
    caseId: "broker_failed_transition_rolls_back", category: "ROLLBACK", async run(context) {
      const config = brokerConfig(context, "rollback-broker");
      const broker = new CustodyBroker(config, { bootId: "boot_w6_rollback_broker" });
      broker.engine.resources.get("GUI_SESSION:edgardelacruz").fence = Number.MAX_SAFE_INTEGER;
      await broker.initialize();
      try {
        const payload = claimFor(config, [
          { resourceId: "GENERAL_PASTEBOARD:edgardelacruz", mode: "EXCLUSIVE", units: 1 },
          { resourceId: "GUI_SESSION:edgardelacruz", mode: "EXCLUSIVE", units: 1 }
        ]);
        const beforeState = sha256Json(broker.engine.exportState());
        const beforeHead = cloneJson(broker.journal.head);
        const result = await broker.dispatch(unsignedEnvelope(config, payload, "b"));
        assert.equal(result.terminal, "FENCE_SPACE_EXHAUSTED");
        assert.equal(sha256Json(broker.engine.exportState()), beforeState);
        assert.deepEqual(broker.journal.head, beforeHead);
        return { result: result.terminal, journalHeadUnchanged: true };
      } finally {
        await broker.closeServer();
      }
    }
  },
  {
    caseId: "restart_offer_known_noncommit", category: "RECOVERY", run(context) {
      const { config, engine } = engineContext(context, { bootId: "boot_w6_offer_before" });
      const offer = engine.claim(claimFor(config, [{ resourceId: "GUI_SESSION:edgardelacruz", mode: "EXCLUSIVE", units: 1 }]));
      engine.restart("boot_w6_offer_after");
      const restored = engine.leases.get(offer.leaseId);
      assert.equal(restored.state, "EXPIRED_SAFE");
      assert.equal(restored.terminal, "KNOWN_NONCOMMIT");
      return { state: restored.state, terminal: restored.terminal };
    }
  },
  {
    caseId: "restart_active_requires_recovery", category: "RECOVERY", run(context) {
      const { config, engine } = engineContext(context, { bootId: "boot_w6_active_before" });
      const lease = accept(engine, engine.claim(claimFor(config, [{ resourceId: "GUI_SESSION:edgardelacruz", mode: "EXCLUSIVE", units: 1 }])));
      engine.restart("boot_w6_active_after");
      const restarted = engine.leases.get(lease.leaseId);
      assert.equal(restarted.state, "RECOVERY_REQUIRED");
      assert.equal(restarted.terminal, "UNKNOWN");
      return { state: restarted.state, terminal: restarted.terminal };
    }
  },
  {
    caseId: "unknown_quarantine_blocks_reclaim", category: "RECOVERY", run(context) {
      const { config, engine } = engineContext(context);
      const resource = [{ resourceId: "GENERAL_PASTEBOARD:edgardelacruz", mode: "EXCLUSIVE", units: 1 }];
      const lease = accept(engine, engine.claim(claimFor(config, resource)));
      engine.markUnknown({ leaseId: lease.leaseId, rootId: lease.rootId, endpointId: lease.endpointId, evidenceSha256: "8".repeat(64), reason: "W6_UNKNOWN_FIXTURE" });
      return expectCode(() => engine.claim(claimFor(config, resource)), "RESOURCE_QUARANTINED");
    }
  },
  {
    caseId: "independent_readback_self_rejected", category: "RECOVERY", run(context) {
      const { config, engine } = engineContext(context);
      const lease = accept(engine, engine.claim(claimFor(config, [{ resourceId: "GUI_SESSION:edgardelacruz", mode: "EXCLUSIVE", units: 1 }], { rootId: "C0" })));
      return expectCode(() => independentReadback(engine, lease, "LOCAL_POSTSTATE_ESTABLISHED", {
        verifierRootId: lease.rootId,
        verifierEndpointId: lease.endpointId
      }), "READBACK_SELF_VERIFICATION_FORBIDDEN");
    }
  },
  {
    caseId: "independent_readback_exact_close", category: "RECOVERY", run(context) {
      const { config, engine } = engineContext(context);
      const lease = accept(engine, engine.claim(claimFor(config, [{ resourceId: "GUI_SESSION:edgardelacruz", mode: "EXCLUSIVE", units: 1 }])));
      const closed = closeLease(engine, lease);
      assert.equal(closed.state, "RELEASED");
      assert.equal(closed.terminal, "LOCAL_POSTSTATE_ESTABLISHED");
      return { state: closed.state, terminal: closed.terminal };
    }
  },
  {
    caseId: "independent_readback_replay_rejected", category: "RECOVERY", run(context) {
      const { config, engine } = engineContext(context);
      const lease = accept(engine, engine.claim(claimFor(config, [{ resourceId: "GUI_SESSION:edgardelacruz", mode: "EXCLUSIVE", units: 1 }])));
      const readback = independentReadback(engine, lease);
      engine.close({ leaseId: lease.leaseId, rootId: lease.rootId, endpointId: lease.endpointId, outcome: "LOCAL_POSTSTATE_ESTABLISHED", readbackId: readback.readbackId, readbackReceiptSha256: readback.readbackReceiptSha256 });
      return expectCode(() => engine.close({ leaseId: lease.leaseId, rootId: lease.rootId, endpointId: lease.endpointId, outcome: "LOCAL_POSTSTATE_ESTABLISHED", readbackId: readback.readbackId, readbackReceiptSha256: readback.readbackReceiptSha256 }), "LEASE_NOT_CLOSABLE");
    }
  },
  {
    caseId: "known_noncommit_reconciliation_releases", category: "RECOVERY", run(context) {
      const { config, engine } = engineContext(context);
      const resource = [{ resourceId: "GENERAL_PASTEBOARD:edgardelacruz", mode: "EXCLUSIVE", units: 1 }];
      const lease = accept(engine, engine.claim(claimFor(config, resource)));
      engine.markUnknown({ leaseId: lease.leaseId, rootId: lease.rootId, endpointId: lease.endpointId, evidenceSha256: "8".repeat(64), reason: "W6_UNKNOWN_FIXTURE" });
      const readback = independentReadback(engine, lease, "KNOWN_NONCOMMIT");
      const recovery = config.roots.find(({ rootId }) => rootId === "A0");
      const result = engine.reconcile({
        leaseId: lease.leaseId,
        outcome: "KNOWN_NONCOMMIT",
        readbackId: readback.readbackId,
        readbackReceiptSha256: readback.readbackReceiptSha256,
        recoveryIssuerSha256: "9".repeat(64),
        recoveryRootId: recovery.rootId,
        recoveryEndpointId: recovery.endpointId,
        aenRecoveryBindingSha256: "a".repeat(64)
      });
      assert.equal(result.state, "RELEASED");
      assert.equal(engine.resources.get(resource[0].resourceId).quarantine, null);
      return { state: result.state, quarantineCleared: true };
    }
  },
  {
    caseId: "handoff_requires_draining_predecessor", category: "WRITE_FORWARD", run(context) {
      const setup = handoffSetup(context);
      const acceptance = setup.engine.prepareHandoffSuccessor(
        { predecessorLeaseId: setup.predecessor.leaseId, successorClaim: setup.successorClaim },
        { successorAuthorizationEnvelopeSha256: "9".repeat(64) }
      );
      return expectCode(() => setup.engine.atomicHandoff({
        predecessorLeaseId: setup.predecessor.leaseId,
        successorAcceptanceId: acceptance.acceptanceId,
        successorClaimSha256: acceptance.successorClaimSha256,
        successorAuthorizationEnvelopeSha256: acceptance.successorAuthorizationEnvelopeSha256,
        predecessorCheckpointSha256: "8".repeat(64),
        predecessorReadbackId: `readback_${"0".repeat(32)}`,
        predecessorReadbackReceiptSha256: "0".repeat(64)
      }, { predecessorAuthorizationEnvelopeSha256: "a".repeat(64) }), "PREDECESSOR_NOT_DRAINING");
    }
  },
  {
    caseId: "handoff_requires_successor_precommit", category: "WRITE_FORWARD", run(context) {
      const setup = handoffSetup(context);
      setup.engine.beginDrain({ leaseId: setup.predecessor.leaseId, rootId: setup.predecessor.rootId, endpointId: setup.predecessor.endpointId, checkpointSha256: "8".repeat(64) });
      const readback = independentReadback(setup.engine, setup.predecessor);
      return expectCode(() => setup.engine.atomicHandoff({
        predecessorLeaseId: setup.predecessor.leaseId,
        successorAcceptanceId: `handoff_${"0".repeat(32)}`,
        successorClaimSha256: "0".repeat(64),
        successorAuthorizationEnvelopeSha256: "9".repeat(64),
        predecessorCheckpointSha256: "8".repeat(64),
        predecessorReadbackId: readback.readbackId,
        predecessorReadbackReceiptSha256: readback.readbackReceiptSha256
      }, { predecessorAuthorizationEnvelopeSha256: "a".repeat(64) }), "HANDOFF_SUCCESSOR_PRECOMMIT_REQUIRED");
    }
  },
  {
    caseId: "handoff_atomic_transfer", category: "WRITE_FORWARD", run(context) {
      const setup = handoffSetup(context);
      const revisionBefore = setup.engine.resources.get(setup.resources[0].resourceId).revision;
      const { transfer } = completeHandoff(setup);
      const revisionAfter = setup.engine.resources.get(setup.resources[0].resourceId).revision;
      assert.equal(transfer.predecessor.state, "RELEASED");
      assert.equal(transfer.successor.state, "ACTIVE");
      assert.equal(revisionAfter, revisionBefore + 1);
      assert.equal(transfer.successor.resources[0].snapshotRevision, revisionAfter);
      return { predecessor: transfer.predecessor.state, successor: transfer.successor.state, revisionDelta: 1 };
    }
  },
  {
    caseId: "handoff_predecessor_fence_stale", category: "WRITE_FORWARD", run(context) {
      const setup = handoffSetup(context);
      completeHandoff(setup);
      return expectCode(() => setup.engine.validateMutation({
        leaseId: setup.predecessor.leaseId,
        rootId: setup.predecessor.rootId,
        endpointId: setup.predecessor.endpointId,
        protocolEpoch: setup.config.epochId,
        resourceId: setup.resources[0].resourceId,
        fence: setup.predecessor.resources[0].fence,
        operationDigestSha256: setup.predecessor.operationIntentSha256
      }), "STALE_OR_INACTIVE_LEASE");
    }
  },
  {
    caseId: "journal_chain_verifies", category: "JOURNAL", async run(context) {
      const journal = new CustodyJournal(journalPath(context, "journal-chain"), { bootId: "boot_w6_journal_chain", clock: () => new Date(FIXED_TIME) });
      await journal.initialize();
      await journal.append("W6_TEST_EVENT", { sequence: 1, nonEffectful: true });
      const head = await journal.verify();
      assert.equal(head.sequence, 1);
      return head;
    }
  },
  {
    caseId: "journal_tamper_detected", category: "JOURNAL", async run(context) {
      const journal = new CustodyJournal(journalPath(context, "journal-tamper"), { bootId: "boot_w6_journal_tamper", clock: () => new Date(FIXED_TIME) });
      await journal.initialize();
      await journal.append("W6_TEST_EVENT", { value: 1 });
      const eventPath = resolve(journal.eventsDirectory, "0000000000000001.event.json");
      const original = await readFile(eventPath, "utf8");
      await writeFile(eventPath, original.replace('"value":1', '"value":2'), { mode: 0o600 });
      return expectCodeAsync(() => journal.verify(), "JOURNAL_EVENT_DIGEST_MISMATCH");
    }
  },
  {
    caseId: "journal_exact_size_cap_accepted", category: "JOURNAL", async run(context) {
      const bootId = "boot_w6_journal_exact_cap";
      const journal = new CustodyJournal(journalPath(context, "journal-cap-exact"), { bootId, clock: () => new Date(FIXED_TIME) });
      await journal.initialize();
      const empty = makeJournalEvent({ sequence: 1, previousEventHash: JOURNAL_ZERO_HASH, eventClass: "W6_BOUNDARY_EVENT", payload: { value: "" }, bootId, observedAtUtc: FIXED_TIME });
      const exactLength = MAX_JOURNAL_EVENT_BYTES - Buffer.byteLength(`${canonicalize(empty)}\n`, "utf8");
      await journal.append("W6_BOUNDARY_EVENT", { value: "x".repeat(exactLength) });
      const size = (await stat(resolve(journal.eventsDirectory, "0000000000000001.event.json"))).size;
      assert.equal(size, MAX_JOURNAL_EVENT_BYTES);
      return { acceptedBytes: size };
    }
  },
  {
    caseId: "journal_oversize_rejected_atomically", category: "JOURNAL", async run(context) {
      const bootId = "boot_w6_journal_over_cap";
      const journal = new CustodyJournal(journalPath(context, "journal-cap-reject"), { bootId, clock: () => new Date(FIXED_TIME) });
      await journal.initialize();
      const empty = makeJournalEvent({ sequence: 1, previousEventHash: JOURNAL_ZERO_HASH, eventClass: "W6_BOUNDARY_EVENT", payload: { value: "" }, bootId, observedAtUtc: FIXED_TIME });
      const exactLength = MAX_JOURNAL_EVENT_BYTES - Buffer.byteLength(`${canonicalize(empty)}\n`, "utf8");
      await expectCodeAsync(() => journal.append("W6_BOUNDARY_EVENT", { value: "x".repeat(exactLength + 1) }), "JOURNAL_EVENT_TOO_LARGE");
      assert.deepEqual(journal.head, { sequence: 0, eventHash: JOURNAL_ZERO_HASH });
      assert.deepEqual(await readdir(journal.eventsDirectory), []);
      return { rejectedBytes: MAX_JOURNAL_EVENT_BYTES + 1, headSequence: 0 };
    }
  },
  {
    caseId: "runtime_singleton_exclusion", category: "RUNTIME_SINGLETON", async run(context) {
      const config = brokerConfig(context, "runtime-singleton");
      const left = new CustodyBroker(config, { bootId: "boot_w6_singleton_left" });
      const right = new CustodyBroker(config, { bootId: "boot_w6_singleton_right" });
      const outcomes = await Promise.allSettled([left.initialize(), right.initialize()]);
      assert.equal(outcomes.filter(({ status }) => status === "fulfilled").length, 1);
      const denial = outcomes.find(({ status }) => status === "rejected").reason;
      assert.match(denial.code, /^BROKER_RUNTIME_/u);
      const owner = outcomes[0].status === "fulfilled" ? left : right;
      await owner.closeServer();
      return { owners: 1, denialCode: denial.code };
    }
  },
  {
    caseId: "suite_source_no_effect_apis", category: "PRIVACY_SOURCE", async run() {
      const source = await readFile(SUITE_SOURCE_PATH, "utf8");
      const forbidden = [
        ["node:child", "_process"].join(""),
        ["node:h", "ttp"].join(""),
        ["node:h", "ttps"].join(""),
        ["node:n", "et"].join(""),
        ["CGEvent", "Post"].join(""),
        ["AXIsProcess", "TrustedWithOptions"].join(""),
        ["NSPaste", "board"].join(""),
        ["osas", "cript"].join("")
      ];
      const present = forbidden.filter((term) => source.includes(term));
      assert.deepEqual(present, []);
      return { scannedBytes: Buffer.byteLength(source), forbiddenMatches: 0 };
    }
  },
  {
    caseId: "broker_source_no_external_clients", category: "PRIVACY_SOURCE", async run() {
      const source = await readFile(resolve(SOURCE_DIRECTORY, "broker.mjs"), "utf8");
      const forbidden = [
        ["create", "Connection("].join(""),
        ["fetch", "("].join(""),
        ["node:h", "ttp"].join(""),
        ["node:h", "ttps"].join(""),
        ["node:d", "gram"].join("")
      ];
      const present = forbidden.filter((term) => source.includes(term));
      assert.deepEqual(present, []);
      return { scannedBytes: Buffer.byteLength(source), outboundClientMatches: 0 };
    }
  },
  {
    caseId: "config_private_material_absent", category: "PRIVACY_SOURCE", run(context) {
      const text = context.configBytes.toString("utf8");
      const forbidden = [
        ["BEGIN ", "PRIVATE KEY"].join(""),
        ["PUSHOVER_", "TOKEN"].join(""),
        ["service", "_role"].join(""),
        ["mnemo", "nic"].join("")
      ];
      const present = forbidden.filter((term) => text.includes(term));
      assert.deepEqual(present, []);
      return { scannedBytes: context.configBytes.length, privateMaterialMatches: 0 };
    }
  },
  {
    caseId: "source_set_digest_complete", category: "PRIVACY_SOURCE", run(context) {
      assert.ok(context.sourceFiles.length >= 8);
      assert.equal(new Set(context.sourceFiles.map(({ path }) => path)).size, context.sourceFiles.length);
      assert.match(context.sourceSha256, /^[0-9a-f]{64}$/u);
      return { sourceFileCount: context.sourceFiles.length, sourceSha256: context.sourceSha256 };
    }
  },
  {
    caseId: "receipt_field_policy_closed", category: "PRIVACY_SOURCE", run() {
      const allowed = [
        "schemaVersion", "documentClass", "protocol", "packageStatus", "proofMode", "terminal",
        "generatedAtUtc", "configSha256", "sourceSha256", "proofSuiteSourceSha256", "sourceFileCount",
        "caseCatalogSha256", "caseCount", "passedCount", "failedCount", "timing", "journalBytes",
        "runtime", "cases", "effectBoundary", "temporaryStateRemoved"
      ];
      assert.equal(new Set(allowed).size, allowed.length);
      assert.equal(allowed.some((key) => /hostname|username|secret|raw.*title|clipboard.*content/iu.test(key)), false);
      return { allowedTopLevelFields: allowed.length, privacyFieldMatches: 0 };
    }
  }
];

function percentile(values, ratio) {
  assert.ok(values.length > 0);
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.max(0, Math.ceil(sorted.length * ratio) - 1)];
}

function safeErrorCode(error) {
  const candidate = typeof error?.code === "string" ? error.code : "CASE_ASSERTION_FAILED";
  return /^[A-Z][A-Z0-9_]{1,127}$/u.test(candidate) ? candidate : "CASE_ASSERTION_FAILED";
}

async function runCase(definition, context) {
  const started = performance.now();
  try {
    const evidence = await definition.run(context);
    const durationMicros = Math.max(0, Math.round((performance.now() - started) * 1_000));
    return {
      caseId: definition.caseId,
      category: definition.category,
      status: "PASS",
      durationMicros,
      evidenceSha256: sha256Json(evidence ?? { asserted: true })
    };
  } catch (error) {
    const durationMicros = Math.max(0, Math.round((performance.now() - started) * 1_000));
    return {
      caseId: definition.caseId,
      category: definition.category,
      status: "FAIL",
      durationMicros,
      evidenceSha256: sha256Json({ caseId: definition.caseId, errorCode: safeErrorCode(error) }),
      errorCode: safeErrorCode(error)
    };
  }
}

async function directoryBytes(path) {
  let total = 0;
  let entries;
  try { entries = await readdir(path, { withFileTypes: true }); }
  catch (error) { if (error.code === "ENOENT") return 0; throw error; }
  for (const entry of entries) {
    const child = resolve(path, entry.name);
    if (entry.isDirectory()) total += await directoryBytes(child);
    else if (entry.isFile()) total += (await stat(child)).size;
  }
  return total;
}

async function allJournalBytes(journalDirectories) {
  let total = 0;
  for (const path of [...journalDirectories].sort()) total += await directoryBytes(path);
  return total;
}

async function sourceIdentity() {
  const names = (await readdir(SOURCE_DIRECTORY)).filter((name) => name.endsWith(".mjs")).sort();
  const sourceFiles = [];
  for (const name of names) {
    const bytes = await readFile(resolve(SOURCE_DIRECTORY, name));
    sourceFiles.push({ path: `src/${name}`, sha256: sha256Bytes(bytes) });
  }
  return { sourceFiles, sourceSha256: sha256Json(sourceFiles) };
}

function validateReceiptPrivacy(receipt) {
  const bytes = canonicalize(receipt);
  const forbidden = [
    ["BEGIN ", "PRIVATE KEY"].join(""),
    ["rawWindow", "Title"].join(""),
    ["PUSHOVER_", "TOKEN"].join(""),
    ["service", "_role"].join(""),
    ["mnemo", "nic"].join("")
  ];
  assert.deepEqual(forbidden.filter((term) => bytes.includes(term)), []);
  assert.deepEqual(receipt.effectBoundary, { ...ZERO_EFFECTS, receiptFilesWritten: 1, temporaryFilesCreated: true });
  return bytes;
}

async function validateReceiptOutputPath(path) {
  assert.equal(resolve(path), path, "W6 output path must be absolute and normalized");
  const packageRelative = relative(PACKAGE_ROOT, path);
  assert.ok(packageRelative === ".." || packageRelative.startsWith(`..${sep}`), "W6 output path must be outside the immutable package");
  await assertNoSymlinkComponents(dirname(path));
  assert.equal(await realpath(dirname(path)), dirname(path), "W6 output parent must be a canonical real directory");
  try {
    await lstat(path);
    assert.fail("W6 output path already exists");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

async function writeReceipt(path, bytes) {
  await validateReceiptOutputPath(path);
  const handle = await open(path, "wx", 0o600);
  try {
    await handle.writeFile(Buffer.from(`${bytes}\n`, "utf8"));
    await handle.sync();
  } finally {
    await handle.close();
  }
  const metadata = await lstat(path);
  assert.equal(metadata.isFile(), true);
  assert.equal(metadata.nlink, 1);
  assert.equal(metadata.mode & 0o077, 0);
}

function parseCli(argv) {
  assert.equal(argv.length, 4, "Usage: node scripts/run-w6-host-proof.mjs --config /absolute/config.json --output /absolute/private/receipt.json");
  const flags = new Map();
  for (let index = 0; index < argv.length; index += 2) {
    assert.match(argv[index], /^--(?:config|output)$/u);
    assert.equal(flags.has(argv[index]), false);
    flags.set(argv[index], argv[index + 1]);
  }
  assert.equal(flags.size, 2);
  return { configPath: flags.get("--config"), outputPath: flags.get("--output") };
}

export async function runW6HostProof({ configPath, outputPath, generatedAt = new Date() }) {
  assert.equal(resolve(configPath), configPath, "W6 config path must be absolute and normalized");
  assert.ok(generatedAt instanceof Date && Number.isFinite(generatedAt.getTime()), "W6 generatedAt clock must be valid");
  await validateReceiptOutputPath(outputPath);
  const { bytes: configBytes } = await readRegularFile(configPath, { context: "W6 host configuration" });
  const candidateConfig = parseJsonStrict(configBytes.toString("utf8"), "W6 host configuration");
  assert.equal(candidateConfig.runtimeMode, "CANDIDATE", "W6 host proof requires the verified runtime-shadow CANDIDATE configuration");
  assert.equal(candidateConfig.allowActivation, false, "W6 host proof requires a non-activating runtime-shadow configuration");
  validateConfigObject(candidateConfig);
  const { sourceFiles, sourceSha256 } = await sourceIdentity();
  const proofSuiteSourceSha256 = sha256Bytes(await readFile(SUITE_SOURCE_PATH));
  const tempRoot = await realpath(await mkdtemp(resolve(tmpdir(), "agng-sector10-w6-")));
  await assertNoSymlinkComponents(tempRoot);
  const context = {
    candidateConfig,
    configBytes,
    configSha256: sha256Bytes(configBytes),
    sourceFiles,
    sourceSha256,
    tempRoot,
    journalDirectories: new Set()
  };
  context.fixtureConfig = activeFixtureConfig(candidateConfig, tempRoot);

  const totalStarted = performance.now();
  const cases = [];
  let journalBytes = 0;
  let temporaryStateRemoved = false;
  try {
    for (const definition of CASES) cases.push(await runCase(definition, context));
    journalBytes = await allJournalBytes(context.journalDirectories);
  } finally {
    const cleanupStarted = performance.now();
    try {
      await rm(tempRoot, { recursive: true, force: false });
      temporaryStateRemoved = true;
      cases.push({
        caseId: "temporary_state_removed",
        category: "TEMP_STATE",
        status: "PASS",
        durationMicros: Math.max(0, Math.round((performance.now() - cleanupStarted) * 1_000)),
        evidenceSha256: sha256Json({ temporaryStateRemoved: true })
      });
    } catch (error) {
      cases.push({
        caseId: "temporary_state_removed",
        category: "TEMP_STATE",
        status: "FAIL",
        durationMicros: Math.max(0, Math.round((performance.now() - cleanupStarted) * 1_000)),
        evidenceSha256: sha256Json({ temporaryStateRemoved: false, errorCode: safeErrorCode(error) }),
        errorCode: safeErrorCode(error)
      });
    }
  }

  const passedCount = cases.filter(({ status }) => status === "PASS").length;
  const failedCount = cases.length - passedCount;
  const durations = cases.map(({ durationMicros }) => durationMicros);
  const terminal = failedCount === 0 && temporaryStateRemoved ? PASS_TERMINAL : FAIL_TERMINAL;
  const receipt = {
    schemaVersion: "1.0",
    documentClass: RECEIPT_CLASS,
    protocol: candidateConfig.protocol,
    packageStatus: "CANDIDATE_NOT_ACTIVE",
    proofMode: "NON_EFFECTFUL_TEMP_STATE",
    terminal,
    generatedAtUtc: generatedAt.toISOString(),
    configSha256: context.configSha256,
    sourceSha256,
    proofSuiteSourceSha256,
    sourceFileCount: sourceFiles.length,
    caseCatalogSha256: sha256Json(CASES.map(({ caseId, category }) => ({ caseId, category })).concat([{ caseId: "temporary_state_removed", category: "TEMP_STATE" }])),
    caseCount: cases.length,
    passedCount,
    failedCount,
    timing: {
      unit: "microseconds",
      p50: percentile(durations, 0.50),
      p95: percentile(durations, 0.95),
      total: Math.max(0, Math.round((performance.now() - totalStarted) * 1_000))
    },
    journalBytes,
    runtime: {
      nodeVersion: process.version,
      platform: process.platform,
      architecture: process.arch
    },
    cases,
    effectBoundary: { ...ZERO_EFFECTS, receiptFilesWritten: 1, temporaryFilesCreated: true },
    temporaryStateRemoved
  };
  const receiptBytes = validateReceiptPrivacy(receipt);
  await writeReceipt(outputPath, receiptBytes);
  return receipt;
}

if (process.argv[1] && import.meta.url === new URL(`file://${resolve(process.argv[1])}`).href) {
  const receipt = await runW6HostProof(parseCli(process.argv.slice(2)));
  process.stdout.write(`${canonicalize(receipt)}\n`);
  if (receipt.failedCount > 0) process.exitCode = 1;
}
