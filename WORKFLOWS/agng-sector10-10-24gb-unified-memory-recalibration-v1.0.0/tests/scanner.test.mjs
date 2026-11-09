import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const packageRoot = resolve(new URL('..', import.meta.url).pathname);
const scanner = resolve(packageRoot, 'scripts/scan-memory-assumptions.mjs');
const seats = ['S01','S02','S03','S04','S05','S06','S07','S08','S09','S10','S11','S12','S12A','S12.5A','S13','S14','S14.2','S15A','S15B','S13B','S16'];

test('scanner covers all 21 locators and classifies active, guidance, and fixture references', () => {
  const directory = mkdtempSync(resolve(tmpdir(), 's10-10-scan-'));
  try {
    const sectors = [];
    for (const seat of seats) {
      const path = resolve(directory, seat);
      mkdirSync(path);
      writeFileSync(resolve(path, 'plain.md'), `# ${seat}\nThis is Sector 16 numbering, not a memory claim.\n`);
      sectors.push({ seat_id: seat, paths: [seat] });
    }
    mkdirSync(resolve(directory, 'S14/config'));
    writeFileSync(resolve(directory, 'S14/config/policy.json'), '{"physical_memory_bytes_expected":17179869184}\n');
    mkdirSync(resolve(directory, 'S13B/docs'));
    writeFileSync(resolve(directory, 'S13B/docs/README.md'), 'Operate the M4/16 GB phase.\n');
    mkdirSync(resolve(directory, 'S14/tests'));
    writeFileSync(resolve(directory, 'S14/tests/helpers.mjs'), "const oldHost = '17179869184';\n");
    const scope = resolve(directory, 'scope.json');
    writeFileSync(scope, JSON.stringify({ schema: 'agng.sector10.10.sector-scope.v1', status: 'BOUND_21_SECTOR_SCOPE', sectors }));
    const run = spawnSync(process.execPath, [scanner, '--root', directory, '--scope', scope], { encoding: 'utf8', shell: false });
    assert.equal(run.status, 0, run.stderr);
    const output = JSON.parse(run.stdout);
    assert.equal(output.status, 'SCAN_COMPLETE_ZERO_UNKNOWN');
    assert.equal(output.sector_receipts.length, 21);
    assert.equal(output.sector_receipts.every((item) => item.locator_status === 'LOCATED'), true);
    const classes = output.file_receipts.flatMap((item) => item.hits.map((hit) => hit.classification));
    assert.ok(classes.includes('ACTIVE_HARD_BINDING'));
    assert.ok(classes.includes('ACTIVE_OPERATING_GUIDANCE'));
    assert.ok(classes.includes('TEST_FIXTURE'));
    assert.equal(output.file_receipts.flatMap((item) => item.hits).some((hit) => hit.literal === '16' && hit.classification === 'UNRELATED_NUMERIC_16'), false);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('scanner blocks global green when a sector locator is missing', () => {
  const directory = mkdtempSync(resolve(tmpdir(), 's10-10-scan-missing-'));
  try {
    const sectors = [];
    for (const seat of seats) {
      if (seat === 'S16') { sectors.push({ seat_id: seat, paths: [] }); continue; }
      mkdirSync(resolve(directory, seat));
      writeFileSync(resolve(directory, seat, 'README.md'), `# ${seat}\n`);
      sectors.push({ seat_id: seat, paths: [seat] });
    }
    const scope = resolve(directory, 'scope.json');
    writeFileSync(scope, JSON.stringify({ sectors }));
    const run = spawnSync(process.execPath, [scanner, '--root', directory, '--scope', scope], { encoding: 'utf8', shell: false });
    assert.equal(run.status, 2);
    const output = JSON.parse(run.stdout);
    assert.equal(output.status, 'BLOCKED_INCOMPLETE_21_SECTOR_SCOPE');
    assert.equal(output.sector_receipts.find((item) => item.seat_id === 'S16').locator_status, 'MISSING_LOCATOR');
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
