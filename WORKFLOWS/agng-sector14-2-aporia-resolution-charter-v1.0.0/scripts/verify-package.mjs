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
  'config/aporia-register.v1.json',
  'config/authority-and-delegation.v1.json',
  'config/canonization-requests.v1.json',
  'config/edge-status-ontology.v1.json',
  'config/invariant-topologies.v1.json',
  'config/lease-classes.v1.json',
  'config/portal-state-machine.v1.json',
  'config/terminology-map.v1.json',
  'docs/APORIA_REGISTER.md',
  'docs/CONSTITUTIONAL_ADDENDUM.md',
  'docs/EVIDENCE_GRAPH_AND_GENERATIVITY.md',
  'docs/INVARIANT_TOPOLOGIES.md',
  'docs/MEASUREMENT_AND_ACCEPTANCE.md',
  'docs/PORTAL_TEE_PRIVACY_AND_AUTOMATION.md',
  'docs/RESEARCH_SOURCES.md',
  'docs/SUCCESSION_SOURCE_AND_LEASES.md',
  'docs/TOPOLOGY_AND_AUTHORITY.md',
  'machine/installation-plan.json',
  'prompts/CURRENT_SESSION_ADOPTION_TEMPLATE.md',
  'prompts/SECTOR14_2_IDENTICAL_OWNER_STEERING_PROMPT.md',
  'schemas/activation-receipt.schema.json',
  'schemas/aporia-resolution-record.schema.json',
  'schemas/canonization-request.schema.json',
  'schemas/claim-lineage.schema.json',
  'schemas/commitment-envelope.schema.json',
  'schemas/delegation-permit.schema.json',
  'schemas/lease-record.schema.json',
  'schemas/portal-job-state.schema.json',
  'schemas/source-successor-receipt.schema.json',
  'schemas/system-invariant.schema.json',
  'schemas/takeover-receipt.schema.json',
  'workflows/ADOPTION_AND_ACTIVATION.md',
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

const tests = spawnSync(process.execPath, ['--test', 'tests/contracts.test.mjs', 'tests/negative.test.mjs'], {
  cwd: root,
  encoding: 'utf8',
  shell: false
});
if (tests.status !== 0) errors.push(`contract tests failed: ${tests.stderr || tests.stdout}`);

const status = errors.length === 0
  ? 'PACKAGE_VERIFIED_CONSTITUTIONAL_CLARIFICATION_CANDIDATE_NOT_ADOPTED'
  : 'PACKAGE_VERIFICATION_FAILED';
process.stdout.write(JSON.stringify({
  schema: 'agng.sector14.2.package-verification.v1',
  status,
  ok: errors.length === 0,
  file_count: files.length,
  manifest_entries: Math.max(0, files.length - 1),
  tests_passed: tests.status === 0,
  errors
}) + '\n');
if (errors.length) process.exitCode = 1;
