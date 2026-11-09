import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmod, cp, mkdir, mkdtemp, readFile, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { canonicalStateWitness } from '../src/native-product-transaction.mjs';

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const hex = (character) => character.repeat(64);
const gateways = [
  { domainId: 'local', role: 'primary', baseUrl: 'https://local.example/rpc', public: true, readOnly: true, broadcastAllowed: false },
  { domainId: 'air', role: 'witness', baseUrl: 'https://air.example/rpc', public: true, readOnly: true, broadcastAllowed: false },
  { domainId: 'linode-chicago', role: 'witness', baseUrl: 'https://linode.example/rpc', public: true, readOnly: true, broadcastAllowed: false }
];
const chain = { chainId: 'agng-aen-value-1', genesisSha256: hex('a') };
const commitment = { schemaVersion: 'agng-aen-product-commitment-v1', releaseId: 'constructor', candidateSha256: hex('b'), provenanceSha256: hex('c') };
const state = { schemaVersion: 'agng-aen-product-state-v1', height: 1, commitments: { constructor: commitment } };
const appHash = canonicalStateWitness(state).appHash;

function request({ acceptedAtUtc = new Date(Date.now() - 1000).toISOString(), requestGateways = gateways } = {}) {
  return {
    schemaVersion: '1.0',
    documentClass: 'SECTOR12_5_LIVE_HEADER_VERIFICATION_REQUEST',
    chain,
    checkpoint: { height: 1, blockHash: hex('d'), acceptedAtUtc, ownerAcceptanceReceiptSha256: hex('e') },
    targetHeight: 2,
    expectedStateHeight: 1,
    gateways: requestGateways
  };
}

function fakeVerifierSource(mode) {
  return `#!${process.execPath}
import { readFile } from 'node:fs/promises';
const mode = ${JSON.stringify(mode)};
if (mode === 'timeout') await new Promise((resolve) => setTimeout(resolve, 5000));
if (mode === 'stderr') process.stderr.write('unexpected stderr');
if (mode === 'nonzero') process.exit(7);
const request = JSON.parse(await readFile(process.argv[4], 'utf8'));
const evidence = (domainId, role) => ({ domainId, role, height: request.targetHeight, blockHash: '${hex('1')}', appHash: '${appHash}', validatorsHash: '${hex('2')}', nextValidatorsHash: '${hex('3')}' });
const result = {
  schemaVersion: '1.0', documentClass: 'SECTOR12_5_COMPLETE_LIGHT_CLIENT_RESULT',
  status: 'COMPLETE_LIGHT_CLIENT_CRYPTOGRAPHICALLY_VERIFIED_EXECUTION',
  adapterNonce: mode === 'nonce-mismatch' ? '${hex('f')}' : request.adapterNonce,
  adapterInputSha256: request.adapterInputSha256,
  chain: mode === 'wrong-chain' ? { ...request.chain, chainId: 'wrong-chain' } : request.chain,
  checkpoint: request.checkpoint, targetHeight: request.targetHeight,
  completeLightClient: true, productInclusionProven: false, gate4Pass: false, green: false, live: false,
  trustingPeriodSeconds: 86400, policySha256: request.policySha256,
  witnessResponseCount: mode === 'fewer-witnesses' ? 1 : 2, trustedHeight: request.checkpoint.height,
  target: evidence('local', 'primary'),
  witnesses: mode === 'fewer-witnesses' ? [evidence('air', 'witness')] : [evidence('air', 'witness'), evidence('linode-chicago', 'witness')],
  providerDiagnostics: [],
  errorCode: null
};
if (mode === 'witness-disagreement') result.witnesses[1].appHash = '${hex('9')}';
if (mode === 'extra-key') result.claimedPass = true;
if (mode === 'oversize') result.padding = 'x'.repeat(20000);
if (mode === 'malformed-json') {
  process.stdout.write('{');
} else if (mode === 'duplicate-json') {
  const text = JSON.stringify(result).replace('"green":false', '"green":false,"green":false');
  process.stdout.write(text);
} else {
  process.stdout.write(JSON.stringify(result));
}
`;
}

async function fixture(mode = 'success', { executableSymlink = false } = {}) {
  const parent = await mkdtemp(join(tmpdir(), 'agng-w4-fixture-'));
  const root = join(parent, 'agng-sector12-5-air-aen-publication-ring-v1.5.0');
  const predecessor = join(parent, 'agng-sector12-5-air-aen-publication-ring-v1.4.0');
  for (const path of ['src', 'config', 'bin', 'internal/lightclient']) await mkdir(join(root, path), { recursive: true });
  await mkdir(predecessor, { recursive: true });
  const predecessorBody = Buffer.from('immutable predecessor\n');
  await writeFile(join(predecessor, 'README.md'), predecessorBody);
  const predecessorManifest = Buffer.from(`${sha256(predecessorBody)}  README.md\n`);
  await writeFile(join(predecessor, 'MANIFEST.sha256'), predecessorManifest);
  await cp(new URL('../src/security.mjs', import.meta.url), join(root, 'src/security.mjs'));
  await cp(new URL('../src/live-header-verifier.mjs', import.meta.url), join(root, 'src/live-header-verifier.mjs'));
  await cp(new URL('../src/native-product-transaction.mjs', import.meta.url), join(root, 'src/native-product-transaction.mjs'));
  await writeFile(join(root, 'internal/lightclient/verifier.go'), 'package lightclient\n// fixture source lock\n');
  const executableTarget = join(root, 'bin/fake-verifier.mjs');
  await writeFile(executableTarget, fakeVerifierSource(mode), { mode: 0o755 });
  await chmod(executableTarget, 0o755);
  let executablePath = 'bin/fake-verifier.mjs';
  if (executableSymlink) {
    executablePath = 'bin/verifier-link';
    await symlink(executableTarget, join(root, executablePath));
  }
  const policy = {
    schemaVersion: '1.0', documentClass: 'SECTOR12_5_COMPLETE_LIGHT_CLIENT_POLICY', status: 'OWNER_BOUND_COMPLETE_LIGHT_CLIENT_POLICY', enabled: true,
    chain,
    verification: { mode: 'SEQUENTIAL', trustingPeriodSeconds: 86400, maxClockDriftSeconds: 10, primaryRequired: 1, witnessesRequired: 2, failClosedOnExpiry: true, failClosedOnDisagreement: true, failClosedOnFewerWitnesses: true, denyDestructiveReset: true },
    providerTransport: { maxRequestsPerSecond: 8, maxInFlight: 1, transientHttpStatuses: [429, 502, 504], maxAttempts: 3, backoffMilliseconds: [125, 250] },
    gateways,
    transactionIngress: { separateFromReadGateways: true, public: false, enabled: false },
    store: { private: true, namespaceByChainAndGenesis: true },
    proof: { completeLightClient: false, productInclusionProven: false, gate4Pass: false, green: false, live: false }
  };
  const policyBytes = Buffer.from(`${JSON.stringify(policy, null, 2)}\n`);
  await writeFile(join(root, 'config/light-client-policy.v1.json'), policyBytes);
  const sourcePaths = ['src/live-header-verifier.mjs', 'src/security.mjs', 'src/native-product-transaction.mjs', 'internal/lightclient/verifier.go'];
  const sources = Object.create(null);
  for (const path of sourcePaths) sources[path] = sha256(await readFile(join(root, path)));
  const binding = {
    schemaVersion: '1.0', documentClass: 'SECTOR12_5_LIVE_HEADER_VERIFIER_BINDING', status: 'OWNER_BOUND_LIVE_HEADER_VERIFIER', enabled: true, packageVersion: '1.5.0',
    predecessor: { root: '../agng-sector12-5-air-aen-publication-ring-v1.4.0', manifestSha256: sha256(predecessorManifest), manifestEntries: 1 },
    executable: { path: executablePath, sha256: sha256(await readFile(executableTarget)), platform: `${process.platform}-${process.arch}`, regularFileRequired: true, executableRequired: true, symlinkForbidden: true },
    policy: { path: 'config/light-client-policy.v1.json', sha256: sha256(policyBytes) },
    sources,
    process: { timeoutMs: mode === 'timeout' ? 100 : 5000, maxOutputBytes: 4096, stderrAllowed: false, shell: false, minimalEnvironment: true, storeRoot: join(parent, 'store') },
    chain, gateways, providerTransport: policy.providerTransport,
    trust: { trustingPeriodSeconds: 86400, primaryRequired: 1, witnessesRequired: 2 },
    proof: { completeLightClient: false, cryptographicHeaderVerificationPerformed: false, productInclusionProven: false, gate4Pass: false, green: false, live: false }
  };
  await writeFile(join(root, 'config/live-header-verifier.v1.json'), `${JSON.stringify(binding, null, 2)}\n`);
  const native = await import(`${pathToFileURL(join(root, 'src/native-product-transaction.mjs')).href}?fixture=${Date.now()}-${Math.random()}`);
  return { parent, root, native, executableTarget };
}

test('static capability report is source presence, not execution or proof', async () => {
  const { requireLiveHeaderVerifier } = await import('../src/live-header-verifier.mjs');
  const report = requireLiveHeaderVerifier();
  assert.equal(report.status, 'LIVE_HEADER_VERIFIER_SOURCE_PRESENT_NOT_EXECUTED');
  assert.equal(report.completeLightClient, false);
  assert.equal(report.productInclusionProven, false);
});

test('production candidate refuses execution while its binding is unbound', async () => {
  const { executeLiveHeaderVerifier } = await import('../src/live-header-verifier.mjs');
  await assert.rejects(executeLiveHeaderVerifier(request()), /NOT_OWNER_BOUND/);
});

test('executed pinned verifier mints an ephemeral capability and full-state H binds verified H+1', async () => {
  const candidate = await fixture('success');
  const executed = await candidate.native.executeLiveHeaderVerifier(request());
  assert.equal(executed.evidence.cryptographicHeaderVerificationPerformed, true);
  assert.equal(executed.evidence.productInclusionProven, false);
  assert.equal(executed.evidence.gate4Pass, false);
  const proved = candidate.native.compareFullStateWitnessToVerifiedHeader({ commitmentState: state, expectedCommitment: commitment, verifiedHeaderCapability: executed.capability });
  assert.equal(proved.cryptographicHeaderVerificationPerformed, true);
  assert.equal(proved.cryptographicInclusionProved, true);
  assert.equal(proved.gate4Pass, false);
  assert.throws(() => candidate.native.compareFullStateWitnessToVerifiedHeader({ commitmentState: state, expectedCommitment: commitment, verifiedHeaderCapability: JSON.parse('{}') }), /CAPABILITY_REQUIRED/);
  assert.throws(() => candidate.native.compareFullStateWitnessToVerifiedHeader({ commitmentState: { ...state, height: 2 }, expectedCommitment: commitment, verifiedHeaderCapability: executed.capability }), /H\+1/);
});

test('caller proof booleans, wrong H relation, and duplicate normalized gateways are rejected before execution', async () => {
  const candidate = await fixture('success');
  await assert.rejects(candidate.native.executeLiveHeaderVerifier({ ...request(), cryptographicallyVerified: true }), /exactly/);
  await assert.rejects(candidate.native.executeLiveHeaderVerifier({ ...request(), expectedStateHeight: 2 }), /H\+1/);
  const duplicates = gateways.map((value) => ({ ...value }));
  duplicates[1].baseUrl = 'https://LOCAL.example:443/rpc/';
  await assert.rejects(candidate.native.executeLiveHeaderVerifier(request({ requestGateways: duplicates })), /distinct/);
});

test('checkpoint expiry is fail-closed at and beyond the 86400-second boundary', async () => {
  const candidate = await fixture('success');
  await assert.rejects(candidate.native.executeLiveHeaderVerifier(request({ acceptedAtUtc: new Date(Date.now() - 86401 * 1000).toISOString() })), /expired/);
  await assert.doesNotReject(candidate.native.executeLiveHeaderVerifier(request({ acceptedAtUtc: new Date(Date.now() - 86399 * 1000).toISOString() })));
});

for (const [mode, pattern] of [
  ['nonce-mismatch', /nonce or input digest mismatch/],
  ['wrong-chain', /chain mismatch/],
  ['fewer-witnesses', /policy or witness count mismatch/],
  ['witness-disagreement', /witness disagreement/],
  ['extra-key', /exactly/],
  ['malformed-json', /JSON/],
  ['duplicate-json', /duplicate keys/],
  ['stderr', /STDERR_FORBIDDEN/],
  ['nonzero', /PROCESS_FAILED/],
  ['timeout', /TIMEOUT_OR_SIGNAL/],
  ['oversize', /PROCESS_FAILED|OUTPUT_LIMIT/]
]) {
  test(`child process mode ${mode} mints no capability`, async () => {
    const candidate = await fixture(mode);
    await assert.rejects(candidate.native.executeLiveHeaderVerifier(request()), pattern);
  });
}

test('executable digest drift and package-escape symlink fail before execution', async () => {
  const drift = await fixture('success');
  await writeFile(drift.executableTarget, `${fakeVerifierSource('success')}\n// drift\n`, { mode: 0o755 });
  await assert.rejects(drift.native.executeLiveHeaderVerifier(request()), /digest mismatch/);
  const linked = await fixture('success', { executableSymlink: true });
  await assert.rejects(linked.native.executeLiveHeaderVerifier(request()), /regular non-symlink/);
});

test('policy, source, and predecessor-manifest drift each fail before execution', async () => {
  const policyDrift = await fixture('success');
  await writeFile(join(policyDrift.root, 'config/light-client-policy.v1.json'), '{}\n');
  await assert.rejects(policyDrift.native.executeLiveHeaderVerifier(request()), /digest mismatch/);

  const sourceDrift = await fixture('success');
  await writeFile(join(sourceDrift.root, 'internal/lightclient/verifier.go'), 'package lightclient\n// drift\n');
  await assert.rejects(sourceDrift.native.executeLiveHeaderVerifier(request()), /digest mismatch/);

  const predecessorDrift = await fixture('success');
  await writeFile(join(dirname(predecessorDrift.root), 'agng-sector12-5-air-aen-publication-ring-v1.4.0/README.md'), 'drift\n');
  await assert.rejects(predecessorDrift.native.executeLiveHeaderVerifier(request()), /digest mismatch/);
});
