import test from "node:test";
import assert from "node:assert/strict";
import { validatePublicationProposal, validateRootApproval, validateSignedRelease } from "../src/contract.mjs";
import { approval, binding, proposal, release } from "./helpers.mjs";

test("Air authors an allowlisted proposal but gains no approval or signing fact", () => {
  const bound = binding();
  const value = proposal();
  assert.equal(validatePublicationProposal(value, bound), value);
  assert.equal(value.authorityAssertions.airAuthorshipEstablished, true);
  assert.equal(value.authorityAssertions.airApprovalGranted, false);
  assert.equal(value.authorityAssertions.airSignaturePresent, false);
});

test("forbidden or merely similar message types fail closed", () => {
  const bank = proposal();
  bank.publication.msgTypeUrls = ["/cosmos.bank.v1beta1.MsgSend"];
  assert.throws(() => validatePublicationProposal(bank, binding()), /MESSAGE_TYPE_NOT_ALLOWED/);

  const unknown = proposal();
  unknown.publication.msgTypeUrls = ["/aen.publication.v1.MsgPublishAnything"];
  assert.throws(() => validatePublicationProposal(unknown, binding()), /MESSAGE_TYPE_NOT_ALLOWED/);
});

test("Mini domain root approval binds exact proposal, SignDoc, task, sequence, fee and policy", () => {
  const bound = binding();
  const p = proposal("AIR/A1");
  const a = approval(p);
  assert.equal(validateRootApproval(a, p, bound), a);
  const changed = structuredClone(a);
  changed.transaction.txBodyBytesSha256 = "0".repeat(64);
  assert.throws(() => validateRootApproval(changed, p, bound), /TX_BODY_CHANGED/);
});

test("Air-root proposal requires a distinct Mini-root verifier", () => {
  const bound = binding();
  const p = proposal("AIR/G0");
  const a = approval(p);
  assert.equal(validateRootApproval(a, p, bound), a);
  a.verification.independentVerifierRoot = "MINI/G0";
  assert.throws(() => validateRootApproval(a, p, bound), /DISTINCT_MINI_ROOT/);
});

test("signed release is exact-counterpart, exact-byte, one-shot and Air cannot alter it", () => {
  const bound = binding();
  const p = proposal();
  const a = approval(p);
  const r = release(p, a);
  assert.equal(validateSignedRelease(r, a, p, bound), r);
  const changed = structuredClone(r);
  changed.txRaw.bytesBase64 = Buffer.from("different bytes").toString("base64");
  assert.throws(() => validateSignedRelease(changed, a, p, bound), /TXRAW_DIGEST_OR_HASH/);
  const retry = structuredClone(r);
  retry.broadcastPermit.maximumInitialAttempts = 2;
  assert.throws(() => validateSignedRelease(retry, a, p, bound), /ONE_SHOT/);
});

test("proved unordered mode requires sequence zero and a unique bounded timeout", () => {
  const bound = binding();
  bound.transaction.orderMode = "UNORDERED_PROVED_ENABLED";
  bound.transaction.unorderedTransactionsProvedEnabled = true;
  bound.transaction.unorderedEnablementEvidenceSha256 = "9".repeat(64);
  for (const partition of bound.publication.signerPartitions) partition.maximumInFlight = 3;
  const p = proposal();
  const a = approval(p);
  a.signer.sequence = "0";
  a.transaction.orderMode = "UNORDERED_PROVED_ENABLED";
  a.transaction.unorderedTimeoutTimestampUtc = "2030-01-01T00:06:00.000Z";
  assert.equal(validateRootApproval(a, p, bound), a);
  a.signer.sequence = "1";
  assert.throws(() => validateRootApproval(a, p, bound), /SEQUENCE_MUST_BE_ZERO/);
});
