#!/usr/bin/env node

import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

function filesBelow(directory, prefix = "") {
  return readdirSync(directory, { withFileTypes: true })
    .flatMap((entry) => {
      const absolute = resolve(directory, entry.name);
      const name = prefix ? `${prefix}/${entry.name}` : entry.name;
      return entry.isDirectory() ? filesBelow(absolute, name) : [name];
    })
    .sort();
}

function fail(message) {
  throw new Error(message);
}

const manifest = readFileSync(resolve(root, "MANIFEST.sha256"), "utf8")
  .trim()
  .split("\n")
  .filter(Boolean)
  .map((line) => {
    const match = line.match(/^([0-9a-f]{64})  ([^\r\n]+)$/);
    if (!match) fail(`Malformed manifest line: ${line}`);
    return { digest: match[1], path: match[2] };
  });

const listed = new Set();
for (const entry of manifest) {
  if (entry.path === "MANIFEST.sha256" || entry.path.startsWith("/") || entry.path.includes("..")) fail(`Unsafe manifest path: ${entry.path}`);
  if (listed.has(entry.path)) fail(`Duplicate manifest path: ${entry.path}`);
  listed.add(entry.path);
  const absolute = resolve(root, entry.path);
  if (!statSync(absolute).isFile()) fail(`Missing file: ${entry.path}`);
  if (sha256(readFileSync(absolute)) !== entry.digest) fail(`Digest mismatch: ${entry.path}`);
}

const actual = filesBelow(root).filter((path) => path !== "MANIFEST.sha256");
const unlisted = actual.filter((path) => !listed.has(path));
if (unlisted.length) fail(`Unlisted files: ${unlisted.join(", ")}`);

const blueprint = JSON.parse(readFileSync(resolve(root, "machine/p2-pass-blueprint.v1.json"), "utf8"));
JSON.parse(readFileSync(resolve(root, "schemas/p2-pass-blueprint.schema.json"), "utf8"));

if (blueprint.protocol !== "AGNG-P2-CHAIN-W8-PASS-BLUEPRINT/1.0.0") fail("Protocol mismatch");
if (blueprint.status !== "PLANNING_ONLY_NO_EXTERNAL_EFFECT") fail("Status must be planning only");
if (blueprint.objective !== "CHAIN_W8_VALIDATOR_DOMAIN_INDEPENDENCE_GREEN") fail("Objective mismatch");
if (blueprint.recommendedTopology.validatorDomains !== 4) fail("Exactly four domains are required");
if (blueprint.recommendedTopology.ownerOperatedMaximum !== 1) fail("Strict route permits Owner to operate at most one domain");
if (blueprint.recommendedTopology.independentExternalOperatorsMinimum !== 3) fail("Strict route requires at least three external operators");
if (blueprint.recommendedTopology.sameOperatorMulticloudQualifies !== false) fail("Same-operator multicloud must fail");
if (blueprint.recommendedTopology.sameOperatorMultiregionQualifies !== false) fail("Same-operator multiregion must fail");

const stops = new Map(blueprint.preservedStops.map((item) => [item.action, item]));
for (const action of ["lane-send", "triad-fire"]) {
  const stop = stops.get(action);
  if (!stop || stop.state !== "HOLD" || stop.next !== "STOP") fail(`${action} STOP is not preserved`);
}

const gates = new Map(blueprint.gates.map((gate) => [gate.id, gate]));
if (gates.size !== blueprint.gates.length) fail("Duplicate gate ID");
for (const gate of blueprint.gates) {
  for (const dependency of gate.dependsOn) if (!gates.has(dependency)) fail(`${gate.id} depends on unknown ${dependency}`);
}

const requiredOrder = [
  ["P0_PATH1_DOMAIN_EVIDENCE", "P1_OWNER_VALIDATOR_ROSTER_SEALED"],
  ["P1_OWNER_VALIDATOR_ROSTER_SEALED", "P2_CHAIN_W8_VALIDATOR_DOMAIN_GREEN"],
  ["P2_CHAIN_W8_VALIDATOR_DOMAIN_GREEN", "P3_GENESIS_CANDIDATE_SEALED"]
];
for (const [before, after] of requiredOrder) {
  if (!gates.get(after)?.dependsOn.includes(before)) fail(`Missing order ${before} -> ${after}`);
}
if (gates.get("P2_CHAIN_W8_VALIDATOR_DOMAIN_GREEN")?.terminal !== "CHAIN_W8_VALIDATOR_DOMAIN_INDEPENDENCE_GREEN") fail("P2 terminal mismatch");
if (gates.get("P3_GENESIS_CANDIDATE_SEALED")?.authorizedByThisPackage !== false) fail("P3 must remain unauthorized");
if (Object.values(blueprint.nonClaims).some((value) => value !== false)) fail("All non-claims must remain false");
if (blueprint.nextOwnerAction !== "OWNER_AUTHORIZE_P2_FOUR_OPERATOR_RFI_ONLY_NO_PURCHASE_NO_DEPLOY") fail("Next Owner action mismatch");

console.log(JSON.stringify({
  valid: true,
  protocol: blueprint.protocol,
  status: blueprint.status,
  objective: blueprint.objective,
  filesVerified: manifest.length,
  gatesVerified: gates.size,
  preservedStops: [...stops.keys()].sort(),
  nextOwnerAction: blueprint.nextOwnerAction,
  manifestSha256: sha256(readFileSync(resolve(root, "MANIFEST.sha256")))
}, null, 2));

