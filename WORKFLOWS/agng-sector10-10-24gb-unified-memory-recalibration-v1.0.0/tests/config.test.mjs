import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(new URL('..', import.meta.url).pathname);
const readJson = (path) => JSON.parse(readFileSync(resolve(root, path), 'utf8'));

test('inventory contains the exact 21 unique Owner-supplied seats', () => {
  const inventory = readJson('config/sector-inventory.v1.json');
  const expected = ['S01','S02','S03','S04','S05','S06','S07','S08','S09','S10','S11','S12','S12A','S12.5A','S13','S14','S14.2','S15A','S15B','S13B','S16'];
  assert.equal(inventory.count, 21);
  assert.deepEqual(inventory.sectors.map((item) => item.seat_id), expected);
  assert.equal(new Set(expected).size, 21);
});

test('successor binds exact 24 GiB while preserving 16 GiB as predecessor history', () => {
  const policy = readJson('config/memory-successor-policy.v1.json');
  assert.equal(policy.predecessor_assumption.physical_memory_bytes, 17_179_869_184);
  assert.equal(policy.successor_host.physical_memory_bytes_expected, 25_769_803_776);
  assert.equal(policy.successor_host.must_equal_live_sysctl_hw_memsize, true);
  assert.match(policy.predecessor_assumption.disposition, /SUPERSEDED_NOT_REWRITTEN/);
});

test('capacity does not imply 1.5x scaling, dedicated VRAM, or disk memory', () => {
  const policy = readJson('config/memory-successor-policy.v1.json');
  assert.equal(policy.interpretation.multiply_old_limits_by_1_5_forbidden, true);
  assert.equal(policy.interpretation.allocate_all_physical_memory_forbidden, true);
  assert.equal(policy.interpretation.physical_capacity_is_not_dedicated_vram, true);
  assert.equal(policy.disk_policy.disk_as_planned_memory_tier, false);
  assert.equal(policy.disk_policy.disable_macos_swap, false);
});

test('Sector 14 low-footprint caps do not auto-expand', () => {
  const caps = readJson('config/memory-successor-policy.v1.json').standing_low_footprint_caps;
  assert.equal(caps.sector14_coordinator_target_bytes, 64 * 1024 * 1024);
  assert.equal(caps.sector14_docker_verifier_limit_bytes, 128 * 1024 * 1024);
  assert.match(caps.rule, /does not automatically enlarge/i);
});

test('all JSON package artifacts parse', () => {
  for (const directory of ['config', 'examples', 'machine', 'schemas']) {
    for (const file of readdirSync(resolve(root, directory))) {
      if (file.endsWith('.json')) assert.doesNotThrow(() => readJson(`${directory}/${file}`), `${directory}/${file}`);
    }
  }
});
