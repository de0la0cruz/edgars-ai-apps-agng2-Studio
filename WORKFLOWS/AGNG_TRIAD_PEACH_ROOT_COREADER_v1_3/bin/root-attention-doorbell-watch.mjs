#!/usr/bin/env node
import fs from "node:fs";
import { args, loadConfig, statePaths, readIf, now, fail } from "./common.mjs";
const a = args(); if (!a.config) fail("usage: --config FILE [--once|--daemon]"); const c = loadConfig(a.config); const p = statePaths(c); let last = -1;
function tick() { const bell = readIf(p.doorbell); if (bell && bell.generation !== last) { last = bell.generation; process.stdout.write(`${JSON.stringify({ event: "PEACH_ROOT_ATTENTION_DOORBELL_CHANGED", endpointId: c.endpointId, generation: bell.generation, pendingSubstantiveCount: bell.pendingSubstantiveCount, highestPriorityRankOrNull: bell.highestPriorityRankOrNull, emittedAtUtc: now(), authoritativeDoorbellPath: p.doorbell })}\n`); } }
tick(); if (a.daemon) { const timer = setInterval(tick, c.pollIntervalMilliseconds); for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => { clearInterval(timer); process.exit(0); }); }
