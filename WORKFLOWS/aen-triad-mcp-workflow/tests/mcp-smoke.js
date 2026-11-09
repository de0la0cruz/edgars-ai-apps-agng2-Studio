import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import os from "node:os";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const directory = mkdtempSync(resolve(os.tmpdir(), "aen-mcp-smoke-"));
const serverPath = resolve(dirname(fileURLToPath(import.meta.url)), "../src/mcp-server.js");
const promptPath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../prompts/UNIVERSAL_ROOT_PROMPT.md",
);
const client = new Client({ name: "aen-smoke-client", version: "1.0.0" });
const endpointSubject = "agentastic://test-workspace/test-terminal/C0";
const transport = new StdioClientTransport({
  command: process.execPath,
  args: [serverPath],
  env: {
    ...process.env,
    AEN_ROOT_ID: "C0",
    AEN_ENDPOINT_SUBJECT: endpointSubject,
    AEN_MESH_DB: resolve(directory, "state.sqlite3"),
  },
  stderr: "pipe",
});

try {
  await client.connect(transport);
  const tools = await client.listTools();
  assert.ok(tools.tools.some((tool) => tool.name === "aen_status"));
  assert.ok(tools.tools.some((tool) => tool.name === "aen_attest"));
  const result = await client.callTool({ name: "aen_status", arguments: { recent_events: 2 } });
  const payload = JSON.parse(result.content[0].text);
  assert.equal(payload.caller_root, "C0");
  assert.equal(payload.protocol_version, "AEN-TRIAD/1.0.0");
  assert.equal(payload.triad.state, "NOT_GREEN");
  const rejected = await client.callTool({
    name: "aen_attest",
    arguments: { endpoint_subject: "agentastic://wrong-pane/C0" },
  });
  assert.equal(rejected.isError, true);
  assert.match(rejected.content[0].text, /does not match this MCP server/);
  const challenge = await client.callTool({
    name: "aen_attest",
    arguments: { endpoint_subject: endpointSubject },
  });
  const challengePayload = JSON.parse(challenge.content[0].text);
  assert.equal(challengePayload.state, "CHALLENGE_ISSUED");
  const attested = await client.callTool({
    name: "aen_attest",
    arguments: {
      endpoint_subject: endpointSubject,
      challenge_response: challengePayload.challenge,
    },
  });
  assert.equal(JSON.parse(attested.content[0].text).state, "ATTESTED");
  const resources = await client.listResources();
  assert.ok(resources.resources.some((resource) => resource.uri === "aen://protocol/instructions"));
  const protocol = await client.readResource({ uri: "aen://protocol/instructions" });
  assert.equal(protocol.contents[0].text, readFileSync(promptPath, "utf8"));
  process.stdout.write(`MCP smoke passed with ${tools.tools.length} tools.\n`);
} finally {
  await client.close();
  rmSync(directory, { recursive: true, force: true });
}
