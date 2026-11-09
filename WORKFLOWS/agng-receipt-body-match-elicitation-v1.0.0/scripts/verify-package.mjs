#!/usr/bin/env node
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const fail = (m) => {
  throw new Error(m);
};

function filesBelow(directory, prefix = "") {
  return readdirSync(directory, { withFileTypes: true })
    .flatMap((entry) => {
      const absolute = resolve(directory, entry.name);
      const name = prefix ? `${prefix}/${entry.name}` : entry.name;
      return entry.isDirectory() ? filesBelow(absolute, name) : [name];
    })
    .sort();
}

const policy = JSON.parse(readFileSync(resolve(root, "config/policy.v1.json"), "utf8"));
if (policy.green !== false) fail("policy.green must be false");
if (policy.actuator !== false) fail("policy.actuator must be false");
if (policy.autoInjectForbidden !== true) fail("auto inject must stay forbidden");
if (policy.autoUnparkForbidden !== true) fail("auto unpark must stay forbidden");
if (policy.selfCorrespondsForbidden !== true) fail("self CORRESPONDS must stay forbidden");
if (policy.mayActBindLive !== false) fail("may-act live bind is not seated in this package");
if (policy.nextVerbsUnchanged !== true) fail("NEXT_VERBS must stay unchanged");
if (policy.incomingIsActuator !== false) fail("Incoming must not become an actuator");

const tagSet = JSON.parse(readFileSync(resolve(root, "config/tag-set.v1.json"), "utf8"));
if (tagSet.elicitation.includes("SUCCESSOR")) fail("do not overload SUCCESSOR as elicitation");
if (!tagSet.doNotOverloadSUCCESSOR) fail("SUCCESSOR overload guard missing");

const seat = JSON.parse(readFileSync(resolve(root, "config/seat-index.v1.json"), "utf8"));
if (seat.rows.length !== 6) fail("seat index must stay the closed six");
if (seat.overwritePathsForbidden !== true) fail("overwrite paths must stay forbidden");
if (seat.secondLiveRootForbidden !== true) fail("second LIVE root must stay forbidden");

const manifestPath = resolve(root, "MANIFEST.sha256");
if (!statSync(manifestPath).isFile()) fail("MANIFEST.sha256 missing");
const entries = readFileSync(manifestPath, "utf8")
  .trim()
  .split("\n")
  .filter(Boolean)
  .map((line, i) => {
    const m = line.match(/^([0-9a-f]{64})  ([^\r\n]+)$/);
    if (!m) fail(`bad manifest line ${i + 1}`);
    return { digest: m[1], path: m[2] };
  });

const listed = new Set();
for (const entry of entries) {
  if (listed.has(entry.path)) fail(`duplicate manifest path ${entry.path}`);
  listed.add(entry.path);
  if (entry.path === "MANIFEST.sha256") fail("manifest must not hash itself");
  const bytes = readFileSync(resolve(root, entry.path));
  const digest = sha256(bytes);
  if (digest !== entry.digest) fail(`digest mismatch ${entry.path}`);
}

const onDisk = filesBelow(root).filter((p) => p !== "MANIFEST.sha256" && !p.startsWith("."));
for (const path of onDisk) {
  if (!listed.has(path)) fail(`on disk but not in manifest: ${path}`);
}
for (const path of listed) {
  if (!onDisk.includes(path)) fail(`in manifest but missing: ${path}`);
}

console.log(
  JSON.stringify(
    {
      protocol: "AGNG-RECEIPT-BODY-MATCH/1.0.0",
      verify: "LOOK_SOT_PRESENT_NOT_GREEN",
      green: false,
      actuator: false,
      files: listed.size
    },
    null,
    2
  )
);
