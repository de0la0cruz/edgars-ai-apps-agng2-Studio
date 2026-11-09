import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const readJson = async (path) => JSON.parse(await readFile(resolve(root, path), 'utf8'));

test('register contains exactly APORIA-01 through APORIA-24', async () => {
  const register = await readJson('config/aporia-register.v1.json');
  assert.equal(register.records.length, 24);
  assert.deepEqual(register.records.map((record) => record.aporia_id), Array.from({ length: 24 }, (_, index) => `APORIA-${String(index + 1).padStart(2, '0')}`));
});

test('every aporia preserves two poles and negative tests', async () => {
  const { records } = await readJson('config/aporia-register.v1.json');
  for (const record of records) {
    assert.equal(record.poles.length, 2, record.aporia_id);
    assert.ok(record.false_resolutions.length >= 2, record.aporia_id);
    assert.ok(record.rules.length >= 1, record.aporia_id);
    assert.ok(record.negative_tests.length >= 1, record.aporia_id);
  }
});

test('aporia disposition partition is exact', async () => {
  const { records } = await readJson('config/aporia-register.v1.json');
  const ids = (disposition) => records.filter((record) => record.disposition === disposition).map((record) => record.aporia_id);
  assert.deepEqual(ids('PERMANENT_APORIA_PRESERVED'), ['APORIA-08', 'APORIA-20']);
  assert.deepEqual(ids('LOCATE_OR_CANONIZE_MISSING'), ['APORIA-06', 'APORIA-24']);
  assert.deepEqual(ids('MEASUREMENT_REQUIRED'), ['APORIA-09', 'APORIA-12', 'APORIA-13', 'APORIA-23']);
  assert.equal(ids('CONSTITUTIONALLY_RESOLVED').length, 16);
});

test('register contains exactly INV-01 through INV-24', async () => {
  const register = await readJson('config/invariant-topologies.v1.json');
  assert.equal(register.invariants.length, 24);
  assert.deepEqual(register.invariants.map((item) => item.invariant_id), Array.from({ length: 24 }, (_, index) => `INV-${String(index + 1).padStart(2, '0')}`));
  for (const invariant of register.invariants) {
    assert.ok(['S', 'G', 'S/G'].includes(invariant.origin_class));
    assert.ok(invariant.requires.length >= 1);
    assert.ok(invariant.forbids.length >= 1);
    assert.ok(invariant.mapped_aporia_ids.length >= 1);
  }
});

test('typed non-equivalence symbols and formula are exact', async () => {
  const register = await readJson('config/invariant-topologies.v1.json');
  assert.deepEqual(Object.keys(register.symbols), ['S', 'M', 'X', 'E', 'H', 'C', 'A', 'L']);
  assert.equal(register.invariants[0].formula, 'S != M != X != E != H != C != A != L');
  assert.equal(register.adoption_rule, 'EXACT_REGISTER_DIGEST_MUST_BE_COADOPTED_WITH_SECTOR14_2_CHARTER');
});

test('six root identities and three approval offices stay distinct', async () => {
  const authority = await readJson('config/authority-and-delegation.v1.json');
  assert.deepEqual(authority.root_identities, ['MINI/A0', 'MINI/C0', 'MINI/G0', 'AIR/A0', 'AIR/C0', 'AIR/G0']);
  assert.deepEqual(authority.approval_offices, ['MINI/A0', 'MINI/C0', 'MINI/G0']);
  assert.equal(authority.single_current_mutation_edge_per_resource, true);
  assert.equal(authority.universal_writer, false);
  assert.equal(authority.air_capabilities.stable_named_identity, true);
  assert.equal(authority.air_capabilities.approve, false);
  assert.equal(authority.air_capabilities.durable_writer, false);
});

test('resource writers are surface-scoped', async () => {
  const authority = await readJson('config/authority-and-delegation.v1.json');
  const byResource = Object.fromEntries(authority.resource_writer_bindings.map((item) => [item.resource_class, item.current_writer_office]));
  assert.equal(byResource.AEN_DURABLE_STATE, 'MINI/G0');
  assert.equal(byResource.SECTOR13_DURABLE_REGISTRATION, 'MINI/G0');
  assert.equal(byResource.SECTOR14_AEN_STATE, 'MINI/G0_ADAPTER');
  assert.equal(byResource.CONTAINED_APPROVED_OUTPUT, 'LIVE_RESOURCE_LOCAL_BINDING_REQUIRED');
});

test('terminology keeps Tier 1A and Tier 1B separate', async () => {
  const map = await readJson('config/terminology-map.v1.json');
  assert.equal(map.terms.length, 2);
  assert.equal(map.terms[0].canonical_id, 'REGULAR_EXPRESSION_REGISTRY');
  assert.equal(map.terms[0].evidence_class, 'REGISTRY_LEXICAL');
  assert.equal(map.terms[1].canonical_id, 'REGULAR_EXCHANGE_REGISTRY');
  assert.equal(map.terms[1].evidence_class, 'EXCHANGE_OCCURRENCE');
  assert.equal(map.collapse_forbidden, true);
});

test('all referenced canonization requests exist', async () => {
  const { records } = await readJson('config/aporia-register.v1.json');
  const { requests } = await readJson('config/canonization-requests.v1.json');
  const requestIds = new Set(requests.map((request) => request.request_id));
  assert.equal(requestIds.size, 5);
  for (const record of records) {
    for (const id of record.missing_request_ids) assert.ok(requestIds.has(id), `${record.aporia_id}:${id}`);
  }
});

test('open requests grant no missing capability', async () => {
  const { requests } = await readJson('config/canonization-requests.v1.json');
  for (const request of requests) {
    assert.match(request.capability_while_open, /^(NO_|MEASURE_ONLY_)/);
    assert.ok(request.locate_first.length > 0);
    assert.ok(request.owner_options_if_absent.length >= 2);
  }
});

test('edge ontology preserves evidence rank and forbids promotion', async () => {
  const ontology = await readJson('config/edge-status-ontology.v1.json');
  const ids = new Set(ontology.evidence_classes.map((item) => item.id));
  for (const required of ['SOURCE_EXPLICIT', 'REGISTRY_LEXICAL', 'EXCHANGE_OCCURRENCE', 'ASTSP_STRUCTURAL', 'SSE_RESONANCE_HYPOTHESIS', 'RASE_SPARK_PROPOSAL', 'SYNTHETIC_INFERENCE', 'RELATION_UNKNOWN']) {
    assert.ok(ids.has(required));
  }
  assert.equal(ontology.canonical_authority_default, false);
  assert.equal(ontology.admission_state_is_not_evidence_class, true);
  assert.ok(ontology.forbidden_promotions.includes('SSE_RESONANCE_HYPOTHESIS->SOURCE_EXPLICIT'));
});

test('lease classes distinguish local reclaim from effect quarantine', async () => {
  const config = await readJson('config/lease-classes.v1.json');
  assert.equal(config.universal_expiry_forbidden, true);
  const byId = Object.fromEntries(config.classes.map((item) => [item.id, item]));
  assert.equal(byId.LOCAL_REBUILDABLE.reclaimable_after_expiry, true);
  assert.equal(byId.EXTERNAL_EFFECT.reclaimable_after_expiry, false);
  assert.equal(byId.EXTERNAL_EFFECT.unknown_effect_quarantine, true);
  assert.equal(config.unknown_effect_terminal, 'EXTERNAL_EFFECT_QUARANTINE');
});

test('portal state machine is useful but incapable', async () => {
  const portal = await readJson('config/portal-state-machine.v1.json');
  assert.ok(portal.states.includes('COMPLETED'));
  assert.ok(!portal.offline_allowed.includes('COMPLETED'));
  assert.ok(portal.portal_capabilities.includes('RECEIPT_PROJECTION'));
  assert.ok(portal.portal_forbidden_capabilities.includes('CANONICAL_WRITE'));
  assert.equal(portal.reachability_is_completion, false);
});

test('all strict schemas use JSON Schema 2020-12', async () => {
  const names = (await readdir(resolve(root, 'schemas'))).filter((name) => name.endsWith('.json'));
  assert.equal(names.length, 11);
  for (const name of names) {
    const schema = await readJson(`schemas/${name}`);
    assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema', name);
    assert.equal(schema.additionalProperties, false, name);
  }
});

test('installation plan co-adopts invariants and permits fenced open requests', async () => {
  const plan = await readJson('machine/installation-plan.json');
  assert.equal(plan.open_requests_do_not_block_charter_adoption, true);
  assert.equal(plan.open_requests_block_dependent_capabilities, true);
  assert.equal(plan.coadopt_invariant_register_exact_digest, true);
  assert.equal(plan.ordinary_lane_mgx_forbidden_until_canonized, true);
});

test('Owner prompt preserves RLDLOMLAN without inventing a generation root', async () => {
  const prompt = await readFile(resolve(root, 'prompts/SECTOR14_2_IDENTICAL_OWNER_STEERING_PROMPT.md'), 'utf8');
  assert.match(prompt, /GENERATIONS\/RLDLOMLAN/);
  assert.match(prompt, /do not create a competing\s+generation root/i);
  assert.match(prompt, /AGNG-SECTOR14\.2-SYSTEM-INVARIANTS\/1\.0\.0/);
});
