# Benchmark and cutover

## Required experiment

Use at least 30 representative handoffs from the current eight-sector workload:

- ten small read-only verification tasks;
- ten source/build/test tasks with L2 context;
- ten parallel fan-out/join tasks split across two or three roots.

Run each corpus once through the prior transport and once through Sector 9.
Record exact payload bytes, context bytes fetched, delivery latency,
time-to-first-agent-output, task terminal, duplicates, retries, and semantic
mismatch.

## Candidate thresholds

Cutover is permitted only when:

- semantic mismatches: `0`;
- unauthorized/stale task executions: `0`;
- duplicate Agentastic deliveries: `0`;
- every provider wake maps to one unique durable permit consumption;
- all six directed peer edges succeed;
- all six signed result-return paths succeed;
- restart/spool recovery succeeds;
- aggregate context bytes delivered are at least 50% lower than the baseline;
- p95 handoff latency is no worse than baseline;
- p95 time to first Agentastic output is no worse than baseline;
- Redis/CAS/peer idle memory remains within the Owner-approved host budget.

Every baseline row records `contextBytes`, `handoffLatencyMs`,
`firstAgentOutputMs`, `runtimeResidentMb`, and `terminal`. Every candidate row
also records unauthorized execution, duplicates, the directed edge (or null),
task delivery, result return, and restart recovery. Run the compiler with an
explicit measured host budget:

```sh
node src/cli.mjs benchmark \
  --corpus <corpus.json> \
  --baseline <baseline.rows.json> \
  --candidate <candidate.rows.json> \
  --memory-budget-mb <OWNER_APPROVED_MB>
```

The 50% reduction is an acceptance target, not a promised result. If it is not
met, retain the installed candidate for tuning or roll back; do not manufacture
an efficacy claim.

## Cutover state

The cutover file contains the exact package manifest digest, install receipt,
benchmark receipt, A0/C0/G0 verification receipts, current AEN head reference,
and `preferredBuildTransport=SECTOR9`. It explicitly preserves:

```text
authorityTransport=AEN_MCP
fallbackBuildTransport=PEACH_MCP
externalSurfaceEffectsAuthorized=false
```

Cutover does not delete old packages or change external E-gates.
