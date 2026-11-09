# Supersession of the unaccepted v1 candidate

This package is a replacement before Owner acceptance, not an in-place
amendment.

## Required disposition

1. Record the v1 archive and manifest digests as `SUPERSEDED_BEFORE_ACCEPTANCE`.
2. Do not run the v1 Owner prompt.
3. Do not merge v1 Node/SQLite runtime code into v2.
4. Preserve the v1 artifact for audit; do not destructively delete it.
5. Adopt only v2 after its independent acceptance gates pass.

## If v1 was accidentally staged

Stop it without deleting data. Capture process, path, database, and source
before/after digests. Treat v1 graph snapshots as untrusted staged evidence,
not admitted state. Import only through the v2 LinkML/Pydantic gate into a new
v2 snapshot. Never reuse v1 SQLite tables as Neo4j or Delta authority.

## What v2 preserves

The RASe evidence classes, source immutability, cited-subgraph requirement,
Anchor–Structure–Resonance–Remainder synthesis, Mini custody, A0/C0/G0 roles,
Air capsule routing, noncanonical output status, and output root remain.

## What v2 replaces

The dependency-free Node/SQLite Graph-RAG runtime and all language describing
Neo4j, LlamaIndex, LangGraph, Apache Spark, MLX, Delta/Iceberg, or vector stores
as optional are fully superseded.
