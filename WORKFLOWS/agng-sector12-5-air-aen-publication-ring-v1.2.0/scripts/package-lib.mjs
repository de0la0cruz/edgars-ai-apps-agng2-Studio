import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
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
export const predecessorRoot = resolve(packageRoot, '../agng-sector12-5-air-aen-publication-ring-v1.1.0');
export const repositoryRoot = resolve(packageRoot, '../..');
export const expectedPredecessorManifestSha256 = '342304cced4e271bec27bb666e7337a1898886567f23590cc029a91117d851bf';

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
  if (digest !== expectedPredecessorManifestSha256) throw new Error('v1.1.0 MANIFEST.sha256 changed');
  const lines = manifestBytes.toString('utf8').trimEnd().split('\n').filter(Boolean);
  for (const line of lines) {
    const match = /^([0-9a-f]{64})  (.+)$/.exec(line);
    if (!match) throw new Error('v1.1.0 manifest syntax invalid');
    if (sha256(await readFile(join(predecessorRoot, match[2]))) !== match[1]) {
      throw new Error(`v1.1.0 predecessor drift: ${match[2]}`);
    }
  }
  return { manifestSha256: digest, entries: lines.length, byteIntact: true };
}

async function verifyNoNodeEffects() {
  for (const path of await walkFiles(packageRoot)) {
    if (!/^(src|scripts)\/.+\.mjs$/.test(path)) continue;
    const source = await readFile(join(packageRoot, path), 'utf8');
    const forbidden = [
      /node:(?:child_process|http|https|net|tls|dgram|worker_threads)/,
      /\bfetch\s*\(/,
      /\beval\s*\(/,
      /\bnew\s+Function\s*\(/
    ];
    if (forbidden.some((pattern) => pattern.test(source))) throw new Error(`effectful Node primitive forbidden in ${path}`);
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
  if (!verifier.includes('light.SequentialVerification()')) throw new Error('SequentialVerification not wired');
  if (!verifier.includes('TrustingPeriodSeconds) * time.Second')) throw new Error('bound light-client trusting period not wired');
  if (!verifier.includes('light.ConfirmationFunction(func(string) bool { return false })')) throw new Error('destructive reset confirmation is not denied');
  const provider = await readFile(join(packageRoot, 'internal/lightclient/provider.go'), 'utf8');
  if (!provider.includes('ErrEvidenceBroadcastDisabled') || !provider.includes('ReportEvidence(context.Context, types.Evidence) error')) {
    throw new Error('read-only ReportEvidence guard missing');
  }
  return { go: '1.25.0', toolchain: 'go1.25.12', cometbft: 'v1.0.1', cometbftDb: 'v1.0.1' };
}

function verifyStaticLightClientPolicy(policy) {
  if (policy.schemaVersion !== '1.0' || policy.documentClass !== 'SECTOR12_5_COMPLETE_LIGHT_CLIENT_POLICY') throw new Error('light-client policy identity mismatch');
  if (policy.status !== 'SOURCE_SUCCESSOR_CANDIDATE_NOT_BOUND' || policy.enabled !== false) throw new Error('static light-client policy must remain disabled and unbound');
  if (policy.chain.chainId !== 'agng-aen-value-1' || policy.chain.genesisSha256 !== '0'.repeat(64)) throw new Error('static chain binding mismatch');
  const verification = policy.verification;
  if (verification.mode !== 'SEQUENTIAL' || verification.trustingPeriodSeconds !== LIGHT_CLIENT_TRUSTING_PERIOD_SECONDS || verification.primaryRequired !== 1 || verification.witnessesRequired !== 2) throw new Error('static verification policy mismatch');
  for (const key of ['failClosedOnExpiry', 'failClosedOnDisagreement', 'failClosedOnFewerWitnesses', 'denyDestructiveReset']) if (verification[key] !== true) throw new Error(`${key} must be true`);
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
  const policy = JSON.parse(await readFile(join(packageRoot, 'config/policy.v1.2.json'), 'utf8'));
  const lightClientPolicy = JSON.parse(await readFile(join(packageRoot, 'config/light-client-policy.v1.json'), 'utf8'));
  const binding = JSON.parse(await readFile(join(packageRoot, 'config/chain-binding.template.json'), 'utf8'));
  if (policy.protocol !== 'AGNG-SECTOR12.5-AIR-AEN-PUBLICATION-RING/1.2.0') throw new Error('policy protocol mismatch');
  if (policy.predecessor.manifestSha256 !== expectedPredecessorManifestSha256 || policy.predecessor.mustRemainByteIntact !== true) throw new Error('predecessor policy mismatch');
  if (policy.lightClient.trustingPeriodSeconds !== LIGHT_CLIENT_TRUSTING_PERIOD_SECONDS || policy.publicationRing.offlineCheckpointAgeSeconds !== PUBLICATION_RING_TRUST_PERIOD_SECONDS || !policy.publicationRing.constantIsNotLightClientTrustingPeriod) throw new Error('trust constants are not separated');
  if (policy.authority.packageMayMintPermit || policy.authority.packageMaySign || policy.authority.packageMayBroadcast || policy.authority.publicGatewayMayBroadcast || policy.authority.packageMayRestartValidator) throw new Error('authority boundary widened');
  if (!policy.privacy.commitmentDigestsOnly || policy.privacy.corpusBodyAllowed || policy.privacy.promptAllowed || policy.privacy.credentialAllowed || policy.privacy.principalIdentityAllowed || policy.privacy.arbitraryCommandAllowed) throw new Error('privacy boundary widened');
  validateChainBinding(binding, { allowDraft: true });
  verifyStaticLightClientPolicy(lightClientPolicy);
  const sourceLock = await verifySourceLock(policy);
  const goPins = await verifyGoPins();
  await verifyNoNodeEffects();
  return {
    ok: true,
    state: 'SECTOR12_5_V1_2_COMPLETE_LIGHT_CLIENT_SOURCE_SUCCESSOR_CANDIDATE_NOT_BOUND',
    manifestSha256: manifest.manifestSha256,
    manifestEntries: manifest.entries,
    predecessor,
    sourceLock,
    goPins,
    verificationMode: 'SEQUENTIAL',
    lightClientTrustingPeriodSeconds: LIGHT_CLIENT_TRUSTING_PERIOD_SECONDS,
    publicationRingTrustPeriodSeconds: PUBLICATION_RING_TRUST_PERIOD_SECONDS,
    completeLightClient: false,
    effectsPerformed: false,
    liveBound: false,
    gate4Pass: false,
    green: false,
    live: false,
    remainingLivePredicates: REMAINING_LIVE_PREDICATES
  };
}
