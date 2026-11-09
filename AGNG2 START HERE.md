# AGNG2 — find and use files

Files stay in their existing locations. This is a navigation layer, not a
reorganization of evidence or a new source of execution authority.

## Fast lookup

From this worktree:

```sh
bin/agng-find status
bin/agng-find search "membrane"
bin/agng-find search "owner approval" receipts
bin/agng-find search "Tree3" source
bin/agng-find lookup "knowledge/corpus/source-archive.v1.json"
bin/agng-find graph "Obsidian"
bin/agng-find path "Obsidian source map" "GENERATIONS governed output route"
bin/agng-find explain "NEO4J"
```

Search uses a local SQLite index of filenames and paths, not source-body
semantics. Each result reports current metadata drift. To bind a source, use
`bin/agng-find source "CERG-R(ASe)LDLOMLAN SOURCE/exact name.txt" <full-sha256>`.
Missing search results do not prove filesystem or corpus absence.

## Where things belong

| Need                   | Existing home                                               | Important boundary                                   |
| ---------------------- | ----------------------------------------------------------- | ---------------------------------------------------- |
| Original corpus        | [CERG-R(ASe)LDLOMLAN SOURCE](<CERG-R(ASe)LDLOMLAN SOURCE/>) | Immutable revisions; all formats inventoried         |
| Execution packages     | [WORKFLOWS](WORKFLOWS/)                                     | A package name/version is not runtime selection      |
| App code               | [apps](apps/) and [packages](packages/)                     | Exact tenant/source-revision boundaries              |
| Contracts and registry | [knowledge](knowledge/) and [docs](docs/)                   | Preserve pinned canon and ontology bytes             |
| Generated writing      | [GENERATIONS/RLDLOMLAN](GENERATIONS/RLDLOMLAN/)             | Derivatives, not source authority                    |
| Receipts and decisions | [.context](.context/) and [.agng/state](.agng/state/)       | Receipt content/hash outranks filenames              |
| Runtime artifacts      | [runtime](runtime/)                                         | Do not start or mutate from navigation alone         |
| Navigation snapshots   | [.agng/navigation](.agng/navigation/)                       | `CURRENT.json` binds one manifest; history preserved |

## One route across tools

Obsidian source card → exact file and digest → compact Graphify relationships →
CERG app (`bin/cerg`, `bin/cerg-s26`) under its existing gates → governed GENERATIONS.

In the existing Desktop **Obsidian Vault**, open the newest **AGNG2 NAVIGATION**
note. All prior source-map snapshots are retained. The compact graph is a
navigation projection; it does not replace `graphify-out/graph.json`, perform
semantic extraction, or promote a canonical GREEN head.

The same selected snapshot serves the local `agng-navigation` MCP server:
status, search, lookup, browse, exact-source verification and topology. It has
no write, shell, provider, arbitrary file-read or source-body tool. Existing MCP
servers are preserved. Already-running clients require their normal MCP reload;
configuration alone is not a connection receipt.

## Refresh and verify

```sh
node --import tsx WORKFLOWS/agng-navigation-index-v1.0.0/refresh.mjs
node --import tsx WORKFLOWS/agng-navigation-index-v1.0.0/refresh.mjs --act
node --test WORKFLOWS/agng-navigation-index-v1.0.0/navigation.test.mjs
node WORKFLOWS/agng-navigation-index-v1.0.0/mcp-smoke.mjs
node WORKFLOWS/agng-navigation-index-v1.0.0/verify.mjs .agng/navigation/snapshots/20261013T105822789Z
```

Refresh builds a new snapshot and preserves the prior pointer before selecting
it. It creates no background poller and deletes nothing. Coverage records all
excluded dependency/transient trees, secret-name exclusions, skipped symlinks
and scan errors. The source inventory contains every regular archive item;
unsupported formats remain members, not omitted evidence.

The verification command preserves logs and a hashed receipt under
`.agng/navigation/verification/`. Its baseline argument pins the original
pre-edit snapshot, so existing MCP bindings, instructions, source revisions and
the main Graphify file can be checked against their original state.

G-RAG receives a `GRAG_SOURCE_CATALOG.json` selection input, not fabricated
source spans, evidence classes or semantic edges. Actual Neo4j/Delta/LanceDB
updates remain `MINI/G0` operations through `gragctl`, with exact run, source,
schema, currentness and consumable-lease bindings. No store update is claimed
by a metadata refresh.
