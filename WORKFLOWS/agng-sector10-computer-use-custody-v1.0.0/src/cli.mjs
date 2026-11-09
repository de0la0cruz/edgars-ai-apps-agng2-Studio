#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { compileActiveConfiguration } from "./activation.mjs";
import { runBroker } from "./broker.mjs";
import { canonicalize, parseJsonStrict, sha256Bytes } from "./canonical.mjs";
import { assembleRootAttestations, generateOwnerActivationKey, generateRootAttestation, prepareActiveAuthorization, prepareActiveCutoverAdmission, prepareActiveStartAdmission, prepareActuatorMaterializationAdmission, prepareShadowInstallAdmission, signActiveAuthorization, signActiveCutoverAdmission, signActiveStartAdmission, writeCeremonyOutput } from "./ceremony.mjs";
import { brokerRequest, publicStatusRequest } from "./client.mjs";
import { loadConfig, validateConfigObject } from "./config.mjs";
import { asErrorResult, invariant } from "./errors.mjs";
import { CustodyJournal } from "./journal.mjs";
import { makeCommandEnvelope, readPrivateKey } from "./signing.mjs";
import { materializeActive, materializeActuator, materializeShadow, startActive, startShadow } from "./install.mjs";

const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const COMMAND_FLAGS = Object.freeze({
  "verify-config": ["config"], doctor: ["config"],
  serve: ["config", "candidate-config", "authorization", "owner-public-key", "admission", "materialization-proof", "start-admission-proof", "start-permit", "cutover-proof"],
  "materialize-shadow": ["config", "admission"], "start-shadow": ["config", "admission"], "materialize-actuator": ["config", "admission"],
  "materialize-active": ["config", "candidate-config", "owner-public-key", "authorization", "admission"], "start-active": ["config", "receipt", "start-admission"],
  status: ["socket"], send: ["socket", "request"], "sign-command": ["config", "payload", "private-key", "operation", "root"],
  "generate-root-attestation": ["candidate-config", "root", "key-id", "attestation-evidence-sha256", "private-key-output", "public-key-output", "attestation-output"],
  "generate-owner-key": ["candidate-config", "key-id", "private-key-output", "public-key-output"],
  "assemble-root-attestations": ["candidate-config", "a0", "c0", "g0", "output"],
  "prepare-active-authorization": ["candidate-config", "manifest", "owner-public-key", "root-attestations", "intent", "output"],
  "sign-active-authorization": ["candidate-config", "manifest", "owner-public-key", "owner-private-key", "unsigned-authorization", "output"],
  "prepare-active-cutover-admission": ["config", "manifest", "authorization", "intent", "output"],
  "sign-active-cutover-admission": ["config", "manifest", "authorization", "g0-private-key", "unsigned-admission", "output"],
  "prepare-active-start-admission": ["config", "manifest", "authorization", "materialization-receipt", "materialization-proof", "intent", "output"],
  "sign-active-start-admission": ["config", "manifest", "authorization", "materialization-receipt", "materialization-proof", "g0-private-key", "unsigned-admission", "output"],
  "prepare-shadow-install-admission": ["candidate-config", "manifest", "intent", "output"],
  "prepare-actuator-materialization-admission": ["candidate-config", "intent", "output"],
  "compile-active": ["candidate-config", "manifest", "authorization", "owner-public-key", "output"], "verify-journal": ["config"]
});

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let index = 0; index < argv.length; index += 1) {
    const item = argv[index];
    if (!item.startsWith("--")) { positional.push(item); continue; }
    const key = item.slice(2);
    invariant(key.length > 0 && flags[key] === undefined, "CLI_ARGUMENT_INVALID", "CLI flag is empty or repeated.", { key });
    const next = argv[index + 1];
    if (next === undefined || next.startsWith("--")) flags[key] = true;
    else { flags[key] = next; index += 1; }
  }
  return { positional, flags };
}

function requireFlag(flags, key) {
  invariant(typeof flags[key] === "string" && flags[key].length > 0, "CLI_ARGUMENT_REQUIRED", `--${key} is required.`);
  return flags[key];
}

async function jsonFile(path, context) { return parseJsonStrict(await readFile(path, "utf8"), context); }
function output(value) { process.stdout.write(`${canonicalize(value)}\n`); }

async function main() {
  const { positional, flags } = parseArgs(process.argv.slice(2));
  const command = positional[0];
  invariant(command, "CLI_COMMAND_REQUIRED", "Expected a Sector 10 command.");
  invariant(Object.hasOwn(COMMAND_FLAGS, command), "CLI_COMMAND_UNKNOWN", "Unknown Sector 10 command.", { command });
  invariant(positional.length === 1, "CLI_POSITIONAL_ARGUMENT_INVALID", "Sector 10 commands accept exactly one positional command name and no ignored positional arguments.", { positional });
  const unknownFlags = Object.keys(flags).filter((flag) => !COMMAND_FLAGS[command].includes(flag));
  invariant(unknownFlags.length === 0, "CLI_FLAG_UNKNOWN", "Sector 10 command contains unknown or inapplicable flags; nothing was executed.", { command, unknownFlags });
  if (command === "verify-config") {
    const loaded = await loadConfig(requireFlag(flags, "config"));
    output({ terminal: "SECTOR10_CONFIG_VERIFIED", configSha256: loaded.sha256, runtimeMode: loaded.config.runtimeMode, allowActivation: loaded.config.allowActivation });
    return;
  }
  if (command === "doctor") {
    const loaded = await loadConfig(requireFlag(flags, "config"));
    const [major, minor, patch] = process.versions.node.split(".").map(Number);
    const nodeCompatible = major > 22 || (major === 22 && (minor > 13 || (minor === 13 && patch >= 0)));
    const platformCompatible = process.platform === "darwin";
    const socketFitsDarwinSunPath = Buffer.byteLength(loaded.config.socketPath) + 1 <= 104;
    output({
      terminal: nodeCompatible ? "SECTOR10_DOCTOR_STATIC_CHECKS_ONLY_HOST_READBACK_REQUIRED" : "NODE_RUNTIME_UNAVAILABLE",
      protocol: loaded.config.protocol,
      configSha256: loaded.sha256,
      nodeVersion: process.version,
      nodeCompatible,
      platform: process.platform,
      platformCompatible,
      architecture: process.arch,
      socketPathUtf8Bytes: Buffer.byteLength(loaded.config.socketPath) + 1,
      socketFitsDarwinSunPath,
      packageRoot: PACKAGE_ROOT,
      localStaticChecksPassed: nodeCompatible && socketFitsDarwinSunPath,
      hostInstallCapabilityEstablished: false,
      hostBindingsCurrent: false,
      aenStatusEstablished: false,
      externalEffectsAuthorized: false,
      next: "AUTHENTICATED_ROOT_RUNS_AEN_STATUS_AND_G0_RUNS_MACOS_AGENTASTIC_DOCTOR"
    });
    return;
  }
  if (command === "serve") {
    const { config, canonicalPath } = await loadConfig(requireFlag(flags, "config"));
    if (config.runtimeMode === "CANDIDATE") invariant(Object.keys(flags).length === 1, "CLI_FLAG_INAPPLICABLE", "Candidate serve accepts only --config; ACTIVE provenance flags cannot be presented and ignored.");
    const activeRuntimeSources = config.runtimeMode === "ACTIVE"
      ? {
        packageRoot: PACKAGE_ROOT,
        configPath: canonicalPath,
        candidateConfigPath: requireFlag(flags, "candidate-config"),
        authorizationPath: requireFlag(flags, "authorization"),
        ownerPublicKeyPath: requireFlag(flags, "owner-public-key"),
        admissionPath: requireFlag(flags, "admission"),
        materializationProofPath: requireFlag(flags, "materialization-proof"),
        startAdmissionProofPath: requireFlag(flags, "start-admission-proof"),
        startPermitPath: requireFlag(flags, "start-permit"),
        cutoverProofPath: requireFlag(flags, "cutover-proof")
      }
      : null;
    const broker = await runBroker(config, { activeRuntimeSources });
    output({ terminal: config.runtimeMode === "ACTIVE" ? "SECTOR10_BROKER_ACTIVE" : "SECTOR10_SHADOW_BROKER_RUNNING", socketPath: config.socketPath, bootId: broker.engine.bootId });
    const stop = async () => { await broker.closeServer(); process.exit(0); };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
    await new Promise(() => {});
  }
  if (command === "materialize-shadow") {
    const { config } = await loadConfig(requireFlag(flags, "config"));
    output(await materializeShadow({ packageRoot: PACKAGE_ROOT, config, admissionPath: requireFlag(flags, "admission") }));
    return;
  }
  if (command === "start-shadow") {
    const configPath = requireFlag(flags, "config");
    const { config, canonicalPath } = await loadConfig(configPath);
    output(await startShadow({ config, configPath: canonicalPath, admissionPath: requireFlag(flags, "admission") }));
    return;
  }
  if (command === "materialize-actuator") {
    const { config } = await loadConfig(requireFlag(flags, "config"));
    output(await materializeActuator({ packageRoot: PACKAGE_ROOT, config, admissionPath: requireFlag(flags, "admission") }));
    return;
  }
  if (command === "materialize-active") {
    const configPath = requireFlag(flags, "config");
    const { config, canonicalPath } = await loadConfig(configPath);
    output(await materializeActive({ packageRoot: PACKAGE_ROOT, config, configPath: canonicalPath, candidateConfigPath: requireFlag(flags, "candidate-config"), ownerPublicKeyPath: requireFlag(flags, "owner-public-key"), authorizationPath: requireFlag(flags, "authorization"), admissionPath: requireFlag(flags, "admission") }));
    return;
  }
  if (command === "start-active") {
    const configPath = requireFlag(flags, "config");
    const { config, canonicalPath } = await loadConfig(configPath);
    output(await startActive({ packageRoot: PACKAGE_ROOT, config, configPath: canonicalPath, materializationReceiptPath: requireFlag(flags, "receipt"), startAdmissionPath: requireFlag(flags, "start-admission") }));
    return;
  }
  if (command === "status") {
    output(await brokerRequest(requireFlag(flags, "socket"), publicStatusRequest()));
    return;
  }
  if (command === "send") {
    output(await brokerRequest(requireFlag(flags, "socket"), await jsonFile(requireFlag(flags, "request"), "broker request file")));
    return;
  }
  if (command === "sign-command") {
    const { config } = await loadConfig(requireFlag(flags, "config"));
    const payload = await jsonFile(requireFlag(flags, "payload"), "command payload");
    const privateKeyPem = config.runtimeMode === "ACTIVE" ? await readPrivateKey(requireFlag(flags, "private-key")) : null;
    output(makeCommandEnvelope({ config, operation: requireFlag(flags, "operation"), rootId: requireFlag(flags, "root"), payload, privateKeyPem }));
    return;
  }
  if (command === "generate-root-attestation") {
    output(await generateRootAttestation({
      candidateConfigPath: requireFlag(flags, "candidate-config"), rootId: requireFlag(flags, "root"), keyId: requireFlag(flags, "key-id"),
      attestationEvidenceSha256: requireFlag(flags, "attestation-evidence-sha256"), privateKeyOutputPath: requireFlag(flags, "private-key-output"),
      publicKeyOutputPath: requireFlag(flags, "public-key-output"), attestationOutputPath: requireFlag(flags, "attestation-output")
    }));
    return;
  }
  if (command === "generate-owner-key") {
    output(await generateOwnerActivationKey({ candidateConfigPath: requireFlag(flags, "candidate-config"), keyId: requireFlag(flags, "key-id"), privateKeyOutputPath: requireFlag(flags, "private-key-output"), publicKeyOutputPath: requireFlag(flags, "public-key-output") }));
    return;
  }
  if (command === "assemble-root-attestations") {
    output(await assembleRootAttestations({ candidateConfigPath: requireFlag(flags, "candidate-config"), a0AttestationPath: requireFlag(flags, "a0"), c0AttestationPath: requireFlag(flags, "c0"), g0AttestationPath: requireFlag(flags, "g0"), outputPath: requireFlag(flags, "output") }));
    return;
  }
  if (command === "prepare-active-authorization") {
    output(await prepareActiveAuthorization({ candidateConfigPath: requireFlag(flags, "candidate-config"), manifestPath: requireFlag(flags, "manifest"), ownerPublicKeyPath: requireFlag(flags, "owner-public-key"), rootAttestationSetPath: requireFlag(flags, "root-attestations"), intentPath: requireFlag(flags, "intent"), outputPath: requireFlag(flags, "output") }));
    return;
  }
  if (command === "sign-active-authorization") {
    output(await signActiveAuthorization({ candidateConfigPath: requireFlag(flags, "candidate-config"), manifestPath: requireFlag(flags, "manifest"), ownerPublicKeyPath: requireFlag(flags, "owner-public-key"), ownerPrivateKeyPath: requireFlag(flags, "owner-private-key"), unsignedAuthorizationPath: requireFlag(flags, "unsigned-authorization"), outputPath: requireFlag(flags, "output") }));
    return;
  }
  if (command === "prepare-active-cutover-admission") {
    output(await prepareActiveCutoverAdmission({ activeConfigPath: requireFlag(flags, "config"), manifestPath: requireFlag(flags, "manifest"), authorizationPath: requireFlag(flags, "authorization"), intentPath: requireFlag(flags, "intent"), outputPath: requireFlag(flags, "output") }));
    return;
  }
  if (command === "sign-active-cutover-admission") {
    output(await signActiveCutoverAdmission({ activeConfigPath: requireFlag(flags, "config"), manifestPath: requireFlag(flags, "manifest"), authorizationPath: requireFlag(flags, "authorization"), g0PrivateKeyPath: requireFlag(flags, "g0-private-key"), unsignedAdmissionPath: requireFlag(flags, "unsigned-admission"), outputPath: requireFlag(flags, "output") }));
    return;
  }
  if (command === "prepare-active-start-admission") {
    output(await prepareActiveStartAdmission({ activeConfigPath: requireFlag(flags, "config"), manifestPath: requireFlag(flags, "manifest"), authorizationPath: requireFlag(flags, "authorization"), materializationReceiptPath: requireFlag(flags, "materialization-receipt"), materializationProofPath: requireFlag(flags, "materialization-proof"), intentPath: requireFlag(flags, "intent"), outputPath: requireFlag(flags, "output") }));
    return;
  }
  if (command === "sign-active-start-admission") {
    output(await signActiveStartAdmission({ activeConfigPath: requireFlag(flags, "config"), manifestPath: requireFlag(flags, "manifest"), authorizationPath: requireFlag(flags, "authorization"), materializationReceiptPath: requireFlag(flags, "materialization-receipt"), materializationProofPath: requireFlag(flags, "materialization-proof"), g0PrivateKeyPath: requireFlag(flags, "g0-private-key"), unsignedAdmissionPath: requireFlag(flags, "unsigned-admission"), outputPath: requireFlag(flags, "output") }));
    return;
  }
  if (command === "prepare-shadow-install-admission") {
    output(await prepareShadowInstallAdmission({ candidateConfigPath: requireFlag(flags, "candidate-config"), manifestPath: requireFlag(flags, "manifest"), intentPath: requireFlag(flags, "intent"), outputPath: requireFlag(flags, "output") }));
    return;
  }
  if (command === "prepare-actuator-materialization-admission") {
    output(await prepareActuatorMaterializationAdmission({ packageRoot: PACKAGE_ROOT, candidateConfigPath: requireFlag(flags, "candidate-config"), intentPath: requireFlag(flags, "intent"), outputPath: requireFlag(flags, "output") }));
    return;
  }
  if (command === "compile-active") {
    const candidatePath = requireFlag(flags, "candidate-config");
    const candidateBytes = await readFile(candidatePath);
    const candidate = parseJsonStrict(candidateBytes.toString("utf8"), "candidate configuration");
    validateConfigObject(candidate);
    const manifestBytes = await readFile(requireFlag(flags, "manifest"));
    const authorizationRecord = await jsonFile(requireFlag(flags, "authorization"), "active authorization");
    const ownerPublicKeyPem = await readFile(requireFlag(flags, "owner-public-key"), "utf8");
    const compiled = compileActiveConfiguration({ candidate, candidateConfigSha256: sha256Bytes(candidateBytes), packageManifestSha256: sha256Bytes(manifestBytes), ownerPublicKeyPem, authorizationRecord });
    validateConfigObject(compiled.activeConfiguration);
    if (flags.output !== undefined) {
      invariant(typeof flags.output === "string" && flags.output.length > 0, "CLI_ARGUMENT_REQUIRED", "--output requires one explicit path value.");
      await writeCeremonyOutput(flags.output, `${canonicalize(compiled.activeConfiguration)}\n`);
    }
    output({ terminal: "SECTOR10_ACTIVE_SUCCESSOR_COMPILED_NOT_STARTED", outputPath: flags.output ?? null, activeConfigSha256: sha256Bytes(Buffer.from(`${canonicalize(compiled.activeConfiguration)}\n`)), verification: compiled.verification });
    return;
  }
  if (command === "verify-journal") {
    const { config } = await loadConfig(requireFlag(flags, "config"));
    const journal = new CustodyJournal(config.journalDirectory, { bootId: "boot_readonly_verify" });
    output({ terminal: "SECTOR10_JOURNAL_CHAIN_VALID", ...(await journal.verify()) });
    return;
  }
  invariant(false, "CLI_COMMAND_UNKNOWN", "Unknown Sector 10 command.", { command });
}

try { await main(); }
catch (error) { output(asErrorResult(error)); process.exitCode = 1; }
