#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const args = process.argv.slice(2);
const getArg = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const registerPath = getArg('--register');
const resultsPath = getArg('--results');
const outPath = getArg('--out');

if (!registerPath || !resultsPath || !outPath) {
  process.stderr.write('usage: closure-compiler.mjs --register <file> --results <directory> --out <file>\n');
  process.exit(2);
}

const canonical = (value) => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
};
const sha256 = (value) => createHash('sha256').update(value).digest('hex');

async function walk(directory) {
  const paths = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const absolute = resolve(directory, entry.name);
    if (entry.isDirectory()) paths.push(...await walk(absolute));
    else if (entry.name.endsWith('.json')) paths.push(absolute);
  }
  return paths.sort();
}

const targetStatuses = {
  CLOSED_BY_RULE: new Set(['CLOSED_RULE_APPLIED']),
  CLOSED_BY_DISTINCTION: new Set(['CLOSED_DISTINCTION_PRESERVED']),
  CLOSED_BY_NEGATIVE_DECISION: new Set(['CLOSED_NEGATIVE_DECISION']),
  CLOSED_BY_OWNER_RATIFICATION: new Set(['CLOSED_OWNER_RATIFIED']),
  CLOSED_BY_LIVE_EVIDENCE: new Set([
    'CLOSED_EVIDENCE_FOUND', 'CLOSED_EVIDENCE_ABSENT', 'CLOSED_RELATION_NOT_ADMITTED',
    'CLOSED_CLAIMED_NOT_VERIFIED', 'CLOSED_EXACT_DUPLICATE', 'CLOSED_DISTINCT_BLOCKS',
    'CLOSED_HISTORICAL_ONLY'
  ]),
  CLOSED_WITH_CAPABILITY_FENCE: new Set(['CLOSED_CAPABILITY_FENCED', 'CLOSED_UNKNOWN_EFFECT_QUARANTINED']),
  CLOSED_AS_PERMANENT_APORIA: new Set(['CLOSED_PERMANENT_APORIA_PRESERVED']),
  CLOSED_AS_DUPLICATE_SCOPE: new Set(['CLOSED_DUPLICATE_SCOPE']),
  CLOSED_AS_HISTORICAL: new Set(['CLOSED_HISTORICAL_ONLY'])
};

const errors = [];
let register;
let registerBytes;
try {
  registerBytes = await readFile(resolve(registerPath));
  register = JSON.parse(registerBytes);
} catch (error) {
  process.stderr.write(`cannot read register: ${error.message}\n`);
  process.exit(2);
}

const registerDigest = sha256(registerBytes);
const expected = new Map(register.rows.map((row) => [row.id, row]));
if (expected.size !== 104 || register.rows.length !== 104) errors.push('register is not exactly 104 unique rows');

const found = new Map();
const conflicts = new Set();
const failures = [];
const invalidIds = new Set();
let files = [];
try { files = await walk(resolve(resultsPath)); }
catch (error) { errors.push(`cannot enumerate results: ${error.message}`); }

for (const path of files) {
  let result;
  try { result = JSON.parse(await readFile(path, 'utf8')); }
  catch (error) { failures.push(`${path}: invalid JSON: ${error.message}`); continue; }
  if (result.schema !== 'agng.sector16.row-result.v1') continue;
  if (!expected.has(result.row_id)) { failures.push(`${path}: unknown row_id ${result.row_id}`); continue; }
  if (found.has(result.row_id)) { conflicts.add(result.row_id); continue; }
  found.set(result.row_id, { result, path });
}

for (const [id, row] of expected) {
  const entry = found.get(id);
  if (!entry) continue;
  const { result, path } = entry;
  const localErrors = [];
  if (result.protocol !== register.protocol) localErrors.push('protocol mismatch');
  if (result.cluster !== row.cluster) localErrors.push('cluster mismatch');
  if (!targetStatuses[row.target]?.has(result.terminal_status)) localErrors.push(`status ${result.terminal_status} incompatible with ${row.target}`);
  if (/OPEN|DEFER|TODO|OUT_OF_SCOPE/.test(String(result.terminal_status))) localErrors.push('nonterminal status');
  if (!Array.isArray(result.evidence) || result.evidence.length < 1) localErrors.push('missing evidence');
  if (!result.lineage || result.lineage.inventory_sha256 !== register.inventory_sha256) localErrors.push('inventory lineage mismatch');
  if (!result.lineage || result.lineage.closure_register_sha256 !== registerDigest) localErrors.push('register lineage mismatch');
  if (!result.lineage?.source_snapshot_id) localErrors.push('missing source snapshot');
  if (!result.authority?.producer || !result.authority?.verifier || !result.authority?.approver) localErrors.push('missing authority offices');
  if (result.authority?.producer === result.authority?.verifier) localErrors.push('origin is sole verifier');
  if (!/^MINI\/(A0|C0|G0)$/.test(result.authority?.approver ?? '')) localErrors.push('non-Mini approver');
  const payload = structuredClone(result);
  delete payload.content_sha256;
  const computed = sha256(canonical(payload));
  if (computed !== result.content_sha256) localErrors.push('content_sha256 mismatch');
  if (localErrors.length) {
    invalidIds.add(id);
    failures.push(`${path}: ${localErrors.join('; ')}`);
  }
}

const missing = [...expected.keys()].filter((id) => !found.has(id));
const terminal = [...found.keys()].filter((id) => !conflicts.has(id) && !invalidIds.has(id)).length;
const summary = {
  schema: 'agng.sector16.closeout-summary.v1',
  protocol: register.protocol,
  status: terminal === 104 && missing.length === 0 && conflicts.size === 0 && failures.length === 0 && errors.length === 0
    ? 'ALL_104_TERMINAL_VALIDATED'
    : 'CLOSEOUT_INCOMPLETE',
  register_sha256: registerDigest,
  inventory_sha256: register.inventory_sha256,
  counts: {
    inventory: 104,
    terminal,
    open: missing.length,
    deferred: 0,
    conflicts: conflicts.size,
    failures: failures.length + errors.length
  },
  missing,
  conflicting: [...conflicts].sort(),
  errors: [...errors, ...failures]
};

await writeFile(resolve(outPath), `${JSON.stringify(summary, null, 2)}\n`, { mode: 0o644 });
process.stdout.write(`inventory=104 terminal=${summary.counts.terminal} open=${summary.counts.open} deferred=0 conflicts=${summary.counts.conflicts} failures=${summary.counts.failures}\n`);
if (summary.status !== 'ALL_104_TERMINAL_VALIDATED') process.exitCode = 1;
