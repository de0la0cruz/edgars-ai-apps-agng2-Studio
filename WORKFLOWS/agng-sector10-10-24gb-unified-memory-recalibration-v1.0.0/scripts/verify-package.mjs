#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { resolve, relative, extname } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = resolve(new URL('..', import.meta.url).pathname);
const required = [
  'README.md', 'AGENTS_READ_FIRST.md', 'package.json',
  'config/sector-inventory.v1.json', 'config/memory-successor-policy.v1.json',
  'config/reference-classification.v1.json', 'config/known-16gb-bindings.v1.json',
  'config/critical-path-policy.v1.json',
  'prompts/S10_10_IDENTICAL_OWNER_RECALIBRATION_PROMPT.md',
  'workflows/ADOPTION_AND_ACTIVATION.md'
];
const failures = [];
function sha(bytes) { return createHash('sha256').update(bytes).digest('hex'); }
function walk(directory) {
  const output = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const absolute = resolve(directory, entry.name);
    if (entry.isDirectory()) output.push(...walk(absolute));
    else output.push(absolute);
  }
  return output;
}
for (const path of required) if (!existsSync(resolve(root, path))) failures.push(`MISSING:${path}`);
for (const file of walk(root)) {
  if (extname(file) === '.json') {
    try { JSON.parse(readFileSync(file, 'utf8')); } catch (error) { failures.push(`INVALID_JSON:${relative(root, file)}:${error.message}`); }
  }
  if (extname(file) === '.mjs') {
    const check = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8', shell: false });
    if (check.status !== 0) failures.push(`INVALID_JS:${relative(root, file)}:${check.stderr.trim()}`);
  }
}
try {
  const inventory = JSON.parse(readFileSync(resolve(root, 'config/sector-inventory.v1.json'), 'utf8'));
  if (inventory.count !== 21 || inventory.sectors.length !== 21 || new Set(inventory.sectors.map((item) => item.seat_id)).size !== 21) failures.push('INVENTORY_NOT_EXACTLY_21_UNIQUE_SEATS');
  const policy = JSON.parse(readFileSync(resolve(root, 'config/memory-successor-policy.v1.json'), 'utf8'));
  if (policy.successor_host.physical_memory_bytes_expected !== 25_769_803_776) failures.push('SUCCESSOR_MEMORY_NOT_24_GIB');
  if (!policy.interpretation.multiply_old_limits_by_1_5_forbidden) failures.push('BLIND_1_5_MULTIPLICATION_NOT_FORBIDDEN');
  if (policy.disk_policy.disk_as_planned_memory_tier) failures.push('DISK_INCORRECTLY_DECLARED_MEMORY_TIER');
} catch (error) { failures.push(`CONFIG_CROSSCHECK:${error.message}`); }

const manifestPath = resolve(root, 'MANIFEST.sha256.json');
if (existsSync(manifestPath)) {
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  if (manifest.entry_count !== manifest.entries.length) failures.push('MANIFEST_ENTRY_COUNT_MISMATCH');
  const manifested = new Set(manifest.entries.map((entry) => entry.path));
  const actual = new Set(walk(root).filter((file) => file !== manifestPath).map((file) => relative(root, file)));
  for (const path of actual) if (!manifested.has(path)) failures.push(`UNMANIFESTED_FILE:${path}`);
  for (const path of manifested) if (!actual.has(path)) failures.push(`MANIFESTED_FILE_ABSENT:${path}`);
  for (const entry of manifest.entries) {
    const target = resolve(root, entry.path);
    if (!existsSync(target)) failures.push(`MANIFEST_MISSING:${entry.path}`);
    else {
      const bytes = readFileSync(target);
      if (bytes.length !== entry.bytes || sha(bytes) !== entry.sha256) failures.push(`MANIFEST_DRIFT:${entry.path}`);
    }
  }
}
const result = {
  protocol: 'AGNG-SECTOR10.10-24GB-UNIFIED-MEMORY-RECALIBRATION/1.0.0',
  files: walk(root).length,
  failures,
  status: failures.length ? 'PACKAGE_VERIFICATION_FAILED' : 'PACKAGE_VERIFIED_RECALIBRATION_CANDIDATE_NOT_EXECUTED'
};
process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
process.exitCode = failures.length ? 1 : 0;
