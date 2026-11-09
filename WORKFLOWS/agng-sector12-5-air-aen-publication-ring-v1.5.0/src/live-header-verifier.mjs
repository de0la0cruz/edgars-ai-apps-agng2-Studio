import { createHash, randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { constants as fsConstants } from 'node:fs';
import { access, lstat, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assertExactKeys,
  assertIsoUtc,
  assertLowerSha256,
  assertPlainObject,
  assertSafeInteger,
  assertString,
  parseStrictJson
} from './security.mjs';

const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const BINDING_PATH = join(PACKAGE_ROOT, 'config/live-header-verifier.v1.json');
const LOWER_SHA256 = /^[0-9a-f]{64}$/;
const DOMAINS = Object.freeze(['air', 'linode-chicago', 'local']);
const TRUSTING_PERIOD_SECONDS = 86400;
const PROVIDER_TRANSPORT_POLICY = Object.freeze({
  maxRequestsPerSecond: 8,
  maxInFlight: 1,
  transientHttpStatuses: Object.freeze([429, 502, 504]),
  maxAttempts: 3,
  backoffMilliseconds: Object.freeze([125, 250])
});
const capabilityRecords = new WeakMap();

class VerifiedHeaderCapability {
  #opaque = true;
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function inside(root, candidate) {
  const rel = relative(root, candidate);
  return rel !== '' && !rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel);
}

function normalizeRelativePath(value, label) {
  const input = assertString(value, label, { max: 512 });
  if (isAbsolute(input) || input.includes('\0')) throw new Error(`${label} must be a relative path`);
  const normalized = input.split('\\').join('/');
  if (normalized === '.' || normalized.startsWith('../') || normalized.includes('/../')) throw new Error(`${label} escapes its package`);
  return normalized;
}

async function readPinnedRegular(root, relativePath, expectedSha256, { executable = false } = {}) {
  const safePath = normalizeRelativePath(relativePath, 'pinned path');
  const candidate = resolve(root, safePath);
  if (!inside(root, candidate)) throw new Error(`pinned path escapes package: ${safePath}`);
  const stat = await lstat(candidate);
  if (stat.isSymbolicLink() || !stat.isFile()) throw new Error(`pinned path must be a regular non-symlink file: ${safePath}`);
  const canonicalRoot = await realpath(root);
  const canonicalCandidate = await realpath(candidate);
  if (!inside(canonicalRoot, canonicalCandidate)) throw new Error(`pinned path realpath escapes package: ${safePath}`);
  if (executable) await access(candidate, fsConstants.X_OK);
  const bytes = await readFile(candidate);
  if (sha256(bytes) !== assertLowerSha256(expectedSha256, `${safePath} sha256`)) throw new Error(`pinned digest mismatch: ${safePath}`);
  return { path: candidate, bytes, sha256: expectedSha256 };
}

function manifestEntries(bytes) {
  const lines = bytes.toString('utf8').trimEnd().split('\n').filter(Boolean);
  const seen = new Set();
  return lines.map((line) => {
    const match = /^([0-9a-f]{64})  ([^\n]+)$/.exec(line);
    if (!match) throw new Error('predecessor manifest syntax invalid');
    const path = normalizeRelativePath(match[2], 'predecessor manifest path');
    if (path === 'MANIFEST.sha256' || seen.has(path)) throw new Error('predecessor manifest duplicate or recursive entry');
    seen.add(path);
    return { sha256: match[1], path };
  });
}

async function verifyPredecessor(packageRoot, predecessor) {
  assertExactKeys(predecessor, ['root', 'manifestSha256', 'manifestEntries'], 'binding.predecessor');
  const root = resolve(packageRoot, assertString(predecessor.root, 'binding.predecessor.root', { max: 512 }));
  const parent = resolve(packageRoot, '..');
  if (!inside(parent, root)) throw new Error('predecessor root must be a sibling package');
  const rootStat = await lstat(root);
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) throw new Error('predecessor root must be a non-symlink directory');
  const manifest = await readPinnedRegular(root, 'MANIFEST.sha256', predecessor.manifestSha256);
  const entries = manifestEntries(manifest.bytes);
  if (entries.length !== assertSafeInteger(predecessor.manifestEntries, 'binding.predecessor.manifestEntries', { min: 1 })) {
    throw new Error('predecessor manifest entry count mismatch');
  }
  for (const entry of entries) await readPinnedRegular(root, entry.path, entry.sha256);
  return { manifestSha256: predecessor.manifestSha256, manifestEntries: entries.length };
}

function validateGatewayArray(gateways, label) {
  if (!Array.isArray(gateways) || gateways.length !== 3) throw new Error(`${label} requires exactly three gateways`);
  const domains = new Set();
  const urls = new Set();
  let primary = 0;
  let witnesses = 0;
  return gateways.map((gateway, index) => {
    assertExactKeys(gateway, ['domainId', 'role', 'baseUrl', 'public', 'readOnly', 'broadcastAllowed'], `${label}[${index}]`);
    const domainId = assertString(gateway.domainId, `${label}[${index}].domainId`, { max: 64 });
    if (!DOMAINS.includes(domainId) || domains.has(domainId)) throw new Error(`${label} domains must be exactly local, air, and linode-chicago`);
    domains.add(domainId);
    if (gateway.role === 'primary') primary += 1;
    else if (gateway.role === 'witness') witnesses += 1;
    else throw new Error(`${label}[${index}].role invalid`);
    const parsed = new URL(assertString(gateway.baseUrl, `${label}[${index}].baseUrl`, { max: 2048 }));
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.search || parsed.hash) throw new Error(`${label} endpoints must be credential-free HTTPS URLs`);
    if (parsed.port === '443') parsed.port = '';
    parsed.hostname = parsed.hostname.toLowerCase();
    const normalized = parsed.href.replace(/\/$/, '');
    if (urls.has(normalized)) throw new Error(`${label} endpoints must be distinct after normalization`);
    urls.add(normalized);
    if (gateway.public !== true || gateway.readOnly !== true || gateway.broadcastAllowed !== false) throw new Error(`${label} gateways must be public read-only and broadcast-disabled`);
    return { domainId, role: gateway.role, baseUrl: gateway.baseUrl, public: true, readOnly: true, broadcastAllowed: false };
  }).map((value, index, values) => {
    if (index === values.length - 1 && (primary !== 1 || witnesses !== 2 || domains.size !== 3)) throw new Error(`${label} requires one primary and exactly two witnesses`);
    return value;
  });
}

function normalizeChain(chain, label) {
  assertExactKeys(chain, ['chainId', 'genesisSha256'], label);
  return {
    chainId: assertString(chain.chainId, `${label}.chainId`, { max: 128 }),
    genesisSha256: assertLowerSha256(chain.genesisSha256, `${label}.genesisSha256`)
  };
}

function normalizeCheckpoint(checkpoint) {
  assertExactKeys(checkpoint, ['height', 'blockHash', 'acceptedAtUtc', 'ownerAcceptanceReceiptSha256'], 'request.checkpoint');
  assertIsoUtc(checkpoint.acceptedAtUtc, 'request.checkpoint.acceptedAtUtc');
  return {
    height: assertSafeInteger(checkpoint.height, 'request.checkpoint.height', { min: 1 }),
    blockHash: assertLowerSha256(checkpoint.blockHash, 'request.checkpoint.blockHash'),
    acceptedAtUtc: checkpoint.acceptedAtUtc,
    ownerAcceptanceReceiptSha256: assertLowerSha256(checkpoint.ownerAcceptanceReceiptSha256, 'request.checkpoint.ownerAcceptanceReceiptSha256')
  };
}

function normalizeProviderTransport(value, label) {
  assertExactKeys(value, ['maxRequestsPerSecond', 'maxInFlight', 'transientHttpStatuses', 'maxAttempts', 'backoffMilliseconds'], label);
  const normalized = {
    maxRequestsPerSecond: assertSafeInteger(value.maxRequestsPerSecond, `${label}.maxRequestsPerSecond`, { min: 1, max: 8 }),
    maxInFlight: assertSafeInteger(value.maxInFlight, `${label}.maxInFlight`, { min: 1, max: 1 }),
    transientHttpStatuses: value.transientHttpStatuses,
    maxAttempts: assertSafeInteger(value.maxAttempts, `${label}.maxAttempts`, { min: 1, max: 3 }),
    backoffMilliseconds: value.backoffMilliseconds
  };
  if (!Array.isArray(normalized.transientHttpStatuses) || normalized.transientHttpStatuses.join(',') !== PROVIDER_TRANSPORT_POLICY.transientHttpStatuses.join(',')) throw new Error(`${label}.transientHttpStatuses mismatch`);
  if (!Array.isArray(normalized.backoffMilliseconds) || normalized.backoffMilliseconds.join(',') !== PROVIDER_TRANSPORT_POLICY.backoffMilliseconds.join(',')) throw new Error(`${label}.backoffMilliseconds mismatch`);
  if (normalized.maxRequestsPerSecond !== PROVIDER_TRANSPORT_POLICY.maxRequestsPerSecond || normalized.maxInFlight !== PROVIDER_TRANSPORT_POLICY.maxInFlight || normalized.maxAttempts !== PROVIDER_TRANSPORT_POLICY.maxAttempts) throw new Error(`${label} pacing bounds mismatch`);
  return normalized;
}

function normalizeRequest(input) {
  assertExactKeys(input, ['schemaVersion', 'documentClass', 'chain', 'checkpoint', 'targetHeight', 'expectedStateHeight', 'gateways'], 'live-header request');
  if (input.schemaVersion !== '1.0' || input.documentClass !== 'SECTOR12_5_LIVE_HEADER_VERIFICATION_REQUEST') throw new Error('live-header request identity mismatch');
  const targetHeight = assertSafeInteger(input.targetHeight, 'request.targetHeight', { min: 2 });
  const expectedStateHeight = assertSafeInteger(input.expectedStateHeight, 'request.expectedStateHeight', { min: 1 });
  if (expectedStateHeight + 1 !== targetHeight) throw new Error('expected state H must precede target header H+1');
  return {
    schemaVersion: '1.0',
    documentClass: 'SECTOR12_5_LIVE_HEADER_VERIFICATION_REQUEST',
    chain: normalizeChain(input.chain, 'request.chain'),
    checkpoint: normalizeCheckpoint(input.checkpoint),
    targetHeight,
    expectedStateHeight,
    gateways: validateGatewayArray(input.gateways, 'request.gateways')
  };
}

function validateBoundPolicy(policy, binding) {
  assertPlainObject(policy, 'bound policy');
  if (policy.schemaVersion !== '1.0' || policy.documentClass !== 'SECTOR12_5_COMPLETE_LIGHT_CLIENT_POLICY') throw new Error('bound policy identity mismatch');
  if (policy.status !== 'OWNER_BOUND_COMPLETE_LIGHT_CLIENT_POLICY' || policy.enabled !== true) throw new Error('live-header policy is not Owner-bound and enabled');
  const chain = normalizeChain(policy.chain, 'bound policy.chain');
  if (JSON.stringify(chain) !== JSON.stringify(binding.chain)) throw new Error('bound policy chain differs from verifier binding');
  if (policy.verification?.mode !== 'SEQUENTIAL' || policy.verification?.trustingPeriodSeconds !== TRUSTING_PERIOD_SECONDS || policy.verification?.primaryRequired !== 1 || policy.verification?.witnessesRequired !== 2) throw new Error('bound policy verification contract mismatch');
  for (const key of ['failClosedOnExpiry', 'failClosedOnDisagreement', 'failClosedOnFewerWitnesses', 'denyDestructiveReset']) {
    if (policy.verification[key] !== true) throw new Error(`bound policy ${key} must be true`);
  }
  const providerTransport = normalizeProviderTransport(policy.providerTransport, 'bound policy.providerTransport');
  if (JSON.stringify(providerTransport) !== JSON.stringify(binding.providerTransport)) throw new Error('bound policy provider transport differs from verifier binding');
  const gateways = validateGatewayArray(policy.gateways, 'bound policy.gateways');
  if (JSON.stringify(gateways) !== JSON.stringify(binding.gateways)) throw new Error('bound policy gateways differ from verifier binding');
  if (policy.transactionIngress?.separateFromReadGateways !== true || policy.transactionIngress?.public !== false || policy.transactionIngress?.enabled !== false) throw new Error('bound policy transaction ingress widened');
  if (Object.values(policy.proof ?? {}).some(Boolean)) throw new Error('bound policy predeclares proof or live state');
  return { chain, gateways };
}

async function loadAndVerifyBinding(packageRoot = PACKAGE_ROOT) {
  const bindingFile = await readPinnedRegular(packageRoot, 'config/live-header-verifier.v1.json', sha256(await readFile(join(packageRoot, 'config/live-header-verifier.v1.json'))));
  const binding = parseStrictJson(bindingFile.bytes.toString('utf8'), 'live-header verifier binding');
  assertExactKeys(binding, ['schemaVersion', 'documentClass', 'status', 'enabled', 'packageVersion', 'predecessor', 'executable', 'policy', 'sources', 'process', 'chain', 'gateways', 'providerTransport', 'trust', 'proof'], 'live-header verifier binding');
  if (binding.schemaVersion !== '1.0' || binding.documentClass !== 'SECTOR12_5_LIVE_HEADER_VERIFIER_BINDING') throw new Error('live-header verifier binding identity mismatch');
  if (binding.status !== 'OWNER_BOUND_LIVE_HEADER_VERIFIER' || binding.enabled !== true) throw new Error('LIVE_HEADER_VERIFIER_NOT_OWNER_BOUND');
  if (binding.packageVersion !== '1.5.0') throw new Error('live-header verifier package version mismatch');
  assertExactKeys(binding.executable, ['path', 'sha256', 'platform', 'regularFileRequired', 'executableRequired', 'symlinkForbidden'], 'binding.executable');
  if (binding.executable.platform !== `${process.platform}-${process.arch}` || binding.executable.regularFileRequired !== true || binding.executable.executableRequired !== true || binding.executable.symlinkForbidden !== true) throw new Error('bound executable platform or custody policy mismatch');
  assertExactKeys(binding.policy, ['path', 'sha256'], 'binding.policy');
  assertExactKeys(binding.process, ['timeoutMs', 'maxOutputBytes', 'stderrAllowed', 'shell', 'minimalEnvironment', 'storeRoot'], 'binding.process');
  if (binding.process.stderrAllowed !== false || binding.process.shell !== false || binding.process.minimalEnvironment !== true) throw new Error('verifier process boundary widened');
  if (!Number.isSafeInteger(binding.process.timeoutMs) || binding.process.timeoutMs < 100 || binding.process.timeoutMs > 60000) throw new Error('verifier timeout invalid');
  if (!Number.isSafeInteger(binding.process.maxOutputBytes) || binding.process.maxOutputBytes < 1024 || binding.process.maxOutputBytes > 4 * 1024 * 1024) throw new Error('verifier output bound invalid');
  if (!isAbsolute(binding.process.storeRoot)) throw new Error('trusted store root must be absolute and package-bound');
  assertExactKeys(binding.trust, ['trustingPeriodSeconds', 'primaryRequired', 'witnessesRequired'], 'binding.trust');
  if (binding.trust.trustingPeriodSeconds !== TRUSTING_PERIOD_SECONDS || binding.trust.primaryRequired !== 1 || binding.trust.witnessesRequired !== 2) throw new Error('verifier trust binding mismatch');
  assertExactKeys(binding.proof, ['completeLightClient', 'cryptographicHeaderVerificationPerformed', 'productInclusionProven', 'gate4Pass', 'green', 'live'], 'binding.proof');
  if (Object.values(binding.proof).some(Boolean)) throw new Error('verifier binding predeclares proof or live state');
  binding.chain = normalizeChain(binding.chain, 'binding.chain');
  if (binding.chain.genesisSha256 === '0'.repeat(64)) throw new Error('live verifier cannot use an unbound genesis digest');
  binding.gateways = validateGatewayArray(binding.gateways, 'binding.gateways');
  binding.providerTransport = normalizeProviderTransport(binding.providerTransport, 'binding.providerTransport');

  const predecessor = await verifyPredecessor(packageRoot, binding.predecessor);
  const executable = await readPinnedRegular(packageRoot, binding.executable.path, binding.executable.sha256, { executable: true });
  const policyFile = await readPinnedRegular(packageRoot, binding.policy.path, binding.policy.sha256);
  const policy = parseStrictJson(policyFile.bytes.toString('utf8'), 'bound complete-light-client policy');
  validateBoundPolicy(policy, binding);
  assertPlainObject(binding.sources, 'binding.sources');
  const sourceDigests = Object.create(null);
  for (const path of Object.keys(binding.sources).sort()) {
    const expected = assertLowerSha256(binding.sources[path], `binding.sources[${path}]`);
    await readPinnedRegular(packageRoot, path, expected);
    sourceDigests[path] = expected;
  }
  if (!Object.hasOwn(sourceDigests, 'src/live-header-verifier.mjs') || !Object.hasOwn(sourceDigests, 'internal/lightclient/verifier.go')) throw new Error('required verifier source pins missing');
  return { binding, executable, policy, policyFile, predecessor, sourceDigests, bindingSha256: sha256(bindingFile.bytes) };
}

function validateHeaderEvidence(value, label) {
  assertExactKeys(value, ['domainId', 'role', 'height', 'blockHash', 'appHash', 'validatorsHash', 'nextValidatorsHash'], label);
  return {
    domainId: assertString(value.domainId, `${label}.domainId`, { max: 64 }),
    role: assertString(value.role, `${label}.role`, { max: 16 }),
    height: assertSafeInteger(value.height, `${label}.height`, { min: 1 }),
    blockHash: assertLowerSha256(value.blockHash, `${label}.blockHash`),
    appHash: assertLowerSha256(value.appHash, `${label}.appHash`),
    validatorsHash: assertLowerSha256(value.validatorsHash, `${label}.validatorsHash`),
    nextValidatorsHash: assertLowerSha256(value.nextValidatorsHash, `${label}.nextValidatorsHash`)
  };
}

function validateProviderDiagnostics(value) {
  if (!Array.isArray(value)) throw new Error('verifier result.providerDiagnostics must be an array');
  return value.map((entry, index) => {
    const label = `verifier result.providerDiagnostics[${index}]`;
    assertExactKeys(entry, ['domainId', 'height', 'httpStatus', 'attemptCount', 'retryExhausted'], label);
    const domainId = assertString(entry.domainId, `${label}.domainId`, { max: 64 });
    if (!DOMAINS.includes(domainId)) throw new Error(`${label}.domainId invalid`);
    if (!PROVIDER_TRANSPORT_POLICY.transientHttpStatuses.includes(entry.httpStatus)) throw new Error(`${label}.httpStatus invalid`);
    const diagnostic = {
      domainId,
      height: assertSafeInteger(entry.height, `${label}.height`, { min: 0 }),
      httpStatus: entry.httpStatus,
      attemptCount: assertSafeInteger(entry.attemptCount, `${label}.attemptCount`, { min: 1, max: PROVIDER_TRANSPORT_POLICY.maxAttempts }),
      retryExhausted: entry.retryExhausted
    };
    if (typeof diagnostic.retryExhausted !== 'boolean') throw new Error(`${label}.retryExhausted must be boolean`);
    return diagnostic;
  });
}

function validateChildResult(result, context) {
  const keys = ['schemaVersion', 'documentClass', 'status', 'adapterNonce', 'adapterInputSha256', 'chain', 'checkpoint', 'targetHeight', 'completeLightClient', 'productInclusionProven', 'gate4Pass', 'green', 'live', 'trustingPeriodSeconds', 'policySha256', 'witnessResponseCount', 'trustedHeight', 'target', 'witnesses', 'providerDiagnostics', 'errorCode'];
  assertExactKeys(result, keys, 'verifier result');
  if (result.schemaVersion !== '1.0' || result.documentClass !== 'SECTOR12_5_COMPLETE_LIGHT_CLIENT_RESULT' || result.status !== 'COMPLETE_LIGHT_CLIENT_CRYPTOGRAPHICALLY_VERIFIED_EXECUTION') throw new Error('verifier result identity or status mismatch');
  if (result.adapterNonce !== context.nonce || result.adapterInputSha256 !== context.inputSha256) throw new Error('verifier result nonce or input digest mismatch');
  if (JSON.stringify(normalizeChain(result.chain, 'verifier result.chain')) !== JSON.stringify(context.request.chain)) throw new Error('verifier result chain mismatch');
  if (JSON.stringify(result.checkpoint) !== JSON.stringify(context.request.checkpoint) || result.targetHeight !== context.request.targetHeight || result.trustedHeight !== context.request.checkpoint.height) throw new Error('verifier result checkpoint or height mismatch');
  if (result.completeLightClient !== true || result.productInclusionProven !== false || result.gate4Pass !== false || result.green !== false || result.live !== false || result.errorCode !== null) throw new Error('verifier result proof boundary mismatch');
  if (result.trustingPeriodSeconds !== TRUSTING_PERIOD_SECONDS || result.policySha256 !== context.policySha256 || result.witnessResponseCount !== 2) throw new Error('verifier result policy or witness count mismatch');
  const target = validateHeaderEvidence(result.target, 'verifier result.target');
  if (!Array.isArray(result.witnesses) || result.witnesses.length !== 2) throw new Error('verifier result requires two witnesses');
  const witnesses = result.witnesses.map((value, index) => validateHeaderEvidence(value, `verifier result.witnesses[${index}]`));
  const providerDiagnostics = validateProviderDiagnostics(result.providerDiagnostics);
  if (providerDiagnostics.some((entry) => entry.retryExhausted)) throw new Error('successful verifier result cannot contain retry exhaustion');
  const primary = context.request.gateways.find((gateway) => gateway.role === 'primary');
  const expectedWitnesses = context.request.gateways.filter((gateway) => gateway.role === 'witness').map((gateway) => gateway.domainId).sort();
  if (target.domainId !== primary.domainId || target.role !== 'primary' || target.height !== context.request.targetHeight) throw new Error('verifier primary evidence mismatch');
  if (witnesses.some((entry) => entry.role !== 'witness') || witnesses.map((entry) => entry.domainId).sort().join(',') !== expectedWitnesses.join(',')) throw new Error('verifier witness identities mismatch');
  for (const witness of witnesses) {
    for (const field of ['height', 'blockHash', 'appHash', 'validatorsHash', 'nextValidatorsHash']) {
      if (witness[field] !== target[field]) throw new Error(`verifier witness disagreement on ${field}`);
    }
  }
  return { ...result, target, witnesses, providerDiagnostics };
}

async function executeBoundProcess(executable, args, options) {
  return new Promise((resolvePromise, rejectPromise) => {
    execFile(executable, args, {
      cwd: options.cwd,
      env: Object.freeze({ LANG: 'C', LC_ALL: 'C' }),
      encoding: 'utf8',
      maxBuffer: options.maxOutputBytes,
      timeout: options.timeoutMs,
      windowsHide: true,
      shell: false
    }, (error, stdout, stderr) => {
      if (error) {
        const reason = error.killed ? 'LIVE_HEADER_VERIFIER_TIMEOUT_OR_SIGNAL' : 'LIVE_HEADER_VERIFIER_PROCESS_FAILED';
        rejectPromise(new Error(`${reason}: ${error.message}`));
        return;
      }
      if (Buffer.byteLength(stdout) > options.maxOutputBytes || Buffer.byteLength(stderr) > options.maxOutputBytes) {
        rejectPromise(new Error('LIVE_HEADER_VERIFIER_OUTPUT_LIMIT_EXCEEDED'));
        return;
      }
      if (stderr !== '') {
        rejectPromise(new Error('LIVE_HEADER_VERIFIER_STDERR_FORBIDDEN'));
        return;
      }
      resolvePromise(stdout);
    });
  });
}

export function requireLiveHeaderVerifier() {
  return Object.freeze({
    status: 'LIVE_HEADER_VERIFIER_SOURCE_PRESENT_NOT_EXECUTED',
    completeLightClient: false,
    cryptographicHeaderVerificationPerformed: false,
    productInclusionProven: false,
    gate4Pass: false,
    green: false,
    live: false
  });
}

export async function executeLiveHeaderVerifier(input) {
  const request = normalizeRequest(input);
  const dependencies = await loadAndVerifyBinding();
  if (JSON.stringify(request.chain) !== JSON.stringify(dependencies.binding.chain) || JSON.stringify(request.gateways) !== JSON.stringify(dependencies.binding.gateways)) throw new Error('request does not match package-bound chain or gateways');
  const now = new Date();
  const acceptedAt = new Date(request.checkpoint.acceptedAtUtc);
  const ageMilliseconds = now.getTime() - acceptedAt.getTime();
  if (ageMilliseconds < 0 || ageMilliseconds >= TRUSTING_PERIOD_SECONDS * 1000) throw new Error('trusted checkpoint expired or is in the future');
  const inputSha256 = sha256(Buffer.from(JSON.stringify(request), 'utf8'));
  const nonce = randomBytes(32).toString('hex');
  const goRequest = {
    schemaVersion: '1.0',
    documentClass: 'SECTOR12_5_COMPLETE_LIGHT_CLIENT_REQUEST',
    adapterNonce: nonce,
    adapterInputSha256: inputSha256,
    policySha256: dependencies.binding.policy.sha256,
    chain: request.chain,
    checkpoint: request.checkpoint,
    targetHeight: request.targetHeight,
    nowUtc: now.toISOString(),
    storeDirectory: dependencies.binding.process.storeRoot,
    processBudgetMilliseconds: dependencies.binding.process.timeoutMs
  };
  const tempRoot = await mkdtemp(join(tmpdir(), 'agng-live-header-verifier-'));
  const requestPath = join(tempRoot, 'request.json');
  try {
    await writeFile(requestPath, `${JSON.stringify(goRequest)}\n`, { flag: 'wx', mode: 0o600 });
    const stdout = await executeBoundProcess(dependencies.executable.path, ['verify', dependencies.policyFile.path, requestPath], {
      cwd: PACKAGE_ROOT,
      timeoutMs: dependencies.binding.process.timeoutMs,
      maxOutputBytes: dependencies.binding.process.maxOutputBytes
    });
    const parsed = parseStrictJson(stdout, 'live-header verifier stdout');
    const result = validateChildResult(parsed, { request, nonce, inputSha256, policySha256: dependencies.binding.policy.sha256 });
    const evidence = Object.freeze({
      schemaVersion: '1.0',
      documentClass: 'SECTOR12_5_LIVE_HEADER_VERIFICATION_EVIDENCE',
      status: 'LIVE_HEADER_CRYPTOGRAPHIC_VERIFICATION_EXECUTED_PRODUCT_INCLUSION_NOT_PROVEN',
      requestSha256: inputSha256,
      adapterNonce: nonce,
      bindingSha256: dependencies.bindingSha256,
      predecessorManifestSha256: dependencies.predecessor.manifestSha256,
      executableSha256: dependencies.binding.executable.sha256,
      policySha256: dependencies.binding.policy.sha256,
      sourceSha256: Object.freeze({ ...dependencies.sourceDigests }),
      result,
      cryptographicHeaderVerificationPerformed: true,
      completeLightClient: true,
      productInclusionProven: false,
      gate4Pass: false,
      green: false,
      live: false
    });
    const capability = new VerifiedHeaderCapability();
    capabilityRecords.set(capability, Object.freeze({ target: Object.freeze({ ...result.target }), requestSha256: inputSha256 }));
    Object.freeze(capability);
    return Object.freeze({ evidence, capability });
  } finally {
    if (basename(tempRoot).startsWith('agng-live-header-verifier-') && dirname(tempRoot) === resolve(tmpdir())) await rm(tempRoot, { recursive: true, force: false });
  }
}

export function verifiedHeaderFromCapability(capability) {
  const record = capabilityRecords.get(capability);
  if (!record) throw new Error('LIVE_HEADER_VERIFICATION_CAPABILITY_REQUIRED');
  return record;
}
