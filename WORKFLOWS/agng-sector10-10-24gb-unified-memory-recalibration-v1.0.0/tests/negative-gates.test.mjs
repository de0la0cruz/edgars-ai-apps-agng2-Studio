import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = resolve(new URL('..', import.meta.url).pathname);
const read = (path) => readFileSync(resolve(root, path), 'utf8');

test('Owner prompt forbids global replacement, model pulls, canon writes, and authority drift', () => {
  const prompt = read('prompts/S10_10_IDENTICAL_OWNER_RECALIBRATION_PROMPT.md');
  assert.match(prompt, /Do not perform a global replacement/);
  assert.match(prompt, /Do not pull, delete, replace, or retag/);
  assert.match(prompt, /does \*\*not\*\* authorize source\/canon mutation/);
  assert.match(prompt, /Compute capacity never moves authority/);
});

test('Owner prompt preserves exact Sector 14 assurance and rejects fictional equivalence', () => {
  const prompt = read('prompts/S10_10_IDENTICAL_OWNER_RECALIBRATION_PROMPT.md');
  assert.match(prompt, /host-assisted hardware-backed attestation, not confidential agent memory/);
  assert.match(prompt, /Keep the established low-footprint caps/);
  assert.match(prompt, /negative 16-GiB rejection case/);
});

test('Owner prompt requires all 21 seats and exact live green token', () => {
  const prompt = read('prompts/S10_10_IDENTICAL_OWNER_RECALIBRATION_PROMPT.md');
  assert.match(prompt, /all 21 sector seats are located exactly once/);
  assert.match(prompt, /LIVE_S10_10_M4_24GB_ALL_21_SECTORS_RECALIBRATED_GREEN/);
  assert.match(prompt, /do not falsely claim a physical-host action/);
});

test('host probe fails closed away from the exact physical Apple M4 24 GiB host', () => {
  const run = spawnSync(process.execPath, [resolve(root, 'scripts/probe-macos-memory.mjs')], { encoding: 'utf8', shell: false });
  const result = JSON.parse(run.stdout);
  if (result.profile_status === 'VERIFIED_APPLE_M4_24GIB') {
    assert.equal(run.status, 0);
    assert.equal(result.memory.physical_bytes, 25_769_803_776);
  } else {
    assert.equal(run.status, 2);
    assert.match(result.profile_status, /^BLOCKED_/);
  }
});

test('package verifier reports a non-live verified candidate', () => {
  const run = spawnSync(process.execPath, [resolve(root, 'scripts/verify-package.mjs')], { encoding: 'utf8', shell: false });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.equal(JSON.parse(run.stdout).status, 'PACKAGE_VERIFIED_RECALIBRATION_CANDIDATE_NOT_EXECUTED');
});
