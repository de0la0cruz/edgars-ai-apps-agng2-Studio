#!/usr/bin/env node
/**
 * Owner seat: LOOK sidecar only. Never clobber a live control-tower bind.
 * Never invent GbotAR0. Never dump into AGNG2. green: false.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const pkgRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const agng2 = resolve(pkgRoot, "../..");
const expectedGbot = "/Users/edgardelacruz/Desktop/GbotAR0";
const present = existsSync(expectedGbot);
const seatedAt = new Date().toISOString();
const absLook = `node ${resolve(pkgRoot, "scripts/look-match.mjs")}`;
const absOpen = `node ${resolve(pkgRoot, "scripts/open-body.mjs")}`;

const bind = {
  schema: "AGNG_GBOTAR0_LOOK_SEAT_SIDECAR_V1",
  protocol: "AGNG-RECEIPT-BODY-MATCH/1.0.0",
  host: "MINI",
  look: true,
  dump: false,
  doesNotReplace: "gbotar0.worktree.bind/1.0 control-tower-bind",
  gbotar0Expected: expectedGbot,
  gbotar0Present: present,
  agng2,
  package: "WORKFLOWS/agng-receipt-body-match-elicitation-v1.0.0",
  lookCommand: absLook,
  openBodyCommand: absOpen,
  openBodyReuse: true,
  inventSecondOpener: false,
  citeWithoutBytes: "CITE_HASH_NOT_OPEN_BODY",
  green: false,
  actuator: false,
  mayActBindLive: false,
  autoUnpark: false,
  nextVerbsUnchanged: true,
  incomingIsActuator: false,
  g1NeverAuto: true,
  measure: "BODY_MATCH_SOT_PRESENT_LOOK_ONLY",
  ownerSeated: true,
  seatedAt
};

const probe = {
  id: "S_RECEIPT_BODY_MATCH",
  protocol: "AGNG-RECEIPT-BODY-MATCH/1.0.0",
  install: present,
  ownerSeated: true,
  seatedAt,
  gbotPresent: present,
  measure: "BODY_MATCH_SOT_PRESENT_LOOK_ONLY",
  green: false,
  neverMeasure: ["GREEN", "APPROVED_ACTIVE", "LIVE_RUNTIME"],
  lookCommand: absLook,
  openBodyCommand: absOpen,
  citeWithoutBytes: "CITE_HASH_NOT_OPEN_BODY"
};

const stateDir = resolve(agng2, ".agng/state/body-match");
mkdirSync(stateDir, { recursive: true });
writeFileSync(resolve(stateDir, "LOOK-SEAT.SIDECAR.v1.json"), `${JSON.stringify(bind, null, 2)}\n`);
writeFileSync(resolve(stateDir, "PROBE.SEATED.v1.json"), `${JSON.stringify(probe, null, 2)}\n`);
writeFileSync(resolve(pkgRoot, "gbotar0/worktree.bind.LOOK-SEAT.v1.json"), `${JSON.stringify(bind, null, 2)}\n`);

let wroteGbotar0Bind = false;
let wroteGbotar0Sidecar = false;
let wroteGbotar0Probe = false;
let liveBindLeftUntouched = false;
let status = present ? "BIND_SEATED_LENS_PRESENT" : "BIND_SEATED_LENS_ABSENT";

if (present) {
  const destBind = resolve(expectedGbot, "config/worktree.bind.json");
  if (existsSync(destBind)) {
    liveBindLeftUntouched = true;
    const destSidecar = resolve(expectedGbot, "config/worktree.bind.LOOK-SEAT.v1.json");
    if (existsSync(destSidecar)) {
      status = "BIND_SEATED_LENS_PRESENT_SIDECAR_EXISTS";
    } else {
      writeFileSync(destSidecar, `${JSON.stringify(bind, null, 2)}\n`);
      wroteGbotar0Sidecar = true;
      status = "BIND_SEATED_LENS_PRESENT_SUCCESSOR_SIDECAR";
    }
  } else {
    mkdirSync(dirname(destBind), { recursive: true });
    writeFileSync(destBind, `${JSON.stringify(bind, null, 2)}\n`);
    wroteGbotar0Bind = true;
  }

  const destProbe = resolve(expectedGbot, "config/probes/S_RECEIPT_BODY_MATCH.json");
  if (existsSync(destProbe)) {
    /* create-once: do not rewrite Owner-written probe */
  } else {
    mkdirSync(dirname(destProbe), { recursive: true });
    writeFileSync(destProbe, `${JSON.stringify(probe, null, 2)}\n`);
    wroteGbotar0Probe = true;
  }
}

const report = {
  ok: true,
  status,
  gbotar0Present: present,
  liveBindLeftUntouched,
  wroteGbotar0Bind,
  wroteGbotar0Sidecar,
  wroteGbotar0Probe,
  wroteGbotar0: wroteGbotar0Bind || wroteGbotar0Sidecar || wroteGbotar0Probe,
  measure: bind.measure,
  green: false,
  lookCommand: absLook,
  openBodyCommand: absOpen,
  seatedAt
};
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
process.exit(0);
