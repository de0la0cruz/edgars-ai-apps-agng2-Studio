#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const errors = [];

const required = [
  'README.md',
  'AGENTS_READ_FIRST.md',
  'INSTRUCTION.md',
  'INBOX_APP_INSTRUCTION_SET.md',
  'SEATED_AS_ROW_25.PENDING_MAP_ADD.md',
  'docs/PROTOCOL.md',
  'docs/SURFACES.md',
  'docs/LENS_VS_RECORD.md',
  'docs/TRACKER_ADAPTER.md',
  'docs/STEAL.md',
  'docs/EDGES.md',
  'machine/protocol.v1.json',
  'machine/edges.v1.json',
  'machine/tracker-adapter.v1.json',
  'machine/state-machine.v1.json',
  'schemas/message.schema.json',
  'schemas/capsule.schema.json',
  'schemas/link.schema.json',
  'schemas/attestation.schema.json',
  'schemas/permit.schema.json',
  'src/dispatch.mjs',
  'src/custody.mjs',
  'src/projection.mjs',
  'src/quarantine.mjs',
  'src/permit.mjs',
  'src/parse.mjs',
  'src/delivery.mjs',
  'tests/edges.test.mjs',
  'machine/projection.v1.json',
  'package.json',
  'MANIFEST.sha256'
];

async function walk(directory) {
  const output = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const absolute = resolve(directory, entry.name);
    if (entry.isDirectory()) output.push(...await walk(absolute));
    else output.push(relative(root, absolute).replaceAll('\\', '/'));
  }
  return output.sort();
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

let files = [];
try { files = await walk(root); }
catch (error) { errors.push(`cannot enumerate package: ${error.message}`); }

for (const path of required) {
  if (!files.includes(path)) errors.push(`missing required file: ${path}`);
}

for (const path of files.filter((item) => item.endsWith('.json'))) {
  try { JSON.parse(await readFile(resolve(root, path), 'utf8')); }
  catch (error) { errors.push(`invalid JSON ${path}: ${error.message}`); }
}

for (const path of files.filter((item) => item.startsWith('schemas/') && item.endsWith('.json'))) {
  try {
    const schema = JSON.parse(await readFile(resolve(root, path), 'utf8'));
    if (schema.$schema !== 'https://json-schema.org/draft/2020-12/schema') {
      errors.push(`schema is not draft 2020-12: ${path}`);
    }
    if (schema.additionalProperties !== false) {
      errors.push(`schema top level is not strict: ${path}`);
    }
  } catch {}
}

try {
  const protocol = JSON.parse(await readFile(resolve(root, 'machine/protocol.v1.json'), 'utf8'));
  const adapter = JSON.parse(await readFile(resolve(root, 'machine/tracker-adapter.v1.json'), 'utf8'));
  if (protocol.isFourthBus !== false) errors.push('protocol claims a fourth bus');
  if (protocol.isV8Seat !== false || protocol.isS09Cosmos !== false) errors.push('protocol claims a seat');
  if (adapter.forumIsDispatchable !== false) errors.push('forum must not be dispatchable');
  if (adapter.visibilityEstablishesAenAuthority !== false) errors.push('visibility must not establish AEN authority');
  if (protocol.unknownEffectQuarantines !== true) errors.push('unknown effects must quarantine');
  if (protocol.oneShotCapsulePermits !== true) errors.push('capsule permits must be one-shot');
  if (protocol.s11ReceiptEstablishesAenAuthority !== false) errors.push('S11 receipt must not establish AEN');
  const edges = JSON.parse(await readFile(resolve(root, 'machine/edges.v1.json'), 'utf8'));
  if (edges.deliveryPlanes.inventedBusError !== 'ERR_FOURTH_BUS') errors.push('invented bus error token missing');
  const projection = JSON.parse(await readFile(resolve(root, 'machine/projection.v1.json'), 'utf8'));
  if (projection.restrictedIsGloballyVisible !== true) errors.push('restricted must remain globally visible');
  if (projection.publicTopologyWithoutLeakingRestrictedContent !== true) errors.push('restricted body must not leak');
  if (projection.unauthorizedBodyError !== 'ERR_RESTRICTED_BODY') errors.push('restricted body error token missing');
} catch (error) {
  errors.push(`machine files: ${error.message}`);
}

try {
  const manifestText = await readFile(resolve(root, 'MANIFEST.sha256'), 'utf8');
  const seen = new Set();
  for (const line of manifestText.trim().split('\n')) {
    const match = /^([a-f0-9]{64})  (.+)$/.exec(line);
    if (!match) {
      errors.push(`malformed manifest line: ${line}`);
      continue;
    }
    const [, expected, path] = match;
    if (seen.has(path)) errors.push(`duplicate manifest path: ${path}`);
    seen.add(path);
    try {
      const actual = sha256(await readFile(resolve(root, path)));
      if (actual !== expected) errors.push(`manifest digest mismatch: ${path}`);
    } catch (error) {
      errors.push(`manifest path unavailable ${path}: ${error.message}`);
    }
  }
  const expectedPaths = files.filter((path) => path !== 'MANIFEST.sha256').sort();
  if (JSON.stringify([...seen].sort()) !== JSON.stringify(expectedPaths)) {
    errors.push('manifest path set does not equal package path set');
  }
} catch (error) {
  errors.push(`cannot verify manifest: ${error.message}`);
}

const tests = spawnSync(process.execPath, ['--test', 'tests/adapter.test.mjs', 'tests/custody.test.mjs', 'tests/contracts.test.mjs', 'tests/projection.test.mjs', 'tests/edges.test.mjs'], {
  cwd: root,
  encoding: 'utf8',
  shell: false
});
if (tests.status !== 0) errors.push(`contract tests failed: ${tests.stderr || tests.stdout}`);

const status = errors.length === 0
  ? 'COSMOS_IL_PROJECTION_ORCHESTRATION_LAYER_NOT_GREEN'
  : 'PACKAGE_VERIFICATION_FAILED';
process.stdout.write(JSON.stringify({
  schema: 'agng.cosmos-il.package-verification.v1',
  status,
  ok: errors.length === 0,
  live: false,
  green: false,
  file_count: files.length,
  tests_passed: tests.status === 0,
  errors
}) + '\n');
if (errors.length) process.exitCode = 1;
