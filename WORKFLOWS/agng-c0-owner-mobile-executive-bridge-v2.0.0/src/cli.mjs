#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { loadConfiguration, assertC0Invocation, assertRuntimePathSafety } from "./config.mjs";
import { openRequest } from "./request.mjs";
import { inspectRequest, runForcedGateway } from "./gateway.mjs";
import { admitRequest } from "./admit.mjs";
import { doctor } from "./doctor.mjs";
import { assertOperationalInstall, authorizedKeyLine, installLocal } from "./install.mjs";
import { locateRequest, readCommittedRequest } from "./state.mjs";
import { publicError } from "./security.mjs";
import { loadRootTrust } from "./trust.mjs";
import { readGatewayDecision } from "./decision.mjs";
import { runBootstrapProbe } from "./bootstrap-probe.mjs";
import { verifyHandoffDirectory } from "./verify-handoff.mjs";
import { AenExecutiveLedger, buildDelegationRecord } from "./aen-executive.mjs";
import { brokerLoop, brokerRunOnce, executeApprovedRequest } from "./executive-broker.mjs";
import { canonicalJson, publishNoClobber, sha256 } from "./canonical.mjs";
import { parseStrictJson } from "./security.mjs";
import { installExecutiveBrokerLaunchAgent } from "./broker-install.mjs";

process.umask(0o077);
const argv = process.argv.slice(2);
const command = argv.shift() || "help";
const flags = parseFlags(argv);

try {
  const configuration = loadConfiguration();
  if (["install", "authorized-key-line", "open", "inspect", "wait", "admit", "status", "verify-handoff", "aen-delegation-candidate", "aen-ratify-mobile-delegation", "aen-revoke-mobile-delegation", "install-executive-broker", "execute", "broker-run-once", "broker-daemon"].includes(command)) {
    configuration.trust = loadRootTrust(configuration, { allowUninstalledSource: true });
  } else if (command === "ssh-gateway" && existsSync(configuration.host.trustedGateway.hostTrustPath)) {
    configuration.trust = loadRootTrust(configuration, { allowUninstalledSource: false });
  }
  switch (command) {
    case "doctor":
      output(await doctor(configuration, { contextPath: flags.context }));
      break;
    case "install":
      if (!flags.checklist) throw new Error("Usage: install --checklist <owner-checklist.json>");
      output(await installLocal(configuration, resolve(String(flags.checklist))));
      break;
    case "authorized-key-line":
      if (!flags.public_key) throw new Error("Usage: authorized-key-line --public-key <bridge-key.pub>");
      process.stdout.write(`${await authorizedKeyLine(configuration, resolve(String(flags.public_key)))}\n`);
      break;
    case "open":
      await assertOperationalInstall(configuration);
      assertC0Invocation(configuration);
      assertRuntimePathSafety(configuration, { requireExistingRoot: true });
      if (!flags.spec || !flags.context) throw new Error("Usage: open --spec <open-spec.json> --context <fresh-c0-context.json> [--ttl 900] [--no-push]");
      output(await openRequest({
        specPath: resolve(String(flags.spec)), contextPath: resolve(String(flags.context)), configuration,
        ttlSeconds: flags.ttl, noPush: Boolean(flags.no_push),
      }));
      break;
    case "inspect":
      await assertOperationalInstall(configuration);
      output(await inspectRequest(configuration, requiredPositional(flags, 0, "requestId")));
      break;
    case "wait":
      await assertOperationalInstall(configuration);
      assertC0Invocation(configuration);
      output(await waitForDecision(configuration, requiredPositional(flags, 0, "requestId"), Number(flags.timeout || 0)));
      break;
    case "admit":
      await assertOperationalInstall(configuration);
      assertC0Invocation(configuration);
      if (!flags.context) throw new Error("admit requires --context <fresh-c0-context.json>.");
      output(await admitRequest({
        configuration, requestId: requiredPositional(flags, 0, "requestId"), contextPath: resolve(String(flags.context)),
        notifyAgentastic: !flags.no_agentastic,
      }));
      break;
    case "status":
      await assertOperationalInstall(configuration);
      output(await safeStatus(configuration, requiredPositional(flags, 0, "requestId")));
      break;
    case "verify-handoff":
      await assertOperationalInstall(configuration);
      if (!flags.recipient) throw new Error("verify-handoff requires --recipient A0|G0|A1");
      output(await verifyHandoffDirectory(configuration, resolve(requiredPositional(flags, 0, "handoff directory")), String(flags.recipient)));
      break;
    case "aen-delegation-candidate": {
      await assertOperationalInstall(configuration);
      if (!flags.output) throw new Error("aen-delegation-candidate requires --output <candidate.json>.");
      const record = buildDelegationRecord(configuration, { expiresAtUtc: flags.expires });
      const digest = sha256(Buffer.from(canonicalJson(record)));
      await publishNoClobber(resolve(String(flags.output)), canonicalJson(record), 0o600);
      output({ terminal: "OWNER_MOBILE_DELEGATION_CANDIDATE_SEALED_NOT_ACTIVE", recordPath: resolve(String(flags.output)), recordSha256: digest, perEffectDesktopApprovalRequiredAfterRatification: false, mobileApproveAutomaticallyDispatches: true });
      break;
    }
    case "aen-ratify-mobile-delegation": {
      await assertOperationalInstall(configuration);
      requireOwnerTerminal();
      if (!flags.record) throw new Error("aen-ratify-mobile-delegation requires --record <candidate.json>.");
      const recordBytes = await readFile(resolve(String(flags.record)));
      const record = parseStrictJson(recordBytes.toString("utf8"), "Owner mobile delegation candidate");
      const digest = sha256(recordBytes);
      if (flags.confirm !== digest) throw new Error(`Owner confirmation must equal delegation digest ${digest}.`);
      const aen = new AenExecutiveLedger(configuration);
      try { aen.applyMigration(); output(aen.ratifyDelegation(record)); } finally { aen.close(); }
      break;
    }
    case "aen-revoke-mobile-delegation": {
      await assertOperationalInstall(configuration);
      requireOwnerTerminal();
      if (!flags.delegation || !flags.reason || flags.confirm !== flags.delegation) throw new Error("aen-revoke-mobile-delegation requires --delegation <omd_*> --reason <bounded-text> --confirm <same-omd_*>.");
      const aen = new AenExecutiveLedger(configuration);
      try { aen.applyMigration(); output(aen.revokeDelegation(String(flags.delegation), String(flags.reason))); } finally { aen.close(); }
      break;
    }
    case "install-executive-broker":
      await assertOperationalInstall(configuration);
      output(await installExecutiveBrokerLaunchAgent(configuration, { noBootstrap: Boolean(flags.no_bootstrap) }));
      break;
    case "execute":
      await assertOperationalInstall(configuration);
      output(await executeApprovedRequest(configuration, requiredPositional(flags, 0, "requestId")));
      break;
    case "broker-run-once":
      await assertOperationalInstall(configuration);
      output(await brokerRunOnce(configuration));
      break;
    case "broker-daemon":
      await assertOperationalInstall(configuration);
      output(await brokerLoop(configuration));
      break;
    case "ssh-gateway":
      output(configuration.trust
        ? await runForcedGateway(configuration, process.env.SSH_ORIGINAL_COMMAND || "")
        : await runBootstrapProbe(configuration, process.env.SSH_ORIGINAL_COMMAND || ""));
      break;
    case "help":
    default:
      help();
  }
} catch (error) {
  process.stderr.write(`${JSON.stringify({ terminal: "TYPED_NON_SUCCESS", error: publicError(error) })}\n`);
  process.exitCode = 1;
}

async function waitForDecision(configuration, requestId, timeoutSeconds) {
  const started = Date.now();
  while (true) {
    const located = locateRequest(configuration, requestId);
    const { request, digest } = await readCommittedRequest(located.directory, configuration);
    const decision = await readGatewayDecision(configuration, requestId, digest);
    if (decision) return { terminal: decision.payload.terminal, requestId, status: decision.payload.status, signedDecisionSha256: decision.digest };
    if (Date.now() >= Date.parse(request.expiresAtUtc)) return { terminal: "EXPIRED_UNCOMMITTED", requestId, status: "EXPIRED" };
    if (timeoutSeconds > 0 && Date.now() - started >= timeoutSeconds * 1000) return { terminal: "WAIT_TIMEOUT_NO_STATE_CHANGE", requestId };
    await new Promise((resolvePromise) => setTimeout(resolvePromise, configuration.host.runtime.pollMilliseconds));
  }
}

async function safeStatus(configuration, requestId) {
  const located = locateRequest(configuration, requestId);
  const { request, digest } = await readCommittedRequest(located.directory, configuration);
  const decision = await readGatewayDecision(configuration, requestId, digest);
  return {
    requestId,
    requestSha256: digest,
    effectClass: request.effectClass,
    status: decision?.payload.status || (Date.now() >= Date.parse(request.expiresAtUtc) ? "EXPIRED_UNCOMMITTED" : "PENDING"),
    terminal: decision?.payload.terminal || null,
    signedDecisionSha256: decision?.digest || null,
    archived: located.archived,
    expiresAtUtc: request.expiresAtUtc,
    statusProjectionAuthoritative: false,
    mobileApprovalMode: "EXECUTING_ONE_SHOT_OWNER_DELEGATION",
    externalEffectsAuthorized: Boolean(decision?.payload.externalEffectAuthorized),
    e4Established: Boolean(decision?.payload.e4Established),
    automaticDispatchRequired: Boolean(decision?.payload.automaticDispatchRequired),
  };
}

function parseFlags(values) {
  const result = { _: [] };
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index];
    if (!value.startsWith("--")) { result._.push(value); continue; }
    const key = value.slice(2).replaceAll("-", "_");
    const next = values[index + 1];
    if (next !== undefined && !next.startsWith("--")) { result[key] = next; index += 1; }
    else result[key] = true;
  }
  return result;
}

function requiredPositional(flagsObject, index, label) {
  const value = flagsObject._[index];
  if (!value) throw new Error(`${label} is required.`);
  return value;
}

function output(value) { process.stdout.write(`${JSON.stringify(value, null, 2)}\n`); }

function help() {
  process.stdout.write(`AGNG C0 Owner Mobile Executive Bridge 2.0.0\n\n`);
  process.stdout.write("  doctor [--context fresh-c0-context.json]\n");
  process.stdout.write("  install --checklist owner-install-checklist.json\n");
  process.stdout.write("  authorized-key-line --public-key bridge-key.pub\n");
  process.stdout.write("  open --spec request-spec.json --context fresh-c0-context.json [--ttl 900] [--no-push]\n");
  process.stdout.write("  wait <requestId> [--timeout seconds]\n");
  process.stdout.write("  admit <requestId> --context fresh-c0-context.json [--no-agentastic]\n");
  process.stdout.write("  inspect|status <requestId>\n");
  process.stdout.write("  verify-handoff <directory> --recipient A0|G0|A1\n");
  process.stdout.write("  aen-delegation-candidate --output <candidate.json> [--expires ISO-UTC]\n");
  process.stdout.write("  aen-ratify-mobile-delegation --record <candidate.json> --confirm <record-sha256>\n");
  process.stdout.write("  aen-revoke-mobile-delegation --delegation <omd_*> --reason <bounded-text> --confirm <same-omd_*>\n");
  process.stdout.write("  install-executive-broker [--no-bootstrap]\n");
  process.stdout.write("  execute <requestId>\n");
  process.stdout.write("  broker-run-once | broker-daemon\n");
  process.stdout.write("  ssh-gateway  # authorized_keys forced command only\n");
}

function requireOwnerTerminal() {
  if (!process.stdin.isTTY || !process.stdout.isTTY || process.env.AEN_ROOT_ID) throw new Error("OWNER_INTERACTIVE_UNTAGGED_TTY_REQUIRED_FOR_STANDING_MOBILE_DELEGATION");
}
