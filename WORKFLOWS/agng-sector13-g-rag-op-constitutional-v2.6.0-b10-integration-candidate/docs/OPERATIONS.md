# Operations

## Supported control surface

`gragctl` is the only agent-facing command. Direct framework consoles are
maintenance tools for G0 under a root-approved work order, never ordinary
workflow surfaces.

The B9 successor adds four effect-free operator verbs:

- `gragctl plan` validates the exact RunPlan and an operator case, then writes
  the first immutable checkpoint beneath the run output root.
- `gragctl status` revalidates every bound byte and prints the current stage and
  named waits.
- `gragctl resume` adds exact evidence descriptors to a create-once successor
  checkpoint. Byte-identical duplicates are no-ops; changed bytes at an existing
  evidence identity fail before a successor is written.
- `gragctl result` opens the exact candidate projection only after the candidate,
  designated PASS audit, and G0 registration are mutually bound.

These controls reconcile existing evidence. They do not dispatch producers,
mint authority, register candidates, claim GREEN/LIVE, or replace the runtime
selection and end-to-end tests required by B10.

## Normal run

1. C0 chooses a closed wave set and writes an immutable request.
2. `gragctl doctor` proves all eight components and live custody bindings.
3. `gragctl run` opens a LangGraph thread keyed by run ID.
4. G0 stages the wave manifest in Delta.
5. LinkML/Pydantic validate records; LlamaIndex stages the property graph.
6. Ollama/MLX bind vectors and LanceDB rebuilds the snapshot cache.
7. Spark runs a bounded catalysis batch and stops.
8. G0 admits the exact graph snapshot.
9. `gragctl export-rase` is the product verb. Admit stays
   `ADMITTED_TYPED_GRAPH_STATE_ONLY`. Export reconstructs the admitted
   snapshot onto
   `GENERATIONS/RLDLOMLAN/<wave-set-id>/<run-id>/01-rase-export/sector-13b-witness/`.
   It does not invent `evidence_class` nodes. A five-class miss on `nodes[]`
   leaves the dest unwritten. Export is not a feed bind and not LIVE.
10. LangGraph retrieves ASRR evidence and dispatches five tasks.
11. The exact evidence barrier closes; A0 computes/challenges the remainder.
12. C0 weaves, A0 critiques, C0 revises once, A0 audits.
13. G0 registers the exact candidate and audit digests.

## Concurrency

Only read-only analysis fans out. Neo4j, Delta, and LanceDB writes are
serialized behind the G0 lease. Spark catalysis runs one job per snapshot.
Multiple LangGraph runs may wait, but only one may hold the G0 write section.

## Candidate folder

Each completed run contains:

- request and component-lock digests;
- graph snapshot and cited subgraph receipts;
- five task/result capsule pairs;
- Spark remainder and metric receipts;
- candidate, citations, critique, revision record, and A0 audit;
- G0 registration and final manifest.

Candidate prose never overwrites source.

## Shutdown

Finish or checkpoint the active LangGraph thread, stop Spark, close Neo4j
drivers, flush Delta/Lance receipts, then stop the Neo4j container. Do not
delete runtime directories during ordinary shutdown.
