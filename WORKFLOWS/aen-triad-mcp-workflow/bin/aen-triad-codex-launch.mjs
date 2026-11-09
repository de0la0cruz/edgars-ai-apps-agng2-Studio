#!/usr/bin/env node
import { spawn } from "node:child_process";
import { recoverAgentasticEnv, resolveCodexLaunchIdentity, failClosed, serverPath } from "../src/codex-launch.js";
import { ROOTS, CHILD_IDS } from "../src/constants.js";
import { resolveEndpointSubject } from "../src/identity.js";

const recovered = recoverAgentasticEnv(process.env);
Object.assign(process.env, recovered.env);
const identity = resolveCodexLaunchIdentity(process.env);
if (!identity.ok) failClosed(identity);
const endpointIdentity = resolveEndpointSubject(identity.rootId, process.env);
if (!endpointIdentity.ok) failClosed(endpointIdentity);

// mcp-server.js resolves authority only from AEN_ROOT_ID/AEN_CHILD_ID; it does not
// read the pane. Pass the identity this wrapper already validated, or the server
// fails closed even though the pane resolved.
const childEnv = { ...process.env };
childEnv.AEN_ENDPOINT_SUBJECT = endpointIdentity.subject;
if (CHILD_IDS.includes(identity.rootId)) {
  childEnv.AEN_CHILD_ID = identity.rootId;
} else if (ROOTS.includes(identity.rootId)) {
  childEnv.AEN_ROOT_ID = identity.rootId;
} else {
  failClosed({ code: 64, error: `Resolved id ${identity.rootId} is neither a root nor an admitted child. Refusing.` });
}

const child = spawn(process.execPath, [serverPath], {
  stdio: "inherit",
  env: childEnv,
});
child.on("exit", (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  process.exit(code ?? 1);
});
