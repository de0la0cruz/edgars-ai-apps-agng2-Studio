# Replacement gap analysis

## Gaps in the unaccepted v1 candidate

| Gap | v2 closure |
|---|---|
| Neo4j was optional | mandatory singleton admitted-graph-state engine |
| LlamaIndex was optional | mandatory typed property-graph abstraction |
| LangGraph was optional | mandatory fixed, checkpointed execution plane |
| Apache Spark was confused with the RASe Spark capsule | distinct mandatory compute runtime and input evidence class |
| Pydantic/LinkML were absent | mandatory schema source and strict type guard |
| MLX was optional | mandatory dense-kernel half of local inference |
| No temporal table ledger | mandatory append-only Delta history |
| No dedicated vector cache | mandatory embedded LanceDB cache |
| SQLite carried graph authority | removed from graph truth; retained only as LangGraph execution checkpoint |
| Adapter/degraded modes could change semantics | fail-closed, no fallback |

## Complexity introduced by the requested constitution

The replacement adds a JVM, a containerized graph store, several Python
frameworks, a temporal table format, and a native vector library. That is real
operational cost at this corpus size. The package contains four compensating
controls:

1. one `gragctl` facade;
2. one Mini G0 durable writer;
3. one compatibility lane and resolved component lock;
4. discrete Spark and embedded LanceDB instead of additional network services.

## Remaining host-factual gates

This build environment cannot prove the physical Mini's:

- live project and source paths;
- exact RASe export shapes and completed-wave digests
  (`gragctl export-rase` is now the verb; a five-class closed S13 wave
  product is still host-factual and may be absent);
- available memory/disk and container runtime;
- current Ollama installation and model blobs;
- live AEN epoch/fence and G0 lease;
- role-map child identities;
- package acceptance;
- shadow/canary results.

Those are activation gates, not missing topology. The package must remain
`PACKAGE_VERIFIED_REPLACEMENT_CANDIDATE_NOT_ACTIVE` until they pass.

## Later decisions explicitly excluded

No automatic source recursion, canon promotion, public-chain publication,
multi-host database replication, cloud inference, Iceberg migration, Qdrant
migration, or Spark-cluster expansion is authorized here.
