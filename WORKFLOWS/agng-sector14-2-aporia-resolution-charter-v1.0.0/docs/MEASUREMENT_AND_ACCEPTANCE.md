# Measurement and acceptance

## Concurrency

Measure at least:

- ready nonconflicting nodes over time;
- leased and actually executing nodes;
- capability misses;
- dependency-blocked and quarantine-blocked nodes;
- coordination overhead and handoff time;
- conflict/rework rate;
- downstream idle time;
- useful artifacts per wall-clock hour.

`USEFUL_CONCURRENCY` is observed productive overlap, not eighteen minus idle
lanes. The experiment compares Mini-only, six-root, and admitted-child
configurations on the same frozen agenda.

## Writer throughput

Measure queue arrival rate, p50/p95/p99 queue delay, writer dwell, batch size,
conflict rate, retry rate, downstream idle time, and approval latency. Preserve
individual record receipts inside any batch. A baseline must precede a
threshold or batching-policy successor.

## Owner review budget

Measure review queue delay, items per batch, rejection/reversal rate,
exceptions, high-impact changes, and postapproval incidents. The Owner
ratifies a finite review budget and delegation limits after observing the
baseline. No target is silently invented by this package.

## Acceptance gates

1. All 24 aporias are present once, with both poles and false resolutions.
2. All 24 invariant topologies are present once and mapped to at least one
   aporia.
3. Both exact register digests are co-adopted; neither self-ratifies.
4. Every aporia record has a valid disposition and closure type.
5. Every permanent aporia remains nonterminal.
6. Every missing fact has a typed locate/canonize request and no granted
   capability.
7. Air identities remain named and approval-disabled.
8. Only Mini A0/C0/G0 approve; every durable resource has one admitted current
   mutation edge, with Mini G0 governing the AEN/Sector 13/Sector 14 surfaces
   in scope.
9. Tier 1A/Tier 1B terminology is unambiguous.
10. Source successor, takeover, lease, portal, commitment, delegation, and M-GX
   contracts validate.
11. Claim lineage preserves evidence rank and fan-in never flattens tiers.
12. Graph negative tests prevent inference promotion.
13. UNKNOWN remains a positive epistemic state and fictional backfill fails.
14. Every prohibition leaves a proof-bearing authorized terminal.
15. “Local TEE” always resolves to the exact assurance profile
    `HOST_ASSISTED_HARDWARE_BACKED_ATTESTATION_NOT_CONFIDENTIAL_TEE` and its
    vector.
16. The active source and all prior packages remain byte-unchanged.
17. Exact package and both register digests receive Owner/A0/C0/G0 adoption
    receipts.
18. G0 appends the charter activation or adopted-with-open-requests state.
