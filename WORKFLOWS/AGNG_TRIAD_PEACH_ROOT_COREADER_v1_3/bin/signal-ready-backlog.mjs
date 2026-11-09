#!/usr/bin/env node
import fs from "node:fs";
import { args, loadConfig, readyFiles, validateReady, pingPath, createOnceJson, writeSidecar, validateSidecar, now, slaDeadline, updateDoorbell, appendLedger, writeMutableWithSidecar, statePaths, readIf, fail } from "./common.mjs";

const a = args(); if (!a.config) fail("usage: --config FILE [--once|--daemon] [--promote-p4-sha SHA ...]"); const c = loadConfig(a.config); const promoted = new Set(a["promote-p4-sha"] === undefined ? [] : Array.isArray(a["promote-p4-sha"]) ? a["promote-p4-sha"] : [a["promote-p4-sha"]]);
function scan() {
  let created = 0; let skippedMaintenance = 0; let already = 0;
  for (const file of readyFiles(c)) {
    const { ready, readySha256 } = validateReady(file); if (ready.endpointId !== c.endpointId) continue;
    const substantive = ready.priorityRank <= 3 || promoted.has(ready.messageSha256); if (!substantive) { skippedMaintenance += 1; continue; }
    const p = pingPath(c, ready.messageSha256); if (fs.existsSync(p)) { validateSidecar(p); already += 1; continue; }
    const detected = now(); const previousGeneration = readIf(statePaths(c).doorbell)?.generation || 0; const value = { schemaVersion: "1.3.0", documentClass: "PEACH_ROOT_ATTENTION_PING", status: "PENDING_ROOT_AWARENESS", endpointId: c.endpointId, messageId: ready.messageId, messageSha256: ready.messageSha256, semanticIdempotencyKey: ready.semanticIdempotencyKey, readyItemPath: file, readyItemSha256: readySha256, priorityRank: ready.priorityRank, priorityClass: `P${ready.priorityRank}`, signalGeneration: previousGeneration + 1, substantiveReason: ready.priorityRank <= 3 ? "READY_PRIORITY_ZERO_THROUGH_THREE" : "P4_EXPLICITLY_PROMOTED", workflowClass: ready.workflowClass || "UNKNOWN_FAIL_CLOSED", requestedWorkflowEffectClass: ready.requestedWorkflowEffectClass, detectedAtUtc: detected, awarenessDeadlineUtc: slaDeadline(c, ready.priorityRank, detected), secretMaterialIncluded: false };
    const result = createOnceJson(p, value); writeSidecar(p, result.sha256); created += 1; appendLedger(c, { eventClass: "ROOT_ATTENTION_PING_CREATED", endpointId: c.endpointId, messageSha256: ready.messageSha256, pingSha256: result.sha256, signalGeneration: value.signalGeneration }); updateDoorbell(c, true);
  }
  const heartbeat = { schemaVersion: "1.3.0", documentClass: "PEACH_ROOT_ATTENTION_PINGER_HEARTBEAT", status: "CURRENT", endpointId: c.endpointId, scanCreatedPingCount: created, scanAlreadyPingedCount: already, scanSkippedMaintenanceCount: skippedMaintenance, observedReadyCount: readyFiles(c).length, issuedAtUtc: now(), expiresAtUtc: new Date(Date.now() + Math.max(c.heartbeatMaximumAgeSeconds, Math.ceil(c.pollIntervalMilliseconds / 1000) * 3) * 1000).toISOString(), secretMaterialIncluded: false };
  writeMutableWithSidecar(c.pingerHeartbeatPath, heartbeat); updateDoorbell(c, false); process.stdout.write(`${JSON.stringify({ pass: true, created, already, skippedMaintenance })}\n`);
}
scan(); if (a.daemon) { const timer = setInterval(() => { try { scan(); } catch (e) { process.stderr.write(`${e.stack || e}\n`); } }, c.pollIntervalMilliseconds); for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => { clearInterval(timer); process.exit(0); }); } else if (!a.once && a.daemon !== true) process.exitCode = 0;
