import test from "node:test";
import assert from "node:assert/strict";
import { accountableRoot, counterpart, publicationRoute, validateChainBinding } from "../src/contract.mjs";
import { binding } from "./helpers.mjs";

test("routes every Air lane through exact counterpart and domain root", () => {
  assert.deepEqual(publicationRoute("AIR/A2"), { originEndpoint: "AIR/A2", counterpartEndpoint: "MINI/A2", approverRoot: "MINI/A0" });
  assert.equal(accountableRoot("AIR/C9"), "MINI/C0");
  assert.equal(counterpart("AIR/G4"), "MINI/G4");
  assert.throws(() => publicationRoute("MINI/A2"), /ORIGIN_MUST_BE_AIR/);
});

test("validates four public nodes, nine Air lanes, six children, and Mini-only approvers", () => {
  const value = binding();
  assert.equal(validateChainBinding(value), value);
  assert.equal(value.chain.rpcEndpoints.length, 4);
  assert.equal(value.topology.airLanes.length, 9);
  assert.deepEqual(value.topology.miniRoots, ["MINI/A0", "MINI/C0", "MINI/G0"]);
});

test("rejects Air approval, keys, canonical writes, or uncovered lanes", () => {
  const authority = binding();
  authority.authority.airMayApprove = true;
  assert.throws(() => validateChainBinding(authority), /airMayApprove/);

  const key = binding();
  key.authority.airMayHoldAenSignerKey = true;
  assert.throws(() => validateChainBinding(key), /airMayHoldAenSignerKey/);

  const uncovered = binding();
  uncovered.publication.signerPartitions[0].allowedOrigins.pop();
  assert.throws(() => validateChainBinding(uncovered), /COVER_EVERY_AIR_LANE/);
});

test("chain binding rejects fewer than four nodes and insecure public RPC", () => {
  const fewer = binding();
  fewer.chain.rpcEndpoints.pop();
  assert.throws(() => validateChainBinding(fewer), /FOUR_RPC/);

  const insecure = binding();
  insecure.chain.rpcEndpoints[0].url = "http://public.example";
  assert.throws(() => validateChainBinding(insecure), /HTTPS/);
});
