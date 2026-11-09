#!/usr/bin/env node
/**
 * Host-local read-only status wrapper for AGNG-SIX-AGENT-SYNCHRONY/1.0.0.
 * Composes existing Sector 9/11 status with `dev --json`.
 * Does not grant custody, invoke a model, mutate AEN, send to terminals, or daemonize.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const OVERLAY_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = resolve(OVERLAY_DIR, "../../..");
const DEV = process.env.AGNG_DEV_BIN || "/Users/edgardelacruz/.local/bin/dev";
const CANONICAL_FILES = [
  "CONTRACT.md",
  "endpoint-map.json",
  "dispatch-policy.json",
  "ADOPTION_PROMPT.md",
  "AGENTS_SNIPPET.md",
  "CLAUDE_IMPORT_SNIPPET.md",
  "TOOL_DECISIONS.md",
  "bin/status.mjs",
];

function sha256(buf) {
  return createHash("sha256").update(buf).digest("hex");
}

function readJson(rel) {
  return JSON.parse(readFileSync(join(OVERLAY_DIR, rel), "utf8"));
}

function tryJsonCmd(bin, args, cwd) {
  try {
    const stdout = execFileSync(bin, args, {
      cwd,
      encoding: "utf8",
      timeout: 15000,
      stdio: ["ignore", "pipe", "pipe"],
    });
    try {
      return { ok: true, json: JSON.parse(stdout), rawBytes: Buffer.byteLength(stdout) };
    } catch {
      return {
        ok: false,
        json: null,
        error: "NON_JSON_OUTPUT",
        preview: stdout.slice(0, 200),
        rawBytes: Buffer.byteLength(stdout),
      };
    }
  } catch (err) {
    return { ok: false, json: null, error: String(err?.message || err).slice(0, 400) };
  }
}

function overlayDigest() {
  const files = {};
  for (const rel of CANONICAL_FILES) {
    const p = join(OVERLAY_DIR, rel);
    files[rel] = {
      sha256: sha256(readFileSync(p)),
      bytes: statSync(p).size,
    };
  }
  const canonical = Buffer.from(
    JSON.stringify({ protocol: "AGNG-SIX-AGENT-SYNCHRONY/1.0.0", files }, null, 2) + "\n",
  );
  return { digest: sha256(canonical), files };
}

function collectStatus() {
  const endpointMap = readJson("endpoint-map.json");
  const policy = readJson("dispatch-policy.json");
  const ping = tryJsonCmd(DEV, ["--json", "ping"], ROOT);
  const workspaces = tryJsonCmd(DEV, ["--json", "workspaces"], ROOT);
  const terminals = tryJsonCmd(DEV, ["--json", "terminals"], ROOT);
  const sector9 = tryJsonCmd(
    process.execPath,
    [
      join(
        ROOT,
        "WORKFLOWS/agng-sector9-agent-peer-fabric-v1.0.12-live-v110-predecessor-binding-successor/src/cli.mjs",
      ),
      "status",
    ],
    ROOT,
  );
  const topologyPath = join(ROOT, endpointMap.sector11?.boundTopology || "");
  const sector11Bound = Boolean(endpointMap.sector11?.boundTopology) && existsSync(topologyPath);

  const liveTerminals = Array.isArray(terminals.json?.terminals)
    ? terminals.json.terminals.map((t) => ({
        id: t.id,
        title: t.title,
        cwd: t.cwd,
      }))
    : [];

  return {
    protocol: "AGNG-SIX-AGENT-SYNCHRONY/1.0.0",
    documentClass: "SIX_AGENT_SYNCHRONY_STATUS",
    readOnly: true,
    grantsCustody: false,
    invokesModel: false,
    mutatesAen: false,
    daemon: false,
    hostRole: endpointMap.hostProof?.hostRole || "UNDETERMINED",
    projectRoot: ROOT,
    overlayDigest: overlayDigest(),
    agentastic: {
      devBin: DEV,
      ping: ping.json || { error: ping.error },
      workspaceCount: workspaces.json?.workspaces?.length ?? null,
    },
    sector9: {
      command: "status",
      ok: Boolean(sector9.json && !sector9.json.error),
      terminal: sector9.json?.terminal || "UNAVAILABLE",
      error: sector9.json?.error || sector9.error || null,
    },
    sector11: {
      activationStatus: endpointMap.sector11?.activationStatus,
      boundTopologyPresent: sector11Bound,
    },
    pairs: endpointMap.pairs,
    liveTerminals,
    policyHeartbeat: policy.heartbeat,
    authority: {
      canonicalAirWriteAllowed: false,
      externalEffectAuthorized: false,
      newBrokerCreated: false,
    },
  };
}

function reject(code, detail) {
  return { reject: true, code, detail, terminal: "QUARANTINED" };
}

function runNegativeTests() {
  const policy = readJson("dispatch-policy.json");
  const map = readJson("endpoint-map.json");
  const allowed = new Set(policy.routing.allowedPairs.map((p) => p.join(">")));
  const seenKeys = new Set();
  const epoch = "epoch_local_20260813_9cb592af";
  const fence = 1;
  const base = "b406924ecab0f70f67545782085d866df5fb72a0";
  const cases = [];

  function evaluate(node) {
    const pair = `${node.source}>${node.destination}`;
    const rev = `${node.destination}>${node.source}`;
    const counterpartOk = allowed.has(pair) || allowed.has(rev);
    if (!counterpartOk) return reject("WRONG_COUNTERPART", pair);
    if (node.epoch !== epoch || node.fence !== fence) return reject("STALE_EPOCH_OR_FENCE", `${node.epoch}/${node.fence}`);
    if (seenKeys.has(node.idempotencyKey)) return reject("DUPLICATE_IDEMPOTENCY_KEY", node.idempotencyKey);
    seenKeys.add(node.idempotencyKey);
    if (node.baseCommit !== base) return reject("MISMATCHED_BASE_COMMIT", node.baseCommit);
    if (node.compressedBytes > policy.capsuleLimits.sector11MaximumCompressedEnvelopeBytes) {
      return reject("OVERSIZED_CAPSULE", node.compressedBytes);
    }
    if (node.bundle && !node.bundleSha256) return reject("UNVERIFIED_BUNDLE", "missing sha256");
    if (node.source.startsWith("AIR/") && node.canonicalWrite === true) {
      return reject("AIR_CANONICAL_WRITE", node.source);
    }
    if (node.transportEqualsApproval === true) {
      return reject("TRANSPORT_IS_NOT_APPROVAL", "delivery_receipt");
    }
    return { reject: false, code: "ADMITTED_FOR_TEST_ONLY", terminal: "READY" };
  }

  const trials = [
    { name: "wrongCounterpart", node: { source: "MINI/A0", destination: "AIR/C0", epoch, fence, idempotencyKey: "k1", baseCommit: base, compressedBytes: 10, canonicalWrite: false, transportEqualsApproval: false } },
    { name: "staleEpochOrFence", node: { source: "MINI/A0", destination: "AIR/A0", epoch: "stale", fence: 0, idempotencyKey: "k2", baseCommit: base, compressedBytes: 10, canonicalWrite: false, transportEqualsApproval: false } },
    { name: "duplicateIdempotencyKey", node: { source: "MINI/C0", destination: "AIR/C0", epoch, fence, idempotencyKey: "dup", baseCommit: base, compressedBytes: 10, canonicalWrite: false, transportEqualsApproval: false }, twice: true },
    { name: "mismatchedBaseCommit", node: { source: "MINI/G0", destination: "AIR/G0", epoch, fence, idempotencyKey: "k4", baseCommit: "0".repeat(40), compressedBytes: 10, canonicalWrite: false, transportEqualsApproval: false } },
    { name: "oversizedCapsule", node: { source: "MINI/A0", destination: "AIR/A0", epoch, fence, idempotencyKey: "k5", baseCommit: base, compressedBytes: 1048577, canonicalWrite: false, transportEqualsApproval: false } },
    { name: "unverifiedBundle", node: { source: "AIR/C0", destination: "MINI/C0", epoch, fence, idempotencyKey: "k6", baseCommit: base, compressedBytes: 10, bundle: true, bundleSha256: null, canonicalWrite: false, transportEqualsApproval: false } },
    { name: "airCanonicalWriteRequest", node: { source: "AIR/C0", destination: "MINI/C0", epoch, fence, idempotencyKey: "k7", baseCommit: base, compressedBytes: 10, canonicalWrite: true, transportEqualsApproval: false } },
    { name: "transportEquatedToApproval", node: { source: "MINI/A0", destination: "AIR/A0", epoch, fence, idempotencyKey: "k8", baseCommit: base, compressedBytes: 10, canonicalWrite: false, transportEqualsApproval: true } },
  ];

  for (const trial of trials) {
    let result = evaluate(trial.node);
    if (trial.twice) {
      result = evaluate(trial.node);
    }
    cases.push({
      name: trial.name,
      expectedReject: true,
      rejected: result.reject === true,
      code: result.code,
      pass: result.reject === true,
    });
  }

  const exactPair = evaluate({
    source: "MINI/A0",
    destination: "AIR/A0",
    epoch,
    fence,
    idempotencyKey: "ok-pair",
    baseCommit: base,
    compressedBytes: 32,
    canonicalWrite: false,
    transportEqualsApproval: false,
  });

  return {
    airAuthority: map.airAuthority,
    expectedExactPairAdmittedForTestOnly: exactPair.reject === false,
    cases,
    allNegativeRejected: cases.every((c) => c.pass),
  };
}

function snippetBytesOk() {
  const agents = readFileSync(join(OVERLAY_DIR, "AGENTS_SNIPPET.md"));
  const claude = readFileSync(join(OVERLAY_DIR, "CLAUDE_IMPORT_SNIPPET.md"));
  return {
    agentsSnippetBytes: agents.length,
    claudeImportSnippetBytes: claude.length,
    under1KiB: agents.length < 1024 && claude.length < 1024,
  };
}

const mode = process.argv[2] || "status";
if (mode !== "status" && mode !== "canary-local") {
  console.error("usage: status.mjs [status|canary-local]");
  process.exit(2);
}
const out = collectStatus();
if (mode === "canary-local") {
  out.negativeTests = runNegativeTests();
  out.snippets = snippetBytesOk();
}
process.stdout.write(JSON.stringify(out, null, 2) + "\n");
