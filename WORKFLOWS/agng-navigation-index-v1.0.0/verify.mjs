import assert from "node:assert/strict";
import { readFileSync, readlinkSync, lstatSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import {
  STATE,
  SOURCE,
  current,
  securePath,
  createOnly,
  digestFile,
  sha,
  json,
  openCatalog,
  sourceBinding,
} from "./navigation.mjs";

const root = realpathSync(resolve(dirname(fileURLToPath(import.meta.url)), "../.."));
const baseline = process.argv[2];
if (!baseline || !/^\.agng\/navigation\/snapshots\/[A-Za-z0-9_-]+$/u.test(baseline)) {
  throw new Error("Supply the original pre-edit snapshot path for preservation checks");
}
const state = current(root);
const stamp = new Date().toISOString().replace(/[-:.]/gu, "");
const output = `${STATE}/verification/${stamp}`;
const read = (rel) => JSON.parse(readFileSync(securePath(root, rel), "utf8"));
const receipt = {
  schema: "agng-navigation-verification-v1",
  status: "RUNNING",
  root,
  baseline,
  selectedManifest: state.snapshotPath + "/MANIFEST.json",
  selectedManifestSha256: state.manifestSha256,
  testsRun: [],
  checks: [],
  missList: [],
  deletions: 0,
  green: false,
  live: false,
  limits: [
    "Focused navigation verification, not pnpm test:all",
    "Real stdio test is not proof of an existing desktop client's MCP reload",
    "No semantic store writes, graph-head promotion, provider calls or activation",
  ],
};
function command(label, executable, args) {
  const result = spawnSync(executable, args, {
    cwd: root,
    encoding: "utf8",
    timeout: 60000,
    maxBuffer: 2 * 1024 * 1024,
  });
  const bytes = (result.stdout || "") + (result.stderr || "");
  const path = `${output}/${label}.log`;
  createOnly(root, path, bytes);
  receipt.testsRun.push({
    executable,
    args,
    exitCode: result.status,
    signal: result.signal,
    log: path,
    logSha256: sha(bytes),
    error: result.error?.message || null,
  });
  assert.equal(result.status, 0, label + " failed; inspect retained output");
  return result.stdout;
}
try {
  for (const artifact of state.manifest.artifacts) {
    const path = securePath(root, state.snapshotPath + "/" + artifact.path);
    assert.equal(await digestFile(path), artifact.sha256, artifact.path);
    assert.equal(lstatSync(path).size, artifact.bytes, artifact.path);
    assert.equal(lstatSync(path).mode & 0o777, 0o600, artifact.path);
  }
  receipt.checks.push("ALL_SELECTED_ARTIFACT_HASHES_BYTES_AND_PRIVATE_MODES_MATCH");
  for (const item of state.manifest.implementation)
    assert.equal(await digestFile(securePath(root, item.path)), item.sha256, item.path);
  receipt.checks.push("EXECUTED_IMPLEMENTATION_MATCHES_MANIFEST");

  for (const path of [".mcp.json", ".cursor/mcp.json"]) {
    const prior = read(baseline + "/backups/" + path);
    const now = read(path);
    assert.ok(now.mcpServers["agng-navigation"]);
    const { "agng-navigation": added, ...preserved } = now.mcpServers;
    assert.deepEqual({ ...now, mcpServers: preserved }, prior, "existing MCP bindings changed");
    assert.equal(
      added.args[0],
      join(root, "WORKFLOWS/agng-navigation-index-v1.0.0/mcp-server.mjs"),
    );
  }
  receipt.checks.push("EXISTING_MCP_SERVERS_PRESERVED_EXACTLY");
  const inserted = [
    "- Fast local navigation: `AGNG2 START HERE.md` and `bin/agng-find`. The selected",
    "  `.agng/navigation/CURRENT.json` binds a metadata index, Obsidian map and compact",
    "  Graphify projection. Use `bin/agng-find graph`, `path`, `explain` for this",
    "  explicit navigation scope, then `search`/`lookup`; it does not replace the",
    "  admitted semantic graph or source citations. MCP `agng-navigation` is read-only.",
    "",
    "",
  ].join("\n");
  const agents = readFileSync(securePath(root, "AGENTS.md"), "utf8");
  assert.ok(agents.includes(inserted));
  assert.equal(
    agents.replace(inserted, ""),
    readFileSync(securePath(root, baseline + "/backups/AGENTS.md"), "utf8"),
  );
  receipt.checks.push("PRIOR_AGENT_INSTRUCTIONS_BYTE_PRESERVED");

  const preserve = read(state.snapshotPath + "/PRESERVATION.json");
  const original = read(baseline + "/PRESERVATION.json");
  assert.equal(preserve.sourceAfterSha256, original.sourceBeforeSha256);
  assert.equal(preserve.mainGraphAfter.sha256, original.mainGraphBefore.sha256);
  assert.equal(
    await digestFile(join(root, "graphify-out/graph.json")),
    original.mainGraphBefore.sha256,
  );
  receipt.checks.push("SOURCE_SNAPSHOT_AND_ORIGINAL_GRAPH_PRESERVED_ACROSS_ALL_REFRESHES");
  const originalDirty = read(baseline + "/DIRTY_BEFORE.json").entries;
  const dirtyResult = spawnSync(
    "git",
    ["--no-optional-locks", "status", "--porcelain=v1", "-z", "--untracked-files=no"],
    { cwd: root, encoding: "utf8" },
  );
  assert.equal(dirtyResult.status, 0);
  const changed = dirtyResult.stdout.split("\0").filter(Boolean);
  const sourceChanges = (items) => items.filter((s) => s.slice(3).startsWith(SOURCE + "/")).sort();
  assert.deepEqual(sourceChanges(changed), sourceChanges(originalDirty));
  receipt.preexistingSourceChangesPreserved = sourceChanges(originalDirty).length;
  receipt.checks.push("NO_NEW_TRACKED_SOURCE_CHANGES");

  const graph = read(state.snapshotPath + "/graphify/graph.json");
  receipt.existingRouteAliases = [];
  for (const node of graph.nodes) {
    if (node.id === "generations" && node.source_file === "GENERATIONS/RLDLOMLAN") {
      // Inspect the existing route's directory entry, never traverse the alias.
      // Catalog indexing and exact-source verification still refuse symlinks.
      securePath(root, dirname(node.source_file));
      const alias = join(root, node.source_file);
      if (lstatSync(alias).isSymbolicLink()) {
        receipt.existingRouteAliases.push({
          path: node.source_file,
          target: readlinkSync(alias),
          followed: false,
          changed: false,
        });
        continue;
      }
    }
    assert.ok(lstatSync(securePath(root, node.source_file)), node.id);
  }
  receipt.checks.push("ALL_COMPACT_GRAPH_LOCATORS_EXIST_EXISTING_ALIAS_NOT_FOLLOWED");
  const snapshot = read(state.snapshotPath + "/SOURCE-SNAPSHOT.json");
  const selected = snapshot.files.find(
    (f) => f.classification === "source_document" && f.bytes < 1024 * 1024,
  );
  assert.ok(selected);
  const db = openCatalog(root, state.snapshotPath);
  try {
    receipt.exactRevisionProbe = await sourceBinding(
      root,
      db,
      SOURCE + "/" + selected.path,
      selected.sha256,
    );
  } finally {
    db.close();
  }
  receipt.checks.push("LIVE_EXACT_REVISION_PROBE_MATCH_NO_BODY_RETURNED");

  command("navigation-tests", process.execPath, [
    "--test",
    "WORKFLOWS/agng-navigation-index-v1.0.0/navigation.test.mjs",
  ]);
  command("source-obsidian-regressions", process.execPath, [
    "node_modules/vitest/vitest.mjs",
    "run",
    "packages/regex-ontology/tests/obsidian-source-map.test.ts",
    "packages/regex-ontology/tests/source-archive.test.ts",
  ]);
  command("mcp-real-stdio", process.execPath, [
    "WORKFLOWS/agng-navigation-index-v1.0.0/mcp-smoke.mjs",
  ]);
  const cli = "WORKFLOWS/agng-navigation-index-v1.0.0/cli.mjs";
  command("graphify-query", process.execPath, [cli, "graph", "Obsidian"]);
  command("graphify-path", process.execPath, [
    cli,
    "path",
    "Obsidian source map",
    "GENERATIONS governed output route",
  ]);
  const explained = command("graphify-explain", process.execPath, [cli, "explain", "NEO4J"]);
  assert.ok(explained.includes("knowledge/corpus/source-archive.v1.json"));
  const config = JSON.parse(
    command("codex-mcp-config", "codex", ["mcp", "get", "agng-navigation", "--json"]),
  );
  assert.equal(config.enabled, true);
  receipt.checks.push("CODEX_PROJECT_MCP_CONFIG_RECOGNIZED");
  receipt.status = "PASS_LOCAL_NAVIGATION_ONLY";
} catch (error) {
  receipt.status = "BLOCKED_VERIFICATION";
  receipt.missList.push(error.message);
  process.exitCode = 1;
}
receipt.completedAtUtc = new Date().toISOString();
const path = output + "/RECEIPT.json";
const bytes = json(receipt);
createOnly(root, path, bytes);
createOnly(root, path + ".sha256", sha(bytes) + "  RECEIPT.json\n");
console.log(
  json({
    status: receipt.status,
    path: join(root, path),
    sha256: sha(bytes),
    checks: receipt.checks,
    missList: receipt.missList,
  }),
);
