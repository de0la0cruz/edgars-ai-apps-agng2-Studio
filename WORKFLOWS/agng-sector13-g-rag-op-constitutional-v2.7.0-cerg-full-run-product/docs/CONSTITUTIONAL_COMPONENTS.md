# Constitutional component contract

“Constitutional” means the component must be present, identified by exact
version/digest, pass its canary, and participate in every production run. A
failed component stops the run. There is no fallback that silently changes
semantics.

## Neo4j — Constitutional Truth Engine

Neo4j is the permanent queryable home of admitted Sector 13 graph snapshots,
nodes, relations, run identities, and exact digests. It stores selected
semantic edges but not the raw vector cache. It never becomes the source
filesystem, Regular Expression Registry, custody ledger, or canon.

Required gates: loopback binding, digest-pinned 5.26 LTS Community image,
unique-ID constraints, immutable snapshot collision test, backup/restore
canary, and G0-only negative write test.

## LlamaIndex — Constitutional Abstraction Layer

LlamaIndex PropertyGraphIndex and Neo4jPropertyGraphStore translate validated
RASe records into property-graph objects and perform bounded retrieval. Default
LLM path extraction, free-form text-to-Cypher, automatic schema invention, and
external embedding fallbacks are disabled.

## LangGraph — Constitutional Execution Plane

LangGraph defines the fixed state machine, durable local checkpoints,
interrupt/resume boundary for Agentastic task capsules, evidence barrier, and
single revision cycle. A checkpointer is execution memory only; it is not
long-term knowledge or graph truth.

## Apache Spark — Constitutional Catalysis Engine

Spark 3.5.7 runs in bounded local mode for global resonance aggregation,
coverage analysis, remainder computation, graph metrics, and reproducible
matrix-adjacent transforms. The Neo4j Spark connector 5.4.3 for Scala 2.12 is
the constitutional graph bridge. Spark jobs run under a G0 admission lease
when a write-back is required.

GraphFrames and GraphX are not separate constitutional components in v2. The
reference job uses Spark DataFrames; a future graph-algorithm migration would
require a protocol version, not an unnoticed library substitution.

## LinkML and Pydantic — Constitutional Schema & Type Guard

LinkML YAML is the source of domain-schema authority. Its digest is bound to
each graph snapshot. Pydantic models are generated from that schema and strict
runtime envelopes forbid unknown fields and type coercion. Hand-authored
Pydantic classes cover only execution/custody envelopes, not a competing
domain schema.

## Ollama and MLX — Constitutional Inference Engine

Ollama supplies local embeddings and structured generation at
`127.0.0.1:11434`. Exact model name, model digest, embedding dimension, and
purpose are bound. MLX supplies Apple-Silicon vector normalization, dense
similarity kernels, and a Metal canary. Neither can mint explicit source
relations or canonical claims.

## Delta Lake — Constitutional Storage Ledger

Delta Lake 3.3.x with Spark 3.5.7 is selected over Iceberg. It stores
append-only processing tables, model observations, Spark metrics, orchestration
events, and candidate receipts with time-travel history. It stores source
locators and digests, not a second authoritative copy of the source corpus.

Vacuum is disabled by default. A retention change requires a separate Owner
order because physical history removal is destructive.

## LanceDB — Constitutional Vector Cache

Embedded LanceDB is selected over Qdrant because this local corpus does not
justify a second network daemon. The cache is keyed by source revision,
chunk/AST locator, model digest, dimension, and purpose. It is not authoritative
and can be rebuilt exactly from the bound source snapshot and model.

## Explicit non-selections

Apache Iceberg and Qdrant are not optional adapters waiting in degraded mode.
They are outside protocol v2. Replacing Delta or LanceDB requires a new
constitutional protocol version, a migration, new canaries, and Owner
acceptance.
