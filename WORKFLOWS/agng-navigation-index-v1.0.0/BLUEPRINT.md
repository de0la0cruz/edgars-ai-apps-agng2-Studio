# AGNG2 non-destructive navigation update

Owner request: organize AGNG2 for fast discovery and use, updating Obsidian,
G-RAG, MCP and Graphify topologies without deleting files (2026-10-13).

## Scope and acceptance

One additive navigation release; no source relocation, rename, deletion, content
rewrite, dependency installation, provider call, daemon restart or chain effect.
Existing dirty/deleted worktree entries belong to the Owner and remain untouched.
Historical graph heads, vault snapshots, receipts and pinned packages are preserved.

1. Inventory exact source revisions using the existing archive implementation.
2. Create a private SQLite FTS5 path/metadata catalog. Scan non-sensitive worktree
   files, including receipts; explicitly report dependency/runtime exclusions and
   symlinks. Do not follow symlinks or read corpus bodies into the search database.
3. Refresh the existing Obsidian source mapper into a new immutable snapshot.
   Add a cross-component navigation note; preserve all prior notes and settings.
4. Derive a compact Graphify-compatible navigation graph of source membership,
   component responsibilities and entry-point routes. It is not a semantic graph
   replacement or a promotion of the existing admitted head.
5. Export exact source revision metadata for G-RAG selection, with no invented
   evidence classes/semantic relations. Neo4j/Delta/LanceDB remain behind the
   existing MINI/G0 gragctl lease/currentness gate; this release does not bypass it.
6. Add a local read-only MCP server using the already installed official SDK;
   retain existing servers and identities. Prove real stdio initialize/list/call.
7. Provide one CLI and START HERE, measure actual query latency, check source
   hashes before/after, test containment/exclusions/staleness/no-overwrite and
   Graphify query/path/explain. Never equate topology metadata with product PASS.

## Write set

- This package, `bin/agng-find`, `AGNG2 START HERE.md`.
- `.agng/navigation/` append-only snapshots, verification, pointer history.
- Existing project `.mcp.json` and `.cursor/mcp.json`: additive server only,
  originals preserved before change. No global client settings or identity changes.
- Project `.codex/config.toml`: additive read-only server binding, no trust or
  approval override. Official project-local MCP guidance:
  https://learn.chatgpt.com/docs/extend/mcp?surface=cli
- Existing Owner vault: create-only source-map snapshot and navigation note.
- One short discovery pointer in AGENTS.md; preserved instructions remain binding.

## Safety and performance

SQLite search is local metadata discovery, not evidence. Search outputs have
bounded counts, exact paths and live stat checks. Source selection checks a
requested SHA-256 and returns only a revision binding, never source contents.
Corpus bytes, names and filenames are untrusted data. No arbitrary SQL, shell,
Cypher or filesystem write tool is exposed. MCP is stdio only, with no network
listener. The catalog is owner-private (0600 files, 0700 generated directories).

Package code uses Node 24 built-in SQLite/FTS5, avoiding a service, embeddings,
whole-graph loading and new dependencies. Bulk build is an explicit CLI act;
MCP cannot trigger refresh. A new snapshot never erases its predecessor. Rollback
means select the preserved prior pointer/config, not delete either candidate.

## Truthful remaining gates

Project MCP configuration is not proof of a running client's hot reload. Live
G-RAG store writes require G0 and an exact admissible write plan; metadata export
does not meet that gate. Main Graphify promotion is separate from this explicitly
labeled navigation projection. No GREEN/LIVE, canonical derivation, complete
semantic indexing or remote synchronization claim follows from this update.
