import { createHash } from 'node:crypto';
import {
  assertExactKeys,
  assertLowerSha256,
  assertPlainObject,
  assertSafeInteger,
  assertString,
  parseStrictJson
} from './security.mjs';
import {
  executeLiveHeaderVerifier,
  requireLiveHeaderVerifier,
  verifiedHeaderFromCapability
} from './live-header-verifier.mjs';

export { executeLiveHeaderVerifier, requireLiveHeaderVerifier };

export const TRANSACTION_SCHEMA_VERSION = 'agng-aen-product-transaction-v1';
export const COMMITMENT_SCHEMA_VERSION = 'agng-aen-product-commitment-v1';
export const STATE_SCHEMA_VERSION = 'agng-aen-product-state-v1';
export const TYPE_URL = 'agng.aen.product.v1.MsgRecordProductCommitment';
export const CHAIN_ID = 'agng-aen-value-1';
export const FEE_DENOM = 'aagng';
export const MAX_TRANSACTION_BYTES = 4096;
export const QUERY_PREFIX = '/agng/product/v1/';
const RELEASE_ID = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/;
const POSITIVE_INTEGER = /^[1-9][0-9]*$/;

export function sha256Bytes(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

export function normalizeCommitment(input) {
  assertExactKeys(input, ['schemaVersion', 'releaseId', 'candidateSha256', 'provenanceSha256'], 'commitment');
  if (input.schemaVersion !== COMMITMENT_SCHEMA_VERSION) throw new Error('commitment schemaVersion mismatch');
  return {
    schemaVersion: COMMITMENT_SCHEMA_VERSION,
    releaseId: assertString(input.releaseId, 'commitment.releaseId', { min: 1, max: 128, pattern: RELEASE_ID }),
    candidateSha256: assertLowerSha256(input.candidateSha256, 'commitment.candidateSha256'),
    provenanceSha256: assertLowerSha256(input.provenanceSha256, 'commitment.provenanceSha256')
  };
}

export function normalizeProductTransaction(input) {
  assertExactKeys(input, ['schemaVersion', 'typeUrl', 'chainId', 'fee', 'message'], 'transaction');
  assertExactKeys(input.fee, ['denom', 'amountBaseUnits'], 'transaction.fee');
  if (input.schemaVersion !== TRANSACTION_SCHEMA_VERSION) throw new Error('transaction schemaVersion mismatch');
  if (input.typeUrl !== TYPE_URL) throw new Error('transaction typeUrl mismatch');
  if (input.chainId !== CHAIN_ID) throw new Error('transaction chainId mismatch');
  if (input.fee.denom !== FEE_DENOM) throw new Error('transaction fee denomination mismatch');
  assertString(input.fee.amountBaseUnits, 'transaction.fee.amountBaseUnits', { max: 78, pattern: POSITIVE_INTEGER });
  return {
    schemaVersion: TRANSACTION_SCHEMA_VERSION,
    typeUrl: TYPE_URL,
    chainId: CHAIN_ID,
    fee: { denom: FEE_DENOM, amountBaseUnits: input.fee.amountBaseUnits },
    message: normalizeCommitment(input.message)
  };
}

export function encodeProductTransaction(input) {
  const transaction = normalizeProductTransaction(input);
  const bytes = Buffer.from(JSON.stringify(transaction), 'utf8');
  if (bytes.length > MAX_TRANSACTION_BYTES) throw new Error(`transaction exceeds ${MAX_TRANSACTION_BYTES} bytes`);
  const sha256 = sha256Bytes(bytes);
  return { transaction, bytes, base64: bytes.toString('base64'), sha256, txHash: sha256.toUpperCase(), byteLength: bytes.length };
}

export function parseProductTransactionBytes(input) {
  const bytes = Buffer.isBuffer(input) ? input : Buffer.from(input);
  if (bytes.length > MAX_TRANSACTION_BYTES) throw new Error(`transaction exceeds ${MAX_TRANSACTION_BYTES} bytes`);
  const text = bytes.toString('utf8');
  const parsed = parseStrictJson(text, 'ProductTransaction');
  const encoded = encodeProductTransaction(parsed);
  if (!bytes.equals(encoded.bytes)) throw new Error('ProductTransaction bytes are not source-locked canonical JSON');
  return encoded;
}

export function normalizeCommitmentState(input) {
  assertExactKeys(input, ['schemaVersion', 'height', 'commitments'], 'state');
  if (input.schemaVersion !== STATE_SCHEMA_VERSION) throw new Error('state schemaVersion mismatch');
  assertSafeInteger(input.height, 'state.height');
  assertPlainObject(input.commitments, 'state.commitments');
  const commitments = Object.create(null);
  for (const key of Object.keys(input.commitments)) {
    const commitment = normalizeCommitment(input.commitments[key]);
    if (key !== commitment.releaseId) throw new Error('commitment map key mismatch');
    commitments[key] = commitment;
  }
  return { schemaVersion: STATE_SCHEMA_VERSION, height: input.height, commitments };
}

export function canonicalStateWitness(stateInput) {
  const state = normalizeCommitmentState(stateInput);
  const commitments = Object.keys(state.commitments).sort().map((releaseId) => ({
    releaseId,
    candidateSha256: state.commitments[releaseId].candidateSha256,
    provenanceSha256: state.commitments[releaseId].provenanceSha256
  }));
  const witness = { schemaVersion: STATE_SCHEMA_VERSION, height: state.height, commitments };
  const bytes = Buffer.from(JSON.stringify(witness), 'utf8');
  return { state, witness, bytes, appHash: sha256Bytes(bytes) };
}

export function simulateProductTransaction({ state: stateInput, transactionBytes, nextHeight }) {
  const before = normalizeCommitmentState(stateInput);
  assertSafeInteger(nextHeight, 'nextHeight', { min: 1 });
  if (nextHeight !== before.height + 1) throw new Error(`height must advance exactly once: have ${before.height} want ${nextHeight}`);
  const encoded = parseProductTransactionBytes(transactionBytes);
  const nextCommitments = Object.assign(Object.create(null), before.commitments);
  const incoming = encoded.transaction.message;
  const exists = Object.hasOwn(nextCommitments, incoming.releaseId);
  const existing = exists ? nextCommitments[incoming.releaseId] : undefined;
  if (exists && JSON.stringify(existing) !== JSON.stringify(incoming)) {
    throw new Error(`release ${JSON.stringify(incoming.releaseId)} already binds different bytes`);
  }
  nextCommitments[incoming.releaseId] = incoming;
  const after = { schemaVersion: STATE_SCHEMA_VERSION, height: nextHeight, commitments: nextCommitments };
  const stateWitness = canonicalStateWitness(after);
  return {
    status: 'OFFLINE_SIMULATION_ONLY',
    transactionSha256: encoded.sha256,
    transactionByteLength: encoded.byteLength,
    priorHeight: before.height,
    nextHeight,
    resultingState: after,
    resultingStateWitnessBytesBase64: stateWitness.bytes.toString('base64'),
    resultingAppHash: stateWitness.appHash,
    readbackExpectation: buildCommitmentReadbackExpectation(incoming, nextHeight),
    stateMutationPerformed: false,
    liveReadbackPerformed: false,
    cryptographicInclusionProved: false
  };
}

export function buildCommitmentReadbackExpectation(commitmentInput, height = null) {
  const commitment = normalizeCommitment(commitmentInput);
  const valueBytes = Buffer.from(JSON.stringify(commitment), 'utf8');
  return {
    queryPath: `${QUERY_PREFIX}${commitment.releaseId}`,
    releaseId: commitment.releaseId,
    expectedHeight: height,
    valueBytesBase64: valueBytes.toString('base64'),
    valueSha256: sha256Bytes(valueBytes)
  };
}

export function validateCommitmentReadbackObservation(expectation, observation) {
  assertExactKeys(observation, ['queryPath', 'height', 'valueBytesBase64'], 'readback observation');
  if (observation.queryPath !== expectation.queryPath) throw new Error('readback path mismatch');
  if (expectation.expectedHeight !== null && observation.height !== expectation.expectedHeight) throw new Error('readback height mismatch');
  const valueBytes = Buffer.from(assertString(observation.valueBytesBase64, 'readback value', { max: 16384 }), 'base64');
  if (valueBytes.toString('base64') !== observation.valueBytesBase64) throw new Error('readback value is not canonical base64');
  if (sha256Bytes(valueBytes) !== expectation.valueSha256) throw new Error('readback value mismatch');
  return { status: 'READBACK_VALUE_MATCH_NOT_INCLUSION_PROOF', valueMatched: true, cryptographicInclusionProved: false };
}

export function compareFullStateWitnessToNextHeader({ commitmentState, expectedCommitment, headerObservation }) {
  assertExactKeys(headerObservation, ['height', 'appHash'], 'headerObservation');
  assertSafeInteger(headerObservation.height, 'headerObservation.height');
  const appHash = assertLowerSha256(headerObservation.appHash, 'headerObservation.appHash');
  const result = canonicalStateWitness(commitmentState);
  if (result.state.height + 1 !== headerObservation.height) throw new Error('state H must bind to next-header H+1 AppHash');
  if (result.appHash !== appHash) throw new Error('full-state hash does not match next-header AppHash observation');
  const commitment = normalizeCommitment(expectedCommitment);
  const actual = result.state.commitments[commitment.releaseId];
  if (!actual || JSON.stringify(actual) !== JSON.stringify(commitment)) throw new Error('expected commitment absent from full state');
  return {
    status: 'OFFLINE_STATE_HASH_MATCHES_NEXT_HEADER_APPHASH_OBSERVATION_NOT_CRYPTOGRAPHIC_PROOF',
    proofForm: 'COMPLETE_COMMITMENT_STATE_H_TO_NEXT_HEADER_H_PLUS_1_APPHASH_OBSERVATION',
    appHash: result.appHash,
    stateHeight: result.state.height,
    headerHeight: headerObservation.height,
    commitmentIncluded: true,
    proofOpsUsed: false,
    cryptographicHeaderVerificationPerformed: false,
    cryptographicInclusionProved: false
  };
}

export function compareFullStateWitnessToVerifiedHeader({ commitmentState, expectedCommitment, verifiedHeaderCapability }) {
  const verifiedHeader = verifiedHeaderFromCapability(verifiedHeaderCapability);
  const result = canonicalStateWitness(commitmentState);
  if (result.state.height + 1 !== verifiedHeader.target.height) throw new Error('state H must bind to cryptographically verified next-header H+1 AppHash');
  if (result.appHash !== verifiedHeader.target.appHash) throw new Error('full-state hash does not match cryptographically verified next-header AppHash');
  const commitment = normalizeCommitment(expectedCommitment);
  const actual = Object.hasOwn(result.state.commitments, commitment.releaseId) ? result.state.commitments[commitment.releaseId] : undefined;
  if (!actual || JSON.stringify(actual) !== JSON.stringify(commitment)) throw new Error('expected commitment absent from full state');
  return {
    status: 'CRYPTOGRAPHIC_HEADER_AND_COMPLETE_STATE_PRODUCT_INCLUSION_VERIFIED',
    proofForm: 'COMPLETE_COMMITMENT_STATE_H_TO_CRYPTOGRAPHICALLY_VERIFIED_NEXT_HEADER_H_PLUS_1_APPHASH',
    appHash: result.appHash,
    stateHeight: result.state.height,
    headerHeight: verifiedHeader.target.height,
    commitmentIncluded: true,
    proofOpsUsed: false,
    cryptographicHeaderVerificationPerformed: true,
    cryptographicInclusionProved: true,
    requestSha256: verifiedHeader.requestSha256,
    gate4Pass: false,
    green: false,
    live: false
  };
}
