import {
  assertBoolean,
  assertExactKeys,
  assertHttpsUrl,
  assertIsoUtc,
  assertLowerSha256,
  assertSafeInteger,
  assertString
} from './security.mjs';

export const DOMAINS = Object.freeze(['air', 'linode-chicago', 'local']);
export const PUBLICATION_RING_TRUST_PERIOD_SECONDS = 1209600;
export const LIGHT_CLIENT_TRUSTING_PERIOD_SECONDS = 86400;
export const CHECKPOINT_REFRESH_MAX_SECONDS = 86400;

export const REMAINING_LIVE_PREDICATES = Object.freeze([
  'three externally reachable TLS read endpoints with measured provider-returned hostnames',
  'gateway negative tests proving transaction ingress, check_tx, and broadcast routes are unreachable',
  'same-height chain ID, genesis hash, header hash, and AppHash agreement from one primary and two distinct witnesses',
  'Owner-accepted trusted checkpoint refreshed at least daily and inside the separate 86400-second light-client trusting period',
  'cryptographic light-client verification of the next header and its AppHash',
  'complete CommitmentState at height H matching cryptographically verified next-header H+1 AppHash, or a source-locked inclusion proof',
  'later Owner-approved binding; no Gate 4, GREEN, or LIVE follows from this offline package'
]);

export function validateChainBinding(binding, { allowDraft = false } = {}) {
  assertExactKeys(binding, ['schemaVersion', 'documentClass', 'status', 'chain', 'gateways', 'transactionIngress', 'trust', 'authority', 'proof'], 'chain binding');
  if (binding.schemaVersion !== '1.0' || binding.documentClass !== 'SECTOR12_5_CHAIN_BINDING') throw new Error('chain binding identity mismatch');
  const allowedStatuses = allowDraft ? ['DRAFT_NOT_BOUND', 'MEASURED_NOT_BOUND'] : ['MEASURED_NOT_BOUND'];
  if (!allowedStatuses.includes(binding.status)) throw new Error('chain binding is not in an allowed non-live state');
  assertExactKeys(binding.chain, ['chainId', 'genesisSha256'], 'chain binding.chain');
  assertString(binding.chain.chainId, 'chainId', { max: 128 });
  assertLowerSha256(binding.chain.genesisSha256, 'genesisSha256');
  if (!Array.isArray(binding.gateways) || binding.gateways.length !== 3) throw new Error('exactly three gateways are required');
  const domains = [];
  const endpointUrls = new Set();
  let primaries = 0;
  let witnesses = 0;
  for (const [index, gateway] of binding.gateways.entries()) {
    assertExactKeys(gateway, ['domainId', 'role', 'baseUrl', 'public', 'readOnly', 'broadcastAllowed'], `gateway[${index}]`);
    domains.push(assertString(gateway.domainId, `gateway[${index}].domainId`, { max: 64 }));
    if (gateway.role === 'primary') primaries += 1;
    else if (gateway.role === 'witness') witnesses += 1;
    else throw new Error('gateway role must be primary or witness');
    assertHttpsUrl(gateway.baseUrl, `gateway[${index}].baseUrl`);
    const normalizedUrl = new URL(gateway.baseUrl).href;
    if (endpointUrls.has(normalizedUrl)) throw new Error('gateway endpoint URLs must be distinct after normalization');
    endpointUrls.add(normalizedUrl);
    if (gateway.public !== true || gateway.readOnly !== true || gateway.broadcastAllowed !== false) throw new Error('public gateways must be read-only and broadcast-disabled');
  }
  if (new Set(domains).size !== 3 || domains.sort().join(',') !== DOMAINS.join(',')) throw new Error('gateway domains must be exactly air, linode-chicago, local');
  if (primaries !== 1 || witnesses !== 2) throw new Error('one primary and exactly two witnesses are required');
  assertExactKeys(binding.transactionIngress, ['separateFromReadGateways', 'public', 'enabled'], 'transactionIngress');
  if (binding.transactionIngress.separateFromReadGateways !== true || binding.transactionIngress.public !== false || binding.transactionIngress.enabled !== false) throw new Error('transaction ingress must remain separate, non-public, and disabled');
  assertExactKeys(binding.trust, ['publicationRingTrustPeriodSeconds', 'lightClientTrustingPeriodSeconds', 'checkpointRefreshMaxSeconds', 'failClosedOnExpiry', 'failClosedOnDisagreement', 'failClosedOnFewerWitnesses'], 'trust');
  if (binding.trust.publicationRingTrustPeriodSeconds !== PUBLICATION_RING_TRUST_PERIOD_SECONDS || binding.trust.lightClientTrustingPeriodSeconds !== LIGHT_CLIENT_TRUSTING_PERIOD_SECONDS || binding.trust.checkpointRefreshMaxSeconds !== CHECKPOINT_REFRESH_MAX_SECONDS) throw new Error('trust timing mismatch');
  for (const key of ['failClosedOnExpiry', 'failClosedOnDisagreement', 'failClosedOnFewerWitnesses']) if (binding.trust[key] !== true) throw new Error(`${key} must be true`);
  assertExactKeys(binding.authority, ['administrativeIndependenceProved', 'geographicIndependenceProved', 'byzantineToleranceProved'], 'authority');
  for (const key of Object.keys(binding.authority)) if (binding.authority[key] !== false) throw new Error(`${key} is not proved by domain labels`);
  assertExactKeys(binding.proof, ['cryptographicLightClientVerificationPerformed', 'fullStateWitnessMatchedVerifiedAppHash', 'proofOpsUsed'], 'proof');
  for (const key of Object.keys(binding.proof)) if (binding.proof[key] !== false) throw new Error(`${key} cannot be asserted by a non-live binding`);
  return binding;
}

export function evaluateReadGatewayAgreement(binding, observations, { now = new Date() } = {}) {
  validateChainBinding(binding, { allowDraft: true });
  if (!Array.isArray(observations) || observations.length !== 3) throw new Error('exactly three gateway observations are required');
  const byDomain = new Map();
  for (const [index, observation] of observations.entries()) {
    assertExactKeys(observation, ['domainId', 'observedAtUtc', 'checkpointAtUtc', 'chainId', 'genesisSha256', 'height', 'headerHash', 'appHash'], `observation[${index}]`);
    const domain = assertString(observation.domainId, 'observation.domainId', { max: 64 });
    if (!DOMAINS.includes(domain) || byDomain.has(domain)) throw new Error('observations require three distinct configured domains');
    const observedAt = assertIsoUtc(observation.observedAtUtc, 'observedAtUtc');
    const checkpointAt = assertIsoUtc(observation.checkpointAtUtc, 'checkpointAtUtc');
    const nowMs = now.getTime();
    if (observedAt > nowMs || checkpointAt > observedAt) throw new Error('observation timestamps are invalid');
    if ((nowMs - checkpointAt) / 1000 >= PUBLICATION_RING_TRUST_PERIOD_SECONDS) throw new Error('trusted checkpoint expired');
    if ((nowMs - checkpointAt) / 1000 >= CHECKPOINT_REFRESH_MAX_SECONDS) throw new Error('trusted checkpoint refresh overdue');
    assertSafeInteger(observation.height, 'height', { min: 1 });
    assertLowerSha256(observation.genesisSha256, 'genesisSha256');
    assertLowerSha256(observation.headerHash, 'headerHash');
    assertLowerSha256(observation.appHash, 'appHash');
    if (observation.chainId !== binding.chain.chainId) throw new Error('observation chainId does not match binding');
    if (observation.genesisSha256 !== binding.chain.genesisSha256) throw new Error('observation genesisSha256 does not match binding');
    byDomain.set(domain, observation);
  }
  const canonical = byDomain.get('local');
  const fields = ['chainId', 'genesisSha256', 'height', 'headerHash', 'appHash'];
  for (const observation of byDomain.values()) {
    for (const field of fields) if (observation[field] !== canonical[field]) throw new Error(`gateway disagreement on ${field}`);
  }
  return {
    status: 'THREE_DOMAIN_HTTP_OBSERVATION_AGREEMENT_NOT_LIGHT_CLIENT_VERIFICATION',
    domains: DOMAINS,
    height: canonical.height,
    headerHash: canonical.headerHash,
    appHash: canonical.appHash,
    cryptographicLightClientVerificationPerformed: false,
    byzantineToleranceProved: false
  };
}
