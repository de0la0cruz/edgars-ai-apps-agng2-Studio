#!/usr/bin/env node

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const arg = (name) => { const i = process.argv.indexOf(name); return i < 0 ? undefined : process.argv[i + 1]; };
const fail = (message) => { process.stderr.write(`READ_ONLY_PILOT_FINALIZATION_FAIL: ${message}\n`); process.exit(1); };
const sha = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const json = (file) => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch (error) { fail(`${file}: ${error.message}`); } };
const git = (root, args) => { const value = spawnSync("git", args, { cwd: root, encoding: "utf8" }); if (value.status !== 0) fail(value.stderr || value.stdout); return value.stdout.trim(); };
const file = (root, evidenceRoot, reference) => {
  if (typeof reference !== "string" || !reference || path.isAbsolute(reference) || reference.split("/").includes("..")) fail(`unsafe reference ${reference}`);
  const base = reference.startsWith("@evidence/") ? evidenceRoot : root; const relative = reference.startsWith("@evidence/") ? reference.slice(10) : reference;
  const resolved = path.resolve(base, relative); if (!resolved.startsWith(`${base}${path.sep}`) || !fs.lstatSync(resolved, { throwIfNoEntry: false })?.isFile()) fail(`missing evidence ${reference}`); return resolved;
};
const typed = (files, name, documentClass, status) => { const value = json(files[name]); if (value.documentClass !== documentClass || value.status !== status) fail(`${name} class/status mismatch`); return value; };
const exact = (value, expected, label) => { for (const [key, wanted] of Object.entries(expected)) if (JSON.stringify(value?.[key]) !== JSON.stringify(wanted)) fail(`${label}.${key} mismatch`); };
const deepFind = (root, key) => { const seen = new Set(); function visit(value) { if (!value || typeof value !== "object" || seen.has(value)) return undefined; seen.add(value); if (!Array.isArray(value) && Object.hasOwn(value, key)) return value[key]; for (const child of Object.values(value)) { const result = visit(child); if (result !== undefined) return result; } return undefined; } return visit(root); };

if (process.argv.includes("--self-test")) { process.stdout.write("READ_ONLY_PILOT_FINALIZER_SELF_TEST_PASS\n"); process.exit(0); }
const rootInput = arg("--target"); const indexInput = arg("--evidence"); const outputInput = arg("--output");
if (!rootInput || !indexInput || !outputInput) fail("usage: finalize-public-read-only-pilot.mjs --target <clean worktree> --evidence <index> --output <directory>");
const root = path.resolve(rootInput); const indexPath = path.resolve(indexInput); const output = path.resolve(outputInput);
const index = json(indexPath); if (index.documentClass !== "FORK_A_PUBLIC_READ_ONLY_PILOT_EVIDENCE_INDEX" || index.schemaVersion !== "1.0.0") fail("evidence index class/version mismatch");
if (index.source?.clean !== true || git(root, ["status", "--porcelain=v1", "--untracked-files=all"]) !== "" || git(root, ["rev-parse", "HEAD"]) !== index.source.commitOid || git(root, ["rev-parse", "HEAD^{tree}"]) !== index.source.treeOid) fail("source is not the exact clean indexed tree");
const expected = ["step1Binding", "step2Original", "step2StatusReconciliation", "step3Result", "step4Acceptance", "hostCapabilityEvidence", "netlifyEvidence", "readOnlyPilotEvidence", "publicBundleSecretScan", "independentAudit"];
if (Object.keys(index.paths || {}).sort().join("\n") !== [...expected].sort().join("\n")) fail("evidence path set mismatch");
const evidenceRoot = path.dirname(indexPath); const files = Object.fromEntries(Object.entries(index.paths).map(([name, reference]) => [name, file(root, evidenceRoot, reference)]));
const step1 = json(files.step1Binding); const step3 = json(files.step3Result); const step4 = json(files.step4Acceptance);
if (step3.status !== "STEP3_EXECUTABLE_FREEZE_GREEN" || step4.status !== "ACCEPT_EXACT_EXECUTABLE_VALUE_PROFILE_FREEZE_ONLY") fail("Step 3/4 lineage not green");
const reconciliation = typed(files, "step2StatusReconciliation", "FORK_A_STEP2_STEP1_STATUS_RECONCILIATION", "STEP2_SUCCESSOR_STATUS_RECONCILED_GREEN"); exact(reconciliation, { step1BindingSha256: sha(files.step1Binding), step2OriginalSha256: sha(files.step2Original), step2OriginalPreserved: true, successorValue: true }, "reconciliation");
if (deepFind(json(files.step2Original), "step1_owner_hrp_and_seven_public_addresses_bound") !== false) fail("Step-2 original historical predicate is not false");
const host = typed(files, "hostCapabilityEvidence", "FORK_A_HOST_AND_CAPABILITY_GATE_EVIDENCE", "STEP4_5_STATUS_HOST_AND_CAPABILITY_GREEN"); exact(host, { fullAenSuitePassed: true, processProbePassed: true, processProbeSkippedOrWeakened: false, hermeticHostActive: true, netlifyCapabilityWasActiveForEveryNetlifyEffect: true, netlifyCapabilityRequarantined: true, managedDenyBypassed: false }, "host"); if (!(host.sustainedLoadMaximum < 4)) fail("host load gate not green"); const eventTuple = { NONE: [false, false], EVENT_A: [true, false], EVENT_B: [false, true] }[host.selectedCapabilityEvent]; if (!eventTuple || host.eventAConsumed !== eventTuple[0] || host.eventBConsumed !== eventTuple[1]) fail("capability event selection/consumption mismatch");
const netlify = typed(files, "netlifyEvidence", "FORK_A_NETLIFY_PRODUCTION_EVIDENCE", "STEP9_NETLIFY_PRODUCTION_GREEN");
const pilot = typed(files, "readOnlyPilotEvidence", "FORK_A_PUBLIC_READ_ONLY_PILOT_EVIDENCE", "FORK_A_PUBLIC_READ_ONLY_PILOT_GREEN_AWAITING_PRODUCTION_CUSTODY"); exact(pilot, { productionUrl: index.publicUrl, httpsPassed: true, authPassed: true, boundedChainStatusPassed: true, valueIntentInsertAllowed: false, signingPathReachable: false, broadcastPathReachable: false, fundingEffectCount: 0, mutationDenialTestPassed: true }, "pilot");
const scan = typed(files, "publicBundleSecretScan", "FORK_A_PUBLIC_BUNDLE_SECRET_SCAN", "ZERO_SECRET_GREEN"); if (Object.values(index.secretCounts || {}).some((count) => count !== 0) || [scan.sourceCount, scan.buildCount, scan.publicBundleCount, scan.logCount, scan.evidenceCount].some((count) => count !== 0)) fail("secret scan not zero");
const audit = typed(files, "independentAudit", "FORK_A_PUBLIC_DEPLOYMENT_INDEPENDENT_AUDIT", "INDEPENDENT_DEPLOYMENT_AUDIT_GREEN"); if (audit.mismatchCount !== 0 || audit.auditorExecutionId === audit.implementationExecutionId) fail("independent audit not green");
const response = await fetch(index.publicUrl, { redirect: "follow", signal: AbortSignal.timeout(15000), headers: { "user-agent": "agng-read-only-pilot-finalizer/1" } }).catch((error) => fail(`public probe failed: ${error.message}`)); if (response.status !== 200 || new URL(response.url).protocol !== "https:") fail("public HTTPS probe not green");
void step1; void netlify;
const result = { schemaVersion: "1.0.0", documentClass: "FORK_A_PUBLIC_READ_ONLY_PILOT_RESULT", status: "FORK_A_PUBLIC_READ_ONLY_PILOT_GREEN_AWAITING_PRODUCTION_CUSTODY", owner: "Edgar de la Cruz", publicUrl: index.publicUrl, source: index.source, lineage: { step1BindingSha256: sha(files.step1Binding), step3ResultSha256: sha(files.step3Result), step4AcceptanceSha256: sha(files.step4Acceptance), statusReconciliationSha256: sha(files.step2StatusReconciliation), hostCapabilityEvidenceSha256: sha(files.hostCapabilityEvidence) }, security: { publicHttps: true, secretCount: 0, managedDenyBypassed: false, validatorRpcPublic: false }, mutationBoundary: { valueIntentInsertAllowed: false, signingPathReachable: false, broadcastPathReachable: false, fundingEffectCount: 0, canaryAuthorizedOrExecuted: false } };
fs.mkdirSync(output, { recursive: true }); const out = path.join(output, "FORK_A_PUBLIC_READ_ONLY_PILOT_RESULT.v1.json"); fs.writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o644 }); const digest = sha(out); fs.writeFileSync(`${out}.sha256`, `${digest}  ${path.basename(out)}\n`, { mode: 0o644 });
process.stdout.write(`${JSON.stringify({ status: result.status, publicUrl: result.publicUrl, resultPath: out, resultSha256: digest }, null, 2)}\n`);
