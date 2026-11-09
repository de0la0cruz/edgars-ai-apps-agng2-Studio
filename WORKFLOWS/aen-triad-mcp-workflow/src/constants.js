export const PACKAGE_VERSION = "1.0.0";
export const PROTOCOL_VERSION = "AEN-TRIAD/1.0.0";
export const ROOTS = Object.freeze(["C0", "A0", "G0", "R0"]);
export const TRIAD_ROOTS = Object.freeze(["C0", "A0", "G0"]);
export const CHILD_IDS = Object.freeze(["A1", "A3", "C1", "C2", "G1", "G4"]);
export const SILENT_FOUR = Object.freeze(["A2", "C3", "G2", "G3"]);
export const PARENT_MAP = Object.freeze({
  A0: Object.freeze(["A1", "A3"]),
  C0: Object.freeze(["C1", "C2"]),
  G0: Object.freeze(["G1", "G4"]),
});
export const UNBOUND_ACTOR = "UNBOUND";
export const CHILD_TO_PARENT = Object.freeze(
  Object.fromEntries(
    Object.entries(PARENT_MAP).flatMap(([parent, kids]) => kids.map((kid) => [kid, parent])),
  ),
);
// R0 is archived. Three accountable roots, three pair edges.
export const PAIRS = Object.freeze([
  ["A0", "C0"],
  ["A0", "G0"],
  ["C0", "G0"],
]);
export const READINESS_GATES = Object.freeze([
  "W5_RECOVERY_RESTART",
  "W6_CUSTODY_ACCEPTANCE",
  "W7_LINEAGE_READBACK",
  "W8_VALIDATOR_INDEPENDENCE",
]);
export const EXTERNAL_GATES = Object.freeze([
  "E1_TRIAD_CURRENT",
  "E2_LINEAGE_INTACT",
  "E3_VALIDATORS_INDEPENDENT",
  "E4_OWNER_AUTHORIZED",
  "E5_SECRETS_PREFLIGHTED",
  "E6_TARGET_PREFLIGHTED",
  "E7_ROLLBACK_REHEARSED",
]);
export const EXTERNAL_SURFACES = Object.freeze(["AEN_COSMOS", "SUPABASE", "NETLIFY", "OTHER"]);
export const TERMINAL_TASK_STATES = new Set(["SUCCEEDED", "FAILED", "CANCELLED", "DEAD"]);
export const ACTIVE_TOKEN_STATES = new Set(["OFFERED", "ACCEPTED", "STALE"]);
export const ZERO_HASH = "0".repeat(64);

export function assertRoot(rootId) {
  if (!ROOTS.includes(rootId)) {
    throw new Error(`Invalid root '${rootId}'. Expected one of ${ROOTS.join(", ")}.`);
  }
  return rootId;
}

export function pairKey(a, b) {
  assertRoot(a);
  assertRoot(b);
  if (a === b) throw new Error("A handshake requires two distinct roots.");
  return [a, b].sort().join("-");
}

export function thirdRoot(a, b) {
  const third = ROOTS.find((root) => root !== a && root !== b);
  if (!third) throw new Error("Could not resolve independent validator root.");
  return third;
}
