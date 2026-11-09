#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const errors = [];
const inventoryDigest = '7df237355acb5e7a13bdd317f3c5ae524e9166a752905261e146cabc72ccbacd';

const required = [
  'README.md', 'AGENTS_READ_FIRST.md', 'package.json', 'MANIFEST.sha256',
  'evidence/RASe Open Questions — Exhaustive Host Inventory.txt',
  'config/closure-register.v1.json', 'config/owner-decision-profile.v1.json',
  'config/overlap-groups.v1.json', 'config/standing-aporia-policy.v1.json',
  'config/parent-bindings.template.json', 'config/live-closure-plan.v1.json',
  'docs/CLOSURE_SEMANTICS.md', 'docs/DETERMINATIONS.md',
  'docs/LIVE_EVIDENCE_AND_MEASUREMENT.md', 'docs/PRECEDENCE_SUCCESSION_AND_GREEN.md',
  'docs/SECURITY_AND_NEGATIVE_GATES.md', 'docs/RECORD_HASHING.md',
  'machine/commissioning-profile.template.json', 'workflows/COMMISSIONING.md',
  'prompts/SECTOR16_IDENTICAL_OWNER_CLOSEOUT_PROMPT.md',
  'prompts/CURRENT_SESSION_ADOPTION_TEMPLATE.md',
  'schemas/closure-register.schema.json', 'schemas/row-result.schema.json',
  'schemas/evidence-completion.schema.json', 'schemas/measurement-receipt.schema.json',
  'schemas/source-index-successor.schema.json', 'schemas/live-closure-receipt.schema.json',
  'schemas/owner-decision-profile.schema.json',
  'scripts/generate-manifest.mjs', 'scripts/closure-compiler.mjs',
  'scripts/validate-live-receipt.mjs', 'scripts/verify-package.mjs',
  'tests/contracts.test.mjs', 'tests/negative.test.mjs'
];

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
async function walk(directory) {
  const output = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const absolute = resolve(directory, entry.name);
    if (entry.isDirectory()) output.push(...await walk(absolute));
    else output.push(relative(root, absolute).replaceAll('\\', '/'));
  }
  return output.sort();
}
const readJson = async (path) => JSON.parse(await readFile(resolve(root, path), 'utf8'));

let files = [];
try { files = await walk(root); }
catch (error) { errors.push(`cannot enumerate package: ${error.message}`); }
for (const path of required) if (!files.includes(path)) errors.push(`missing required file: ${path}`);

for (const path of files.filter((item) => item.endsWith('.json'))) {
  try { JSON.parse(await readFile(resolve(root, path), 'utf8')); }
  catch (error) { errors.push(`invalid JSON ${path}: ${error.message}`); }
}

try {
  const actual = sha256(await readFile(resolve(root, 'evidence/RASe Open Questions — Exhaustive Host Inventory.txt')));
  if (actual !== inventoryDigest) errors.push(`inventory digest mismatch: ${actual}`);
} catch (error) { errors.push(`inventory unavailable: ${error.message}`); }

try {
  const register = await readJson('config/closure-register.v1.json');
  const expected = [
    ...Array.from({ length: 77 }, (_, index) => `Q-${String(index + 1).padStart(3, '0')}`),
    ...Array.from({ length: 6 }, (_, index) => `G-${String(index + 1).padStart(3, '0')}`),
    ...Array.from({ length: 13 }, (_, index) => `H-${String(index + 1).padStart(3, '0')}`),
    'SYS-06', 'SYS-08', 'SYS-09', 'SYS-12', 'SYS-13', 'SYS-20', 'SYS-23', 'SYS-24'
  ].sort();
  const actual = register.rows.map((row) => row.id).sort();
  if (register.row_count !== 104 || register.rows.length !== 104 || new Set(actual).size !== 104) errors.push('closure register cardinality/uniqueness mismatch');
  if (JSON.stringify(actual) !== JSON.stringify(expected)) errors.push('closure register ID set mismatch');
  if (register.inventory_sha256 !== inventoryDigest) errors.push('closure register inventory binding mismatch');
  for (const row of register.rows) {
    if (/OPEN|DEFER|OUT_OF_SCOPE/.test(row.target)) errors.push(`nonterminal target: ${row.id}`);
    if (!['NONE', 'REGISTER_ONLY', 'SUCCESSOR_ONLY'].includes(row.mutation)) errors.push(`invalid mutation mode: ${row.id}`);
  }
} catch (error) { errors.push(`cannot validate closure register: ${error.message}`); }

try {
  const register = await readJson('config/closure-register.v1.json');
  const ids = new Set(register.rows.map((row) => row.id));
  const profile = await readJson('config/owner-decision-profile.v1.json');
  if (profile.decisions.length !== 20) errors.push('Owner decision profile must contain 20 decisions');
  if (new Set(profile.decisions.map((item) => item.id)).size !== 20) errors.push('duplicate Owner decision ID');
  for (const decision of profile.decisions) for (const id of decision.applies_to) if (!ids.has(id)) errors.push(`Owner decision references unknown row: ${id}`);
  const overlaps = await readJson('config/overlap-groups.v1.json');
  for (const group of overlaps.groups) for (const id of group.rows) if (!ids.has(id)) errors.push(`overlap references unknown row: ${id}`);
} catch (error) { errors.push(`cannot validate decision/overlap maps: ${error.message}`); }

for (const path of files.filter((item) => item.startsWith('schemas/') && item.endsWith('.json'))) {
  try {
    const schema = await readJson(path);
    if (schema.$schema !== 'https://json-schema.org/draft/2020-12/schema') errors.push(`schema is not draft 2020-12: ${path}`);
    if (schema.additionalProperties !== false) errors.push(`schema top level is not strict: ${path}`);
  } catch {}
}

try {
  const manifestText = await readFile(resolve(root, 'MANIFEST.sha256'), 'utf8');
  const seen = new Set();
  for (const line of manifestText.trim().split('\n')) {
    const match = /^([a-f0-9]{64})  (.+)$/.exec(line);
    if (!match) { errors.push(`malformed manifest line: ${line}`); continue; }
    const [, expected, path] = match;
    if (seen.has(path)) errors.push(`duplicate manifest path: ${path}`);
    seen.add(path);
    try {
      const actual = sha256(await readFile(resolve(root, path)));
      if (actual !== expected) errors.push(`manifest digest mismatch: ${path}`);
    } catch (error) { errors.push(`manifest path unavailable ${path}: ${error.message}`); }
  }
  const expectedPaths = files.filter((path) => path !== 'MANIFEST.sha256').sort();
  if (JSON.stringify([...seen].sort()) !== JSON.stringify(expectedPaths)) errors.push('manifest path set does not equal package path set');
} catch (error) { errors.push(`cannot verify manifest: ${error.message}`); }

const tests = spawnSync(process.execPath, ['--test', 'tests/contracts.test.mjs', 'tests/negative.test.mjs'], {
  cwd: root, encoding: 'utf8', shell: false
});
if (tests.status !== 0) errors.push(`contract tests failed: ${tests.stderr || tests.stdout}`);

const status = errors.length === 0
  ? 'PACKAGE_VERIFIED_CLOSEOUT_CANDIDATE_NOT_EXECUTED'
  : 'PACKAGE_VERIFICATION_FAILED';
process.stdout.write(`${JSON.stringify({
  schema: 'agng.sector16.package-verification.v1', status,
  ok: errors.length === 0, file_count: files.length,
  manifest_entries: Math.max(0, files.length - 1), tests_passed: tests.status === 0, errors
})}\n`);
if (errors.length) process.exitCode = 1;
