# macOS Apple Silicon installation

This document is an operational map. The identical Owner prompt is the
authorizing execution instruction after package acceptance.

## Preconditions

- live green Sector 12/12A bindings and closed RASe wave manifests;
- live Sector 11 exact-counterpart map and Sector 12.5 custody continuity;
- Apple Silicon Mini as the singleton store host;
- sufficient disk space for new derived stores and backups;
- Java 17, a reviewed container runtime, and loopback Ollama;
- explicit Owner acceptance of the v2 package digest.

## Filesystem layout

Use an existing project-approved runtime root outside source and generation
folders:

```text
<runtime-root>/sector13-v2/
  env/
  locks/
  generated/
  neo4j/data/
  neo4j/logs/
  delta/
  lancedb/
  checkpoints/
  receipts/
  backups/
```

Only the final noncanonical run artifacts go to the established Sector 13
generation root. Runtime databases never live inside source/canon.

## Installation sequence

1. Verify package, archive, manifest, and Owner-accepted digest.
2. Record v1 as superseded before acceptance.
3. Capture live paths, identities, AEN epoch/fence, and protected-root digests.
4. Resolve and hash-lock the compatibility lane.
5. Install the isolated Python environment.
6. Pull and bind the Neo4j 5.26 image by repository digest.
7. Generate LinkML-derived Pydantic models and negative-test them.
8. Start Neo4j loopback-only and apply constraints under a temporary G0 lease.
9. Initialize empty Delta, LanceDB, and LangGraph checkpoint surfaces.
10. Bind exact Ollama model digests/dimension and prove MLX Metal execution.
11. Run all positive and negative component canaries.
12. Execute one immutable shadow wave.
13. Compare source/registry before and after digests.
14. Present evidence for Owner canary authorization.
15. After explicit acceptance, execute and root-audit one canary.

## Resource commissioning

Begin with Neo4j heap 2 GiB maximum, 1 GiB page cache, Spark local two-core
budget, eight shuffle partitions, and a single resident Ollama model when
possible. Record peak resident memory, swap, wall time, graph size, Delta size,
and LanceDB size. Increase budgets only from measurements.

## No Air duplicate

Do not install constitutional stores on the Air. Air sessions adopt the
capsule protocol and return results to exact Mini counterparts. A second
Neo4j or Delta instance is not synchronization; it is an authority fork.
