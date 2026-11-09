#!/usr/bin/env node
import { lstat, readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { canonicalLine, digestCanonical, sha256Hex } from './canonical.mjs';
import { Sector14Coordinator } from './coordinator.mjs';
import { Sector14Watchdog } from './watchdog.mjs';
import { verifyEnvelopeCryptography } from './crypto.mjs';
import { createPublicCommitment, finalizeAggregate } from './public-commitment.mjs';
import { Sector14Error, fail } from './errors.mjs';
import { validateRuntimeConfig } from './runtime-config.mjs';
import { assertHostBindingPolicy, validateHostBindingDocument } from './host-binding.mjs';
import { validateEnforcementAdmissionProof } from './enforcement-admission.mjs';
import { validateAdoptedPolicy, validateSector14Policy } from './policy.mjs';
import { loadTrustedAdapterModule } from './adapter-source-policy.mjs';
import { validateFinalActivationRecord } from './final-activation.mjs';
import {
  evaluateCurrentLiveDecision,
  FINAL_ACTIVATION_REGISTRATION_CLOCK_GUARD_FUNCTIONS,
  validateCurrentLiveDecisionAdmissionReceipt,
  validateFinalActivationRegistrationReceipt,
  validateFinalActivationValidationReceipt,
} from './liveness-receipts.mjs';
import { assertSqliteConnectionGuards } from './sqlite-guards.mjs';

const FINAL_ACTIVATION_EVIDENCE_KEYS = Object.freeze([
  'aenMigrationDigest', 'aggregateAdmissionProof', 'chainFinalRegistrationReceipt',
  'currentBinding', 'enforcementAdmissionProof', 'finalActivationSchemaDigest',
  'finalActivationAuthorizationStateEvents', 'finalActivationAuthorizationStatusReceipt',
  'finalActivationBinding',
  'finalityTimingReceipt', 'finalizedAggregate', 'firstLiveSlotRecord',
  'g0SlotAdmissionReceipt', 'packageManifestDigest',
  'publicationAuthorizationStateEvents', 'publicationAuthorizationStatusReceipt',
  'publicationBinding', 'sector12_5FullReceipt', 'slotAdmissionClockReceipt',
  'slotCommitAuthorizationStateEvents', 'slotCommitAuthorizationStatusReceipt',
  'slotCommitBinding',
]);

const CURRENT_LIVE_HISTORICAL_KEYS = Object.freeze([
  'slotCommitAuthorizationStatusReceipt', 'publicationAuthorizationStatusReceipt',
  'slotAdmissionClockReceipt', 'finalityTimingReceipt', 'slotCommitBinding',
  'publicationBinding', 'enforcementAdmissionRecordDigest',
  'slotCommitAuthorizationStateEvents', 'publicationAuthorizationStateEvents',
  'sector12_5FullReceipt', 'aggregateFinalityReceipt', 'sector12Validation',
  'aggregateAdmissionProof', 'pendingAggregate', 'slotPlanDigest',
  'rootAttestationDigests', 'expectedSlotDeadlineMonotonicNs',
]);

const COMMAND_OPTIONS = Object.freeze({
  coordinator: { allowed: ['config', 'runtime'], required: ['config', 'runtime'] },
  watchdog: { allowed: ['config', 'runtime', 'notify_only'], required: ['config', 'runtime', 'notify_only'] },
  'validate-final-activation': { allowed: ['config', 'runtime', 'record'], required: ['config', 'runtime', 'record'] },
  'register-final-activation': { allowed: ['config', 'runtime', 'record', 'validation_receipt'], required: ['config', 'runtime', 'record', 'validation_receipt'] },
  'current-live': { allowed: ['config', 'runtime'], required: ['config', 'runtime'] },
  postcheck: { allowed: ['envelope', 'allow_test_signers', 'trusted_key_fingerprint'], required: ['envelope'] },
  'public-commitment': { allowed: ['envelope', 'postcheck_receipt', 'allow_test_signers', 'trusted_key_fingerprint'], required: ['envelope', 'postcheck_receipt'] },
  'finalize-aggregate': { allowed: ['aggregate', 'finality_receipt', 'sector12_5_validation', 'host_binding', 'aggregate_admission_proof'], required: ['aggregate', 'finality_receipt', 'sector12_5_validation', 'host_binding', 'aggregate_admission_proof'] },
});

function exactObjectKeys(value, expected, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('CLI_EVIDENCE_SCHEMA', `${label} must be an object`);
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  if (actual.length !== wanted.length || actual.some((key, index) => key !== wanted[index])) {
    fail('CLI_EVIDENCE_SCHEMA', `${label} has missing or extra fields`);
  }
  return value;
}

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const options = {};
  const contract = COMMAND_OPTIONS[command];
  for (let index = 0; index < rest.length; index += 1) {
    const item = rest[index];
    if (!item.startsWith('--')) fail('CLI_ARGUMENT', `Unexpected argument ${item}`);
    const key = item.slice(2).replaceAll('-', '_');
    if (!contract || !contract.allowed.includes(key)) fail('CLI_ARGUMENT', `Option ${item} is not allowed for ${command ?? 'missing command'}`);
    if (Object.hasOwn(options, key)) fail('CLI_ARGUMENT', `Option ${item} may appear only once`);
    if (key === 'notify_only' || key === 'allow_test_signers') options[key] = true;
    else {
      const value = rest[index + 1];
      if (!value || value.startsWith('--')) fail('CLI_ARGUMENT', `${item} requires a value`);
      options[key] = value;
      index += 1;
    }
  }
  if (contract) {
    for (const key of contract.required) {
      if (!Object.hasOwn(options, key)) fail('CLI_ARGUMENT', `${command} requires --${key.replaceAll('_', '-')}`);
    }
  }
  return { command, options };
}

async function readJson(path, label) {
  if (!path) fail('CLI_ARGUMENT', `${label} path is required`);
  const absolute = resolve(path);
  try {
    const before = await lstat(absolute);
    if (!before.isFile() || before.isSymbolicLink()) fail('JSON_FILE_CUSTODY', `${label} must be a regular non-symlink file`);
    const bytes = await readFile(absolute);
    const after = await lstat(absolute);
    if (before.dev !== after.dev || before.ino !== after.ino || before.size !== after.size || before.mtimeMs !== after.mtimeMs) {
      fail('JSON_FILE_RACE', `${label} changed while being read`);
    }
    return JSON.parse(bytes.toString('utf8'));
  } catch (error) {
    if (error instanceof Sector14Error) throw error;
    fail('JSON_READ', `Cannot read ${label}: ${error.message}`);
  }
}

async function readRuntime(path) {
  if (!path) fail('CLI_ARGUMENT', 'runtime path is required');
  const absolute = resolve(path);
  const info = await stat(absolute).catch((error) => fail('JSON_READ', `Cannot inspect runtime: ${error.message}`));
  if (!info.isDirectory()) return readJson(absolute, 'runtime');
  for (const name of ['runtime-config.json', 'runtime.json']) {
    try { return await readJson(resolve(absolute, name), 'runtime'); } catch (error) {
      if (error.code !== 'JSON_READ') throw error;
    }
  }
  fail('JSON_READ', 'Runtime directory contains no runtime-config.json or runtime.json');
}

async function loadAdapters(config, runtime, purpose) {
  validateRuntimeConfig(runtime);
  const candidatePolicy = await readJson(runtime.policy_candidate_path, 'manifested candidate policy');
  if (digestCanonical(candidatePolicy) !== runtime.policy_candidate_digest) fail('POLICY_CANDIDATE_DIGEST_UNBOUND', 'Manifested candidate policy differs from runtime candidate digest');
  const boundPolicy = await readJson(runtime.policy_path, 'bound policy');
  if (digestCanonical(boundPolicy) !== runtime.policy_digest || digestCanonical(boundPolicy) !== digestCanonical(config)) {
    fail('POLICY_PATH_BINDING_MISMATCH', 'Runtime policy path does not resolve to the supplied exact policy object');
  }
  if (runtime.activation_state === 'SECTOR14_ENFORCED') {
    validateAdoptedPolicy(candidatePolicy, boundPolicy);
  } else {
    validateSector14Policy(candidatePolicy, { expectedStatus: 'CONSTITUTIONAL_POLICY_CANDIDATE_NOT_ACTIVE' });
    if (digestCanonical(candidatePolicy) !== digestCanonical(boundPolicy)) fail('SHADOW_POLICY_DRIFT', 'Shadow policy must remain the exact manifested candidate');
  }
  const hostBindingDocument = await readJson(runtime.host_binding_path, 'host binding');
  if (digestCanonical(hostBindingDocument) !== runtime.host_binding_digest) {
    fail('HOST_BINDING_DIGEST_MISMATCH', 'Host binding object differs from runtime digest');
  }
  validateHostBindingDocument(hostBindingDocument);
  assertHostBindingPolicy(hostBindingDocument, config);
  if (resolve(process.execPath) !== resolve(runtime.node_runtime_executable_path)) {
    fail('NODE_RUNTIME_PATH_MISMATCH', 'The running Node interpreter is not the exact launchd-bound executable');
  }
  const nodeRuntimeBytes = await readFile(runtime.node_runtime_executable_path);
  if (sha256Hex(nodeRuntimeBytes) !== runtime.node_runtime_executable_sha256 ||
      hostBindingDocument.paths_private.node_runtime_executable_absolute !== runtime.node_runtime_executable_path ||
      hostBindingDocument.components.node_runtime_executable_digest_sha256 !== runtime.node_runtime_executable_sha256 ||
      hostBindingDocument.components.node_runtime_code_requirement_digest_sha256 !== runtime.node_runtime_code_requirement_sha256) {
    fail('NODE_RUNTIME_BINDING_MISMATCH', 'Node interpreter bytes/path/code requirement are not joined across runtime and host binding');
  }
  if (runtime.activation_state === 'SECTOR14_ENFORCED' &&
      config.policy_status !== 'CONSTITUTIONAL_POLICY_ADOPTED_ACTIVE') {
    fail('ADOPTED_POLICY_REQUIRED', 'ENFORCED mode requires an Owner/root-adopted active policy materialization');
  }
  const coordinatorPurpose = purpose === 'COORDINATOR';
  const watchdogPurpose = purpose === 'WATCHDOG';
  if (!coordinatorPurpose && !watchdogPurpose) fail('ADAPTER_PURPOSE', 'Adapter purpose must be COORDINATOR or WATCHDOG');
  const pathKey = coordinatorPurpose ? 'coordinator_adapter_module_path' : 'watchdog_adapter_module_path';
  const digestKey = coordinatorPurpose ? 'coordinator_adapter_module_sha256' : 'watchdog_adapter_module_sha256';
  const componentKey = coordinatorPurpose
    ? 'coordinator_adapter_module_digest_sha256'
    : 'watchdog_adapter_module_digest_sha256';
  const adapterPath = resolve(runtime[pathKey]);
  const adapterStat = await lstat(adapterPath);
  const currentUid = typeof process.getuid === 'function' ? process.getuid() : null;
  const ownerAllowed = runtime.activation_state === 'SECTOR14_ENFORCED'
    ? adapterStat.uid === 0
    : (currentUid === null || adapterStat.uid === 0 || adapterStat.uid === currentUid);
  if (!adapterStat.isFile() || adapterStat.isSymbolicLink() ||
      (adapterStat.mode & 0o022) !== 0 ||
      !ownerAllowed) {
    fail('ADAPTER_INSTALL_CUSTODY', 'Adapter must be a regular, non-symlink, immutable-to-service file; ENFORCED adapters must be root-owned and never group/world-writable');
  }
  const adapterBytes = await readFile(adapterPath);
  const adapterStatAfterRead = await lstat(adapterPath);
  if (adapterStat.dev !== adapterStatAfterRead.dev || adapterStat.ino !== adapterStatAfterRead.ino ||
      adapterStat.size !== adapterStatAfterRead.size || adapterStat.mtimeMs !== adapterStatAfterRead.mtimeMs) {
    fail('ADAPTER_INSTALL_RACE', 'Adapter path changed while its bound bytes were read');
  }
  if (sha256Hex(adapterBytes) !== runtime[digestKey]) {
    fail('ADAPTER_MODULE_DIGEST_MISMATCH', 'Adapter module raw bytes differ from the runtime binding');
  }
  if (hostBindingDocument.components[componentKey] !== runtime[digestKey]) {
    fail('ADAPTER_HOST_BINDING_MISMATCH', 'Runtime adapter bytes differ from the adopted host component binding');
  }
  const module = await loadTrustedAdapterModule(adapterBytes, purpose, runtime[digestKey]);
  const factoryName = coordinatorPurpose
    ? 'createSector14CoordinatorAdapters'
    : 'createSector14WatchdogAdapters';
  if (typeof module[factoryName] !== 'function') fail('ADAPTER_MODULE_INVALID', `Adapter module must export ${factoryName}`);
  const adapters = coordinatorPurpose
    ? await module[factoryName]({ config, runtime, hostBindingDocument })
    : await module[factoryName]({
      policy: config,
      runtimeProjection: Object.freeze({
        schema: runtime.schema,
        activation_state: runtime.activation_state,
        effect_mode: runtime.effect_mode,
        loop_mode: runtime.loop_mode,
        runtime_binding_digest: runtime.runtime_binding_digest,
        policy_digest: runtime.policy_digest,
        host_binding_digest: runtime.host_binding_digest,
      }),
    });
  if (adapters.clock?.provider !== 'NATIVE_SECTOR14_MACH_CONTINUOUS_TIME') {
    fail('NATIVE_CLOCK_ADAPTER_REQUIRED', 'ENFORCED and shadow runtime require the bound native monotonic clock adapter');
  }
  if (watchdogPurpose) {
    const watchdogStore = adapters.watchdogStore;
    if (!watchdogStore || watchdogStore.scope !== 'WATCHDOG_LOCAL_OBSERVATIONS_ONLY' ||
        watchdogStore.authority === 'MINI/G0' || typeof watchdogStore.commitSlotAdmissions === 'function' ||
        typeof watchdogStore.loadRootState !== 'function' || typeof watchdogStore.writeWatchdogObservation !== 'function') {
      fail('WATCHDOG_CUSTODY_FORBIDDEN', 'Watchdog adapter must expose only root-state reads and a local observation sink');
    }
    return {
      store: watchdogStore,
      clock: adapters.clock,
      notifier: adapters.notifier,
    };
  }
  if (adapters.store?.authority !== 'MINI/G0' || adapters.store?.atomicSlotCommit !== true ||
      adapters.store?.samplesAdmissionClockInsideAtomicCommit !== true ||
      adapters.store?.atomicSlotDirectiveCas !== true ||
      adapters.store?.advancesSlotDirectiveAtomically !== true ||
      adapters.store?.writerBindingDigest !== runtime.writer_binding.writer_binding_digest ||
      adapters.store?.scope !== runtime.writer_binding.store_scope) {
    fail('G0_WRITER_BINDING_MISMATCH', 'Adapter store is not the exact bound G0 atomic writer with in-transaction admission-clock sampling and durable slot-directive CAS');
  }
  assertSqliteConnectionGuards(adapters.store.sqliteConnectionGuards);
  if (runtime.activation_state === 'SECTOR14_SHADOW_BOUND' &&
      (runtime.capabilities.live_aen_append || adapters.store.scope !== 'SHADOW_STAGING')) {
    fail('SHADOW_EFFECT_FENCE', 'Shadow adapter may write only to the staging store');
  }
  if (runtime.activation_state === 'SECTOR14_ENFORCED') {
    if (adapters.activationAuthority?.authority !== 'MINI/G0' ||
        typeof adapters.activationAuthority.loadAuthenticatedActivationProof !== 'function') {
      fail('ENFORCED_ACTIVATION_AUTHORITY_REQUIRED', 'ENFORCED runtime requires the authenticated MINI/G0 activation authority adapter');
    }
    validateEnforcementAdmissionProof(await adapters.activationAuthority.loadAuthenticatedActivationProof(), {
      runtime,
      policy: config,
      hostBinding: hostBindingDocument,
    });
  }
  return { ...adapters, hostBindingDocument, runtimeDocument: runtime, policyCandidateDocument: candidatePolicy };
}

async function sampleBoundCurrentObservation(adapters) {
  if (adapters.clock?.provider !== 'NATIVE_SECTOR14_MACH_CONTINUOUS_TIME' ||
      typeof adapters.clock.readCurrentObservation !== 'function') {
    fail('NATIVE_CLOCK_ADAPTER_REQUIRED', 'Command requires the bound native continuous-clock observation provider');
  }
  const observation = await adapters.clock.readCurrentObservation();
  exactObjectKeys(observation, ['source', 'boot_session_id', 'continuous_ns', 'utc', 'host_binding_digest'], 'native clock observation');
  if (observation.source !== 'NATIVE_SECTOR14_MACH_CONTINUOUS_TIME' ||
      observation.host_binding_digest !== digestCanonical(adapters.hostBindingDocument)) {
    fail('NATIVE_CLOCK_BINDING_MISMATCH', 'Native clock observation does not bind the adopted host');
  }
  return observation;
}

async function runCoordinator(options) {
  const config = await readJson(options.config, 'config');
  const runtime = await readRuntime(options.runtime);
  const adapters = await loadAdapters(config, runtime, 'COORDINATOR');
  const coordinator = new Sector14Coordinator({
    ...adapters,
    verifierOptions: adapters.verifierOptions ?? {},
    policy: config,
  });
  const result = runtime.loop_mode === 'DAEMON'
    ? await coordinator.runSelfEnforcedLoop({ slotSource: adapters.slotSource })
    : await coordinator.runSlot(await adapters.slotSource.nextDueSlot({ once: true }));
  return { command: 'coordinator', status: runtime.activation_state === 'SECTOR14_SHADOW_BOUND' ? 'SHADOW_COMPLETED_NO_LIVE_EFFECTS' : 'ENFORCED_EFFECT_EXECUTED_OVERALL_STATE_EXTERNAL', result };
}

async function runWatchdog(options) {
  if (!options.notify_only) fail('WATCHDOG_NOTIFY_ONLY', 'watchdog command requires --notify-only');
  const config = await readJson(options.config, 'config');
  const runtime = await readRuntime(options.runtime);
  const adapters = await loadAdapters(config, runtime, 'WATCHDOG');
  const watchdog = new Sector14Watchdog({ ...adapters, policy: config });
  return { command: 'watchdog', status: 'OBSERVED', observations: await watchdog.inspect({ notifyOnly: true }) };
}

async function runValidateFinalActivation(options) {
  const config = await readJson(options.config, 'config');
  const runtime = await readRuntime(options.runtime);
  if (runtime.activation_state !== 'SECTOR14_ENFORCED') {
    fail('FINAL_ACTIVATION_ENFORCED_REQUIRED', 'Final activation validation is unavailable before SECTOR14_ENFORCED cutover');
  }
  const adapters = await loadAdapters(config, runtime, 'COORDINATOR');
  const authority = adapters.finalActivationAuthority;
  if (!authority || authority.authority !== 'MINI/G0' ||
      authority.scope !== 'FINAL_ACTIVATION_VALIDATION_READ_ONLY' ||
      typeof authority.loadCompleteValidationEvidence !== 'function') {
    fail('FINAL_ACTIVATION_AUTHORITY_REQUIRED', 'Measured coordinator adapter lacks the exact read-only final-activation evidence authority');
  }
  const record = await readJson(options.record, 'immutable final activation record');
  const recordDigest = digestCanonical(record);
  const observation = await sampleBoundCurrentObservation(adapters);
  const evidence = exactObjectKeys(
    await authority.loadCompleteValidationEvidence({ recordDigest, observation }),
    FINAL_ACTIVATION_EVIDENCE_KEYS,
    'final activation validation evidence',
  );
  const receipt = validateFinalActivationRecord(record, {
    ...evidence,
    hostBindingDocument: adapters.hostBindingDocument,
    runtimeDocument: runtime,
    policyCandidateDocument: adapters.policyCandidateDocument,
    policyDocument: config,
    nowUtc: observation.utc,
    validationBootSessionId: observation.boot_session_id,
    validationMonotonicNs: observation.continuous_ns,
  });
  return {
    command: 'validate-final-activation',
    state: 'VALIDATED_NO_REGISTRATION_SIDE_EFFECT',
    record_digest: recordDigest,
    validation_receipt: receipt,
  };
}

async function runCurrentLive(options) {
  const config = await readJson(options.config, 'config');
  const runtime = await readRuntime(options.runtime);
  if (runtime.activation_state !== 'SECTOR14_ENFORCED') {
    fail('CURRENT_LIVE_ENFORCED_REQUIRED', 'Current LIVE evaluation is unavailable before SECTOR14_ENFORCED cutover');
  }
  const adapters = await loadAdapters(config, runtime, 'COORDINATOR');
  const reader = adapters.currentLiveEvidenceReader;
  if (!reader || reader.authority !== 'MINI/G0' ||
      reader.scope !== 'CURRENT_LIVE_HISTORICAL_READ_ONLY' || reader.canonicalLatestOnly !== true ||
      typeof reader.loadCurrentLiveHistoricalEvidence !== 'function') {
    fail('CURRENT_LIVE_HISTORICAL_READER_REQUIRED', 'Measured coordinator adapter lacks the canonical-latest historical evidence reader');
  }
  const historical = exactObjectKeys(
    await reader.loadCurrentLiveHistoricalEvidence(),
    CURRENT_LIVE_HISTORICAL_KEYS,
    'current LIVE historical evidence',
  );
  const decision = await evaluateCurrentLiveDecision({
    ...historical,
    hostBindingDocument: adapters.hostBindingDocument,
    runtimeDocument: runtime,
    policy: config,
    policyDigest: runtime.policy_digest,
    runtimeBindingDigest: runtime.runtime_binding_digest,
  }, {
    clock: adapters.clock,
    currentStateReader: adapters.currentStateReader,
  });
  const decisionStore = adapters.currentLiveDecisionStore;
  if (!decisionStore || decisionStore.authority !== 'MINI/G0' ||
      decisionStore.scope !== 'CURRENT_LIVE_DECISION_ATOMIC' ||
      decisionStore.atomicLatestSnapshotCas !== true || decisionStore.appendOnlyDecisionLog !== true ||
      decisionStore.recordsRedWithoutActiveAuthorization !== true ||
      decisionStore.transactionMode !== 'BEGIN_IMMEDIATE' ||
      typeof decisionStore.commitCurrentLiveDecision !== 'function') {
    fail('CURRENT_LIVE_DECISION_STORE_REQUIRED', 'Current LIVE requires the exact append-only MINI/G0 decision store with latest-snapshot CAS');
  }
  assertSqliteConnectionGuards(decisionStore.sqliteConnectionGuards);
  const admissionReceipt = await decisionStore.commitCurrentLiveDecision({ decision });
  validateCurrentLiveDecisionAdmissionReceipt(admissionReceipt, {
    decision,
    hostBindingDocument: adapters.hostBindingDocument,
  });
  return { command: 'current-live', decision, admission_receipt: admissionReceipt };
}

async function runRegisterFinalActivation(options) {
  const config = await readJson(options.config, 'config');
  const runtime = await readRuntime(options.runtime);
  if (runtime.activation_state !== 'SECTOR14_ENFORCED') {
    fail('FINAL_ACTIVATION_ENFORCED_REQUIRED', 'Final activation registration is unavailable before SECTOR14_ENFORCED cutover');
  }
  const adapters = await loadAdapters(config, runtime, 'COORDINATOR');
  const authority = adapters.finalActivationRegistrationAuthority;
  if (!authority || authority.authority !== 'MINI/G0' ||
      authority.scope !== 'FINAL_ACTIVATION_REGISTRATION_ATOMIC' ||
      authority.atomicRegistration !== true ||
      authority.samplesClockAndAuthorizationInsideTransaction !== true ||
      authority.transactionMode !== 'BEGIN_IMMEDIATE' ||
      !Array.isArray(authority.clockGuardFunctions) ||
      authority.clockGuardFunctions.length !== FINAL_ACTIVATION_REGISTRATION_CLOCK_GUARD_FUNCTIONS.length ||
      authority.clockGuardFunctions.some((name, index) => name !== FINAL_ACTIVATION_REGISTRATION_CLOCK_GUARD_FUNCTIONS[index]) ||
      typeof authority.registerValidatedFinalActivation !== 'function') {
    fail('FINAL_ACTIVATION_REGISTRATION_AUTHORITY_REQUIRED', 'Measured adapter lacks the exact atomic MINI/G0 final-activation registration authority and native clock guards');
  }
  assertSqliteConnectionGuards(authority.sqliteConnectionGuards);
  const record = await readJson(options.record, 'immutable final activation record');
  const validationReceipt = await readJson(options.validation_receipt, 'final activation validation receipt');
  validateFinalActivationValidationReceipt(validationReceipt, {
    bindingId: adapters.hostBindingDocument.binding_id,
  });
  if (digestCanonical(record) !== validationReceipt.record_digest) {
    fail('FINAL_ACTIVATION_REGISTRATION_RECORD_MISMATCH', 'Registration record differs from the exact validated final-activation record');
  }
  const registrationResult = await authority.registerValidatedFinalActivation({ record, validationReceipt });
  if (!registrationResult || typeof registrationResult !== 'object' || Array.isArray(registrationResult) ||
      !registrationResult.registration_receipt ||
      !registrationResult.registration_authorization_status_receipt ||
      !registrationResult.registration_authorization_state_events ||
      !registrationResult.registration_authorization_ledger_event ||
      !registrationResult.registration_authorization_ledger_predecessor ||
      !registrationResult.registration_predecessor_binding) {
    fail('FINAL_ACTIVATION_REGISTRATION_EVIDENCE_REQUIRED', 'Atomic final-activation registration must return the receipt plus its fresh authorization, local-ledger predecessor/admission event, state projection, and AEN predecessor binding evidence');
  }
  const registrationReceipt = registrationResult.registration_receipt;
  validateFinalActivationRegistrationReceipt(registrationReceipt, {
    record,
    validationReceipt,
    hostBindingDocument: adapters.hostBindingDocument,
    registrationAuthorizationStatusReceipt: registrationResult.registration_authorization_status_receipt,
    registrationAuthorizationBinding: registrationResult.registration_predecessor_binding,
    registrationAuthorizationStateEvents: registrationResult.registration_authorization_state_events,
    registrationAuthorizationLedgerEvent: registrationResult.registration_authorization_ledger_event,
    registrationAuthorizationLedgerPredecessor: registrationResult.registration_authorization_ledger_predecessor,
    runtimeDocument: runtime,
    expectedEnforcementAdmissionRecordDigest: validationReceipt.enforcement_admission_record_digest,
  });
  return {
    command: 'register-final-activation',
    state: 'ATOMIC_G0_REGISTRATION_COMMITTED',
    registration_receipt: registrationReceipt,
  };
}

async function main() {
  const { command, options } = parseArgs(process.argv.slice(2));
  if (command === 'coordinator') return runCoordinator(options);
  if (command === 'watchdog') return runWatchdog(options);
  if (command === 'validate-final-activation') return runValidateFinalActivation(options);
  if (command === 'register-final-activation') return runRegisterFinalActivation(options);
  if (command === 'current-live') return runCurrentLive(options);
  if (command === 'postcheck') {
    const envelope = await readJson(options.envelope, 'envelope');
    return verifyEnvelopeCryptography(envelope, {
      allowTestSigners: options.allow_test_signers === true,
      trustedPublicKeyFingerprints: options.trusted_key_fingerprint ? [options.trusted_key_fingerprint] : [],
      verifierRuntime: 'IN_PROCESS_TEST_ONLY',
    });
  }
  if (command === 'public-commitment') {
    const envelope = await readJson(options.envelope, 'envelope');
    const postcheckReceipt = await readJson(options.postcheck_receipt, 'postcheck receipt');
    return createPublicCommitment(envelope, {
      postcheckReceipt,
      allowTestSigners: options.allow_test_signers === true,
      trustedPublicKeyFingerprints: options.trusted_key_fingerprint ? [options.trusted_key_fingerprint] : [],
    });
  }
  if (command === 'finalize-aggregate') {
    return finalizeAggregate(
      await readJson(options.aggregate, 'aggregate'),
      await readJson(options.finality_receipt, 'finality receipt'),
      await readJson(options.sector12_5_validation, 'Sector 12.5 validation'),
      {
        hostBindingDocument: await readJson(options.host_binding, 'host binding'),
        aggregateAdmissionProof: await readJson(options.aggregate_admission_proof, 'G0 aggregate admission proof'),
      },
    );
  }
  fail('CLI_COMMAND', 'Commands: coordinator, watchdog, validate-final-activation, register-final-activation, current-live, postcheck, public-commitment, finalize-aggregate');
}

try {
  process.stdout.write(canonicalLine(await main()));
} catch (error) {
  const body = {
    status: 'ERROR',
    code: error instanceof Sector14Error ? error.code : 'UNEXPECTED',
    message: error.message,
  };
  process.stderr.write(canonicalLine(body));
  process.exitCode = 2;
}
