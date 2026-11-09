# Production adapter contract

Sector 14's reference core is not a production AEN, Docker, SEP, or Sector
12.5 adapter. LIVE activation requires two host-specific, separately measured
modules that implement the interfaces below without widening authority.

## Loading and custody

| Requirement | Coordinator adapter | Watchdog adapter |
|---|---|---|
| Factory export | `createSector14CoordinatorAdapters` | `createSector14WatchdogAdapters` |
| Factory input | `{ config, runtime, hostBindingDocument }` | `{ policy, runtimeProjection }` only |
| Runtime path/digest | `coordinator_adapter_module_path` / `coordinator_adapter_module_sha256` | `watchdog_adapter_module_path` / `watchdog_adapter_module_sha256` |
| Host component digest | `coordinator_adapter_module_digest_sha256` | `watchdog_adapter_module_digest_sha256` |
| Enforced custody | regular nonsymlink, UID 0 (`root:wheel`), no group/world write, LaunchAgent-readable | same |
| Imports | no local, absolute, `file:`, network, re-exported local, or dynamic import | same |
| Load form | exact measured bytes through the pinned reviewed loader | distinct exact measured bytes through that loader |

The adapter files must have different paths and different SHA-256 digests. They
are self-contained single-file ESM, so no separate transitive dependency or
closure digest exists. Node built-ins used by the trusted core are covered by
the separately bound runtime:

| Adapter purpose | Exact reviewed built-in allowlist |
|---|---|
| Coordinator | `node:child_process`, `node:crypto`, `node:fs`, `node:fs/promises`, `node:path`, `node:sqlite`, `node:url`, `node:util` |
| Watchdog | `node:crypto`, `node:fs`, `node:fs/promises`, `node:path`, `node:sqlite` |

The import/source scanner is a fail-closed static drift and lint gate for exact
reviewed, root-owned bytes. It is not an authorization sandbox, complete
JavaScript reachability proof, capability-isolation mechanism, or RCE
containment boundary; constructor/global escapes and the Node runtime remain
inside the same-user threat boundary. Node `vm` would not make this an OS
security boundary. Negative authority ultimately depends on the exact reviewed
digest and custody, the narrow returned adapter interface, the authenticated G0
writer gate, and the explicit same-user/privileged-host caveats.
The pinned loader verifies the raw-byte digest and strict UTF-8 encoding, runs
the lint gate, and evaluates those exact bytes through a `data:` ESM URL in the
ordinary pinned Node realm. The data URL prevents a pathname re-read race; it
does not provide isolation. There is deliberately no `vm`, `SyntheticModule`,
or claimed JavaScript sandbox. `--disallow-code-generation-from-strings` is a
defense-in-depth runtime flag, not the adapter authority boundary.

- `node_runtime_executable_path` must equal the launched `process.execPath`;
- `node_runtime_executable_sha256` binds its raw executable bytes;
- `node_runtime_code_requirement_sha256` binds its macOS designated/code
  requirement;
- the same values must join the host-binding and hourly evidence fields.

The explicit local-admin/Owner custody step happens before enforcement. Hash
the final files after `root:wheel` ownership and mode are set. An agent must not
silently invoke `sudo`. The activation canary runs as the actual user
LaunchAgent and proves it can read but cannot modify, replace, rename over,
chmod, or chown either adapter.

These controls provide measured least privilege, not same-user isolation. Both
jobs share the user account and Node runtime. Same-user RCE may read or invoke
coordinator bytes; no caller-authenticated XPC, sandbox, or separate-service-
identity boundary is claimed.

## Coordinator surface

The coordinator factory must return only typed capabilities required by the
core. At minimum:

| Object | Required contract |
|---|---|
| `store` | `authority === "MINI/G0"`; `atomicSlotCommit === true`; `samplesAdmissionClockInsideAtomicCommit === true`; `atomicSlotDirectiveCas === true`; `advancesSlotDirectiveAtomically === true`; exact `sqliteConnectionGuards`; exact runtime `writerBindingDigest` and `scope`; implements `withWriterLock`, `loadRootState`, `assertStateLoad`, `loadAggregate`, `loadOrCreateSlotPlan`, `loadSharedEvidence`, `storeSharedEvidence`, `loadRootPhase`, `storeRootPhase`, `appendFailureObservationAtomic`, `commitSlotAdmissions`, and adapter-owned `closeStaleSlotDirectiveGapAtomic` |
| `evidenceCollector` | `collectSharedEvidence` returns one exact shared, schema-valid manifest with three distinct, fresh root records and the current binding joins |
| `signer` | `sign` invokes only the measured native SEP helper for protocol `AGNG-SECTOR14-HARDWARE-BOUND-ATTESTATION/1.0` and purpose `AEN_HOURLY_ROOT_ATTESTATION`; it is not a generic signing oracle |
| `verifier` | `runtime === "DOCKER_DESKTOP_ISOLATED_VERIFIER"`; `precheck` and `postcheck` invoke the pinned networkless container and return exact typed receipts |
| `clock` | `provider === "NATIVE_SECTOR14_MACH_CONTINUOUS_TIME"`; implements `continuousNs`, `bootSessionId`, `waitNs`, and, in enforced mode, `utcNow` for authorization-expiry checks |
| `directiveProvider` | `authority === "MINI/G0"`; scope is exactly `CANONICAL_AEN` in enforced mode or `SHADOW_STAGING` in shadow; `durability === "G0_ATOMIC_DURABLE_SLOT_DIRECTIVE"`; `atomicSlotCommit`, `atomicExecutionBindingRead`, `atomicBootTransitionReanchor`, `canonicalFinalitySelectionByG0LedgerOrder`, `anchorFallbackPermanentlyForbiddenAfterSector14Finality`, `failsClosedOnMalformedNewerFinality`, and `signsExecutionReceiptWhileSnapshotHeld` are all `true`; `transactionMode === "BEGIN_IMMEDIATE"`; exact `sqliteConnectionGuards`; `loadCurrentSlotDirective()` returns exactly `{ directive, admission_receipt }`; `bindPendingDirectiveForExecution({directiveDigest})` returns exactly `{ receipt, provenance_evidence }`; `reanchorAfterBootTransition(...)` returns only the schema-bound `{ bundle, admission_receipt }` |
| `slotSource` | `nextDueSlot` uses the bound continuous-time clock, validates the exact pending directive and admission receipt, waits to its absolute deadline, then obtains and validates one current execution-binding receipt; on a boot change it requires the measured atomic reanchor provider; it owns no in-memory cadence index, ad-hoc reanchor, or separately raced binding provider |
| `activationAuthority` | in enforced mode, `authority === "MINI/G0"` and `loadAuthenticatedActivationProof` returns the exact current enforcement proof wrapper |
| `finalActivationAuthority` | `authority === "MINI/G0"`; `scope === "FINAL_ACTIVATION_VALIDATION_READ_ONLY"`; implements `loadCompleteValidationEvidence({ recordDigest, observation })`; it cannot register LIVE |
| `finalActivationRegistrationAuthority` | `authority === "MINI/G0"`; `scope === "FINAL_ACTIVATION_REGISTRATION_ATOMIC"`; `atomicRegistration === true`; `samplesClockAndAuthorizationInsideTransaction === true`; `transactionMode === "BEGIN_IMMEDIATE"`; exact `sqliteConnectionGuards`; exact three `clockGuardFunctions`; implements `registerValidatedFinalActivation({ record, validationReceipt })` and accepts no caller clock or authorization fields. It returns only `{ registration_receipt, registration_authorization_status_receipt, registration_authorization_state_events, registration_authorization_ledger_event, registration_authorization_ledger_predecessor, registration_predecessor_binding }` |
| `currentLiveEvidenceReader` | `authority === "MINI/G0"`; `scope === "CURRENT_LIVE_HISTORICAL_READ_ONLY"`; `canonicalLatestOnly === true`; implements `loadCurrentLiveHistoricalEvidence()` |
| `currentStateReader` | `authority === "MINI/G0"`; `scope === "CURRENT_LIVE_READ_ONLY"`; `atomicLatestRead === true`; `transactionMode === "BEGIN_IMMEDIATE"`; exact `sqliteConnectionGuards`; implements `readAtomicCurrentLiveEvidence({ observation })` |
| `currentLiveDecisionStore` | `authority === "MINI/G0"`; `scope === "CURRENT_LIVE_DECISION_ATOMIC"`; `atomicLatestSnapshotCas === true`; `appendOnlyDecisionLog === true`; `recordsRedWithoutActiveAuthorization === true`; `transactionMode === "BEGIN_IMMEDIATE"`; exact `sqliteConnectionGuards`; implements `commitCurrentLiveDecision({ decision })` |

`closeStaleSlotDirectiveGapAtomic` is constitutional production-adapter
custody, not an in-memory or SQLite-v4 fallback. Its absence is the activation
blocker `SECTOR14_STALE_CLOSURE_REQUIRES_ADAPTER_OWNED_ATOMIC_PRIMITIVE`; no
native root-state, plan, or partial-projection row may substitute for its
atomic closure receipt.

Boot continuity is likewise production-adapter custody. Activation requires
`atomicBootTransitionReanchor === true`, `reanchorAfterBootTransition(...)`,
and its exact schema-bound bundle/admission CAS proof. The bundled SQLite v4
path does not own reanchor custody: an absent primitive fails closed as
`SECTOR14_BOOT_REANCHOR_REQUIRES_ADAPTER_OWNED_ATOMIC_PRIMITIVE`.

The pending directive is not a current-state snapshot. It fixes the immutable
schedule and floor: host/boot, absolute cadence index/deadline, stable
host/runtime-policy/writer/key identifiers, and predecessor AEN/finality
minimums. `loadCurrentSlotDirective()` must return the exact directive together
with its `agng.sector14.durable-slot-directive-admission-receipt.v1`. The
receipt protocol
`AGNG-SECTOR14-DURABLE-SLOT-DIRECTIVE-ADMISSION/1.0`, state
`DURABLE_SLOT_DIRECTIVE_ADMITTED_CURRENT`, proves the noncyclic predecessor
head to advancement event to directive-admission event to post-admission head
chain. A bare directive, caller-constructed receipt, or current-state fields
silently copied into the directive are invalid.

Only after the absolute deadline is due may the slot source call
`bindPendingDirectiveForExecution({directiveDigest})`. While one G0
`BEGIN_IMMEDIATE` snapshot is held, that method samples the due-time state,
selects the canonical latest eligible finality by G0 ledger-event order, binds
the current AEN epoch/fence/head and current trusted chain height/hash, joins a
fresh `SLOT_START` authorization status and the exact enforcement-admission
record, signs the payload with the admitted `MINI/G0` exact-PEM Ed25519 key,
and returns exactly `{ receipt, provenance_evidence }`. `receipt` is
`agng.sector14.slot-execution-binding-receipt.v1` under protocol
`AGNG-SECTOR14-SLOT-EXECUTION-BINDING/1.0`, state
`SLOT_EXECUTION_BINDING_AUTHENTICATED_CURRENT`. The receipt also binds
`sector12_5_binding_digest`,
`finality_ancestry_validation_admission_digest`, and exactly one strict
`finality_provenance` variant:

- `ADOPTED_ANCHOR_BOOTSTRAP`, containing the exact adopted predecessor-anchor,
  validation-admission, and adoption-event digests plus
  `no_eligible_sector14_validated_finality_exists=true`; or
- `SECTOR14_VALIDATED_FINALITY`, containing
  `aggregate_commitment_digest`, `finalized_aggregate_digest`,
  `finality_projection_digest`,
  `sector12_5_full_finality_receipt_digest`,
  `signed_validation_wrapper_digest`, and
  `finality_validation_admission_digest`.

`provenance_evidence` carries the full objects behind those digests, not a
caller summary. Both branches include the exact
`finality_ancestry_validation_admission`. The bootstrap branch additionally
includes the adopted predecessor-anchor object, its measured cryptographic
validation admission, and its G0 adoption event. The Sector 14 branch includes
the aggregate commitment, finalized aggregate, finality projection, raw full
Sector 12.5 receipt, signed validation wrapper, and G0 finality-validation
admission. Validation joins the exact host `binding_id`, finality-adapter
executable/configuration digests, and finality verification-key fingerprint.
A valid signature over digest labels without these full, matching artifacts is
not admissible.

Both provenance branches also carry the complete Ed25519-signed
`slot_start_authorization_status_receipt` and
`slot_start_latest_authorization_state_events`. The adapter verifies the exact
`SLOT_START/DURABLE_SLOT_DIRECTIVE` subject, host/runtime/policy/current
AEN/enforcement joins, same boot, monotonic check at or before execution and no
more than 300 seconds earlier, UTC ordering, and finite unrevoked authority at
execution. A digest-only authorization lease is invalid.

The anchor variant is valid only before any eligible Sector 14 validated
finality exists and cannot advance the adopted height/hash. Once one eligible
Sector 14 finality exists, fallback to the anchor is permanently forbidden. A
malformed newer finality is a blocker, not permission to skip backward to an
older valid record. The signed observation must be at or after the pre-call
native observation and no later than the post-call observation, all in the
directive's boot; the coordinator separately requires that observation to
remain within the inclusive 120-second freshness window. Its authorization
status is purpose `SLOT_START`, type `DURABLE_SLOT_DIRECTIVE`, and subject the
exact directive digest. These checks close the race between
an immutable schedule and changing AEN/finality state; they do not make the
G0 adapter or its direct database/key custody resistant to privileged
compromise.

Every production SQLite connection used by any Sector 14 reader, writer, or
transaction must, immediately after open and while no transaction or savepoint
is active, set and then read back all five controls before preparing statements
or processing constitutional data:

- `PRAGMA foreign_keys=ON`, readback integer `1`;
- `PRAGMA recursive_triggers=ON`, readback integer `1`;
- `PRAGMA journal_mode=WAL`, readback string `wal`;
- `PRAGMA synchronous=FULL`, readback integer `2`; and
- `PRAGMA busy_timeout=5000`, readback integer `5000`.

A connection with any other readback fails closed before any read, write,
clock sample, authorization refresh, or state computation. Reverify the five
values before every constitutional transaction. The typed failure is
`SQLITE_CONNECTION_BOOTSTRAP_GUARD_FAILED`; no surface-specific wrapper may
soften it. The
physical-host canary must prove this on the coordinator writer, cutover writer,
final-activation registration writer, and current-LIVE atomic reader. Sector
14 append-only tables forbid `INSERT OR REPLACE`, `REPLACE`, and
`ON CONFLICT ... DO UPDATE`; retries must be byte-identical
inserts whose existing digest is verified explicitly. These requirements are
connection-local and must be re-established for every newly opened connection;
database-file configuration alone is not proof.

The exact adapter marker is:

```text
sqliteConnectionGuards = {
  foreignKeys: true,
  recursiveTriggers: true,
  journalMode: 'wal',
  synchronous: 'FULL',
  synchronousValue: 2,
  busyTimeoutMs: 5000,
  verifiedEveryTransaction: true
}
```

It is a measured contract assertion, not a substitute for the required
connection-local set/readback canary. The schema
also installs `BEFORE INSERT` collision guards over each constitutional primary
or natural identity. Those guards remain effective even if a hostile
connection attempts replace-style SQL with pragmas disabled. Adapters must
pre-read a duplicate identity, compare its exact canonical bytes/digest, and
return the existing receipt only when identical; they never attempt to replace
or update it.

The durable slot-directive provider is the exact-scope G0 atomic store
(`CANONICAL_AEN` in enforced mode, `SHADOW_STAGING` in shadow mode). Its
digest-bound pending directive fixes the boot session, absolute cadence index
and deadline, slot ID, host, stable identifiers, and predecessor floors. It
does not freeze the due-time AEN head or finality selection. A crash or retry
returns the same directive and the same exact admission receipt. Only the
provider's durable post-commit state advance exposes a successor; launchd
restart never resets or increments an in-memory index. `nextDueSlot` carries
`slotDirectiveDigest`, `slotDirectiveAdmissionReceiptDigest`, and
`slotExecutionBindingReceiptDigest`, plus
`slotExecutionProvenanceEvidenceDigest`; the persisted plan, slot record, and
atomic guard carry the corresponding `slot_directive_digest`,
`slot_directive_admission_receipt_digest`, and
`slot_execution_binding_receipt_digest` plus
`slot_execution_provenance_evidence_digest`. The guard requires
`require_pending_slot_directive_cas: true` and exact execution-finality/AEN
joins.

Before each enforced slot and again immediately before the atomic G0 admission
commit, the coordinator reloads and validates the authenticated enforcement
proof. The stable proof-record identity is the digest of `proof.record`; the outer
wrapper must carry a fresh G0 authorization-status receipt proving both Owner
grants remain `ACTIVE`, current, unexpired, and unrevoked and binding a current
AEN event-head sequence/digest at least as new as the slot view. The first
check never licenses a later commit after expiry or head advancement.

`commitSlotAdmissions` is the only canonical AEN write surface. It must join
all root envelopes, external PRECHECK/POSTCHECK receipts, sequence/predecessor,
runtime/host/policy/writer bindings, deadline, current AEN head/fence, and
idempotency state inside one G0-owned database transaction. It also performs a
compare-and-swap over the exact pending durable `slotDirectiveDigest`: the
slot plan, slot record, commit guard, and pending G0 directive must bind that
digest plus the exact directive-admission, execution-binding, and full
provenance-evidence digests. The transaction rechecks that the execution
receipt's AEN head and
selected finality are still the canonical latest extension, with no
same-sequence/hash conflict, rollback, newer malformed candidate, or changed
pending directive. The same atomic commit consumes that directive and exposes
its durable successor. A substituted receipt/digest, a successor advanced
before commit, stale finality selection, or a retry for the same slot with
different bytes is typed RED and cannot be admitted. A memory store,
filesystem receipt, agent assertion, or boolean is never live authority.

This is an adapter-bound custody contract, not an OS isolation theorem. Direct
write access to the AEN database, compromise of the `MINI/G0` adapter process,
or theft/misuse of its Ed25519 key can attack the records on which these joins
depend. Exact root-owned reviewed bytes, key custody, connection guards,
append-only triggers, event ancestry, signatures, and physical canaries are
mandatory defenses; Sector 14 does not claim resistance after those privileged
boundaries are compromised.

For final activation, the measured G0 adapter first calls the dedicated final-
record validator through the side-effect-free validation surface, canonicalizes the exact record with
`AGNG_SORTED_JSON_UTF8_LF_V1`, and computes SHA-256 before database insertion.
It must bind `policy_candidate_sha256`, the status-only active
`policy_sha256`, and `final_activation_schema_sha256`; the latter joins the
hourly `measurements.final_activation_schema_digest` and
`host_binding.components.final_activation_schema_digest_sha256`.
SQLite v4 does not compute that digest. Validation binds its own historical,
fresh `FINAL_ACTIVATION` authorization-status receipt but does not register
LIVE. On its private writer connection the distinct registration authority
first enters `BEGIN IMMEDIATE`, then samples one native
boot-session/continuous-time/UTC observation, refreshes the same-record
authorization, and performs all latest-`ACTIVE`/no-revocation/finite-expiry
checks inside that transaction. Previously registered connection-local
callbacks memoize that in-transaction sample through functions named exactly
`sector14_registration_clock_boot_session_id`,
`sector14_registration_clock_continuous_ns`, and
`sector14_registration_clock_utc`; their values cannot change before COMMIT.
Registration stays on the validation boot and advances its continuous clock
strictly; a boot change requires a new final-validation receipt.
The signed `current_aen_event_head_*` status independently binds the current
attestation/AEN lineage floor; it is not numerically comparable to, and does
not select, the local SQLite source. Local admission is a separate chain:
exact physical global-ledger predecessor `H` → fresh authorization-status
event `H+1` → distinct `SECTOR14_LOCAL_TEE_LIVE` event/final row `H+2`.
`registration_authorization_ledger_predecessor` is `{event_sequence,event_hash}`
for `H`; the status subject is the final-activation digest and its payload
digest is the canonical signed status receipt. The registration receipt's
predecessor binds `H+1`; `registration_predecessor_binding` remains the
independent AEN binding. Preinserted LIVE state or any interposed local event
fails closed.
It then appends the distinct `SECTOR14_LOCAL_TEE_LIVE` event carrying the
validated record digest and inserts the typed row that joins the refreshed
status, exact clock sample, event, and all preexisting triad/finality evidence.
A connection without those functions fails closed. This guard is a measured
G0-writer integration boundary, not a defense against compromise of that
writer process or database connection. SQL joins and append-only triggers
remain mandatory but do not substitute for canonical digest validation.

The side-effect-free CLI validation emits
`FINAL_ACTIVATION_VALIDATED_READY_FOR_DISTINCT_G0_REGISTRATION`. The separate
`register-final-activation` command accepts only `--config`, `--runtime`,
`--record`, and `--validation-receipt`; it returns a typed
`FINAL_ACTIVATION_REGISTERED` receipt. The registration authorization-status
digest must differ from the validation receipt's authorization-status digest.
The historical anchor exposed to current LIVE is therefore exactly the frozen
`FINAL_ACTIVATION_REGISTERED` state with its
`final_activation_record_digest` and
`final_activation_registration_receipt_digest`; it is activation provenance,
not present-tense validation eligibility.

Current LIVE is a third, read-only path. `currentLiveEvidenceReader` supplies
canonical-latest historical evidence. An independently sampled native
observation is passed to `currentStateReader`, whose one `BEGIN_IMMEDIATE`
atomic read returns the signed latest snapshot, same-observation
`CURRENT_LIVE_QUERY` authorization, binding, latest authorization events,
`latest_local_source`, `historical_finality`, `runtime_health_observation`,
and `current_aggregate_admission_record`. The local source is exactly one of
`GREEN_AGGREGATE`, `ADMITTED_GREEN_TRIAD_BLOCKED`,
`ADMITTED_NON_GREEN_TRIAD`, or `AGGREGATE_GAP`; the aggregate record is nonnull
only for `GREEN_AGGREGATE`. Only that branch may load/validate local triad,
clock, and same-slot finality. `LATEST_GREEN_AGGREGATE_FINALITY_PENDING` is
admissible only when that latest green aggregate's complete current
publication/finality set is wholly absent; non-green branches must not borrow
historical finality. Runtime health normalizes to `CONVERGED`, `DRIFTED`, or
`UNKNOWN`, and only a fresh same-boot recovered observation is eligible green.
Pending means the complete aggregate public-commitment/finality set is wholly
absent: all five
current timing fields are null and that reason is first. A partial timing set
fails closed; a complete one may remain red for late finality, boot mismatch, or
an expired triad. Runtime health is append-only post-cutover evidence and never
rewrites immutable cutover convergence.
The evaluator returns only `CURRENT_LIVE_GREEN` or `CURRENT_LIVE_RED`; it never
trusts a stored LIVE bit or a caller-selected evidence bundle. Expected health
failure is data, not an exception: only `CURRENT_LIVE_QUERY` may carry signed status
`AUTHORIZATIONS_INACTIVE`, with exact latest `ACTIVE|EXPIRED|REVOKED`
authorization projections, and it yields reasoned `CURRENT_LIVE_RED`.
Signature, schema, binding, or corruption failures still throw and are never
normalized into health red.

After evaluation, `currentLiveDecisionStore` compare-and-swaps the exact latest
snapshot and appends both green and red decisions. Its typed receipt is
`agng.sector14.current-live-decision-admission-receipt.v1`, state
`CURRENT_LIVE_DECISION_DURABLY_ADMITTED`, with `latest_snapshot_cas` equal to
`EXACT_MATCH`. A green decision uses disposition `ACTIVE_CURRENT_QUERY`; a red
decision uses `NON_AUTHORIZING_HEALTH_FAILURE` only when it contains one of the
four exact current activation/standing-authorization expired/revoked reasons;
runtime drift, a newer failure, or another active-authority red decision retains
`ACTIVE_CURRENT_QUERY`. The narrow nonauthorizing exception permits loss of
authority to become durable red; it cannot sign, publish, admit a green slot, or
revive legacy freshness. Exact replay of the same `decision_digest` and
canonical decision returns the already-admitted receipt. A uniqueness collision
for the same snapshot/status with different decision bytes or digest is
`CURRENT_LIVE_DECISION_CONFLICT`; a latest-snapshot compare-and-swap mismatch is
`CURRENT_LIVE_SNAPSHOT_CAS_CONFLICT`.

The ledger order is exact: record the `CURRENT_LIVE_QUERY` authorization/status,
append the signed snapshot as the next event, then append the decision as its
direct next event. Any interposed source, gap, failure, runtime-health,
authorization, binding, or finality event invalidates the snapshot/decision
adjacency and requires a new atomic read. Each snapshot-relevant mutation is
accepted only while its own G0 ledger event is the current head.

## Watchdog surface

The watchdog factory receives only a frozen runtime projection and must return:

| Object | Required contract |
|---|---|
| `watchdogStore` | `scope === "WATCHDOG_LOCAL_OBSERVATIONS_ONLY"`; implements `loadRootState` and `writeWatchdogObservation`; does not expose `commitSlotAdmissions`, `liveAenAppend`, or `authority === "MINI/G0"` |
| `clock` | native provider with `continuousNs` and `utcNow` |
| `notifier` | `nudge` performs bounded local notification only |

The watchdog may read the bounded three-root state view, compute overdue/absent
observations, append to its local observation sink, and nudge the coordinator.
It may not sign, write canonical AEN, load enforcement authority, mutate a
runtime binding, publish, or assert green. Its five-minute invocation observes
an hour whose allowed lateness is 120 seconds; it does not make a late slot
timely.

The packaged coordinator has no reciprocal watchdog-health channel. The
production evidence collector must therefore include fresh service-health and
watchdog-observation evidence; stale or missing evidence makes PRECHECK
non-green.

## Finality adapter boundary

Sector 14 does not independently implement a CometBFT light client. The live
adapter first invokes the adopted, digest-pinned Sector 12.5
`validateFinalityReceipt` path over the exact binding, proposal, approval,
release, attempt, full finality, validator implementation/configuration, and
verification-key artifacts. Only its signed typed projection is passed to
Sector 14 `finalizeAggregate`, which performs schema, signature, digest, and
join validation. Caller JSON or finality booleans cannot substitute.

The adapter must preserve the raw Sector 12.5 receipt's camelCase
`observedAtUtc`, uppercase raw `txHash`, and exact signed-`TxRaw`
release/attempt provenance. Sector 14's derived projection uses
`sector12_5_observed_at_utc` and normalized lowercase transaction hash, and the
timing receipt binds the raw observation. A caller-rewritten timestamp, a
transaction hash alone, or a projection without the raw receipt cannot
establish the join. Cryptographically valid finality remains historical
`CHAIN_FINAL_GREEN` when timing is `LATE` or `CLOCK_DOMAIN_CHANGED`, but that
hour cannot yield current LIVE green.

## Activation blockers

LIVE activation stops if any of the following is absent or unproved:

- exact Node runtime path/bytes/code-requirement join;
- self-contained, distinct adapter bytes and enforced UID-0 custody;
- user LaunchAgent read-but-not-mutate canary;
- production Docker PRECHECK and POSTCHECK;
- authenticated G0 store and current-binding provider;
- durable G0 slot-directive/admission provider, due-time signed execution
  binding, canonical finality selection, and in-transaction slot-admission
  clock;
- fresh per-slot and precommit authorization checks;
- exact public projection release-path enforcement;
- digest-pinned Sector 12.5 finality validation;
- read-only final-activation validation, distinct atomic G0 registration, and
  the exact three registration-clock SQL guards;
- canonical-latest historical and atomic current-LIVE reader canaries;
- watchdog local-only capability and service-health evidence; or
- recoverable PREPARED/database-commit/launchd-postcheck cutover handling.

Do not replace a missing adapter with a mock, in-memory store, permissive
fallback, or generic tool wrapper.
