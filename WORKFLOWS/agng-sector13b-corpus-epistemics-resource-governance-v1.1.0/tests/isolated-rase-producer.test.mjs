import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { evaluateIsolatedProfiles, validateIsolatedProfile } from '../scripts/isolated-profile-run.mjs';
import {
  LENSES,
  LENS_EVIDENCE_CLASS,
  PACKAGE_BIND_SHA256,
  buildProfile,
  isForbiddenPath,
  produceIsolatedRase,
  resolveSuccessorBoundFeed,
  sha256Bytes,
} from '../scripts/isolated-rase-producer.mjs';

const pkg = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DEST_SHA256 = '9f467bef005bf7f6955ac23fcca771fe61cf9c1329107697b13e2e6f9d641f5d';
const DEST_REL =
  'GENERATIONS/RLDLOMLAN/s13rase-e848f0b228250754/20260910T161956Z-owner/01-rase-export/sector-13b-witness/s13-rase-seated-canary.json';

function seatedBindCopy(pkgRoot) {
  mkdirSync(resolve(pkgRoot, 'config'), { recursive: true });
  const dest = resolve(pkgRoot, 'config/isolated-rase-source.v1.json');
  copyFileSync(resolve(pkg, 'config/isolated-rase-source.v1.json'), dest);
  return dest;
}

function writeSuccessor(wt, {
  name = 'OWNER_S13B_ISOLATED_RASE_SOURCE_BIND_SUCCESSOR.20260910T120000Z.v1.json',
  destRel,
  destSha,
  predecessorSha = PACKAGE_BIND_SHA256,
  documentClass = 'OWNER_S13B_ISOLATED_RASE_SOURCE_BIND_SUCCESSOR',
  issuedAtUtc = '2026-09-10T12:00:00Z',
} = {}) {
  const dir = resolve(wt, '.agng/state/owner/s13b');
  mkdirSync(dir, { recursive: true });
  const path = resolve(dir, name);
  writeFileSync(path, JSON.stringify({
    documentClass,
    issuedAtUtc,
    predecessorPackageBind: { sha256: predecessorSha },
    boundFeed: { path: destRel, sha256: destSha },
  }, null, 2) + '\n');
  return path;
}

function writeJson(dir, name, obj) {
  mkdirSync(dir, { recursive: true });
  const path = resolve(dir, name);
  writeFileSync(path, JSON.stringify(obj, null, 2) + '\n');
  return path;
}

function raseNode(lens, id = `${lens}-1`) {
  return {
    id,
    kind: 'REGISTRY_ENTRY',
    evidence_class: LENS_EVIDENCE_CLASS[lens],
    content_digest: 'c'.repeat(64),
  };
}

test('producer forbids S12A paths and 001233Z paths', () => {
  assert.equal(isForbiddenPath('/repo/.sector12/generations/sector12a-wave_x/a.json'), true);
  assert.equal(isForbiddenPath('/repo/.agng/state/c0/s13b/M_C0_S13B-08_1A_REGISTRY_TYPED_INSUFFICIENCY_MEASUREMENT.20260909T001233Z.v1.json'), true);
  assert.equal(isForbiddenPath('/repo/WORKFLOWS/agng-sector13-g-rag-op-constitutional-v2.0.0/examples/graph-snapshot.example.json'), true);
  assert.equal(isForbiddenPath('/repo/WORKFLOWS/agng-sector13-g-rag-op-constitutional-v2.0.0/machine/component-gates.json'), false);
});

test('empty source: no profiles, no intake write', () => {
  const src = mkdtempSync(resolve(tmpdir(), 'rase-empty-'));
  const pkgRoot = mkdtempSync(resolve(tmpdir(), 'rase-pkg-'));
  mkdirSync(resolve(pkgRoot, 'isolated-profiles'), { recursive: true });
  const out = produceIsolatedRase({ pkgRoot, sourceRoots: [src], write: true });
  assert.equal(out.fiveOk, false);
  assert.equal(out.written.length, 0);
  for (const lens of LENSES) {
    assert.equal(out.lenses[lens].contribution, 0);
    assert.equal(out.lenses[lens].isolatedReceipt, null);
    assert.equal(out.lenses[lens].terminal, 'INSUFFICIENT_EVIDENCE');
    assert.equal(out.lenses[lens].formatChanged001233Z, false);
  }
});

test('S12A receipt is not contribution', () => {
  const src = mkdtempSync(resolve(tmpdir(), 'rase-s12a-'));
  writeJson(src, 'gen.json', { documentClass: 'SECTOR12A_WAVE1_GENERATION_RECEIPT', evidence_class: 'REGISTRY_LEXICAL', id: 'nope', content_digest: 'd'.repeat(64) });
  const out = produceIsolatedRase({ pkgRoot: src, sourceRoots: [src], write: false });
  assert.equal(out.lenses['1a_registry'].contribution, 0);
  assert.equal(out.lenses['1a_registry'].isolatedReceipt, null);
});

test('001233Z typed miss is not contribution and is not format-changed', () => {
  const src = mkdtempSync(resolve(tmpdir(), 'rase-miss-'));
  writeJson(src, 'M_C0_S13B-08_1A_REGISTRY_TYPED_INSUFFICIENCY_MEASUREMENT.20260909T001233Z.v1.json', {
    documentClass: 'S13B_08_ISOLATED_PROFILE_MEASUREMENT',
    evidence_class: 'REGISTRY_LEXICAL',
    isolatedReceipt: null,
    contribution: 0,
  });
  const out = produceIsolatedRase({ pkgRoot: src, sourceRoots: [src], write: true });
  assert.equal(out.lenses['1a_registry'].contribution, 0);
  assert.equal(out.written.length, 0);
  assert.equal(out.mayFormatChange001233Z, false);
});

test('lawful REGISTRY_LEXICAL node fills the six-field gap and the executor accepts it', () => {
  const src = mkdtempSync(resolve(tmpdir(), 'rase-ok-'));
  const pkgRoot = mkdtempSync(resolve(tmpdir(), 'rase-out-'));
  writeJson(src, 'wave.json', { nodes: [raseNode('1a_registry')] });
  const out = produceIsolatedRase({ pkgRoot, sourceRoots: [src], write: true });
  assert.equal(out.lenses['1a_registry'].contribution, 1);
  assert.match(out.lenses['1a_registry'].isolatedReceipt, /^[a-f0-9]{64}$/);
  assert.equal(out.written.length, 1);
  const profile = JSON.parse(readFileSync(out.written[0], 'utf8'));
  assert.equal(profile.schema, 'agng.sector13b.isolated-profile.v1');
  assert.equal(profile.documentClass, 'S13B_08_ISOLATED_PROFILE');
  assert.ok(profile.profile_id);
  assert.match(profile.isolatedReceipt, /^[a-f0-9]{64}$/);
  assert.equal(profile.contribution, 1);
  assert.match(profile.record_digest, /^[a-f0-9]{64}$/);
  const rebuilt = buildProfile('1a_registry', {
    contribution: 1,
    isolatedReceipt: profile.isolatedReceipt,
    admissible: [{ path: src + '/wave.json' }],
  });
  assert.equal(rebuilt.record_digest, profile.record_digest);
  const v = validateIsolatedProfile(profile, out.written[0]);
  assert.equal(v.ok, true, v.errors.join(','));
  const evaled = evaluateIsolatedProfiles({ profileRoot: resolve(pkgRoot, 'isolated-profiles') });
  assert.notEqual(evaled.lenses['1a_registry'].isolatedReceipt, null);
  assert.equal(evaled.lenses['1a_registry'].terminal, 'COMPLETED_WITH_RECEIPT');
  assert.equal(evaled.fiveOk, false);
});

test('successor resolver fails closed on missing, drift, and forbidden dest', () => {
  const missing = resolveSuccessorBoundFeed({
    pkgRoot: mkdtempSync(resolve(tmpdir(), 'rase-nobind-')),
    worktreeRoot: mkdtempSync(resolve(tmpdir(), 'rase-nowt-')),
  });
  assert.equal(missing.ok, false);
  assert.equal(missing.reason, 'PACKAGE_BIND_MISSING');

  const driftPkg = mkdtempSync(resolve(tmpdir(), 'rase-drift-'));
  mkdirSync(resolve(driftPkg, 'config'), { recursive: true });
  writeFileSync(resolve(driftPkg, 'config/isolated-rase-source.v1.json'), '{"boundFeed":null}\n');
  const drift = resolveSuccessorBoundFeed({
    pkgRoot: driftPkg,
    worktreeRoot: mkdtempSync(resolve(tmpdir(), 'rase-driftwt-')),
  });
  assert.equal(drift.ok, false);
  assert.equal(drift.reason, 'PACKAGE_BIND_DRIFT');

  const nonePkg = mkdtempSync(resolve(tmpdir(), 'rase-none-'));
  const noneWt = mkdtempSync(resolve(tmpdir(), 'rase-nonewt-'));
  seatedBindCopy(nonePkg);
  const none = resolveSuccessorBoundFeed({ pkgRoot: nonePkg, worktreeRoot: noneWt });
  assert.equal(none.ok, false);
  assert.equal(none.reason, 'SUCCESSOR_DIR_MISSING');

  const emptyOwner = mkdtempSync(resolve(tmpdir(), 'rase-emptyown-'));
  mkdirSync(resolve(emptyOwner, '.agng/state/owner/s13b'), { recursive: true });
  const noValid = resolveSuccessorBoundFeed({ pkgRoot: nonePkg, worktreeRoot: emptyOwner });
  assert.equal(noValid.ok, false);
  assert.equal(noValid.reason, 'NO_VALID_SUCCESSOR');

  const missDestWt = mkdtempSync(resolve(tmpdir(), 'rase-missdest-'));
  writeSuccessor(missDestWt, { destRel: 'missing-dest.json', destSha: 'a'.repeat(64) });
  const missDest = resolveSuccessorBoundFeed({ pkgRoot: nonePkg, worktreeRoot: missDestWt });
  assert.equal(missDest.ok, false);
  assert.equal(missDest.reason, 'SUCCESSOR_DEST_MISSING');

  const forbiddenWt = mkdtempSync(resolve(tmpdir(), 'rase-forb-'));
  const forbiddenRel = 'WORKFLOWS/agng-sector13-g-rag-op-constitutional-v2.0.0/examples/graph-snapshot.example.json';
  const forbiddenPath = resolve(forbiddenWt, forbiddenRel);
  mkdirSync(dirname(forbiddenPath), { recursive: true });
  writeFileSync(forbiddenPath, '{"nodes":[]}\n');
  writeSuccessor(forbiddenWt, { destRel: forbiddenRel, destSha: sha256Bytes(readFileSync(forbiddenPath)) });
  const forbidden = resolveSuccessorBoundFeed({ pkgRoot: nonePkg, worktreeRoot: forbiddenWt });
  assert.equal(forbidden.ok, false);
  assert.equal(forbidden.reason, 'SUCCESSOR_DEST_FORBIDDEN');

  const shaDriftWt = mkdtempSync(resolve(tmpdir(), 'rase-shadrift-'));
  const destRel = 'dest/s13-rase.json';
  const destPath = resolve(shaDriftWt, destRel);
  mkdirSync(dirname(destPath), { recursive: true });
  writeFileSync(destPath, JSON.stringify({ nodes: LENSES.map((lens) => raseNode(lens)) }) + '\n');
  writeSuccessor(shaDriftWt, { destRel, destSha: 'b'.repeat(64) });
  const shaDrift = resolveSuccessorBoundFeed({ pkgRoot: nonePkg, worktreeRoot: shaDriftWt });
  assert.equal(shaDrift.ok, false);
  assert.equal(shaDrift.reason, 'SUCCESSOR_DEST_SHA_DRIFT');
});

test('successor resolver pins latest lawful dest and default remasure walks it', () => {
  const pkgRoot = mkdtempSync(resolve(tmpdir(), 'rase-pinpkg-'));
  const wt = mkdtempSync(resolve(tmpdir(), 'rase-pinwt-'));
  seatedBindCopy(pkgRoot);
  const destRel = 'dest/s13-rase.json';
  const destPath = resolve(wt, destRel);
  mkdirSync(dirname(destPath), { recursive: true });
  writeFileSync(destPath, JSON.stringify({ nodes: LENSES.map((lens) => raseNode(lens)) }) + '\n');
  const destSha = sha256Bytes(readFileSync(destPath));
  writeSuccessor(wt, {
    name: 'OWNER_S13B_ISOLATED_RASE_SOURCE_BIND_SUCCESSOR.20260910T110000Z.v1.json',
    destRel: 'older-missing.json',
    destSha: 'c'.repeat(64),
    issuedAtUtc: '2026-09-10T11:00:00Z',
  });
  const receipt = writeSuccessor(wt, {
    name: 'OWNER_S13B_ISOLATED_RASE_SOURCE_BIND_SUCCESSOR.20260910T120000Z.v1.json',
    destRel,
    destSha,
    issuedAtUtc: '2026-09-10T12:00:00Z',
  });
  const pinned = resolveSuccessorBoundFeed({ pkgRoot, worktreeRoot: wt });
  assert.equal(pinned.ok, true);
  assert.equal(pinned.reason, 'SUCCESSOR_DEST_PINNED');
  assert.equal(pinned.dest, destPath);
  assert.equal(pinned.destSha, destSha);
  assert.equal(pinned.successor, receipt);

  const out = produceIsolatedRase({ pkgRoot, worktreeRoot: wt, write: false });
  assert.equal(out.successorWalked, true);
  assert.equal(out.successorReason, 'SUCCESSOR_DEST_PINNED');
  assert.deepEqual(out.roots, [destPath]);
  assert.equal(out.fileCount, 1);
  assert.equal(out.fiveOk, true);
  assert.equal(out.boundFeed, null);
  assert.equal(out.fiveLensParkedUntilFeedBound, true);
  assert.equal(out.currentRootsAre, 'BINDS_NOT_FEEDS');
  assert.equal(out.successorBoundFeed.sha256, destSha);
  assert.equal(out.written.length, 0);

  const empty = mkdtempSync(resolve(tmpdir(), 'rase-explicit-'));
  const explicit = produceIsolatedRase({
    pkgRoot,
    worktreeRoot: wt,
    sourceRoots: [empty],
    write: false,
  });
  assert.equal(explicit.successorWalked, false);
  assert.equal(explicit.fiveOk, false);
  assert.deepEqual(explicit.roots, [resolve(empty)]);
});

test('live worktree dry-run does not write and does not invent profiles', () => {
  const before = produceIsolatedRase({ pkgRoot: pkg, write: false });
  assert.equal(before.mayRelabelS12a, false);
  assert.equal(before.mayFormatChange001233Z, false);
  assert.equal(before.written.length, 0);
  assert.equal(before.sourceDecision, 'SOURCE_COMMISSION_GAP_PRODUCER_KEY_HOLDS');
  assert.equal(before.producerKeyHolds, true);
  assert.equal(before.boundFeed, null);
  assert.equal(before.fiveLensParkedUntilFeedBound, true);
  assert.equal(before.currentRootsAre, 'BINDS_NOT_FEEDS');
  assert.equal(before.successorWalked, true);
  assert.equal(before.successorReason, 'SUCCESSOR_DEST_PINNED');
  assert.equal(before.successorBoundFeed.sha256, DEST_SHA256);
  assert.equal(before.roots.length, 1);
  assert.ok(before.roots[0].replaceAll('\\', '/').endsWith(DEST_REL));
  assert.equal(before.fileCount, 1);
  assert.equal(before.fiveOk, true);
  assert.equal(before.lenses['1a_registry'].contribution, 1);
  assert.equal(before.lenses['1b_exchange'].contribution, 1);
  assert.equal(before.lenses.astsp.contribution, 19);
  assert.equal(before.lenses.sse.contribution, 4);
  assert.equal(before.lenses.spark_candidate.contribution, 1);
  const evaled = evaluateIsolatedProfiles({ pkgRoot: pkg });
  assert.equal(evaled.mayRelabelS12a, false);
  if (evaled.fiveOk) {
    for (const lens of LENSES) {
      assert.notEqual(evaled.lenses[lens].accepted, null);
      const obj = JSON.parse(readFileSync(evaled.lenses[lens].accepted, 'utf8'));
      assert.equal(obj.documentClass, 'S13B_08_ISOLATED_PROFILE');
      assert.equal(obj.source_kind, 'S13B_ISOLATED_MEASUREMENT');
      assert.equal(obj.legacy_s12a_promoted, false);
      assert.ok(Number.isInteger(obj.contribution) && obj.contribution >= 1);
    }
  } else {
    for (const lens of LENSES) assert.equal(evaled.lenses[lens].accepted, null);
  }
});
