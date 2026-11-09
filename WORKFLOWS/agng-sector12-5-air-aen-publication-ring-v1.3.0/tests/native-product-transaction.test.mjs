import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildCommitmentReadbackExpectation,
  canonicalStateWitness,
  compareFullStateWitnessToVerifiedHeader,
  compareFullStateWitnessToNextHeader,
  encodeProductTransaction,
  parseProductTransactionBytes,
  requireLiveHeaderVerifier,
  simulateProductTransaction,
  validateCommitmentReadbackObservation,
} from '../src/native-product-transaction.mjs';

const a = 'a'.repeat(64);
const b = 'b'.repeat(64);
const commitment = { schemaVersion: 'agng-aen-product-commitment-v1', releaseId: 'release-a', candidateSha256: a, provenanceSha256: b };
const transaction = {
  schemaVersion: 'agng-aen-product-transaction-v1',
  typeUrl: 'agng.aen.product.v1.MsgRecordProductCommitment',
  chainId: 'agng-aen-value-1',
  fee: { denom: 'aagng', amountBaseUnits: '1' },
  message: commitment
};
const expected = `{"schemaVersion":"agng-aen-product-transaction-v1","typeUrl":"agng.aen.product.v1.MsgRecordProductCommitment","chainId":"agng-aen-value-1","fee":{"denom":"aagng","amountBaseUnits":"1"},"message":{"schemaVersion":"agng-aen-product-commitment-v1","releaseId":"release-a","candidateSha256":"${a}","provenanceSha256":"${b}"}}`;

test('encodes exact source-locked canonical ProductTransaction JSON', () => {
  const encoded = encodeProductTransaction(transaction);
  assert.equal(encoded.bytes.toString('utf8'), expected);
  assert.equal(encoded.bytes.at(-1), 125);
  assert.equal(encoded.txHash, encoded.sha256.toUpperCase());
  assert.deepEqual(parseProductTransactionBytes(encoded.bytes).transaction, transaction);
});

test('rejects noncanonical reordered bytes and unknown fields', () => {
  const reordered = Buffer.from(JSON.stringify({ typeUrl: transaction.typeUrl, schemaVersion: transaction.schemaVersion, chainId: transaction.chainId, fee: transaction.fee, message: transaction.message }));
  assert.throws(() => parseProductTransactionBytes(reordered), /not source-locked canonical/);
  assert.throws(() => encodeProductTransaction({ ...transaction, approval: true }), /exactly/);
});

test('rejects duplicate JSON keys before normalization', () => {
  const duplicate = expected.replace('"chainId":"agng-aen-value-1",', '"chainId":"agng-aen-value-1","chainId":"agng-aen-value-1",');
  assert.throws(() => parseProductTransactionBytes(Buffer.from(duplicate)), /duplicate keys/);
});

test('rejects zero fee and non-lowercase digests', () => {
  assert.throws(() => encodeProductTransaction({ ...transaction, fee: { denom: 'aagng', amountBaseUnits: '0' } }), /invalid syntax/);
  assert.throws(() => encodeProductTransaction({ ...transaction, message: { ...commitment, candidateSha256: a.toUpperCase() } }), /invalid syntax/);
});

test('offline simulation is pure and advances exactly one height', () => {
  const state = { schemaVersion: 'agng-aen-product-state-v1', height: 10, commitments: {} };
  const receipt = simulateProductTransaction({ state, transactionBytes: Buffer.from(expected), nextHeight: 11 });
  assert.equal(state.height, 10);
  assert.deepEqual(state.commitments, {});
  assert.equal(receipt.status, 'OFFLINE_SIMULATION_ONLY');
  assert.equal(receipt.resultingState.commitments['release-a'].candidateSha256, a);
  assert.equal(receipt.stateMutationPerformed, false);
  assert.equal(receipt.cryptographicInclusionProved, false);
  assert.throws(() => simulateProductTransaction({ state, transactionBytes: Buffer.from(expected), nextHeight: 12 }), /advance exactly once/);
});

test('conflicting release fails closed while identical replay is idempotent in next block', () => {
  const state = { schemaVersion: 'agng-aen-product-state-v1', height: 10, commitments: { 'release-a': commitment } };
  assert.doesNotThrow(() => simulateProductTransaction({ state, transactionBytes: Buffer.from(expected), nextHeight: 11 }));
  const changed = encodeProductTransaction({ ...transaction, message: { ...commitment, candidateSha256: 'c'.repeat(64) } });
  assert.throws(() => simulateProductTransaction({ state, transactionBytes: changed.bytes, nextHeight: 11 }), /different bytes/);
});

test('matching readback is explicitly not inclusion proof', () => {
  const expectation = buildCommitmentReadbackExpectation(commitment, 11);
  const result = validateCommitmentReadbackObservation(expectation, { queryPath: expectation.queryPath, height: 11, valueBytesBase64: expectation.valueBytesBase64 });
  assert.equal(result.status, 'READBACK_VALUE_MATCH_NOT_INCLUSION_PROOF');
  assert.equal(result.cryptographicInclusionProved, false);
});

test('complete source-locked state H can match an observed next-header H+1 AppHash offline', () => {
  const state = { schemaVersion: 'agng-aen-product-state-v1', height: 11, commitments: { 'release-a': commitment } };
  const witness = canonicalStateWitness(state);
  assert.equal(witness.appHash, 'fa39ed70a92117c7036433584aca9feae875d1bb4988e8500ab539b1c0137714');
  const result = compareFullStateWitnessToNextHeader({ commitmentState: state, expectedCommitment: commitment, headerObservation: { height: 12, appHash: witness.appHash } });
  assert.equal(result.proofForm, 'COMPLETE_COMMITMENT_STATE_H_TO_NEXT_HEADER_H_PLUS_1_APPHASH_OBSERVATION');
  assert.equal(result.commitmentIncluded, true);
  assert.equal(result.proofOpsUsed, false);
  assert.equal(result.cryptographicHeaderVerificationPerformed, false);
  assert.equal(result.cryptographicInclusionProved, false);
});

test('full-state comparison rejects same-height H/H, tampering, or forged proof booleans', () => {
  const state = { schemaVersion: 'agng-aen-product-state-v1', height: 11, commitments: { 'release-a': commitment } };
  const appHash = canonicalStateWitness(state).appHash;
  assert.throws(() => compareFullStateWitnessToNextHeader({ commitmentState: state, expectedCommitment: commitment, headerObservation: { height: 11, appHash } }), /H\+1/);
  assert.throws(() => compareFullStateWitnessToNextHeader({ commitmentState: state, expectedCommitment: commitment, headerObservation: { height: 12, appHash: 'f'.repeat(64) } }), /AppHash/);
  assert.throws(() => compareFullStateWitnessToNextHeader({ commitmentState: state, expectedCommitment: commitment, headerObservation: { height: 12, appHash, cryptographicallyVerified: true } }), /exactly/);
});

test('release IDs named constructor and toString are own commitment keys, not prototype conflicts', () => {
  for (const releaseId of ['constructor', 'toString']) {
    const special = { ...commitment, releaseId };
    const tx = encodeProductTransaction({ ...transaction, message: special });
    const state = { schemaVersion: 'agng-aen-product-state-v1', height: 2, commitments: {} };
    const result = simulateProductTransaction({ state, transactionBytes: tx.bytes, nextHeight: 3 });
    assert.equal(Object.hasOwn(result.resultingState.commitments, releaseId), true);
    assert.equal(result.resultingState.commitments[releaseId].releaseId, releaseId);
  }
});

test('live header verifier source presence is static introspection, never proof', () => {
  const status = requireLiveHeaderVerifier();
  assert.equal(status.status, 'LIVE_HEADER_VERIFIER_SOURCE_PRESENT_NOT_EXECUTED');
  assert.equal(status.cryptographicHeaderVerificationPerformed, false);
  assert.equal(status.productInclusionProven, false);
  assert.equal(status.gate4Pass, false);
  assert.throws(() => compareFullStateWitnessToVerifiedHeader({
    commitmentState: { schemaVersion: 'agng-aen-product-state-v1', height: 11, commitments: { 'release-a': commitment } },
    expectedCommitment: commitment,
    verifiedHeaderCapability: { cryptographicallyVerified: true }
  }), /CAPABILITY_REQUIRED/);
});
