import { dirname, join, resolve } from "node:path";

import { findOntologyDatabase } from "./loader.js";
import { applyObsidianSourceMap, buildObsidianSourceMap } from "./obsidian-source-map.js";
import {
  inventorySourceArchive,
  loadSourceArchiveContract,
  resolveSourceArchiveRoot,
} from "./source-archive.js";

const argv = process.argv.slice(2);
let vault: string | undefined;
let act = false;
for (let index = 0; index < argv.length; index += 1) {
  if (argv[index] === "--vault" && argv[index + 1]) {
    vault = resolve(argv[index + 1]!);
    index += 1;
  } else if (argv[index] === "--act") {
    act = true;
  } else {
    throw new Error(`UNKNOWN_ARGUMENT:${argv[index]}`);
  }
}
if (!vault) throw new Error("VAULT_ARGUMENT_REQUIRED");

const worktreeRoot = dirname(dirname(dirname(findOntologyDatabase())));
const inventory = await inventorySourceArchive(worktreeRoot);
const { contract } = loadSourceArchiveContract(
  join(worktreeRoot, "knowledge", "regex", "unused-database-path"),
);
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
  archiveRoot: resolveSourceArchiveRoot(worktreeRoot),
  vaultRoot: vault,
});
const result = act ? applyObsidianSourceMap(plan) : null;
process.stdout.write(
  `${JSON.stringify(
    {
      schema: "agng-obsidian-source-map-cli-result-v1",
      mode: act ? "apply" : "plan",
      plan: {
        archiveId: plan.archiveId,
        vaultRoot: plan.vaultRoot,
        snapshotId: plan.snapshotId,
        snapshotRelativePath: plan.snapshotRelativePath,
        pointerRelativePath: plan.pointerRelativePath,
        sourceDocumentCount: plan.sourceDocumentCount,
        metadataFileCount: plan.metadataFileCount,
        totalFileCount: plan.totalFileCount,
        generatedFileCount: plan.generatedFiles.size + 1,
      },
      result,
      sourceWrites: 0,
      sourceBodiesCopied: 0,
      deletions: 0,
      indexed: false,
      green: false,
      live: false,
    },
    null,
    2,
  )}\n`,
);
