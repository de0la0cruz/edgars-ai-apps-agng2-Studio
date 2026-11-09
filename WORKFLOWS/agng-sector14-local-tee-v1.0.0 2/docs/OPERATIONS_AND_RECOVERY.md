# Operations and recovery

## SQLite connection gate

Every production Sector 14 database connection—read-only or read/write—must be
bootstrapped immediately after open while no transaction or savepoint is
active and before statements are prepared. Execute and query
`PRAGMA foreign_keys=ON` and `PRAGMA recursive_triggers=ON` as integer `1`,
`PRAGMA journal_mode=WAL` as string `wal`,
`PRAGMA synchronous=FULL` as integer `2`, and
`PRAGMA busy_timeout=5000` as integer `5000`. Require the exact seven-key
`sqliteConnectionGuards` marker and reverify it before each constitutional
transaction. Close the connection with
`SQLITE_CONNECTION_BOOTSTRAP_GUARD_FAILED` otherwise. This is connection-local
and must be repeated after restart, reconnect, recovery, or pool replacement.

Never use `REPLACE`, `INSERT OR REPLACE`, or
`ON CONFLICT ... DO UPDATE` on append-only Sector 14 tables. Idempotent retry
means reading the existing row and proving its canonical bytes/digest are
identical. It never means overwriting, deleting/reinserting, or updating an
admitted row. Independent `BEFORE INSERT` collision guards reject duplicate
constitutional primary and natural identities even if a connection attempts
replace-style SQL with its pragmas disabled.

## Normal hourly operation

1. The coordinator loads the exact pending durable directive plus
   `DURABLE_SLOT_DIRECTIVE_ADMITTED_CURRENT` receipt. The directive fixes the
   absolute schedule and predecessor floors; it is not current-state evidence.
2. At the deadline, the G0 provider holds one `BEGIN_IMMEDIATE` snapshot and
   `bindPendingDirectiveForExecution({directiveDigest})` returns the signed
   `SLOT_EXECUTION_BINDING_AUTHENTICATED_CURRENT` receipt plus full
   `provenance_evidence`. It binds current
   AEN/auth/finality, uses canonical G0-ledger finality order, and permits
   `ADOPTED_ANCHOR_BOOTSTRAP` only until an eligible
   `SECTOR14_VALIDATED_FINALITY` exists. A malformed newer record blocks.
   Validate the full ancestry and anchor-or-validated-finality artifacts
   against their digests, host binding ID, measured finality adapter, and
   verification key; labels alone are not evidence.
3. The coordinator proves same-boot pre-call ≤ signed ≤ post-call observations
   and inclusive 120-second freshness, then freezes only its small evidence
   intake—not the AI providers or project.
4. It captures one shared evidence manifest and rejects missing, stale, or
   conflicting A0/C0/G0 evidence.
5. For each root, Docker PRECHECK validates its root-specific request against
   the shared manifest.
6. For each root, the native signer binds that PRECHECK receipt/state and asks
   SEP to sign the exact root request; the envelope state becomes `SIGNED`.
7. For each root, Docker POSTCHECK verifies the final envelope/signature and G0
   admits the exact envelope plus both verifier digests with a `LOCAL_HW_*`
   state.
8. The atomic G0 admission exact-joins the directive-admission,
   execution-binding, and `slot_execution_provenance_evidence_digest`, rechecks
   latest AEN/finality extension and no conflict, and consumes the pending
   directive with its successor.
9. G0 forms the nonsecret aggregate only if A0, C0, and G0 are mutually
   consistent and `LOCAL_HW_GREEN`.
10. The Mini Cosmos signer signs the exact allowlisted aggregate under the
   standing authorization; Sector 12.5 governs any Air broadcast.
11. The adopted, digest-pinned Sector 12.5 validator verifies the full finality
   artifacts and signs its typed projection. Sector 14 validates that wrapper's
   signature/digests/joins before chain green; it does not run a second light
   client.
12. The timing join preserves the raw Sector 12.5 `observedAtUtc`, uppercase
   `txHash`, and exact signed-`TxRaw` release/attempt provenance. `LATE` or
   `CLOCK_DOMAIN_CHANGED` keeps cryptographic finality as history but makes
   current LIVE red.
13. A status query independently samples the native clock and performs one
    measured G0 atomic latest-state read; it reports
    `CURRENT_LIVE_GREEN|CURRENT_LIVE_RED` rather than replaying a stored flag.
    The measured `currentLiveDecisionStore` then compare-and-swaps that exact
    snapshot and appends a typed `CURRENT_LIVE_DECISION_DURABLY_ADMITTED`
    receipt. Expected authorization expiry/revocation or a newer failure is
    preserved as non-authorizing red; corruption/signature/binding errors still
    stop without being mislabeled as routine health evidence.

No natural-language keepalive prompt is sent to a model. A provider session may
be idle and still current if its bound runner/process/AEN evidence satisfies the
policy. A disconnected or replaced endpoint cannot be made current by name.
The G0 execution receipt and atomic CAS are custody controls, not OS isolation;
suspected compromise of the adapter, direct database authority, or G0 receipt
key is `QUARANTINED` and requires attended recovery.

## Status precedence

From strongest failure to success:

1. `QUARANTINED_*` — contradictory identity, lineage, key, signature, binding,
   or chain evidence;
2. `RED_*` — known invalid or missing required evidence, including a gap;
3. `UNKNOWN_*` — an essential fact cannot be established;
4. `LOCAL_HW_RED` — final local proof is invalid, missing, late, or failed;
5. `LOCAL_HW_DEGRADED` — final local proof is complete but a required local
   condition is degraded;
6. `LOCAL_HW_GREEN` — final local proof is current, chain evaluated separately;
7. `ENFORCED_EFFECT_AUTHORIZED_NOT_YET_GREEN` — the G0 enforcement proof
   permits only the narrow canonical-AEN effect and is not live/green;
8. `CHAIN_FINAL_GREEN` — associated public commitment final;
9. `FINAL_ACTIVATION_VALIDATED_READY_FOR_DISTINCT_G0_REGISTRATION` — immutable
   final record validated read-only with a fresh purpose-bound status.
10. `FINAL_ACTIVATION_REGISTERED` — later atomic G0 transaction used a second
    authorization sample and the exact native clock guards.
11. `LIVE_SECTOR14_LOCAL_TEE` — historical activation terminal; current
    operation is separately `CURRENT_LIVE_GREEN` or `CURRENT_LIVE_RED`.

An overall status uses the least-trusted required dimension.

The final activation record, validation receipt, and registration receipt are
immutable historical evidence that the first canary satisfied activation
predicates. They are not a cached perpetual LIVE bit. Every status read takes
an independent native observation and one measured `MINI/G0`
`BEGIN_IMMEDIATE` atomic latest-state read. The atomic reader selects one
frozen `FINAL_ACTIVATION_REGISTERED` historical anchor, carrying the exact
`final_activation_record_digest` and
`final_activation_registration_receipt_digest`, only as provenance; it does
not itself satisfy current validation eligibility. The registration admission
requires a fresh final-activation status event immediately followed by its
`SECTOR14_LOCAL_TEE_LIVE` event under the exact current-head CAS. A preinserted
LIVE row or any interposed local event fails closed. The signed status binds
the current attestation/AEN floor independently; the local SQLite chain is
physical predecessor `L` → status event `L+1` → LIVE `L+2`. The reader then selects one
canonical latest local source by ledger-event order:
`GREEN_AGGREGATE`, `ADMITTED_GREEN_TRIAD_BLOCKED`,
`ADMITTED_NON_GREEN_TRIAD`, or `AGGREGATE_GAP`.

`GREEN_AGGREGATE` alone can proceed to same-slot clock/finality checks and
`CURRENT_LIVE_GREEN`. The blocked-green, non-green, and gap branches are
durable red inputs and do not demand or reuse finality from a different slot.
The snapshot carries historical finalized-aggregate/finality digests separately
for continuity; they never repair a later non-green source. A current-boot,
fresh `RECOVERED` runtime-health observation is also required for green.
`DRIFTED`, `UNKNOWN`, stale, or cross-boot health observations are red. A
stale activation row cannot keep the system green.

`LATEST_GREEN_AGGREGATE_FINALITY_PENDING` applies only when the latest source is
`GREEN_AGGREGATE` and its complete current publication/finality set is wholly
absent. All five current timing fields are then null and that token is first.
A partial timing/finality set fails closed. A complete set can still be durable
red for late finality, boot-domain mismatch, or expired local triad. RED reason
tokens are evidence assertions, not discretionary labels. Immutable cutover
convergence is never
rewritten by this check: post-cutover drift/recovery is a separate append-only
runtime-health chain.

For a current decision, G0 first records the `CURRENT_LIVE_QUERY`
authorization/status, appends the signed snapshot as the next ledger event, and
then appends the decision as the direct next event under the exact
snapshot-CAS. Any interposed source, gap, failure, runtime-health,
authorization, binding, or finality event invalidates adjacency and requires a
new atomic read. Every snapshot-relevant mutation is first applied only while
its own G0 ledger event is current head.

Only `CURRENT_LIVE_QUERY` may use the signed status
`AUTHORIZATIONS_INACTIVE`, and only to describe exact latest
`ACTIVE|EXPIRED|REVOKED` authorization projections. The resulting receipt uses
disposition `NON_AUTHORIZING_HEALTH_FAILURE`. It licenses no signature,
publication, green admission, or legacy fallback.

`RED_DEADLINE_MISSED` is the watchdog/deadline-inspector terminal for an
overdue slot. Once the gap receipt is admitted, the slot terminal is
`RED_GAP`, while each affected root's local state is `LOCAL_HW_RED`. These are
different scopes, not aliases for additional signed-payload states.

## Sleep and late wake

The continuous clock includes sleep. On wake, compute how many deadlines have
passed. Emit one gap receipt with the first/last missed sequences and exact
observed tick, mark red, and schedule the next future deadline. Do not loop
through fabricated historical attestations.

The next valid current slot does not delete the gap. A separate Owner policy
determines whether current operation may continue while historical completeness
remains red.

## Stale execution binding recovery

If the coordinator has already obtained a valid due-time execution binding but
cannot complete its atomic triad admission before `deadline + allowed lateness`,
it must not resume by signing a late envelope or rewriting an existing partial.
Under the G0 writer lock it creates exactly one
`STALE_EXECUTION_BINDING_RED_GAP_DURABLY_CLOSED` closure. The closure binds the
consumed directive/admission/execution/provenance digests, every persisted
partial (or an explicit absence), three exact root gaps, the aggregate gap, and
the successor directive and its exact durable-admission receipt on the original
absolute cadence. Its distinct G0 admission validates the consumed→successor
CAS, binding/boot/AEN joins, and every root gap's predecessor continuity. It
advances cadence once, emits no public commitment, and is idempotent only for
byte-identical closure evidence. A later real slot may recover current green,
but it does not erase the closure or any gap history.

## Reboot or power loss

No proof exists while the Mac is off. On restart:

1. wait for the bound service account's first unlock if required by the key's
   accessibility class;
2. read the latest trusted finalized Cosmos commitment and compare it to local
   AEN history;
3. verify the enrolled SEP public-key fingerprint has not changed;
4. create a digest-bound boot-transition and gap/restart receipt linking the
   prior final commitment to the new boot/session/tick/AEN head, even if the
   reboot occurred between nominal deadlines;
5. record any actually elapsed schedule intervals as missed; and
6. run a fresh immediate slot, which is necessarily
   `LOCAL_HW_DEGRADED` or `LOCAL_HW_RED` rather than green.

Only a subsequent real production cadence slot after the reboot may restore
`LOCAL_HW_GREEN`, and only if it is on time and every other local gate passes.
The reboot transition and gap/restart record remain in history.

The G0-admitted transition supplies the new cadence boot/anchor to the durable
directive floor; the later due-time execution-binding receipt supplies current
AEN/finality. It does not rewrite the immutable runtime binding or require a
new Owner ceremony merely for a normal reboot.

An older or divergent local predecessor is
`QUARANTINED_LOCAL_ROLLBACK`. Never automatically choose the local copy or
rewrite the public commitment.

## Interrupted two-phase cutover

Treat SQLite as the authoritative cutover boundary; do not pretend its
transaction includes files or processes.

Any recovery connection must first pass the SQLite connection gate above.
Never use replace-style SQL to force a PREPARED, convergence, control, event,
or activation row through a conflict. Resume only by verifying the exact
existing bytes or appending the contract's typed forward-successor receipt.

- With an admitted `sector14_cutover_preparations` row but no committed ENFORCED
  control row, the predecessor remains authoritative. Verify the preparation
  digest/event and every named byte, then resume or abandon that same candidate.
- Once the ENFORCED database transaction commits, predecessor freshness is
  diagnostic-only even if the launchd switch has not completed. Stop effects
  as `RED_CUTOVER_RUNTIME_MISMATCH`, read the exact database preparation digest
  and runtime pointer, and finish loading/postchecking those bytes.
- Never repair an ambiguous boundary by choosing whichever plist happens to be
  loaded, reverting the database to STAGED, or re-enabling legacy freshness.
- If a prepared runtime, plist, adapter, Node executable, evaluator, or digest
  has changed, quarantine the candidate. C0 proposes recovery, A0 audits the
  bytes and history, G0 records the successor/incident, and Owner authority is
  obtained where the constitutional scope changes.
- Append the typed `sector14_cutover_convergence_receipts` row only after both
  launchd jobs, their actual arguments, adapter custody, Docker verifier, and
  database ENFORCED pointer are observed. Advance to `CONVERGED` only for exact
  equality. After a first mismatch receipt, only the contract's linked
  sequence-2 forward-recovery receipt may converge the same preparation.

## Coordinator or watchdog failure

- If the coordinator dies, launchd may restart it. The watchdog may observe an
  overdue or absent root state, but it does not prove or journal the process
  interruption itself. A missed deadline stays missed.
- If the watchdog invocation fails, the packaged coordinator has no reciprocal
  channel that records that fact. The bound production service-health/evidence
  adapter must make the missing/stale watchdog observation non-green; otherwise
  activation is blocked. The next launchd invocation may recover observation,
  but cannot erase a missed deadline.
- The packaged coordinator job uses unconditional `KeepAlive=true` with a
  300-second `ThrottleInterval`; a clean or null daemon return is a typed
  failure and is relaunched after the throttle. Deliberate maintenance uses
  exact `bootout`/`bootstrap`. The watchdog reports red observations but does
  not restart or quarantine a process.
- Packaged stdout/stderr are `/dev/null`. No implemented log-rotation or crash-
  loop quarantine is claimed. Durable typed AEN receipts—not console logs—carry
  evidence. If operators later enable file logs, they must first adopt bounded
  rotation and privacy rules.

## Docker verifier unavailable

If PRECHECK is unavailable, the signing gateway must not sign. If POSTCHECK is
unavailable, the signed wrapper may be stored as pending evidence, but G0 must
not admit it as local green or release a public transaction. When the exact
pinned verifier returns, it may verify the current unexpired slot. An expired
slot is not revived.

Rebuilding the image changes its digest and therefore requires C0 validation,
A0 audit, and G0 binding update under a WRITE_FORWARD component successor.

## Chain unavailable or ambiguous

Preserve the separately computed `LOCAL_HW_*` evidence and mark chain finality
pending/failed. Retries use the exact
already-approved transaction bytes or a formally replaced transaction under
Sector 12.5; they do not reauthor the payload silently. Account-sequence,
expiry, timeout-height, fee, or signer changes require a new exact transaction
admission.

If finality evidence conflicts across RPCs or light-client verification fails,
quarantine the chain dimension. Validator count is not voting power, and four
nodes do not imply a fixed three-of-four threshold unless the bound validator
powers establish that fact.

## Authorization expiry or revocation

The activation and standing-publication grants are both finite capabilities.
The coordinator revalidates a fresh G0 authorization-status wrapper before a
slot and immediately before its atomic commit. If either grant is expired,
revoked, stale, non-`APPROVE`/non-`ACTIVE`, request-mismatched, or cannot be
evaluated against trustworthy UTC, record
`ENFORCEMENT_AUTHORIZATION_EXPIRED`, `ENFORCEMENT_AUTHORIZATION_REVOKED`, or
`ENFORCEMENT_AUTHORIZATION_STATUS_INVALID` as applicable, perform no new
SEP/AEN/Cosmos effect, and compute red. Keep prior receipts as history, but do
not treat them as current and do not reactivate legacy challenge/echo. Renewal
is a fresh Owner/AEN authorization ceremony bound to the same or a declared
successor scope.

Final-record validation and registration each require purpose
`FINAL_ACTIVATION` for the exact canonical record digest. Registration must use
a different, later same-boot status receipt and native observation sampled
inside its own `BEGIN_IMMEDIATE` transaction. If validation succeeds but
registration crashes before commit, retry only the byte-identical record and
validation receipt through the measured registration authority; it resamples
authorization/time and either commits idempotently or fails closed. Never
insert a row manually or replay the validation lease.

## Measurement drift

Any changed Node runtime executable/code requirement, adapter byte or custody
mode/owner, other executable, plist, policy, binding, package manifest, Docker
image, root endpoint, AEN schema, or public-projection contract makes the next
slot red. Agents must not update their own golden measurements. C0 proposes a
versioned change, A0 audits the new bytes, G0 writes a successor binding, roots
approve their domains, and the Owner adopts it.

Changing mutable project content is not automatically a signer/coordinator-binary drift.
Sector 14 measures only the exact component set defined by policy; it does not
rehash the entire corpus, source tree, RASe output, or model weights hourly.

## Key loss, mismatch, and rotation

An absent or mismatched key is never auto-created. Disable effects, preserve the
last trusted public key and chain anchor, and enter
`QUARANTINED_KEY_IDENTITY`.

Rotation requires a fresh Owner ceremony:

1. state reason and predecessor fingerprint;
2. generate a new SEP P-256 key under a new tag;
3. sign a cross-certification record with the old key when available;
4. obtain all Mini root adoption/custody records and independent audit;
5. finalize a chain rotation commitment;
6. activate the new binding only after finality; and
7. retain the old public key and evidence for historical verification.

Deleting a key or retiring its tag occurs only after the Owner confirms that no
recovery/verification path requires it. Removal is destructive and separate
from activation.

## Suspected privileged-host compromise

Sector 14 cannot prove itself safe after a privileged-host compromise. Stop
automated signing/publication, preserve off-host chain evidence, record the
incident from a trusted device, and enter `QUARANTINED_HOST_COMPROMISE`.
Recovery requires trusted macOS restoration, security-policy verification,
fresh package installation, key rotation, local-versus-chain reconciliation,
and a new activation record. A new SEP signature from the suspected host is not
sufficient recovery evidence.

## Evidence retention

- Keep all three root envelopes, verifier receipts, AEN events,
  activation/enforcement records, gap/reboot/incident records, and public
  finality proofs append-only in their owning durable AEN/archive stores.
- Treat the local spool only as bounded transport: 256 MiB, 2,048 objects, and
  a 72-hour age threshold that begins only after both durable G0/AEN admission
  and archive-copy receipts exist. Never prune pending, failed, unadmitted, or
  sole-copy evidence.
- At a spool cap or disk-pressure threshold, stop new attestations and emit
  `RED_DISK_PRESSURE`. Do not silently evict, compress away required bytes, or
  increase limits automatically.
- Backups may contain public keys and full evidence but never an export of the
  SEP private key (which Sector 14 cannot export).
- Verify backups against public commitments before relying on them.
- Public records remain minimal and nonsecret.
- Never prune the only copy of a record needed to verify the current chain of
  custody.
