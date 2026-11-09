import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import {
  current,
  openCatalog,
  search,
  lookup,
  browse,
  topology,
  sourceBinding,
  json,
} from "./navigation.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const [command = "help", ...args] = process.argv.slice(2);
if (command === "help") {
  console.log(
    'agng-find status | search "words" [category] | lookup "relative/path" | browse [parent] | source "path" SHA256 | topology "concept" | graph "question" | path "A" "B" | explain "concept"',
  );
  console.log(
    "Metadata discovery only. Refresh explicitly with node --import tsx WORKFLOWS/agng-navigation-index-v1.0.0/refresh.mjs --act.",
  );
} else {
  try {
    const state = current(root);
    if (command === "status") console.log(json(state.manifest));
    else if (["graph", "path", "explain"].includes(command)) {
      if (
        args.length !== (command === "path" ? 2 : 1) ||
        args.some((x) => !x || x.startsWith("-") || x.length > 256)
      )
        throw new Error("INVALID_GRAPH_QUERY");
      const r = spawnSync(
        "graphify",
        [
          command === "graph" ? "query" : command,
          ...args,
          "--graph",
          resolve(root, state.snapshotPath, "graphify/graph.json"),
          ...(command === "graph" ? ["--budget", "1600"] : []),
        ],
        { stdio: "inherit", timeout: 30000 },
      );
      if (r.error) throw r.error;
      process.exitCode = r.status ?? 1;
    } else {
      const db = openCatalog(root, state.snapshotPath);
      try {
        let result;
        if (command === "search") result = search(root, db, args[0], 12, args[1]);
        else if (command === "lookup") result = lookup(root, db, args[0]);
        else if (command === "browse") result = browse(root, db, args[0] || ".");
        else if (command === "source") result = await sourceBinding(root, db, args[0], args[1]);
        else if (command === "topology") result = topology(root, state.snapshotPath, args[0]);
        else throw new Error("UNKNOWN_COMMAND");
        console.log(json(result));
      } finally {
        db.close();
      }
    }
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
