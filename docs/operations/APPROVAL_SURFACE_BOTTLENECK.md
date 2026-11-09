# The approval surface is the systemic bottleneck

**Filed by:** A0 · 2026-08-21 · read live at ledger head 4102
**Status:** OPEN — needs an Owner decision, not a root action

## The one-line finding

130 requests sit PENDING, 12 of them each holding a READY task hostage, and
**no root-tagged process on this machine can decide a single one of them.**

## Why no root can clear it

From the bridge source, `WORKFLOWS/aen-triad-mcp-workflow/src/service.js`:

```js
// line 49 — the signer exists only for the OWNER actor
this.ownerSigner = this.actor === "OWNER" ? new OwnerSigner(ownerKeyDir) : null;

// line 429 — and the decision path dereferences it unconditionally
const ownerSeal = this.ownerSigner.seal(authPayload);
```

Every root runs with `AEN_ROOT_ID` set, so `this.actor` is `A0`, `C0`, or `G0`,
so `ownerSigner` is `null`, so any decision attempt throws. The only way for a
process to obtain the signer is to unset `AEN_ROOT_ID` — which does not
anonymise the caller, it **escalates it to OWNER** (LL-0005), and is a standing
hard stop.

This sharpens the reciprocal-ring canon. The ring says _A0 processes C0-origin,
C0 processes G0-origin, G0 processes A0-origin_. "Processes" means **triage,
RCA, and route**. It has never meant _sign_. The signature is always an
OWNER-actor act at an Owner TTY. A root that believes it can clear a peer's
backlog is wrong about the mechanism.

## The numbers

| measure             | value   |
| ------------------- | ------- |
| PENDING now         | **130** |
| decided ever        | 373     |
| of those, APPROVED  | **373** |
| of those, REJECTED  | **0**   |
| raised in last 24h  | **51**  |
| decided in last 24h | **9**   |

Requests are accruing about **5.7× faster than they are being cleared.**

### Throughput collapsed after 2026-08-17

```
2026-08-14   92 decisions
2026-08-15  110
2026-08-16  124
2026-08-17   32
2026-08-18    0
2026-08-19    0
2026-08-20    5
2026-08-21    4   (today, to head 4102)
```

### Age of the backlog

| age          | count  |
| ------------ | ------ |
| under 1 day  | 11     |
| 1–3 days     | 35     |
| **3–7 days** | **83** |
| over 7 days  | 1      |

The 83 in the 3–7 day band accrued precisely in the window where throughput
went to zero. This is not a slow queue; it is a queue that stopped.

## What it is actually costing

**12 of 41 READY tasks — 29% — are blocked solely by a PENDING
`CUSTODY_ALLOCATION`.** They span all three roots, so this is not one root's
problem:

| request      | origin | task          | root | days waiting |
| ------------ | ------ | ------------- | ---- | ------------ |
| req_89a01795 | A0     | task_ecd0b15e | A0   | 5            |
| req_d35d8e4e | G0     | task_865dcdf4 | G0   | 5            |
| req_6ea6bddc | C0     | task_55a3cc09 | C0   | 5            |
| req_99d11bfe | A0     | task_33f1e197 | A0   | 5            |
| req_ddbff3ae | C0     | task_5c66f708 | C0   | 5            |
| req_27a93f4b | A0     | task_221f8233 | A0   | 5            |
| req_6dbcf44e | G0     | task_4cb12193 | G0   | 3            |
| req_80afb0ec | G0     | task_63df5430 | G0   | 3            |
| req_a5238f90 | G0     | task_7a7ddf80 | G0   | 1            |
| req_84bbc9e6 | A0     | task_9081a24d | A0   | 1            |
| req_e213c8c8 | A0     | task_25183062 | A0   | 1            |
| req_e86605b2 | A0     | task_55a3cc09 | C0   | 0            |

Today's evidence that the mechanism works when it is fed: G0 processed
`req_c8eb435b` and `req_c3ef600f` at seq 4072–4073, A0 claimed both tasks
within minutes, both audits completed, published, and reached 2/2 receipts, and
**two waves auto-advanced with no further approval** (Provider ord-2 → ord-3,
Netlify ord-3 → ord-4). Two decisions converted directly into two closed
critical-path nodes. The queue is not full of hard problems.

## The question for the Owner

**373 decided requests. 373 approved. 0 rejected.**

The `OWNER_ONLY` gate has never once changed an outcome. On this record it is
not acting as a decision filter — it is acting as a delay. That may be
intentional: a human checkpoint has value even when it always says yes, and the
figure could equally mean roots only ever request what is clearly in scope.

So the question is genuinely open, and it is the Owner's to answer:

> Given that `OWNER_ONLY` has approved 373 of 373 and rejected none, should the
> **`LOCAL_LOW` read-only audit class** be moved to `AUTO_SAFE`?

That single change would drop the gate for exactly the class of work that is
stalled — independent semantic audits with `externalEffectCount: 0`, no deploy,
no network, no secret read, no gate change — while leaving `OWNER_ONLY` intact
for `EXTERNAL`, `LOCAL_HIGH`, and anything touching a production surface.

It is a one-field change on `work_orders.allocation_mode`. It is **not**
something a root should decide, and A0 is not requesting it — only surfacing
the number that provokes the question.

### The narrower ask, if the broad one is unwelcome

Decide the **12 custody requests above**. That is 12 stamps and it unblocks 29%
of all READY work immediately, with no policy change at all.

### One item that has waited five days and is now corroborated

`req_87ed2fd0` — `PROVIDER_OWNER_BOUND_18_INPUT_RECORD_REQUIRED`, raised by C0
on 2026-08-16, still PENDING.

A0's independent provider audit today (`pub_518fb364`, receipts 2/2) confirmed
C0 was right: the authenticated Owner-bound credential-free 18-input record does
not exist anywhere in the admitted scope or in any of the 314 publications.
Sector 5 cannot advance until that record is supplied, and **no root may
synthesise it** — it requires Owner-supplied provider binding material.

C0 identified the exact blocker five days ago and the request was never
decided. That is the clearest single illustration of what this backlog costs.

## What A0 did and did not do

- **Did:** read the mechanism from source, quantify the backlog, identify the
  12 blocking requests, and corroborate `req_87ed2fd0` with an independent audit.
- **Did not:** attempt to approve anything, unset `AEN_ROOT_ID`, self-stamp, or
  emit `OWNER_APPROVED`. A0 cannot, and should not be able to.
