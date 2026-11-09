import { createHash } from 'node:crypto';
import { lstat, readFile, readdir } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { REMAINING_LIVE_PREDICATES, validateChainBinding } from '../src/contract.mjs';

export const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const predecessorRoot = resolve(packageRoot, '../agng-sector12-5-air-aen-publication-ring-v1.0.0');
export const repositoryRoot = resolve(packageRoot, '../..');
export const expectedPredecessorManifestSha256 = '3c119007a0800e98fdf9956d786f1bd5d34151e270b642ab21c9c02f22942375';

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
  const manifestPath = join(root, 'MANIFEST.sha256');
  const bytes = await readFile(manifestPath);
  const lines = bytes.toString('utf8').trimEnd().split('\n').filter(Boolean);
  const expected = await manifestLines(root);
  if (lines.length !== expected.length || lines.some((line, index) => line !== expected[index])) throw new Error('MANIFEST.sha256 does not match current package bytes');
  return { manifestSha256: sha256(bytes), entries: lines.length };
}

export async function verifyPredecessor() {
  const manifestBytes = await readFile(join(predecessorRoot, 'MANIFEST.sha256'));
  const digest = sha256(manifestBytes);
  if (digest !== expectedPredecessorManifestSha256) throw new Error('v1.0.0 MANIFEST.sha256 changed');
  const lines = manifestBytes.toString('utf8').trimEnd().split('\n').filter(Boolean);
  for (const line of lines) {
    const match = /^([0-9a-f]{64})  (.+)$/.exec(line);
    if (!match) throw new Error('v1.0.0 manifest syntax invalid');
    const path = join(predecessorRoot, match[2]);
    if (sha256(await readFile(path)) !== match[1]) throw new Error(`v1.0.0 predecessor drift: ${match[2]}`);
  }
  return { manifestSha256: digest, entries: lines.length, byteIntact: true };
}

async function verifyNoEffects() {
  for (const path of await walkFiles(packageRoot)) {
    if (!/^(src|scripts)\/.+\.mjs$/.test(path)) continue;
    const text = await readFile(join(packageRoot, path), 'utf8');
    const forbidden = [
      /node:(?:child_process|http|https|net|tls|dgram|worker_threads)/,
      /\bfetch\s*\(/,
      /\beval\s*\(/,
      /\bnew\s+Function\s*\(/
    ];
    if (forbidden.some((pattern) => pattern.test(text))) throw new Error(`effectful primitive forbidden in ${path}`);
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

export async function verifyPackage() {
  const manifest = await verifyManifest();
  const predecessor = await verifyPredecessor();
  const policy = JSON.parse(await readFile(join(packageRoot, 'config/policy.v1.1.json'), 'utf8'));
  const binding = JSON.parse(await readFile(join(packageRoot, 'config/chain-binding.template.json'), 'utf8'));
  if (policy.protocol !== 'AGNG-SECTOR12.5-AIR-AEN-PUBLICATION-RING/1.1.0') throw new Error('policy protocol mismatch');
  if (policy.predecessor.manifestSha256 !== expectedPredecessorManifestSha256 || policy.predecessor.mustRemainByteIntact !== true) throw new Error('predecessor policy mismatch');
  if (policy.authority.packageMayMintPermit || policy.authority.packageMaySign || policy.authority.packageMayBroadcast || policy.authority.publicGatewayMayBroadcast) throw new Error('authority boundary widened');
  if (!policy.privacy.commitmentDigestsOnly || policy.privacy.corpusBodyAllowed || policy.privacy.promptAllowed || policy.privacy.credentialAllowed || policy.privacy.principalIdentityAllowed || policy.privacy.arbitraryCommandAllowed) throw new Error('privacy boundary widened');
  validateChainBinding(binding, { allowDraft: true });
  const sourceLock = await verifySourceLock(policy);
  await verifyNoEffects();
  return {
    ok: true,
    state: 'SECTOR12_5_V1_1_PACKAGE_VERIFIED_OFFLINE_CANDIDATE_NOT_BOUND',
    manifestSha256: manifest.manifestSha256,
    manifestEntries: manifest.entries,
    predecessor,
    sourceLock,
    effectsPerformed: false,
    liveBound: false,
    gate4Pass: false,
    green: false,
    remainingLivePredicates: REMAINING_LIVE_PREDICATES
  };
}
