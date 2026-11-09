#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonicalLine } from '../src/canonical.mjs';
import {
  listPackageFiles,
  missingComponents,
  unexpectedComponents,
  validateDocumentationContracts,
  validateJsonFiles,
  validateLaunchdTemplates,
  validateMjsSyntax,
  validatePolicyAndRuntimeContracts,
  validateSchemaGraphAndFixtures,
  verifyManifest,
} from './package-lib.mjs';

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const allowIncomplete = process.argv.includes('--allow-incomplete');
const collectionErrors = [];
async function collectArray(label, operation) {
  try { return await operation(); }
  catch (error) { collectionErrors.push(`${label}: ${error.message}`); return []; }
}

const missing = await collectArray('FILES', () => missingComponents(packageRoot));
const unexpected = await collectArray('FILES', () => unexpectedComponents(packageRoot));
const jsonErrors = await collectArray('JSON', () => validateJsonFiles(packageRoot));
const contractErrors = await collectArray('CONTRACT', () => validatePolicyAndRuntimeContracts(packageRoot));
const documentationErrors = await collectArray('DOCS', () => validateDocumentationContracts(packageRoot));
const schemaErrors = await collectArray('SCHEMA', () => validateSchemaGraphAndFixtures(packageRoot));
const syntaxErrors = await collectArray('MJS_SYNTAX', () => validateMjsSyntax(packageRoot));
const launchdErrors = await collectArray('LAUNCHD', () => validateLaunchdTemplates(packageRoot));
let manifest;
try { manifest = await verifyManifest(packageRoot); }
catch (error) {
  manifest = { ok: false, missing: false, errors: [`cannot enumerate or verify package bytes: ${error.message}`] };
}
let tests;
try {
  const testFiles = (await readdir(resolve(packageRoot, 'tests')))
    .filter((name) => name.endsWith('.test.mjs'))
    .sort()
    .map((name) => `tests/${name}`);
  tests = spawnSync(process.execPath, ['--test', ...testFiles], {
    cwd: packageRoot,
    encoding: 'utf8',
    shell: false,
  });
} catch (error) {
  tests = { status: null, stdout: '', stderr: `cannot enumerate or execute tests: ${error.message}` };
}
const errors = [
  ...collectionErrors,
  ...unexpected.map((item) => `FILES: unexpected package artifact ${item}`),
  ...jsonErrors.map((item) => `JSON: ${item}`),
  ...contractErrors.map((item) => `CONTRACT: ${item}`),
  ...documentationErrors.map((item) => `DOCS: ${item}`),
  ...schemaErrors.map((item) => `SCHEMA: ${item}`),
  ...syntaxErrors.map((item) => `MJS_SYNTAX: ${item}`),
  ...launchdErrors.map((item) => `LAUNCHD: ${item}`),
  ...(tests.status === 0 ? [] : [`TESTS: ${tests.stderr || tests.stdout}`]),
  ...(manifest.ok ? [] : manifest.errors.map((item) => `MANIFEST: ${item}`)),
];
if (allowIncomplete && manifest.missing) {
  const index = errors.findIndex((item) => item.startsWith('MANIFEST:'));
  if (index >= 0) errors.splice(index, 1);
}
let fileCount = null;
try { fileCount = (await listPackageFiles(packageRoot, { includeManifest: true })).length; }
catch (error) {
  if (!errors.some((item) => item.includes(error.message))) errors.push(`FILES: cannot count package files: ${error.message}`);
}
const waiting = missing.length > 0 || (manifest.missing && allowIncomplete);
const ok = errors.length === 0 && missing.length === 0 && manifest.ok;
const status = ok
  ? 'PACKAGE_VERIFIED_CONSTITUTIONAL_SUCCESSOR_CANDIDATE_NOT_ACTIVE'
  : allowIncomplete && errors.length === 0
    ? 'WAITING_FOR_PARALLEL_COMPONENTS'
    : 'PACKAGE_VERIFICATION_FAILED';
const report = {
  schema: 'agng.sector14.package-verification.v1',
  status,
  ok,
  waiting,
  file_count: fileCount,
  missing_components: missing,
  unexpected_components: unexpected,
  manifest_present: !manifest.missing,
  mjs_syntax_passed: syntaxErrors.length === 0 && !collectionErrors.some((item) => item.startsWith('MJS_SYNTAX:')),
  launchd_templates_passed: launchdErrors.length === 0 && !collectionErrors.some((item) => item.startsWith('LAUNCHD:')),
  documentation_contracts_passed: documentationErrors.length === 0 && !collectionErrors.some((item) => item.startsWith('DOCS:')),
  tests_passed: tests.status === 0,
  errors,
};
process.stdout.write(canonicalLine(report));
if (!ok && !(allowIncomplete && errors.length === 0)) process.exitCode = 1;
