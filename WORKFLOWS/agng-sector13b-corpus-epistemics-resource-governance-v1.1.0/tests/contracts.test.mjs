import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const readJson = async (path) => JSON.parse(await readFile(resolve(root, path), 'utf8'));

test('seven controls are exact and do not create a new component plane', async () => {
  const config = await readJson('config/control-modules.v1.json');
  assert.deepEqual(config.modules.map((item) => item.id), [
    'M01_CORPUS_WITNESS',
    'M02_CONCEPT_SENSE',
    'M03_ARGUMENT_DISCOURSE',
    'M04_CONTEXT_PLANNER',
    'M05_EPISTEMIC_EVALUATION',
    'M06_HOST_RESOURCE_GOVERNOR',
    'M07_DERIVATIVE_LIFECYCLE'
  ]);
  assert.equal(config.topology_effect, 'CROSS_CUTTING_CONTROLS_ONLY_NO_NEW_COMPONENT_OR_AUTHORITY_PLANE');
  assert.equal(config.new_approval_office, false);
  assert.equal(config.new_generation_root, false);
  assert.equal(config.universal_writer, false);
});

test('parent protocols and typed non-equivalence are exact', async () => {
  const config = await readJson('config/control-modules.v1.json');
  assert.deepEqual(config.parent_protocols, [
    'AGNG-SECTOR13-G-RAG-OP-CONSTITUTIONAL/2.0.0',
    'AGNG-SECTOR13A-RLDLOMLAN-GENERATION-ROUTING/1.0.0',
    'AGNG-SECTOR14.2-SYSTEM-INVARIANTS/1.0.0'
  ]);
  assert.equal(config.typed_non_equivalence, 'S != M != X != E != H != C != A != L');
});

test('evidence ontology preserves candidate and unknown states', async () => {
  const ontology = await readJson('config/evidence-ontology-extension.v1.json');
  const ids = new Set(ontology.classes.map((item) => item.id));
  for (const id of ['EXTERNAL_REFERENCE', 'MODEL_PROPOSED_CONCEPT_MAPPING', 'ARGUMENT_RELATION_CANDIDATE', 'DERIVED_NAVIGATION_ONLY', 'RELATION_UNKNOWN']) {
    assert.ok(ids.has(id), id);
  }
  assert.equal(ontology.canonical_authority_default, false);
  assert.equal(ontology.owl_same_as_for_interpretive_mapping, 'FORBIDDEN_BY_DEFAULT');
  assert.ok(ontology.forbidden_promotions.includes('G0_ADMITTED_STATE->PHILOSOPHICAL_TRUTH'));
});

test('context planner and evaluation enforce evidence and no self-ratification', async () => {
  const profile = await readJson('config/context-evaluation-profile.v1.json');
  assert.equal(profile.planner.summary_evidence_class, 'DERIVED_NAVIGATION_ONLY');
  assert.equal(profile.planner.primary_claim_requires_exact_source_span, true);
  assert.equal(profile.planner.silent_truncation_forbidden, true);
  assert.equal(profile.probe_sets.calibration_and_holdout_disjoint, true);
  assert.equal(profile.probe_sets.human_reviewed_holdout_required, true);
  assert.equal(profile.automated_llm_judge.advisory_only, true);
  assert.equal(profile.automated_llm_judge.may_be_only_judge_of_own_output, false);
});

test('resource policy preserves inherited Spark profile and measured admission', async () => {
  const policy = await readJson('config/resource-policy.template.json');
  assert.deepEqual(policy.inherited_spark_profile, {
    master: 'local[2]',
    driver_memory: '2g',
    shuffle_partitions: 8,
    driver_max_result_size: 'BIND_BOUNDED_VALUE_DURING_HOST_PROFILE',
    stop_after_receipt: true,
    automatic_increase_forbidden: true
  });
  assert.equal(policy.fixed_8b_model_ceiling_is_constitutional, false);
  assert.equal(policy.fixed_memory_partition_is_constitutional, false);
  assert.deepEqual(policy.default_exclusive_heavy_set, ['OLLAMA_GENERATION', 'MLX_DENSE', 'SPARK_CATALYSIS', 'MAINTENANCE_COMPACTION']);
  assert.ok(policy.admission_gates.includes('MEMORY_PRESSURE_NOT_CRITICAL'));
  assert.ok(policy.admission_gates.includes('PRIOR_WRITER_EFFECT_NOT_UNKNOWN'));
});

test('lifecycle preserves ancestry and cache distinction', async () => {
  const policy = await readJson('config/artifact-lifecycle.v1.json');
  assert.ok(policy.never_cache_classes.includes('RECEIPT'));
  assert.ok(policy.never_cache_classes.includes('UNKNOWN_EFFECT_QUARANTINE'));
  assert.equal(policy.compaction.generic_cleanup_may_run_delta_vacuum, false);
  assert.equal(policy.recursion_firewall.owner_source_successor_required, true);
  assert.equal(policy.recursion_firewall.descendant_independent_support_for_ancestor_default, false);
  assert.equal(policy.closed_artifact_overwrite, false);
});

test('integration modes preserve Sector 13 A routing and history', async () => {
  const integration = await readJson('config/integration-modes.v1.json');
  assert.deepEqual(integration.modes.map((item) => item.id), ['PRELIVE_STEERING_BIND', 'POSTLIVE_WRITE_FORWARD_SUCCESSOR']);
  assert.equal(integration.routing_root, '<CANONICAL_PROJECT_ROOT>/GENERATIONS/RLDLOMLAN/<wave-set-id>/<run-id>/');
  assert.equal(integration.new_generation_root, false);
  assert.equal(integration.dual_write, false);
  assert.equal(integration.in_place_live_patch, false);
  assert.equal(Object.keys(integration.routes).length, 10);
  for (const value of Object.values(integration.routes)) assert.match(value, /sector-13b/);
});

test('isolated RASe source bind parks five-lens until a feed is bound', async () => {
  const bind = await readJson('config/isolated-rase-source.v1.json');
  assert.equal(bind.decision, 'SOURCE_COMMISSION_GAP_PRODUCER_KEY_HOLDS');
  assert.equal(bind.producerKey, 'evidence_class');
  assert.equal(bind.producerKeyHolds, true);
  assert.equal(bind.boundFeed, null);
  assert.equal(bind.fiveLensParkedUntilFeedBound, true);
  assert.equal(bind.currentRootsAre, 'BINDS_NOT_FEEDS');
  assert.ok(bind.forbiddenAsFeed.includes('GENERATIONS_WAREHOUSE/02_PRESENT/S12A_RASe'));
});

test('all twelve strict schemas use JSON Schema 2020-12', async () => {
  const names = (await readdir(resolve(root, 'schemas'))).filter((name) => name.endsWith('.json')).sort();
  assert.equal(names.length, 12);
  assert.ok(names.includes('isolated-profile.schema.json'));
  assert.ok(names.includes('frozen-probe-thresholds.schema.json'));
  assert.ok(names.includes('frozen-probe-observations.schema.json'));
  assert.ok(names.includes('frozen-probe-evaluation.schema.json'));
  for (const name of names) {
    const schema = await readJson(`schemas/${name}`);
    assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema', name);
    assert.equal(schema.additionalProperties, false, name);
    assert.equal(schema.type, 'object', name);
  }
});

test('installation plan preserves authority and has both lawful modes', async () => {
  const plan = await readJson('machine/installation-plan.json');
  assert.equal(plan.steps.length, 11);
  assert.equal(plan.steps.filter((step) => step.mutates_live_state).length, 1);
  assert.equal(plan.steps.find((step) => step.mutates_live_state).office, 'MINI_G0_CURRENT_SECTOR13_WRITER');
  assert.equal(plan.automatic_dependency_install, false);
  assert.equal(plan.automatic_model_pull, false);
  assert.equal(plan.new_generation_root, false);
});

test('Owner prompt has exact modes, routes and terminals', async () => {
  const prompt = await readFile(resolve(root, 'prompts/SECTOR13B_IDENTICAL_OWNER_STEERING_PROMPT.md'), 'utf8');
  assert.match(prompt, /PRELIVE_STEERING_BIND/);
  assert.match(prompt, /POSTLIVE_WRITE_FORWARD_SUCCESSOR/);
  assert.match(prompt, /GENERATIONS\/RLDLOMLAN/);
  assert.match(prompt, /SECTOR13B_PRELIVE_STEERING_BOUND_NOT_YET_LIVE/);
  assert.match(prompt, /LIVE_SECTOR13B_CORPUS_EPISTEMICS_RESOURCE_GOVERNANCE/);
  assert.match(prompt, /BLOCKED_S13B_/);
});
