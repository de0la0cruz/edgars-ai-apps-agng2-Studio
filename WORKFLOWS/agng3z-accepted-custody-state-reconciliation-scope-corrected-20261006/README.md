# Scope-corrected accepted-custody reconciliation — offline candidate

Owner-approved workflow wf_2e325d37fc104e2f84f38935589b9519, request req_8162075b96eb4150a4db23a091239383, package digest 83343448dd079f5e919c792694915974e1532274cc31c1c6664c672c7e0a2c78, approved seq7663. C0 task task_ec3d76ce4f3c4693b643de7e8d492131 started seq7675 after accepted custody seq7674.

## Exact correction and preservation

The predecessor manifest 3eb2b2eb7e538d3cc024f474f846a58a504087b23b399bb5084360e526834aa6 remains byte-intact and is not apply-ready. Its G0 repair READ scope overlapped the original M06 task WRITE scope. This new, separately signed repair task omits that one READ scope. The original task retains its own WRITE scope; no scope, token, service source, database, or approved predecessor is edited.

The successor rebinds only its module/output homes, task/request/workflow identities, and package digest. It preserves the reconciliation and authority checks. The corrected test reproduces the predecessor conflict and confirms zero intersections between the new G0 apply scopes and the original token scopes. baseline.json is JSON-identical to the predecessor (one trailing newline difference); the predecessor baseline remains pinned with its original digest. Sixty predecessor hashes are checked before and after every fixture run.

## Implemented safeguards

- No module-level database open, and no live database or Owner private key access from C0/A0 fixtures.
- Canonical G0 process/bridge/pane and current epoch/root; exact public-key signature, signed work package, separately signed apply custody allocation, accepted running-task custody.
- One designated A0 changed-contract audit of this exact manifest with completed C0/G0 transport quorum. Fixture success is not an audit.
- Exact original 55 ACCEPTED plus 55 REVOKED history and offer/acceptance/anchor ancestry; unchanged scopes; no prior START or result.
- Read-only plan first. Transactional compare-and-swap binds the exact plan/head/task/batch/fences. Current accepted batch permits state-only CUSTODY_OFFERED to CLAIMED, without token edits.
- The original batch expired at 2026-10-06T16:20:48.978Z. Only if that exact complete batch is still present and wholly expired, the new signed package permits one same-scope, higher-fenced, two-hour OFFERED replacement. No automatic acceptance, expiry extension, second replacement, or START. G0 explicit acceptance is a separate step, followed by another guarded plan and state-only reconciliation if required.
- Append-only per-phase consumption and ledger proof, rollback on injected faults, and recovery of original committed evidence after output failure. Never replay the consumed prior recovery authorization.
- Same-UID provenance is not a hostile-local-user security boundary. No bridge restart, process-memory access, live-service patch or shared-source write.

## Offline verification

Run: node WORKFLOWS/agng3z-accepted-custody-state-reconciliation-scope-corrected-20261006/offline-fixture-test-runner

Only the designated A0 audit task may use --a0-audit-output after its own custody acceptance. macOS sandbox-exec and Node permissions deny network, live DB/private-key access and writes outside exact fixture outputs; no unsandboxed fallback. Synthetic fixtures use a deterministic public TEST signing key only.

Three runs each passed 94 tests, with zero failures/skips and 60 unchanged predecessor pins. Evidence is in evidence/offline-tests.run1.txt through run3.txt. Tests include authority, custody, audit, scope and identity rejection, expiry/reoffer/explicit acceptance, stale plan, rollback, SQLite contention, lost output and duplicate suppression. These are offline fixture results, not runtime admission or product PASS.

## Next exact and receiving contract

A0 task task_304e0969287840a9a3f5066cff20ed68 performs the sole independent changed-contract audit after C0 result quorum. Preserve exact blockers if any. For a genuine scoped pass, publish adapterAudit with decision PASS_ACCEPTED_CUSTODY_STATE_RECONCILIATION_CONTRACT, manifestSha256, receiptPath and receiptSha256. The sidecar-bound receipt must name taskId/workflowId/auditorRoot A0, blockingMissList [], liveApplied false, productGreen false, productLive false, path1Hold true. Do not shape a failure into that terminal.

Only after that audit, quorum and its own signed custody allocation may G0 task task_05731c2e82a5427986301e27249afdcf run the authenticated live adapter from its own lane. Plan before apply; --manifest-sha and --audit-publication are required; --apply additionally requires the exact --expected-plan digest. If the live state changed, return the typed miss rather than rewriting it. Reconcile durable consumption before repeating an attempt after output failure.

Then G0 may normally START the original M06 task task_f969eb25fa314db8b5adb95bf944313b only when its own repaired custody and protocol state allow, and take fresh measurements. The old resource reading is not M06. This package does not authorize an engine/provider start or generate corpus output.

G0 now coordinates progression under the Owner's 2026-10-06 direct instruction; no role transfers custody from that instruction. Path-1, Cosmos, Netlify, P2 RFI and Graphify rebuild remain HOLD. STOP_THIS_AUDIT_BOUND_RUNTIME_SELECTION_NOT_DEFINED remains unchanged. liveApplied=false, passClaimed=false, admitted=false, integrated=false, productGreen=false, productLive=false, generationComplete=false.
