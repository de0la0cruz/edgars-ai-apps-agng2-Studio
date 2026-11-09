import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import {
  SQLITE_CONNECTION_GUARDS,
  bootstrapSqliteConnection,
  verifySqliteConnectionBootstrap,
} from '../src/sqlite-guards.mjs';

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path) => readFileSync(join(packageRoot, path), 'utf8');
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

test('SQLite constitutional bootstrap sets and rechecks exact durability guards', () => {
  const temporary = mkdtempSync(join(tmpdir(), 'sector14-sqlite-guards-'));
  const database = new DatabaseSync(join(temporary, 'canonical.sqlite'));
  try {
    assert.deepEqual(bootstrapSqliteConnection(database), SQLITE_CONNECTION_GUARDS);
    assert.deepEqual(verifySqliteConnectionBootstrap(database), SQLITE_CONNECTION_GUARDS);
    assert.equal(database.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
    assert.equal(database.prepare('PRAGMA recursive_triggers').get().recursive_triggers, 1);
    assert.equal(database.prepare('PRAGMA journal_mode').get().journal_mode, 'wal');
    assert.equal(database.prepare('PRAGMA synchronous').get().synchronous, 2);
    assert.equal(database.prepare('PRAGMA busy_timeout').get().timeout, 5000);

    database.exec('PRAGMA recursive_triggers=OFF');
    assert.throws(
      () => verifySqliteConnectionBootstrap(database),
      (error) => error?.code === 'SQLITE_CONNECTION_BOOTSTRAP_GUARD_FAILED',
    );
    assert.deepEqual(bootstrapSqliteConnection(database), SQLITE_CONNECTION_GUARDS);

    database.exec('BEGIN IMMEDIATE');
    assert.throws(
      () => verifySqliteConnectionBootstrap(database),
      (error) => error?.code === 'SQLITE_CONNECTION_BOOTSTRAP_GUARD_FAILED',
    );
    database.exec('ROLLBACK');
  } finally {
    database.close();
    rmSync(temporary, { recursive: true, force: true });
  }
});

test('native signer and Docker verifier expose only the bound production contracts', () => {
  const swift = read('swift/Sources/Sector14Attestor/main.swift');
  for (const field of [
    'host_binding_digest', 'runtime_binding_digest', 'slot_id', 'challenge_nonce',
    'aen_event_head_sequence', 'verifier_receipt_digest',
  ]) assert.match(swift, new RegExp(`"${field}"`));
  assert.match(swift, /"canonicalization": "AGNG_SORTED_JSON_UTF8_LF_V1"/);
  assert.match(swift, /kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly/);
  assert.match(swift, /kSecUseDataProtectionKeychain/);
  assert.match(swift, /openTrustedParentDirectory/);
  assert.match(swift, /Darwin\.openat/);
  assert.match(swift, /Darwin\.renameatx_np/);
  assert.match(swift, /RENAME_EXCL/);
  assert.match(swift, /Darwin\.fsync\(parent\.descriptor\)/);
  assert.doesNotMatch(swift, /case\s+"sign"\s*:/);

  const verifier = read('docker/verifier.mjs');
  assert.match(verifier, /"runtime_document"/);
  assert.match(verifier, /verifierRuntime:\s*"DOCKER_DESKTOP_ISOLATED_VERIFIER"/);
  assert.match(verifier, /receipt\.root_id !== undefined/);
  assert.match(verifier, /seq-\$\{sequence\}/);
  assert.match(verifier, /error\?\.code !== "EEXIST"/);
  assert.match(verifier, /timingSafeEqual\(existing, bytes\)/);

  const compose = read('docker/compose.yaml');
  assert.match(compose, /pull_policy:\s*never/);
  assert.match(compose, /network_mode:\s*none/);
  assert.match(compose, /read_only:\s*true/);
  assert.match(compose, /mem_limit:\s*128m/);
  assert.match(compose, /memswap_limit:\s*128m/);
  assert.match(compose, /cap_drop:\s*\n\s*- ALL/);
  assert.doesNotMatch(compose, /docker\.sock|\bbuild:/);
});

test('measured CLI rejects caller-selected evidence and duplicate options before file access', () => {
  const cli = join(packageRoot, 'src/cli.mjs');
  for (const arguments_ of [
    ['current-live', '--config', '/missing/policy', '--runtime', '/missing/runtime', '--evidence-bundle', '/attacker/evidence'],
    ['validate-final-activation', '--config', '/missing/policy', '--runtime', '/missing/runtime', '--record', '/missing/record', '--evidence-bundle', '/attacker/evidence'],
    ['register-final-activation', '--config', '/missing/policy', '--runtime', '/missing/runtime',
      '--record', '/missing/record', '--validation-receipt', '/missing/receipt',
      '--registration-observed-monotonic-ns', '1'],
    ['register-final-activation', '--config', '/missing/policy', '--runtime', '/missing/runtime', '--record', '/missing/record', '--validation-receipt', '/missing/receipt', '--registration-observed-monotonic-ns', '1'],
    ['register-final-activation', '--config', '/missing/policy', '--runtime', '/missing/runtime', '--record', '/missing/record', '--validation-receipt', '/missing/receipt', '--authorization-status-receipt', '/attacker/status'],
    ['current-live', '--config', '/missing/policy', '--config', '/other/policy', '--runtime', '/missing/runtime'],
  ]) {
    assert.throws(
      () => execFileSync(process.execPath, [cli, ...arguments_], { encoding: 'utf8', stdio: 'pipe' }),
      (error) => error.status === 2 && String(error.stderr).includes('CLI_ARGUMENT'),
    );
  }
});

test('launchd renderer atomically emits purpose-separated jobs against one real runtime JSON', () => {
  const temporary = mkdtempSync(join(tmpdir(), 'sector14-render-'));
  try {
    chmodSync(temporary, 0o700);
    const configPath = join(temporary, 'policy.json');
    const policyCandidatePath = join(temporary, 'policy-candidate.json');
    const hostBindingPath = join(temporary, 'host-binding.json');
    const runtimePath = join(temporary, 'runtime.json');
    const stateRoot = join(temporary, 'state');
    const pinnedNode = join(temporary, 'pinned-node');
    const coordinatorAdapter = join(temporary, 'coordinator-adapter.mjs');
    const watchdogAdapter = join(temporary, 'watchdog-adapter.mjs');
    const outputDirectory = join(temporary, 'rendered');
    const coordinatorBytes = 'export const coordinator = true;\n';
    const watchdogBytes = 'export const watchdog = true;\n';
    const nodeBytes = '#!/bin/sh\nexit 64\n';
    const policyCandidate = { policy_status: 'CONSTITUTIONAL_POLICY_CANDIDATE_NOT_ACTIVE' };
    const policyActive = { policy_status: 'CONSTITUTIONAL_POLICY_ADOPTED_ACTIVE' };
    writeFileSync(policyCandidatePath, `${JSON.stringify(policyCandidate)}\n`, { mode: 0o400 });
    writeFileSync(configPath, `${JSON.stringify(policyActive)}\n`, { mode: 0o600 });
    writeFileSync(pinnedNode, nodeBytes, { mode: 0o500 });
    writeFileSync(coordinatorAdapter, coordinatorBytes, { mode: 0o400 });
    writeFileSync(watchdogAdapter, watchdogBytes, { mode: 0o400 });
    mkdirSync(stateRoot, { mode: 0o700 });

    const runtime = JSON.parse(read('machine/runtime-config.template.json'));
    runtime.node_runtime_executable_path = pinnedNode;
    runtime.node_runtime_executable_sha256 = sha256(nodeBytes);
    runtime.node_runtime_code_requirement_sha256 = sha256('designated => test-only\n');
    runtime.policy_path = configPath;
    runtime.policy_candidate_path = policyCandidatePath;
    runtime.policy_candidate_digest = sha256(`${JSON.stringify(policyCandidate)}\n`);
    runtime.policy_digest = sha256(`${JSON.stringify(policyActive)}\n`);
    runtime.host_binding_path = hostBindingPath;
    runtime.state_root = stateRoot;
    runtime.coordinator_adapter_module_path = coordinatorAdapter;
    runtime.coordinator_adapter_module_sha256 = sha256(coordinatorBytes);
    runtime.watchdog_adapter_module_path = watchdogAdapter;
    runtime.watchdog_adapter_module_sha256 = sha256(watchdogBytes);
    const cliPath = join(packageRoot, 'src/cli.mjs');
    const cliDigest = sha256(readFileSync(cliPath));
    writeFileSync(hostBindingPath, `${JSON.stringify({
      paths_private: {
        node_runtime_executable_absolute: pinnedNode,
        coordinator_executable_absolute: cliPath,
        watchdog_executable_absolute: cliPath,
      },
      components: {
        node_runtime_executable_digest_sha256: runtime.node_runtime_executable_sha256,
        node_runtime_code_requirement_digest_sha256: runtime.node_runtime_code_requirement_sha256,
        coordinator_executable_digest_sha256: cliDigest,
        watchdog_executable_digest_sha256: cliDigest,
      },
    })}\n`, { mode: 0o400 });
    writeFileSync(runtimePath, `${JSON.stringify(runtime)}\n`, { mode: 0o600 });

    const arguments_ = [
      join(packageRoot, 'scripts/render-launchd.mjs'),
      '--node', pinnedNode,
      '--cli', cliPath,
      '--config', configPath,
      '--runtime-config', runtimePath,
      '--state-directory', stateRoot,
      '--workdir', packageRoot,
      '--output-directory', outputDirectory,
    ];
    const renderEnvironment = {
      ...process.env,
      NODE_ENV: 'test',
      SECTOR14_TEST_ONLY_NODE_DESIGNATED_REQUIREMENT: 'designated => test-only',
    };
    const result = JSON.parse(execFileSync(process.execPath, arguments_, { encoding: 'utf8', env: renderEnvironment }));
    assert.equal(result.state, 'SECTOR14_LAUNCHD_RENDERED_NOT_LOADED');
    assert.equal(result.coordinator_requires_g0_single_writer_adapter, true);
    assert.equal(result.watchdog_is_notify_only, true);
    const coordinator = readFileSync(join(outputDirectory, 'com.agng.sector14.coordinator.plist'), 'utf8');
    const watchdog = readFileSync(join(outputDirectory, 'com.agng.sector14.watchdog.plist'), 'utf8');
    assert.match(coordinator, /<key>KeepAlive<\/key>\s*<true\/>/);
    assert.match(coordinator, /--disallow-code-generation-from-strings/);
    assert.match(coordinator, /<key>ThrottleInterval<\/key>\s*<integer>300<\/integer>/);
    assert.match(watchdog, /<key>StartInterval<\/key>\s*<integer>300<\/integer>/);
    assert.match(watchdog, /--disallow-code-generation-from-strings/);
    assert.match(watchdog, /<string>--notify-only<\/string>/);
    const before = `${coordinator}\n${watchdog}`;
    assert.throws(() => execFileSync(process.execPath, arguments_, { encoding: 'utf8', stdio: 'pipe', env: renderEnvironment }));
    assert.equal(
      `${readFileSync(join(outputDirectory, 'com.agng.sector14.coordinator.plist'), 'utf8')}\n${readFileSync(join(outputDirectory, 'com.agng.sector14.watchdog.plist'), 'utf8')}`,
      before,
    );
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
});
