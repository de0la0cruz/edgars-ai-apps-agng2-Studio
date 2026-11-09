#!/usr/bin/env node

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function arg(name) { const index = process.argv.indexOf(name); return index >= 0 ? process.argv[index + 1] : undefined; }
function fail(message) { process.stderr.write(`PUBLIC_DEPLOYMENT_FINALIZATION_FAIL: ${message}\n`); process.exit(1); }
function sha256(bytes) { return crypto.createHash("sha256").update(bytes).digest("hex"); }
function sha256File(filePath) { return sha256(fs.readFileSync(filePath)); }
function canonical(value) { if (Array.isArray(value)) return value.map(canonical); if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])])); return value; }
function stableJson(value) { return JSON.stringify(canonical(value)); }

class StrictJsonParser {
  constructor(text, label) { this.text = text; this.label = label; this.i = 0; }
  error(message) { throw new Error(`${this.label}: ${message} at byte ${this.i}`); }
  ws() { while (/\s/.test(this.text[this.i] || "")) this.i += 1; }
  parse() { this.ws(); const value = this.value(); this.ws(); if (this.i !== this.text.length) this.error("trailing content"); return value; }
  value() {
    this.ws(); const char = this.text[this.i];
    if (char === "{") return this.object(); if (char === "[") return this.array(); if (char === "\"") return this.string();
    if (this.text.slice(this.i, this.i + 4) === "true") { this.i += 4; return true; }
    if (this.text.slice(this.i, this.i + 5) === "false") { this.i += 5; return false; }
    if (this.text.slice(this.i, this.i + 4) === "null") { this.i += 4; return null; }
    const match = this.text.slice(this.i).match(/^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/);
    if (!match) this.error("invalid value"); this.i += match[0].length; const number = Number(match[0]); if (!Number.isFinite(number)) this.error("non-finite number"); return number;
  }
  string() {
    const start = this.i; this.i += 1; let escaped = false;
    while (this.i < this.text.length) { const char = this.text[this.i]; if (!escaped && char === "\"") { this.i += 1; try { return JSON.parse(this.text.slice(start, this.i)); } catch { this.error("invalid string"); } } if (!escaped && char === "\\") escaped = true; else escaped = false; if (char.charCodeAt(0) < 0x20) this.error("control character"); this.i += 1; }
    this.error("unterminated string");
  }
  object() {
    const result = {}; const keys = new Set(); this.i += 1; this.ws(); if (this.text[this.i] === "}") { this.i += 1; return result; }
    while (true) { this.ws(); if (this.text[this.i] !== "\"") this.error("object key must be string"); const key = this.string(); if (keys.has(key)) this.error(`duplicate key ${key}`); keys.add(key); this.ws(); if (this.text[this.i] !== ":") this.error("missing colon"); this.i += 1; result[key] = this.value(); this.ws(); if (this.text[this.i] === "}") { this.i += 1; return result; } if (this.text[this.i] !== ",") this.error("missing comma"); this.i += 1; }
  }
  array() {
    const result = []; this.i += 1; this.ws(); if (this.text[this.i] === "]") { this.i += 1; return result; }
    while (true) { result.push(this.value()); this.ws(); if (this.text[this.i] === "]") { this.i += 1; return result; } if (this.text[this.i] !== ",") this.error("missing comma"); this.i += 1; }
  }
}

function parseStrict(filePath) { return new StrictJsonParser(fs.readFileSync(filePath, "utf8"), filePath).parse(); }
function regularFile(filePath, label) { const stat = fs.lstatSync(filePath, { throwIfNoEntry: false }); if (!stat?.isFile() || stat.isSymbolicLink()) fail(`${label} missing or not regular: ${filePath}`); return filePath; }
function resolveInside(base, relative, label) { if (typeof relative !== "string" || !relative || path.isAbsolute(relative)) fail(`${label} must be relative`); const result = path.resolve(base, relative); if (!result.startsWith(`${base}${path.sep}`)) fail(`${label} escapes base`); return regularFile(result, label); }
function resolveReference(target, evidenceDirectory, reference, label) { if (reference.startsWith("@evidence/")) return resolveInside(evidenceDirectory, reference.slice(10), label); return resolveInside(target, reference, label); }
function git(target, args) { const result = spawnSync("git", args, { cwd: target, encoding: "utf8" }); if (result.status !== 0) fail(`git ${args.join(" ")} failed: ${result.stderr || result.stdout}`); return result.stdout.trim(); }
function requireExact(value, expected, label) { for (const [key, wanted] of Object.entries(expected)) if (stableJson(value?.[key]) !== stableJson(wanted)) fail(`${label}.${key} mismatch`); }
function atomicJson(filePath, value) { fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o755 }); const temp = `${filePath}.tmp-${process.pid}`; fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o644, flag: "wx" }); parseStrict(temp); fs.renameSync(temp, filePath); return sha256File(filePath); }
function writeSidecar(filePath, digest) { fs.writeFileSync(`${filePath}.sha256`, `${digest}  ${path.basename(filePath)}\n`, { mode: 0o644 }); }
function deepFind(root, keys) { const wanted = new Set(keys); const seen = new Set(); function visit(value) { if (!value || typeof value !== "object" || seen.has(value)) return undefined; seen.add(value); if (!Array.isArray(value)) for (const [key, child] of Object.entries(value)) if (wanted.has(key)) return child; for (const child of Object.values(value)) { const found = visit(child); if (found !== undefined) return found; } return undefined; } return visit(root); }
function allocationMap(root) {
  const rows = new Map(); const seen = new Set();
  function visit(value) {
    if (!value || typeof value !== "object" || seen.has(value)) return; seen.add(value);
    if (!Array.isArray(value) && typeof value.allocationClass === "string" && typeof value.accountAddress === "string") {
      if (rows.has(value.allocationClass)) fail(`duplicate Step-1 allocation ${value.allocationClass}`);
      rows.set(value.allocationClass, value);
    }
    for (const child of Object.values(value)) visit(child);
  }
  visit(root); return rows;
}

const CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
function polymod(values) { const gen = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3]; let chk = 1; for (const value of values) { const top = chk >>> 25; chk = ((chk & 0x1ffffff) << 5) ^ value; for (let i = 0; i < 5; i += 1) if ((top >>> i) & 1) chk ^= gen[i]; } return chk >>> 0; }
function validateAddress(address) {
  if (typeof address !== "string" || address !== address.toLowerCase() || !address.startsWith("agng1")) fail(`invalid canary address ${address}`);
  const separator = address.lastIndexOf("1"); const hrp = address.slice(0, separator); const data = [...address.slice(separator + 1)].map((char) => CHARSET.indexOf(char));
  if (hrp !== "agng" || data.length < 7 || data.some((value) => value < 0)) fail(`invalid canary Bech32 address ${address}`);
  const expanded = [...[...hrp].map((char) => char.charCodeAt(0) >>> 5), 0, ...[...hrp].map((char) => char.charCodeAt(0) & 31)];
  if (polymod([...expanded, ...data]) !== 1) fail(`invalid canary checksum ${address}`);
  let accumulator = 0; let bits = 0; const bytes = [];
  for (const word of data.slice(0, -6)) { accumulator = (accumulator << 5) | word; bits += 5; while (bits >= 8) { bits -= 8; bytes.push((accumulator >>> bits) & 255); } }
  if (bytes.length !== 20 || bits >= 5 || ((accumulator << (8 - bits)) & 255) !== 0) fail(`invalid canary payload ${address}`);
}

async function fetchWithTimeout(url, label) {
  const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), 15000);
  try { return await fetch(url, { redirect: "follow", signal: controller.signal, headers: { "user-agent": "agng-deployment-finalizer/1" } }); } catch (error) { fail(`${label} live fetch failed: ${error.message}`); } finally { clearTimeout(timer); }
}

if (process.argv.includes("--self-test")) {
  const value = new StrictJsonParser('{"a":1,"b":[true,false,null]}', "self-test").parse(); if (value.a !== 1) throw new Error("parser self-test");
  let duplicate = false; try { new StrictJsonParser('{"a":1,"a":2}', "duplicate").parse(); } catch { duplicate = true; } if (!duplicate) throw new Error("duplicate self-test");
  process.stdout.write("PUBLIC_DEPLOYMENT_FINALIZER_SELF_TEST_PASS\n"); process.exit(0);
}

const targetInput = arg("--target"); const evidenceInput = arg("--evidence"); const outputInput = arg("--output");
if (!targetInput || !evidenceInput || !outputInput) fail("usage: finalize-public-deployment.mjs --target <clean deploy worktree> --evidence <index> --output <directory>");
const target = path.resolve(targetInput); const evidencePath = regularFile(path.resolve(evidenceInput), "deployment evidence index"); const evidenceDirectory = path.dirname(evidencePath); const output = path.resolve(outputInput);
if (!fs.statSync(target, { throwIfNoEntry: false })?.isDirectory()) fail("target repository missing");
const evidence = parseStrict(evidencePath);
if (evidence.schemaVersion !== "1.0.0" || evidence.documentClass !== "FORK_A_PUBLIC_DEPLOYMENT_EVIDENCE_INDEX") fail("evidence class/version mismatch");
requireExact(evidence.fixedIdentity, { profile: "AGNG_AEN_VALUE_V1", chainId: "agng-aen-value-1", baseDenom: "aagng", totalSupplyBaseUnits: "1000000000000000000000000" }, "fixedIdentity");
const greenNames = ["accepted_step3_step4_lineage_verified", "step2_successor_status_reconciled", "hermetic_host_processprobe_and_capability_green", "production_custody_green", "validator_independence_green", "production_blockchain_service_green", "supabase_migrations_rls_grants_auth_green", "local_bridge_idempotency_and_restart_green", "netlify_preview_and_production_green", "exact_one_canary_committed_and_projected", "public_https_application_and_ledger_readback_green", "rollback_backup_monitoring_and_reboot_recovery_green", "zero_secret_or_cross_profile_effect"];
if (Object.keys(evidence.greenPredicates || {}).sort().join("\n") !== [...greenNames].sort().join("\n")) fail("green predicate set mismatch");
for (const key of greenNames) if (evidence.greenPredicates[key] !== true) fail(`predicate not green: ${key}`);
if (evidence.source?.clean !== true || git(target, ["status", "--porcelain=v1", "--untracked-files=all"]) !== "") fail("deployment source worktree not clean");
if (git(target, ["rev-parse", "HEAD"]) !== evidence.source.commitOid || git(target, ["rev-parse", "HEAD^{tree}"]) !== evidence.source.treeOid) fail("deployment source OID/tree mismatch");

const expectedPaths = ["step1Binding", "step2Original", "step2StatusReconciliation", "step3Result", "step4Acceptance", "hostCapabilityEvidence", "productionCustodyEvidence", "validatorIndependenceEvidence", "productionCustodyManifest", "validatorSetManifest", "deploymentIntent", "blockchainEvidence", "supabaseEvidence", "bridgeEvidence", "netlifyEvidence", "readOnlyPilotEvidence", "cutoverEvidence", "stabilizationEvidence", "rollbackEvidence", "migrationManifest", "productionBuildManifest", "serviceConfigManifest", "rollbackPlan", "publicBundleSecretScan", "independentAudit"];
if (Object.keys(evidence.paths || {}).sort().join("\n") !== [...expectedPaths].sort().join("\n")) fail("evidence path set mismatch");
const files = {}; for (const [name, reference] of Object.entries(evidence.paths)) files[name] = resolveReference(target, evidenceDirectory, reference, name);
const digests = Object.fromEntries(Object.entries(files).map(([name, filePath]) => [name, sha256File(filePath)]));
const step1 = parseStrict(files.step1Binding); const step2Original = parseStrict(files.step2Original); const step3 = parseStrict(files.step3Result); const step4 = parseStrict(files.step4Acceptance); const intent = parseStrict(files.deploymentIntent);
if (step3.status !== "STEP3_EXECUTABLE_FREEZE_GREEN" || step4.status !== "ACCEPT_EXACT_EXECUTABLE_VALUE_PROFILE_FREEZE_ONLY") fail("Step 3/4 lineage not green");
if (stableJson(step3.digestSet) !== stableJson(step4.digestSet)) fail("Step 4 digest set differs from Step 3");
for (const key of ["install", "start", "sign", "broadcast", "cutover", "publicRpc", "funding"]) if (step4.nonEffectBoundary?.[key] !== false) fail(`historical Step 4 non-effect mismatch: ${key}`);
if (intent.documentClass !== "FORK_A_STEP5_IMMUTABLE_DEPLOYMENT_INTENT" || intent.status !== "STEP5_DEPLOYMENT_INTENT_GREEN") fail("deployment intent not green");
const authorizationPath = path.join(packageRoot, "OWNER_DIRECT_EXECUTION_AUTHORIZATION_STEP5_TO_PUBLIC_DEPLOYMENT.v1.md"); const authorizationSha = sha256File(authorizationPath);
requireExact(intent, { authorizationSha256: authorizationSha, step3ResultSha256: digests.step3Result, step4AcceptanceSha256: digests.step4Acceptance, acceptedCandidateSha256: step3.digestSet.executableCandidateDigest, topology: "INDEPENDENT_VALIDATOR_PRODUCTION_WITH_HARDWARE_OR_MULTISIG_CUSTODY_AND_OUTBOUND_BRIDGE" }, "deploymentIntent");
if (intent.source.clean !== true || intent.source.commitOid !== evidence.source.commitOid || intent.source.treeOid !== evidence.source.treeOid) fail("intent source differs from evidence");
if (new Date(intent.expiresAtUtc).getTime() <= Date.now() || new Date(intent.createdAtUtc).getTime() >= new Date(intent.expiresAtUtc).getTime()) fail("deployment intent expired or invalid");
const canaryBase = { sourceAllocationClass: "DEVNET_LIQUIDITY_FIXTURE", destinationAllocationClass: "DEVELOPER_CONTRIBUTOR_ALLOCATION", denom: "aagng", amountBaseUnits: "1", maximumFeeBaseUnits: "1000000000000" };
requireExact(intent.canary, canaryBase, "intent.canary");
const deploymentMaterial = { source: intent.source, targets: intent.targets, topology: intent.topology, artifacts: intent.artifacts, canary: canaryBase };
const expectedDeploymentId = `fork-a-deploy-${sha256(`${intent.step4AcceptanceSha256}\n${authorizationSha}\n${stableJson(deploymentMaterial)}`).slice(0, 32)}`;
if (intent.deploymentId !== expectedDeploymentId) fail("deployment ID derivation mismatch");
const expectedIdempotency = sha256(`${intent.deploymentId}\nDEVNET_LIQUIDITY_FIXTURE\nDEVELOPER_CONTRIBUTOR_ALLOCATION\naagng\n1`);
if (intent.canary.idempotencyKey !== expectedIdempotency || evidence.canary.idempotencyKey !== expectedIdempotency) fail("canary idempotency key mismatch");
if (stableJson(intent.targets) !== stableJson({ localHostId: evidence.targets.localHostId, productionHome: evidence.targets.productionHome, supabaseProjectRef: evidence.targets.supabaseProjectRef, supabaseUrl: evidence.targets.supabaseUrl, netlifySiteId: evidence.targets.netlifySiteId, netlifyProductionUrl: evidence.targets.netlifyProductionUrl, serviceManager: intent.targets.serviceManager })) fail("deployment targets differ from intent");
if (digests.migrationManifest !== intent.artifacts.migrationSetSha256 || digests.productionBuildManifest !== intent.artifacts.productionBuildSha256 || digests.serviceConfigManifest !== intent.artifacts.serviceConfigSha256 || digests.rollbackPlan !== intent.artifacts.rollbackPlanSha256 || digests.productionCustodyManifest !== intent.artifacts.productionCustodyManifestSha256 || digests.validatorSetManifest !== intent.artifacts.validatorSetManifestSha256) fail("intent artifact manifest digest mismatch");

function typed(name, documentClass, status) { const value = parseStrict(files[name]); if (value.documentClass !== documentClass || value.status !== status) fail(`${name} class/status mismatch`); return value; }
const reconciliation = typed("step2StatusReconciliation", "FORK_A_STEP2_STEP1_STATUS_RECONCILIATION", "STEP2_SUCCESSOR_STATUS_RECONCILED_GREEN");
requireExact(reconciliation, { step1BindingSha256: digests.step1Binding, step2OriginalSha256: digests.step2Original, step2OriginalPreserved: true, stalePredicate: "step1_owner_hrp_and_seven_public_addresses_bound", successorValue: true }, "step2StatusReconciliation");
if (deepFind(step2Original, ["step1_owner_hrp_and_seven_public_addresses_bound"]) !== false) fail("Step-2 original does not contain the reconciled historical false predicate");
const hostCapability = typed("hostCapabilityEvidence", "FORK_A_HOST_AND_CAPABILITY_GATE_EVIDENCE", "STEP4_5_STATUS_HOST_AND_CAPABILITY_GREEN");
requireExact(hostCapability, { fullAenSuitePassed: true, processProbePassed: true, processProbeSkippedOrWeakened: false, sustainedLoadThreshold: 4, hermeticHostActive: true, netlifyCapabilityWasActiveForEveryNetlifyEffect: true, netlifyCapabilityRequarantined: true, managedDenyBypassed: false, probeReceiptSha256: "5f0050641f1c3c3c8567e654678553dccad57219b2e89d8b91b655a18bfb08ee" }, "hostCapabilityEvidence");
const eventTuple = { NONE: [false, false], EVENT_A: [true, false], EVENT_B: [false, true] }[hostCapability.selectedCapabilityEvent]; if (!eventTuple || hostCapability.eventAConsumed !== eventTuple[0] || hostCapability.eventBConsumed !== eventTuple[1]) fail("capability event selection/consumption mismatch");
if (typeof hostCapability.sustainedLoadMaximum !== "number" || hostCapability.sustainedLoadMaximum >= 4) fail("V3 sustained load gate not green");
const custody = typed("productionCustodyEvidence", "FORK_A_PRODUCTION_CUSTODY_EVIDENCE", "PRODUCTION_CUSTODY_GREEN");
requireExact(custody, { manifestSha256: digests.productionCustodyManifest, keyBackedRoleCount: 5, hardwareBackedOrIndependentMultisig: true, independentMultisigOrHardwareClaim: true, localHotSignerOnly: false, recoveryQuorumTested: true, separationOfDuties: true, independentAttestation: true, addressesMatchAcceptedGenesis: true, secretExportCount: 0 }, "productionCustodyEvidence");
const validators = typed("validatorIndependenceEvidence", "FORK_A_VALIDATOR_INDEPENDENCE_EVIDENCE", "VALIDATOR_INDEPENDENCE_GREEN");
requireExact(validators, { manifestSha256: digests.validatorSetManifest, independentFailureDomains: true, duplicateConsensusIdentityCount: 0, duplicateSignStateWriterCount: 0, independentAttestation: true, matchesAcceptedGenesis: true }, "validatorIndependenceEvidence");
if (!Number.isInteger(validators.validatorCount) || validators.validatorCount < 4 || !Number.isInteger(validators.bftFaultTolerance) || validators.bftFaultTolerance < 1 || !Number.isInteger(validators.independentAdministratorCount) || validators.independentAdministratorCount < 2) fail("validator independence/fault tolerance not green");
const blockchain = typed("blockchainEvidence", "FORK_A_PRODUCTION_BLOCKCHAIN_EVIDENCE", "STEP6_PRODUCTION_BLOCKCHAIN_GREEN");
requireExact(blockchain, { chainId: "agng-aen-value-1", profile: "AGNG_AEN_VALUE_V1", binarySha256: intent.artifacts.binarySha256, genesisSha256: intent.artifacts.genesisSha256, acceptedArtifactManifestSha256: step3.digestSet.artifactBinaryManifestSha256, serviceConfigSha256: intent.artifacts.serviceConfigSha256, serviceActive: true, serviceEnabled: true, exactBinaryAndGenesis: true, totalSupplyBaseUnits: "1000000000000000000000000", sevenAllocationsVerified: true, restartRecovery: true, validatorRpcPublic: false, unsafeRpcPublic: false, d1aDisjoint: true, singleSignerStateWriter: true }, "blockchainEvidence");
if (!Number.isInteger(blockchain.heightBefore) || !Number.isInteger(blockchain.heightAfter) || blockchain.heightAfter <= blockchain.heightBefore) fail("blockchain height continuity failed");
const supabase = typed("supabaseEvidence", "FORK_A_SUPABASE_PRODUCTION_EVIDENCE", "STEP7_SUPABASE_PRODUCTION_GREEN");
requireExact(supabase, { projectRef: intent.targets.supabaseProjectRef, projectUrl: intent.targets.supabaseUrl, migrationSetSha256: intent.artifacts.migrationSetSha256, migrationsApplied: true, exposedTableWithoutRlsCount: 0, missingExplicitGrantCount: 0, twoPrincipalIsolationPassed: true, authPassed: true, advisorCriticalOrErrorCount: 0, secretCount: 0 }, "supabaseEvidence");
const bridge = typed("bridgeEvidence", "FORK_A_LEDGER_BRIDGE_EVIDENCE", "STEP8_LEDGER_BRIDGE_GREEN");
requireExact(bridge, { serviceActive: true, serviceEnabled: true, localAiApplicationServiceActive: true, localAiApplicationRequestResultPassed: true, localAiApplicationRestartPassed: true, outboundOnly: true, publicInboundRpc: false, leastPrivilegeIdentity: true, idempotencyPassed: true, duplicateDeliveryPassed: true, unknownOutcomeQuarantinePassed: true, restartRecoveryPassed: true, projectionRepairPassed: true, secretCount: 0 }, "bridgeEvidence");
const netlify = typed("netlifyEvidence", "FORK_A_NETLIFY_PRODUCTION_EVIDENCE", "STEP9_NETLIFY_PRODUCTION_GREEN");
requireExact(netlify, { siteId: intent.targets.netlifySiteId, deployId: evidence.targets.netlifyDeployId, productionUrl: intent.targets.netlifyProductionUrl, productionBuildSha256: intent.artifacts.productionBuildSha256, previewPassed: true, productionPublished: true, httpsPassed: true, secretScanningEnabled: true, publicBundleSecretCount: 0, rollbackDeployId: intent.rollback.previousNetlifyDeployId }, "netlifyEvidence");
const readOnlyPilot = typed("readOnlyPilotEvidence", "FORK_A_PUBLIC_READ_ONLY_PILOT_EVIDENCE", "FORK_A_PUBLIC_READ_ONLY_PILOT_GREEN_AWAITING_PRODUCTION_CUSTODY");
requireExact(readOnlyPilot, { productionUrl: intent.targets.netlifyProductionUrl, httpsPassed: true, authPassed: true, boundedChainStatusPassed: true, valueIntentInsertAllowed: false, signingPathReachable: false, broadcastPathReachable: false, fundingEffectCount: 0, mutationDenialTestPassed: true }, "readOnlyPilotEvidence");
const cutover = typed("cutoverEvidence", "FORK_A_PUBLIC_CUTOVER_EVIDENCE", "STEP10_PUBLIC_CUTOVER_GREEN");
requireExact(cutover, { productionUrl: intent.targets.netlifyProductionUrl, publicHttpStatus: 200, canaryCommittedCount: 1, canaryDuplicateCommittedCount: 0, chainReadbackMatched: true, projectionMatched: true, uiReceiptMatched: true, supplyUnchanged: true }, "cutoverEvidence");
const stabilization = typed("stabilizationEvidence", "FORK_A_DEPLOYMENT_STABILIZATION_EVIDENCE", "STEP11_STABILIZATION_GREEN");
requireExact(stabilization, { failedProbeCount: 0, hostRestartRecovery: true, bridgeRestartRecovery: true, projectionRepair: true, backupReadable: true, rollbackTested: true }, "stabilizationEvidence"); if (!Number.isInteger(stabilization.probeCount) || stabilization.probeCount < 3) fail("insufficient stabilization probes");
const rollback = typed("rollbackEvidence", "FORK_A_DEPLOYMENT_ROLLBACK_EVIDENCE", "ROLLBACK_READY_GREEN");
requireExact(rollback, { maintenanceModeTested: true, bridgeFreezeTested: true, previousDeployRestoreTested: true, databaseRecoveryModeTested: true, chainResetForbidden: true }, "rollbackEvidence");
const secretScan = typed("publicBundleSecretScan", "FORK_A_PUBLIC_BUNDLE_SECRET_SCAN", "ZERO_SECRET_GREEN"); requireExact(secretScan, { sourceCount: 0, buildCount: 0, publicBundleCount: 0, logCount: 0, evidenceCount: 0 }, "secretScan");
const audit = typed("independentAudit", "FORK_A_PUBLIC_DEPLOYMENT_INDEPENDENT_AUDIT", "INDEPENDENT_DEPLOYMENT_AUDIT_GREEN");
requireExact(audit, { mismatchCount: 0, publicProbeRechecked: true, providerIdsRechecked: true, canaryRechecked: true, secretScanRechecked: true, rollbackRechecked: true }, "independentAudit"); if (!audit.auditorExecutionId || !audit.implementationExecutionId || audit.auditorExecutionId === audit.implementationExecutionId) fail("audit execution is not independent");

requireExact(evidence.canary, { sourceAllocationClass: "DEVNET_LIQUIDITY_FIXTURE", destinationAllocationClass: "DEVELOPER_CONTRIBUTOR_ALLOCATION", denom: "aagng", amountBaseUnits: "1", committedCount: 1, duplicateCommittedCount: 0, totalSupplyAfter: "1000000000000000000000000", projectionMatches: true }, "canary");
validateAddress(evidence.canary.sourceAddress); validateAddress(evidence.canary.destinationAddress); if (evidence.canary.sourceAddress === evidence.canary.destinationAddress) fail("canary source and destination are identical");
const allocationRules = new Map([
  ["FOUNDER_ORIGINATOR_ALLOCATION", ["100000000000000000000000", null]],
  ["GENESIS_VALIDATOR_BOOTSTRAP_STAKE", ["100000000000000000000000", null]],
  ["PROTOCOL_TREASURY_ALLOCATION", ["200000000000000000000000", "protocol_treasury"]],
  ["COMMUNITY_ECOSYSTEM_ALLOCATION", ["200000000000000000000000", "community_pool"]],
  ["FUTURE_VALIDATOR_AND_SECURITY_ALLOCATION", ["150000000000000000000000", null]],
  ["DEVELOPER_CONTRIBUTOR_ALLOCATION", ["100000000000000000000000", null]],
  ["DEVNET_LIQUIDITY_FIXTURE", ["150000000000000000000000", null]]
]);
const allocations = allocationMap(step1); if (allocations.size !== 7) fail("Step-1 allocation count is not seven");
const addresses = new Set(); let supply = 0n;
for (const [allocationClass, [amount, moduleAccount]] of allocationRules) {
  const row = allocations.get(allocationClass); if (!row) fail(`missing Step-1 allocation ${allocationClass}`);
  if (row.amountBaseUnits !== amount || stableJson(row.moduleAccount) !== stableJson(moduleAccount)) fail(`Step-1 allocation amount/module mismatch ${allocationClass}`);
  validateAddress(row.accountAddress); if (addresses.has(row.accountAddress)) fail(`duplicate Step-1 address ${row.accountAddress}`); addresses.add(row.accountAddress); supply += BigInt(row.amountBaseUnits);
}
if (supply !== 1000000000000000000000000n) fail("Step-1 supply conservation mismatch");
if (allocations.get("DEVNET_LIQUIDITY_FIXTURE").accountAddress !== evidence.canary.sourceAddress || allocations.get("DEVELOPER_CONTRIBUTOR_ALLOCATION").accountAddress !== evidence.canary.destinationAddress) fail("canary addresses do not equal exact Step-1 allocation bindings");
const fee = BigInt(evidence.canary.feeBaseUnits); if (fee < 0n || fee > 1000000000000n) fail("canary fee exceeds authority");
const sourcePre = BigInt(evidence.canary.sourcePreBalance); const sourcePost = BigInt(evidence.canary.sourcePostBalance); const destinationPre = BigInt(evidence.canary.destinationPreBalance); const destinationPost = BigInt(evidence.canary.destinationPostBalance);
if (sourcePost !== sourcePre - 1n - fee || destinationPost !== destinationPre + 1n) fail("canary balance arithmetic mismatch");
if (!Number.isInteger(evidence.canary.commitHeight) || evidence.canary.commitHeight < 1 || !/^[0-9A-Fa-f]{40,128}$/.test(evidence.canary.transactionHash)) fail("canary commit identity invalid");
if (evidence.canary.commitHeight > blockchain.heightAfter || evidence.liveProbes.chainId !== "agng-aen-value-1" || evidence.liveProbes.validatorRpcPubliclyReachable !== false || evidence.liveProbes.unsafeRpcPubliclyReachable !== false) fail("canary/live chain readback mismatch");
if (Object.values(evidence.secretCounts || {}).some((count) => count !== 0)) fail("nonzero secret count");

const publicResponse = await fetchWithTimeout(intent.targets.netlifyProductionUrl, "public application"); if (publicResponse.status !== 200 || new URL(publicResponse.url).protocol !== "https:") fail("public application HTTPS/status probe failed");
const chainResponse = await fetchWithTimeout(evidence.liveProbes.chainStatusUrl, "public chain status gateway"); if (chainResponse.status !== 200) fail("chain status gateway probe failed");
let chainJson; try { chainJson = await chainResponse.json(); } catch { fail("chain status gateway did not return JSON"); }
const liveChainId = deepFind(chainJson, ["chainId", "chain_id"]); const liveHeight = Number(deepFind(chainJson, ["height", "latestHeight", "latest_height"])); const liveAppHash = deepFind(chainJson, ["appHash", "app_hash"]);
if (liveChainId !== "agng-aen-value-1" || !Number.isInteger(liveHeight) || liveHeight < evidence.liveProbes.heightAfter || String(liveAppHash).toLowerCase() !== String(evidence.liveProbes.appHash).toLowerCase()) fail("live chain gateway readback differs from evidence");

const forbiddenSecretPatterns = [/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/, /\bxprv[0-9A-Za-z]+/, /"(?:mnemonic|seedPhrase|seed_phrase|privateKey|private_key|priv_key|service_role|secret_key|database_password)"\s*:\s*"[^\"]+"/, /\bNETLIFY_AUTH_TOKEN\s*=/];
for (const filePath of Object.values(files)) { const stat = fs.statSync(filePath); if (stat.size > 32 * 1024 * 1024) continue; const text = fs.readFileSync(filePath, "utf8"); for (const pattern of forbiddenSecretPatterns) if (pattern.test(text)) fail(`secret-like material in public evidence ${filePath}`); }

const result = {
  schemaVersion: "1.0.0", documentClass: "FORK_A_PUBLIC_DEPLOYMENT_RESULT", status: "FORK_A_PUBLIC_DEPLOYMENT_GREEN", owner: "Edgar de la Cruz", deploymentId: intent.deploymentId,
  fixedIdentity: evidence.fixedIdentity,
  lineage: { authorizationSha256: authorizationSha, step3ResultSha256: digests.step3Result, step4AcceptanceSha256: digests.step4Acceptance, deploymentIntentSha256: digests.deploymentIntent },
  targets: { netlifyProductionUrl: intent.targets.netlifyProductionUrl, netlifySiteId: intent.targets.netlifySiteId, netlifyDeployId: evidence.targets.netlifyDeployId, supabaseProjectRef: intent.targets.supabaseProjectRef, supabaseUrl: intent.targets.supabaseUrl, blockchainServiceId: evidence.targets.blockchainServiceId, bridgeServiceId: evidence.targets.bridgeServiceId, truthfulNetworkDescription: "INDEPENDENTLY_ADMINISTERED_VALIDATOR_SET_WITH_PROVEN_BFT_FAULT_TOLERANCE_AND_NO_PUBLIC_VALIDATOR_RPC" },
  digests: { ...digests, binarySha256: intent.artifacts.binarySha256, genesisSha256: intent.artifacts.genesisSha256, productionBuildSha256: intent.artifacts.productionBuildSha256, migrationSetSha256: intent.artifacts.migrationSetSha256 },
  canary: evidence.canary,
  liveReadback: { publicHttpStatus: 200, https: true, chainId: "agng-aen-value-1", latestHeight: liveHeight, appHash: liveAppHash, validatorRpcPubliclyReachable: false, unsafeRpcPubliclyReachable: false },
  stabilization: evidence.stabilization,
  security: { sourceSecretCount: 0, buildSecretCount: 0, publicBundleSecretCount: 0, logSecretCount: 0, evidenceSecretCount: 0, supabaseRlsAndGrantsGreen: true, netlifySecretScanningEnabled: true, productionCustodyGreen: true, validatorIndependenceGreen: true, bftFaultTolerance: validators.bftFaultTolerance },
  recovery: { rollbackPlanSha256: intent.artifacts.rollbackPlanSha256, previousNetlifyDeployId: intent.rollback.previousNetlifyDeployId, maintenanceModeTested: true, bridgeFreezeTested: true, chainResetForbidden: true }
};
const resultPath = path.join(output, "FORK_A_PUBLIC_DEPLOYMENT_RESULT.v1.json"); const resultSha = atomicJson(resultPath, result); writeSidecar(resultPath, resultSha);
const summary = { status: "FORK_A_PUBLIC_DEPLOYMENT_GREEN", deploymentId: intent.deploymentId, publicUrl: intent.targets.netlifyProductionUrl, resultPath, resultSha256: resultSha, chainId: "agng-aen-value-1", canaryTransactionHash: evidence.canary.transactionHash, step3ResultSha256: digests.step3Result, step4AcceptanceSha256: digests.step4Acceptance, secretMaterialFieldCount: 0 };
process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
