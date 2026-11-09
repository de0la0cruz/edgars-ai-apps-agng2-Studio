# Accepted-custody state reconciliation — offline candidate, NOT APPLY-READY

This immutable candidate implements only the new signed repair contract from request req_b4e390c2a7494f3bb1093a6fc0aafa64 (digest a12182ac0891658faf91e373408612a4392695af96e139a93655c7c09bb6488a), workflow wf_91d5aa397a78415f9961708388f5e927. C0 implementation task task_30da19b970524157a9687468e3d194cd.

## Discovered application blocker (do not dispatch an audit as if this were ready)

SIGNED_G0_APPLY_READ_SCOPE_CONFLICTS_WITH_ORIGINAL_M06_WRITE_CUSTODY

The signed G0 apply task requests READ on .agng/state/g0/s26/agng3z-bridge-identity-successor-20261005 while the original M06 task holds WRITE there. Exact evidence is in apply-scopes.json and baseline.json. The real resourcesOverlap/modesConflict functions find one intersection. G0 claimTask checks conflicts across tasks regardless of equal holder or token expiry. Expiry alone therefore does not clear this conflict. C0 caused this packaging overlap and has not bypassed it.

Required correction is a signed scope-narrowed successor that omits this one READ scope from the repair task. The original task retains its own WRITE custody and is the sole task that may later write its M06 result there. Do not edit an approved task's scopes, infer authorization from this README, revoke the original batch ad hoc, replay old recovery, or start this candidate. A candidate bound to the corrected task/request/manifest must precede the sole independent changed-contract A0 audit. Do not duplicate a closed predecessor audit.

## Implemented boundary

- No module-level database opening. C0/A0 fixture handles cannot be made into live handles.
- The live factory requires canonical G0 process ancestry, same UID, exact workspace/pane/bridge, pinned public key, manifest and predecessor hashes, signed package, separately signed apply custody allocation, running apply task and its scopes/custody, one A0 audit and C0/G0 exact transport quorum.
- Exact initial 55 ACCEPTED plus 55 REVOKED history, offer/acceptance/anchor ancestry, no prior execution/publication, and unchanged target scopes.
- Plan first. BEGIN IMMEDIATE apply with expected canonical plan digest binds ledger head, task updated-at, batch, scopes, fences, audit and authority.
- Current full batch: change CUSTODY_OFFERED to CLAIMED, with no token edits.
- Wholly expired exact batch: one same-scope, higher-fenced, two-hour OFFERED replacement under this NEW approval. Explicit G0 accept is a separate protocol act. Then a separate state-only reconciliation. No second replacement and no automatic acceptance.
- Atomic rollback for injected faults; append-only phase consumption and ledger proof; output-after-commit recovery returns original evidence and never repeats an effect.
- This is not an engine launcher, provider call, M06 issuer, runtime selection, or product completion.

## Offline verification

Run with Node24: node WORKFLOWS/agng3z-accepted-custody-state-reconciliation-20261006/offline-fixture-test-runner

Designated A0 output mode (only after appropriate audit custody): add --a0-audit-output.

The runner uses macOS sandbox-exec plus Node permissions: no network, no writes outside exact fixture output, no live database or private-key access; no unsandboxed fallback. Fixtures use a public deterministic TEST key only. Thirty-six predecessor pins and all candidate code hashes are checked before/after. No source archive is altered.

Tests cover transaction rollback, signed authority/audit/custody negatives, wrong pane/root/epoch, malformed evidence, historical drift, conflicts, exact acceptance, expiry/reoffer/explicit acceptance, stale plans, output loss, replay and SQLite contention. Fixture success is not a live audit PASS.

## Later G0 protocol (not authorized by this document)

After corrected-scope successor, true A0 audit, quorum, current G0, signed LOCAL_HIGH custody allocation and accepted task scopes: run read-only plan, inspect it, apply exact digest. Reconcile durable consumption before retrying any output failure. If replacement offered, accept it once through G0 AEN; replan; correct state only if still required. START original task only through normal protocol when lawful. Take fresh engine/resource measurements and issue exact M06 only if all gates hold. Never use the 14:39 reading as current.

Known trust limit: same-UID process provenance is not a hostile-local-user security boundary. No private-key access, process memory, bridge restart, active service patch, or shared-source write is performed.

Path-1/Cosmos/Netlify/P2 RFI/Graphify rebuild remain HOLD. STOP_THIS_AUDIT_BOUND_RUNTIME_SELECTION_NOT_DEFINED remains byte-intact. productGreen=false; productLive=false; generationComplete=false; liveApplied=false.
