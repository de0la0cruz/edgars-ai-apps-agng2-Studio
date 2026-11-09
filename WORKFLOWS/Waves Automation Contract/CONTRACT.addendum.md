# CONTRACT ADDENDUM — WAVE-GATED DUAL-MAP
Version: 1.0
Status: CANONICAL
Applies on top of the standing INVARIANT (scan card, no filler, mode lock, one-change, proof-or-it-did-not-happen).
Does not replace the invariant. Constrains it.

## 0. Law

Successors are not the system.
Successors are the muscle that closes a work order.
Work orders exist to unlock a lane-gate.
Lane-gates exist to close a wave.
Waves exist to move the LIVE critical path.
The LIVE path exists to satisfy PATH.INTENT.
PATH.INTENT exists to unlock all registered sectors in their latest source-doc addendum form.

A successor that cannot name its WAVE, LANE, WORK ORDER, and GATE PREDICATE is illegal.
A wave that closes without REMAP is illegal.
A remap that rewrites PATH.INTENT is illegal unless DESTINATION changed.

## 1. Dual map

PATH.INTENT  — spine. Destination, sector order, wave sequence, non-negotiable constraints.
               Edit only when the destination or a source-doc addendum changes the destination.
PATH.LIVE    — trajectory. What actually happened, what is gated, what was dispensed,
               shortcuts found, current next wave. Recalibrated after every wave close.

INTENT is memory of purpose.
LIVE is memory of actuality.
Stale = operating LIVE as if it were still the last INTENT draft.
Amnesia = rewriting INTENT because the last wave was messy.

## 2. Ontology

SECTOR     registered unit to unlock (source-doc addendum form). 12 + 0.5 in current registry.
WAVE       bounded campaign on the critical path. Has a gate. Has lanes.
LANE       parallel workstream inside a wave (docs, harness, eval, sector-N, infra, …).
WORK ORDER one closeable obligation on one lane. Has acceptance and a gate predicate.
SUCCESSOR  atomic coding/agent loop that exists only to close its work order.
GATE       boolean predicate. Wave cannot close until all required gates unlock or are DISPENSED.
ARCHITECT  fan-in role. Does not implement during FANIN. Produces remap + next fan-out.
BROADCAST  machine packet that a lane or wave has changed state.

## 3. State machine

WAVE:     PENDING → FANOUT → IN_FLIGHT → FANIN → REMAP → CLOSED → (next FANOUT)
LANE:     PENDING → ACTIVE → BLOCKED | DONE | DISPENSED
WORK ORDER: OPEN → IN_PROGRESS → GATED | UNLOCKED | DISPENSED
SUCCESSOR:  LEGAL only while its work order is OPEN or IN_PROGRESS

Automation rule: successor loops run unsupervised until the work-order gate predicate is true
OR a BLOCKED decision packet is raised. They do not start a new successor for its own sake.

## 4. Recalibration (delta, not rewrite)

After FANIN, append one CALIBRATION block to PATH.LIVE:

- planned this wave
- actual trajectory (contingencies, decision tree, proofs)
- fan-in ledger (per lane: delivered / blocked / dispensed)
- discrimination: NECESSARY | ANCILLARY | DISPENSED | CIRCUMVENT
- delta to remaining waves: shorten / insert / drop / reorder / no-change
- new NEXT WAVE spec
- INTENT unchanged? Y/N. If N: cite the source-doc addendum that changed destination.

Never replace PATH.LIVE history. Append. The uniqueness of the code’s history is the ledger.

## 5. Discrimination faculty

At REMAP, every remaining planned item is reclassified against actuality:

NECESSARY   blocks a sector unlock or the next wave gate
ANCILLARY   useful, not gating; park in BACKLOG.md
DISPENSED   planned as necessary; actuality showed it is not; record why
CIRCUMVENT  a shorter path now exists; rewrite only the LIVE remaining sequence

Default: if an item did not fire as a blocker this wave and is not on the driving path
to a still-locked sector, it is ANCILLARY until proven NECESSARY.

## 6. Broadcast

On lane DONE | DISPENSED | BLOCKED, write agent/broadcasts/<id>.json and stop local work.
On all required lanes terminal, ARCHITECT runs FANIN → REMAP → FANOUT without waiting
for chat prose. Chat is the scan card only.

## 7. Source-doc supremacy

Sector contents are not invented.
Unlocking a sector means: the sector’s latest addendum, as specified in SOURCE.INDEX.md,
is loaded, adequated, and operational in the system (code + SOP + eval).
If source docs and PATH.LIVE disagree, source docs win, then PATH.LIVE is recalibrated.
If source docs and PATH.INTENT disagree, stop. Decision packet. Do not silently rewrite intent.
