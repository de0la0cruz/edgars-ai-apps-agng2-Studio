import { createHash } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import { access, lstat, readFile, readdir } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CHECKPOINT_REFRESH_MAX_SECONDS,
  LIGHT_CLIENT_TRUSTING_PERIOD_SECONDS,
  PUBLICATION_RING_TRUST_PERIOD_SECONDS,
  REMAINING_LIVE_PREDICATES,
  validateChainBinding
} from '../src/contract.mjs';

export const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const predecessorRoot = resolve(packageRoot, '../agng-sector12-5-air-aen-publication-ring-v1.4.0');
export const repositoryRoot = resolve(packageRoot, '../..');
export const expectedPredecessorManifestSha256 = '6ffd6b115b45c749d358d8412c695736b1537911ea1534491f2ae02d952c0ab1';
const expectedProviderTransport = Object.freeze({
  maxRequestsPerSecond: 8,
  maxInFlight: 1,
  transientHttpStatuses: [429, 502, 504],
  maxAttempts: 3,
  backoffMilliseconds: [125, 250]
});

export function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

export async function walkFiles(root, current = root) {
  const output = [];
  for (const entry of await readdir(current, { withFileTypes: true })) {
    const path = join(current, entry.name);
    if (entry.isSymbolicLink()) throw new Error(`symlink forbidden: ${relative(root, path)}`);
    if (entry.isDirectory()) output.push(...await walkFiles(root, path));
    else if (entry.isFile()) output.push(relative(root, path));
    else throw new Error(`non-regular file forbidden: ${relative(root, path)}`);
  }
  return output.sort();
}

export async function manifestLines(root = packageRoot) {
  const files = (await walkFiles(root)).filter((path) => path !== 'MANIFEST.sha256');
  return Promise.all(files.map(async (path) => `${sha256(await readFile(join(root, path)))}  ${path}`));
}

export async function verifyManifest(root = packageRoot) {
  const bytes = await readFile(join(root, 'MANIFEST.sha256'));
  const lines = bytes.toString('utf8').trimEnd().split('\n').filter(Boolean);
  const expected = await manifestLines(root);
  if (lines.length !== expected.length || lines.some((line, index) => line !== expected[index])) {
    throw new Error('MANIFEST.sha256 does not match current package bytes');
  }
  return { manifestSha256: sha256(bytes), entries: lines.length };
}

export async function verifyPredecessor() {
  const manifestBytes = await readFile(join(predecessorRoot, 'MANIFEST.sha256'));
  const digest = sha256(manifestBytes);
  if (digest !== expectedPredecessorManifestSha256) throw new Error('v1.4.0 MANIFEST.sha256 changed');
  const lines = manifestBytes.toString('utf8').trimEnd().split('\n').filter(Boolean);
  for (const line of lines) {
    const match = /^([0-9a-f]{64})  (.+)$/.exec(line);
    if (!match) throw new Error('v1.4.0 manifest syntax invalid');
    if (sha256(await readFile(join(predecessorRoot, match[2]))) !== match[1]) {
      throw new Error(`v1.4.0 predecessor drift: ${match[2]}`);
    }
  }
  return { manifestSha256: digest, entries: lines.length, byteIntact: true };
}

async function verifyNoNodeEffects() {
  for (const path of await walkFiles(packageRoot)) {
    if (!/^(src|scripts)\/.+\.mjs$/.test(path)) continue;
    if (path === 'scripts/package-lib.mjs') continue;
    const source = await readFile(join(packageRoot, path), 'utf8');
    const forbidden = [
      path === 'src/live-header-verifier.mjs'
        ? /node:(?:http|https|net|tls|dgram|worker_threads)/
        : /node:(?:child_process|http|https|net|tls|dgram|worker_threads)/,
      /\bfetch\s*\(/,
      /\beval\s*\(/,
      /\bnew\s+Function\s*\(/
    ];
    if (forbidden.some((pattern) => pattern.test(source))) throw new Error(`effectful Node primitive forbidden in ${path}`);
    if (path === 'src/live-header-verifier.mjs') {
      for (const required of ["from 'node:child_process'", 'execFile(', 'shell: false', 'new WeakMap()', "status: 'LIVE_HEADER_VERIFIER_SOURCE_PRESENT_NOT_EXECUTED'"]) {
        if (!source.includes(required)) throw new Error(`live-header process boundary missing: ${required}`);
      }
      if (/(?<!\.)\b(?:spawn|exec|fork)\s*\(/.test(source)) throw new Error('live-header adapter must use execFile only');
    }
  }
}

async function verifySourceLock(policy) {
  const sourceRoot = resolve(repositoryRoot, policy.runtimeSource.sourceReferenceRoot);
  const expected = {
    'source-lock.v5.json': policy.runtimeSource.sourceReferenceLockFileSha256,
    'consensus/application.go': policy.runtimeSource.consensusApplicationSha256,
    'app/application.go': policy.runtimeSource.applicationModelSha256,
    'app/tx_policy.go': policy.runtimeSource.transactionPolicySha256
  };
  for (const [path, digest] of Object.entries(expected)) {
    if (sha256(await readFile(join(sourceRoot, path))) !== digest) throw new Error(`source-locked runtime reference drift: ${path}`);
  }
  if (policy.runtimeSource.sourceReferenceIsNotLegacyAenNode !== true) throw new Error('legacy aen/node source reference forbidden');
  return { sourceRoot: policy.runtimeSource.sourceReferenceRoot, files: expected };
}

async function verifyGoPins() {
  const goMod = await readFile(join(packageRoot, 'go.mod'), 'utf8');
  for (const required of [
    'go 1.25.0',
    'toolchain go1.25.12',
    'github.com/cometbft/cometbft v1.0.1',
    'github.com/cometbft/cometbft-db v1.0.1'
  ]) {
    if (!goMod.includes(required)) throw new Error(`Go dependency pin missing: ${required}`);
  }
  const verifier = await readFile(join(packageRoot, 'internal/lightclient/verifier.go'), 'utf8');
  const preflight = await readFile(join(packageRoot, 'internal/lightclient/preflight.go'), 'utf8');
  const main = await readFile(join(packageRoot, 'cmd/agng-complete-light-client/main.go'), 'utf8');
  if (!verifier.includes('light.SequentialVerification()')) throw new Error('SequentialVerification not wired');
  if (!verifier.includes('TrustingPeriodSeconds) * time.Second')) throw new Error('bound light-client trusting period not wired');
  if (!verifier.includes('light.ConfirmationFunction(func(string) bool { return false })')) throw new Error('destructive reset confirmation is not denied');
  if (verifier.includes('client.Cleanup()')) throw new Error('destructive CometBFT Cleanup remains wired');
  if ([verifier, preflight, main].some((source) => source.includes('Prune(0)'))) throw new Error('destructive Prune(0) remains wired');
  if (!main.includes('defer handle.Close()')) throw new Error('trusted store handle close is not retained');
  for (const required of ['MeasureColdSequentialGap', 'COLD_SEQUENTIAL_GAP_EXCEEDS_PROCESS_BUDGET', 'MinimumPrimaryHTTPRequests', 'MinimumPacedMilliseconds']) {
    if (!preflight.includes(required) && !verifier.includes(required)) throw new Error(`cold-gap preflight marker missing: ${required}`);
  }
  const provider = await readFile(join(packageRoot, 'internal/lightclient/provider.go'), 'utf8');
  if (!provider.includes('ErrEvidenceBroadcastDisabled') || !provider.includes('ReportEvidence(context.Context, types.Evidence) error')) {
    throw new Error('read-only ReportEvidence guard missing');
  }
  for (const required of [
    'TransientHTTPStatusError',
    'provider.ErrNoResponse',
    'http.StatusTooManyRequests',
    'http.StatusBadGateway',
    'http.StatusGatewayTimeout',
    'ProviderDiagnostics() []ProviderDiagnostic',
    'make(chan struct{}, policy.MaxInFlight)'
  ]) {
    if (!provider.includes(required)) throw new Error(`paced provider transport marker missing: ${required}`);
  }
  const config = await readFile(join(packageRoot, 'internal/lightclient/config.go'), 'utf8');
  const result = await readFile(join(packageRoot, 'internal/lightclient/result.go'), 'utf8');
  for (const required of ['AdapterNonce', 'AdapterInputSHA256']) if (!config.includes(required) || !result.includes(required)) throw new Error(`adapter echo field missing: ${required}`);
  for (const required of ['DomainID', 'Role', 'COMPLETE_LIGHT_CLIENT_CRYPTOGRAPHICALLY_VERIFIED_EXECUTION']) if (!result.includes(required)) throw new Error(`strict result evidence missing: ${required}`);
  for (const required of ['ProviderMaxRequestsPerSecond = 8', 'ProviderMaxInFlight          = 1', 'ProviderMaxAttempts          = 3', 'ValidateProviderTransportPolicy']) {
    if (!config.includes(required)) throw new Error(`provider transport policy marker missing: ${required}`);
  }
  if (!result.includes('ProviderDiagnostics')) throw new Error('provider diagnostic result field missing');
  if (!verifier.includes('LIGHT_CLIENT_PROVIDER_TRANSIENT_EXHAUSTED') || !verifier.includes('providerRetryExhausted')) throw new Error('typed retry-exhaustion verifier boundary missing');
  return { go: '1.25.0', toolchain: 'go1.25.12', cometbft: 'v1.0.1', cometbftDb: 'v1.0.1' };
}

function verifyProviderTransport(value, label) {
  if (JSON.stringify(value) !== JSON.stringify(expectedProviderTransport)) {
    throw new Error(`${label} provider transport mismatch`);
  }
}

async function verifyLiveHeaderBinding() {
  const bindingPath = join(packageRoot, 'config/live-header-verifier.v1.json');
  const binding = JSON.parse(await readFile(bindingPath, 'utf8'));
  if (binding.schemaVersion !== '1.0' || binding.documentClass !== 'SECTOR12_5_LIVE_HEADER_VERIFIER_BINDING') throw new Error('live-header binding identity mismatch');
  if (binding.status !== 'SOURCE_SUCCESSOR_CANDIDATE_NOT_BOUND' || binding.enabled !== false || binding.packageVersion !== '1.5.0') throw new Error('live-header binding must remain a disabled source candidate');
  if (binding.predecessor.root !== '../agng-sector12-5-air-aen-publication-ring-v1.4.0' || binding.predecessor.manifestSha256 !== expectedPredecessorManifestSha256 || binding.predecessor.manifestEntries !== 43) throw new Error('live-header predecessor pin mismatch');
  if (binding.executable.path !== 'bin/agng-complete-light-client-darwin-arm64' || binding.executable.platform !== 'darwin-arm64' || !/^[0-9a-f]{64}$/.test(binding.executable.sha256)) throw new Error('live-header executable pin mismatch');
  const executablePath = join(packageRoot, binding.executable.path);
  const executableStat = await lstat(executablePath);
  if (!executableStat.isFile() || executableStat.isSymbolicLink()) throw new Error('live-header executable is not a regular package file');
  await access(executablePath, fsConstants.X_OK);
  if (sha256(await readFile(executablePath)) !== binding.executable.sha256) throw new Error('live-header executable digest drift');
  if (binding.policy.path !== 'config/light-client-policy.v1.json' || sha256(await readFile(join(packageRoot, binding.policy.path))) !== binding.policy.sha256) throw new Error('live-header policy digest drift');
  for (const [path, digest] of Object.entries(binding.sources)) {
    if (!/^[0-9a-f]{64}$/.test(digest) || sha256(await readFile(join(packageRoot, path))) !== digest) throw new Error(`live-header source digest drift: ${path}`);
  }
  if (!Object.hasOwn(binding.sources, 'src/live-header-verifier.mjs') || !Object.hasOwn(binding.sources, 'internal/lightclient/verifier.go')) throw new Error('live-header required source pins absent');
  if (binding.process.shell !== false || binding.process.stderrAllowed !== false || binding.process.minimalEnvironment !== true || binding.process.timeoutMs !== 15000 || binding.process.maxOutputBytes !== 1048576) throw new Error('live-header process bounds mismatch');
  if (binding.chain.chainId !== 'agng-aen-value-1' || binding.chain.genesisSha256 !== '0'.repeat(64)) throw new Error('static live-header chain must remain unbound');
  verifyProviderTransport(binding.providerTransport, 'live-header binding');
  if (binding.trust.trustingPeriodSeconds !== 86400 || binding.trust.primaryRequired !== 1 || binding.trust.witnessesRequired !== 2) throw new Error('live-header trust boundary mismatch');
  if (Object.values(binding.proof).some(Boolean)) throw new Error('live-header binding predeclares proof or live state');
  return {
    status: binding.status,
    enabled: binding.enabled,
    executableSha256: binding.executable.sha256,
    policySha256: binding.policy.sha256,
    predecessorManifestSha256: binding.predecessor.manifestSha256,
    sourcePins: Object.keys(binding.sources).length
  };
}

function verifyStaticLightClientPolicy(policy) {
  if (policy.schemaVersion !== '1.0' || policy.documentClass !== 'SECTOR12_5_COMPLETE_LIGHT_CLIENT_POLICY') throw new Error('light-client policy identity mismatch');
  if (policy.status !== 'SOURCE_SUCCESSOR_CANDIDATE_NOT_BOUND' || policy.enabled !== false) throw new Error('static light-client policy must remain disabled and unbound');
  if (policy.chain.chainId !== 'agng-aen-value-1' || policy.chain.genesisSha256 !== '0'.repeat(64)) throw new Error('static chain binding mismatch');
  const verification = policy.verification;
  if (verification.mode !== 'SEQUENTIAL' || verification.trustingPeriodSeconds !== LIGHT_CLIENT_TRUSTING_PERIOD_SECONDS || verification.primaryRequired !== 1 || verification.witnessesRequired !== 2) throw new Error('static verification policy mismatch');
  for (const key of ['failClosedOnExpiry', 'failClosedOnDisagreement', 'failClosedOnFewerWitnesses', 'denyDestructiveReset']) if (verification[key] !== true) throw new Error(`${key} must be true`);
  verifyProviderTransport(policy.providerTransport, 'light-client policy');
  const binding = {
    schemaVersion: '1.0',
    documentClass: 'SECTOR12_5_CHAIN_BINDING',
    status: 'DRAFT_NOT_BOUND',
    chain: policy.chain,
    gateways: policy.gateways,
    transactionIngress: policy.transactionIngress,
    trust: {
      publicationRingTrustPeriodSeconds: PUBLICATION_RING_TRUST_PERIOD_SECONDS,
      lightClientTrustingPeriodSeconds: LIGHT_CLIENT_TRUSTING_PERIOD_SECONDS,
      checkpointRefreshMaxSeconds: CHECKPOINT_REFRESH_MAX_SECONDS,
      failClosedOnExpiry: true,
      failClosedOnDisagreement: true,
      failClosedOnFewerWitnesses: true
    },
    authority: {
      administrativeIndependenceProved: false,
      geographicIndependenceProved: false,
      byzantineToleranceProved: false
    },
    proof: {
      cryptographicLightClientVerificationPerformed: false,
      fullStateWitnessMatchedVerifiedAppHash: false,
      proofOpsUsed: false
    }
  };
  validateChainBinding(binding, { allowDraft: true });
  if (!policy.store.private || !policy.store.namespaceByChainAndGenesis) throw new Error('static trusted store policy mismatch');
  if (Object.values(policy.proof).some(Boolean)) throw new Error('static policy predeclares proof or live state');
}

export async function verifyPackage() {
  const manifest = await verifyManifest();
  const predecessor = await verifyPredecessor();
  const policy = JSON.parse(await readFile(join(packageRoot, 'config/policy.v1.5.json'), 'utf8'));
  const lightClientPolicy = JSON.parse(await readFile(join(packageRoot, 'config/light-client-policy.v1.json'), 'utf8'));
  const binding = JSON.parse(await readFile(join(packageRoot, 'config/chain-binding.template.json'), 'utf8'));
  if (policy.documentClass !== 'SECTOR12_5_STORE_PERSISTENCE_COLD_GAP_PREFLIGHT_SUCCESSOR_POLICY' || policy.protocol !== 'AGNG-SECTOR12.5-AIR-AEN-PUBLICATION-RING/1.5.0') throw new Error('policy identity mismatch');
  if (policy.predecessor.manifestSha256 !== expectedPredecessorManifestSha256 || policy.predecessor.mustRemainByteIntact !== true) throw new Error('predecessor policy mismatch');
  if (policy.lightClient.trustingPeriodSeconds !== LIGHT_CLIENT_TRUSTING_PERIOD_SECONDS || policy.publicationRing.offlineCheckpointAgeSeconds !== PUBLICATION_RING_TRUST_PERIOD_SECONDS || !policy.publicationRing.constantIsNotLightClientTrustingPeriod) throw new Error('trust constants are not separated');
  verifyProviderTransport({
    maxRequestsPerSecond: policy.providerTransport.maxRequestsPerSecond,
    maxInFlight: policy.providerTransport.maxInFlight,
    transientHttpStatuses: policy.providerTransport.transientHttpStatuses,
    maxAttempts: policy.providerTransport.maxAttempts,
    backoffMilliseconds: policy.providerTransport.backoffMilliseconds
  }, 'package policy');
  if (policy.providerTransport.retryExhaustionClass !== 'LIGHT_CLIENT_PROVIDER_TRANSIENT_EXHAUSTED' || policy.providerTransport.cometProviderSentinel !== 'provider.ErrNoResponse' || policy.providerTransport.hardFailuresRemainHard !== true || policy.providerTransport.trustedStoreResetAllowed !== false) throw new Error('package provider transport proof boundary mismatch');
  const lifecycle = policy.trustedStoreLifecycle;
  if (lifecycle.storeHandleClosedOnExit !== true || lifecycle.clientCleanupAllowed !== false || lifecycle.pruneZeroAllowed !== false || lifecycle.verifiedBlocksPersistAcrossRuns !== true || lifecycle.coldSequentialGapPreflight !== true || lifecycle.coldSequentialGapTerminal !== 'COLD_SEQUENTIAL_GAP_EXCEEDS_PROCESS_BUDGET' || lifecycle.minimumPrimaryRequestsPerMissingHeight !== 2 || lifecycle.processBudgetMilliseconds?.minimum !== 100 || lifecycle.processBudgetMilliseconds?.maximum !== 60000 || lifecycle.timeoutAloneIsNotAFix !== true) throw new Error('trusted-store persistence or cold-gap preflight policy mismatch');
  if (policy.authority.packageMayMintPermit || policy.authority.packageMaySign || policy.authority.packageMayBroadcast || policy.authority.publicGatewayMayBroadcast || policy.authority.packageMayRestartValidator) throw new Error('authority boundary widened');
  if (!policy.privacy.commitmentDigestsOnly || policy.privacy.corpusBodyAllowed || policy.privacy.promptAllowed || policy.privacy.credentialAllowed || policy.privacy.principalIdentityAllowed || policy.privacy.arbitraryCommandAllowed) throw new Error('privacy boundary widened');
  validateChainBinding(binding, { allowDraft: true });
  verifyStaticLightClientPolicy(lightClientPolicy);
  const sourceLock = await verifySourceLock(policy);
  const goPins = await verifyGoPins();
  const liveHeaderVerifier = await verifyLiveHeaderBinding();
  if (policy.liveHeaderVerifier.packageBoundExecutableSha256 !== liveHeaderVerifier.executableSha256) throw new Error('package policy executable digest differs from live-header binding');
  await verifyNoNodeEffects();
  return {
    ok: true,
    state: 'SECTOR12_5_V1_5_STORE_PERSISTENCE_COLD_GAP_PREFLIGHT_SUCCESSOR_CANDIDATE_NOT_BOUND',
    manifestSha256: manifest.manifestSha256,
    manifestEntries: manifest.entries,
    predecessor,
    sourceLock,
    goPins,
    liveHeaderVerifier,
    verificationMode: 'SEQUENTIAL',
    lightClientTrustingPeriodSeconds: LIGHT_CLIENT_TRUSTING_PERIOD_SECONDS,
    publicationRingTrustPeriodSeconds: PUBLICATION_RING_TRUST_PERIOD_SECONDS,
    completeLightClient: false,
    liveHeaderCryptographicVerifierImplemented: true,
    liveHeaderCryptographicVerificationPerformed: false,
    liveProductInclusionProven: false,
    providerTransport: expectedProviderTransport,
    trustedStorePersistsAcrossRuns: true,
    destructiveCleanupAllowed: false,
    coldSequentialGapPreflight: true,
    coldSequentialGapTerminal: 'COLD_SEQUENTIAL_GAP_EXCEEDS_PROCESS_BUDGET',
    trustedStoreResetPerformed: false,
    effectsPerformed: false,
    liveBound: false,
    gate4Pass: false,
    green: false,
    live: false,
    remainingLivePredicates: REMAINING_LIVE_PREDICATES
  };
}
