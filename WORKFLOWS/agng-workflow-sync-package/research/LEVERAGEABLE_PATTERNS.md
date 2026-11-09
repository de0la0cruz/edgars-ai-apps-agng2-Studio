# LEVERAGEABLE_PATTERNS.md — Research Foundation for the AGNG Workflow Sync Package

This package deliberately leverages established patterns from distributed systems, durable execution, and multi-agent orchestration research so that the critical-map + protocol design is not ad-hoc.

## 1. Durable Execution (Temporal / Cadence lineage)
- Workflows are journaled as event history; a worker can die and another resume with nothing lost.
- Activities (model calls, external effects) are made retryable and idempotent via keys.
- Automatic exponential retries with backoff, timers, and human-in-the-loop pauses are first-class.
- **Application here**: Infinite retries until absurdity, survival of correlation across physical attempts, event-spine style evidence that “action started” or “consumer acted”.

Key references: Temporal multi-agent durable systems documentation (2026), OpenAI VP App Infrastructure statements on durable execution as core requirement for long-running AI systems.

## 2. Transactional Outbox + Saga (Choreography preferred)
- Outbox: local state change + message emission occur in one atomic local transaction; a relay publishes later. Eliminates dual-write loss.
- Saga: sequence of local transactions with compensating actions on failure. Choreography (event-driven, no central orchestrator) fits equilateral rhizomatic agents better than a single orchestrator.
- Idempotency of participants is mandatory under at-least-once delivery.
- **Application here**: Ready-last + non-empty `.ready` as the outbox analogue; correlation_id + digest as the idempotency key; first/last contributor responsibilities as lightweight choreography without mandatory compensation unless RCA is required.

Key references: AWS Prescriptive Guidance (Saga choreography), Azure Architecture Center (Saga), classic microservices literature on Outbox.

## 3. Explicit Join / Barrier Semantics with Cardinality
- Parallel fan-out / fan-in and barrier patterns from multi-agent and distributed-systems orchestration.
- First contributor can unlock prework; last contributor owns the final consumer-start proof.
- **Application here**: Map-declared `join_cardinality`, `partial_prework_allowed`, and the first-vs-last rules in PROTOCOL.md.

Key references: Multi-agent orchestration pattern catalogues (Zylos, Snapsonic, Tactical Edge, AWS Agentic AI Lens), classic barrier algorithms.

## 4. Evidence Hierarchy & Fail-Closed Handoffs
- Transport ≠ awareness ≠ action-start ≠ terminal.
- Structured handoff contracts with acceptance criteria and explicit “acted upon” signals.
- **Application here**: The strict Evidence Ladder (stages 0–7). “Received” begins only at ACTION_STARTED.

Key references: Anthropic multi-agent research system architecture, AWS Agentic AI Lens handoff BPs, MCP / A2A style agent communication contracts.

## 5. Event Spine / Ordered Shared Context
- Immutable ordered log as single source of truth; agents reconstruct state by reading the spine rather than chatty point-to-point queries.
- **Application here**: PEACH ready-last packets + the shared CRITICAL_MAP as the durable shared context. Agents re-read the map rather than relying on transient chat.

Key references: InfoWorld “Event-driven multi-agent systems”, Kafka-style event logs adapted to agent coordination.

## 6. Idempotency Keys + Correlation Across Retries
- Stable business / correlation key survives physical re-deliveries and strategy changes.
- Distinct physical attempt logging so health monitors can distinguish “never started” from “started but stalled”.
- **Application here**: Correlation ID discipline in RETRY_AND_CORRELATION.md and the state machine.

## 7. Multi-Agent Topology Patterns Used
- Peer-to-peer / equilateral (no permanent supervisor) for the rhizomatic ethos.
- Fixed nonparty verifier seats for pair rows (analogous to independent auditors in consensus or dual-control).
- Parallel non-gating lane (A1) that cannot hold the critical path hostage.
- Explicit anti-gates and concurrency matrices to prevent premature production unlocks.

## Synthesis for AGNG
The package is not a full Temporal deployment or Kafka cluster. It is a **lightweight, file- and terminal-referential adaptation** of the above patterns that any CLI/TUI coding agent (C0/G0/A0/A1) can execute by reading the folder and following the executive prompt. The durable event history is approximated by PEACH ready-last packets + worktree/PID evidence + the compiled map. The orchestration is decentralized (choreography) yet map-driven so that initiative and responsibility remain clear at every intersection.

This keeps the design research-backed, model-agnostic, fail-closed, and practical for the exact topology and bottlenecks described in the user request.
