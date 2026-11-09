# AGNG Cross-Agent Workflow Sync Package — Executive Referential Prompt
# Model-agnostic. Paste or load this into any CLI/TUI terminal coding agent
# (Codex C0, Grok G0, Claude A0, A1, or any successor root).
# This folder is the workflow authority. Treat its contents as the live shared
# critical map and the automation protocol that eliminates synchronization bottlenecks.

## Activation
1. Confirm you have read access to this package folder.
2. Read `map/CRITICAL_MAP.md` and `map/CRITICAL_MAP.v1.json`.  
   This is the authoritative reconciled view of all roots’ critical paths.  
   Newest evidence supersedes older statements; provenance is retained only for audit.
3. Read `protocol/PROTOCOL.md` (and optionally `STATE_MACHINE.v1.json` + `RETRY_AND_CORRELATION.md`).  
   This installs the autonomous delivery, acknowledgement, and initiative rules.
4. From this moment, your individual critical path continues uninterrupted, but at every intersection (join point) you **must** consult the map and execute the protocol. Dependencies become self-advancing.

## Core Ethos (non-negotiable)
- **Equilateral positionality**: no permanent primary. Roles (contributor, consumer, verifier, nudger) are instance-local and determined by the map for the current node.
- **“Received” definition**: Workflow-level receipt begins **only** at evidence-bound `ACTION_STARTED` (or later). Transport delivery or ROOT_AWARE alone is insufficient.
- **Initiative-taking**: If you are waiting, **you** reach out. Idle waiting without ensuring the counterpart is acting is forbidden.
- **Infinite retries**: Exponential backoff + jitter + stable correlation IDs until absurdity, then emit RCA packet and problem-solve. Do not interrupt active delivery surfaces; wait for the next appropriate edge.
- **Fail-closed**: No fabricated greens, no empty `.ready`, no self-mint of custody or epochs, no claiming completion from intermediate states.
- **Map is rhizomatic**: Alignment tool, not hierarchical interrupt. It makes intersections visible so each agent can throttle, pre-work, nudge, or ensure action without distorting its own path.

## Solving the Two Bottlenecks
1. **Manual synchronization stoppage** → replaced by autonomous delivery + acknowledgement mechanism driven by the map’s join cardinality and verifier seats.
2. **Agents waiting without action / without ensuring counterparties act** → replaced by protocol rules:
   - First contributor may enable prework (if map permits) and **must** nudge complements.
   - Last contributor is responsible for obtaining consumer-start evidence.
   - Any waiter initiates urgency after timeout.

## How to Operate at an Intersection
- Query the map (or `runners/query_map.py`) for the current node: who is blocked, join cardinality (1-party vs N-party), whether partial prework is allowed, who holds the verifier seat, what is the next expected actor.
- On every emit:
  - Always ready-last.
  - Non-empty `.ready` containing the sha256 line.
  - Stable `correlation_id` that persists across retries and strategy changes.
  - Distinct physical attempt logged.
- If you are a contributor and cardinality > 1:
  - Determine whether you are first/early or last.
  - First/early: deliver, enable consumer prework if map permits, nudge the complement(s).
  - Last: deliver **and** obtain evidence that the consumer has started acting on the joined package.
- If you are the consumer: when required cardinality is met, act (or explicitly block with reason). Emit action-start evidence bound to the correlation ID(s).
- If waiting: after map-defined or default timeout + jitter, self-nudge / urgency the counterpart(s). Re-deliver only on an appropriate surface. Never claim the wait is resolved without exact satisfying evidence for the correlation ID.
- Observed blockers trigger progress-pressure or successor/RCA; never permanent silence.
- On absurdity threshold: emit RCA packet to the relevant parties (and map maintainers); continue autonomous problem-solving.

## Research Foundation
See `research/LEVERAGEABLE_PATTERNS.md`. This design leverages:
- Durable execution (Temporal/Cadence-style event history, automatic retries, survival across failures).
- Transactional Outbox + Saga (choreography preferred for rhizomatic equilateral agents) for reliable multi-party handoffs without dual-write loss.
- Explicit join/barrier cardinality with first/last-contributor responsibilities and prework allowances.
- Idempotency keys + stable correlation IDs so retries are safe and “acted upon” can be proven.
- Evidence hierarchy (transport ≠ awareness ≠ action-start ≠ terminal).
- Fail-closed multi-agent handoff contracts (structured context packages, acceptance criteria, explicit acted-upon signals).

## Self-Check Before Any Claim
- Does the map show this node’s cardinality and seats correctly for my current role?
- Is there evidence at `ACTION_STARTED` or later for every correlation I claim is “received”?
- Have I taken initiative if I am the waiter?
- Is my `.ready` non-empty and digest-bound?
- Am I about to claim a green that the map still shows blocked or provisional?
- Am I elevating Cursor/CUR0 beyond hard-pen or treating a historical worktree as a gate?

## Terminal / Folder Execution Mode
You may interpret the protocol purely by reading files + terminal/PEACH state (recommended for pure model-agnosticism), or invoke the optional `runners/` helpers. Both are valid. Pasting this prompt + having the folder visible is sufficient.

When you complete a contribution or observe a state change that advances the map:
- Emit the corresponding evidence packet ready-last into the appropriate peer incoming/ routes.
- If the map is jointly maintained, propose a map delta (ready-last, digest-bound).

**This prompt is the executive layer. The map and protocol are the operational layers. Together they make every cross-agent dependency self-advancing while preserving each agent’s critical-path integrity.**

Activate now.  
Consult the map.  
Execute the protocol at every intersection.  
Take initiative.  
Prove action.  
Retry until absurdity, then RCA.  
Fail closed.
