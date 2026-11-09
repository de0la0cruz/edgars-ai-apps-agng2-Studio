import assert from "node:assert/strict";
import { test } from "vitest";
import {
  OPERATIONS,
  interfaceOps,
  runtimeOps,
  handleProductOperation,
  PRODUCT_ROUTE_ACTIVE,
  D1A_REUSE_PROHIBITED,
  coverageMap,
  buildA1ProductInterfaceProjection,
} from "../src/index.js";

test("sixteen gap rows: 14 interface + 2 runtime", () => {
  assert.equal(OPERATIONS.length, 16);
  assert.equal(interfaceOps().length, 14);
  assert.equal(runtimeOps().length, 2);
});

test("every G-01..G-14 has non-absent source terminal and route", () => {
  for (const op of interfaceOps()) {
    assert.notEqual(op.sourceTerminal, undefined);
    assert.ok(op.route.startsWith("/api/") || op.route === "N/A_RUNTIME_ONLY");
    assert.equal(op.productRouteActiveRequired, false);
    assert.equal(op.d1aReuse, false);
  }
});

test("product route active is false and D1A reuse prohibited", () => {
  assert.equal(PRODUCT_ROUTE_ACTIVE, false);
  assert.equal(D1A_REUSE_PROHIBITED, true);
});

test("POST mutations return typed disabled while route inactive", () => {
  const res = handleProductOperation("product.intent.review", {
    method: "POST",
    body: { idempotencyKey: "k1", intentDigest: "a".repeat(64) },
  });
  assert.equal(res.ok, false);
  if (!res.ok) {
    assert.equal(res.status, 503);
    assert.equal(res.problem.code, "product_route_disabled");
  }
});

test("client authority claims are rejected", () => {
  const res = handleProductOperation("product.session.status", {
    method: "GET",
    body: { role: "owner" },
  });
  // GET with body role still checked when body provided
  assert.equal(res.ok, false);
  if (!res.ok) assert.equal(res.problem.code, "client_claim_forbidden");
});

test("unknown fields on POST rejected", () => {
  const res = handleProductOperation("product.intent.review", {
    method: "POST",
    body: { idempotencyKey: "k", evil: true },
  });
  assert.equal(res.ok, false);
  if (!res.ok) assert.equal(res.problem.code, "unknown_field");
});

test("method mismatch rejected", () => {
  const res = handleProductOperation("product.session.status", { method: "POST" });
  assert.equal(res.ok, false);
  if (!res.ok) assert.equal(res.status, 405);
});

test("GET route policy and pending bindings return 200 typed states", () => {
  const policy = handleProductOperation("product.route.policy", { method: "GET" });
  assert.equal(policy.ok, true);
  if (policy.ok) {
    assert.equal(policy.body.productRouteActive, false);
  }
  const session = handleProductOperation("product.session.status", { method: "GET" });
  assert.equal(session.ok, true);
  if (session.ok) assert.equal(session.body.disposition, "PENDING_RUNTIME_BINDING");
  const provider = handleProductOperation("product.provider.capability", { method: "GET" });
  assert.equal(provider.ok, true);
  if (provider.ok) assert.equal(provider.body.disposition, "DISABLED_TYPED");
});

test("coverage map includes all sixteen rows", () => {
  assert.equal(coverageMap().length, 16);
});

test("A1 projection digest is stable hex", () => {
  const a = buildA1ProductInterfaceProjection();
  const b = buildA1ProductInterfaceProjection();
  assert.equal(a.digestSha256.length, 64);
  assert.equal(a.digestSha256, b.digestSha256);
  assert.equal(a.projection.productRouteActive, false);
});

test("runtime evidence ops are not served as product routes", () => {
  const res = handleProductOperation("runtime.aen.commit.proof", { method: "GET" });
  assert.equal(res.ok, false);
  if (!res.ok) assert.equal(res.status, 404);
});
