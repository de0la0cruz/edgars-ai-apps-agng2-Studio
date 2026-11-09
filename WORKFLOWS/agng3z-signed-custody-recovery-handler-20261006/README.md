# AGNG3z signed custody recovery — offline candidate

This is the C0 implementation for approved workflow `wf_3049dc21eced4395adb11f8e6e493180`,
task `task_383ce074734747fcb6302536b13dbab1`. It is not an installed MCP handler,
an admission, or permission to start an engine. A0 is the designated independent auditor.

## Cause and exact boundary

The live G0 M06 task `task_f969eb25fa314db8b5adb95bf944313b` retained 55 expired
ACCEPTED tokens. Owner approved recovery request `req_5885783a03b242f48b457b3da03281d6`
under `auth_d50d8de33bf54da2bada2247ee0252f3`. The existing `ownerDecide` stores this
approval but applies automatic side effects only for WORK_PACKAGE and EXTERNAL_ACTION.
It does not recover custody. The old `custody-recovery-once.mjs` targets a different
task and OFFERED tokens. Neither that script nor any production file was changed/run.

Approved repair scope: new candidate and fixture tests only, followed by one independent
changed-contract audit. Existing recovery-effect approval is preserved, not requested again.

## Run tests

From the repository root, using Node 24:

    node WORKFLOWS/agng3z-signed-custody-recovery-handler-20261006/offline-fixture-test-runner.mjs

A0 runs the same command with `--a0-audit-output`, directing transient fixture
SQLite files into its approved audit output, not this read-only candidate. Default
output is C0's approved receipt directory. These are the only two allowed output
roots; neither a database path nor an arbitrary directory can be supplied. The
fixture child may read/write only the selected `.fixture-ledgers` subtree.

The runner verifies 11 predecessor/document pins before and after, invokes macOS
sandbox-exec plus Node permissions, and fails if the OS sandbox is unavailable.
No unsandboxed fallback exists. The tests run in-process inside that child (no Node
test-worker subprocess). Network is denied. File writes are limited to newly created
fixture directories, removed by the fixture's close operation. Tests may read only
the candidate and AEN source tree under /Users; file metadata may be inspected.
The live Owner key and continuity DB data are inaccessible in the final sandbox.
SQLite does not honor all Node filesystem permissions on this host; the OS sandbox
is therefore mandatory, not optional defense in depth. The initial failed isolation
probe opened the live DB read-only, without queries or writes; that failure is recorded
in the execution receipt, not concealed as a passing test. All final suite runs are sandboxed.

The deterministic test signing seed is public fixture material, not the Owner key.
No fixture constructor invokes Ledger's default-path constructor, OwnerSigner.ensure,
OwnerSigner.seal, MeshService as OWNER, or membrane.py. Static OwnerSigner.verify and
pinned Ledger SQL/hash-chain methods are reused. Fixture handles are privately branded
and bound to frozen ledger instances; there is no production-path parameter.

## Recovery semantics under test

1. Verify canonical request/auth bytes and SHA-256, Owner signature with the trusted
   public key, approval event, exact request/subject/scope/holder and time bindings.
2. Verify authenticated G0 concrete endpoint, current attestation, epoch and fence.
   In fixtures these are explicit test inputs; a future live adapter must derive
   them from its own authenticated bridge and trusted clock, never caller text.
3. Use the request's `rca.expiredTokenIds` and signed `observedLedgerHead` anchor.
   Require exactly 55 distinct tokens, same task/G0/scopes/epoch and expired ACCEPTED
   state. Match each to its offer and acceptance before that anchor. Task scopes alone
   cannot legitimize changed resources. Token/event timestamps may differ by up to
   10 seconds because the original service stamps rows before appendEvent; token
   expiry, resource, mode, fence and acceptance subject must still match history.
4. Require CLAIMED, no hold, eligible workflow/wave/lane, no heartbeat/result or
   task-start/unknown effect evidence. Any ambiguity requires reconciliation.
   Conflicting OFFERED/ACCEPTED/STALE tokens block even when expired; recovery does
   not evict foreign custody. Check global fence counter against existing fences.
5. Default is plan-only. A fixture application must supply the exact plan digest.
   BEGIN IMMEDIATE serializes writers; state and digests are rechecked inside it.
   Revoke old tokens as history, allocate fresh fences and bounded TTL <=7200s,
   offer identical scopes only to G0, update task to CUSTODY_OFFERED, append recovery
   and offer events, and insert immutable one-use authorization evidence atomically.
   No auto-accept, extension of old tokens, or task/engine execution occurs.
6. Same-authority replay returns original event/result evidence. A second authority
   for the same request does not duplicate it. Crash injection rolls back token,
   task, fence, event and consumption changes. Real second-connection writer-lock
   contention plus interleaved plans test concurrency; no multi-process stress claim.

## Separately admitted live path (not implemented or authorized here)

Typed remaining boundary: `AUTHENTICATED_LIVE_RECOVERY_APPLY_ADAPTER_NOT_ADMITTED`.
After A0's exact candidate audit, G0 reads back the frozen bytes. The next work package
must designate an authenticated G0 recovery adapter and its exact source digest,
consumption-table migration, Owner public-key pin, live DB identity/epoch/endpoint,
trusted clock and TTL configuration. It must preserve the signed recovery request's
exact token IDs and original effect ceiling. No direct SQL shell or OWNER impersonation
is a substitute. Installing/changing an MCP runtime or applying that migration needs
its own scoped authorization and changed-adapter audit; this candidate does not do it.

Only that later admitted adapter may plan and apply on the live ledger. G0 must then
explicitly accept the newly OFFERED tokens and remeasure fresh M06/resource/prestart
predicates. A successful recovery does not constitute a successful admission.
The old observation task `task_f87efad6500f41a49205021d0cbc17cb` stays superseded.

## Completion boundaries

Local tests are implementation evidence, not independent audit PASS. No production
token was changed; no engine/provider started. Path-1/Cosmos/Netlify/P2 RFI/Graphify
rebuild remain HOLD. `STOP_THIS_AUDIT_BOUND_RUNTIME_SELECTION_NOT_DEFINED` remains
unchanged. No product PASS, GREEN, LIVE, admission or integration is claimed.

Next: `A0_DESIGNATED_INDEPENDENT_SIGNED_CUSTODY_RECOVERY_HANDLER_AUDIT`.
After scoped audit PASS only:
`G0_READBACK_AUDITED_RECOVERY_CANDIDATE_THEN_OWNER_ADMIT_EXACT_APPLY_IF_IMPLEMENTABLE`.
