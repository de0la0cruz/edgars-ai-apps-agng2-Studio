import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { compileSchemaGraph, validateSchemaInstance } from '../scripts/package-lib.mjs';
import { CUTOVER_CONVERGENCE_MISMATCH_FIELDS } from '../src/cutover.mjs';

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const graphPromise = compileSchemaGraph(packageRoot);
const json = (relativePath) => JSON.parse(readFileSync(join(packageRoot, relativePath), 'utf8'));
const digest = (character) => character.repeat(64);

function livePreparation() {
  const preparation = json('machine/cutover-preparation.template.json');
  Object.assign(preparation, {
    preparation_id: 'cutover-preparation-001',
    created_at_utc: '2026-08-30T17:00:10.000Z',
    binding_id: 'mini-m4-primary',
    runtime_config_path: '/opt/agng/sector14/runtime/enforced.json',
    node_runtime_executable_path: '/opt/agng/sector14/bin/node',
    coordinator_cli_path: '/opt/agng/sector14/bin/sector14.mjs',
    coordinator_adapter_module_path: '/opt/agng/sector14/adapters/coordinator.mjs',
    watchdog_adapter_module_path: '/opt/agng/sector14/adapters/watchdog.mjs',
    coordinator_launchd_plist_path: '/opt/agng/sector14/launchd/com.agng.sector14.coordinator.plist',
    watchdog_launchd_plist_path: '/opt/agng/sector14/launchd/com.agng.sector14.watchdog.plist',
    verifier_image_digest: `sha256:${digest('a')}`,
  });
  for (const [index, key] of [
    'binding_digest', 'policy_digest', 'runtime_binding_digest', 'runtime_config_file_sha256',
    'enforcement_admission_digest', 'node_runtime_executable_sha256',
    'node_runtime_code_requirement_sha256', 'coordinator_cli_sha256',
    'coordinator_adapter_module_sha256', 'watchdog_adapter_module_sha256',
    'coordinator_launchd_plist_sha256', 'watchdog_launchd_plist_sha256',
    'coordinator_program_arguments_sha256', 'watchdog_program_arguments_sha256',
    'freshness_evaluator_sha256', 'g0_writer_identity_digest', 'g0_writer_binding_digest',
  ].entries()) preparation[key] = digest(((index + 1) % 10).toString());
  preparation.coordinator_program_arguments = [
    preparation.node_runtime_executable_path,
    '--disallow-code-generation-from-strings',
    preparation.coordinator_cli_path,
    'coordinator',
    '--config',
    '/opt/agng/sector14/policy/adopted.json',
    '--runtime',
    preparation.runtime_config_path,
  ];
  preparation.watchdog_program_arguments = [
    preparation.node_runtime_executable_path,
    '--disallow-code-generation-from-strings',
    preparation.coordinator_cli_path,
    'watchdog',
    '--config',
    '/opt/agng/sector14/policy/adopted.json',
    '--runtime',
    preparation.runtime_config_path,
    '--notify-only',
  ];
  preparation.aen_predecessor = {
    epoch_id: 'epoch-7',
    fence: '9',
    event_head_sequence: '42',
    event_head_digest: digest('b'),
  };
  return preparation;
}

function liveConvergence(preparation = livePreparation()) {
  const receipt = json('machine/cutover-convergence-receipt.template.json');
  Object.assign(receipt, {
    receipt_id: 'cutover-convergence-001',
    receipt_sequence: '1',
    previous_convergence_receipt_digest: 'GENESIS',
    preparation_digest: digest('c'),
    observed_at_utc: '2026-08-30T17:01:00.000Z',
    observed_runtime_binding_digest: preparation.runtime_binding_digest,
    observed_runtime_config_path: preparation.runtime_config_path,
    observed_runtime_config_file_sha256: preparation.runtime_config_file_sha256,
    observed_node_runtime_executable_path: preparation.node_runtime_executable_path,
    observed_node_runtime_executable_sha256: preparation.node_runtime_executable_sha256,
    observed_node_runtime_code_requirement_sha256: preparation.node_runtime_code_requirement_sha256,
    observed_coordinator_cli_path: preparation.coordinator_cli_path,
    observed_coordinator_cli_sha256: preparation.coordinator_cli_sha256,
    observed_coordinator_adapter_module_path: preparation.coordinator_adapter_module_path,
    observed_coordinator_adapter_module_sha256: preparation.coordinator_adapter_module_sha256,
    observed_watchdog_adapter_module_path: preparation.watchdog_adapter_module_path,
    observed_watchdog_adapter_module_sha256: preparation.watchdog_adapter_module_sha256,
    observed_coordinator_launchd_plist_path: preparation.coordinator_launchd_plist_path,
    observed_coordinator_launchd_plist_sha256: preparation.coordinator_launchd_plist_sha256,
    observed_watchdog_launchd_plist_path: preparation.watchdog_launchd_plist_path,
    observed_watchdog_launchd_plist_sha256: preparation.watchdog_launchd_plist_sha256,
    observed_coordinator_program_arguments: [...preparation.coordinator_program_arguments],
    observed_coordinator_program_arguments_sha256: preparation.coordinator_program_arguments_sha256,
    observed_watchdog_program_arguments: [...preparation.watchdog_program_arguments],
    observed_watchdog_program_arguments_sha256: preparation.watchdog_program_arguments_sha256,
    observed_verifier_image_digest: preparation.verifier_image_digest,
    observed_freshness_evaluator_sha256: preparation.freshness_evaluator_sha256,
    observed_g0_writer_binding_digest: preparation.g0_writer_binding_digest,
    observed_coordinator_label: 'com.agng.sector14.coordinator',
    observed_watchdog_label: 'com.agng.sector14.watchdog',
    observed_coordinator_service_loaded: true,
    observed_watchdog_service_loaded: true,
    state: 'CONVERGED',
    mismatch_fields: [],
    recovery_disposition: 'INITIAL_CONVERGENCE',
  });
  return receipt;
}

async function schemaErrors(schema, value) {
  return validateSchemaInstance(await graphPromise, schema, value);
}

test('cutover schemas distinguish exact empty templates from fully populated live records', async () => {
  const preparationTemplate = json('machine/cutover-preparation.template.json');
  const convergenceTemplate = json('machine/cutover-convergence-receipt.template.json');
  assert.deepEqual(await schemaErrors('cutover-preparation.schema.json', preparationTemplate), []);
  assert.deepEqual(await schemaErrors('cutover-convergence-receipt.schema.json', convergenceTemplate), []);

  const preparation = livePreparation();
  const convergence = liveConvergence(preparation);
  assert.deepEqual(await schemaErrors('cutover-preparation.schema.json', preparation), []);
  assert.deepEqual(await schemaErrors('cutover-convergence-receipt.schema.json', convergence), []);

  const red = structuredClone(convergence);
  red.state = 'RED_CUTOVER_RUNTIME_MISMATCH';
  red.observed_watchdog_service_loaded = false;
  red.mismatch_fields = ['observed_watchdog_service_loaded'];
  red.recovery_disposition = 'FORWARD_RECOVERY_REQUIRED';
  assert.deepEqual(await schemaErrors('cutover-convergence-receipt.schema.json', red), []);

  const recovered = structuredClone(convergence);
  recovered.receipt_id = 'cutover-convergence-002';
  recovered.receipt_sequence = '2';
  recovered.previous_convergence_receipt_digest = digest('d');
  recovered.recovery_disposition = 'FORWARD_RECOVERY_CONVERGED';
  assert.deepEqual(await schemaErrors('cutover-convergence-receipt.schema.json', recovered), []);
});

test('convergence schema mismatch allowlist equals the executable delta projection', () => {
  const schema = json('schemas/cutover-convergence-receipt.schema.json');
  assert.deepEqual(schema.$defs.mismatchField.enum, [...CUTOVER_CONVERGENCE_MISMATCH_FIELDS]);
});

test('cutover preparation schema rejects forged-live nulls and argv drift', async (t) => {
  const cases = [
    ['null evidence digest', (value) => { value.binding_digest = null; }],
    ['empty coordinator argv', (value) => { value.coordinator_program_arguments = []; }],
    ['missing hardening flag', (value) => { value.coordinator_program_arguments.splice(1, 1); }],
    ['obsolete VM flag', (value) => { value.coordinator_program_arguments[1] = '--experimental-vm-modules'; }],
    ['watchdog without notify-only', (value) => { value.watchdog_program_arguments.pop(); }],
    ['mixed template and live evidence', (value) => { value.aen_predecessor.event_head_digest = null; }],
  ];
  for (const [name, mutate] of cases) {
    await t.test(name, async () => {
      const forged = livePreparation();
      mutate(forged);
      assert.notDeepEqual(await schemaErrors('cutover-preparation.schema.json', forged), []);
    });
  }
});

test('cutover convergence schema rejects forged CONVERGED and RED claims', async (t) => {
  const cases = [
    ['null observed evidence', (value) => { value.observed_runtime_binding_digest = null; }],
    ['false loaded service under CONVERGED', (value) => { value.observed_coordinator_service_loaded = false; }],
    ['nonempty mismatch under CONVERGED', (value) => { value.mismatch_fields = ['observed_coordinator_service_loaded']; }],
    ['argv drift under CONVERGED', (value) => { value.observed_coordinator_program_arguments[1] = '--experimental-vm-modules'; }],
    ['empty mismatch under RED', (value) => {
      value.state = 'RED_CUTOVER_RUNTIME_MISMATCH';
      value.recovery_disposition = 'FORWARD_RECOVERY_REQUIRED';
    }],
    ['invented mismatch field under RED', (value) => {
      value.state = 'RED_CUTOVER_RUNTIME_MISMATCH';
      value.recovery_disposition = 'FORWARD_RECOVERY_REQUIRED';
      value.mismatch_fields = ['invented'];
    }],
    ['recovery sequence with GENESIS', (value) => {
      value.receipt_sequence = '2';
      value.recovery_disposition = 'FORWARD_RECOVERY_CONVERGED';
    }],
  ];
  for (const [name, mutate] of cases) {
    await t.test(name, async () => {
      const forged = liveConvergence();
      mutate(forged);
      assert.notDeepEqual(await schemaErrors('cutover-convergence-receipt.schema.json', forged), []);
    });
  }

  await t.test('template marker cannot carry live evidence', async () => {
    const forged = json('machine/cutover-convergence-receipt.template.json');
    forged.receipt_id = 'forged-live';
    assert.notDeepEqual(await schemaErrors('cutover-convergence-receipt.schema.json', forged), []);
  });
});
