/// <reference types="node" />

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import {
  PRODUCT_6,
  PRODUCT_ROUTE_ACTIVE,
  projectA1ProductInterface,
  sealAendProductJoinContract,
} from "../src/index.js";

void test("product route remains disabled and seal binds canary digests", () => {
  assert.equal(PRODUCT_ROUTE_ACTIVE, false);
  assert.equal(PRODUCT_6, false);
  const sealed = sealAendProductJoinContract({
    cometbftVersion: "0.38.25",
    effectId: "aen-canary-wave6-supported-baseline-2026-08-08-v1",
    payloadDigestSha256: "f224e3da6bc459643219909a865a110df5b22a01beb4a8198173f7dc79b9a55b",
    effectHeight: 88732,
    hPlus1AppHash: "38DFDD409A65B30E747697832802627CAAA0C7D3EC216F6A1D74094B87B33E5A",
    signedTxSha256: "d9178d2f07f8e845e65d5efb7e8e0e3f87e436bc7124cdfb3a8006716a5f3238",
    oneShotConsumed: true,
  });
  assert.equal(sealed.productRouteActive, false);
  assert.equal(sealed.privateTransmissions, 1);
  assert.equal(sealed.effectHeight, 88732);
  const projection = projectA1ProductInterface(sealed);
  assert.equal(projection.productRouteActive, false);
  const digest = createHash("sha256").update(JSON.stringify(projection)).digest("hex");
  assert.equal(digest.length, 64);
});

void test("rejects non-canary effect ids", () => {
  assert.throws(() =>
    sealAendProductJoinContract({
      cometbftVersion: "0.38.25",
      effectId: "not-a-canary",
      payloadDigestSha256: "f224e3da6bc459643219909a865a110df5b22a01beb4a8198173f7dc79b9a55b",
      effectHeight: 1,
      hPlus1AppHash: "38DFDD409A65B30E747697832802627CAAA0C7D3EC216F6A1D74094B87B33E5A",
      signedTxSha256: "d9178d2f07f8e845e65d5efb7e8e0e3f87e436bc7124cdfb3a8006716a5f3238",
      oneShotConsumed: true,
    }),
  );
});
