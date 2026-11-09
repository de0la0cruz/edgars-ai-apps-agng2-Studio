import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const readJson = async (path) => JSON.parse(await readFile(resolve(root, path), 'utf8'));

async function walk(directory) {
  const output = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const absolute = resolve(directory, entry.name);
    if (entry.isDirectory()) output.push(...await walk(absolute));
    else output.push(absolute);
  }
  return output;
}

test('Air cannot become approval root by stable identity', async () => {
  const authority = await readJson('config/authority-and-delegation.v1.json');
  for (const endpoint of authority.root_identities.filter((id) => id.startsWith('AIR/'))) {
    assert.ok(!authority.approval_offices.includes(endpoint));
  }
  assert.equal(authority.air_capabilities.aen_root, false);
});

test('M-GX remains capability-fenced while missing', async () => {
  const { requests } = await readJson('config/canonization-requests.v1.json');
  const request = requests.find((item) => item.request_id === 'CMR-MGX-OFFICE');
  assert.equal(request.capability_while_open, 'NO_MGX_EXECUTION_OR_IDENTITY_CLAIM');
  assert.equal(request.recommended_option, 'EPHEMERAL_MAINTENANCE_OFFICE');
});

test('293 is a candidate observation, not hard-coded source authority', async () => {
  const prompt = await readFile(resolve(root, 'prompts/SECTOR14_2_IDENTICAL_OWNER_STEERING_PROMPT.md'), 'utf8');
  const register = await readFile(resolve(root, 'docs/APORIA_REGISTER.md'), 'utf8');
  assert.match(prompt, /293.*observation.*without.*exact source-successor receipt/is);
  assert.match(register, /293 documents.*candidate observation/is);
});

test('Local TEE wording always carries the assurance token in the same file', async () => {
  const token = 'HOST_ASSISTED_HARDWARE_BACKED_ATTESTATION_NOT_CONFIDENTIAL_TEE';
  const files = await walk(root);
  for (const file of files.filter((path) => /\.(md|json|mjs)$/.test(path))) {
    const text = await readFile(file, 'utf8');
    if (text.includes('Local TEE')) assert.ok(text.includes(token), file);
  }
});

test('offline portal completion is schema-forbidden', async () => {
  const schema = await readJson('schemas/portal-job-state.schema.json');
  const rule = schema.allOf.find((item) => item.if?.properties?.mini_reachable?.const === false);
  assert.equal(rule.then.properties.state.not.const, 'COMPLETED');
});

test('claim lineage cannot self-promote to canonical authority', async () => {
  const schema = await readJson('schemas/claim-lineage.schema.json');
  assert.equal(schema.properties.canonical_authority.const, false);
  assert.ok(!schema.properties.claim_status.enum.includes('SOURCE_EXPLICIT'));
});

test('public commitment envelope has an allowlisted public shape', async () => {
  const schema = await readJson('schemas/commitment-envelope.schema.json');
  assert.equal(schema.properties.public_fields.additionalProperties, false);
  assert.deepEqual(schema.properties.public_fields.required, ['protocol', 'commitment_version']);
  assert.ok(!Object.hasOwn(schema.properties.public_fields.properties, 'private_event_digest'));
  assert.ok(!Object.hasOwn(schema.properties.public_fields.properties, 'salt'));
});

test('delegation permits are finite and revocable', async () => {
  const schema = await readJson('schemas/delegation-permit.schema.json');
  for (const field of ['max_uses', 'expires_at_utc', 'revocation_state', 'input_digest_set_sha256']) {
    assert.ok(schema.required.includes(field));
  }
});

test('source succession preserves predecessor and successor', async () => {
  const schema = await readJson('schemas/source-successor-receipt.schema.json');
  assert.ok(schema.required.includes('predecessor_manifest_sha256'));
  assert.ok(schema.required.includes('successor_manifest_sha256'));
  assert.ok(schema.required.includes('owner_ratification_sha256'));
});

test('takeover cannot omit fencing and predecessor state', async () => {
  const schema = await readJson('schemas/takeover-receipt.schema.json');
  assert.ok(schema.required.includes('prior_fence'));
  assert.ok(schema.required.includes('successor_fence'));
  assert.ok(schema.required.includes('predecessor_state'));
  assert.ok(schema.required.includes('outstanding_effect_quarantine_sha256'));
});

test('permanent aporias cannot declare closed', async () => {
  const { records } = await readJson('config/aporia-register.v1.json');
  for (const id of ['APORIA-08', 'APORIA-20']) {
    const record = records.find((item) => item.aporia_id === id);
    assert.equal(record.disposition, 'PERMANENT_APORIA_PRESERVED');
    assert.match(record.terminal, /OPEN/);
  }
});

test('invariants reject authority movement and universal writer', async () => {
  const register = await readJson('config/invariant-topologies.v1.json');
  const inv3 = register.invariants.find((item) => item.invariant_id === 'INV-03');
  const inv4 = register.invariants.find((item) => item.invariant_id === 'INV-04');
  assert.ok(inv3.forbids.includes('silent approval transfer'));
  assert.ok(inv4.forbids.includes('universal writer claim'));
});

test('UNKNOWN cannot decay through timeout', async () => {
  const register = await readJson('config/invariant-topologies.v1.json');
  const inv = register.invariants.find((item) => item.invariant_id === 'INV-16');
  assert.match(inv.formula, /UNKNOWN/);
  assert.ok(inv.forbids.includes('timeout epistemic collapse'));
});

test('fan-in cannot bypass isolation or flatten evidence', async () => {
  const register = await readJson('config/invariant-topologies.v1.json');
  const inv10 = register.invariants.find((item) => item.invariant_id === 'INV-10');
  const inv11 = register.invariants.find((item) => item.invariant_id === 'INV-11');
  assert.ok(inv10.forbids.includes('hidden cross-tier input'));
  assert.ok(inv11.forbids.includes('evidence flattening'));
});

test('safety preserves a lawful terminal and authority remains acyclic', async () => {
  const register = await readJson('config/invariant-topologies.v1.json');
  const inv17 = register.invariants.find((item) => item.invariant_id === 'INV-17');
  const inv18 = register.invariants.find((item) => item.invariant_id === 'INV-18');
  assert.ok(inv17.forbids.includes('safety by universal deadlock'));
  assert.ok(inv18.forbids.includes('self-binding digest'));
});

test('no fictional backfill and archive changes readiness', async () => {
  const register = await readJson('config/invariant-topologies.v1.json');
  const inv23 = register.invariants.find((item) => item.invariant_id === 'INV-23');
  const inv24 = register.invariants.find((item) => item.invariant_id === 'INV-24');
  assert.ok(inv23.forbids.includes('backfilled attestation'));
  assert.ok(inv24.requires.includes('ready-set integration'));
});

test('package language rejects collapse equations', async () => {
  const readme = await readFile(resolve(root, 'README.md'), 'utf8');
  for (const equation of ['RESOLUTION != COLLAPSE', 'UNKNOWN_CANONICAL_FACT != FREELY_INFERABLE_FACT', 'FORMAL_COMPLETION != GENERATIVE_YIELD']) {
    assert.ok(readme.includes(equation));
  }
});
