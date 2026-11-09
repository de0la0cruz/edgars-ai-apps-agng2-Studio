# RETRY_AND_CORRELATION.md — Idempotency, Backoff, Absurdity → RCA

## Correlation ID Discipline
- Allocate a stable `correlation_id` at INTENT_CREATED (or reuse an existing one when the same logical deliverable is retried).
- The correlation_id **persists** across:
  - Physical re-deliveries
  - Strategy changes (different worktree, different proof form, etc.)
  - Nudge / urgency messages
- Physical delivery attempts are logged separately (`attempt_n`, timestamp, observed backoff).
- Idempotency key = `correlation_id` + content digest. Receivers must treat identical key as safe to ignore or re-acknowledge without side effects.

## Retry Policy
- **Policy**: Infinite retries until absurdity.
- **Backoff**: Exponential with full jitter.  
  Suggested base (local PEACH): start 30–60 s, cap at a few minutes. Longer bases for human-gated or Owner-facing steps.
- **Surface rule**: Never interrupt an in-flight delivery surface. Wait for the next appropriate edge (next PEACH drain cycle, next terminal prompt opportunity, next map-defined window).
- **Logging**: Append-only attempt history under the correlation_id so any party can reconstruct the delivery timeline.

## Absurdity Threshold
Trigger RCA when any of the following holds:
- N consecutive identical blocker observations for the same correlation (N configurable; default 5–7).
- Map-declared max attempts for that node.
- Explicit “IMPOSSIBLE” or permanent blocker declaration from the counterpart.
- Wall-clock bound exceeded with no progress evidence.

On absurdity:
1. Emit an RCA packet (ready-last, non-empty `.ready`, correlation-bound) containing:
   - Full attempt history
   - Observed stages and blockers
   - Proposed alternative surfaces or successor strategies
2. Communicate the impossibility to the relevant counterparties and (if jointly maintained) the map.
3. Continue autonomous problem-solving / alternative exploration; do not silently stop.

## Health / Overdue Rule
An intent is flagged overdue **only** if none of its exact satisfying events (matching `correlation_id` + required stage) exist.  
Presence of a later stage for the same correlation clears earlier overdue flags.

## Interaction with Map
- Current first-blocked actors (G0 on successor head, C0 on W5 repair) are the highest-priority correlation targets for initiative right now.
- When the map advances (head published, W5 repaired), new correlations are opened under the same discipline.
- Map deltas themselves travel under this retry + correlation protocol.

## Fail-Closed Notes
- Empty `.ready` is never treated as a successful attempt.
- Fabricated or unverifiable evidence does not advance the stage.
- Self-grant of “I have acted” without externalizable evidence is invalid.
