# Sector 13 RASe Use Prompt Suite — Series 001

Status: `PROMPT_SUITE_VERIFIED_NOT_EXECUTED`

This suite updates the Sector 12 A RASe prompts for the live Sector 13
G-RAG-OP Constitutional Core and the parallel Sector 13 A RLDLOMLAN routing
addendum.

The suite preserves an essential distinction:

- Prompts 1–4 run isolated Sector 12 A generation modes and then create
  immutable, typed Sector 13 intake snapshots. They are not partial or
  degraded G-RAG-OP runs.
- Prompt 5 runs the complete Sector 13 synthesis over all five RASe inputs and
  all eight constitutional components.

The final section in the supplied source was mislabeled
`SSE-ASTsp-SSE + Spark` and duplicated the standalone Spark prompt. It is
corrected here to `REGEX-ASTsp-SSE + Spark` and replaced with the integrated
five-cycle G-RAG-OP prompt.

## Required live bindings

- `LIVE_SECTOR12A_TWO_WAVE_GENERATION_GREEN`
- `LIVE_SECTOR13_G_RAG_OP_CONSTITUTIONAL_CORE`
- `LIVE_SECTOR13A_RLDLOMLAN_ROUTING`

## Files

1. `prompts/01_REGEX_SECTOR13_INTAKE_SERIES001.md`
2. `prompts/02_ASTSP_SECTOR13_INTAKE_SERIES001.md`
3. `prompts/03_SSE_SECTOR13_INTAKE_SERIES001.md`
4. `prompts/04_SPARK_SECTOR13_INTAKE_SERIES001.md`
5. `prompts/05_INTEGRATED_RASE_GRAGOP_SERIES001.md`

Run prompts 1–4 independently. After all four close green, run prompt 5.

## Routing rule

Native Sector 12 A generation artifacts remain in their already-adopted lane
folders. They are immutable inputs to Sector 13 and are not moved or rewritten.
Every materialized Sector 13 intake, validation, graph, inference, vector,
Spark, orchestration, candidate, failure, recovery, audit, receipt, and final
artifact goes only beneath:

```text
<CANONICAL_PROJECT_ROOT>/GENERATIONS/RLDLOMLAN/<wave-set-id>/<run-id>/
```

No new Sector 13 write may enter the superseded
`06-synthetic-fan-in/generations/sector-13-g-rag-op` route.

All outputs remain `PROPOSED_NOT_CANONICAL_NOT_APPROVED`. Nothing in this
suite authorizes source/canon promotion or public-chain publication.
