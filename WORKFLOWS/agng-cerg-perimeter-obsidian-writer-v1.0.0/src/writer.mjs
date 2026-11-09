import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { canonical, parseStrict } from "../../agng-cerg-perimeter-v1.0.0/src/canonical.mjs";
import { need, readExact, sha, packageRoot, repoRoot } from "./integrity.mjs";

const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const MAX = 262144;
export const decodeRef = (ref) => parseStrict(readExact(ref));
const exact = (obj, keys) => need(obj && typeof obj === "object" &&
  !Array.isArray(obj) && Object.keys(obj).sort().join("|") === keys.sort().join("|"), "SHAPE");
const text = (v, limit = 65536) => {
  need(typeof v === "string" && v.length > 0 && Buffer.byteLength(v) <= limit, "TEXT_BUDGET");
  return v;
};
// Encode ALL punctuation. Source-authored links, HTML, frontmatter and templates
// remain literal text, never active Markdown/Obsidian syntax.
export function literal(v) {
  return text(v).replace(/[^\p{L}\p{N} \n]/gu, (c) => "&#" + c.codePointAt(0) + ";")
    .replace(/\n/g, "\n\n");
}
export function hostFacts() {
  const boot = spawnSync("/usr/sbin/sysctl", ["-n", "kern.bootsessionuuid"], {
    encoding: "utf8", timeout: 5000, maxBuffer: 4096,
  });
  need(boot.status === 0 && /^[A-Fa-f0-9-]{36}$/.test(boot.stdout.trim()), "BOOT_UNKNOWN");
  return { host: os.hostname(), boot: boot.stdout.trim().toUpperCase() };
}
export function resources(vault) {
  const stat = fs.statfsSync(vault, { bigint: true });
  return {
    freeMemoryBytes: os.freemem(),
    freeDiskBytes: Number(stat.bavail * stat.bsize),
    measuredAt: Date.now(),
    metric: "OS_FREEMEM_AND_STATFS_BAVAIL",
  };
}
export function validateBudget(policy, measured, now = Date.now()) {
  exact(policy, ["privacy", "collision", "attachments", "maxOutputBytes",
    "minFreeMemoryBytes", "minFreeDiskBytes"]);
  need(policy.privacy === "LOCAL_ONLY_EXACT_RESULT" && policy.collision === "CREATE_ONCE_DRIFT_HOLD" &&
    policy.attachments === "DENY", "POLICY_HOLD");
  for (const k of ["maxOutputBytes", "minFreeMemoryBytes", "minFreeDiskBytes"])
    need(Number.isSafeInteger(policy[k]) && policy[k] > 0, "BUDGET_UNBOUND");
  need(policy.maxOutputBytes <= MAX, "OUTPUT_BUDGET");
  need(measured && measured.metric === "OS_FREEMEM_AND_STATFS_BAVAIL" &&
    Number.isFinite(measured.measuredAt) && measured.measuredAt <= now &&
    now - measured.measuredAt <= 5000, "RESOURCE_UNKNOWN_OR_STALE");
  for (const [k, floor] of [["freeMemoryBytes", policy.minFreeMemoryBytes], ["freeDiskBytes", policy.minFreeDiskBytes]])
    need(Number.isSafeInteger(measured[k]) && measured[k] >= floor, "RESOURCE_FLOOR");
}
export function validateBinding(binding, facts) {
  need(binding.schema === "capp0.perimeter.obsidian-target-binding.v1", "BINDING_SCHEMA");
  need(binding.host === facts.host && binding.worktree === repoRoot, "HOST_WORKTREE_MISMATCH");
  readExact(binding.owner_reference);
  readExact(binding.resolved_decisions);
  const target = binding.target;
  need(target?.sync_mode === "LOCAL_ONLY" && target.projection_namespace === "CERG-PROJECTION" &&
    target.draft_namespace === "OWNER-DRAFTS" && target.existing_notes_folder_selected === false &&
    path.isAbsolute(target.path), "TARGET_HOLD");
  need(!target.path.startsWith(repoRoot + "/") && target.path !== repoRoot, "TARGET_INSIDE_CORE");
  return target;
}
export function render(result, request) {
  need(result?.terminal === "B9_RESULT_OPENED_FROM_EXACT_REGISTERED_CANDIDATE", "REAL_RESULT_REQUIRED");
  need(result.run_id === request.runId && result.canonical === false &&
    result.approved === false && result.green === false && result.live === false &&
    result.candidate_status === "PROPOSED_NOT_CANONICAL_NOT_APPROVED", "RESULT_JOIN_OR_CLASS");
  need(Array.isArray(result.claims) && result.claims.length > 0 && result.claims.length <= 100, "CLAIMS_BUDGET");
  const parts = [
    "# CERG local projection",
    "Rebuildable projection; not canon, approval, or truth verification.",
    "Run: " + literal(result.run_id), "Case: " + literal(result.case_id),
    "## Answer", literal(result.answer), "## Limitations", literal(result.limitations), "## Claims",
  ];
  for (const claim of result.claims) {
    need(Array.isArray(claim.citations) && claim.citations.length > 0 && claim.citations.length <= 100, "CITATIONS_REQUIRED");
    need(!(claim.evidenceClass !== undefined && claim.evidence_class !== undefined &&
      claim.evidenceClass !== claim.evidence_class), "EVIDENCE_CLASS_CONFLICT");
    parts.push("### " + literal(claim.claim_id ?? claim.id), literal(claim.text));
    // Preserve a supplied label byte-for-byte as escaped text. Absence is a
    // missing label, never a promotion to a lexical/epistemic class.
    parts.push("Evidence class: " + (claim.evidenceClass !== undefined ? literal(claim.evidenceClass)
      : claim.evidence_class !== undefined ? literal(claim.evidence_class) : "NOT_SUPPLIED_BY_CANDIDATE"));
    for (const citation of claim.citations) parts.push("Citation: " + literal(canonical(citation)));
  }
  parts.push("## Exact core references");
  for (const key of ["candidate", "audit", "registration"]) {
    readExact(result[key]);
    parts.push(key + ": " + literal(canonical(result[key])));
  }
  const content = parts.join("\n\n") + "\n";
  const contentSha256 = sha(content);
  const output = "# Projection metadata\n\nprojection_id: " + request.tenantId + "." + request.requestId +
    "\n\ncontent_sha256: " + contentSha256 +
    "\n\nEncoding: CERG_ESCAPED_MARKDOWN_V1. Content hash covers bytes after the next separator.\n\n---\n\n" + content;
  need(Buffer.byteLength(output) <= request.policy.maxOutputBytes, "OUTPUT_BUDGET");
  return { output, contentSha256, outputSha256: sha(output) };
}

export function collectCore(request) {
  const python = path.join(repoRoot, "runtime/sector13-g-rag-op-constitutional-v2.6.1/env/bin/python");
  const proc = spawnSync(python, ["-I", "-B", path.join(packageRoot, "src/core_bridge.py")], {
    input: canonical(request), encoding: "utf8", timeout: 15000, maxBuffer: 1048576,
    env: { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", PYTHONDONTWRITEBYTECODE: "1" },
  });
  need(!proc.error && proc.status === 0, "CORE_RESULT_UNAVAILABLE");
  return parseStrict(proc.stdout);
}

export function prepare(request, { facts = hostFacts(), collect = collectCore, measure = resources } = {}) {
  exact(request, ["schema", "tenantId", "requestId", "runId", "expectedHost", "expectedBoot",
    "expiresAt", "binding", "activation", "checkpoint", "generationRoot", "stateRoot", "policy"]);
  need(request.schema === "cerg.perimeter.obsidian-projection-request.v1", "REQUEST_SCHEMA");
  for (const key of ["tenantId", "requestId", "runId"])
    need(typeof request[key] === "string" && ID.test(request[key]), "REQUEST_ID");
  need(request.expectedHost === facts.host && request.expectedBoot === facts.boot, "HOST_BOOT_MISMATCH");
  const expiry = Date.parse(request.expiresAt);
  need(typeof request.expiresAt === "string" &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(request.expiresAt) &&
    Number.isFinite(expiry) && expiry > Date.now() + 30000, "EXECUTION_WINDOW_HOLD");
  need(path.isAbsolute(request.generationRoot) && path.isAbsolute(request.stateRoot), "ROOT_UNBOUND");
  const binding = decodeRef(request.binding);
  const target = validateBinding(binding, facts);
  readExact(request.activation);
  readExact(request.checkpoint);
  const measured = measure(target.path);
  validateBudget(request.policy, measured);
  const result = collect(request);
  const rendered = render(result, request);
  const intent = {
    schema: "cerg.perimeter.obsidian-projection-intent.v1",
    requestSha256: sha(canonical(request)),
    request,
    resultSha256: sha(canonical(result)),
    outputSha256: rendered.outputSha256,
    contentSha256: rendered.contentSha256,
  };
  const intentBytes = canonical(intent);
  const intentSha256 = sha(intentBytes);
  return { request, target, result, intent, intentBytes, intentSha256, measured, ...rendered };
}
export function approve(prepared, approvalRef) {
  need(approvalRef !== undefined, "EXACT_EXECUTION_APPROVAL_REQUIRED");
  const approval = decodeRef(approvalRef);
  exact(approval, ["schema", "decision", "intentSha256", "tenantId", "requestId", "expiresAt", "ownerReference"]);
  need(approval.schema === "cerg.perimeter.obsidian-projection-approval.v1" &&
    approval.decision === "AUTHORIZE_ONE_LOCAL_PROJECTION" &&
    approval.intentSha256 === prepared.intentSha256 &&
    approval.tenantId === prepared.request.tenantId &&
    approval.requestId === prepared.request.requestId, "EXACT_EXECUTION_APPROVAL_REQUIRED");
  readExact(approval.ownerReference);
  need(Number.isFinite(Date.parse(approval.expiresAt)) &&
    Date.parse(approval.expiresAt) > Date.now() + 30000, "APPROVAL_EXPIRED");
  return approval;
}
export function storage(prepared, approvalRef, { act = false } = {}) {
  const approval = act ? approve(prepared, approvalRef) : null;
  const receipt = {
    schema: "cerg.perimeter.obsidian-projection-receipt.v1",
    status: "PROJECTION_WRITTEN_AUDIT_PENDING",
    tenantId: prepared.request.tenantId, requestId: prepared.request.requestId, runId: prepared.request.runId,
    intentSha256: prepared.intentSha256, outputSha256: prepared.outputSha256,
    contentSha256: prepared.contentSha256, outputBytes: Buffer.byteLength(prepared.output),
    binding: prepared.request.binding, checkpoint: prepared.request.checkpoint,
    activation: prepared.request.activation, approval: approvalRef ?? null,
    candidate: prepared.result.candidate, audit: prepared.result.audit, registration: prepared.result.registration,
    perimeterAudit: "M_A0_PENDING", green: false, live: false,
  };
  const packet = {
    mode: act ? "apply" : "inspect", target: prepared.target,
    slot: sha(canonical([prepared.request.tenantId, prepared.request.requestId])),
    intent: prepared.intentBytes, note: prepared.output, receipt: canonical(receipt),
    expiresAtMs: Math.min(Date.parse(prepared.request.expiresAt),
      approval ? Date.parse(approval.expiresAt) : Infinity),
  };
  // Re-read all directly bound input bytes immediately before the one filesystem effect.
  for (const ref of [prepared.request.binding, prepared.request.activation, prepared.request.checkpoint,
    prepared.result.candidate, prepared.result.audit, prepared.result.registration]) readExact(ref);
  const nowFacts = hostFacts();
  need(nowFacts.host === prepared.request.expectedHost && nowFacts.boot === prepared.request.expectedBoot, "HOST_BOOT_MISMATCH");
  validateBudget(prepared.request.policy, resources(prepared.target.path));
  return callStorage(packet);
}
export function callStorage(packet) {
  const proc = spawnSync("/usr/bin/python3", ["-I", "-S", "-B", path.join(packageRoot, "src/storage.py")], {
    input: canonical(packet), encoding: "utf8", timeout: 10000, maxBuffer: 1048576,
    env: { PATH: "/usr/bin:/bin:/usr/sbin:/sbin" },
  });
  need(!proc.error, "RECONCILING_UNKNOWN_EFFECT");
  let out;
  try { out = parseStrict(proc.stdout); } catch { need(false, "RECONCILING_UNKNOWN_EFFECT"); }
  if (proc.status !== 0) throw Object.assign(new Error(out.code), { code: out.code, exitCode: proc.status });
  return out;
}
