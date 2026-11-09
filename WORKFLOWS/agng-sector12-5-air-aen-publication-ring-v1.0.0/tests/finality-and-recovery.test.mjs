import test from "node:test";
import assert from "node:assert/strict";
import { validateBroadcastAttempt, validateFinalityReceipt } from "../src/contract.mjs";
import { attempt, binding, finality, release } from "./helpers.mjs";

test("CheckTx acceptance remains explicitly nonfinal", () => {
  const bound = binding();
  const r = release();
  const a = attempt(r);
  assert.equal(validateBroadcastAttempt(a, r, bound), a);
  assert.equal(a.effectFacts.checkTxIsCommitment, false);
  assert.equal(a.effectFacts.transactionFinal, false);
});

test("unknown broadcast carries no fabricated CheckTx and cannot imply retry", () => {
  const bound = binding();
  const r = release();
  const a = attempt(r);
  a.state = "UNKNOWN";
  a.checkTx = { code: null, codespace: null, logSha256: null, responseSha256: null };
  assert.equal(validateBroadcastAttempt(a, r, bound), a);
  const fabricated = structuredClone(a);
  fabricated.checkTx.code = 0;
  assert.throws(() => validateBroadcastAttempt(fabricated, r, bound), /CANNOT_CLAIM_CHECKTX/);
  assert.equal(bound.transaction.unknownOutcomeAutoRetryAllowed, false);
});

test("finality requires code zero, matching application state, light client, witnesses and next AppHash", () => {
  const bound = binding();
  const r = release();
  const a = attempt(r);
  const f = finality(r, a);
  assert.equal(validateFinalityReceipt(f, r, a, bound), f);

  const failedTx = structuredClone(f);
  failedTx.commit.code = 7;
  assert.throws(() => validateFinalityReceipt(failedTx, r, a, bound), /COMMIT_EVIDENCE/);

  const mismatchedState = structuredClone(f);
  mismatchedState.stateReadback.observedValueSha256 = "f".repeat(64);
  assert.throws(() => validateFinalityReceipt(mismatchedState, r, a, bound), /STATE_READBACK/);

  const unverified = structuredClone(f);
  unverified.lightClient.verified = false;
  assert.throws(() => validateFinalityReceipt(unverified, r, a, bound), /lightClient.verified/);

  const noNext = structuredClone(f);
  noNext.nextHeader.height = f.commit.height;
  assert.throws(() => validateFinalityReceipt(noNext, r, a, bound), /NEXT_HEADER/);
});

test("a rejected or unknown attempt cannot be promoted to finality", () => {
  const bound = binding();
  const r = release();
  const a = attempt(r);
  a.state = "CHECKTX_REJECTED";
  a.checkTx.code = 9;
  const f = finality(r, attempt(r));
  assert.throws(() => validateFinalityReceipt(f, r, a, bound), /ATTEMPT_OR_CHAIN_BINDING/);
});
