#!/usr/bin/env node
/**
 * LOOK only. Claim → match-receipt on stdout.
 * Never injects, unparks, rewrites WORKFLOWS, or stamps GREEN.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const pkgRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const agng2 = resolve(pkgRoot, "../..");
const policy = JSON.parse(readFileSync(resolve(pkgRoot, "config/policy.v1.json"), "utf8"));
const tagSet = JSON.parse(readFileSync(resolve(pkgRoot, "config/tag-set.v1.json"), "utf8"));
const seatIndex = JSON.parse(readFileSync(resolve(pkgRoot, "config/seat-index.v1.json"), "utf8"));

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const now = () => new Date().toISOString();

function failClosed(message) {
  console.error(message);
  process.exit(2);
}

const args = process.argv.slice(2);
const writeWanted = args.includes("--write");
const claimArg = args.find((a) => a !== "--write");
if (!claimArg) failClosed("usage: node scripts/look-match.mjs <claim.json> [--write]");

const claimPath = resolve(process.cwd(), claimArg);
if (!existsSync(claimPath)) failClosed(`claim missing: ${claimPath}`);
const claimBytes = readFileSync(claimPath);
const claim = JSON.parse(claimBytes.toString("utf8"));
const claimDigest = sha256(claimBytes);
const tags = Array.isArray(claim.tags) ? claim.tags : [];

function emit(partial) {
  const body_match = Boolean(partial.body_match);
  const lookTuple = `${claimDigest}:${partial.bodyDigest || ""}:${partial.outcomeTag}`;
  const receipt = {
    schema: "AGNG_RECEIPT_BODY_MATCH_RECEIPT_V1",
    protocol: "AGNG-RECEIPT-BODY-MATCH/1.0.0",
    issuer: "PACKAGE_LOOK",
    lookOnly: true,
    green: false,
    actuator: false,
    claimPath,
    claimDigest,
    bodyClass: partial.bodyClass ?? null,
    bodyPath: partial.bodyPath ?? null,
    bodyDigest: partial.bodyDigest ?? null,
    claimedManifestSha256: partial.claimedManifestSha256 ?? null,
    body_match,
    outcomeTag: partial.outcomeTag,
    writeClass: partial.writeClass ?? null,
    seatPathTemplate: partial.seatPathTemplate ?? null,
    measureDigest: sha256(Buffer.from(lookTuple)),
    measureDigestKind: "PACKAGE_LOOK",
    measuredAt: now(),
    openBody: partial.openBody ?? "NOT_ELICITED",
    inventSecondOpener: false,
    mayAct: "DOCUMENTED_ONLY",
    autoUnpark: false,
    funnel: {
      elicitation: partial.elicitation ?? "REFUSED_NO_TAG",
      lookMatch: "ISSUED_NOT_SELF",
      body_match,
      writeClassSeat: partial.writeClassSeat ?? "NOT_REACHED",
      mayAct: "DOCUMENTED_ONLY",
      autoUnpark: false
    },
    tags: partial.tags ?? ["LOOK_ONLY", "NO_GREEN_CLAIM", "CREATE_ONCE"],
    refuse: partial.refuse ?? [],
    notes: partial.notes ?? "",
    next: partial.next ?? "NO_INJECT"
  };
  const text = `${JSON.stringify(receipt, null, 2)}\n`;
  process.stdout.write(text);
  if (writeWanted) {
    const destDir = resolve(agng2, ".agng/state/body-match");
    mkdirSync(destDir, { recursive: true });
    const dest = resolve(destDir, `MATCH.${claimDigest.slice(0, 16)}.${receipt.outcomeTag}.v1.json`);
    if (existsSync(dest)) failClosed(`create-once refuse: ${dest}`);
    if (dest.includes("/WORKFLOWS/") || dest.includes("/GENERATIONS/")) failClosed("forbidden write root");
    writeFileSync(dest, text);
  }
  return receipt;
}

if (tags.includes("MAIL_NOT_ASSET") || claim.mailNotAsset === true || claim.documentClass === "S13B_WF_CAPSULE") {
  emit({
    outcomeTag: "STOP_MAIL_NOT_ASSET",
    elicitation: "STOP_MAIL",
    openBody: "NOT_ELICITED",
    body_match: false,
    refuse: ["MAIL_NOT_ASSET"],
    tags: ["LOOK_ONLY", "MAIL_NOT_ASSET", "NO_GREEN_CLAIM"],
    next: "STOP",
    notes: "Capsule/mail is not a required_receipt and does not elicit body apparatus."
  });
  process.exit(0);
}

if (tags.includes("CORRESPONDS") && !tags.includes("LOOK_ONLY")) {
  emit({
    outcomeTag: "STOP_SELF_CORRESPONDS",
    elicitation: "STOP_SELF",
    openBody: "NOT_ELICITED",
    body_match: false,
    refuse: ["SELF_CORRESPONDS"],
    next: "STOP",
    notes: "Claimant may not stamp CORRESPONDS. Match-receipt is LOOK-issued only."
  });
  process.exit(0);
}

if (!tags.includes("BODY_MATCH_REQUIRED")) {
  if (tags.includes("SUCCESSOR")) {
    emit({
      outcomeTag: "REFUSE_LINEAGE_ONLY",
      elicitation: "REFUSED_LINEAGE",
      openBody: "NOT_ELICITED",
      body_match: false,
      refuse: ["LINEAGE_ONLY"],
      next: "NONE",
      notes: "SUCCESSOR without BODY_MATCH_REQUIRED is lane lineage. No body apparatus."
    });
    process.exit(0);
  }
  emit({
    outcomeTag: "REFUSE_NO_ELICITATION",
    elicitation: "REFUSED_NO_TAG",
    openBody: "NOT_ELICITED",
    body_match: false,
    refuse: ["NO_ELICITATION"],
    next: "NONE",
    notes: "No BODY_MATCH_REQUIRED. Tower does not run body apparatus."
  });
  process.exit(0);
}

const pins = claim.pins && typeof claim.pins === "object" ? claim.pins : null;
if (!pins || !pins.bodyClass || !pins.workflowPackageId || !pins.workflowManifestSha256 || !pins.successorClaim) {
  emit({
    outcomeTag: "STOP_NO_PIN",
    elicitation: "STOP_NO_PIN",
    openBody: "NOT_ELICITED",
    body_match: false,
    refuse: ["NO_PIN", "TYPED_INSUFFICIENCY"],
    tags: ["LOOK_ONLY", "TYPED_INSUFFICIENCY", "NO_GREEN_CLAIM"],
    next: "STOP",
    notes: "BODY_MATCH_REQUIRED without pins is a sticker. Do not guess the body."
  });
  process.exit(0);
}

if (pins.bodyClass === "INCOMING_MAIL") {
  emit({
    outcomeTag: "MISMATCH_WRONG_PLANE",
    elicitation: "FIRED",
    openBody: "NOT_ELICITED",
    writeClassSeat: "NONE",
    bodyClass: pins.bodyClass,
    body_match: false,
    claimedManifestSha256: pins.workflowManifestSha256,
    refuse: ["WRONG_PLANE", "INCOMING_NOT_ACTUATOR"],
    next: "STOP",
    notes: "Incoming is look/mail, not a WORKFLOW body."
  });
  process.exit(0);
}

const writeClass = pins.writeClass ?? claim.writeClass ?? null;
if (writeClass && !tagSet.writeClass.includes(writeClass)) {
  emit({
    outcomeTag: "STOP_UNKNOWN_WRITE_CLASS",
    elicitation: "FIRED",
    openBody: "NOT_ELICITED",
    writeClassSeat: "NONE",
    bodyClass: pins.bodyClass,
    body_match: false,
    refuse: ["UNKNOWN_WRITE_CLASS"],
    next: "STOP",
    notes: "writeClass not in closed seat index."
  });
  process.exit(0);
}

const seat = writeClass ? seatIndex.rows.find((r) => r.writeClass === writeClass) : null;
const bodyPathRel = pins.bodyPath || null;
const bodyPath = bodyPathRel ? resolve(agng2, bodyPathRel) : null;

if (!bodyPath || !existsSync(bodyPath)) {
  emit({
    outcomeTag: "MISMATCH_PARENT_ABSENT",
    elicitation: "FIRED",
    openBody: "CITE_HASH_NOT_OPEN_BODY",
    writeClassSeat: seat ? "NAMED" : "NONE",
    bodyClass: pins.bodyClass,
    bodyPath: bodyPathRel,
    claimedManifestSha256: pins.workflowManifestSha256,
    writeClass,
    seatPathTemplate: seat ? seat.pathTemplate : null,
    body_match: false,
    refuse: ["PARENT_ABSENT", "CITE_HASH_NOT_OPEN_BODY"],
    next: "STOP",
    notes: "Cited body is not on disk. Stamp ≠ runtime. open-body cannot commission missing bytes."
  });
  process.exit(0);
}

const bodyBytes = readFileSync(bodyPath);
const bodyDigest = sha256(bodyBytes);
const body_match = bodyDigest === pins.workflowManifestSha256;
const outcomeTag = body_match ? "CORRESPONDS" : "MISMATCH_MISTAKE";

emit({
  outcomeTag,
  elicitation: "FIRED",
  openBody: "REUSED_CITE_TO_BYTES",
  writeClassSeat: seat || writeClass ? "NAMED" : "NONE",
  bodyClass: pins.bodyClass,
  bodyPath: bodyPathRel,
  bodyDigest,
  claimedManifestSha256: pins.workflowManifestSha256,
  body_match,
  writeClass: writeClass ?? (body_match ? "NO_WF_WRITE" : null),
  seatPathTemplate: seat ? seat.pathTemplate : null,
  tags: [
    "LOOK_ONLY",
    "NO_GREEN_CLAIM",
    "CREATE_ONCE",
    outcomeTag,
    ...(writeClass ? ["WRITE_CLASS_DECLARED"] : [])
  ],
  refuse: body_match ? [] : ["MISTAKE_PIN"],
  next: body_match ? "LOOK_ONLY" : "OWNER_WRITE_CLASS",
  notes: body_match
    ? "Correspondence is LOOK evidence. Not GREEN. Not inject. Not may-act."
    : "Pin digest does not match opened body bytes. Correction is a successor receipt, not a rewrite."
});

if (policy.autoInjectForbidden !== true) failClosed("policy drift: autoInject must stay forbidden");
process.exit(0);
