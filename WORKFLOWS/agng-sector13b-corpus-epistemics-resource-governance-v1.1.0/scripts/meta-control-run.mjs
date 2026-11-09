#!/usr/bin/env node
/**
 * S13B-08 successor shadow runner.
 *
 * The v1.0 runner wrote one fixed path. This successor only writes to an
 * explicit caller-supplied path and always uses create-once semantics. The
 * frozen probe evaluator remains fail-closed until separate observations,
 * Owner-bound semantic thresholds, and full non-regression evidence exist.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { hostname } from "node:os";
import { evaluateIsolatedProfiles } from "./isolated-profile-run.mjs";
import {
  evaluateFrozenProbeFiles,
  sha256Bytes,
  writeCreateOnce,
} from "./frozen-probe-evaluator.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const pkg = resolve(here, "..");
const worktree = resolve(pkg, "../..");
const argv = process.argv.slice(2);
const mode = argv.includes("--shadow") ? "shadow" : "dry-run";

const TERMINALS = [
  "COMPLETED_WITH_RECEIPT",
  "INSUFFICIENT_EVIDENCE",
  "RESOURCE_QUEUED",
  "BLOCKED_POLICY",
  "QUARANTINED_UNKNOWN_EFFECT",
];

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function argValue(name) {
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : null;
}

function binding(path) {
  if (!path) return null;
  const absolute = resolve(path);
  const bytes = readFileSync(absolute);
  return {
    path: absolute.startsWith(`${worktree}/`) ? absolute.slice(worktree.length + 1) : absolute,
    sha256: sha256Bytes(bytes),
  };
}

function exists(path) {
  return existsSync(path);
}

function fileCount(dir) {
  if (!exists(dir)) return 0;
  let count = 0;
  const walk = (current) => {
    for (const name of readdirSync(current)) {
      const path = resolve(current, name);
      const stat = statSync(path);
      if (stat.isDirectory()) walk(path);
      else count += 1;
    }
  };
  walk(dir);
  return count;
}

function treeNameDigest(dir) {
  if (!exists(dir)) return null;
  const names = [];
  const walk = (current) => {
    for (const name of readdirSync(current)) {
      const path = resolve(current, name);
      const stat = statSync(path);
      if (stat.isDirectory()) walk(path);
      else names.push(path.slice(dir.length + 1));
    }
  };
  walk(dir);
  names.sort();
  return sha256(names.join("\n"));
}

function node(id, terminal, note, extra = {}) {
  if (!TERMINALS.includes(terminal)) throw new Error(`illegal terminal ${terminal}`);
  return { id, terminal, note, ...extra };
}

function emitBlocked(terminal, missList, extra = {}) {
  process.stdout.write(`${JSON.stringify({
    status: "BLOCKED",
    terminal,
    missList,
    ...extra,
  }, null, 2)}\n`);
  process.exitCode = 2;
}

const outputArg = argValue("--output");
const outputPath = outputArg ? resolve(outputArg) : null;
if (outputPath && basename(outputPath) === "META_CONTROL_RUN.shadow.json") {
  emitBlocked(
    "BLOCKED_S13B_LEGACY_FIXED_SHADOW_OUTPUT_FORBIDDEN",
    ["LEGACY_FIXED_SHADOW_OUTPUT_FORBIDDEN"],
    { path: outputPath },
  );
} else {
  const probePath = resolve(argValue("--probe-set") || resolve(
    worktree,
    ".agng/state/owner/s13b/OWNER_S13B-07_PROBE_SET.20260907T205314Z.v1.json",
  ));
  const thresholdsPath = resolve(argValue("--thresholds") || resolve(
    pkg,
    "config/frozen-probe-scoring-thresholds.v1.json",
  ));
  const observationsArg = argValue("--observations");
  const observationsPath = observationsArg ? resolve(observationsArg) : null;
  const authorityArg = argValue("--owner-authorization");
  const predecessorArg = argValue("--predecessor");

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

  const s13seated = exists(resolve(s13, "machine/component-gates.json"));
  const s13aSeated = exists(resolve(s13a, "SEATED_AS_ROW_24.md"));
  const s14_2seated = exists(s14_2);
  const destOk = exists(dest);
  const freeze = node(
    "freeze_bindings",
    s13seated && s13aSeated && destOk ? "COMPLETED_WITH_RECEIPT" : "INSUFFICIENT_EVIDENCE",
    "Parents measured. S13B successor is not adopted and this run does not stamp LIVE.",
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
    Object.entries(legacyS12aRoots).map(([key, path]) => [key, {
      path,
      exists: exists(path),
      n_files: fileCount(path),
      notAProfile: true,
    }]),
  );
  const isolated = evaluateIsolatedProfiles({ pkgRoot: pkg });
  const fiveOk = isolated.fiveOk === true;
  const profileDigests = Object.values(isolated.lenses)
    .map((lens) => lens.isolatedReceipt)
    .filter((digest) => digest !== null);
  const probeEvaluation = evaluateFrozenProbeFiles({
    probePath,
    thresholdsPath,
    observationsPath,
    worktreeRoot: worktree,
    profileDigests,
    evaluationId: argValue("--evaluation-id") || `s13b-08-${Date.now()}`,
    runId: argValue("--run-id") || `shadow-${Date.now()}`,
    write: outputPath !== null,
  });

  const nodes = [
    freeze,
    node("resolve_witnesses", "INSUFFICIENT_EVIDENCE", "M01 witness resolution remains separately governed."),
    node("compile_concept_sense_candidates", "INSUFFICIENT_EVIDENCE", "M02 requires a separately bound source-local sense pack."),
    node("compile_argument_candidates", "INSUFFICIENT_EVIDENCE", "M03 preserves SOURCE_EXPLICIT versus CANDIDATE separation."),
    node("compile_context_plan", "INSUFFICIENT_EVIDENCE", "M04 omitted-boundary envelope remains fail-closed."),
    node(
      "measure_resource_readiness",
      "RESOURCE_QUEUED",
      "M06 measurement only; no daemon or heavy-phase admission is inferred.",
      { host: hostname(), mem_policy: "16GB_UNIFIED_PHASE_LOCK", always_on_rejected: true },
    ),
    node(
      "barrier",
      fiveOk ? "COMPLETED_WITH_RECEIPT" : "INSUFFICIENT_EVIDENCE",
      fiveOk
        ? "Five schema-valid S13B isolated profiles are present."
        : "Five schema-valid S13B isolated profiles are required; S12A generation trees are not profiles.",
      { isolated: isolated.lenses, legacyS12aRoots: legacyCensus, notS12aPass: true },
    ),
    node(
      "run_tier_isolated_evidence",
      fiveOk ? "COMPLETED_WITH_RECEIPT" : "INSUFFICIENT_EVIDENCE",
      fiveOk
        ? "The isolated executor admitted five profile receipts without S12A substitution."
        : "No S12A generation receipt may substitute for an isolated profile.",
      { isolatedReceipts: Object.fromEntries(Object.entries(isolated.lenses).map(([key, value]) => [key, value.isolatedReceipt])) },
    ),
    node(
      "tier_preserving_fan_in",
      fiveOk ? "COMPLETED_WITH_RECEIPT" : "BLOCKED_POLICY",
      fiveOk ? "Five isolated profile receipts are available to the evaluator." : "Fan-in is blocked until all five isolated receipts exist.",
    ),
    node(
      "evaluate_epistemics_and_yield",
      probeEvaluation.status === "PASS" ? "COMPLETED_WITH_RECEIPT" : "BLOCKED_POLICY",
      probeEvaluation.status === "PASS"
        ? "Frozen probe b9a8a256 was scored against active semantic thresholds with full non-regression."
        : "Frozen-probe evaluation is fail-closed; see probeEvaluation.missList.",
      { frozenProbeStatus: probeEvaluation.status, frozenProbeTerminal: probeEvaluation.terminal },
    ),
    node(
      "compile_lifecycle_reachability",
      exists(source) ? "COMPLETED_WITH_RECEIPT" : "INSUFFICIENT_EVIDENCE",
      "SOURCE is measured only; this run never uses it as a destination.",
      {
        source_present: exists(source),
        source_name_digest: treeNameDigest(source),
        dest_is_generations: dest.includes("GENERATIONS") && !dest.includes("REGEX SOURCE"),
        source_never_dest: dest !== source,
      },
    ),
    node("c0_weave_with_claim_lineage", "BLOCKED_POLICY", "No weave or activation is authorized by S13B-08."),
    node("a0_independent_audit", "BLOCKED_POLICY", "Independent audit is outside this C0 execution."),
    node("bounded_c0_revision", "BLOCKED_POLICY", "No in-place predecessor revision is permitted."),
    node("g0_register_exact_digests", "BLOCKED_POLICY", "S13B-10 remains parked and is not this runner."),
    node("close_run_and_release_resources", "COMPLETED_WITH_RECEIPT", "Shadow close; no daemon, LIVE, or GREEN effect."),
  ];

  const manifestPath = resolve(pkg, "MANIFEST.sha256");
  const record = {
    schema: "agng.sector13b.meta-control-run/1.1",
    documentClass: "C0_S13B_08_SHADOW_EVALUATION_SUCCESSOR",
    receiptType: "SHADOW_EVALUATION",
    packageVersion: "1.1.0",
    mode,
    at: new Date().toISOString(),
    status: probeEvaluation.status,
    terminal: probeEvaluation.terminal,
    run_terminal: probeEvaluation.terminal,
    missList: probeEvaluation.missList,
    bindings: {
      ownerAuthorization: binding(authorityArg),
      predecessor: binding(predecessorArg),
      frozenProbeSet: binding(probePath),
      semanticThresholds: binding(thresholdsPath),
      observations: binding(observationsPath),
      packageManifest: binding(manifestPath),
    },
    profileBaseline: {
      fiveOk,
      profiles: isolated.lenses,
    },
    probeEvaluation,
    nodes,
    effects: {
      createOnce: outputPath !== null,
      predecessorOverwrite: false,
      legacyFixedShadowOverwrite: false,
      sourceMutation: false,
      registryMutation: false,
      canonMutation: false,
      s13b10Unparked: false,
      liveStamp: false,
      greenClaim: false,
    },
    note: "INJECTED != DONE. A blocked receipt is not a pass; package capability is not semantic evidence.",
  };
  record.record_digest = sha256(JSON.stringify(record));

  if (outputPath) {
    try {
      const digest = writeCreateOnce(outputPath, record);
      process.stdout.write(`${JSON.stringify({
        status: record.status,
        terminal: record.terminal,
        path: outputPath,
        sha256: digest,
        record_digest: record.record_digest,
      }, null, 2)}\n`);
    } catch (error) {
      emitBlocked(
        "BLOCKED_S13B_CREATE_ONCE_OUTPUT_EXISTS_OR_UNWRITABLE",
        ["CREATE_ONCE_OUTPUT_EXISTS_OR_UNWRITABLE"],
        { path: outputPath, code: error.code || null },
      );
    }
  } else {
    process.stdout.write(`${JSON.stringify(record, null, 2)}\n`);
  }
  if (record.status !== "PASS") process.exitCode = 2;
}
