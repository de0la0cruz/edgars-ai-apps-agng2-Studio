#!/usr/bin/env node
/**
 * Owner/installer isolated-RASe producer. Collects lens-isolated evidence
 * and writes S13B_08_ISOLATED_PROFILE only when contribution >= 1.
 * Not a format-change of 001233Z. Never relabels S12A. Dry-run by default.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { validateIsolatedProfile } from "./isolated-profile-run.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const pkg = resolve(here, "..");
const worktree = resolve(pkg, "../..");

export const LENSES = ["1a_registry", "1b_exchange", "astsp", "sse", "spark_candidate"];

export const LENS_EVIDENCE_CLASS = {
  "1a_registry": "REGISTRY_LEXICAL",
  "1b_exchange": "EXCHANGE_OCCURRENCE",
  astsp: "ASTSP_STRUCTURAL",
  sse: "SSE_RESONANCE_HYPOTHESIS",
  spark_candidate: "RASE_SPARK_PROPOSAL",
};

const FORBIDDEN_CLASS = new Set([
  "SECTOR12A_WAVE1_GENERATION_RECEIPT",
  "S13B_08_ISOLATED_PROFILE_MEASUREMENT",
  "S13B_08_ISOLATED_LENS_RECEIPT",
  "S13B-08_TYPED_INSUFFICIENCY",
  "S13B_08_ISOLATED_PROFILE",
]);

const FORBIDDEN_PATH_RE =
  /(?:^|\/)(?:\.sector12\/generations|sector12a-wave|examples\/|\.example\.|templates\/|fixtures\/|tests\/|isolated-profiles\/)|TYPED_INSUFFICIENCY|184234Z|001233Z/i;

const SHA = /^[a-f0-9]{64}$/;

/** Seated package bind. Do not rewrite. Successor lives outside MANIFEST. */
export const PACKAGE_BIND_SHA256 =
  "6dc742fc735cefd01a11b8d7e301a2064c49ce7c65ea8ec1027461417da953f9";

const SUCCESSOR_NAME_RE =
  /^OWNER_S13B_ISOLATED_RASE_SOURCE_BIND_SUCCESSOR\.[0-9T]+Z\.v1\.json$/;

export function sha256Bytes(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

export function sha256Text(s) {
  return sha256Bytes(Buffer.from(s, "utf8"));
}

export function defaultLawfulRoots(wt = worktree) {
  return [
    resolve(wt, "WORKFLOWS/agng-sector13-g-rag-op-constitutional-v2.0.0"),
    resolve(wt, "WORKFLOWS/agng-sector13a-rldlomlan-generation-routing-v1.0.0"),
    resolve(wt, "WORKFLOWS/agng-sector13-rase-use-prompts-series001-v1.0.0"),
    resolve(wt, "REGEX SOURCE"),
    resolve(wt, ".agng/state/c0/s13b/M_C0_S13B-04_CORPUS_WITNESS_PROFILE.20260907T194552Z.v1.json"),
    resolve(wt, ".agng/state/c0/s13b/M_C0_S13B-05_SCHEMA_AND_STAGING.20260907T200337Z.v1.json"),
    resolve(wt, "GENERATIONS_WAREHOUSE/02_PRESENT/RLDLOMLAN_S13/LIVE"),
  ];
}

function walkJson(dir, acc = []) {
  if (!existsSync(dir)) return acc;
  const st = statSync(dir);
  if (st.isFile()) {
    if (dir.endsWith(".json")) acc.push(dir);
    return acc;
  }
  if (!st.isDirectory()) return acc;
  for (const name of readdirSync(dir)) {
    const p = resolve(dir, name);
    const pst = statSync(p);
    if (pst.isDirectory()) walkJson(p, acc);
    else if (name.endsWith(".json")) acc.push(p);
  }
  return acc;
}

function collectNodes(obj, acc = []) {
  if (!obj || typeof obj !== "object") return acc;
  if (Array.isArray(obj)) {
    for (const item of obj) collectNodes(item, acc);
    return acc;
  }
  if (typeof obj.evidence_class === "string") acc.push(obj);
  for (const value of Object.values(obj)) collectNodes(value, acc);
  return acc;
}

export function isForbiddenPath(path) {
  return FORBIDDEN_PATH_RE.test(String(path || "").replaceAll("\\", "/"));
}

export function measureLens(lens, files) {
  const want = LENS_EVIDENCE_CLASS[lens];
  const admissible = [];
  const rejected = [];
  for (const file of files) {
    if (isForbiddenPath(file)) {
      rejected.push({ path: file, errors: ["FORBIDDEN_PATH"] });
      continue;
    }
    let obj;
    try {
      obj = JSON.parse(readFileSync(file, "utf8"));
    } catch (err) {
      rejected.push({ path: file, errors: [`JSON_PARSE: ${err.message}`] });
      continue;
    }
    if (obj && FORBIDDEN_CLASS.has(obj.documentClass)) {
      rejected.push({ path: file, documentClass: obj.documentClass, errors: ["FORBIDDEN_DOCUMENT_CLASS"] });
      continue;
    }
    const nodes = collectNodes(obj).filter((node) => node.evidence_class === want);
    if (!nodes.length) continue;
    const bytes = readFileSync(file);
    const fileDigest = sha256Bytes(bytes);
    for (const node of nodes) {
      const content = typeof node.content_digest === "string" && SHA.test(node.content_digest)
        ? node.content_digest
        : fileDigest;
      const id = typeof node.id === "string" && node.id ? node.id : `${lens}:${relative(worktree, file)}`;
      admissible.push({
        path: file,
        id,
        evidence_class: node.evidence_class,
        content_digest: content,
        file_digest: fileDigest,
      });
    }
  }
  admissible.sort((a, b) => a.path === b.path ? a.id.localeCompare(b.id) : a.path.localeCompare(b.path));
  const catalog = admissible.map((item) => `${item.path}\t${item.content_digest}\t${item.id}`).join("\n");
  const isolatedReceipt = admissible.length ? sha256Text(catalog) : null;
  return { admissible, rejected, isolatedReceipt, contribution: admissible.length };
}

export function buildProfile(lens, measurement) {
  if (measurement.contribution < 1 || !measurement.isolatedReceipt) return null;
  const draft = {
    schema: "agng.sector13b.isolated-profile.v1",
    documentClass: "S13B_08_ISOLATED_PROFILE",
    lens,
    profile_id: `s13b-08-${lens}-${measurement.isolatedReceipt.slice(0, 12)}`,
    isolatedReceipt: measurement.isolatedReceipt,
    contribution: measurement.contribution,
    source_kind: "S13B_ISOLATED_MEASUREMENT",
    legacy_s12a_promoted: false,
    evidence_path: measurement.admissible[0].path,
    note: `Producer measured ${measurement.contribution} ${LENS_EVIDENCE_CLASS[lens]} node(s). Not a format-change of 001233Z.`,
  };
  draft.record_digest = sha256Text(JSON.stringify(draft));
  return draft;
}

export function loadSourceBind(pkgRoot = pkg) {
  const path = resolve(pkgRoot, "config/isolated-rase-source.v1.json");
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, "utf8"));
}

export function packageBindPath(pkgRoot = pkg) {
  return resolve(pkgRoot, "config/isolated-rase-source.v1.json");
}

/**
 * Owner successor bind lives outside the package. C1: package boundFeed is
 * echoed only; this function is the walk. Fail closed on predecessor drift,
 * dest sha mismatch, or forbidden path. Not a producer-key retune.
 */
export function resolveSuccessorBoundFeed({
  pkgRoot = pkg,
  worktreeRoot = worktree,
} = {}) {
  const bindPath = packageBindPath(pkgRoot);
  if (!existsSync(bindPath)) {
    return { ok: false, reason: "PACKAGE_BIND_MISSING", dest: null, successor: null };
  }
  const packageSha = sha256Bytes(readFileSync(bindPath));
  if (packageSha !== PACKAGE_BIND_SHA256) {
    return { ok: false, reason: "PACKAGE_BIND_DRIFT", dest: null, successor: null, packageSha };
  }
  const dir = resolve(worktreeRoot, ".agng/state/owner/s13b");
  if (!existsSync(dir)) {
    return { ok: false, reason: "SUCCESSOR_DIR_MISSING", dest: null, successor: null, packageSha };
  }
  const names = readdirSync(dir).filter((name) => SUCCESSOR_NAME_RE.test(name)).sort();
  const candidates = [];
  for (const name of names) {
    const path = resolve(dir, name);
    let obj;
    try {
      obj = JSON.parse(readFileSync(path, "utf8"));
    } catch {
      continue;
    }
    if (obj?.documentClass !== "OWNER_S13B_ISOLATED_RASE_SOURCE_BIND_SUCCESSOR") continue;
    if (obj?.predecessorPackageBind?.sha256 !== PACKAGE_BIND_SHA256) continue;
    const feed = obj.boundFeed;
    if (!feed || typeof feed.path !== "string" || !SHA.test(feed.sha256 || "")) continue;
    candidates.push({ path, obj });
  }
  if (!candidates.length) {
    return { ok: false, reason: "NO_VALID_SUCCESSOR", dest: null, successor: null, packageSha };
  }
  candidates.sort((a, b) => String(a.obj.issuedAtUtc || "").localeCompare(String(b.obj.issuedAtUtc || "")));
  const chosen = candidates[candidates.length - 1];
  const dest = resolve(worktreeRoot, chosen.obj.boundFeed.path);
  if (!existsSync(dest) || !statSync(dest).isFile()) {
    return { ok: false, reason: "SUCCESSOR_DEST_MISSING", dest: null, successor: chosen.path, packageSha };
  }
  if (isForbiddenPath(dest)) {
    return { ok: false, reason: "SUCCESSOR_DEST_FORBIDDEN", dest: null, successor: chosen.path, packageSha };
  }
  const destSha = sha256Bytes(readFileSync(dest));
  if (destSha !== chosen.obj.boundFeed.sha256) {
    return { ok: false, reason: "SUCCESSOR_DEST_SHA_DRIFT", dest: null, successor: chosen.path, packageSha, destSha };
  }
  return {
    ok: true,
    reason: "SUCCESSOR_DEST_PINNED",
    dest,
    destSha,
    successor: chosen.path,
    issuedAtUtc: chosen.obj.issuedAtUtc || null,
    packageSha,
  };
}

export function produceIsolatedRase({
  pkgRoot = pkg,
  worktreeRoot = worktree,
  sourceRoots,
  write = false,
} = {}) {
  const sourceBind = loadSourceBind(pkgRoot);
  const successor = resolveSuccessorBoundFeed({ pkgRoot, worktreeRoot });
  const callerChoseRoots = Array.isArray(sourceRoots) && sourceRoots.length > 0;
  const roots = (
    callerChoseRoots
      ? sourceRoots
      : successor.ok && successor.dest
        ? [successor.dest]
        : defaultLawfulRoots(worktreeRoot)
  ).map((p) => resolve(p));
  const files = [...new Set(roots.flatMap((root) => walkJson(root)))];
  const intake = resolve(pkgRoot, "isolated-profiles");
  const lenses = {};
  const written = [];
  for (const lens of LENSES) {
    const measurement = measureLens(lens, files);
    const profile = buildProfile(lens, measurement);
    let wrote = null;
    if (write && profile) {
      const destDir = resolve(intake, lens);
      mkdirSync(destDir, { recursive: true });
      const dest = resolve(destDir, `${profile.profile_id}.json`);
      const body = JSON.stringify(profile, null, 2) + "\n";
      writeFileSync(dest, body);
      const v = validateIsolatedProfile(JSON.parse(body), dest);
      if (!v.ok) {
        throw new Error(`producer wrote an invalid profile for ${lens}: ${v.errors.join(",")}`);
      }
      wrote = dest;
      written.push(dest);
    }
    lenses[lens] = {
      evidence_class: LENS_EVIDENCE_CLASS[lens],
      contribution: measurement.contribution,
      isolatedReceipt: measurement.isolatedReceipt,
      terminal: profile ? "COMPLETED_WITH_RECEIPT" : "INSUFFICIENT_EVIDENCE",
      profile: profile || null,
      written: wrote,
      admissible: measurement.admissible.length,
      rejected: measurement.rejected.length,
      legacy_s12a_promoted: false,
      formatChanged001233Z: false,
    };
  }
  const fiveOk = LENSES.every((lens) => lenses[lens].terminal === "COMPLETED_WITH_RECEIPT");
  return {
    schema: "agng.sector13b.isolated-rase-producer/1.0",
    write,
    fiveOk,
    intake,
    roots,
    fileCount: files.length,
    lenses,
    written,
    mayRelabelS12a: false,
    mayFormatChange001233Z: false,
    sourceDecision: sourceBind?.decision || null,
    producerKeyHolds: sourceBind?.producerKeyHolds === true,
    boundFeed: sourceBind?.boundFeed ?? null,
    fiveLensParkedUntilFeedBound: sourceBind?.fiveLensParkedUntilFeedBound === true,
    currentRootsAre: sourceBind?.currentRootsAre || null,
    successorBoundFeed: successor.ok
      ? {
          path: successor.dest,
          sha256: successor.destSha,
          successorReceipt: successor.successor,
          issuedAtUtc: successor.issuedAtUtc,
          reason: successor.reason,
        }
      : null,
    successorWalked: !callerChoseRoots && successor.ok === true,
    successorReason: successor.reason,
  };
}

function main() {
  const write = process.argv.includes("--write");
  const sourceRoots = process.argv
    .filter((arg) => arg.startsWith("--source-root="))
    .map((arg) => arg.slice("--source-root=".length));
  const out = produceIsolatedRase({ write, sourceRoots: sourceRoots.length ? sourceRoots : undefined });
  const rec = { ...out, at: new Date().toISOString() };
  rec.record_digest = sha256Text(JSON.stringify(rec));
  process.stdout.write(JSON.stringify(rec, null, 2) + "\n");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
