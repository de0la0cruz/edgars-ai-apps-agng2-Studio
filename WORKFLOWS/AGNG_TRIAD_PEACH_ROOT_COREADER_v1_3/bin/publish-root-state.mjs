#!/usr/bin/env node
import fs from "node:fs";
import { args, loadConfig, now, writeMutableWithSidecar, SAFE_EDGES, fail } from "./common.mjs";

const a = args(); if (!a.config || !a["root-runtime-instance"] || !a.workflow || !a.task || !a.checkpoint) fail("usage: --config FILE --root-runtime-instance ID --workflow ID --task ID --checkpoint EDGE [--surface NAME ...] [--ttl-seconds N]");
const c = loadConfig(a.config); if (!SAFE_EDGES.includes(a.checkpoint)) fail("checkpoint is not a mandatory safe edge");
const ttl = Number(a["ttl-seconds"] || c.heartbeatMaximumAgeSeconds); if (!Number.isInteger(ttl) || ttl < 5) fail("ttl invalid");
const surfaces = a.surface === undefined ? [] : Array.isArray(a.surface) ? a.surface : [a.surface];
const current = (() => { try { return JSON.parse(fs.readFileSync(c.rootHeartbeatPath, "utf8")); } catch { return null; } })();
const value = { schemaVersion: "1.3.0", documentClass: "PEACH_ACTIVE_ROOT_STATE", status: "ACTIVE_ROOT_CURRENT", endpointId: c.endpointId, rootRuntimeInstanceId: a["root-runtime-instance"], currentWorkflowId: a.workflow, currentAtomicTaskId: a.task, affectedSurfaces: [...new Set(surfaces)].sort(), checkpoint: a.checkpoint, lastCoReadGeneration: Number.isInteger(current?.lastCoReadGeneration) ? current.lastCoReadGeneration : 0, issuedAtUtc: now(), expiresAtUtc: new Date(Date.now() + ttl * 1000).toISOString(), secretMaterialIncluded: false };
const out = writeMutableWithSidecar(c.rootHeartbeatPath, value); process.stdout.write(`${JSON.stringify({ pass: true, rootHeartbeatPath: c.rootHeartbeatPath, sha256: out.sha256 })}\n`);
