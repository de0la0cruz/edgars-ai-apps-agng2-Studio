#!/usr/bin/env node
/**
 * META_CONTROL_RUN executor. Markdown DAG is the spec; this is the runner.
 * Fail-closed. Never invents GREEN/LIVE. Missing parents → typed terminals.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { hostname } from "node:os";
import { evaluateIsolatedProfiles } from "./isolated-profile-run.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const pkg = resolve(here, "..");
const worktree = resolve(pkg, "../..");
const mode = process.argv.includes("--shadow") ? "shadow" : "dry-run";

const TERMINALS = [
  "COMPLETED_WITH_RECEIPT",
  "INSUFFICIENT_EVIDENCE",
  "RESOURCE_QUEUED",
  "BLOCKED_POLICY",
  "QUARANTINED_UNKNOWN_EFFECT",
];

function sha256(s) {
  return createHash("sha256").update(s).digest("hex");
}
function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}
function exists(p) {
  return existsSync(p);
}
function fileCount(dir) {
  if (!exists(dir)) return 0;
  let n = 0;
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const p = resolve(d, name);
      const st = statSync(p);
      if (st.isDirectory()) walk(p);
      else n += 1;
    }
  };
  walk(dir);
  return n;
}
function treeNameDigest(dir) {
  if (!exists(dir)) return null;
  const names = [];
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const p = resolve(d, name);
      const st = statSync(p);
      if (st.isDirectory()) walk(p);
      else names.push(p.slice(dir.length + 1));
    }
  };
  walk(dir);
  names.sort();
  return sha256(names.join("\n"));
}

const s13 = resolve(worktree, "WORKFLOWS/agng-sector13-g-rag-op-constitutional-v2.0.0");
const s13a = resolve(worktree, "WORKFLOWS/agng-sector13a-rldlomlan-generation-routing-v1.0.0");
const s12a = resolve(worktree, ".sector12/generations/sector12a-wave_7700da7bf33f43fd");
const dest = resolve(worktree, "GENERATIONS_WAREHOUSE/02_PRESENT/RLDLOMLAN_S13/LIVE");
const source = resolve(worktree, "REGEX SOURCE");
const series = resolve(worktree, "WORKFLOWS/agng-sector13-rase-use-prompts-series001-v1.0.0");
const s14_2 = resolve(worktree, "WORKFLOWS/agng-sector14-2-aporia-resolution-charter-v1.0.0");

const legacyS12aRoots = {
  "1a_registry": resolve(s12a, "01-tier-1a-regular-expression"),
  "1b_exchange": resolve(s12a, "02-tier-1b-regular-exchange"),
  astsp: resolve(s12a, "03-tier-2-astsp"),
  sse: resolve(s12a, "04-tier-3-sse"),
  spark_candidate: resolve(s12a, "05-spark-component"),
};

function node(id, terminal, note, extra = {}) {
  if (!TERMINALS.includes(terminal)) throw new Error(`illegal terminal ${terminal}`);
  return { id, terminal, note, ...extra };
}

const s13seated = exists(resolve(s13, "machine/component-gates.json"));
const s13aSeated = exists(resolve(s13a, "SEATED_AS_ROW_24.md"));
const s14_2seated = exists(s14_2);
const destOk = exists(dest);

const freeze = node(
  "freeze_bindings",
  s13seated && s13aSeated && destOk ? "COMPLETED_WITH_RECEIPT" : "INSUFFICIENT_EVIDENCE",
  "Parents measured. S14.2 ABSENT. S13B not adopted. Not LIVE.",
  {
    parents: {
      s13_v2_seated: s13seated,
      s13a_seated: s13aSeated,
      s14_2_seated: s14_2seated,
      dest_exists: destOk,
      series001_seated: exists(series),
    },
  },
);

const legacyCensus = Object.fromEntries(
  Object.entries(legacyS12aRoots).map(([k, p]) => [k, { path: p, exists: exists(p), n_files: fileCount(p), notAProfile: true }]),
);
const isolated = evaluateIsolatedProfiles({ pkgRoot: pkg });
const fiveOk = isolated.fiveOk === true;

const nodes = [
  freeze,
  node("resolve_witnesses", "INSUFFICIENT_EVIDENCE", "M01 runner has no Owner witness manifest yet."),
  node("compile_concept_sense_candidates", "INSUFFICIENT_EVIDENCE", "M02: no source-local sense pack bound."),
  node("compile_argument_candidates", "INSUFFICIENT_EVIDENCE", "M03: SOURCE_EXPLICIT vs CANDIDATE split idle until corpus bind."),
  node("compile_context_plan", "INSUFFICIENT_EVIDENCE", "M04: omitted-boundary envelope requires seated S13 graph."),
  node(
    "measure_resource_readiness",
    "RESOURCE_QUEUED",
    "M06: host profile written. Heavy phases not admitted. Always-on Spark+Ollama+MLX rejected.",
    { host: hostname(), mem_policy: "16GB_UNIFIED_PHASE_LOCK", always_on_rejected: true },
  ),
  node(
    "barrier",
    fiveOk ? "COMPLETED_WITH_RECEIPT" : "INSUFFICIENT_EVIDENCE",
    fiveOk
      ? "Exact barrier: five schema-valid S13B isolated profiles present."
      : "Exact barrier: five schema-valid S13B isolated profiles required. Nonempty S12A generation trees are not profiles.",
    { isolated: isolated.lenses, legacyS12aRoots: legacyCensus, notS12aPass: true },
  ),
  node(
    "run_tier_isolated_evidence",
    fiveOk ? "COMPLETED_WITH_RECEIPT" : "INSUFFICIENT_EVIDENCE",
    fiveOk
      ? "Isolated executor admitted five profiles. isolatedReceipt non-null. S12A not promoted."
      : "Isolated executor: no schema-valid S13B_08_ISOLATED_PROFILE per lens. S12A generation receipts are not substitution. Typed miss, no blend.",
    { isolatedReceipts: Object.fromEntries(Object.entries(isolated.lenses).map(([k, v]) => [k, v.isolatedReceipt])) },
  ),
  node("tier_preserving_fan_in", "BLOCKED_POLICY", "Fan-in blocked until isolated receipts exist for all five."),
  node(
    "evaluate_epistemics_and_yield",
    "INSUFFICIENT_EVIDENCE",
    "M05: .sector12/max-c5-m05-result.json is partial (SSE excluded). Not a five-perspective eval.",
  ),
  node(
    "compile_lifecycle_reachability",
    exists(source) ? "COMPLETED_WITH_RECEIPT" : "INSUFFICIENT_EVIDENCE",
    "M07: SOURCE tree present; name-digest recorded at close. No SOURCE write this run. GENERATIONS-only dest.",
    {
      source_present: exists(source),
      source_name_digest: treeNameDigest(source),
      dest_is_generations: dest.includes("GENERATIONS") && !dest.includes("REGEX SOURCE"),
      source_never_dest: dest !== source,
    },
  ),
  node("c0_weave_with_claim_lineage", "BLOCKED_POLICY", "Bounded synthesis ring requires S13 runtime enable. Stamp ≠ runtime."),
  node("a0_independent_audit", "BLOCKED_POLICY", "No candidate to audit."),
  node("bounded_c0_revision", "BLOCKED_POLICY", "One-revision cap idle until weave."),
  node("g0_register_exact_digests", "BLOCKED_POLICY", "G0 registration is Owner/S13B-10. Not this runner."),
  node("close_run_and_release_resources", "COMPLETED_WITH_RECEIPT", "Dry/shadow close. No daemon. No LIVE."),
];

const runTerminal = s14_2seated
  ? "PROPOSED_NOT_CANONICAL_NOT_APPROVED"
  : "BLOCKED_S13B_PARENT_S14_2_UNMEASURED";

const rec = {
  schema: "agng.sector13b.meta-control-run/1.0",
  mode,
  at: new Date().toISOString(),
  run_terminal: runTerminal,
  nodes,
  dest,
  notLive: true,
  notGreen: true,
  note: "INJECTED ≠ DONE. Naming confers nothing. Typed insufficiency over silent fill.",
};
rec.record_digest = sha256(JSON.stringify(rec));

const outDir = resolve(dest, "00-control/sector-13b");
mkdirSync(outDir, { recursive: true });
const outPath = resolve(outDir, `META_CONTROL_RUN.${mode}.json`);
writeFileSync(outPath, JSON.stringify(rec, null, 2) + "\n");
process.stdout.write(JSON.stringify({ ok: true, path: outPath, run_terminal: runTerminal, mode }, null, 2) + "\n");
