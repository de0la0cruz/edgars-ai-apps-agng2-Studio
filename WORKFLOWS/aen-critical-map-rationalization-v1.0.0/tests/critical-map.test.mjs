import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const map = JSON.parse(readFileSync(resolve(root, "machine/critical-map.json"), "utf8"));
const nodes = new Map(map.nodes.map((node) => [node.id, node]));

function allDependencies(node) {
  return [...node.depends_on, ...(node.conditional_dependencies || []).map((item) => item.node)];
}

test("candidate preserves active protocol and authorizes no mutation or external effect", () => {
  assert.equal(map.status, "CALIBRATION_CANDIDATE_NOT_ACTIVE");
  assert.equal(map.primary_objective, "JOINED_PRODUCT_GREEN");
  assert.equal(map.inherits_active_protocol, "AEN-TRIAD/1.0.0");
  assert.equal(map.compatible_candidate, "AEN-EXECUTABLE-TRUTH/1.1.0");
  assert.equal(map.external_effects_authorized, false);
  assert.equal(map.canonical_changes_authorized, false);
});

test("newest Owner report advances planning without replaying completed local ceremonies", () => {
  assert.equal(map.planning_start.classification, "OWNER_REPORTED_CURRENT");
  assert.equal(map.planning_start.consume_if_readback_confirms, "T5_LOCAL_TRIAD_CANONICAL_GREEN");
  assert.equal(map.planning_start.replay_completed_ceremonies, false);
  assert.ok(map.planning_start.does_not_establish.includes("JOINED_PRODUCT_GREEN"));
});

test("all required and conditional dependencies resolve and graph is acyclic", () => {
  for (const node of nodes.values()) {
    for (const dependency of allDependencies(node)) assert.ok(nodes.has(dependency), `${node.id} -> ${dependency}`);
  }
  const active = new Set();
  const done = new Set();
  const visit = (id) => {
    if (done.has(id)) return;
    assert.ok(!active.has(id), `cycle at ${id}`);
    active.add(id);
    for (const dependency of allDependencies(nodes.get(id))) visit(dependency);
    active.delete(id);
    done.add(id);
  };
  for (const id of nodes.keys()) visit(id);
});

test("local triad W8 and external chain W8 are distinct", () => {
  assert.equal(map.namespaces.unqualified_W8_allowed_in_dependency, false);
  assert.ok(map.namespaces.TRIAD_W8_VALIDATOR_INDEPENDENCE);
  assert.ok(map.namespaces.CHAIN_W8_VALIDATOR_DOMAIN_INDEPENDENCE);
  assert.match(nodes.get("T3_LOCAL_W5_W8_VALID").title, /TRIAD_W8/);
  assert.match(nodes.get("P2_CHAIN_W8_VALIDATOR_DOMAIN_GREEN").terminal, /CHAIN_W8/);
});

test("external validator work does not gate local pairs or readiness", () => {
  for (const id of ["T2_LOCAL_PAIR_SEALS", "T3_LOCAL_W5_W8_VALID"]) {
    assert.equal(allDependencies(nodes.get(id)).some((dependency) => dependency.startsWith("P")), false);
  }
});

test("pair and readiness branches join at computed local triad green", () => {
  const dependencies = nodes.get("T4_LOCAL_TRIAD_GREEN").depends_on;
  assert.ok(dependencies.includes("T2_LOCAL_PAIR_SEALS"));
  assert.ok(dependencies.includes("T3_LOCAL_W5_W8_VALID"));
});

test("Cosmos admission is the first required local/external join", () => {
  const dependencies = nodes.get("P4_COSMOS_CHAIN_ADMISSION_GREEN").depends_on;
  assert.deepEqual(new Set(dependencies), new Set([
    "T5_LOCAL_TRIAD_CANONICAL_GREEN",
    "P2_CHAIN_W8_VALIDATOR_DOMAIN_GREEN",
    "P3_GENESIS_CANDIDATE_SEALED"
  ]));
  assert.equal(nodes.get("P5_SUCCESSOR_CHAIN_START").authorized_by_this_package, false);
});

test("surface E3 evidence is independent rather than inherited from Cosmos", () => {
  assert.equal(map.surface_gate_semantics.gate_reuse_across_surface_or_claim, false);
  const e3 = map.surface_gate_semantics.E3_VALIDATORS_INDEPENDENT;
  assert.match(e3.AEN_COSMOS, /Path-1/);
  assert.match(e3.SUPABASE, /executor/i);
  assert.match(e3.NETLIFY, /deploy/i);
  assert.match(e3.OTHER_MODEL_PROVIDER, /generator/i);
});

test("primary joined release explicitly waits for Supabase and Cosmos before Netlify production", () => {
  const node = nodes.get("A3_ARM_A_RELEASE_ADMISSION_GREEN");
  assert.ok(node.depends_on.includes("S3_SUPABASE_CONTROL_EFFECT_CLOSED"));
  assert.ok(node.depends_on.includes("C13_AEN_COSMOS_EVENT_FINAL"));
  assert.ok(node.depends_on.includes("N0_NETLIFY_PREVIEW_GREEN"));
  assert.equal(nodes.get("A4_ARM_A_PRODUCTION_EFFECT").authorized_by_this_package, false);
});

test("chain starts before signing and CheckTx follows separately permitted broadcast", () => {
  assert.ok(nodes.get("P6_COSMOS_FACTICITY_GREEN").depends_on.includes("P5_SUCCESSOR_CHAIN_START"));
  assert.ok(nodes.get("J0_RELEASE_CONTRACT_SEALED").depends_on.includes("P6_COSMOS_FACTICITY_GREEN"));
  assert.ok(nodes.get("C8_COSMOS_SIGN_ADMISSION").depends_on.includes("C7_COSMOS_PRODUCT_TX_CANDIDATE"));
  assert.ok(nodes.get("C9_COSMOS_SIGN_EFFECT").depends_on.includes("C8_COSMOS_SIGN_ADMISSION"));
  assert.ok(nodes.get("C10_COSMOS_SIGNED_BYTES_VERIFIED").depends_on.includes("C9_COSMOS_SIGN_EFFECT"));
  assert.ok(nodes.get("C11_COSMOS_BROADCAST_ADMISSION").depends_on.includes("C10_COSMOS_SIGNED_BYTES_VERIFIED"));
  assert.ok(nodes.get("C12_COSMOS_BROADCAST_EFFECT").depends_on.includes("C11_COSMOS_BROADCAST_ADMISSION"));
  assert.ok(nodes.get("C13_AEN_COSMOS_EVENT_FINAL").depends_on.includes("C12_COSMOS_BROADCAST_EFFECT"));
});

test("joined product requires all surface poststates and mismatch-zero terminal", () => {
  const dependencies = nodes.get("J1_JOINED_RELEASE_MISMATCH_ZERO").depends_on;
  for (const required of ["R2_PARABLE_CANDIDATE_ADMITTED", "S3_SUPABASE_CONTROL_EFFECT_CLOSED", "C13_AEN_COSMOS_EVENT_FINAL", "A5_POST_DEPLOY_CUSTODY_GREEN", "A2_ARM_A_BUILD_TEST_GREEN"]) {
    assert.ok(dependencies.includes(required));
  }
  assert.deepEqual(nodes.get("J2_JOINED_PRODUCT_GREEN").depends_on, ["J1_JOINED_RELEASE_MISMATCH_ZERO"]);
});

test("stale host pointer and C0 PEACH are conditional rather than assumed blockers", () => {
  assert.equal(nodes.get("T0_CANONICAL_BRIDGE_VERIFIED").conditional_dependencies[0].node, "H2_POINTER_SAFE_FOR_RESTART");
  assert.equal(nodes.get("T2_LOCAL_PAIR_SEALS").conditional_dependencies[0].node, "M0_C0_PEACH_PATH_CLASSIFIED");
});

test("reported state remains evidence-ranked rather than promoted", () => {
  assert.ok(map.reported_status_claims.length >= 5);
  for (const claim of map.reported_status_claims) {
    assert.ok(["OWNER_REPORTED_CURRENT", "LOCAL_SOURCE_VERIFIED"].includes(claim.evidence_class));
    assert.ok(claim.required_readback.length > 0);
  }
});
