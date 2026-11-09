# Architecture

```text
READ-ONLY AUTHORITIES
  Regular Expression registry ──SHA-256/parity──┐
  Authorized corpus revisions ──content hash────┼───────────────┐
                                                  │               │
DERIVED REGISTRIES                                ▼               ▼
  Tier 1: Regular Exchange projection ── lexical occurrences   ASTsp parser
              │                                               │
              │                                 nodes/ranges/explicit relations
              │                                               │
              └───────────────────┬───────────────────────────┘
                                  ▼
                         AST-aware source chunks
                                  │
                                  ▼
                    local, digest-pinned embeddings
                                  │
                                  ▼
       SQLite: revisions + AST + FTS5 + vectors + provenance
          one Mini/G0 writer; C0/A0/agents are bounded readers
                                  │
             ┌────────────────────┼────────────────────┐
             ▼                    ▼                    ▼
     exact/lexical rank    structural rank      semantic rank
             └────────────────────┼────────────────────┘
                                  ▼
                    Reciprocal Rank Fusion receipt
                                  │
                   ┌──────────────┴──────────────┐
                   ▼                             ▼
             cited agent context       SPARK_CANDIDATE output
                                               │
                                 separate custody/promotion gate
```

## Data classes

| Class | Authority | Mutability |
|---|---|---|
| Regular Expression registry | Lexical authority | Immutable/read-only |
| Source corpus revision | Evidence authority for its own text | Read-only; new revisions are new identities |
| Regular Exchange projection | Exact derivative of a named source digest | Rebuild, never edit in place |
| AST nodes and chunks | Derived structural evidence | Rebuildable by parser/chunker identity |
| Embeddings | Derived similarity evidence | Rebuildable by model/profile identity |
| Query receipt | Audit record | Append-only |
| Spark candidate | Proposed synthesis | Append-only; noncanonical |

## Storage decision

The reference runtime uses Node 24 `node:sqlite`, FTS5, Float32 BLOB vectors,
WAL, full synchronous commits, foreign keys, and an external one-writer lease.
This has no daemon and no mandatory native extension. Exhaustive cosine search
is intentionally the first implementation: it is simple, deterministic, and
adequate for the acceptance corpus. Acceleration is justified only by measured
p95 latency and recall, not fashion.

`sqlite-vec` is an optional successor after pinning a version and proving
Apple-arm64 installation, deletion/update correctness, backup/restore, and
cross-version rebuild. Its own upstream README labels it pre-v1 and warns of
breaking changes. Copying a live vector database between architectures is not
the Sector 11 transport protocol; transport source/chunk/vector manifests or
rebuild derived vectors instead.

## Integration into the current application

This is a package, not another application. C0 must map the tables and services
onto the existing boundaries discovered in the repository:

- `packages/regex-ontology`: source binding and Regular Exchange projection;
- `packages/document-processing`: AST/CST adapters and chunks;
- `packages/retrieval`: tier candidates, RRF, citations, receipts;
- `packages/db`: additive normalized schema and migrations;
- worker: incremental indexing under G0 single-writer custody;
- synthesis: candidate-only output and existing approval flow.

If a boundary already provides the invariant, reuse it and add a regression
test. Do not parallelize the application into a second ontology or UI.
