#!/usr/bin/env node
import { lstat, readFile, readdir } from "node:fs/promises";
import { relative, resolve } from "node:path";
import {
  assertArmScopedResource,
  canonicalJson,
  sha256,
  validateBroadcastEnvelope,
} from "../src/contract.mjs";

const root = resolve(new URL("..", import.meta.url).pathname);

async function filesUnder(directory) {
  const output = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.endsWith(".zip")) continue;
    const absolute = resolve(directory, entry.name);
    if (entry.isDirectory()) output.push(...(await filesUnder(absolute)));
    else output.push(absolute);
  }
  return output;
}

function fail(message) {
  throw new Error(message);
}

const requiredPaths = [
  "AGENTS_READ_FIRST.md",
  "README.md",
  "package.json",
  "machine/constitution.json",
  "machine/adoption-plan.json",
  "machine/terminal-profiles.json",
  "machine/surface-contracts.json",
  "migration/002_executable_truth.sql",
  "prompts/OWNER_ACTIVATION_PROMPT.md",
  "schemas/arm-registry.schema.json",
  "schemas/executable-work-order.schema.json",
  "schemas/effect-claim.schema.json",
  "schemas/broadcast-envelope.schema.json",
  "schemas/evidence-terminal.schema.json",
  "schemas/context-capsule.schema.json",
  "schemas/claim-contract.schema.json",
  "schemas/runtime-capability-policy.schema.json",
  "examples/arm-registry.json",
  "examples/executable-work-order.json",
  "examples/effect-claim.netlify.json",
  "examples/effect-claim.model-generation.json",
  "examples/effect-claim.unknown.json",
  "examples/broadcast-envelope.json",
  "examples/context-capsule.json",
  "examples/claim-contract.json",
  "examples/evidence-terminal.json",
  "examples/runtime-capability-policy.json",
  "src/contract.mjs",
  "tests/contract.test.mjs",
  "tests/migration.test.mjs",
  "MANIFEST.sha256",
];

const allFiles = await filesUnder(root);
const relativeFiles = new Set(allFiles.map((path) => relative(root, path)));
for (const path of requiredPaths) if (!relativeFiles.has(path)) fail(`Missing required file: ${path}`);

for (const path of allFiles) {
  const stat = await lstat(path);
  if (stat.isSymbolicLink()) fail(`Symlinks are not admitted: ${relative(root, path)}`);
}

const jsonPaths = allFiles.filter((path) => path.endsWith(".json"));
const parsed = new Map();
for (const path of jsonPaths) {
  try {
    parsed.set(relative(root, path), JSON.parse(await readFile(path, "utf8")));
  } catch (error) {
    fail(`Invalid JSON ${relative(root, path)}: ${error.message}`);
  }
}

const packageJson = parsed.get("package.json");
if (packageJson.version !== "1.1.0") fail("Package version is not 1.1.0.");

const constitution = parsed.get("machine/constitution.json");
if (constitution.protocol !== "AEN-EXECUTABLE-TRUTH/1.1.0") fail("Wrong protocol version.");
if (constitution.inherits.protocol !== "AEN-TRIAD/1.0.0") fail("Base protocol inheritance is missing.");
if (constitution.activation.impliesExternalEffects !== false) fail("Adoption must not imply external effects.");
if (constitution.generation.taskLocalOperation !== "GENERATE_CANDIDATE") fail("Generator restriction missing.");
if (constitution.effect.unknown.blocksRetry !== true) fail("UNKNOWN must block retry.");
if (constitution.platformRules.cosmos.checkTxMeansCommitted !== false) fail("Cosmos CheckTx distinction missing.");

const schemaIds = new Set();
for (const [path, value] of parsed) {
  if (!path.startsWith("schemas/")) continue;
  if (!value.$id || !value.$schema) fail(`Schema metadata missing in ${path}.`);
  if (schemaIds.has(value.$id)) fail(`Duplicate schema ID: ${value.$id}`);
  schemaIds.add(value.$id);
}

const armRegistry = parsed.get("examples/arm-registry.json");
for (const arm of armRegistry.arms) {
  if (arm.inherits_credentials !== false || arm.inherits_active_custody !== false) {
    fail(`Arm ${arm.arm_id} inherits forbidden authority.`);
  }
  for (const surface of arm.surfaces) assertArmScopedResource(arm.arm_id, surface.resource_key);
}
for (const id of ["A", "B", "C"]) {
  if (!armRegistry.arms.some((arm) => arm.arm_id === id)) fail(`Example arm ${id} is missing.`);
}

const workOrder = parsed.get("examples/executable-work-order.json");
if (workOrder.operation.class !== "GENERATE_CANDIDATE") fail("Example must isolate generation.");
if (workOrder.operation.effect_class !== "MODEL_GENERATION_CANDIDATE_ONLY") fail("Example generator effect class is too broad.");
if (workOrder.identity.accountable_root === workOrder.identity.independent_verifier_root) fail("Example self-verifies.");

const unknownClaim = parsed.get("examples/effect-claim.unknown.json");
if (unknownClaim.attempt_state !== "UNKNOWN" || unknownClaim.claim_status !== "QUARANTINED") fail("UNKNOWN example is not quarantined.");
if (!unknownClaim.quarantine.required || !unknownClaim.quarantine.reservation_id) fail("UNKNOWN reservation is missing.");

const modelClaim = parsed.get("examples/effect-claim.model-generation.json");
if (modelClaim.surface !== "MODEL_PROVIDER" || !modelClaim.runtime_policy_id || !modelClaim.pen_id) {
  fail("Model generation is not bound to a runtime policy and effect pen.");
}

const runtimePolicy = parsed.get("examples/runtime-capability-policy.json");
if (runtimePolicy.status !== "CANDIDATE" || runtimePolicy.owner_authorization_id !== null) {
  fail("Runtime policy example must remain unratified candidate data.");
}

const claimContract = parsed.get("examples/claim-contract.json");
if (!claimContract.negative_distinctions.length || !claimContract.predicate.required_predicate_ids.length) {
  fail("Claim contract does not compile semantic distinctions into predicates.");
}

const terminalProfiles = parsed.get("machine/terminal-profiles.json");
for (const profileId of [
  "PARABLE_CANDIDATE_SEALED",
  "ARM_A_APPLICATION_USABLE",
  "ARM_A_RELEASE_LIVE",
  "SUPABASE_CONTROL_EFFECT_CLOSED",
  "AEN_COSMOS_EVENT_FINAL",
  "ARM_B_LOCAL_CAPABILITY",
  "LOCAL_ADDENDUM_ACTIVE",
]) {
  if (!terminalProfiles.profiles.some((profile) => profile.profile_id === profileId)) {
    fail(`Missing terminal profile ${profileId}.`);
  }
}

const broadcast = parsed.get("examples/broadcast-envelope.json");
validateBroadcastEnvelope(broadcast);

const capsule = parsed.get("examples/context-capsule.json");
if (sha256(canonicalJson(capsule.payload)) !== capsule.payload_digest) fail("Context capsule payload digest mismatch.");

const terminal = parsed.get("examples/evidence-terminal.json");
if (terminal.compiled_state === "GREEN" && (terminal.unknown_effect_ids.length || terminal.unresolved_core_rows.length)) {
  fail("False GREEN terminal example.");
}

const sql = await readFile(resolve(root, "migration/002_executable_truth.sql"), "utf8");
for (const token of [
  "standing_eligibility",
  "root_capacity_policies",
  "resource_epochs",
  "content_artifacts",
  "effect_attempt_transition_guard_v2",
  "effect_unknown_creates_quarantine_v2",
  "application_capability_policies",
  "runtime_capability_policies",
  "broadcast_envelopes_v2",
  "live_map_snapshots_v2",
]) {
  if (!sql.includes(token)) fail(`Migration omits ${token}.`);
}
if (/\bDROP\s+(TABLE|DATABASE)\b/i.test(sql)) fail("Migration contains destructive DROP.");
if (/\bDELETE\s+FROM\b/i.test(sql)) fail("Migration contains destructive DELETE.");

const prompt = await readFile(resolve(root, "prompts/OWNER_ACTIVATION_PROMPT.md"), "utf8");
for (const phrase of [
  "BRIDGE_UNAVAILABLE",
  "SEMANTICALLY_UNDERSPECIFIED",
  "AUDIT_EVIDENCE_CLOSED",
  "semanticOutcomeEstablished=false",
  "UNKNOWN",
]) {
  if (!prompt.includes(phrase)) fail(`Owner prompt omits ${phrase}.`);
}

const manifestText = await readFile(resolve(root, "MANIFEST.sha256"), "utf8");
const entries = new Map();
for (const line of manifestText.trim().split("\n")) {
  const match = line.match(/^([a-f0-9]{64})  (.+)$/);
  if (!match) fail(`Malformed manifest line: ${line}`);
  if (entries.has(match[2])) fail(`Duplicate manifest path: ${match[2]}`);
  entries.set(match[2], match[1]);
}
const manifestedFiles = [...relativeFiles].filter((path) => path !== "MANIFEST.sha256").sort();
if (entries.size !== manifestedFiles.length) fail("Manifest file count differs from package file count.");
for (const path of manifestedFiles) {
  const expected = entries.get(path);
  if (!expected) fail(`Manifest omits ${path}.`);
  const actual = sha256(await readFile(resolve(root, path)));
  if (actual !== expected) fail(`Manifest digest mismatch: ${path}`);
}

console.log(JSON.stringify({
  valid: true,
  protocol: constitution.protocol,
  files_verified: manifestedFiles.length,
  schema_ids: [...schemaIds].sort(),
  external_effects_authorized: false,
}, null, 2));
