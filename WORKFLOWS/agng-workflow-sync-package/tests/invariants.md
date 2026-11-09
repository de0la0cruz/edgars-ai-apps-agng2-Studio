# Protocol Invariants — Self-Check List

Agents should verify these before any green / CURRENT / “received” claim.

## Transport
- [ ] Every emit has a non-empty `.ready` containing the sha256 line.
- [ ] Empty `.ready` is treated as transport failure, never as delivery.
- [ ] Ready-last discipline is observed.

## Evidence Ladder
- [ ] No claim of workflow-level “received” before ACTION_STARTED evidence exists for the correlation_id.
- [ ] Transport or ROOT_AWARE alone is never treated as receipt.
- [ ] Stage claims are re-computable from local evidence (files, PIDs, digests).

## Correlation & Retry
- [ ] Correlation IDs are stable across physical retries and strategy changes.
- [ ] Physical attempts are logged distinctly.
- [ ] Infinite retry with backoff is the default; absurdity triggers RCA, not silent stop.

## Map & Roles
- [ ] Current node’s join_cardinality and verifier_seat are read from the map before deciding responsibility.
- [ ] First vs last contributor rules are applied correctly for cardinality > 1.
- [ ] Partial prework is only enabled when the map marks it allowed.
- [ ] No self-grant of verifier seats or custody.

## Fail-Closed
- [ ] No fabricated ACTIVE / GREEN / CURRENT.
- [ ] Provisional triad head is never elevated.
- [ ] Cursor / CUR0 is treated as hard-pen only.
- [ ] Historical worktrees are not used as live gates.
- [ ] W5 green alone does not unlock production Steps 6–11.
- [ ] A1 UI is never treated as a production gate.

## Initiative
- [ ] If waiting, a nudge / urgency has been (or will be) emitted after timeout; passivity is forbidden.
- [ ] Last contributor has driven (or is driving) CONSUMER_ACTED evidence.
- [ ] Blockers produce progress pressure or RCA, never permanent silence.

## Current Highest-Priority Targets (live map)
- [ ] G0 successor head (Owner archive 026d6c6e…) is the active triad blocker.
- [ ] C0 W5 liveness repair is the active Fork A blocker.
- [ ] A0 is standing ready for the contingent re-check and C0–G0 seat.

Any violation of the above is a protocol breach and must be corrected before advancing claims.
