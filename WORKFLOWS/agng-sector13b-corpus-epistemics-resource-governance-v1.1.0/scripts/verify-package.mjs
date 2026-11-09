#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isLiveIsolatedProfileProduct } from './live-intake-products.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const errors = [];

const required = [
  'README.md',
  'AGENTS_READ_FIRST.md',
  'config/artifact-lifecycle.v1.json',
  'config/context-evaluation-profile.v1.json',
  'config/control-modules.v1.json',
  'config/evidence-ontology-extension.v1.json',
  'config/frozen-probe-scoring-thresholds.v1.json',
  'config/integration-modes.v1.json',
  'config/resource-policy.template.json',
  'config/isolated-rase-source.v1.json',
  'docs/CONSTITUTIONAL_ADDENDUM.md',
  'docs/CONTEXT_EVALUATION_AND_RECURSION.md',
  'docs/HOST_RESOURCE_GOVERNANCE.md',
  'docs/INTEGRATION_AND_OPERATIONS.md',
  'docs/META_GAP_ANALYSIS.md',
  'docs/PHILOSOPHICAL_EPISTEMICS.md',
  'docs/RESEARCH_SOURCES.md',
  'examples/resource-admission.example.json',
  'machine/installation-plan.json',
  'prompts/CURRENT_SESSION_ADOPTION_TEMPLATE.md',
  'prompts/SECTOR13B_IDENTICAL_OWNER_STEERING_PROMPT.md',
  'schemas/activation-binding-receipt.schema.json',
  'schemas/argument-candidate.schema.json',
  'schemas/artifact-lifecycle-record.schema.json',
  'schemas/concept-sense-observation.schema.json',
  'schemas/context-envelope.schema.json',
  'schemas/corpus-witness.schema.json',
  'schemas/evaluation-receipt.schema.json',
  'schemas/frozen-probe-evaluation.schema.json',
  'schemas/frozen-probe-observations.schema.json',
  'schemas/frozen-probe-thresholds.schema.json',
  'schemas/isolated-profile.schema.json',
  'schemas/resource-admission-receipt.schema.json',
  'scripts/isolated-profile-run.mjs',
  'scripts/frozen-probe-evaluator.mjs',
  'scripts/isolated-rase-producer.mjs',
  'scripts/live-intake-products.mjs',
  'isolated-profiles/README.md',
  'workflows/META_CONTROL_RUN.md',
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
  const expectedPaths = files.filter((path) => path !== 'MANIFEST.sha256' && !isLiveIsolatedProfileProduct(path)).sort();
  if (JSON.stringify([...seen].sort()) !== JSON.stringify(expectedPaths)) {
    errors.push('manifest path set does not equal package path set');
  }
} catch (error) {
  errors.push(`cannot verify manifest: ${error.message}`);
}

const tests = spawnSync(process.execPath, ['--test', 'tests/contracts.test.mjs', 'tests/negative.test.mjs', 'tests/isolated-profile.test.mjs', 'tests/isolated-rase-producer.test.mjs', 'tests/frozen-probe-evaluator.test.mjs'], {
  cwd: root,
  encoding: 'utf8',
  shell: false
});
if (tests.status !== 0) errors.push(`contract tests failed: ${tests.stderr || tests.stdout}`);

const status = errors.length === 0
  ? 'PACKAGE_VERIFIED_FROZEN_PROBE_EVALUATOR_SUCCESSOR_CANDIDATE_NOT_ADOPTED'
  : 'PACKAGE_VERIFICATION_FAILED';
process.stdout.write(JSON.stringify({
  schema: 'agng.sector13b.package-verification.v1',
  status,
  ok: errors.length === 0,
  file_count: files.filter((path) => path !== 'MANIFEST.sha256' && !isLiveIsolatedProfileProduct(path)).length + 1,
  live_intake_products_excluded: files.filter(isLiveIsolatedProfileProduct).length,
  manifest_entries: files.filter((path) => path !== 'MANIFEST.sha256' && !isLiveIsolatedProfileProduct(path)).length,
  tests_passed: tests.status === 0,
  errors
}) + '\n');
if (errors.length) process.exitCode = 1;
