import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const readJson = async (path) => JSON.parse(await readFile(resolve(root, path), 'utf8'));

test('no control grants automatic canon promotion or new authority', async () => {
  const controls = await readJson('config/control-modules.v1.json');
  assert.equal(controls.automatic_canon_promotion, false);
  assert.equal(controls.new_approval_office, false);
  assert.equal(controls.universal_writer, false);
  for (const module of controls.modules) {
    assert.ok(!module.required_inputs.includes('OWNER_APPROVAL_REPLACEMENT'));
  }
});

test('external ontology and model proposals cannot become source explicit', async () => {
  const ontology = await readJson('config/evidence-ontology-extension.v1.json');
  assert.ok(ontology.forbidden_promotions.includes('EXTERNAL_REFERENCE->SOURCE_EXPLICIT_CONCEPT_RELATION'));
  assert.ok(ontology.forbidden_promotions.includes('MODEL_PROPOSED_CONCEPT_MAPPING->SOURCE_EXPLICIT_CONCEPT_RELATION'));
  assert.ok(ontology.forbidden_promotions.includes('ARGUMENT_RELATION_CANDIDATE->SOURCE_EXPLICIT_ARGUMENT_RELATION_WITHOUT_EXACT_SOURCE_RELATIONAL_EVIDENCE'));
});

test('critical memory pressure cannot be admitted by policy', async () => {
  const policy = await readJson('config/resource-policy.template.json');
  assert.ok(policy.admission_gates.includes('MEMORY_PRESSURE_NOT_CRITICAL'));
  assert.equal(policy.silent_degradation_forbidden, true);
  assert.ok(policy.degradation_order.includes('TYPED_INSUFFICIENCY'));
});

test('maintenance cannot delete history by generic cleanup', async () => {
  const policy = await readJson('config/artifact-lifecycle.v1.json');
  assert.equal(policy.compaction.generic_cleanup_may_run_delta_vacuum, false);
  assert.equal(policy.compaction.active_reference_scan_required, true);
  assert.equal(policy.compaction.recovery_ancestry_check_required, true);
  assert.equal(policy.compaction.store_specific_permit_required, true);
});

test('Owner prompt does not authorize dependency or model installation', async () => {
  const prompt = await readFile(resolve(root, 'prompts/SECTOR13B_IDENTICAL_OWNER_STEERING_PROMPT.md'), 'utf8');
  assert.match(prompt, /does \*\*not\*\* permit:[\s\S]*installing\/upgrading dependencies, pulling models/i);
  assert.match(prompt, /Do not fetch an external ontology/i);
  assert.match(prompt, /Do not create a competing generation root/i);
});

test('example cannot be mistaken for a live host receipt', async () => {
  const example = await readJson('examples/resource-admission.example.json');
  assert.equal(example.admission_id, 'example-not-live');
  assert.match(example.reason, /EXAMPLE_ONLY_NOT_A_PHYSICAL_HOST_MEASUREMENT/);
});
