# AGNG System-Wide Critical Map v1
**Compiled:** 2026-08-12  
**Authority rule:** Newest evidence wins. Older statements (e.g. C0 still listing A0 checks as pending) are retained only as provenance.

## Live Spine Summary

### Always-On Layer (all roots)
- PEACH v1.2 transport: live, drain incoming, fail-closed.
- Ready-last + non-empty `.ready` (sha256 line) mandatory on every emit. Empty = transport fail.
- No custody mint, no fabricated epoch/ACTIVE, no self-grant.
- Watchers remain CURRENT under shared fence once established.

### Triad Canonicalization Spine (unlocks E1 → PEACH semantic)
| Wave / Node              | Status          | Owner / Next Actor | Notes |
|--------------------------|-----------------|--------------------|-------|
| Wave 0 baseline          | DONE            | all                | Owner archive bound |
| Wave 1 C0 seal + v3      | DONE            | C0 + A0            | A0 independent audit CONFIRMED (digests 1fb02fda…, 13c8660b…) |
| Wave 2 co-bind proposal  | DONE            | C0 + A0            | A0 has audited |
| **Successor triad head** | **READY / first-blocked = G0** | G0                 | Publish head bound to **Owner archive 026d6c6e…** (refuse repo ab34a39b… alone) + fresh epoch/fence. Preserve provisional without rewrite. |
| Wave 3 dual-end pairs    | BLOCKED on head | A0/C0/G0           | Fixed verifier seats (see below). Cardinality 3-of-3 pairs + 3 root receipts. |
| C0 PEACH semantic ACTIVE | PARKED          | C0 + nonparty      | Requires Wave 3 pairs + real handshake/custody proof bundle |
| Waves 4–9                | PARKED          | —                  | Topology, ownership migration (Cursor hard-pen only), adversarial, restart, convergence |

**Fixed Verifier Seats (nonparty)**
- A0–C0 pair → verified by **G0**
- A0–G0 pair → verified by **C0**
- C0–G0 pair → verified by **A0** (A0 claimed this seat; both other workflows had omitted the explicit assignment)

### Fork A Custody Spine (E4–E7)
| Node                     | Status                  | Owner / Next      | Notes |
|--------------------------|-------------------------|-------------------|-------|
| W0–W4                    | DONE                    | —                 | Prior independent checks complete |
| **W5 recovery/restart**  | **IN_PROGRESS — first-blocked = C0** | C0 → A0           | Candidate exists (5c8e63e…) but A0 already issued NOT_GREEN (RESTART_LIVENESS_PREDICATE_FAILS). C0 must repair broker to stable RUNNING after ordinary restart (no stale socket/lock), reissue, then A0 re-check (bound listener + live PID across two observations). |
| W6 custody               | PARKED                  | C0 + A0 + Owner   | Behind W5 GREEN |
| W7 lineage               | PARKED                  | —                 | Any identity drift forces redo of earlier steps |
| W8 validator independence| PARKED                  | —                 | Software-only custody does **not** waive independent validators |
| Steps 6–11 production    | PARKED                  | C0 exec + G0/A0 verify | Strict sequential; blocked until E1–E7. PREVIEW ≠ PRODUCT |

### A1 Lane (parallel, non-gating)
- Updated posture (A1b supersedes A1a): LANE_A1_UI is Owner-direct self-dispatched after the three permissions granted.
- Track A (UI): A1-03 build green → parallel A1-04/05/06 → A1-07 REG → A1-08 isolate → A1-09 offer to A0 → A1-10 parked behind E1–E7.
- Track B (hygiene): transport conformance + quarantine triage + delegation currency watch — executable now, no grant needed.
- Explicitly **not** on the E1–E8 production spine. Cannot hold deployment hostage.

## Current First-Blocked Actors
1. **Triad spine**: G0 (archive-bound successor head publication)
2. **Fork A W5**: C0 (broker liveness repair + reissue)
3. **A0**: Contingent — ready for W5 re-check and for the C0–G0 verifier seat once head is published
4. **A1**: Independent parallel progress (UI + hygiene)

## Concurrency Rules (live)
**May run in parallel now**
- C0 W5 liveness repair
- G0 preparation / publication of archive-bound successor head (A0 Wave 1 is already done)
- A0 stands ready for re-check and C0–G0 seat
- A1 Track B + Track A (permissions active)
- Pure hermetic / effects = 0 tests, hash recomputes, local source evidence

**Must not / anti-concurrency**
- Wave 3 pairs before successor head
- C0 PEACH semantic ACTIVE before Wave 3 pairs + real proof bundle
- W6–W8 before W5 GREEN
- Any Step 6–11 before E1–E7 (triad CURRENT + PEACH semantic + W5–W8)
- Treating provisional head or W5-alone as unlocking production

## Anti-Gates (explicitly ignored)
- Cursor / CUR0 availability (hard-pen only; never authority)
- Provisional triad head treated as CURRENT
- Repo package manifest without Owner archive bind
- Historical `/private/tmp/agng-*` worktrees as active gates
- Empty `.ready` treated as “delivered”
- Socket file exists ⇒ broker healthy
- W5 green alone ⇒ deploy
- A1 UI as a deployment gate

## Join Cardinality Highlights
- Successor head: cardinality 1 (G0) with A0 Owner-archive verification
- Wave 3 pairs: three independent 2-party (party + fixed nonparty verifier) edges
- W5: 2-party sequential (C0 implement + A0 independent check)
- W6: 3-party (C0 + A0 + Owner)
- Prework allowed on some nodes: first contributor may enable consumer prework before full join when the map marks `partial_prework_allowed: true`

## Essentials Status (E1–E8)
- E1 Triad CURRENT — BLOCKED on G0 successor head
- E2 C0 PEACH semantic-active — PARKED behind E1 + pairs + proof
- E3 A0/G0 PEACH CURRENT same fence — READY after E1
- E4 W5 GREEN — BLOCKED on C0 repair → A0 re-check
- E5–E7 W6–W8 — PARKED behind E4
- E8 Steps 6–11 — PARKED behind E1–E7

This map is the single shared referential artifact. Agents re-read it (or the package snapshot) before deciding responsibility at any intersection. Map deltas are themselves delivered under the PROTOCOL.
