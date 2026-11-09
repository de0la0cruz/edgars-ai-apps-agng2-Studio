import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
  evaluateIsolatedProfiles,
  validateIsolatedProfile,
  LENSES_LIST,
} from '../scripts/isolated-profile-run.mjs';
import { isLiveIsolatedProfileProduct } from '../scripts/live-intake-products.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const HEX = 'a'.repeat(64);

function validProfile(lens, extra = {}) {
  return {
    schema: 'agng.sector13b.isolated-profile.v1',
    documentClass: 'S13B_08_ISOLATED_PROFILE',
    lens,
    profile_id: `fixture-${lens}`,
    isolatedReceipt: HEX,
    contribution: 1,
    source_kind: 'S13B_ISOLATED_MEASUREMENT',
    legacy_s12a_promoted: false,
    record_digest: HEX,
    ...extra,
  };
}

function writeProfile(dir, lens, obj) {
  const lensDir = resolve(dir, lens);
  mkdirSync(lensDir, { recursive: true });
  const path = resolve(lensDir, `${lens}.json`);
  writeFileSync(path, JSON.stringify(obj, null, 2) + '\n');
  return path;
}

test('validateIsolatedProfile rejects SECTOR12A_WAVE1_GENERATION_RECEIPT', () => {
  const v = validateIsolatedProfile(
    { documentClass: 'SECTOR12A_WAVE1_GENERATION_RECEIPT', n: 1 },
    '/tmp/ok.json',
  );
  assert.equal(v.ok, false);
  assert.ok(v.errors.includes('FORBIDDEN_S12A_GENERATION_RECEIPT'));
});

test('validateIsolatedProfile rejects S12A generation path', () => {
  const v = validateIsolatedProfile(
    validProfile('1a_registry'),
    '/repo/.sector12/generations/sector12a-wave_7700da7bf33f43fd/01-tier-1a-regular-expression/x.json',
  );
  assert.equal(v.ok, false);
  assert.ok(v.errors.includes('FORBIDDEN_S12A_PATH'));
});

test('validateIsolatedProfile accepts a schema-shaped isolated profile', () => {
  const v = validateIsolatedProfile(validProfile('sse'), '/tmp/isolated-profiles/sse/ok.json');
  assert.equal(v.ok, true, v.errors.join(','));
});

test('executor on empty intake: fiveOk false, isolatedReceipt null', () => {
  const dir = mkdtempSync(resolve(tmpdir(), 's13b-empty-'));
  const out = evaluateIsolatedProfiles({ profileRoot: dir });
  assert.equal(out.fiveOk, false);
  assert.equal(out.mayRelabelS12a, false);
  for (const lens of LENSES_LIST) {
    assert.equal(out.lenses[lens].terminal, 'INSUFFICIENT_EVIDENCE');
    assert.equal(out.lenses[lens].isolatedReceipt, null);
    assert.equal(out.lenses[lens].contribution, 0);
  }
});

test('executor rejects S12A receipt placed on intake and does not emit isolatedReceipt', () => {
  const dir = mkdtempSync(resolve(tmpdir(), 's13b-s12a-'));
  writeProfile(dir, '1a_registry', {
    documentClass: 'SECTOR12A_WAVE1_GENERATION_RECEIPT',
    schema: 'agng.sector12a.wave1.generation-receipt.v1',
  });
  const out = evaluateIsolatedProfiles({ profileRoot: dir });
  assert.equal(out.fiveOk, false);
  assert.equal(out.lenses['1a_registry'].isolatedReceipt, null);
  assert.equal(out.lenses['1a_registry'].terminal, 'INSUFFICIENT_EVIDENCE');
  assert.ok(
    out.lenses['1a_registry'].rejected.some((r) =>
      r.errors.includes('FORBIDDEN_S12A_GENERATION_RECEIPT'),
    ),
  );
});

test('executor emits isolatedReceipt != null from a real isolated profile, not S12A', () => {
  const dir = mkdtempSync(resolve(tmpdir(), 's13b-emit-'));
  const path = writeProfile(dir, '1a_registry', validProfile('1a_registry'));
  const expected = createHash('sha256').update(readFileSync(path)).digest('hex');
  const out = evaluateIsolatedProfiles({ profileRoot: dir });
  assert.notEqual(out.lenses['1a_registry'].isolatedReceipt, null);
  assert.equal(out.lenses['1a_registry'].isolatedReceipt, expected);
  assert.match(out.lenses['1a_registry'].isolatedReceipt, /^[a-f0-9]{64}$/);
  assert.equal(out.lenses['1a_registry'].terminal, 'COMPLETED_WITH_RECEIPT');
  assert.equal(out.lenses['1a_registry'].legacy_s12a_promoted, false);
  assert.equal(out.fiveOk, false);
});

test('executor fiveOk only when all five lenses have isolated profiles', () => {
  const dir = mkdtempSync(resolve(tmpdir(), 's13b-five-'));
  for (const lens of LENSES_LIST) writeProfile(dir, lens, validProfile(lens));
  const out = evaluateIsolatedProfiles({ profileRoot: dir });
  assert.equal(out.fiveOk, true);
  for (const lens of LENSES_LIST) {
    assert.notEqual(out.lenses[lens].isolatedReceipt, null);
    assert.equal(out.lenses[lens].terminal, 'COMPLETED_WITH_RECEIPT');
  }
});

test('live isolated-profiles/{lens}/*.json are not seated manifest members', () => {
  assert.equal(isLiveIsolatedProfileProduct('isolated-profiles/README.md'), false);
  assert.equal(isLiveIsolatedProfileProduct('isolated-profiles/1a_registry/s13b-08-x.json'), true);
  assert.equal(isLiveIsolatedProfileProduct('scripts/verify-package.mjs'), false);
});

test('live package intake is empty or lawful measured profiles, never invented', () => {
  const out = evaluateIsolatedProfiles({ pkgRoot: root });
  assert.equal(out.mayRelabelS12a, false);
  if (out.fiveOk) {
    for (const lens of LENSES_LIST) {
      assert.notEqual(out.lenses[lens].accepted, null);
      assert.notEqual(out.lenses[lens].isolatedReceipt, null);
      const obj = JSON.parse(readFileSync(out.lenses[lens].accepted, 'utf8'));
      assert.equal(obj.documentClass, 'S13B_08_ISOLATED_PROFILE');
      assert.equal(obj.source_kind, 'S13B_ISOLATED_MEASUREMENT');
      assert.equal(obj.legacy_s12a_promoted, false);
      assert.ok(Number.isInteger(obj.contribution) && obj.contribution >= 1);
    }
  } else {
    for (const lens of LENSES_LIST) {
      assert.equal(out.lenses[lens].isolatedReceipt, null);
      assert.equal(out.lenses[lens].accepted, null);
    }
  }
});

test('meta-control-run.mjs has a live fiveOk ternary and does not use S12A n_files', async () => {
  const src = await import('node:fs/promises').then((fs) =>
    fs.readFile(resolve(root, 'scripts/meta-control-run.mjs'), 'utf8'),
  );
  assert.doesNotMatch(src, /fiveOk \? ["']INSUFFICIENT_EVIDENCE["'] : ["']INSUFFICIENT_EVIDENCE["']/);
  assert.match(src, /fiveOk \? ["']COMPLETED_WITH_RECEIPT["'] : ["']INSUFFICIENT_EVIDENCE["']/);
  assert.match(src, /evaluateIsolatedProfiles/);
  assert.match(src, /const fiveOk = isolated\.fiveOk === true/);
  assert.doesNotMatch(src, /fiveOk = .*\.every\(\(.*n_files > 0/);
  assert.doesNotMatch(src, /exists && n_files > 0/);
});
