import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  LIGHT_CLIENT_TRUSTING_PERIOD_SECONDS,
  PUBLICATION_RING_TRUST_PERIOD_SECONDS,
  evaluateReadGatewayAgreement,
  validateChainBinding
} from '../src/contract.mjs';

const binding = JSON.parse(await readFile(new URL('../config/chain-binding.template.json', import.meta.url), 'utf8'));
const hash = 'a'.repeat(64);
const now = new Date('2026-09-11T01:00:00Z');
const observations = ['local', 'air', 'linode-chicago'].map((domainId) => ({
  domainId,
  observedAtUtc: '2026-09-11T00:59:00Z',
  checkpointAtUtc: '2026-09-11T00:00:00Z',
  chainId: binding.chain.chainId,
  genesisSha256: binding.chain.genesisSha256,
  height: 101,
  headerHash: hash,
  appHash: 'b'.repeat(64)
}));

test('template enforces exactly three fixed read-only domains', () => {
  assert.doesNotThrow(() => validateChainBinding(binding, { allowDraft: true }));
  assert.throws(() => validateChainBinding({ ...binding, gateways: binding.gateways.slice(0, 2) }, { allowDraft: true }), /exactly three/);
  const broadcast = structuredClone(binding);
  broadcast.gateways[0].broadcastAllowed = true;
  assert.throws(() => validateChainBinding(broadcast, { allowDraft: true }), /broadcast-disabled/);
  const duplicateEndpoint = structuredClone(binding);
  duplicateEndpoint.gateways[1].baseUrl = 'https://local-unbound.invalid/';
  assert.throws(() => validateChainBinding(duplicateEndpoint, { allowDraft: true }), /distinct after normalization/);
});

test('light-client and publication-ring trust constants are explicit and distinct', () => {
  assert.equal(LIGHT_CLIENT_TRUSTING_PERIOD_SECONDS, 86400);
  assert.equal(PUBLICATION_RING_TRUST_PERIOD_SECONDS, 1209600);
  assert.equal(binding.trust.lightClientTrustingPeriodSeconds, 86400);
  assert.equal(binding.trust.publicationRingTrustPeriodSeconds, 1209600);
});

test('transaction ingress remains separate, private, and disabled', () => {
  for (const key of ['separateFromReadGateways', 'public', 'enabled']) {
    const changed = structuredClone(binding);
    changed.transactionIngress[key] = !changed.transactionIngress[key];
    assert.throws(() => validateChainBinding(changed, { allowDraft: true }), /transaction ingress/);
  }
});

test('three-domain same-height HTTP agreement is not light-client verification', () => {
  const result = evaluateReadGatewayAgreement(binding, observations, { now });
  assert.equal(result.status, 'THREE_DOMAIN_HTTP_OBSERVATION_AGREEMENT_NOT_LIGHT_CLIENT_VERIFICATION');
  assert.equal(result.cryptographicLightClientVerificationPerformed, false);
  assert.equal(result.byzantineToleranceProved, false);
});

test('fewer observations and duplicate domains fail closed', () => {
  assert.throws(() => evaluateReadGatewayAgreement(binding, observations.slice(0, 2), { now }), /exactly three/);
  const duplicate = structuredClone(observations);
  duplicate[2].domainId = 'air';
  assert.throws(() => evaluateReadGatewayAgreement(binding, duplicate, { now }), /distinct/);
});

test('gateway disagreement fails closed after every observation matches the binding', () => {
  for (const field of ['height', 'headerHash', 'appHash']) {
    const changed = structuredClone(observations);
    changed[1][field] = field === 'height' ? 102 : 'c'.repeat(64);
    assert.throws(() => evaluateReadGatewayAgreement(binding, changed, { now }), /disagreement/);
  }
});

test('observations must match the bound chain ID and genesis, not merely each other', () => {
  const wrongChain = structuredClone(observations);
  for (const item of wrongChain) item.chainId = 'wrong-chain';
  assert.throws(() => evaluateReadGatewayAgreement(binding, wrongChain, { now }), /chainId does not match binding/);
  const wrongGenesis = structuredClone(observations);
  for (const item of wrongGenesis) item.genesisSha256 = 'c'.repeat(64);
  assert.throws(() => evaluateReadGatewayAgreement(binding, wrongGenesis, { now }), /genesisSha256 does not match binding/);
});

test('overdue checkpoint fails before the longer trust period expires', () => {
  const stale = structuredClone(observations);
  for (const item of stale) item.checkpointAtUtc = '2026-09-09T23:00:00Z';
  assert.throws(() => evaluateReadGatewayAgreement(binding, stale, { now }), /refresh overdue/);
});

test('expired checkpoint fails closed', () => {
  const stale = structuredClone(observations);
  for (const item of stale) item.checkpointAtUtc = '2026-08-20T00:00:00Z';
  assert.throws(() => evaluateReadGatewayAgreement(binding, stale, { now }), /expired/);
});

test('the light-client boundary remains distinct from the publication-ring observation window', () => {
  const boundary = structuredClone(observations);
  for (const item of boundary) item.checkpointAtUtc = '2026-09-10T01:00:00Z';
  assert.throws(() => evaluateReadGatewayAgreement(binding, boundary, { now }), /refresh overdue/);
});

test('domain labels do not establish independent administration or Byzantine tolerance', () => {
  const changed = structuredClone(binding);
  changed.authority.administrativeIndependenceProved = true;
  assert.throws(() => validateChainBinding(changed, { allowDraft: true }), /not proved/);
});
