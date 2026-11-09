# Sample Intersection — How the Protocol + Map Work Together

## Scenario A — Cardinality 1 (G0 successor head)

Map says:
- node T-SUCCESSOR
- join_cardinality: 1
- first_blocked_actor: G0
- verifier_seat: A0 (Owner-archive bind check)
- partial_prework_allowed: false

G0 actions under protocol:
1. Prepare the successor head bound to 026d6c6e… + fresh epoch/fence.
2. Emit ready-last with stable correlation_id, non-empty .ready, digest.
3. Because cardinality = 1, G0 is both first and last contributor → responsible for obtaining CONSUMER_ACTED evidence (A0’s archive-bind verification / admission).
4. After timeout with no ACTION_STARTED from A0, G0 emits nudge referencing the correlation_id.
5. Infinite retry until A0 evidence appears or absurdity → RCA.
6. Once A0 has acted (admitted or refused with reason), G0 returns to its path; map advances to Wave 3.

## Scenario B — Cardinality 2 sequential (W5)

Map says:
- node FA-W5
- join_cardinality: 2
- first_blocked_actor: C0
- verifier_seat: A0
- partial_prework_allowed: false

C0 actions:
1. Repair broker liveness, reissue candidate ready-last with correlation_id.
2. Because it is the first (and only implementer) contributor, C0 must nudge A0 if silent after timeout.
3. C0 does **not** claim W5 GREEN; that is A0’s independent check.

A0 actions:
1. After C0’s reissue is TRANSPORT_DELIVERED and ROOT_AWARE, A0 performs the re-check (bound listener + live PID ×2).
2. Emits ACTION_STARTED / CONTRIBUTION_COMPLETE (the verdict packet) with the same or linked correlation.
3. Because A0 is the last required party (verifier), A0 is responsible for the consumer (map / later W6) eventually seeing CONSUMER_ACTED if further integration is needed; for pure check nodes the verdict itself is the terminal evidence.

## Scenario C — Cardinality 3 with fixed seats (Wave 3 pairs)

After successor head is CURRENT:
- Three independent dual-end pairs.
- Each pair has a fixed nonparty verifier (G0 verifies A0–C0, C0 verifies A0–G0, A0 verifies C0–G0).
- For each pair the “last” party (the verifier or the second party-side) drives the CONSUMER_ACTED evidence that advances that pair row.
- Only when all three pairs + three root receipts exist does the map allow C0 PEACH semantic ACTIVE.

## Key Observables
- Correlation IDs stay stable even if a party re-issues a corrected packet.
- Nudges reference the correlation and the expected stage.
- No party claims “received” from a mere ready-last file; they wait for (or force) ACTION_STARTED evidence.
- The two current blockers (G0 head, C0 W5 repair) are the places where initiative pressure is highest right now.
