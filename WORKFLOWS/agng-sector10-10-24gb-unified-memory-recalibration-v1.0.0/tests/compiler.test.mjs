import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = resolve(new URL('..', import.meta.url).pathname);
const compiler = resolve(root, 'scripts/compile-critical-path.mjs');
const seats = ['S01','S02','S03','S04','S05','S06','S07','S08','S09','S10','S11','S12','S12A','S12.5A','S13','S14','S14.2','S15A','S15B','S13B','S16'];
const digest = 'a'.repeat(64);

function node(seat_id, overrides = {}) {
  return {
    seat_id,
    status: 'COMPLETE',
    dependencies: [],
    measured_duration_ms: 10,
    measured_peak_bytes: 100,
    exclusive_resources: [],
    writer_surfaces: [],
    effect_class: 'NONE',
    receipt_sha256: digest,
    ...overrides
  };
}

function invoke(input) {
  const directory = mkdtempSync(resolve(tmpdir(), 's10-10-compiler-'));
  try {
    const path = resolve(directory, 'input.json');
    writeFileSync(path, `${JSON.stringify(input)}\n`);
    const run = spawnSync(process.execPath, [compiler, '--input', path], { encoding: 'utf8', shell: false });
    return { run, output: JSON.parse(run.stdout) };
  } finally { rmSync(directory, { recursive: true, force: true }); }
}

function input(nodes) {
  return {
    schema: 'agng.sector10.10.critical-path-input.v1',
    profile_id: 'TEST_24GIB_PROFILE',
    admitted_working_set_bytes: 1_000,
    reserved_resources: [],
    nodes
  };
}

test('compiler accepts exactly 21 measured sector nodes and computes dependency path', () => {
  const nodes = seats.map((seat, index) => node(seat, { dependencies: index ? [seats[index - 1]] : [], measured_duration_ms: index + 1 }));
  const { run, output } = invoke(input(nodes));
  assert.equal(run.status, 0);
  assert.equal(output.status, 'COMPILED_MEASURED_PLAN_NOT_EXECUTED');
  assert.equal(output.topological_order.length, 21);
  assert.deepEqual(output.critical_path, seats);
  assert.equal(output.critical_path_duration_ms, 231);
});

test('compiler serializes nodes that share one writer surface', () => {
  const nodes = seats.map((seat) => node(seat));
  nodes[0] = node('S01', { status: 'READY', writer_surfaces: ['AEN_LEDGER'], measured_peak_bytes: 400 });
  nodes[1] = node('S02', { status: 'READY', writer_surfaces: ['AEN_LEDGER'], measured_peak_bytes: 400 });
  const { output } = invoke(input(nodes));
  assert.equal(output.waves.length, 2);
  assert.equal(output.waves[0].nodes.length, 1);
  assert.equal(output.waves[1].nodes.length, 1);
});

test('compiler rejects a missing constitutional sector seat', () => {
  const { run, output } = invoke(input(seats.slice(0, 20).map((seat) => node(seat))));
  assert.equal(run.status, 2);
  assert.equal(output.status, 'BLOCKED_INVALID_DAG');
  assert.match(output.blocked[0].reason, /Exactly 21/);
});

test('compiler rejects cyclic authority or dependency paths', () => {
  const nodes = seats.map((seat) => node(seat));
  nodes[0].dependencies = ['S02'];
  nodes[1].dependencies = ['S01'];
  const { run, output } = invoke(input(nodes));
  assert.equal(run.status, 2);
  assert.equal(output.status, 'BLOCKED_INVALID_DAG');
  assert.match(output.blocked[0].reason, /cycle/i);
});

test('compiler blocks a node whose measured peak exceeds the admitted working set', () => {
  const nodes = seats.map((seat) => node(seat));
  nodes[0] = node('S01', { status: 'READY', measured_peak_bytes: 1_001 });
  const { run, output } = invoke(input(nodes));
  assert.equal(run.status, 2);
  assert.equal(output.status, 'BLOCKED_RESOURCE_PROFILE');
  assert.equal(output.blocked[0].reason, 'NODE_PEAK_EXCEEDS_ADMITTED_WORKING_SET');
});
