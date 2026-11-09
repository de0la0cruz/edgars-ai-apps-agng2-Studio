#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { assertSha, readStrictJson, safeRelativePath, sha256Bytes, sha256File } from "./lib.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const manifestRelative = "verification/PACKAGE_MANIFEST.v4.json";
const sidecarRelative = `${manifestRelative}.sha256`;

function required(relative) {
  if (!safeRelativePath(relative)) throw new Error(`unsafe path: ${relative}`);
  const absolute = path.join(root, relative);
  const stat = fs.lstatSync(absolute, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.isSymbolicLink()) throw new Error(`missing/unsafe regular file: ${relative}`);
  return absolute;
}

function walk(directory, prefix = "") {
  const output = [];
  for (const name of fs.readdirSync(directory)) {
    const relative = prefix ? `${prefix}/${name}` : name;
    const absolute = path.join(directory, name);
    const stat = fs.lstatSync(absolute);
    if (stat.isSymbolicLink()) throw new Error(`symlink forbidden: ${relative}`);
    if (stat.isDirectory()) output.push(...walk(absolute, relative));
    else if (stat.isFile()) output.push(relative);
    else throw new Error(`special file forbidden: ${relative}`);
  }
  return output;
}

function verifyManifest() {
  const manifest = readStrictJson(required(manifestRelative));
  if (manifest.schemaVersion !== "4.0.0"
      || manifest.status !== "LIVE_REPAIR_AUTHORIZED_PACKAGE_BYTES_FROZEN_NOT_LIVE_STATE"
      || manifest.accountableRoot !== "CUR0"
      || manifest.liveRepairExecutionAuthorized !== true
      || manifest.sourcePackageEffectCount !== 0
      || manifest.externalArchiveRequiredForPackageVerification !== false) {
    throw new Error("manifest effect/authority/verification boundary mismatch");
  }
  const actual = walk(root)
    .filter((relative) => relative !== manifestRelative && relative !== sidecarRelative)
    .sort((a, b) => Buffer.from(a).compare(Buffer.from(b)));
  if (!Array.isArray(manifest.entries) || manifest.payloadEntryCount !== actual.length || manifest.entries.length !== actual.length) {
    throw new Error("manifest entry count mismatch");
  }
  const lines = [];
  let total = 0;
  for (const [index, entry] of manifest.entries.entries()) {
    if (entry.path !== actual[index]) throw new Error(`manifest order/path mismatch at ${index}`);
    assertSha(entry.sha256, `${entry.path}.sha256`);
    const absolute = required(entry.path);
    const bytes = fs.statSync(absolute).size;
    const digest = sha256File(absolute);
    if (entry.bytes !== bytes || entry.sha256 !== digest) throw new Error(`payload mismatch: ${entry.path}`);
    if (entry.path.endsWith(".json")) readStrictJson(absolute);
    lines.push(`${digest}  ${bytes}  ${entry.path}\n`);
    total += bytes;
  }
  const aggregate = sha256Bytes(Buffer.from(lines.join(""), "utf8"));
  if (manifest.payloadTotalBytes !== total || manifest.payloadAggregateSha256 !== aggregate) throw new Error("manifest aggregate mismatch");
  const manifestSha256 = sha256File(required(manifestRelative));
  if (fs.readFileSync(required(sidecarRelative), "utf8") !== `${manifestSha256}  PACKAGE_MANIFEST.v4.json\n`) {
    throw new Error("manifest sidecar mismatch");
  }
  return { manifest, manifestSha256, aggregate };
}

function verifySemantics() {
  const order = readStrictJson(required("execution/CUR0_DUAL_ENDPOINT_REPAIR_MACHINE_ORDER.v4.json"));
  const map = readStrictJson(required("execution/ROOT_PAIR_ROLE_AND_VERIFIER_MAP.v4.json"));
  const dependencies = readStrictJson(required("execution/DEPENDENCY_AND_EVIDENCE_PINS.v4.json"));
  const exactPairs = ["CUR0_A0", "CUR0_C0", "CUR0_G0"];
  if (order.analysisOnly !== false || order.executionAuthorized !== true || order.accountableRoot !== "CUR0"
      || order.maximumComprehensiveRcaCycles !== 1 || order.maximumCanonicalVerifierAttemptsPerPair !== 2) {
    throw new Error("machine order is not exact bounded live repair authority");
  }
  if (JSON.stringify(order.canonicalPairsInSealedOrder) !== JSON.stringify(exactPairs)) throw new Error("machine pair order mismatch");
  const actions = order.waves.flatMap((wave) => wave.actions);
  const ids = new Set();
  const outputs = new Set();
  for (const action of actions) {
    if (ids.has(action.id) || outputs.has(action.output)) throw new Error(`duplicate action/output: ${action.id}`);
    for (const predecessor of action.requires) if (!outputs.has(predecessor)) throw new Error(`${action.id} missing/forward predecessor ${predecessor}`);
    ids.add(action.id); outputs.add(action.output);
  }
  const completion = order.completionPredicate;
  for (const [field, expected] of Object.entries({
    liveHandshakeCount: 3,
    liveCustodyTransferCount: 3,
    formalDagTransitionCommitCount: 1,
    counterpartyPartyMaterializationCommittedCount: 3,
    endpointReadbackCount: 6,
    endpointPairStateEqualityCount: 3,
    canonicalVerifierVerifiedCurrentMatchCount: 3,
    unreconciledAuthoritativeLeafCount: 0,
    unknownOrQuarantinedRequiredStateCount: 0,
    phantomVerifierAttestationReferenceCount: 0,
    peachSemanticEffectCount: 0,
    rawSecretCount: 0
  })) if (completion[field] !== expected) throw new Error(`completion predicate mismatch: ${field}`);

  const expectedRows = [
    ["CUR0_A0", "A0", "C0"],
    ["CUR0_C0", "C0", "A0"],
    ["CUR0_G0", "G0", "A0"]
  ];
  for (const [index, expected] of expectedRows.entries()) {
    const row = map.pairs[index];
    if (!row || [row.canonicalRootPair, row.counterpartyRoot, row.canonicalVerifierRoot].some((value, offset) => value !== expected[offset])) {
      throw new Error(`role/verifier map mismatch at row ${index}`);
    }
  }
  if (map.pairs[2].g0RoleSeparation?.rolesInterchangeable !== false
      || map.pairs[2].g0RoleSeparation?.externalReceiptCanSatisfyPartyMaterialization !== false) {
    throw new Error("G0 dual-role separation missing");
  }
  if (dependencies.packageVerificationRequiresExternalArchives !== false || dependencies.executionRequiresLocatedAndVerifiedActualEvidence !== true) {
    throw new Error("dependency verification/discovery boundary mismatch");
  }

  const peach = readStrictJson(required("contracts/PEACH_TRANSPORT_ACCEPTANCE.v4.schema.json"));
  const peachProperties = peach.properties || {};
  if (peachProperties.transportEffectCount?.const !== 0 || peachProperties.semanticOutcomeEstablished?.const !== false
      || peachProperties.custodyTransferred?.const !== false || peachProperties.authorityGranted?.const !== false) {
    throw new Error("PEACH zero-effect law missing");
  }
  const request = readStrictJson(required("contracts/OPEN_VERDICT_VERIFIER_REQUEST.v4.schema.json"));
  if (request.additionalProperties !== false || Object.hasOwn(request.properties || {}, "requiredVerdict")) {
    throw new Error("open-verdict schema permits/predefines requiredVerdict");
  }
  const endpoint = readStrictJson(required("contracts/ROOT_PAIR_ENDPOINT_READBACK.v2.schema.json"));
  if (endpoint.properties?.documentClass?.const !== "ROOT_PAIR_ENDPOINT_READBACK"
      || endpoint.properties?.pairStateSha256?.$ref !== "#/$defs/sha") {
    throw new Error("common endpoint readback schema mismatch");
  }
  const owner = fs.readFileSync(required("OWNER_DIRECT_CUR0_DUAL_ENDPOINT_REPAIR_AND_COMPLETION_AUTHORIZATION.v4.md"), "utf8");
  for (const phrase of ["I directly authorize CUR0", "PEACH proves exact-byte transport only", "Maximum certification attempts", "CUR0_THREE_ROOT_DUAL_ENDPOINT_HANDSHAKES_AND_CUSTODY_GREEN"]) {
    if (!owner.includes(phrase)) throw new Error(`Owner authorization missing: ${phrase}`);
  }
  return { actionCount: actions.length, waveCount: order.waves.length, schemaCount: walk(path.join(root, "contracts")).filter((item) => item.endsWith(".json")).length };
}

try {
  const envelope = verifyManifest();
  const semantics = verifySemantics();
  const selfTest = spawnSync(process.execPath, [path.join(root, "bin", "self-test.mjs")], { cwd: root, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
  if (selfTest.status !== 0) throw new Error(selfTest.stderr.trim() || "completion validator self-test failed");
  const selfTestReceipt = JSON.parse(selfTest.stdout);
  process.stdout.write(`${JSON.stringify({
    schemaVersion: "4.0.0",
    documentClass: "CUR0_V4_PACKAGE_VERIFICATION_RECEIPT",
    status: "VERIFICATION_GATE_PASS",
    packageManifestSha256: envelope.manifestSha256,
    payloadAggregateSha256: envelope.aggregate,
    payloadEntryCount: envelope.manifest.payloadEntryCount,
    strictJsonAndDuplicateKeyMismatchCount: 0,
    symlinkOrSpecialFileCount: 0,
    externalArchiveRequiredCount: 0,
    machineActionCount: semantics.actionCount,
    machineWaveCount: semantics.waveCount,
    contractSchemaCount: semantics.schemaCount,
    completionValidatorSelfTestStatus: selfTestReceipt.status,
    divergentCounterpartyFixtureRejected: selfTestReceipt.divergentCounterpartyBundleRejected,
    packageVerificationCreatesLiveState: false,
    liveRepairExecutionAuthorized: true,
    next: "PASTE execution/PASTE_THIS_TO_CUR0.v4.md INTO AUTHENTICATED CUR0 WINDOW"
  }, null, 2)}\n`);
} catch (error) {
  process.stderr.write(`VERIFICATION_GATE_FAIL: ${error.message}\n`);
  process.exitCode = 1;
}
