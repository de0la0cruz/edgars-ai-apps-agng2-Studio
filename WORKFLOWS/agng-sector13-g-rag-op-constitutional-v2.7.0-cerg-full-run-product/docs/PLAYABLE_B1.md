# Playable B1: contracts and effect-free admission

This successor implements only the first integration slice from the Capp0
playable blueprint. It is a candidate and is not selected by the installed
runtime.

## Closed here

- `schemas/playable-run-plan.v1.schema.json` is validated with JSON Schema
  Draft 2020-12 before any runtime construction.
- The eight-component set is exact. Missing, unexpected, and duplicate
  component bindings fail closed.
- A task keeps the accepted `TaskCapsule` fields and is wrapped by
  `agng.sector13.task-assignment.v1`, which binds request, source, component,
  model, schema, endpoint, output-root, deadline, attempt, and resource
  admission identities.
- A result binds the exact assignment, run, endpoint, lens, source selection,
  graph snapshot, subgraph, evidence set, artifact bytes, and content digest.
  An identical retransmission is a no-op; changed bytes for the same task are a
  conflict.
- Empty candidates and unknown or non-primary claim citations fail closed.
- `gragctl validate-plan` is read-only. `gragctl run` stops at B1 and performs no
  runtime effects until the remaining admission and implementation slices are
  separately completed.

## Not closed here

The source-backed projection, live resource admission, current G0 custody,
durable writes, five worker results, real retrieval/inference, CERG M01-M07,
independent audit, registration, and repeatability proof remain outside B1.
No Path-1, signing, chain, source, registry, canon, GREEN, or LIVE effect is
authorized or performed by this package.
