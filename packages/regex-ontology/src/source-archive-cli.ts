import { dirname } from "node:path";

import { findOntologyDatabase } from "./loader.js";
import { inventorySourceArchive } from "./source-archive.js";

const worktreeRoot = dirname(dirname(dirname(findOntologyDatabase())));
const inventory = await inventorySourceArchive(worktreeRoot);
// Local metadata only; never emits source bodies, creates an index or writes the archive.
process.stdout.write(`${JSON.stringify(inventory, null, 2)}\n`);
