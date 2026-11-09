import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const readJson = async (path) => JSON.parse(await readFile(resolve(root, path), 'utf8'));
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

test('embedded inventory is byte-bound to the supplied 104-row input', async () => {
  const bytes = await readFile(resolve(root, 'evidence/RASe Open Questions — Exhaustive Host Inventory.txt'));
  assert.equal(sha256(bytes), '7df237355acb5e7a13bdd317f3c5ae524e9166a752905261e146cabc72ccbacd');
});

test('closure register contains the exact 104 row identities once', async () => {
  const register = await readJson('config/closure-register.v1.json');
  const expected = [
    ...Array.from({ length: 77 }, (_, index) => `Q-${String(index + 1).padStart(3, '0')}`),
    ...Array.from({ length: 6 }, (_, index) => `G-${String(index + 1).padStart(3, '0')}`),
    ...Array.from({ length: 13 }, (_, index) => `H-${String(index + 1).padStart(3, '0')}`),
    'SYS-06', 'SYS-08', 'SYS-09', 'SYS-12', 'SYS-13', 'SYS-20', 'SYS-23', 'SYS-24'
  ].sort();
  assert.equal(register.row_count, 104);
  assert.equal(register.rows.length, 104);
  assert.deepEqual(register.rows.map((row) => row.id).sort(), expected);
  assert.equal(new Set(register.rows.map((row) => row.id)).size, 104);
  assert.deepEqual(
    Object.fromEntries(['Q', 'G', 'H', 'SYS'].map((kind) => [kind, register.rows.filter((row) => row.kind === kind).length])),
    { Q: 77, G: 6, H: 13, SYS: 8 }
  );
});

test('no register target can leave an operational question open', async () => {
  const register = await readJson('config/closure-register.v1.json');
  const allowedTargets = new Set([
    'CLOSED_BY_RULE', 'CLOSED_BY_DISTINCTION', 'CLOSED_BY_NEGATIVE_DECISION',
    'CLOSED_BY_OWNER_RATIFICATION', 'CLOSED_BY_LIVE_EVIDENCE',
    'CLOSED_WITH_CAPABILITY_FENCE', 'CLOSED_AS_PERMANENT_APORIA',
    'CLOSED_AS_DUPLICATE_SCOPE', 'CLOSED_AS_HISTORICAL'
  ]);
  for (const row of register.rows) {
    assert.ok(allowedTargets.has(row.target), row.id);
    assert.doesNotMatch(row.target, /OPEN|DEFER|OUT_OF_SCOPE/);
    assert.ok(row.determination.length >= 20, row.id);
  }
  assert.equal(register.no_defer, true);
  assert.equal(register.no_open_success, true);
});

test('permanent aporia inventory subset is exact and remains terminal', async () => {
  const register = await readJson('config/closure-register.v1.json');
  assert.deepEqual(
    register.rows.filter((row) => row.target === 'CLOSED_AS_PERMANENT_APORIA').map((row) => row.id),
    ['Q-001', 'Q-003', 'Q-006', 'Q-043', 'Q-044', 'Q-045', 'SYS-08', 'SYS-20']
  );
  const policy = await readJson('config/standing-aporia-policy.v1.json');
  assert.equal(policy.disposition, 'TERMINAL_PRESERVED_NOT_ACTIONABLE_OPEN_WORK');
  assert.deepEqual(policy.classes.map((item) => item.id), ['A-SR', 'A-RD', 'A-SYS', 'A-ENG', 'A-KOAN-SEAM', 'A-KOAN-W2']);
});

test('Owner decisions are a single bounded 20-decision batch', async () => {
  const register = await readJson('config/closure-register.v1.json');
  const ids = new Set(register.rows.map((row) => row.id));
  const profile = await readJson('config/owner-decision-profile.v1.json');
  assert.equal(profile.decision_profile_id, 'S16-OWNER-BATCH-001');
  assert.equal(profile.decisions.length, 20);
  assert.equal(new Set(profile.decisions.map((item) => item.id)).size, 20);
  for (const decision of profile.decisions) {
    for (const id of decision.applies_to) assert.ok(ids.has(id), `${decision.id}:${id}`);
  }
  const covered = new Set(profile.decisions.flatMap((decision) => decision.applies_to));
  for (const row of register.rows.filter((item) => item.evidence_mode === 'OWNER_RATIFICATION')) {
    assert.ok(covered.has(row.id), `Owner ratification row is not in batch: ${row.id}`);
  }
  for (const forbidden of ['public posting', 'Query 057 reconstruction or rerun', 'Air or child approval authority', 'fictional attestation backfill']) {
    assert.ok(profile.expressly_not_authorized.includes(forbidden));
  }
});

test('overlap optimization preserves row identity', async () => {
  const register = await readJson('config/closure-register.v1.json');
  const ids = new Set(register.rows.map((row) => row.id));
  const overlaps = await readJson('config/overlap-groups.v1.json');
  assert.equal(overlaps.groups.length, 17);
  for (const group of overlaps.groups) {
    assert.ok(group.rows.length >= 1);
    for (const id of group.rows) assert.ok(ids.has(id), `${group.id}:${id}`);
  }
  assert.match(overlaps.rule, /every one of the 104 row identities/);
});

test('commissioning plan is acyclic and ends in a strict green assertion', async () => {
  const plan = await readJson('config/live-closure-plan.v1.json');
  assert.deepEqual(plan.phases.map((phase) => phase.ordinal), Array.from({ length: 14 }, (_, index) => index));
  const seen = new Set();
  for (const phase of plan.phases) {
    for (const dependency of phase.requires) assert.ok(seen.has(dependency), `${phase.id} depends on future/unknown ${dependency}`);
    seen.add(phase.id);
  }
  assert.equal(plan.phases.at(-1).id, 'GREEN_ASSERT');
  assert.equal(plan.success_token, 'LIVE_SECTOR16_ALL_104_TERMINAL_GREEN');
  assert.ok(plan.green_predicates.includes('all 104 inventory row IDs appear exactly once'));
  assert.ok(plan.green_predicates.includes('M-GX is retired after installation'));
});

test('parent bindings distinguish candidate hash from live status', async () => {
  const bindings = await readJson('config/parent-bindings.template.json');
  assert.equal(bindings.binding_status, 'TEMPLATE_REQUIRES_LIVE_RESOLUTION');
  assert.deepEqual(bindings.authority.approval_roots, ['MINI/A0', 'MINI/C0', 'MINI/G0']);
  assert.equal(bindings.known_constitutional_artifact_sha256.sector14_2_invariant_topologies, 'f05ec20c1242f7281a7ea4423050c1ad5759a4d86f73490e41eb52ef83ddd37e');
  assert.ok(bindings.rules.some((rule) => /not proof of adoption/.test(rule)));
});

test('all schemas are strict JSON Schema 2020-12', async () => {
  const names = (await readdir(resolve(root, 'schemas'))).filter((name) => name.endsWith('.json'));
  assert.equal(names.length, 7);
  for (const name of names) {
    const schema = await readJson(`schemas/${name}`);
    assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema', name);
    assert.equal(schema.additionalProperties, false, name);
  }
});

test('live receipt schema admits no partial green', async () => {
  const schema = await readJson('schemas/live-closure-receipt.schema.json');
  assert.equal(schema.properties.status.const, 'LIVE_SECTOR16_ALL_104_TERMINAL_GREEN');
  assert.equal(schema.properties.counts.properties.inventory.const, 104);
  assert.equal(schema.properties.counts.properties.terminal.const, 104);
  for (const key of ['open', 'deferred', 'conflicts', 'failures']) assert.equal(schema.properties.counts.properties[key].const, 0);
  assert.equal(schema.properties.aen_finality.properties.status.const, 'COMMITTED_VERIFIED');
  assert.equal(schema.properties.mgx_retirement.properties.status.const, 'RETIRED');
});

test('Owner prompt authorizes close-out but preserves negative boundaries', async () => {
  const prompt = await readFile(resolve(root, 'prompts/SECTOR16_IDENTICAL_OWNER_CLOSEOUT_PROMPT.md'), 'utf8');
  assert.match(prompt, /104 rows/);
  assert.match(prompt, /LIVE_SECTOR16_ALL_104_TERMINAL_GREEN/);
  assert.match(prompt, /BLOCKED_SECTOR16_/);
  assert.match(prompt, /HOST_ASSISTED_HARDWARE_BACKED_ATTESTATION_NOT_CONFIDENTIAL_TEE/);
  assert.match(prompt, /M-GX\/.*mandatory retirement/s);
  assert.match(prompt, /does \*\*not\*\* permit source\/canon promotion/);
  assert.match(prompt, /Do not treat broadcast or CheckTx as finality/);
});
