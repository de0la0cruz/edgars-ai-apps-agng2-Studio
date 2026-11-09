#!/usr/bin/env node

import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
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

function isType(value, type) {
  if (type === "null") return value === null;
  if (type === "array") return Array.isArray(value);
  if (type === "object") return value !== null && typeof value === "object" && !Array.isArray(value);
  if (type === "integer") return Number.isInteger(value);
  if (type === "number") return typeof value === "number" && Number.isFinite(value);
  return typeof value === type;
}

function validateSchemaSubset(schema, value, path = "$") {
  if (Object.hasOwn(schema, "const") && JSON.stringify(value) !== JSON.stringify(schema.const)) fail(`${path} violates const`);
  if (schema.enum && !schema.enum.some((item) => JSON.stringify(item) === JSON.stringify(value))) fail(`${path} is outside enum`);
  if (schema.type) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some((type) => isType(value, type))) fail(`${path} expected ${types.join("|")}`);
  }
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    for (const key of schema.required || []) if (!Object.hasOwn(value, key)) fail(`${path}.${key} is required`);
    for (const [key, child] of Object.entries(schema.properties || {})) {
      if (Object.hasOwn(value, key)) validateSchemaSubset(child, value[key], `${path}.${key}`);
    }
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(value)) if (!Object.hasOwn(schema.properties || {}, key)) fail(`${path}.${key} is not allowed`);
    }
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) fail(`${path} has fewer than ${schema.minItems} items`);
    if (schema.maxItems !== undefined && value.length > schema.maxItems) fail(`${path} has more than ${schema.maxItems} items`);
    if (schema.uniqueItems && new Set(value.map((item) => JSON.stringify(item))).size !== value.length) fail(`${path} has duplicate items`);
    for (let index = 0; index < (schema.prefixItems || []).length && index < value.length; index += 1) {
      validateSchemaSubset(schema.prefixItems[index], value[index], `${path}[${index}]`);
    }
    if (schema.items) for (let index = 0; index < value.length; index += 1) validateSchemaSubset(schema.items, value[index], `${path}[${index}]`);
  }
  if (typeof value === "string") {
    if (schema.minLength !== undefined && value.length < schema.minLength) fail(`${path} is shorter than ${schema.minLength}`);
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) fail(`${path} does not match ${schema.pattern}`);
  }
  if (typeof value === "number" && schema.minimum !== undefined && value < schema.minimum) fail(`${path} is below ${schema.minimum}`);
}

const manifestPath = resolve(root, "MANIFEST.sha256");
if (!statSync(manifestPath).isFile()) fail("MANIFEST.sha256 is missing");

const entries = readFileSync(manifestPath, "utf8")
  .trim()
  .split("\n")
  .filter(Boolean)
  .map((line, index) => {
    const match = line.match(/^([0-9a-f]{64})  ([^\r\n]+)$/);
    if (!match) fail(`Malformed manifest line ${index + 1}`);
    return { digest: match[1], path: match[2] };
  });

const listed = new Set();
for (const entry of entries) {
  if (entry.path === "MANIFEST.sha256") fail("Manifest must not list itself");
  if (entry.path.startsWith("/") || entry.path.includes("..")) fail(`Unsafe manifest path: ${entry.path}`);
  if (listed.has(entry.path)) fail(`Duplicate manifest path: ${entry.path}`);
  listed.add(entry.path);
  const absolute = resolve(root, entry.path);
  if (!statSync(absolute).isFile()) fail(`Manifest path is not a file: ${entry.path}`);
  const actual = sha256(readFileSync(absolute));
  if (actual !== entry.digest) fail(`Digest mismatch for ${entry.path}`);
}

const actualFiles = filesBelow(root).filter((path) => path !== "MANIFEST.sha256");
const unlisted = actualFiles.filter((path) => !listed.has(path));
const missing = [...listed].filter((path) => !actualFiles.includes(path));
if (unlisted.length) fail(`Unlisted files: ${unlisted.join(", ")}`);
if (missing.length) fail(`Missing files: ${missing.join(", ")}`);

for (const path of actualFiles.filter((path) => path.endsWith(".json"))) {
  JSON.parse(readFileSync(resolve(root, path), "utf8"));
}

const map = JSON.parse(readFileSync(resolve(root, "machine/critical-map.json"), "utf8"));
const mapSchema = JSON.parse(readFileSync(resolve(root, "schemas/critical-map.schema.json"), "utf8"));
validateSchemaSubset(mapSchema, map);
if (map.protocol !== "AEN-CRITICAL-MAP/1.0.0") fail("Protocol identity mismatch");
if (map.status !== "CALIBRATION_CANDIDATE_NOT_ACTIVE") fail("Package status mismatch");
if (map.primary_objective !== "JOINED_PRODUCT_GREEN") fail("Primary objective mismatch");
if (map.planning_start.replay_completed_ceremonies !== false) fail("Completed local ceremonies must not be replayed");
if (map.external_effects_authorized !== false || map.canonical_changes_authorized !== false) {
  fail("Candidate package must not authorize external effects or canonical changes");
}
if (map.namespaces.unqualified_W8_allowed_in_dependency !== false) fail("Unqualified W8 must remain prohibited");
if (map.surface_gate_semantics.gate_reuse_across_surface_or_claim !== false) fail("Gate evidence must remain claim and surface local");
const e3 = map.surface_gate_semantics.E3_VALIDATORS_INDEPENDENT;
for (const surface of ["AEN_COSMOS", "SUPABASE", "NETLIFY", "OTHER_MODEL_PROVIDER"]) {
  if (!e3[surface]) fail(`Missing surface-local E3 semantics for ${surface}`);
}

const nodes = new Map(map.nodes.map((node) => [node.id, node]));
if (nodes.size !== map.nodes.length) fail("Duplicate graph node ID");
for (const node of map.nodes) {
  for (const dependency of node.depends_on) {
    if (!nodes.has(dependency)) fail(`${node.id} depends on unknown ${dependency}`);
  }
  for (const conditional of node.conditional_dependencies || []) {
    if (!nodes.has(conditional.node)) fail(`${node.id} conditionally depends on unknown ${conditional.node}`);
  }
}

const state = new Map();
function visit(id, path = []) {
  if (state.get(id) === "done") return;
  if (state.get(id) === "visiting") fail(`Cycle: ${[...path, id].join(" -> ")}`);
  state.set(id, "visiting");
  const node = nodes.get(id);
  const dependencies = [...node.depends_on, ...(node.conditional_dependencies || []).map((item) => item.node)];
  for (const dependency of dependencies) visit(dependency, [...path, id]);
  state.set(id, "done");
}
for (const id of nodes.keys()) visit(id);

for (const [source, target] of map.forbidden_edges) {
  const targetNode = nodes.get(target);
  const dependencies = [...targetNode.depends_on, ...(targetNode.conditional_dependencies || []).map((item) => item.node)];
  if (dependencies.includes(source)) fail(`Forbidden edge exists: ${source} -> ${target}`);
}

const pair = nodes.get("T2_LOCAL_PAIR_SEALS");
const readiness = nodes.get("T3_LOCAL_W5_W8_VALID");
for (const node of [pair, readiness]) {
  if (node.depends_on.some((id) => id.startsWith("P"))) fail(`${node.id} is improperly gated by Path-1/chain work`);
}

const chainAdmission = nodes.get("P4_COSMOS_CHAIN_ADMISSION_GREEN");
for (const required of ["T5_LOCAL_TRIAD_CANONICAL_GREEN", "P2_CHAIN_W8_VALIDATOR_DOMAIN_GREEN", "P3_GENESIS_CANDIDATE_SEALED"]) {
  if (!chainAdmission.depends_on.includes(required)) fail(`Chain admission is missing ${required}`);
}

const armAdmission = nodes.get("A3_ARM_A_RELEASE_ADMISSION_GREEN");
for (const required of ["J0_RELEASE_CONTRACT_SEALED", "N0_NETLIFY_PREVIEW_GREEN", "S3_SUPABASE_CONTROL_EFFECT_CLOSED", "C13_AEN_COSMOS_EVENT_FINAL"]) {
  if (!armAdmission.depends_on.includes(required)) fail(`Joined Netlify admission is missing ${required}`);
}

const orderedEdges = [
  ["P5_SUCCESSOR_CHAIN_START", "P6_COSMOS_FACTICITY_GREEN"],
  ["P6_COSMOS_FACTICITY_GREEN", "J0_RELEASE_CONTRACT_SEALED"],
  ["S3_SUPABASE_CONTROL_EFFECT_CLOSED", "C7_COSMOS_PRODUCT_TX_CANDIDATE"],
  ["C7_COSMOS_PRODUCT_TX_CANDIDATE", "C8_COSMOS_SIGN_ADMISSION"],
  ["C8_COSMOS_SIGN_ADMISSION", "C9_COSMOS_SIGN_EFFECT"],
  ["C9_COSMOS_SIGN_EFFECT", "C10_COSMOS_SIGNED_BYTES_VERIFIED"],
  ["C10_COSMOS_SIGNED_BYTES_VERIFIED", "C11_COSMOS_BROADCAST_ADMISSION"],
  ["C11_COSMOS_BROADCAST_ADMISSION", "C12_COSMOS_BROADCAST_EFFECT"],
  ["C12_COSMOS_BROADCAST_EFFECT", "C13_AEN_COSMOS_EVENT_FINAL"],
  ["C13_AEN_COSMOS_EVENT_FINAL", "A3_ARM_A_RELEASE_ADMISSION_GREEN"]
];
for (const [source, target] of orderedEdges) {
  if (!nodes.get(target).depends_on.includes(source)) fail(`Mandatory order edge missing: ${source} -> ${target}`);
}

const joined = nodes.get("J1_JOINED_RELEASE_MISMATCH_ZERO");
for (const required of ["R2_PARABLE_CANDIDATE_ADMITTED", "S3_SUPABASE_CONTROL_EFFECT_CLOSED", "C13_AEN_COSMOS_EVENT_FINAL", "A5_POST_DEPLOY_CUSTODY_GREEN", "A2_ARM_A_BUILD_TEST_GREEN"]) {
  if (!joined.depends_on.includes(required)) fail(`Joined product is missing ${required}`);
}
if (!nodes.get("J2_JOINED_PRODUCT_GREEN").depends_on.includes("J1_JOINED_RELEASE_MISMATCH_ZERO")) fail("Primary terminal lacks mismatch-zero join");

for (const id of ["P5_SUCCESSOR_CHAIN_START", "R1_PROVIDER_GENERATION_EFFECT", "S2_SUPABASE_PRODUCTION_APPLY", "C9_COSMOS_SIGN_EFFECT", "C12_COSMOS_BROADCAST_EFFECT", "A4_ARM_A_PRODUCTION_EFFECT"]) {
  if (nodes.get(id).authorized_by_this_package !== false) fail(`${id} must remain unauthorized`);
}

const example = JSON.parse(readFileSync(resolve(root, "examples/root-calibration-result.json"), "utf8"));
const resultSchema = JSON.parse(readFileSync(resolve(root, "schemas/root-calibration-result.schema.json"), "utf8"));
validateSchemaSubset(resultSchema, example);
if (example.protocol !== map.protocol || example.package_status !== map.status || example.primary_objective !== map.primary_objective) fail("Example identity mismatch");
for (const field of ["external_effects_authorized", "canonical_changes_authorized", "semantic_outcome_established", "custody_transferred"]) {
  if (example[field] !== false) fail(`Example must preserve ${field}=false`);
}

console.log(JSON.stringify({
  valid: true,
  protocol: map.protocol,
  status: map.status,
  primary_objective: map.primary_objective,
  files_verified: entries.length,
  graph_nodes: nodes.size,
  graph_acyclic: true,
  schemas_validated: 2,
  forbidden_edges_absent: map.forbidden_edges.length,
  external_effects_authorized: false,
  canonical_changes_authorized: false,
  manifest_sha256: sha256(readFileSync(manifestPath))
}, null, 2));
