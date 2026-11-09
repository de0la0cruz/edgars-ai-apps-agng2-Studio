# Sector 13 constitutional instructions

This v2.6.1 B10 activation successor is NOT SELECTED until its manifest and
dependency lock are accepted. It succeeds the byte-preserved v2.6.0 B10
integration candidate without changing that predecessor's bytes. The only
runtime compatibility repair is the Neo4j Python driver range: the required
LlamaIndex Neo4j adapter is `<6`, so this package binds `neo4j>=5.16,<6`.
Read `docs/B10_INTEGRATION_ACCEPTANCE.md` for the tested scope and remaining
host gates.

Read this file, the root project instructions, `config/policy.v2.0.json`, and
`machine/authority-matrix.json` before touching this package.

1. This package completely supersedes the unaccepted Sector 13 v1 candidate.
   Do not activate, merge, or import v1 runtime code.
2. Preserve all live Sector 12, Sector 12A, Sector 12.5, AEN, Agentastic,
   custody, and WRITE_FORWARD contracts unless this package explicitly adds a
   narrower rule.
3. All eight entries in `config/constitutional-stack.v2.0.json` are
   mandatory. There is no degraded mode and no adapter bypass.
4. Only `MINI/G0`, through `gragctl`, may commit durable Neo4j, Delta, or
   LanceDB state.
5. LlamaIndex LLM path extraction and arbitrary text-to-Cypher are disabled.
6. Ollama must remain on loopback. No cloud model is a transparent fallback.
7. Spark runs as a bounded discrete batch, never as an unbounded background
   loop.
8. Neo4j stores admitted graph state, not source canon and not epistemic truth.
9. LanceDB is disposable and rebuildable. Delta is a processing ledger, not a
   second source filesystem.
10. Never mutate source, registry, completed-wave, previous-candidate, or canon
    bytes.
11. Never publish private corpus text, embeddings, or candidate prose to the
    public AEN chain.
12. On missing paths, credentials, model digests, component locks, live AEN
    epoch/fence, or root acceptance, stop and report the exact missing gate.
13. Every durable B3 write requires a process-local authorization issued after
    exact lease/custody/currentness/destination preflight. C1 and G1 support
    Delta and Lance respectively, but MINI/G0 remains the sole durable writer.
14. A BOUND_NOT_CONSUMABLE lease is a hard zero-write result. Package tests use
    isolated fixtures and never consume a live lease.

Package success is not live success. Only the host-bound activation procedure
may emit `LIVE_SECTOR13_G_RAG_OP_CONSTITUTIONAL_CORE`.
