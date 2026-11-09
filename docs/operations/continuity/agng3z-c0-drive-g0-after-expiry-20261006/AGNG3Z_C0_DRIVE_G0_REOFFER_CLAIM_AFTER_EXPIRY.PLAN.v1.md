# AGNG3z C0 → G0 resume after replacement-token expiry

Document class: `C0_EXECUTABLE_PLAN_ONLY`.
This is not admission, not audit PASS, not product GREEN/LIVE, not M06, and not GENERATES.
Path-1, Cosmos, Netlify, P2 RFI, and Graphify rebuild remain HOLD.
`STOP_THIS_AUDIT_BOUND_RUNTIME_SELECTION_NOT_DEFINED` is unchanged.

C0 may print these commands and classify existing receipts. C0 may not run the live adapter, accept custody, START the original task, or open `~/.aen-mesh/state/aen-continuity.sqlite3`. Only authenticated G0 on the unlocked M-G0 Agentastic seat may do those acts.

## Graphify note

`graphify explain "REOFFER"` and `graphify explain "authenticated-live-adapter"` were traversal misses. The current graph head last dated `2026-09-29`; the Oct 6 AGNG3z adapters live on disk and are not those graph nodes. This plan cites the live adapter README and the create-once G0 receipts below.

## Last observed receipts (not a live remeasure)

G0 output home:

`/Users/edgardelacruz/Desktop/openai-codex-execution-prompt-ag-ng-2/.agng/state/g0/s26/agng3z-accepted-custody-state-reconciliation-scope-corrected-20261006`

| UTC | decision | meaning |
| --- | --- | --- |
| 2026-10-06T18:11:48.074Z | `PLAN_ONLY` phase `REOFFER` | original ACCEPTED batch already expired at `2026-10-06T16:20:48.978Z`; ledger head seq 7697 |
| 2026-10-06T18:12:40.776Z | `REOFFERED_EXPLICIT_G0_ACCEPTANCE_REQUIRED` | one lawful same-scope replacement consumed; task stayed `CUSTODY_OFFERED` |
| 2026-10-06T18:14:42.729Z | `PLAN_ONLY` phase `CLAIM` | G0 had accepted the replacement (`accepted_at` 18:14:15.192Z); task still `CUSTODY_OFFERED`; ledger head **seq 7700** |

Pinned CLAIM plan (stale after the receipt expiry):

- receipt: `G0_CUSTODY_STATE_RECONCILIATION_20261006T181442729Z.367f96fb-9504-488f-9cdb-064fa967e0a1.json`
- receipt sha256: `5bd8352e34baa186dbcb31a04281c31c29f98c7887a1df894b672b9ce1d6e8f0`
- `planDigest`: `5c27f9b112818c51dd12a454916d8b3c1b58fd5e046ed264c2723c20466f9ab0`
- original M06 task: `task_f969eb25fa314db8b5adb95bf944313b`
- replacement tokens `issued_at`: `2026-10-06T18:12:40.387Z`
- replacement tokens `expires_at`: `2026-10-06T20:12:40.387Z` (4:12:40 PM ET)
- `admissionPass=false`, `productGreen=false`, `productLive=false`, `path1Hold=true`

Owner-reported later observation (~5:28 PM ET): seq still 7700, task still `CUSTODY_OFFERED` not `CLAIMED`, `APPLY_NOT_AUTHORIZED` until G0 runs the live adapter with `--apply`, and custody expired around 4:07/4:12 PM ET. This plan treats that as the stuck hypothesis. G0 must re-plan to confirm. Do not invent that the live ledger still matches.

The 14:39 UTC resource reading (`G0_FRESH_M06_AFTER_ADAPTER.20261006T143926Z.v1.json`) is not current M06. Its terminal was `ORIGINAL_START_REJECTED_TASK_REMAINED_CUSTODY_OFFERED`.

## Why the stale CLAIM digest cannot be applied

`WORKFLOWS/agng3z-accepted-custody-state-reconciliation-scope-corrected-20261006/README.md` requires plan, then apply with the exact `--expected-plan` digest. `reconcile.mjs` then:

1. refuses apply unless the live handle was opened with `allowApply` (`--apply`); otherwise `APPLY_NOT_AUTHORIZED`
2. rebuilds the plan inside the transaction
3. refuses a second replacement after this package already consumed REOFFER: `REPLACEMENT_EXPIRED_NO_SECOND_REOFFER`
4. refuses a stale digest: `COMPARE_AND_SWAP_PLAN_CHANGED`

Do not apply `5c27f9b1…`. If the replacement batch from 18:12 UTC is still the current batch and is now expired, this package has no second REOFFER. That is a typed stop, not a prompt to retry `--apply` on the old digest.

## Exact pins G0 must reuse

From the live adapter README and the last CLAIM receipt:

- adapter: `WORKFLOWS/agng3z-accepted-custody-state-reconciliation-scope-corrected-20261006/authenticated-live-adapter`
- `--manifest-sha` `f2d250c9c4536c278e82c660a3dc008266a0dccf1838192cef37ac86bfdf845b`
- `--audit-publication` `pub_5a1ca681febf4dbc957ee56a097b6379`
- apply task: `task_05731c2e82a5427986301e27249afdcf`
- original task: `task_f969eb25fa314db8b5adb95bf944313b`
- work request: `req_8162075b96eb4150a4db23a091239383`
- workflow: `wf_2e325d37fc104e2f84f38935589b9519`
- endpoint: `agentastic://44AFE989-590C-49C5-91FC-2662076DA6FD/A96D4BC8-225A-4F85-A530-AE975636B355/G0`

## C0-executable sequence (G0 performs the effects)

### 0. Owner unlocks the M-G0 seat

Only Owner can unlock the M-G0 Agentastic seat. A0 cannot grant custody between roots. Face Gate4 tty-inject is often HOLD; inject is not `aen_accept_custody` and is not START.

G0 process identity (`process-identity.mjs`) requires:

- this process descends from the `grok` session on workspace `44AFE989-590C-49C5-91FC-2662076DA6FD` and pane `A96D4BC8-225A-4F85-A530-AE975636B355`
- exactly one same-session G0 AEN bridge
- no C0/A0 or borrowed G0 bridge
- `--root G0` is not authentication

If apply-task custody for `task_05731c2e82a5427986301e27249afdcf` is no longer current ACCEPTED, a fresh plan misses `CURRENT_G0_APPLY_CUSTODY_REQUIRED`. Owner must re-allocate / G0 must `aen_claim_task` + `aen_accept_custody` + `aen_task_signal` `START` on that apply task. C0/A0 cannot do it.

### 1. Fresh PLAN only (never skip this)

From the canonical G0 session, repository root, Node 24:

```text
node WORKFLOWS/agng3z-accepted-custody-state-reconciliation-scope-corrected-20261006/authenticated-live-adapter \
  --manifest-sha f2d250c9c4536c278e82c660a3dc008266a0dccf1838192cef37ac86bfdf845b \
  --audit-publication pub_5a1ca681febf4dbc957ee56a097b6379
```

No `--apply`. No clock/DB/key override. No raw SQL. No fallback script.

### 2. Branch on the typed plan result

| Fresh decision | Lawful next act | Forbidden |
| --- | --- | --- |
| `PLAN_ONLY` and `plan.phase=CLAIM` and tokens still unexpired | apply with **that new** `planDigest` (step 3) | reuse `5c27f9b1…` |
| `PLAN_ONLY` and `plan.phase=REOFFER` | apply that new REOFFER digest, then step 4 accept | treat it as CLAIM |
| `REOFFERED_EXPLICIT_G0_ACCEPTANCE_REQUIRED` | step 4 accept, then re-plan CLAIM | auto-accept inside the adapter |
| `REPLACEMENT_EXPIRED_NO_SECOND_REOFFER` | **STOP.** Owner must sign a new package | second REOFFER on this package |
| `COMPARE_AND_SWAP_PLAN_CHANGED` | discard the stale digest; keep the fresh plan | retry the old digest |
| `APPLY_NOT_AUTHORIZED` | the handle was not opened with `--apply`; re-run the matching apply command only if step 2 produced a current PLAN_ONLY | invent allowApply |
| `CURRENT_G0_APPLY_CUSTODY_REQUIRED` or `AUTHENTICATED_G0_SESSION_ANCESTRY_REQUIRED` or `G0_NOT_CURRENT` | Owner unlock / reattest / re-custody the apply task | A0 grant, tty-inject |
| `ALREADY_CLAIMED_EXACT_ACCEPTED_BATCH_VERIFIED_NOT_ADMISSION` or `ALREADY_RECONCILED_NOT_ADMISSION` | skip apply; go to step 5 only if original-task custody is still current | call it GREEN |
| `TASK_STATE_RECONCILED_CLAIMED_NOT_ADMISSION` | step 5 | START engines/providers |
| output failure after a commit | reconcile durable consumption/event evidence first | replay `--apply` |

If the last receipts are still true (seq 7700, one consumed REOFFER, replacement expired), the expected typed miss is `REPLACEMENT_EXPIRED_NO_SECOND_REOFFER`. That is a prediction from receipts plus `reconcile.mjs`, not a live claim.

### 3. APPLY only after a current PLAN_ONLY digest

```text
node WORKFLOWS/agng3z-accepted-custody-state-reconciliation-scope-corrected-20261006/authenticated-live-adapter \
  --manifest-sha f2d250c9c4536c278e82c660a3dc008266a0dccf1838192cef37ac86bfdf845b \
  --audit-publication pub_5a1ca681febf4dbc957ee56a097b6379 \
  --apply --expected-plan <fresh-planDigest>
```

`--apply` is `allowApply`. It does not override expiry, fences, or a consumed REOFFER.

### 4. Explicit G0 ACCEPT (only if tokens are OFFERED)

Adapter recovery/reoffer never auto-accepts. From the same G0 MCP session (`WORKFLOWS/aen-triad-mcp-workflow/src/mcp-server.js`):

```text
aen_accept_custody
  token_ids: <exact 55 OFFERED ids from the fresh REOFFER receipt>
  acceptance_subject: <immutable subject G0 binds to that offer>
```

Do not use Face Gate4 tty-inject as ACCEPT. After ACCEPT, return to step 1 and expect `PLAN_ONLY` phase `CLAIM` only if those tokens are still unexpired.

### 5. START original task + fresh M06 (only after CLAIMED)

When the original task is `CLAIMED` with current ACCEPTED custody:

```text
aen_task_signal
  task_id: task_f969eb25fa314db8b5adb95bf944313b
  signal: START
```

Then G0 takes a **new** M06 / resource / prestart measurement. The 14:39 reading is not M06.

`TASK_STATE_RECONCILED_CLAIMED_NOT_ADMISSION` is not admission. START is not engine/provider start. Fresh M06 is not GENERATES.

### 6. GENERATES ceiling (later, separately admitted)

GENERATES means lawful repair → CLAIM → fresh M06 admit → then C0 admitted corpus generate.
This package and this plan authorize none of those later acts.

## Helper C0 may run (receipts only)

```text
node docs/operations/continuity/agng3z-c0-drive-g0-after-expiry-20261006/receipt-planner.mjs
```

The helper reads create-once G0 receipts and sidecars. It does not open the live ledger, does not exec the adapter, and does not print PASS/GREEN/LIVE/admitted.

Offline check:

```text
node docs/operations/continuity/agng3z-c0-drive-g0-after-expiry-20261006/receipt-planner.test.mjs
```

## Authority this plan does not grant

- no second REOFFER on `req_8162075b96eb4150a4db23a091239383`
- no apply of `5c27f9b112818c51dd12a454916d8b3c1b58fd5e046ed264c2723c20466f9ab0` after `2026-10-06T20:12:40.387Z`
- no A0-to-G0 custody transfer
- no Path-1 / Cosmos / Netlify / Graphify rebuild
- no product green, live, or generation claim
