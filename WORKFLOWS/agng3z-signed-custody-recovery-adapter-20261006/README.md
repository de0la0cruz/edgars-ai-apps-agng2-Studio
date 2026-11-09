# AGNG3z signed custody recovery — immutable live-adapter successor

Scope: the approved `wf_df3a6bc6c76c450594b8f3370edd47e5`. C0 implementation is
not audit PASS, admission, integration, generation, GREEN or LIVE. No engine or
provider is started. Path-1 and the runtime-selection STOP remain unchanged.

This directory supersedes only the missing live adapter around the frozen
offline recovery handler. It does not edit that handler or the existing AEN
service, migrate/bootstrap the protocol, create an Owner key, accept custody,
START the recovered task, or issue M06. The effect ceiling is exactly the old
G0 task, exactly 55 expired ACCEPTED tokens, revoked as preserved history and
replaced by 55 higher-fence OFFERED tokens with identical resource/mode scopes.

## Authority chain

1. Signed recovery request `req_5885783a03b242f48b457b3da03281d6`, authorization
   `auth_d50d8de33bf54da2bada2247ee0252f3`: original task
   `task_f969eb25fa314db8b5adb95bf944313b` only. SHA pins are in `policy.mjs`.
2. Signed adapter-scope request `req_8e207450cbf34a3b89fd4b5261f1daa4` is not,
   by itself, permission to apply. Executable work package
   `req_976f9fb40bed4243b71fbed8ee96b93b` supplies the four-role task sequence.
3. C0 implementation task `task_d082ece3b73a46d486544e7baf062ab5` → one A0
   changed-contract audit `task_6cc501fea7404dd28de39e29a2fe38df` → G0 apply
   `task_1cda47c5a0954a359399851e6d4d1620` → G0 fresh M06 task
   `task_465d8f0097bb4fd2bf1e5b3243bf2c67`.
4. The prior A0 offline audit is lineage only, not approval of these new bytes.
   A0's new audit must bind this manifest and its exact receipt; C0+G0 transport
   verification must close that publication's quorum. Transport is not semantics.

## Changed-contract controls

- Live time comes from captured system `Date.now`, after the SQLite transaction
  lock. No CLI/handle clock, TTL, root, DB, key, target, or fault override. A clock
  reversal or transaction duration of 5 seconds or more rolls back. Fixture clocks
  remain deterministic; fixture handles cannot acquire the live apply capability.
- Native SQLite uses explicit `busy_timeout=5000`. Plan opens read-only and uses
  a read transaction; it does not install schema. Apply uses BEGIN IMMEDIATE and
  installs only the append-only recovery consumption table/triggers inside the
  same guarded transaction. A busy lock yields a typed miss without retry.
- Signed canonical request bytes, SHA-256, Ed25519 signature, exact approval event,
  current epoch/G0 attestation, current apply-task custody and scope history, exact
  A0 changed-contract audit, two exact transport receipts, and source pins are
  checked before effects. Original token history and task/scopes are checked too.
- Compare-and-swap binds plan, ledger head, tokens, task update, scopes and fences.
  Both recovery and OFFERED events are hash chained. One authorization/request
  consumption yields original evidence on replay, not another replacement batch.
- Errors are typed and redacted; malformed JSON/resource names fail closed.
  Unexpected output failure after commit requires reconciliation of the durable
  consumption/event evidence, never an inferred permission to replay.
- No private Owner key is read; only the pinned existing public key is used.

## Local identity trust boundary

The live factory derives process ancestry, demands the current process descend
from the G0 `grok` session on the canonical Mini pane, and demands exactly one
same-session sibling AEN G0 bridge with the same workspace/pane. It rejects child
identity, wrong DB/endpoint overrides, foreign uid, C0/A0 or borrowed G0 bridges.
It remeasures inside the transaction and requires the ledger's matching current
G0 endpoint. It never accepts an arbitrary `--root G0` as authentication.

This is the repository's existing trusted-effective-uid local boundary, **not**
cryptographic isolation from a malicious process already running as that same
Owner. Process environment strings are inspected in memory; only whitelisted
identity fields are retained, and raw environments are never logged. Source/DB
path checks do not claim descriptor-safe resistance to hostile same-uid races.

## Offline verification only (C0 / designated A0)

Run `node offline-fixture-test-runner` (A0 adds `--a0-audit-output`). This requires
macOS sandbox-exec plus Node permissions, uses newly allocated fixture databases,
denies network and live database/private-key native opens, and has no unsandboxed
fallback. Source hashes and output root are printed on each run. All 26 frozen
predecessor pins are checked before/after. Fixtures exercise the inherited recovery
transaction and new pure guards; source assertions on trusted clock wiring are
identified as structural checks, not a production recovery execution.

No `pnpm test:all` or engine smoke test is implied; this is a bounded adapter suite.
The earlier predecessor's disclosed failed isolation probe remains preserved in
its development history. This successor uses the corrected OS sandbox from its
first run and does not repeat that live database open.

## A0 return contract (one changed-contract semantic audit)

Create one JSON receipt + `.sha256` under the admitted A0 adapter audit directory.
If (and only if) the changed contract passes, the adapter's expected schema is:

```json
{
  "decision": "PASS_CHANGED_LIVE_RECOVERY_ADAPTER_CONTRACT",
  "manifestSha256": "<exact MANIFEST.v1.json SHA-256>",
  "taskId": "task_6cc501fea7404dd28de39e29a2fe38df",
  "workflowId": "wf_df3a6bc6c76c450594b8f3370edd47e5",
  "auditorRoot": "A0",
  "blockingMissList": [],
  "liveApplied": false,
  "productGreen": false,
  "productLive": false,
  "path1Hold": true
}
```

Evidence/findings/tests may add fields. Publish TASK_RESULT with an `adapterAudit`
object containing `decision`, `manifestSha256`, `receiptPath` (absolute), and
`receiptSha256`. An exact typed miss is equally lawful; do not emit the PASS
decision to make the adapter run. The receipt proves only this changed contract.

## G0 later, only after its task is READY and custody accepted/STARTED

From its own canonical G0 session, first plan (no caller clock):

```text
node authenticated-live-adapter --manifest-sha <full-sha> --audit-publication <pub-id>
```

Read the create-once PLAN_ONLY receipt and its exact `planDigest`. Then separately:

```text
node authenticated-live-adapter --manifest-sha <same-full-sha> --audit-publication <same-pub-id> --apply --expected-plan <planDigest>
```

No fallback script or raw SQL. A stale plan/identity/custody/audit produces a typed
miss; do not blindly retry or relabel that as recovery. A real receipt must report
`RECOVERED_OFFERED_NOT_ADMITTED` (or reconciled `ALREADY_CONSUMED`). G0 then explicitly
accepts the offered replacement scopes in the original task under the next admitted
wave and performs a fresh M06/prestart. **Recovery is not admission PASS.** Do not
start any superseded C0 observation or engines/providers from this adapter.
