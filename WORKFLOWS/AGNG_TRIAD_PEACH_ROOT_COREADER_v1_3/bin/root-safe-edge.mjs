#!/usr/bin/env node
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { args, SAFE_EDGES, fail } from "./common.mjs";

const a = args(); if (!a.config || !a["root-runtime-instance"] || !a.workflow || !a.task || !a.checkpoint) fail("usage: --config FILE --root-runtime-instance ID --workflow ID --task ID --checkpoint EDGE [--surface NAME ...]"); if (!SAFE_EDGES.includes(a.checkpoint)) fail("checkpoint invalid"); const here = path.dirname(fileURLToPath(import.meta.url));
function run(script, argv, accepted = [0]) { const r = spawnSync(process.execPath, [path.join(here, script), ...argv], { encoding: "utf8" }); if (!accepted.includes(r.status)) { process.stderr.write(r.stderr || ""); process.stdout.write(r.stdout || ""); process.exit(r.status || 1); } return r; }
const surfaces = a.surface === undefined ? [] : Array.isArray(a.surface) ? a.surface : [a.surface]; const base = ["--config", a.config];
run("publish-root-state.mjs", [...base, "--root-runtime-instance", a["root-runtime-instance"], "--workflow", a.workflow, "--task", a.task, "--checkpoint", a.checkpoint, ...surfaces.flatMap((s) => ["--surface", s])]);
const co = run("root-coreader.mjs", [...base, "--checkpoint", a.checkpoint], [0, 42]); if (co.status === 42) { process.stdout.write(co.stdout); process.exit(42); }
const dispatch = run("dispatch-due-work.mjs", [...base, "--checkpoint", a.checkpoint]); process.stdout.write(`${JSON.stringify({ pass: true, coReadActionRequired: false, dispatch: JSON.parse(dispatch.stdout) })}\n`);
