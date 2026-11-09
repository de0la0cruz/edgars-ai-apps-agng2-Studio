# Implementation boundary

## Finding

The prior watcher implemented durable receipt and classification correctly but terminated at an endpoint-agent ready queue. A queue file is not evidence that an already-running AI ROOT has received new context. The observed backlog was therefore a missing delivery transition, not simply a polling-frequency issue.

## Corrected architecture

This package separates four facts:

1. `READY` — watcher verification/classification succeeded.
2. `PINGED` — a durable ROOT-awareness signal exists for that exact digest.
3. `CO_READ_ACKNOWLEDGED` — the active ROOT actually read and scheduled it at a named safe edge.
4. `COMPLETED` — an authorized executor produced separately verified terminal evidence.

None implies the next.

## Runtime truth

A filesystem daemon cannot force arbitrary text into an active model context. The runtime must expose either a lifecycle callback at tool/workflow boundaries or a native message-boundary steering event. This package supplies the durable queue, doorbell, safe-edge command, decision contract, and audit evidence; installation must bind one of those runtime adapters. Terminal text injection and OS notifications are hints only.

## Load design

The pinger uses digest-keyed idempotency and bounded polling/backoff. It scans metadata and parses only ready items missing a ping. The executive ROOT receives a coalesced doorbell and bounded prioritized batches rather than one interruption per message. This preserves low background load while preventing silent parking.

## Authority design

The pinger and co-reader do not broaden the referenced work order. They cannot create custody, gates, counters, credentials, deployment authority, or semantic completion. Unknown or contradictory authority is quarantined or blocks before mutation according to priority. Canonical autonomous-root operation depends on A0/C0/G0 only; Cursor is optional bounded hard-pen capacity.
