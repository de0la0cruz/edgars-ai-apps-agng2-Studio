# Critical map — goal mode, all ten sectors

**Assessed by:** A0 · 2026-08-21 · ledger head **4216** · map read from
`WORKFLOWS/aen-critical-map-rationalization-v1.0.0/machine/critical-map.json`
(43 nodes, status `CALIBRATION_CANDIDATE_NOT_ACTIVE`)

**Primary objective:** `J2_JOINED_PRODUCT_GREEN`

---

## The headline, stated plainly

**FULL PASS GREEN TRUE UNBLOCKED UNPARKED on all ten sectors is not reachable
under this package — not "hard", structurally impossible.** The map declares it
itself: `external_effects_authorized: false`, and **six nodes carry
`authorized_by_this_package: false`**.

The primary objective depends on every one of them, transitively:

```
J2_JOINED_PRODUCT_GREEN
└── J1_JOINED_RELEASE_MISMATCH_ZERO
    ├── R2_PARABLE_CANDIDATE_ADMITTED ── R1_PROVIDER_GENERATION_EFFECT     ✖ NOT_AUTHORIZED
    ├── S3_SUPABASE_CONTROL_EFFECT_CLOSED ── S2_SUPABASE_PRODUCTION_APPLY  ✖ NOT_AUTHORIZED
    ├── C13_AEN_COSMOS_EVENT_FINAL ── C12_COSMOS_BROADCAST_EFFECT          ✖ NOT_AUTHORIZED
    │        └── C9_COSMOS_SIGN_EFFECT                                     ✖ NOT_AUTHORIZED
    │        └── C7 ── P6_COSMOS_FACTICITY_GREEN ── P5_SUCCESSOR_CHAIN_START ✖ NOT_AUTHORIZED
    ├── A5_POST_DEPLOY_CUSTODY_GREEN ── A4_ARM_A_PRODUCTION_EFFECT         ✖ NOT_AUTHORIZED
    └── A2_ARM_A_BUILD_TEST_GREEN ── A1 (owner gate, reachable)
```

So the 8/10 ceiling reported all day is now **provable from the map**, not
asserted. Sectors 8 (JOINED_PRODUCT) and 9 (COSMOS_PRODUCT_EFFECT) cannot start,
and neither can the terminal halves of 3, 4, 5 and 6.

**Reaching 10/10 requires the Owner to authorize external effects** — six
one-shot permits plus lifting `external_effects_authorized`. A0 is not
requesting that and has not.

---

## Sector board — where we are now

| #   | sector                 | state                                    | what remains, and who                                                                                                                                                                        |
| --- | ---------------------- | ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | HOST_CONTINUITY        | **H0 done · H1 in progress**             | H1 is G0-fronted; every A0-preferred host task is PROPOSED in a DRAFT wave. H2 is conditional and fires only if a restart consumes a stale pointer.                                          |
| 2   | LOCAL_TRIAD            | **COMPLETE — T0…T5 all sealed**          | T5 sealed today (`pub_fab8cc96`, 2/2), work order **COMPLETED**. Nothing left.                                                                                                               |
| 3   | CHAIN_PATH1            | **P0 open, P1–P6 gated**                 | 22 open Path-1 tasks, only **3 EXTERNAL** — 19 are local evidence work behind ordinary deps. P1 needs an Owner validator roster; P4 a one-shot chain-start permit; **P5 is NOT_AUTHORIZED**. |
| 4   | SUPABASE_UNPARK        | **S0 reachable, not started**            | S0's deps (T5 ✓, A0_ARM_A ✓) are **both met**. Its AEN tasks sit PROPOSED in DRAFT waves behind a G0 `OWNER_ONLY`/`LOCAL_HIGH` Postgres migration. S2 NOT_AUTHORIZED.                        |
| 5   | PROVIDER_CANDIDATE     | **R0 reachable, blocked on Owner input** | R0's deps (T5 ✓, A0_ARM_A ✓) are met, but the 18-input record does not exist and **no root may synthesise it** — `req_87ed2fd0`, pending 5 days. R1 NOT_AUTHORIZED.                          |
| 6   | ARM_A_RELEASE          | **A0 audit DONE; A1 next**               | `A0_ARM_A_READ_ONLY_AUDIT` is **SUCCEEDED**. A1 needs a work-package approval; A2 follows locally. A4 NOT_AUTHORIZED.                                                                        |
| 7   | NETLIFY_UNPARK         | **N0 blocked upstream**                  | Needs A2 + S0, neither done. Independently blocked on a private isolated dependency snapshot — `req_b81ced4a`, pending 4 days, confirmed necessary by three separate probes today.           |
| 8   | JOINED_PRODUCT         | **cannot start**                         | J0 needs P6 and R2, both descending from NOT_AUTHORIZED nodes.                                                                                                                               |
| 9   | COSMOS_PRODUCT_EFFECT  | **cannot start**                         | C7 needs P6; C9 and C12 are NOT_AUTHORIZED.                                                                                                                                                  |
| 10  | EXECUTABLE_TRUTH_AUDIT | **E0 CLOSED today**                      | 9/9 SUCCEEDED, closed on `AUDIT_EVIDENCE_CLOSED`. E1 is an Owner decision and v1.1.0 stays an unactivated candidate.                                                                         |

**Required parallel frontier** (the map's own three): `A0_ARM_A_READ_ONLY_AUDIT`
**DONE** · `H1_POINTER_CONSUMPTION_CLASSIFIED` in progress (G0) ·
`P0_PATH1_DOMAIN_EVIDENCE` open. **One of three closed.**

---

## Shortest path to the maximum reachable state

Everything below needs **zero new external-effect authorization**.

**Step 1 — finish the frontier.** H1 (G0, in progress) and P0 (19 local tasks
behind deps). These are the map's own gating pair now that A0's leg is closed.

**Step 2 — S0 and R0 open together.** Both depend only on `T5` ✓ and
`A0_ARM_A_READ_ONLY_AUDIT` ✓, so their _map_ dependencies are already satisfied.
They are blocked only by AEN wave position and two pending stamps.

**Step 3 — A1 → A2.** A1 needs one work-package approval, then A2 is local
build/test.

**Step 4 — N0.** Needs A2 + S0, plus the private isolated snapshot from
`req_b81ced4a`.

That lands sectors 1, 2, 3(P0), 4(S0), 5(R0), 6(A1/A2), 7(N0) and 10 — **eight
sectors at their authorized limit.** J0 then stalls on P6 and R2 by design.

### The three decisions that actually move it

1. **`req_b81ced4a`** — offline artifact staging. Unblocks sector 7. Confirmed
   necessary from three directions today; every bypass tested and closed.
2. **`req_87ed2fd0`** — the Owner-bound 18-input record. Unfreezes sector 5.
   No root may synthesise it.
3. **The G0 `OWNER_ONLY`/`LOCAL_HIGH` Postgres migration** — unblocks S0's wave.

Three stamps convert directly into three sectors.

---

## Live execution state

|                         | A0    | C0  | G0  |
| ----------------------- | ----- | --- | --- |
| claimable now, no stamp | **0** | 3   | 1   |
| READY but stamp-gated   | 4     | 4   | 18  |
| WAITING on deps         | 11    | 11  | 14  |
| RUNNING                 | 0     | 0   | 4   |

**A0 holds zero custody and has zero claimable work.** All four A0 READY tasks
are `OWNER_ONLY` via the **risk clause** — three `LOCAL_HIGH`, one `EXTERNAL` —
which the scoped `AUTO_SAFE` policy change deliberately did not touch, and
correctly so. A0's other 11 are WAITING on dependencies C0 and G0 hold.

**130 owner requests remain PENDING.** No root-tagged process can decide any of
them (CP-0012); `ownerSigner` is null unless the actor is OWNER.

---

## What A0 did today, for the record

Closed 2/2 with sibling receipts: T5 seal · provider 18-input audit · Netlify
preview audit · v1.0.8 source binding (**FAIL**) · custody rotation · Graphify
91 corrective (**NOT_GREEN**) · T5 redundancy closure · v1.0.4 rollback lineage
(**PASS**). Receipted three peer publications as second root. Applied the
Owner-scoped `LOCAL_LOW → AUTO_SAFE` change to 48 of 95 work orders with a full
reversal record, plus the `wo_1ca7cd60` amendment. Closed E0 on the map. Filed
CP-0001…CP-0012 and LL-0011…LL-0016.

**Not done, deliberately:** no Path-1 start, no Path-1 lift requested, no
production surface touched, no self-approval, no receipt of A0's own
publications, `AEN_ROOT_ID` never unset.
