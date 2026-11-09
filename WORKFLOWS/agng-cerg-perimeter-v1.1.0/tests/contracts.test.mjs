import test from "node:test";
import assert from "node:assert/strict";
import { parseStrict, canonical, payloadDigest, LIMITS } from "../src/canonical.mjs";
import { validateRequest } from "../src/contracts.mjs";
import { auditSchema, validateShape, isUtc } from "../src/schema.mjs";
import { request, NOW } from "./helpers.mjs";
test("strict parser accepts standard JSON and canonicalizes", () => {
  assert.equal(
    canonical(parseStrict(' {"z":1,"a":[true,null,"x"]} ')),
    '{"a":[true,null,"x"],"z":1}',
  );
});
for (const [name, input] of [
  ["duplicate", '{"a":1,"a":2}'],
  ["decoded duplicate", '{"a":1,"\\u0061":2}'],
  ["prototype", '{"__proto__":{}}'],
  ["constructor", '{"constructor":{}}'],
  ["infinity", "1e999"],
  ["trailing", "{} {}"],
  ["trailing comma", "[1,]"],
  ["leading zero", "01"],
  ["surrogate", '"\\ud800"'],
  ["escape", '"\\x00"'],
  ["BOM", "\ufeff{}"],
  ["control", '"\n"'],
])
  test("strict reject " + name, () => assert.throws(() => parseStrict(input)));
test("fatal UTF8 and byte/depth caps", () => {
  assert.throws(() => parseStrict(Buffer.from([0xc0, 0x80])), /INVALID_UTF8/);
  assert.throws(() => parseStrict(" ".repeat(LIMITS.bytes + 1)), /BYTE_BUDGET/);
  assert.throws(() => parseStrict("[".repeat(40) + "0" + "]".repeat(40)), /STRUCTURE_BUDGET/);
});
test("JCS known numeric vector and recursive UTF16 order", () => {
  assert.equal(
    canonical({ numbers: [333333333.33333329, 1e30, 4.5, 0.002, 1e-27, -0] }),
    '{"numbers":[333333333.3333333,1e+30,4.5,0.002,1e-27,0]}',
  );
  assert.equal(
    canonical({ "\ufffd": 1, "😀": 2, "€": 3, a: { z: 1, b: 2 } }),
    '{"a":{"b":2,"z":1},"€":3,"😀":2,"�":1}',
  );
  assert.notEqual(payloadDigest("é"), payloadDigest("e\u0301"));
});
test("canonical rejects non-JSON values and never invokes getters", () => {
  let called = false;
  const o = {
    get token() {
      called = true;
      return "secret";
    },
  };
  for (const value of [o, NaN, Infinity, undefined, new Date(), BigInt(1), [, ,]])
    assert.throws(() => canonical(value));
  const cyclic = {};
  cyclic.a = cyclic;
  assert.throws(() => canonical(cyclic));
  assert.equal(called, false);
});
test("schema dialect fails on unsupported keywords and formats", () => {
  assert.throws(() => auditSchema({ type: "string", not: { const: "x" } }), /UNSUPPORTED_SCHEMA/);
  assert.throws(() => auditSchema({ format: "email" }), /UNSUPPORTED_SCHEMA/);
});
test("array holes cannot be hidden by extra properties", () => {
  const a = new Array(1);
  a.extra = 1;
  assert.throws(() => canonical(a), /NON_JSON_VALUE/);
  const b = [1];
  Object.defineProperty(b, "extra", { value: 2 });
  assert.throws(() => canonical(b), /NON_JSON_VALUE/);
});
test("schema rejects extras and validates enum/union/integer/UTC", () => {
  validateShape({ type: "integer", minimum: 1, maximum: 5 }, 2);
  assert.throws(() => validateShape({ type: "integer" }, 1.5));
  assert.throws(() =>
    validateShape({ type: "object", additionalProperties: false, properties: {} }, { x: 1 }),
  );
  assert.throws(() => validateShape({ oneOf: [{ type: "string" }, { const: "x" }] }, "x"));
  assert.equal(isUtc("2026-02-30T00:00:00Z"), false);
  assert.equal(isUtc("2026-09-17T00:00:00Z"), true);
});
test("all five typed offline envelopes pass", () => {
  for (const integration of ["APIFY", "OBSIDIAN", "YC_QM", "QM_TASKS", "VOYAGE"])
    assert.equal(validateRequest(request(integration), { now: NOW }).integration, integration);
});
for (const [name, mutate] of [
  ["digest", (r) => (r.payload_sha256 = "0".repeat(64))],
  ["actor class", (r) => (r.authority_class = "SHADOW")],
  ["source write", (r) => (r.policy.source_mutation_allowed = true)],
  ["registry write", (r) => (r.policy.registry_mutation_allowed = true)],
  ["green claim", (r) => (r.policy.green_live_claim_allowed = true)],
  ["G0 write", (r) => (r.policy.g0_write_allowed = true)],
  ["external bit", (r) => (r.policy.external_effect = true)],
  ["impersonation", (r) => (r.issued_by = "G0")],
  ["private data", (r) => (r.data_class = "PRIVATE_CORPUS")],
  ["expired", (r) => (r.expires_at = "2026-01-01T00:00:00Z")],
  ["no expiry", (r) => (r.expires_at = null)],
  ["future issued", (r) => (r.issued_at = "2098-01-01T00:00:00Z")],
  ["operation", (r) => (r.operation = "RUN_ACQUISITION")],
  ["unknown field", (r) => (r.invented = true)],
  [
    "path escape",
    (r) => {
      r.payload.fixture_ref.path = "../secret";
      r.payload_sha256 = payloadDigest(r.payload);
    },
  ],
  [
    "source ref",
    (r) =>
      (r.source_refs = [
        {
          verification: "URI_ONLY_UNRETRIEVED",
          locator: "https://example.invalid",
          sha256: null,
          bytes: null,
        },
      ]),
  ],
])
  test("semantic/shape reject " + name, () => {
    const r = request();
    mutate(r);
    assert.throws(() => validateRequest(r, { now: NOW }));
  });
