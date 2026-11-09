#!/usr/bin/env node

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import {
  assertSha,
  isSafeRelativePath,
  readStrictJson,
  sha256Bytes,
  sha256File
} from "./lib.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const manifestRelative = "verification/PACKAGE_MANIFEST.v3.json";
const manifestSidecarRelative = `${manifestRelative}.sha256`;
const dependencySpecs = [
  {
    label: "v2-live-activation-envelope",
    archive: "dependencies/C0_CURSOR_GROK_THREE_PAIR_LIVE_ACTIVATION_EXECUTION_ENVELOPE_v2.tar.gz",
    sidecar: "dependencies/C0_CURSOR_GROK_THREE_PAIR_LIVE_ACTIVATION_EXECUTION_ENVELOPE_v2.tar.gz.sha256",
    sha256: "488d33eaadfe178135b86826dc0593e285d0745c7595d415e0f108c96e2ff021",
    internalManifest: "C0_CURSOR_GROK_THREE_PAIR_LIVE_ACTIVATION_EXECUTION_ENVELOPE_v2/verification/EXECUTION_ENVELOPE_MANIFEST.v2.json",
    internalManifestSha256: "b9320f4b567e5aee66bee3ee409130ddd11d11e9a8f7981f987d06c0b84004fd"
  },
  {
    label: "peach-coverage-to-closure",
    archive: "dependencies/C0_MODUS_OPERANDI_COVERAGE_TO_CLOSURE_v1.tar.gz",
    sidecar: "dependencies/C0_MODUS_OPERANDI_COVERAGE_TO_CLOSURE_v1.tar.gz.sha256",
    sha256: "9cce6575f9fc45c851e6f70128be852da425c50392dd5bdfde8e53ac57e929ae",
    internalManifest: "C0_MODUS_OPERANDI_COVERAGE_TO_CLOSURE_v1/PACKAGE_MANIFEST.v1.json",
    internalManifestSha256: "748b3e9e5c8634ae5517afc736e56659e1d80ba7e40e02c172c4e5b2a0a64977"
  }
];

function requiredFile(relative) {
  if (!isSafeRelativePath(relative)) throw new Error(`unsafe path: ${relative}`);
  const absolute = path.join(root, relative);
  const stat = fs.lstatSync(absolute, { throwIfNoEntry: false });
  if (!stat || !stat.isFile() || stat.isSymbolicLink()) throw new Error(`missing/unsafe regular file: ${relative}`);
  return absolute;
}

function walkFiles(directory, prefix = "") {
  const output = [];
  for (const name of fs.readdirSync(directory)) {
    const relative = prefix ? `${prefix}/${name}` : name;
    const absolute = path.join(directory, name);
    const stat = fs.lstatSync(absolute);
    if (stat.isSymbolicLink()) throw new Error(`symlink forbidden: ${relative}`);
    if (stat.isDirectory()) output.push(...walkFiles(absolute, relative));
    else if (stat.isFile()) output.push(relative);
    else throw new Error(`special file forbidden: ${relative}`);
  }
  return output;
}

function verifyManifest() {
  const manifest = readStrictJson(requiredFile(manifestRelative));
  if (manifest.schemaVersion !== "3.0.0"
      || manifest.status !== "LIVE_EXECUTION_AUTHORIZED_PACKAGE_BYTES_FROZEN_NOT_LIVE_STATE"
      || manifest.accountableRoot !== "CUR0"
      || manifest.liveExecutionAuthorized !== true
      || manifest.sourcePackageEffectCount !== 0
      || manifest.packageBytesProveLiveHandshakeCount !== 0
      || manifest.packageBytesProveLiveCustodyTransferCount !== 0) {
    throw new Error("package manifest status/authority/effect boundary mismatch");
  }
  const actualPayload = walkFiles(root)
    .filter((relative) => relative !== manifestRelative && relative !== manifestSidecarRelative)
    .sort((a, b) => Buffer.from(a).compare(Buffer.from(b)));
  if (!Array.isArray(manifest.entries) || manifest.entries.length !== actualPayload.length
      || manifest.payloadEntryCount !== actualPayload.length) {
    throw new Error("package manifest payload count mismatch");
  }
  const entryPaths = manifest.entries.map((entry) => entry.path);
  if (entryPaths.some((entry, index) => entry !== actualPayload[index])) throw new Error("package manifest inventory/order mismatch");
  const aggregateLines = [];
  let totalBytes = 0;
  for (const entry of manifest.entries) {
    assertSha(entry.sha256, `${entry.path}.sha256`);
    const absolute = requiredFile(entry.path);
    const bytes = fs.statSync(absolute).size;
    const digest = sha256File(absolute);
    if (entry.bytes !== bytes || entry.sha256 !== digest) throw new Error(`payload mismatch: ${entry.path}`);
    totalBytes += bytes;
    aggregateLines.push(`${digest}  ${bytes}  ${entry.path}\n`);
    if (entry.path.endsWith(".json")) readStrictJson(absolute);
  }
  const aggregate = sha256Bytes(Buffer.from(aggregateLines.join(""), "utf8"));
  if (manifest.payloadTotalBytes !== totalBytes || manifest.payloadAggregateSha256 !== aggregate) {
    throw new Error("payload aggregate mismatch");
  }
  const manifestSha256 = sha256File(requiredFile(manifestRelative));
  const sidecar = fs.readFileSync(requiredFile(manifestSidecarRelative), "utf8");
  if (sidecar !== `${manifestSha256}  PACKAGE_MANIFEST.v3.json\n`) throw new Error("manifest sidecar byte mismatch");
  return { manifest, manifestSha256, aggregate, totalBytes };
}

function verifyArchive(spec, temporary) {
  const archive = requiredFile(spec.archive);
  if (sha256File(archive) !== spec.sha256) throw new Error(`${spec.label} archive digest mismatch`);
  const sidecar = fs.readFileSync(requiredFile(spec.sidecar), "utf8");
  if (sidecar !== `${spec.sha256}  ${path.basename(spec.archive)}\n`) throw new Error(`${spec.label} sidecar mismatch`);
  const list = spawnSync("tar", ["-tzf", archive], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
  if (list.status !== 0) throw new Error(`${spec.label} archive cannot be listed: ${list.stderr.trim()}`);
  const members = list.stdout.split("\n").filter(Boolean);
  if (!members.length) throw new Error(`${spec.label} archive empty`);
  for (const member of members) {
    if (member.startsWith("/") || member.includes("\\") || member.split("/").includes("..")) {
      throw new Error(`${spec.label} unsafe archive member: ${member}`);
    }
  }
  const verbose = spawnSync("tar", ["-tvzf", archive], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
  if (verbose.status !== 0 || verbose.stdout.split("\n").filter(Boolean).some((line) => !["-", "d"].includes(line[0]))) {
    throw new Error(`${spec.label} contains link or special members`);
  }
  const destination = path.join(temporary, spec.label);
  fs.mkdirSync(destination, { recursive: true, mode: 0o700 });
  const extract = spawnSync("tar", ["-xzf", archive, "-C", destination], { encoding: "utf8" });
  if (extract.status !== 0) throw new Error(`${spec.label} extraction failed: ${extract.stderr.trim()}`);
  const internal = path.join(destination, spec.internalManifest);
  if (sha256File(internal) !== spec.internalManifestSha256) throw new Error(`${spec.label} internal manifest mismatch`);
  readStrictJson(internal);
  return { archiveSha256: spec.sha256, memberCount: members.length };
}

function verifySemantics() {
  const order = readStrictJson(requiredFile("execution/CUR0_THREE_ROOT_HANDSHAKE_MACHINE_ORDER.v3.json"));
  const map = readStrictJson(requiredFile("execution/ROOT_PAIR_CANONICALIZATION_MAP.v3.json"));
  const exactPairs = ["CUR0_A0", "CUR0_C0", "CUR0_G0"];
  if (order.analysisOnly !== false || order.executionAuthorized !== true || order.accountableRoot !== "CUR0") {
    throw new Error("machine order is not affirmatively live-authorized to CUR0");
  }
  if (JSON.stringify(order.canonicalPairsInSealedOrder) !== JSON.stringify(exactPairs)
      || JSON.stringify(order.completionPredicate.canonicalRootPairs) !== JSON.stringify(exactPairs)) {
    throw new Error("machine order canonical pair order mismatch");
  }
  const expectedMapping = [
    [1, "CLAUDE_CURSOR", "CUR0_A0", "C0"],
    [2, "CURSOR_CODEX", "CUR0_C0", "A0"],
    [3, "CURSOR_GROK", "CUR0_G0", "A0"]
  ];
  for (const [index, expected] of expectedMapping.entries()) {
    const actual = map.mapping[index];
    if (!actual || [actual.sealedOrdinal, actual.legacySchemaPairId, actual.canonicalRootPairId, actual.independentVerifier].some((value, position) => value !== expected[position])) {
      throw new Error(`canonicalization mapping mismatch at ordinal ${index + 1}`);
    }
  }
  if (map.laws.finalTripleActivationIsAtomic !== true
      || map.laws.childInheritanceCreatesNewHandshakeOrCustody !== false
      || map.laws.oldLiveStateImported !== false) {
    throw new Error("canonicalization atomicity/inheritance/import law mismatch");
  }
  const actions = order.waves.flatMap((wave) => wave.actions);
  const ids = new Set();
  const availableOutputs = new Set();
  let peachCount = 0;
  for (const action of actions) {
    if (ids.has(action.id) || availableOutputs.has(action.output)) throw new Error(`duplicate action/output: ${action.id}`);
    for (const required of action.requires) if (!availableOutputs.has(required)) throw new Error(`${action.id} has a forward/missing dependency ${required}`);
    ids.add(action.id); availableOutputs.add(action.output);
    if (action.effectClass === "PEACH_TRANSPORT") peachCount += 1;
  }
  if (actions.length !== 32 || peachCount !== 12) throw new Error("machine action/PEACH count mismatch");
  const completion = order.completionPredicate;
  if (completion.liveHandshakeCount !== 3 || completion.liveCustodyTransferCount !== 3
      || completion.formalDagTransitionCommitCount !== 1 || completion.fullCurrentReadinessCount !== 3
      || completion.degradedReadinessCount !== 0 || completion.rawSecretCount !== 0) {
    throw new Error("completion predicate is not exact 3/3/1 with safe readiness/secrets");
  }
  const owner = fs.readFileSync(requiredFile("OWNER_DIRECT_CUR0_THREE_HANDSHAKE_ACTIVATION_AUTHORIZATION.v3.md"), "utf8");
  for (const phrase of ["I authorize CUR0", "PEACH effect count = 0", "0 -> 3", "CUR0_THREE_ROOT_HANDSHAKES_LIVE", "Missing local code or machinery is implementation work"]) {
    if (!owner.includes(phrase)) throw new Error(`Owner authorization missing required phrase: ${phrase}`);
  }
  return { actionCount: actions.length, peachTransportActionCount: peachCount };
}

let temporary;
try {
  const envelope = verifyManifest();
  const semantics = verifySemantics();
  temporary = fs.mkdtempSync(path.join(os.tmpdir(), "cur0-v3-verify-"));
  const dependencies = dependencySpecs.map((spec) => ({ label: spec.label, ...verifyArchive(spec, temporary) }));
  const selfTest = spawnSync(process.execPath, [path.join(root, "bin", "self-test.mjs")], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024
  });
  if (selfTest.status !== 0) throw new Error(selfTest.stderr.trim() || "wave engine self-test failed");
  const selfTestReceipt = JSON.parse(selfTest.stdout);
  const receipt = {
    schemaVersion: "3.0.0",
    documentClass: "CUR0_THREE_ROOT_HANDSHAKE_PACKAGE_VERIFICATION_RECEIPT",
    status: "VERIFICATION_GATE_PASS",
    verifiedAtUtc: new Date().toISOString(),
    packageManifestSha256: envelope.manifestSha256,
    payloadAggregateSha256: envelope.aggregate,
    payloadEntryCount: envelope.manifest.payloadEntryCount,
    payloadTotalBytes: envelope.totalBytes,
    strictJsonParseAndDuplicateKeyMismatchCount: 0,
    symlinkOrSpecialFileCount: 0,
    externalArchiveOrSidecarRequiredCount: 0,
    embeddedDependencies: dependencies,
    machineActionCount: semantics.actionCount,
    peachTransportActionCount: semantics.peachTransportActionCount,
    engineSelfTestStatus: selfTestReceipt.status,
    engineSelfTestLiveEffectCount: selfTestReceipt.liveEffectCount,
    packageVerificationCreatesLiveState: false,
    liveExecutionAuthorized: true,
    next: "BOOTSTRAP_CUR0_DURABLE_RUN_AND_EXECUTE_WITH_AUTHENTICATED_LIVE_ADAPTER"
  };
  process.stdout.write(`${JSON.stringify(receipt, null, 2)}\n`);
} catch (error) {
  process.stderr.write(`VERIFICATION_GATE_FAIL: ${error.message}\n`);
  process.exitCode = 1;
} finally {
  if (temporary) fs.rmSync(temporary, { recursive: true, force: true });
}
