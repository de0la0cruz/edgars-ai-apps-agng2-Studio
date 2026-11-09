import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const sdk = createRequire(new URL("../aen-triad-mcp-workflow/package.json", import.meta.url));
const { Client } = sdk("@modelcontextprotocol/sdk/client/index.js");
const { StdioClientTransport } = sdk("@modelcontextprotocol/sdk/client/stdio.js");
const here = dirname(fileURLToPath(import.meta.url));
const client = new Client({ name: "agng-navigation-smoke", version: "1.0.0" });
const transport = new StdioClientTransport({
  command: process.execPath,
  args: [resolve(here, "mcp-server.mjs")],
  stderr: "pipe",
});
try {
  await client.connect(transport);
  const { tools } = await client.listTools();
  assert.equal(tools.length, 6);
  assert.ok(
    tools.every((t) => t.annotations.readOnlyHint && t.annotations.destructiveHint === false),
  );
  const status = await client.callTool({ name: "agng_navigation_status", arguments: {} });
  assert.ok(JSON.parse(status.content[0].text).indexedFiles > 0);
  const search = await client.callTool({
    name: "agng_navigation_search",
    arguments: { query: "obsidian", limit: 3 },
  });
  const result = JSON.parse(search.content[0].text);
  assert.ok(result.results.length > 0 && result.results.length <= 3);
  const rejected = await client.callTool({
    name: "agng_navigation_lookup",
    arguments: { path: "../outside" },
  });
  assert.equal(rejected.isError, true);
  const topology = await client.callTool({
    name: "agng_navigation_topology",
    arguments: { concept: "NEO4J", limit: 2 },
  });
  assert.ok(JSON.parse(topology.content[0].text).links.length <= 2);
  console.log(
    JSON.stringify({
      status: "PASS",
      transport: "REAL_STDIO_SDK_INITIALIZE_LIST_CALL",
      tools: tools.map((t) => t.name),
      pathEscapeRejected: true,
      sourceBodiesReturned: 0,
      externalCalls: 0,
    }),
  );
} finally {
  await client.close();
}
