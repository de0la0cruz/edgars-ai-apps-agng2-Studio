#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const PACKAGE_ROOT = resolve(new URL('..', import.meta.url).pathname);
const INVENTORY = JSON.parse(readFileSync(resolve(PACKAGE_ROOT, 'config/sector-inventory.v1.json'), 'utf8'));

function sha(value) { return createHash('sha256').update(value).digest('hex'); }
function intersect(a, b) { const right = new Set(b); return a.some((value) => right.has(value)); }

function parseArgs(argv) {
  const args = { input: null, out: null };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--input') args.input = argv[++i];
    else if (argv[i] === '--out') args.out = argv[++i];
    else throw new Error(`Unknown argument: ${argv[i]}`);
  }
  if (!args.input) throw new Error('Usage: compile-critical-path.mjs --input <measured-21-sector-dag.json> [--out <new-file>]');
  return args;
}

function validate(input) {
  const required = INVENTORY.sectors.map((sector) => sector.seat_id);
  if (input.schema !== 'agng.sector10.10.critical-path-input.v1') throw new Error('Wrong input schema.');
  if (!Number.isInteger(input.admitted_working_set_bytes) || input.admitted_working_set_bytes <= 0) throw new Error('admitted_working_set_bytes must be a positive integer.');
  if (!Array.isArray(input.nodes) || input.nodes.length !== 21) throw new Error('Exactly 21 sector nodes are required.');
  const ids = input.nodes.map((node) => node.seat_id);
  if (new Set(ids).size !== 21 || !required.every((id) => ids.includes(id))) throw new Error('The 21 nodes must match the constitutional sector inventory exactly.');
  const idSet = new Set(ids);
  for (const node of input.nodes) {
    if (!Array.isArray(node.dependencies) || node.dependencies.some((dep) => !idSet.has(dep) || dep === node.seat_id)) throw new Error(`Invalid dependency for ${node.seat_id}.`);
    if (!Number.isInteger(node.measured_duration_ms) || node.measured_duration_ms < 0) throw new Error(`Invalid duration for ${node.seat_id}.`);
    if (!Number.isInteger(node.measured_peak_bytes) || node.measured_peak_bytes < 0) throw new Error(`Invalid peak for ${node.seat_id}.`);
    if (!/^[a-f0-9]{64}$/.test(node.receipt_sha256)) throw new Error(`Invalid receipt digest for ${node.seat_id}.`);
  }
}

function topo(nodes) {
  const byId = new Map(nodes.map((node) => [node.seat_id, node]));
  const indegree = new Map(nodes.map((node) => [node.seat_id, node.dependencies.length]));
  const children = new Map(nodes.map((node) => [node.seat_id, []]));
  for (const node of nodes) for (const dep of node.dependencies) children.get(dep).push(node.seat_id);
  const ready = [...indegree].filter(([, count]) => count === 0).map(([id]) => id).sort();
  const order = [];
  while (ready.length) {
    const id = ready.shift();
    order.push(id);
    for (const child of children.get(id).sort()) {
      indegree.set(child, indegree.get(child) - 1);
      if (indegree.get(child) === 0) ready.push(child);
    }
    ready.sort();
  }
  if (order.length !== nodes.length) throw new Error('Dependency graph contains a cycle.');
  return { order, byId };
}

function criticalPath(order, byId) {
  const total = new Map();
  const parent = new Map();
  for (const id of order) {
    const node = byId.get(id);
    let best = 0;
    let bestParent = null;
    for (const dep of node.dependencies) {
      if ((total.get(dep) ?? 0) > best) { best = total.get(dep); bestParent = dep; }
    }
    total.set(id, best + node.measured_duration_ms);
    parent.set(id, bestParent);
  }
  let end = order[0];
  for (const id of order) if ((total.get(id) ?? 0) > (total.get(end) ?? 0)) end = id;
  const path = [];
  for (let cursor = end; cursor; cursor = parent.get(cursor)) path.unshift(cursor);
  return { path, duration: total.get(end) ?? 0 };
}

function compileWaves(input, byId) {
  const completed = new Set(input.nodes.filter((node) => ['COMPLETE', 'HISTORICAL_SUPERSEDED'].includes(node.status)).map((node) => node.seat_id));
  const pending = new Set(input.nodes.filter((node) => node.status === 'READY').map((node) => node.seat_id));
  const blocked = input.nodes.filter((node) => !['READY', 'COMPLETE', 'HISTORICAL_SUPERSEDED'].includes(node.status)).map((node) => ({ seat_id: node.seat_id, reason: `STATUS_${node.status}` }));
  const waves = [];
  const reserved = input.reserved_resources ?? [];
  while (pending.size) {
    const candidates = [...pending].filter((id) => byId.get(id).dependencies.every((dep) => completed.has(dep))).sort((a, b) => byId.get(b).measured_duration_ms - byId.get(a).measured_duration_ms || a.localeCompare(b));
    if (!candidates.length) {
      for (const id of [...pending].sort()) blocked.push({ seat_id: id, reason: 'DEPENDENCY_NOT_REACHABLE_FROM_CURRENT_STATUS' });
      break;
    }
    const selected = [];
    let peak = 0;
    for (const id of candidates) {
      const node = byId.get(id);
      if (node.measured_peak_bytes > input.admitted_working_set_bytes) {
        blocked.push({ seat_id: id, reason: 'NODE_PEAK_EXCEEDS_ADMITTED_WORKING_SET' });
        pending.delete(id);
        continue;
      }
      if (intersect(node.exclusive_resources, reserved)) {
        blocked.push({ seat_id: id, reason: 'EXCLUSIVE_RESOURCE_RESERVED' });
        pending.delete(id);
        continue;
      }
      const conflict = selected.some((otherId) => {
        const other = byId.get(otherId);
        return intersect(node.exclusive_resources, other.exclusive_resources) || intersect(node.writer_surfaces, other.writer_surfaces);
      });
      if (!conflict && peak + node.measured_peak_bytes <= input.admitted_working_set_bytes) {
        selected.push(id);
        peak += node.measured_peak_bytes;
      }
    }
    if (!selected.length) continue;
    waves.push({ wave: waves.length + 1, nodes: selected.sort(), peak_sum_bytes: peak, duration_ms: Math.max(...selected.map((id) => byId.get(id).measured_duration_ms)) });
    for (const id of selected) { pending.delete(id); completed.add(id); }
  }
  return { waves, blocked };
}

const args = parseArgs(process.argv.slice(2));
const inputBytes = readFileSync(resolve(args.input));
const input = JSON.parse(inputBytes.toString('utf8'));
let output;
try {
  validate(input);
  const { order, byId } = topo(input.nodes);
  const critical = criticalPath(order, byId);
  const { waves, blocked } = compileWaves(input, byId);
  output = {
    schema: 'agng.sector10.10.critical-path-output.v1',
    input_sha256: sha(inputBytes),
    profile_id: input.profile_id,
    topological_order: order,
    critical_path: critical.path,
    critical_path_duration_ms: critical.duration,
    waves,
    blocked,
    status: blocked.some((item) => item.reason === 'NODE_PEAK_EXCEEDS_ADMITTED_WORKING_SET') ? 'BLOCKED_RESOURCE_PROFILE' : 'COMPILED_MEASURED_PLAN_NOT_EXECUTED'
  };
} catch (error) {
  output = {
    schema: 'agng.sector10.10.critical-path-output.v1',
    input_sha256: sha(inputBytes),
    profile_id: input.profile_id ?? 'UNKNOWN',
    topological_order: [],
    critical_path: [],
    critical_path_duration_ms: 0,
    waves: [],
    blocked: [{ seat_id: 'GRAPH', reason: error.message }],
    status: 'BLOCKED_INVALID_DAG'
  };
}
const rendered = `${JSON.stringify(output, null, 2)}\n`;
if (args.out) writeFileSync(resolve(args.out), rendered, { encoding: 'utf8', flag: 'wx' });
else process.stdout.write(rendered);
process.exitCode = output.status === 'COMPILED_MEASURED_PLAN_NOT_EXECUTED' ? 0 : 2;
