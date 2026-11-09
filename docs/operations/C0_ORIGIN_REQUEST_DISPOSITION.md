# C0-origin request backlog — processed disposition

**Processor:** A0 (designated for C0-origin on the reciprocal ring)
**Filed:** 2026-08-21 · ledger head 4102
**Input:** 25 PENDING C0-origin requests
**Output:** 13 need no decision · 12 need one · ranked, with the exact effect of each

## What "processing" produced

**The Owner's decision load on this queue is 12, not 25.** Thirteen requests are
overtaken by events — the thing they asked for has already happened. They need
closing, not deciding.

A0 cannot decide any of these. The root API has no decision primitive at all:
`aen_owner_request` is specified as _"Surface an authorization or intervention
edge in the central owner terminal **without taking the action**."_ Deciding is
an OWNER-actor act at an Owner TTY (see CP-0012). What A0 can do — and did — is
resolve every request against live state, discard what is moot, rank what
remains by what it unblocks, and hand over a queue that can be cleared in one
pass.

---

## Group 1 — OVERTAKEN BY EVENTS (13). Close without deciding.

### 12 × `RESULT_BROADCAST`

Every one names a publication that **already carries 2/2 verified roots**. The
broadcast these requests exist to authorise has already completed and been
receipted to quorum. Deciding them changes nothing.

```
req_083d765c  req_0fc6446f  req_8ca10932  req_ce83f3d9
req_eb9c9262  req_3f1af5ea  req_3ccd0809  req_0ee0e333
req_4c573adb  req_91298b22  req_7398cb61  req_6ebd3982
```

**Disposition:** close as SATISFIED. Verified by
`COUNT(DISTINCT recipient_root) WHERE stage='VERIFIED_ACCEPTED'` = 2 on each
subject publication (CP-0006 — distinct roots, not rows).

### 1 × `G0_TASK_573_CUSTODY_EXPIRY_READONLY_REISSUE` — `req_ccc4a57e`

Asked for a read-only custody reissue after expiry on `task_573d846f`. That task
is now **RUNNING**, so custody was obtained by another route. The request is moot.

**Disposition:** close as SATISFIED.

---

## Group 2 — LIVE, RANKED BY WHAT THEY UNBLOCK (12)

### Rank 1 — `req_87ed2fd0` · `PROVIDER_OWNER_BOUND_18_INPUT_RECORD_REQUIRED`

**Waiting 5 days. Independently corroborated today.**

Sector 5 is frozen on this. A0's provider audit today (`pub_518fb364`, 2/2)
confirmed C0's finding from the opposite direction: the authenticated
Owner-bound credential-free 18-input record exists nowhere in the admitted scope
and in none of the 314 publications, checked with a positive control first.

**No root may synthesise it** — it requires Owner-supplied provider binding
material. This is not a decision a root can route around.

### Rank 2 — `req_b81ced4a` · `NETLIFY_EXACT_OFFLINE_ARTIFACT_STAGING_DECISION`

**Waiting 4 days. Independently corroborated today. This is the sector-7 unblock.**

Its predecessor terminal is
`C0_NETLIFY_NODE24_COREPACK_PRIVATE_STORE_EXACT_ARTIFACT_MISSING_TYPED_PREREQUISITE_BLOCKER`.
A0's Netlify preview audit today (`pub_878d7e09`, 2/2) reached the identical
conclusion by a different path: the pipeline cannot proceed because _"a private
isolated dependency snapshot must be obtainable; today it is not, because the
sandbox denies registry egress"_ — 0 successful network calls against 1264
denied registry lookups.

Two roots, five days apart, converged on the same blocker. The request that
resolves it carries an exact SRI (`sha512-QywQuszQh77pIXCsq998c8hbhST…`) and is
tightly scoped — it explicitly states it _"does not approve any old Netlify
READY task or a build"_, and permits only: read the nominated local file, derive
SHA-512 and compare to the exact SRI, copy only after a separately approved
package provides an exact staging path and WRITE fence, and one independent A0
verification of the frozen staged tuple.

**Deciding this is the single highest-leverage act available on sector 7.**

### Rank 3 — 6 × `WORK_PACKAGE`, holding **16 tasks** in DRAFT workflows

Approving a WORK_PACKAGE sets the workflow APPROVED, which sets its work orders
APPROVED, which lets `refreshReadyTasks` advance waves automatically (CP-0007).
Each of these is one stamp releasing a whole pipeline.

| request        | workflow                                      | tasks | days  |
| -------------- | --------------------------------------------- | ----- | ----- |
| `req_4b1b310b` | Sector 10 v1.0.6 corrected liveness and W2    | **9** | 4     |
| `req_9d1db500` | Sector 9 v1.0.6 A4/B3 changed-tuple taxonomy  | 2     | 4     |
| `req_2e5f5423` | Sector 9 v1.0.3 expired-fence recovery        | 2     | 5     |
| `req_2eece8da` | Netlify populated immutable pnpm source-store | 1     | 4     |
| `req_c3eaeff9` | Netlify populated immutable pnpm source-store | 1     | 4     |
| `req_037eb7ec` | C0 exact two-file formatter repair successor  | 1     | **6** |

`req_4b1b310b` alone releases nine tasks and is the largest single unlock in the
entire backlog.

Note the two Netlify source-store requests are near-duplicates covering the same
workflow title; they should be decided together, and one may be redundant.

### Rank 4 — 2 × `CUSTODY_ALLOCATION` on READY tasks

| request        | task            | state | days |
| -------------- | --------------- | ----- | ---- |
| `req_6ea6bddc` | `task_55a3cc09` | READY | 5    |
| `req_ddbff3ae` | `task_5c66f708` | READY | 5    |

Both tasks are READY with the stamp as the only obstacle. Note `task_55a3cc09`
also has a second pending request against it from A0 (`req_e86605b2`) — the same
task requested by two origins, which should be resolved once, not twice.

### Rank 5 — 2 remaining

- `req_8013155e` · `OWNER_ROOT_PLAN_AND_RUNTIME_MODE_REPAIR` — workflow ACTIVE, 6 days.
- `req_e8ba8d08` · `PROVIDER_AUTHORIZATION_INPUT_POPULATION` — subject publication
  at 2/2. Likely subsumed by rank 1 (`req_87ed2fd0`); recommend deciding rank 1
  first and re-checking whether this one survives.

---

## Summary of the executed processing

|                                 |                                           |
| ------------------------------- | ----------------------------------------- |
| requests in                     | 25                                        |
| closed as overtaken by events   | **13**                                    |
| genuine decisions remaining     | **12**                                    |
| tasks released by those 12      | **16 + 2 READY = 18**                     |
| sectors unblocked               | 5 (rank 1), 7 (rank 2), 9 and 10 (rank 3) |
| corroborated by A0 audits today | 2 (`req_87ed2fd0`, `req_b81ced4a`)        |

**Clearing ranks 1–3 — eight stamps — unblocks sectors 5, 7, 9 and 10.**

## What A0 did not do

Did not approve, reject, self-stamp, unset `AEN_ROOT_ID`, emit `OWNER_APPROVED`,
or start Path-1. A0 has no capability to do the first two and the rest are
standing hard stops.

---

# RCA — is `req_b81ced4a` essential, and is there a way around it?

**Asked:** is the offline artifact staging decision truly necessary to the
critical path, and if so what routes bypass it?

**Answer: it is necessary, and every bypass is closed. A0 looked for a way
around, found one candidate, tested it, and it failed for a substantive reason
that independently justifies the request a third time.**

## The candidate bypass

Sector 7 is blocked because no _private isolated dependency snapshot_ is
obtainable and the sandbox denies registry egress. But the dependency graph is
already materialised on this machine:

|                |                                                 |
| -------------- | ----------------------------------------------- |
| pnpm CAS store | `~/Library/pnpm/store/v11` — 1.2 GB, 256 shards |
| lockfile       | `pnpm-lock.yaml`, 492 KB, 2026-08-19            |
| virtual store  | `node_modules/.pnpm` — 1342 packages            |

So `pnpm install --offline --frozen-lockfile` should in principle reconstruct
the tree from the local store with **zero registry calls**, needing no staging
decision at all.

## Why it fails

`pnpm store status` (read-only) returns:

```
[ERR_PNPM_MODIFIED_DEPENDENCY] Packages in the store have been mutated
```

Eight packages are modified:

- **Three are declared pnpm patches** and are legitimate — `@netlify/build`,
  `@netlify/zip-it-and-ship-it`, and `netlify-cli` each carry an explicit
  `patch_hash`.
- **Five are esbuild** — 0.18.20, 0.25.12, 0.27.7, 0.28.0, 0.28.1 — modified
  with **no declared patch**.

Whatever the cause (esbuild ships platform binaries via postinstall, so this is
not necessarily tampering), the operative fact is the same: **the local store
fails its own integrity check.** It therefore cannot serve as an "exact
artifact" source. Installing from it would stage bytes into a deploy artifact
that nothing has verified — precisely the failure mode `req_b81ced4a`'s exact
SRI `sha512-QywQuszQh77pIXCsq998c8hbhST…` exists to prevent.

The obvious repair, `pnpm install --force` to refetch the mutated packages,
**requires registry egress, which is denied.** That route is closed too.

## Conclusion

| route                                               | status                                                         |
| --------------------------------------------------- | -------------------------------------------------------------- |
| offline install from local store                    | **closed** — store integrity check fails                       |
| `pnpm install --force` refetch                      | **closed** — registry egress denied                            |
| use the existing workspace tree                     | **closed** — that is the custody violation C1 already hit (F1) |
| offline artifact staging under SRI (`req_b81ced4a`) | **the only open path**                                         |

`req_b81ced4a` is **essential and on the critical path for sector 7.** There is
no way around it. It is now corroborated from three independent directions:

1. C1's original blocker, 2026-08-16 —
   `C0_NETLIFY_NODE24_COREPACK_PRIVATE_STORE_EXACT_ARTIFACT_MISSING`.
2. A0's Netlify preview audit today (`pub_878d7e09`, 2/2) — no private isolated
   snapshot obtainable, 0 successful network calls against 1264 denied lookups.
3. A0's store probe today — the local store is mutated and fails integrity, so
   it cannot substitute for a verified exact artifact.

The request is also correctly scoped: it explicitly states it _does not approve
any old Netlify READY task or a build_, and permits only reading the nominated
local file, deriving SHA-512 against the exact SRI, copying only after a
separately approved package supplies an exact staging path and WRITE fence, and
one independent A0 verification of the frozen staged tuple.

**This is the single highest-leverage pending decision on the board.**

## Related: the dependency-tree record stays open

This also settles finding F2 from the preview audit. `node_modules` was left
`ALTERED_OR_PARTIAL_UNRECONCILED` on 2026-08-16 and was never reconciled under a
WRITE fence — it was repaired incidentally by ordinary development activity. The
store integrity failure is consistent with that: nothing ever verified the
post-incident tree against the lockfile-pinned snapshot. An incidental repair is
not a reconciliation, and the store now demonstrates why that distinction was
worth keeping open.
