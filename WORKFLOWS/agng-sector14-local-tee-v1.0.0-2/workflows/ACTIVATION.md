# Sector 14 activation workflow

This workflow is the critical path from verified package to live
constitutional successor. It is resumable by immutable task/receipt IDs. A
conflicting existing artifact is a blocker; never overwrite it.

## Gate 0 — Freeze scope

- Confirm this is Sector 14 activation, not a redesign of AEN, Sector 12.5,
  Sector 13, Agentastic, Docker Desktop, or the source corpus.
- Pin the package archive/manifest and record the predecessor AEN event head,
  epoch, fence, status, and live root endpoint subjects.
- Create an Owner request for the exact work package. No effectful wave begins
  before approval and custody acceptance.
- Open a host-private append-only phase/failure journal under the bound Sector
  14 state root. Every gate start, terminal, blocker, retry, and receipt digest
  gets a new entry; the journal is resumability evidence, never a substitute
  for G0/AEN custody.

Terminal: `SECTOR14_PACKAGE_VERIFIED_NOT_BOUND` or typed blocker.

## Gate 1 — Independent discovery

C0 and A0 separately collect the physical-host, AEN, Docker, toolchain, and
chain facts required by `config/host-binding.template.json`. G0 opens an
append-only activation work record; it does not pre-create a final live record.
Compare evidence digests rather than prose summaries.

Pass only if both fact sets resolve the same intended Mini and current AEN
lineage. Unknown Full Security/SIP/FileVault/KEXT posture, remote Docker daemon,
or ambiguous chain binding blocks.

## Gate 2 — Reproducible staged build

C0 validates all package tests, builds the native binaries, renders but does
not load launchd plists, and builds the verifier image from the local pinned
context. Record exact bytes, toolchain, code requirement, and image digest.
It also renders the unbound runtime template into a candidate mapping of the
exact host binding to the CLI/adapters; the shadow candidate remains
live-effect-inactive and staging-only until cutover.

A0 independently verifies:

- package and build-input digests;
- production has no mock key or injected clock;
- signing is domain/schema restricted;
- Docker precheck/postcheck separation and hardening;
- deterministic host-binding-to-runtime mapping and both distinct measured
  coordinator/watchdog adapter modules;
- both adapters are self-contained single-file ESM loaded from their exact
  bytes by the pinned reviewed loader; local/file/network imports and dynamic import are
  absent, so no separate dependency-closure digest exists; this is a static
  reviewed-byte lint/drift gate, not a JavaScript sandbox or RCE boundary;
- the exact Node runtime path, executable digest, and macOS code-requirement
  digest are bound with both adapter byte digests;
- the prepared enforced adapters are regular nonsymlink files owned by UID 0
  (`root:wheel` on macOS), have no group/world write bit, and are readable but
  not mutable by the user LaunchAgent; applying this custody is an explicit
  local-admin Owner step and is never silently escalated by an agent;
- no container network/socket/secret/project mount;
- no source/canon/registry/generation write;
- legacy endpoint changes are staged behind a cutover fence.

## Gate 3 — Owner key enrollment and host bind

In one attended ceremony, create or resolve the persistent SEP P-256 key,
export only its public key, and verify one shadow canary using the exact hourly
attestation protocol/purpose. The signer has no generic enrollment-signature
domain.
Materialize the exact host binding. Never generate a replacement because a
lookup, access, or verification failed.

C0 validates runtime reachability, A0 audits identity and signature, G0 writes
the binding candidate, and the Owner signs the exact binding digest.

The packaged policy remains `CONSTITUTIONAL_POLICY_CANDIDATE_NOT_ACTIVE`.
Materialize a separate host-specific adopted-policy copy outside the package;
its only change is `policy_status=CONSTITUTIONAL_POLICY_ADOPTED_ACTIVE`.
The measured adopted-policy validator must prove the candidate digest, active
derivative digest, and canonical equality of every other field; its absence or
any other change blocks. Owner and all three Mini roots admit the exact active
digest. Do not put a binding's own digest inside its canonical bytes. The
external activation/AEN record owns that digest.

Terminal: `SECTOR14_HOST_AND_SEP_BOUND` or typed blocker.

## Gate 4 — Shadow protocol

Keep legacy freshness authoritative while exercising:

1. one shared slot/evidence manifest and three root-specific continuity inputs;
2. for each A0/C0/G0 record, Docker PRECHECK over its unsigned request and the
   shared evidence;
3. for each root, a signed request containing the PRECHECK receipt digest and
   `PRECHECK_GREEN|PRECHECK_DEGRADED|PRECHECK_RED`;
4. three distinct SEP-signed root envelopes;
5. Docker POSTCHECK over each final envelope/signature;
6. candidate AEN admission using both verifier receipts for every root; and
7. formation/redaction of the three-root aggregate without broadcast.

Run negative, replay, drift, missed-deadline, sleep, restart, reboot/first
unlock, Docker-loss, local-rollback, and chain-finality simulations. Every
negative must fail with its expected typed state.

Load the measured coordinator and watchdog against the staging-only shadow
runtime and observe at least one real 3,600-second cadence interval. Neither
job may append to canonical AEN or publish. This real shadow interval, plus the
launchd canaries, must be green before the enforcement-admission proof can be
formed.

The activation canary must also run both jobs as the actual user LaunchAgent
identity and prove that identity can read both adapter files but cannot modify,
replace, rename over, or change the mode of either file.

Inject one clean/null coordinator exit and prove unconditional
`KeepAlive=true` relaunches it only after the 300-second throttle while emitting
typed failure evidence. Then deliberately `bootout` the exact label and prove
it remains stopped until the reviewed matching `bootstrap`; supervision must
not defeat attended maintenance.

Run at least two sequential normal shadow slots while advancing only the
staging projection of current AEN/chain values. For each, require
`loadCurrentSlotDirective()` to return the exact schedule directive and
`DURABLE_SLOT_DIRECTIVE_ADMITTED_CURRENT` lineage receipt, then require
`bindPendingDirectiveForExecution({directiveDigest})` to return the signed
`SLOT_EXECUTION_BINDING_AUTHENTICATED_CURRENT` due-time view plus its full
`provenance_evidence`. Prove every ancestry/anchor-or-validated-finality
artifact joins its signed digest, host binding ID, measured finality-adapter
executable/configuration, and verification key. Prove same-boot
pre-call ≤ signed ≤ post-call ordering, inclusive 120-second coordinator
freshness, exact `SLOT_START/DURABLE_SLOT_DIRECTIVE` authorization, and both
receipt digests in the plan/slot/commit guard. These are candidate G0-admission
semantics, not canonical AEN appends or claims that chain state advanced
because of the shadow run. Both must retain the exact same
`runtime_binding_digest`; only the signed due-time values may advance. Then
simulate a reboot transition and prove the later boot anchor is accepted by the
shadow admission model without rewriting the runtime binding.

The same shadow canary must expose the complete
`slot_start_authorization_status_receipt`, not only its digest, and prove its
exact `SLOT_START/DURABLE_SLOT_DIRECTIVE` joins and 300-second same-boot lease.
It must also exercise typed `ROOT_GAP` predecessor continuity and the distinct
nonpublic `STALE_EXECUTION_BINDING_RED_GAP_DURABLY_CLOSED` admission/CAS after a
successor directive has been admitted. No late SEP signature or public
commitment is permitted during that recovery.

Canary both strict finality-provenance variants. Bootstrap must use
`ADOPTED_ANCHOR_BOOTSTRAP`, prove no eligible Sector 14 validated finality
exists, and preserve the exact adopted height/hash. Once an eligible finality
is staged, require `SECTOR14_VALIDATED_FINALITY` with the exact aggregate,
finalized-aggregate, projection, full Sector 12.5 receipt, signed-validation,
and validation-admission digests. Prove anchor fallback is then permanently
forbidden, a malformed newer finality blocks rather than being skipped, and a
substituted admission/execution receipt or stale canonical selection cannot
consume the directive or advance its successor.

Terminals: `SECTOR14_SHADOW_ATTESTATION_GREEN` and
`SECTOR14_SCHEDULED_INTERVAL_GREEN` only when all pass.

## Gate 5 — Adopt standing authorization

The Owner adopts the exact policy and only
`AEN_ATTESTATION_COMMITMENT_V1`. C0, A0, and G0 sign their distinct adoption
receipts. The authorization must bind field/redaction schema, resource limits,
message type/chain/signer partition/account, fee/gas/expiry, RPC/query/finality,
and Sector 12.5 one-shot Air broadcast constraints.

Under that attended adoption, G0 applies the migration only into its `STAGED`
mode; legacy freshness remains authoritative and no canonical Sector 14 slot
may yet be appended. A0 independently executes the SQL authorization,
immutability, rollback, and negative-trigger tests against those exact staged
bytes. The resulting schema-adoption receipt digest is an input to the
enforcement proof.

Before ENFORCED cutover, A0 must prove the live AEN schema supplies SQL-level
gates that join the CURRENT host binding to an unexpired, unrevoked Owner
authorization for that exact type and exact policy/binding/schema digests.
Adopted policy, binding, authorization, and public-projection bytes are
immutable; a change creates a successor record. A foreign key to an arbitrary
authorization row, mutable CURRENT binding fields, or an application-only
check is a hard activation blocker.

No generic signer, arbitrary payload, future version, or new message type is
covered.

G0 then records and authenticates the exact pre-live object
`AGNG-SECTOR14-ENFORCEMENT-ADMISSION-PROOF/1.0.0`. It must bind the adopted
policy, stable host binding, rendered `SECTOR14_ENFORCED` runtime/writer,
enrolled SEP key, A0/C0/G0 adoption receipts, Owner activation authorization,
standing-publication authorization, exact canary receipt set,
schema-adoption receipt, and every pre-live gate. The two Owner grants use the
distinct exact scopes `SECTOR14_LOCAL_TEE_ACTIVATION` and
`AEN_ATTESTATION_COMMITMENT_V1`; both must be current, unexpired, and
unrevoked.
Each grant has an explicit finite, non-null UTC expiry. The G0 adapter reloads
a fresh authorization-status receipt before each enforced slot and again at
commit. Expiry, revocation, stale AEN-head binding, request mismatch, or an
invalid/ambiguous status produces the corresponding typed authorization error,
withholds all new effects and final activation, and computes red; there is no
automatic renewal or fallback to legacy freshness.
Its only successful state is:

```text
ENFORCED_EFFECT_AUTHORIZED_NOT_YET_GREEN
```

This proof authorizes the narrow G0 AEN-append effect needed to run the live
canary. It cannot contain or claim the not-yet-existing first live slot or
current-slot chain finality, and it is not the final activation record.

## Gate 6 — Recoverable two-phase cutover

SQLite cannot atomically commit filesystem bytes, a `launchd` process switch,
and database rows. Sector 14 therefore uses an explicit recoverable boundary:

Immediately after opening every production Sector 14 SQLite connection, while
no transaction or savepoint is active and before preparing statements, set and
read back `PRAGMA foreign_keys=ON` and `PRAGMA recursive_triggers=ON` as integer
`1`, `PRAGMA journal_mode=WAL` as string `wal`,
`PRAGMA synchronous=FULL` as integer `2`, and
`PRAGMA busy_timeout=5000` as integer `5000`. Exact adapter metadata is
`journalMode:'wal'`, `synchronous:'FULL'`, `synchronousValue:2`,
`busyTimeoutMs:5000`, and `verifiedEveryTransaction:true` in addition to both
boolean guards. Repeat on every new connection and before every constitutional
transaction. Any mismatch is `SQLITE_CONNECTION_BOOTSTRAP_GUARD_FAILED`. A
missing or changed pragma is an activation blocker. Never use
`INSERT OR REPLACE`, `REPLACE`, or `ON CONFLICT ... DO UPDATE` on an
append-only Sector 14 table: such forms can bypass the intended append-only
lifecycle through delete/replace or mutation behavior. The activation
canary must attempt a controlled forbidden mutation and prove that the exact
connection settings and triggers reject it without changing admitted bytes.
Canary the independent `BEFORE INSERT` collision guards for constitutional
primary and natural identities: on a disposable clone, a duplicate insert must
fail even when that test connection disables both pragmas. Never disable either
pragma on a production connection.

1. **PREPARE.** Before stopping any job, render and freeze the exact
   `SECTOR14_ENFORCED` runtime, both plists, both UID-0-owned adapters, the
   adopted policy/host binding, exact Node/runtime bytes, and the production
   freshness evaluator. Validate every digest, materialize the canonical
   `agng.sector14.cutover-preparation.v1` object, run
   `validateCutoverPreparation()`, compute
   `deriveCutoverPreparationDigest()` over that exact object, require SQL
   primary-key equality, and admit its digest and exact
   G0 preparation event to `sector14_cutover_preparations`. That row is the
   durable PREPARED authority; the private phase journal is only recovery
   evidence. No prepared byte may be modified afterward. The prepared
   coordinator vector is exactly `[NODE,
   --disallow-code-generation-from-strings, CLI, coordinator, --config,
   POLICY, --runtime, RUNTIME]`; the watchdog vector is the same topology with
   `watchdog` and a final `--notify-only`. Empty template arrays, an obsolete
   VM flag, a missing hardening flag, or any additional argument cannot become
   live PREPARED evidence.
2. **QUIESCE.** Stop both Sector 14 launchd jobs and prove there is no in-flight
   shadow or legacy challenge. The legacy protocol remains authoritative until
   the database commit below.
3. **DATABASE COMMIT.** G0 opens one SQLite `BEGIN IMMEDIATE` transaction,
   reloads and revalidates the authenticated enforcement-admission proof and
   both Owner grants, rechecks the AEN head/epoch/fence and exact PREPARED row,
   promotes the exact binding to CURRENT, changes the staged protocol to
   ENFORCED, stores `prepared_cutover_digest`, the authoritative prepared
   runtime pointer/digest, `runtime_convergence_state='PENDING_POSTCOMMIT'`, and
   a null `convergence_receipt_digest`, and appends the cutover event. This
   transaction contains database effects only.
   Its commit is the fail-closed constitutional boundary: legacy
   challenge/echo becomes diagnostic-only immediately.
4. **SWITCH AND POSTCHECK.** Outside the SQLite transaction, load the exact
   prepared plists/runtime, start the coordinator and watchdog, and verify the
   running arguments, executable/adapters/digests, service identity, Docker
   verifier, and database ENFORCED pointer. Validate and append the exact typed
   `sector14_cutover_convergence_receipts` row linked to the PREPARED digest and
   cutover event, then advance the control state to `CONVERGED`. A difference
   records `RED_CUTOVER_RUNTIME_MISMATCH` instead. The first receipt is sequence
   `1` with predecessor `GENESIS`; after a recorded mismatch, only a sequence
   `2` receipt extending that exact prior digest may converge forward.
   `CONVERGED` requires exact nonnull measurements, both services loaded,
   exact labels and argument vectors, and an empty mismatch set. Red requires
   the nonnull observations plus at least one exact allowlisted mismatch field.

If a crash occurs before the database commit, STAGED/legacy authority remains
and the same immutable `PREPARED` work may be resumed. If it occurs after the
commit but before the switch/postcheck, the database remains ENFORCED and all
hourly effects fail closed as `RED_CUTOVER_RUNTIME_MISMATCH`; recovery reads the
database and prepared marker and completes the exact switch. It must never
roll back to legacy freshness. Missing, mutable, or digest-mismatched prepared
bytes are quarantined and require a recorded successor/recovery decision.

The migration may enter ENFORCED only when its SQL guards prove the adopted
Owner authorization, immutable CURRENT binding/schema/policy, authenticated G0
writer, and absence of an in-flight legacy challenge. Otherwise the database
remains STAGED. The enforced runtime uses
`activation_state=SECTOR14_ENFORCED`, `effect_mode=LIVE_AEN_APPEND`, and the
canonical G0 writer; its digest remains unchanged through the first canary and
final-live computation.

## Gate 7 — First enforced slot and chain canary

- Revalidate the real 3,600-second shadow-cadence receipt used by the
  enforcement proof; a simulated hour never satisfies that pre-live gate.
- After Gate 6 is fully postchecked, run exactly one first effect-authorized
  production slot. First validate the admitted schedule directive, bind the
  exact due-time G0 execution receipt, and prove its current AEN/finality/auth
  joins plus pre-call/signed/post-call/coordinator freshness. For each root,
  Docker PRECHECK precedes SEP signing; Docker
  POSTCHECK follows it and stays outside that root's signed request. G0 admits
  the root only when both receipts bind the same request, evidence, and
  envelope, and forms the aggregate only after all three are mutually
  consistent and `LOCAL_HW_GREEN`. Prove the
  `SECTOR14_ENFORCED` runtime binding digest remains identical while the signed
  current AEN head sequence/digest advances monotonically. The same G0
  transaction must exact-join `slot_directive_admission_receipt_digest` and
  `slot_execution_binding_receipt_digest` plus
  `slot_execution_provenance_evidence_digest`, recheck canonical latest
  extension and no conflict, consume the pending directive, and expose only
  its durable successor.
- Produce the public-safe projection and obtain all root/standing-policy gates.
- Sign with the existing Mini Cosmos signer.
- Broadcast through the exact authorized Sector 12.5 Mini/Air path.
- Invoke the adopted, digest-pinned Sector 12.5 finality validator over the
  exact binding/proposal/approval/release/attempt/full-finality artifacts. It
  performs the header/validator/AppHash and state-readback checks and returns a
  signed typed projection. Sector 14 validates only that wrapper's signature,
  schema, digests, and aggregate joins; caller booleans or arbitrary JSON do
  not count. Prove a typed timing receipt and measured adapter/SQL join enforce
  the adopted 1,800-second current-slot finality deadline; a late finality
  receipt is historical evidence, not green for that hour.

Terminal:

```text
SECTOR14_CHAIN_CANARY_FINAL
```

## Gate 8 — Compute and register live status

Only now does G0 complete `machine/final-activation-record.template.json`
without a remaining `null`. The immutable record contains only already-existing
triad/head, on-time chain-finality, authorization-status, and predecessor
evidence; it contains no self-digest or later validation/registration receipt.

First run the measured `validate-final-activation --config ... --runtime ...
--record ...` path. It independently samples native boot/monotonic/UTC, loads
the complete evidence through `finalActivationAuthority`, requires a fresh
purpose `FINAL_ACTIVATION` status for the record digest, canonicalizes with
`AGNG_SORTED_JSON_UTF8_LF_V1`, and returns
`FINAL_ACTIVATION_VALIDATED_READY_FOR_DISTINCT_G0_REGISTRATION` with
`VALIDATED_NO_REGISTRATION_SIDE_EFFECT`.

Then run `register-final-activation --config ... --runtime ... --record ...
--validation-receipt ...`. The caller supplies no clock or authorization
fields. The measured `finalActivationRegistrationAuthority` opens
`BEGIN_IMMEDIATE`, samples a new later same-boot native clock and fresh
same-record `FINAL_ACTIVATION` authorization inside that transaction, and
exposes exactly
`sector14_registration_clock_boot_session_id`,
`sector14_registration_clock_continuous_ns`, and
`sector14_registration_clock_utc` to the SQL guards. Only that transaction may
append the distinct `SECTOR14_LOCAL_TEE_LIVE` event and final row. The result is
`ATOMIC_G0_REGISTRATION_COMMITTED` with a digest-bound
`FINAL_ACTIVATION_REGISTERED` receipt. A missing guard, replayed validation
lease, boot change, stale authorization, or caller evidence fails closed and
rolls back; a byte-identical retry remains idempotent.
The registration-provider result is a proof bundle, never a receipt alone:
`{ registration_receipt, registration_authorization_status_receipt,
registration_authorization_state_events, registration_authorization_ledger_event,
registration_authorization_ledger_predecessor, registration_predecessor_binding
}`. The CLI validates every member's exact
record, validation, authorization, event, predecessor, binding, and runtime
lineage before accepting registration.

A0 independently recomputes the record and receipt joins. C0 verifies the
services remain within the 16 GiB resource policy and that no predecessor,
source, or canon artifact changed. The final record binds the preceding
enforcement proof and real slot/finality receipts; it never retroactively
authorizes them.
It also binds both the manifested candidate-policy digest as
`policy_candidate_sha256` and the status-only active derivative as
`policy_sha256`, plus `final_activation_schema_sha256`, which must equal the
host/evidence-bound final-activation schema digest.

After registration, invoke `current-live --config ... --runtime ...`. It uses
an independent native observation, canonical-latest historical reader, and one
`MINI/G0` `BEGIN_IMMEDIATE` atomic latest-state reader. Emit the historical
terminal `LIVE_SECTOR14_LOCAL_TEE` only when the validation and registration
receipts pass and the current decision is `CURRENT_LIVE_GREEN`; otherwise
report `CURRENT_LIVE_RED` with its exact reasons.

The query is complete only after `currentLiveDecisionStore` compare-and-swaps
the exact latest snapshot and returns
`CURRENT_LIVE_DECISION_DURABLY_ADMITTED`. Its contract is authority `MINI/G0`,
scope `CURRENT_LIVE_DECISION_ATOMIC`, with `atomicLatestSnapshotCas`,
`appendOnlyDecisionLog`, and `recordsRedWithoutActiveAuthorization` all true,
`transactionMode` equal to `BEGIN_IMMEDIATE`, exact
`sqliteConnectionGuards`, and `commitCurrentLiveDecision({ decision })`.
Expected expired/revoked authorization or newer-failure health state is
durably red with `NON_AUTHORIZING_HEALTH_FAILURE`; cryptographic, schema,
binding, or corruption failure is not normalized into that path. An exact
same decision replay returns its already-admitted receipt. Conflicting bytes
for the same decision identity fail `CURRENT_LIVE_DECISION_CONFLICT`; a changed
latest snapshot fails `CURRENT_LIVE_SNAPSHOT_CAS_CONFLICT`.

## Failure and resume

On failure, keep the current stage, receipts, and predecessor live state.
Resume only the same idempotent task if its inputs/digest are identical. A
changed input creates a successor task and invalidates dependent candidate
receipts. Never clear a gap, rewrite an event, rotate a key, relax a policy, or
re-enable legacy freshness to obtain green. Append the exact failure terminal,
input/receipt digests, and resume decision to the private phase journal; never
edit a prior journal entry.
