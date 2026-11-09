#!/usr/bin/env node
/**
 * Isolated-profile executor. Can emit isolatedReceipt != null for a
 * schema-valid S13B_08_ISOLATED_PROFILE. Never relabels S12A.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const pkg = resolve(here, "..");
const LENSES = ["1a_registry", "1b_exchange", "astsp", "sse", "spark_candidate"];
const FORBIDDEN_CLASS = "SECTOR12A_WAVE1_GENERATION_RECEIPT";
const FORBIDDEN_PATH_RE = /(?:^|\/)(?:\.sector12\/generations|sector12a-wave)/i;
const SHA = /^[a-f0-9]{64}$/;

export const LENSES_LIST = LENSES;

export function sha256Bytes(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

export function sha256Text(s) {
  return sha256Bytes(Buffer.from(s, "utf8"));
}

function walkJson(dir, acc = []) {
  if (!existsSync(dir)) return acc;
  for (const name of readdirSync(dir)) {
    const p = resolve(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walkJson(p, acc);
    else if (name.endsWith(".json")) acc.push(p);
  }
  return acc;
}

export function validateIsolatedProfile(obj, path) {
  const errors = [];
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    return { ok: false, errors: ["not an object"] };
  }
  if (obj.documentClass === FORBIDDEN_CLASS) {
    return { ok: false, errors: ["FORBIDDEN_S12A_GENERATION_RECEIPT"] };
  }
  if (FORBIDDEN_PATH_RE.test(String(path || ""))) {
    return { ok: false, errors: ["FORBIDDEN_S12A_PATH"] };
  }
  if (obj.schema !== "agng.sector13b.isolated-profile.v1") errors.push("schema");
  if (obj.documentClass !== "S13B_08_ISOLATED_PROFILE") errors.push("documentClass");
  if (!LENSES.includes(obj.lens)) errors.push("lens");
  if (typeof obj.profile_id !== "string" || !obj.profile_id) errors.push("profile_id");
  if (typeof obj.isolatedReceipt !== "string" || !SHA.test(obj.isolatedReceipt)) {
    errors.push("isolatedReceipt");
  }
  if (!Number.isInteger(obj.contribution) || obj.contribution < 1) errors.push("contribution");
  if (obj.source_kind !== "S13B_ISOLATED_MEASUREMENT") errors.push("source_kind");
  if (obj.legacy_s12a_promoted !== false) errors.push("legacy_s12a_promoted");
  if (typeof obj.record_digest !== "string" || !SHA.test(obj.record_digest)) errors.push("record_digest");
  if (obj.isolatedReceipt == null) errors.push("isolatedReceipt_null");
  return { ok: errors.length === 0, errors };
}

export function defaultProfileRoot(pkgRoot = pkg) {
  return resolve(pkgRoot, "isolated-profiles");
}

export function evaluateIsolatedProfiles({
  pkgRoot = pkg,
  profileRoot,
} = {}) {
  const root = resolve(profileRoot || defaultProfileRoot(pkgRoot));
  const lenses = {};
  for (const lens of LENSES) {
    const lensRoot = resolve(root, lens);
    const files = walkJson(lensRoot);
    const rejected = [];
    let accepted = null;
    for (const file of files) {
      let obj;
      try {
        obj = JSON.parse(readFileSync(file, "utf8"));
      } catch (err) {
        rejected.push({ path: file, errors: [`JSON_PARSE: ${err.message}`] });
        continue;
      }
      const v = validateIsolatedProfile(obj, file);
      if (!v.ok) {
        rejected.push({ path: file, documentClass: obj.documentClass || null, errors: v.errors });
        continue;
      }
      if (obj.lens !== lens) {
        rejected.push({ path: file, errors: ["LENS_MISMATCH"] });
        continue;
      }
      const bytes = readFileSync(file);
      accepted = {
        path: file,
        isolatedReceipt: sha256Bytes(bytes),
        contribution: obj.contribution,
        profile_id: obj.profile_id,
        profile_isolatedReceipt: obj.isolatedReceipt,
        documentClass: obj.documentClass,
      };
      break;
    }
    lenses[lens] = accepted
      ? {
          terminal: "COMPLETED_WITH_RECEIPT",
          isolatedReceipt: accepted.isolatedReceipt,
          contribution: accepted.contribution,
          accepted: accepted.path,
          rejected,
          legacy_s12a_promoted: false,
        }
      : {
          terminal: "INSUFFICIENT_EVIDENCE",
          isolatedReceipt: null,
          contribution: 0,
          accepted: null,
          rejected,
          legacy_s12a_promoted: false,
        };
  }
  const fiveOk = LENSES.every((lens) => lenses[lens].terminal === "COMPLETED_WITH_RECEIPT");
  return {
    schema: "agng.sector13b.isolated-profile-run/1.0",
    profileRoot: root,
    fiveOk,
    lenses,
    notS12aRoots: true,
    mayRelabelS12a: false,
  };
}

function main() {
  const out = evaluateIsolatedProfiles();
  const destArg = process.argv.includes("--write")
    ? resolve(pkg, "../../GENERATIONS_WAREHOUSE/02_PRESENT/RLDLOMLAN_S13/LIVE/00-control/sector-13b")
    : null;
  const rec = { ...out, at: new Date().toISOString() };
  rec.record_digest = sha256Text(JSON.stringify(rec));
  if (destArg) {
    mkdirSync(destArg, { recursive: true });
    const path = resolve(destArg, "ISOLATED_PROFILE_RUN.json");
    writeFileSync(path, JSON.stringify(rec, null, 2) + "\n");
    process.stdout.write(JSON.stringify({ ok: true, path, fiveOk: rec.fiveOk }, null, 2) + "\n");
    return;
  }
  process.stdout.write(JSON.stringify(rec, null, 2) + "\n");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
