import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";
import {
  inventorySourceArchive,
  loadSourceArchiveContract,
} from "../../packages/regex-ontology/src/source-archive.ts";
import {
  applyObsidianSourceMap,
  buildObsidianSourceMap,
} from "../../packages/regex-ontology/src/obsidian-source-map.ts";
import {
  STATE,
  VERSION,
  BOUNDARY,
  sha,
  json,
  securePath,
  createOnly,
  digestFile,
  buildCatalog,
  makeGraph,
  openCatalog,
  search,
} from "./navigation.mjs";

const root = realpathSync(resolve(dirname(fileURLToPath(import.meta.url)), "../.."));
const vault = "/Users/edgardelacruz/Desktop/Obsidian Vault";
if (process.argv.slice(2).join(" ") !== "--act") {
  console.log(
    json({
      mode: "PLAN",
      root,
      vault,
      scope:
        "Additive local metadata index and vault snapshot; no deletion, source writes or durable graph-store writes.",
      execute: "node --import tsx WORKFLOWS/agng-navigation-index-v1.0.0/refresh.mjs --act",
    }),
  );
  process.exit(0);
}
const started = new Date().toISOString();
const stamp = started.replace(/[-:.]/gu, "");
const snapshotPath = `${STATE}/snapshots/${stamp}`;
const snapshot = securePath(root, snapshotPath, { mayNotExist: true });
mkdirSync(snapshot, { recursive: true, mode: 0o700 });
const put = (name, value) =>
  createOnly(root, snapshotPath + "/" + name, typeof value === "string" ? value : json(value));
const dirty = () =>
  execFileSync(
    "git",
    ["--no-optional-locks", "status", "--porcelain=v1", "-z", "--untracked-files=no"],
    { cwd: root },
  ).toString();
const dirtyBefore = dirty();
put("DIRTY_BEFORE.json", {
  entries: dirtyBefore.split("\0").filter(Boolean),
  policy: "PRESERVE_EXISTING_USER_CHANGES",
});
for (const path of [".mcp.json", ".cursor/mcp.json", ".codex/config.toml", "AGENTS.md"]) {
  if (existsSync(join(root, path)))
    createOnly(root, snapshotPath + "/backups/" + path, readFileSync(securePath(root, path)));
}
const mainGraph = join(root, "graphify-out/graph.json");
const graphBefore = { sha256: await digestFile(mainGraph), bytes: lstatSync(mainGraph).size };
const inventory = await inventorySourceArchive(root);
put("SOURCE-SNAPSHOT.json", inventory);
const { contract, checksum } = loadSourceArchiveContract(
  join(root, "knowledge/regex/unused-database-path"),
);
// The older mapper is create-only, but also reject symlinked output ancestors here.
securePath(vault, ".obsidian");
securePath(vault, "CERG-R(ASe)LDLOMLAN SOURCE MAP/snapshots", { mayNotExist: true });
const plan = buildObsidianSourceMap({
  inventory,
  consumers: contract.consumers,
  generationRoute: {
    applicationId: contract.navigation_routes.application.id,
    applicationName: contract.navigation_routes.application.name,
    graphifyCommands: contract.navigation_routes.graphify.commands,
    routeContract: contract.navigation_routes.generations.route_contract,
    lawfulRootPattern: contract.navigation_routes.generations.lawful_root_pattern,
    supersededRoot: contract.navigation_routes.generations.superseded_root,
  },
  archiveRoot: join(root, inventory.rootRelativePath),
  vaultRoot: vault,
});
const obsidian = applyObsidianSourceMap(plan);
put("OBSIDIAN.json", {
  ...obsidian,
  snapshotSha256: inventory.inventorySha256,
  sourceDocuments: inventory.sourceDocumentCount,
  metadataItems: inventory.metadataFileCount,
});
const catalog = buildCatalog(root, snapshot, inventory);
put("COVERAGE.json", catalog);
if (catalog.scanErrors.length)
  throw new Error("SCAN_ERRORS_HOLD: see preserved candidate COVERAGE.json");
const graph = makeGraph(root, inventory, contract);
put("graphify/graph.json", graph);
put("GRAG_SOURCE_CATALOG.json", {
  schema: "agng-grag-source-selection-catalog-v1",
  status: "REVISION_SELECTION_METADATA_ONLY",
  sourceSnapshotSha256: inventory.inventorySha256,
  archiveCanonSha256: checksum,
  sourceRoot: inventory.rootRelativePath,
  records: inventory.files
    .filter((f) => f.classification === "source_document")
    .map((f) => ({
      archiveRelativePath: f.path,
      sourceSha256: f.sha256,
      bytes: f.bytes,
      mediaType: f.mediaType,
      selectionStatus: "AVAILABLE_NOT_ADMITTED",
      semanticRelations: [],
      evidenceClass: null,
    })),
  storeWrites: 0,
  sourceBodyIngestion: false,
  embeddingCalls: 0,
  gate: "MINI/G0 via gragctl with exact run, source snapshot, schema, source spans, currentness and consumable lease; this catalog is NOT a store-write plan.",
});
const db = openCatalog(root, snapshotPath);
const benchmarks = [];
try {
  for (const query of [
    "source archive",
    "obsidian",
    "membrane",
    "host assembly",
    "P2 PASS",
    "AGNG Tree3",
  ]) {
    const t = performance.now();
    const result = search(root, db, query);
    benchmarks.push({
      query,
      milliseconds: Number((performance.now() - t).toFixed(3)),
      returned: result.results.length,
      outputBytes: Buffer.byteLength(json(result)),
    });
  }
} finally {
  db.close();
}
put("BENCHMARK.json", {
  measured: true,
  kind: "IN_PROCESS_WARM_METADATA_QUERIES_NOT_END_TO_END_MODEL_LATENCY",
  queries: benchmarks,
});
const after = await inventorySourceArchive(root);
if (after.inventorySha256 !== inventory.inventorySha256)
  throw new Error("SOURCE_CHANGED_DURING_REFRESH_HOLD");
const graphAfter = { sha256: await digestFile(mainGraph), bytes: lstatSync(mainGraph).size };
if (JSON.stringify(graphBefore) !== JSON.stringify(graphAfter))
  throw new Error("PROMOTED_GRAPH_CHANGED_DURING_REFRESH_HOLD");
put("PRESERVATION.json", {
  sourceBeforeSha256: inventory.inventorySha256,
  sourceAfterSha256: after.inventorySha256,
  sourceUnchanged: true,
  mainGraphBefore: graphBefore,
  mainGraphAfter: graphAfter,
  mainGraphUnchanged: true,
  sourceWrites: 0,
  sourceMoves: 0,
  deletions: 0,
  storeWrites: 0,
  preexistingDirty: dirtyBefore.split("\0").filter(Boolean),
  dirtyAfter: dirty().split("\0").filter(Boolean),
});
const noteName = `AGNG2 NAVIGATION ${stamp}.md`;
const note = [
  "# AGNG2 — fast navigation",
  "",
  `Refresh: ${started}. Metadata discovery only; no source moves or deletions.`,
  "",
  `- [Worktree START HERE](${pathToFileURL(join(root, "AGNG2 START HERE.md")).href})`,
  `- [[${plan.snapshotRelativePath}/MAP|Current source map: ${inventory.sourceDocumentCount} documents]]`,
  `- [[${plan.snapshotRelativePath}/GENERATION PATHWAY|Source → Graphify → CERG app → GENERATIONS]]`,
  `- [Compact topology](${pathToFileURL(join(snapshot, "graphify/graph.json")).href})`,
  `- [G-RAG revision selection catalog](${pathToFileURL(join(snapshot, "GRAG_SOURCE_CATALOG.json")).href})`,
  "",
  "## Fast commands",
  "",
  'From AGNG2: `bin/agng-find search "words"`; `bin/agng-find graph "concept"`; `bin/agng-find topology "NEO4J"`.',
  "",
  "Existing full graph and all prior vault snapshots remain intact. Directory/package membership is not semantic agreement, runtime selection, audit or activation.",
  "",
].join("\n");
createOnly(vault, noteName, note);
const artifacts = [];
for (const name of [
  "catalog.sqlite",
  "SOURCE-SNAPSHOT.json",
  "OBSIDIAN.json",
  "COVERAGE.json",
  "graphify/graph.json",
  "GRAG_SOURCE_CATALOG.json",
  "BENCHMARK.json",
  "PRESERVATION.json",
  "DIRTY_BEFORE.json",
]) {
  const file = join(snapshot, name);
  artifacts.push({ path: name, bytes: lstatSync(file).size, sha256: await digestFile(file) });
}
const manifest = {
  schema: "agng-navigation-snapshot-v1",
  version: VERSION,
  boundary: BOUNDARY,
  startedAtUtc: started,
  completedAtUtc: new Date().toISOString(),
  root,
  snapshotPath,
  indexedFiles: catalog.files,
  categories: catalog.categories,
  sourceDocuments: inventory.sourceDocumentCount,
  sourceSnapshotSha256: inventory.inventorySha256,
  graphNodes: graph.nodes.length,
  graphLinks: graph.links.length,
  obsidian: { ...obsidian, navigationNote: join(vault, noteName) },
  artifacts,
  sourceWrites: 0,
  deletions: 0,
  stores: {
    neo4j: "NOT_MODIFIED_G0_GATE",
    delta: "NOT_MODIFIED_G0_GATE",
    lance: "NOT_MODIFIED_G0_GATE",
  },
  graphify: "NEW_NAVIGATION_PROJECTION_MAIN_HEAD_PRESERVED",
  mcp: "CONFIGURATION_AND_CLIENT_RELOAD_SEPARATE",
  green: false,
  live: false,
  implementation: await Promise.all(
    [
      "navigation.mjs",
      "refresh.mjs",
      "cli.mjs",
      "mcp-server.mjs",
      "navigation.test.mjs",
      "mcp-smoke.mjs",
      "verify.mjs",
    ].map(async (name) => ({
      path: "WORKFLOWS/agng-navigation-index-v1.0.0/" + name,
      sha256: await digestFile(join(root, "WORKFLOWS/agng-navigation-index-v1.0.0", name)),
    })),
  ),
};
put("MANIFEST.json", manifest);
const pointerBytes = json({
  root,
  snapshotPath,
  manifestSha256: sha(json(manifest)),
  selectedAtUtc: new Date().toISOString(),
});
const pointer = securePath(root, STATE + "/CURRENT.json", { mayNotExist: true });
if (existsSync(pointer)) {
  const old = readFileSync(pointer);
  createOnly(root, STATE + "/history/CURRENT." + sha(old) + ".json", old);
}
const temporary = createOnly(root, STATE + "/CURRENT." + stamp + ".pending.json", pointerBytes);
renameSync(temporary, pointer);
console.log(
  json({
    status: "NAVIGATION_REFRESH_VERIFIED",
    manifest: join(snapshot, "MANIFEST.json"),
    manifestSha256: sha(json(manifest)),
    indexedFiles: catalog.files,
    sourceDocuments: inventory.sourceDocumentCount,
    obsidianNote: join(vault, noteName),
    sourceUnchanged: true,
    mainGraphUnchanged: true,
    deletions: 0,
    storesUpdated: false,
  }),
);
