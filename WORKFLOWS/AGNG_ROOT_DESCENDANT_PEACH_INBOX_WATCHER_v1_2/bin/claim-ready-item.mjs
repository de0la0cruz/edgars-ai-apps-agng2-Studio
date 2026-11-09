#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import {
  atomicWriteJson, ensureDirectory, fail, handshakeCustodyGateStatus, parseJsonFile,
  regular, resolveBeneath, scanNoSecrets, shaFile, validateConfig, validateSidecar,
  writeSidecar
} from "./common.mjs";

const argument = (name) => { const index = process.argv.indexOf(name); return index >= 0 ? process.argv[index + 1] : undefined; };
const configFile = argument("--config"); const executionId = argument("--execution-id"); const leaseSecondsRaw = argument("--lease-seconds") || "3600";
if (!configFile || !executionId || executionId.length < 8 || !/^\d+$/.test(leaseSecondsRaw)) { process.stderr.write("usage: claim-ready-item.mjs --config <json> --execution-id <id> [--lease-seconds 3600]\n"); process.exit(2); }

try {
  const configPath = path.resolve(configFile); const config = validateConfig(parseJsonFile(configPath), configPath); const gate = handshakeCustodyGateStatus(config); if (!gate.current) fail(`root handshake/custody gate not current: ${gate.reason}`);
  const stateRoot = resolveBeneath(config.controlRoot, config.paths.stateRoot, "stateRoot"); const readyDirectory = path.join(stateRoot, "ready"); const claimedDirectory = path.join(stateRoot, "claimed"); const localEvents = path.join(stateRoot, "local-events");
  for (const directory of [readyDirectory, claimedDirectory, localEvents]) ensureDirectory(directory);
  const candidates = fs.readdirSync(readyDirectory).filter((name) => /^[0-9a-f]{64}\.json$/.test(name)).map((name) => {
    const file = path.join(readyDirectory, name); const digest = validateSidecar(file, `${file}.sha256`); const item = parseJsonFile(file); if (item.documentClass !== "PEACH_READY_WORK_ITEM" || item.status !== "READY_UNCLAIMED" || item.endpointId !== config.endpointId || item.messageSha256 !== name.slice(0, 64)) fail(`invalid ready item ${name}`); return { file, digest, item };
  }).sort((left, right) => Buffer.from(left.item.sortKey).compare(Buffer.from(right.item.sortKey)));
  if (!candidates.length) { process.stdout.write(`${JSON.stringify({ status: "NO_READY_WORK", endpointId: config.endpointId }, null, 2)}\n`); process.exit(4); }

  let selected = null; let claimDirectory;
  for (const candidate of candidates) {
    claimDirectory = path.join(claimedDirectory, `${candidate.item.messageSha256}.claim`);
    try { fs.mkdirSync(claimDirectory, { mode: 0o700 }); selected = candidate; break; } catch (error) { if (error.code !== "EEXIST") throw error; }
  }
  if (!selected) { process.stdout.write(`${JSON.stringify({ status: "READY_ITEMS_ALREADY_CLAIMED", endpointId: config.endpointId }, null, 2)}\n`); process.exit(4); }
  try {
    for (const [file, expected, label] of [[selected.item.resolvedPackagePath, null, "package"], [selected.item.resolvedManifestPath, selected.item.manifestSha256, "manifest"], [selected.item.resolvedEntrypointPath, selected.item.entrypointSha256, "entrypoint"], [selected.item.resolvedAuthorityPath, selected.item.authoritySha256, "authority"], [selected.item.resolvedScopePath, selected.item.scopeSha256, "scope"]]) {
      if (label === "package") { const stat = fs.lstatSync(file, { throwIfNoEntry: false }); if (!stat?.isDirectory() || stat.isSymbolicLink()) fail("claimed package path invalid"); continue; }
      regular(file, label); if (shaFile(file) !== expected) fail(`${label} changed since ready admission`); scanNoSecrets(fs.readFileSync(file, "utf8"), label);
    }
    const workItemPath = path.join(claimDirectory, "work-item.json"); fs.renameSync(selected.file, workItemPath); fs.unlinkSync(`${selected.file}.sha256`); writeSidecar(workItemPath, selected.digest);
    const claimedAt = new Date(); const leaseSeconds = Number(leaseSecondsRaw); if (leaseSeconds < 60 || leaseSeconds > 86400) fail("claim lease must be 60..86400 seconds");
    const claim = { schemaVersion: "1.0.0", documentClass: "PEACH_READY_WORK_CLAIM", status: "CLAIMED_NOT_YET_EXECUTED", endpointId: config.endpointId, messageId: selected.item.messageId, messageSha256: selected.item.messageSha256, readyItemSha256: selected.digest, semanticIdempotencyKey: selected.item.semanticIdempotencyKey, executionId, claimLeaseExpiresAtUtc: new Date(claimedAt.getTime() + leaseSeconds * 1000).toISOString(), manifestSha256: selected.item.manifestSha256, entrypointSha256: selected.item.entrypointSha256, authoritySha256: selected.item.authoritySha256, handshakeFenceSha256: config.handshakeCustodyGate.currentFenceSha256, messageSuppliedCommandUsed: false, secretMaterialIncluded: false, claimedAtUtc: claimedAt.toISOString() };
    const claimPath = path.join(claimDirectory, "claim.json"); const claimDigest = atomicWriteJson(claimPath, claim); writeSidecar(claimPath, claimDigest);
    const event = { schemaVersion: "1.0.0", documentClass: "PEACH_LOCAL_EXECUTION_EVENT", endpointId: config.endpointId, eventClass: "ENDPOINT_AGENT_WORK_CLAIMED", messageSha256: selected.item.messageSha256, subjectManifestSha256OrNull: selected.item.manifestSha256, receiptSha256: claimDigest, semanticEffectCount: 0, externalEffectCount: 0, secretMaterialIncluded: false, recordedAtUtc: claimedAt.toISOString() };
    atomicWriteJson(path.join(localEvents, `claim.${claimDigest}.json`), event);
    process.stdout.write(`${JSON.stringify({ status: "CLAIMED_NOT_YET_EXECUTED", endpointId: config.endpointId, executionId, claimDirectory, claimSha256: claimDigest, messageSha256: selected.item.messageSha256, entrypointPath: selected.item.resolvedEntrypointPath, authorityPath: selected.item.resolvedAuthorityPath, scopePath: selected.item.resolvedScopePath, requestedTerminal: selected.item.requestedTerminal, maximumExternalEffectCount: selected.item.maximumExternalEffectCount }, null, 2)}\n`);
  } catch (error) { try { fs.rmSync(claimDirectory, { recursive: true, force: true }); } catch {} throw error; }
} catch (error) { process.stderr.write(`${error.stack || error.message}\n`); process.exit(1); }
