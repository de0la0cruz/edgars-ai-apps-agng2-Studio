# AGNG Workflow Sync Package v1
**Model-agnostic executive workflow package for CLI/TUI terminal AI coding agents**  
(Codex C0 · Grok G0 · Claude A0 · A1 · successors)

This folder is a self-contained, research-backed workflow authority. Any terminal-based coding agent can load or paste the executive prompt and treat the folder contents as the live shared critical-path map + autonomous synchronization protocol.

## Purpose
Reconcile the critical paths of C0 / G0 / A0 / A1 into one system-wide critical map.  
Install an automation protocol that eliminates the two remaining bottlenecks:
1. Manual stoppage at synchronization / external-agency points.
2. Idle waiting without initiative (agents expecting a prompt instead of reaching out).

Dependencies become **self-advancing**. Individual critical paths remain uninterrupted (rhizomatic alignment). “Received” is evidence-bound (ACTION_STARTED or later). Infinite retries with backoff until absurdity → RCA. Fail-closed. Equilateral positionality.

## Quick Activation
1. Place or mount this package so the agent can read the files.
2. Paste or load `prompts/EXECUTIVE_PROMPT.md` into the agent’s terminal session / system context.
3. The agent reads `map/CRITICAL_MAP.*` and `protocol/PROTOCOL.md` and thereafter operates under the protocol at every intersection while continuing its own critical path.

Optional: invoke lightweight runners under `runners/` for map queries, correlated emission, or evidence checks.

## Package Contents
```
agng-workflow-sync-package/
├── README.md                          # This file
├── prompts/
│   └── EXECUTIVE_PROMPT.md            # THE pasteable model-agnostic executive prompt
├── map/
│   ├── CRITICAL_MAP.md                # Human-readable reconciled critical path map
│   ├── CRITICAL_MAP.v1.json           # Machine-readable nodes, joins, seats, blockers
│   └── provenance/                    # Original agent status extracts (audit)
├── protocol/
│   ├── PROTOCOL.md                    # Full synchronization & automation protocol
│   ├── STATE_MACHINE.v1.json          # Explicit states + transition rules
│   └── RETRY_AND_CORRELATION.md       # Correlation IDs, idempotency, backoff, absurdity→RCA
├── research/
│   └── LEVERAGEABLE_PATTERNS.md       # Research basis (durable execution, outbox, saga, joins…)
├── runners/                           # Optional CLI helpers (Python)
│   ├── query_map.py
│   ├── emit_correlated.py
│   └── evidence_check.py
├── tests/
│   └── invariants.md                  # Protocol invariants for self-check
└── examples/
    └── sample_intersection.md         # 1-party vs 2-party worked example
```

## Live Spine (compiled 2026-08-12)
- **Triad**: A0 Wave 1/related audits COMPLETE → G0 publishes Owner-archive-bound successor head (026d6c6e…) → Wave 3 pairs (fixed seats: G0 verifies A0–C0, C0 verifies A0–G0, A0 verifies C0–G0) → C0 PEACH semantic ACTIVE → Waves 4–9.
- **Fork A W5**: C0 must repair broker liveness (stable RUNNING, no stale socket) → reissue → A0 re-check. Then W6–W8. W5 alone does **not** unlock production.
- **Production Steps 6–11**: Blocked until E1–E7 (triad CURRENT + PEACH semantic + W5–W8).
- **A1 UI lane**: Parallel, non-gating, Owner-direct after permissions. Cannot hold deployment hostage.
- **Always-on**: PEACH transport live for all; ready-last + non-empty `.ready` mandatory; fail-closed.

See `map/CRITICAL_MAP.md` for full detail, concurrency rules, anti-gates, and current first-blocked actors.

## Research Foundation
See `research/LEVERAGEABLE_PATTERNS.md`. Key leveraged patterns:
- Durable execution (Temporal-style event history + automatic retries)
- Transactional Outbox + Saga (choreography for equilateral agents)
- Explicit join/barrier cardinality with first/last contributor responsibilities
- Idempotency keys + stable correlation IDs across physical retries
- Evidence hierarchy (transport ≠ awareness ≠ action-start ≠ terminal)
- Fail-closed multi-agent handoff contracts

## Invariants (fail-closed)
- No empty `.ready`
- No fabricated ACTIVE / GREEN / CURRENT
- No self-grant of seats or custody
- No elevation of provisional triad head
- Cursor/CUR0 = hard-pen only
- “Received” requires ACTION_STARTED evidence or later
- Map is authoritative snapshot (newest evidence wins; older statements = provenance)

## Versioning
v1.0.0 — Initial package compiled from C0 / G0 / A0 / A1 grounded statuses + developmental resolution of live spine + research patterns.

Agents may propose map deltas via ready-last packets; the package itself is the shared referential source.

**Activate. Consult the map. Execute the protocol at every intersection. Take initiative. Prove action. Retry until absurdity then RCA.**
