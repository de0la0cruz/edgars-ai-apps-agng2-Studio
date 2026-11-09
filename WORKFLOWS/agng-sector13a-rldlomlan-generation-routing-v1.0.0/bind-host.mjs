#!/usr/bin/env node
/**
 * S13A host bind. Pointers existing SWAP_FENCE ACK.
 * Owner dest-admit branch may set admitted=true.
 * Owner fence-clear mint (by digest only) may set clearedFence=true.
 * Does not mint a fence. Does not stamp LIVE. Does not overwrite 846f8807.
 */
import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const worktree = resolve(here, "../..");
const alias = resolve(worktree, "GENERATIONS/RLDLOMLAN");
const present = resolve(worktree, "GENERATIONS_WAREHOUSE/02_PRESENT/RLDLOMLAN_S13/LIVE");
const stub = resolve(worktree, "RLDLOMLAN GENERATIONS");
const icloud = "/Users/edgardelacruz/Library/Mobile Documents/com~apple~CloudDocs";

const fenceCandidates = [
  resolve(
    worktree,
    ".context/ax/M_G0_ACK_HOST_SWAP_CONDITION_FENCE_HOLDS_C6_NAMED.20260902T235309Z.v1.json",
  ),
  resolve(
    worktree,
    ".context/a3/M_G0_ACK_HOST_SWAP_CONDITION_FENCE_HOLDS_C6_NAMED.20260902T235309Z.v1.json",
  ),
  resolve(
    worktree,
    ".context/g0/M_G0_ACK_HOST_SWAP_CONDITION_FENCE_HOLDS_C6_NAMED.20260902T235309Z.v1.json",
  ),
];

/** B3.1 create-once. Resolve by digest, never by basename. */
const OWNER_DEST_ADMIT_SHA256 = "7cba33af5855ec6f1b903ec072132ad2126eac3e9b750e3331b208ac596cbba4";
/** Owner CLEARED_FENCE mint. Resolve by digest, never by basename. */
const OWNER_FENCE_CLEAR_SHA256 = "d439f8f88247e4f51d130753bb12ddc385f30bf732b23e62ae3863c97e1c9dec";
const ownerAdmitSearchDirs = [resolve(worktree, ".agng/state/owner/s13a")];

function sha256File(p) {
  return createHash("sha256").update(readFileSync(p)).digest("hex");
}

function relWorktree(p) {
  return relative(worktree, p).replaceAll("\\", "/");
}

function findByDigest(dirs, expected) {
  for (const dir of dirs) {
    if (!existsSync(dir) || !lstatSync(dir).isDirectory()) continue;
    for (const name of readdirSync(dir)) {
      if (!name.endsWith(".json")) continue;
      const p = resolve(dir, name);
      if (!lstatSync(p).isFile()) continue;
      if (sha256File(p) === expected) return p;
    }
  }
  return null;
}

function ownerClearFieldsOk(obj) {
  return (
    obj &&
    typeof obj === "object" &&
    obj.documentClass === "OWNER_S13A_B3_DEST_ADMIT" &&
    obj.schema === "OWNER_S13A_B3_DEST_ADMIT" &&
    obj.act === "ADMIT_S13A_DEST_WITHOUT_CLAIMING_CLEARED_FENCE" &&
    obj.decision === "ADMIT_S13A_DEST_WITHOUT_CLAIMING_CLEARED_FENCE" &&
    obj.destAdmitAuthorized === true &&
    obj.bindHostOwnerClearAuthorized === true &&
    obj.clearedFence === false &&
    obj.notClearedFence === true
  );
}

function ownerFenceClearFieldsOk(obj) {
  return (
    obj &&
    typeof obj === "object" &&
    obj.documentClass === "OWNER_S13A_SWAP_FENCE_CLEAR" &&
    obj.schema === "OWNER_S13A_SWAP_FENCE_CLEAR" &&
    obj.act === "MINT_CLEARED_FENCE_WITHOUT_OVERWRITING_HOLDS_ACK_OR_EDITING_1813Z" &&
    obj.decision === "CLEARED_FENCE" &&
    obj.clearedFence === true &&
    obj.notClearedFence === false &&
    obj.authoriseG0 === false &&
    obj.stampLIVE === false &&
    obj.overwriteHoldsAck === false
  );
}

const fencePath = fenceCandidates.find((p) => existsSync(p)) || null;
const swapFenceAck = fencePath
  ? {
      path: fencePath,
      sha256: sha256File(fencePath),
      documentClass: "M_G0_ACK_HOST_SWAP_CONDITION_FENCE_HOLDS_C6_NAMED",
      note: "Existing ACK. Fence HOLDS. Not cleared. Not a new mint.",
    }
  : null;

const destExists = existsSync(present);
const aliasOk =
  existsSync(alias) &&
  lstatSync(alias).isSymbolicLink() &&
  resolve(dirname(alias), readlinkSync(alias)) === present;

const ownerAdmitPath = findByDigest(ownerAdmitSearchDirs, OWNER_DEST_ADMIT_SHA256);
let ownerDestAdmit = {
  expectedSha256: OWNER_DEST_ADMIT_SHA256,
  resolvedByDigest: true,
  neverResolveByBasename: true,
  found: false,
  satisfied: false,
  path: null,
  sha256: null,
};
if (ownerAdmitPath) {
  let parsed = null;
  let parseError = null;
  try {
    parsed = JSON.parse(readFileSync(ownerAdmitPath, "utf8"));
  } catch (e) {
    parseError = e instanceof Error ? e.message : String(e);
  }
  const fieldsOk = ownerClearFieldsOk(parsed);
  ownerDestAdmit = {
    expectedSha256: OWNER_DEST_ADMIT_SHA256,
    resolvedByDigest: true,
    neverResolveByBasename: true,
    found: true,
    satisfied: fieldsOk,
    path: relWorktree(ownerAdmitPath),
    sha256: OWNER_DEST_ADMIT_SHA256,
    documentClass: parsed && parsed.documentClass ? parsed.documentClass : null,
    act: parsed && parsed.act ? parsed.act : null,
    destAdmitAuthorized: Boolean(parsed && parsed.destAdmitAuthorized === true),
    bindHostOwnerClearAuthorized: Boolean(parsed && parsed.bindHostOwnerClearAuthorized === true),
    clearedFence: parsed ? parsed.clearedFence === true : null,
    parseError,
    note: fieldsOk
      ? "Owner dest-admit. Dest routing only. Fence HOLDS. Not CLEARED_FENCE."
      : "Digest matched; fields failed Owner-clear predicate.",
  };
}

const ownerFenceClearPath = findByDigest(ownerAdmitSearchDirs, OWNER_FENCE_CLEAR_SHA256);
let ownerFenceClear = {
  expectedSha256: OWNER_FENCE_CLEAR_SHA256,
  resolvedByDigest: true,
  neverResolveByBasename: true,
  found: false,
  satisfied: false,
  path: null,
  sha256: null,
};
if (ownerFenceClearPath) {
  let parsed = null;
  let parseError = null;
  try {
    parsed = JSON.parse(readFileSync(ownerFenceClearPath, "utf8"));
  } catch (e) {
    parseError = e instanceof Error ? e.message : String(e);
  }
  const fieldsOk = ownerFenceClearFieldsOk(parsed);
  ownerFenceClear = {
    expectedSha256: OWNER_FENCE_CLEAR_SHA256,
    resolvedByDigest: true,
    neverResolveByBasename: true,
    found: true,
    satisfied: fieldsOk,
    path: relWorktree(ownerFenceClearPath),
    sha256: OWNER_FENCE_CLEAR_SHA256,
    documentClass: parsed && parsed.documentClass ? parsed.documentClass : null,
    act: parsed && parsed.act ? parsed.act : null,
    clearedFence: parsed ? parsed.clearedFence === true : null,
    authoriseG0: parsed ? parsed.authoriseG0 === true : null,
    stampLIVE: parsed ? parsed.stampLIVE === true : null,
    parseError,
    note: fieldsOk
      ? "Owner CLEARED_FENCE mint consumed by digest. HOLDS ACK 846f8807 left byte-intact. Not LIVE."
      : "Digest matched; fields failed Owner fence-clear predicate.",
  };
}

const missing = [];
if (!swapFenceAck) missing.push("SWAP_FENCE_ACK_ABSENT");
if (!ownerDestAdmit.found) missing.push("OWNER_DEST_ADMIT_ABSENT");
if (!destExists) missing.push("DEST_ABSENT");
if (!aliasOk) missing.push("ALIAS_NOT_BOUND");

const destReady = destExists && aliasOk;
const ownerClear = ownerDestAdmit.satisfied;
const admitted = ownerClear && destReady;
const clearedFence = ownerFenceClear.satisfied === true;

const blockers = [];
if (!ownerClear) {
  if (ownerDestAdmit.found) blockers.push("OWNER_DEST_ADMIT_FIELDS_MISMATCH");
  if (!clearedFence) blockers.push(swapFenceAck ? "SWAP_FENCE_HOLDS" : "SWAP_FENCE_ACK_ABSENT");
}
if (ownerClear && !destExists) blockers.push("DEST_ABSENT");
if (ownerClear && !aliasOk) blockers.push("ALIAS_NOT_BOUND");
if (ownerFenceClear.found && !ownerFenceClear.satisfied) {
  blockers.push("OWNER_FENCE_CLEAR_FIELDS_MISMATCH");
}

const rec = {
  schema: "agng.sector13a.bind-host/1.0",
  protocol: "AGNG-SECTOR13A-RLDLOMLAN-GENERATION-ROUTING/1.0.0",
  measuredAt: new Date().toISOString(),
  admitted,
  token: null,
  missing,
  blockers,
  swapFenceAck: swapFenceAck
    ? {
        ...swapFenceAck,
        note: clearedFence
          ? "Historical HOLDS ACK pointed. Owner mint superseded conclusion. ACK not overwritten. Not LIVE."
          : swapFenceAck.note,
      }
    : null,
  ownerDestAdmit,
  ownerFenceClear,
  fenceHolds: clearedFence ? false : Boolean(swapFenceAck),
  clearedFence,
  diagnosticClear: false,
  host: {
    worktree,
    rldlomlanDirectoryExists: destExists,
    aliasOk,
    present_root: present,
    alias,
    stub,
    stubMustNotBeWritten: true,
    overlayPresent: existsSync(resolve(worktree, ".sector12")),
    notAir: true,
    notMiniZip: true,
    notDockerAsHost: true,
    icloudForbidden: icloud,
  },
  dualWrite: false,
  note: admitted
    ? clearedFence
      ? "admitted=true. Owner dest-admit consumed. Owner CLEARED_FENCE mint consumed by digest. HOLDS ACK 846f8807 byte-intact. Not LIVE."
      : "admitted=true. Owner dest-admit consumed. SWAP_FENCE ACK still HOLDS. Not CLEARED_FENCE. Not LIVE."
    : clearedFence
      ? "admitted=false. DEST/ALIAS missing. Owner CLEARED_FENCE mint consumed by digest. HOLDS ACK 846f8807 byte-intact. Not LIVE."
      : "admitted=false. SWAP_FENCE ACK pointed; fence still HOLDS. Owner dest-admit not consumed. Dest may exist. Not LIVE.",
};

writeFileSync(resolve(here, "BIND.HOST.json"), JSON.stringify(rec, null, 2) + "\n");
process.stdout.write(JSON.stringify(rec, null, 2) + "\n");
if (!destExists || !aliasOk) process.exitCode = 2;
