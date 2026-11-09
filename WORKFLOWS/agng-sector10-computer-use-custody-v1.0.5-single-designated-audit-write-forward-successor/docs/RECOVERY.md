# Recovery

## Governing rule

Recovery is defined before execution. A generic retry is forbidden.

```text
timeout | silence | process exit | lost focus | lease expiry
does not imply KNOWN_NONCOMMIT
```

Every effectful operation declares a last safe point and first effect point.
After the first effect point, missing terminal evidence produces
`UNKNOWN_QUARANTINED` until an independent observer establishes the outcome.

## Journal recovery

On startup, `custodyd`:

1. opens the exact configured journal directory without following symlinks;
2. verifies permissions, record framing, canonical JSON, sequence continuity,
   previous-hash links, event hashes and the exact projected local head;
3. validates every journal-bound `SECTOR10_ENGINE_STATE_CHECKPOINT_REF`, reads
   the exact private content-addressed sidecar, verifies canonical bytes,
   filename, byte length and digest, and restores the newest valid engine
   snapshot; it reconstructs durable command-ID receipts from the verified
   event chain, advances to a fresh boot
   ID, and places every formerly offered/active/draining/reading-back lease in
   recovery with successor fences;
4. refuses mutation if an event is malformed, a sequence is missing, a hash
   link differs, an unexpected directory entry exists, or the projected local
   head differs; and
5. returns the exact typed journal/broker error for a read-only recovery
   evidence package.

Every engine snapshot includes `configCanonicalSha256`, and restore requires
exact equality with the loaded config. The shadow journal and each ACTIVE
successor journal are separate namespaces. An ACTIVE compiler derives
`journal-active/<activation-record-sha256>`; it never copies or reinterprets
shadow leases/queues as executable state. A same-config ACTIVE restart does
preserve pending/unknown facts, while a cross-config snapshot is rejected.

Engine-state sidecars are bounded to 16 MiB. The latest and predecessor
references are retained; pruning occurs only after a successor event/head is
durable. When canonical state reaches the 75% reserve, status reports
`ENGINE_STATE_CAPACITY_RESERVE` and the broker rejects operations that can grow
custody state. It deliberately continues to admit closure, independent
readback, reconciliation, expiry and completion of an already-precommitted
handoff. Operators drain/reconcile and archive through a fresh work order;
deleting a sidecar or event to reclaim space is forbidden.

During service life, expiry is driven by the broker's bounded internal sweep,
serialized with command dispatch and journaled only when state changes. A root
`TICK` is useful for a deterministic fixture or diagnostic but is not the
availability mechanism. Broker shutdown clears the timer and awaits the
serialized tail so an expiry transition cannot be abandoned halfway through.

The v1 local journal is hash chained, not independently immutable or itself
Ed25519-signed. A same-UID actor able to rewrite the entire journal could also
recompute its local chain. C0/G0 must offer each closed head to AEN and A0 for
independent anchoring; until a matching external anchor exists, describe the
chain only as locally tamper-evident. The broker does verify ACTIVE command
signatures before committing their digests and receipts, but that is not a
journal-file signature.

It never truncates, renumbers, overwrites, or guesses past a bad tail. Repair is
a separately authorized successor journal referencing the old head and exact
recovery evidence.

## Crash classes

| Crash point | Recovery |
|---|---|
| before offer/accept commit | no ACTIVE lease; replay the same signed command returns the original rejection/queue/offer/accept receipt or a typed duplicate |
| after signed ACCEPT commits ACTIVE, before action starts | verify no first-effect event and factual target; close `KNOWN_NONCOMMIT` only with evidence |
| after first effect point, before result | quarantine all resources; perform separate read-only reconciliation |
| after decisive observation, before readback precommit | repeat only the read-only observation, then submit a fresh signed independent readback; never redo the effect |
| after readback precommit, before close append | on the same broker boot, exact command replay recovers the precommit; after restart it is expired-safe known noncommit and a distinct root must perform a fresh observation/readback precommit; never reuse the old receipt or redo the effect |
| after close | idempotent replay returns the sealed terminal and cannot reopen the lease |
| W3 crash before `SECTOR10_ACTUATOR_BUILD_ARTIFACT` | no fixed executable path is written; a fresh still-current materialization admission may start a new build attempt |
| W3 crash after build-artifact seal, before/between fixed writes | verify the exact record and content-addressed signed bytes, rerun lipo on those sealed bytes, and resume no-clobber fixed writes; never rebuild or substitute a new Mach-O |
| after W7 bootout, before exact ACTIVE broker terminal | preserve `SECTOR10_ACTIVE_CUTOVER_RECOVERY_RECEIPT`; terminal is `ACTIVE_CUTOVER_OUTCOME_UNKNOWN_RECONCILIATION_REQUIRED`, blind retry is false, and a fresh Owner/AEN reconciliation must establish which service/config is live |
| after exact ACTIVE success receipt, during cutover-lock release | preserve `SECTOR10_ACTIVE_CUTOVER_LOCK_CLEANUP_RECEIPT`; ACTIVE is established, repeat cutover is forbidden, and a fresh Owner/AEN work order reconciles only the exact retained/replaced singleton |

For every signed mutation, `commandId` and the canonical envelope digest are a
durable pair. After restart, exact replay must return the original receipt and
journal head without running the operation. Same ID plus divergent bytes must
return `COMMAND_ID_REUSE_CONFLICT_QUARANTINED`; it is not an invitation to
repair the payload or allocate a successor ID automatically.

## Authorized reconciliation

A `RECONCILE` payload conforms to `schemas/reconcile-command.schema.json` and
binds `recoveryRootId`, `recoveryEndpointId`, `recoveryIssuerSha256`, and
`aenRecoveryBindingSha256` in addition to the lease, outcome, and exact
`readbackId`/`readbackReceiptSha256` of a current unconsumed independent
precommit. Before reconciliation, a configured/AEN root distinct from the original
lease holder signs `SUBMIT_READBACK`, binding current epoch, original
intent/expected poststate, exact resource/integer-fence vector, factual result,
independence evidence and AEN evidence. The signed RECONCILE envelope actor
must equal that recovery root/endpoint. Schema validity is insufficient: the
root independently verifies that the AEN recovery task, epoch and fence are
current. This distinct office is a procedural/AEN fact; a same-UID signature
alone does not establish hostile verifier isolation. Reconciliation may
establish only `KNOWN_NONCOMMIT` or `COMMITTED`; until its journal commit, the
quarantine remains.

WRITE_FORWARD requires successor and predecessor consent. The exact successor
first signs `PREPARE_HANDOFF_SUCCESSOR`; this produces a bounded non-custodial
precommit bound to the full claim and signed-envelope digest. The current
predecessor later signs `ATOMIC_HANDOFF`, binding that precommit plus its own
checkpoint and a separately signed, current-boot independent readback ID and
receipt digest. A0, C0, G0, Sector 9 transport, or an installer cannot
sign for either holder. Broker restart closes an unconsumed successor precommit
as known noncommit and invalidates an in-flight predecessor into recovery; it
does not silently complete the handoff.

## GUI recovery

On actuator crash, event-tap disable, focus loss, lock/sleep, console switch,
display change, or Owner input:

- stop/assume stopped event emission without inferring target state;
- capture fresh non-mutating focus and target evidence if permitted;
- preserve the broker-established state: all durably posted batches may enter
  `READING_BACK`; a partial report enters `UNKNOWN_QUARANTINED`; an unresolved
  one-shot reservation remains unknown until recovery; never force a state from
  the actuator's local belief;
- establish `COMMITTED` or `KNOWN_NONCOMMIT` through the declared predicate;
- otherwise quarantine GUI plus any dependent clipboard/terminal/effect
  resource; and
- require a fresh claim/fence after reconciliation.

Never “restore focus” or press Escape as recovery before obtaining new custody;
those are themselves effects.

An unused holder-signed actuation authorization is drained as
`CANCELLED_KNOWN_NONCOMMIT` when its lease closes/expires or the broker
restarts. That cancellation applies only before any batch reservation/effect
window; it must not be used to relabel a posted or unresolved event batch as
noncommit.

Ordinary independently read-back closure records actuation status `CLOSED`
only when every authorized batch exists and remains
`POSTED_AWAITING_READBACK`. Recovery closure instead records
`RECONCILED_CLOSED`, consumes the authorization as `CONSUMED_CLOSED`, releases
the lease, and permits only `KNOWN_NONCOMMIT` or `COMMITTED`; it cannot make a
partial or unknown batch vector look like a completely posted ordinary
actuation.

## Clipboard recovery model

Sector 10 v1 never performs a live pasteboard action, so a live clipboard
effect attributed to its actuator is a security finding and remains outside the
v1 executor. W4 simulates the future recovery rule: on nonce/change-count
mismatch, do not restore or clear; establish target poststate independently and
record lost ownership. Simulation cannot unpark a live clipboard path.

## Process recovery

Signals are effects. Validate exact PID, process-group ID, start time/ancestry,
and operation ID before signaling to avoid PID reuse. Send the least severe
declared signal, await bounded readback, and escalate only through a successor
recovery operation. `kill -9`, process-name matching, and broad `pkill` are not
automatic recovery paths.

Active cutover is likewise state-sensitive. Before stopping shadow, prove both
the exact quiescent CANDIDATE broker status and the launchd config path. An
unreadable or mismatched predecessor is a pre-effect stop, not a reason to
bootout by label. A retry that discovers the exact intended ACTIVE config
already current returns `ACTIVE_RUNTIME_ALREADY_CURRENT` without restart or
fence invalidation; a different ACTIVE config requires explicit recovery.

The deterministic no-clobber cutover singleton serializes the seam. A live
owner stops a duplicate before predecessor readback. A dead owner yields
`ACTIVE_CUTOVER_LOCK_STALE_RECONCILIATION_REQUIRED`; no process removes that
record by PID guess. Materialization merely stages ACTIVE bytes and the
successor plist; after C0/A0 review, G0 must obtain and sign a distinct fresh
`sector10-g0-active-start` admission. After exact shadow drain, the installer
backs up the expected shadow plist, atomically replaces the one canonical
LaunchAgent with the staged ACTIVE bytes, seals the replacement digest and
start-admission proof, then commits `SECTOR10_ACTIVE_START_PERMIT` before
bootstrap. That content-addressed permit—not the expired materialization or
start admission—is the bounded restart basis until a prior successful cutover
proof exists. The ACTIVE process re-verifies package, candidate, signed
authorization, four keys, both G0 admission lineages, state-owned inputs,
permit and proof pointers before journal mutation.

If post-bootout recovery-receipt publication itself fails, stop at
`ACTIVE_CUTOVER_RECOVERY_PUBLICATION_FAILED_STATE_RETAINED`; retain the lock
and observed filesystem/process state. If ACTIVE success is known but the
lock-cleanup receipt cannot be published, stop at
`ACTIVE_CUTOVER_LOCK_CLEANUP_PUBLICATION_FAILED`; do not repeat cutover.

This v1 package has no executable stale-lock retirement or post-unknown
service reconciliation command. Those are explicit parked manual/read-only
work-order rows. Do not improvise `rm`, `launchctl`, or a second start as
recovery.

## External-effect recovery

For a quarantined `EXTERNAL_EFFECT` instance:

1. retain the consumed AEN/Owner one-shot and Sector 10 fence history;
2. prohibit retry and new execution claims for the request/idempotency key;
3. open a read-only AEN reconciliation task;
4. query the exact authoritative target using its specified terminal profile;
5. bind the response to target, bytes/digest, request ID and freshness; and
6. resolve only to `KNOWN_NONCOMMIT` or `COMMITTED`.

Cosmos needs inclusion/height/AppHash, not merely a tx hash. Supabase needs the
exact schema/data/control-plane readback. Netlify needs the exact deploy/site
context and public release digest. Provider generation needs provider/request
provenance or a known non-charge/non-result response.

## Proof inventory and deliberately parked rows

The executable pre-W7 W6 proof is exactly the case catalog sealed by
`scripts/run-w6-host-proof.mjs` and returned in
`AGNG_SECTOR10_W6_HOST_PROOF_RECEIPT`: 42 substantive engine/journal/broker-
model/privacy cases plus `temporary_state_removed`. Its receipt binds every
case ID/category/evidence digest and the complete `caseCatalogSha256`. It proves
only those local, disposable, non-effectful cases. Separate package unit tests
support source correctness but are not host evidence for an omitted case.

W6 does **not** execute native LIVE actuation, event-tap/Owner-input abort,
focus/display failure after event posting, Agentastic restart/UUID change,
sleep/wake, screen lock, console-user switch, real broker-process death at each
filesystem boundary, live pasteboard mutation, provider timeout, external
effect, or production rollback. Nor may a generic green W6 receipt be read as
proof of those rows. Their state is `LIVE_HOST_RECOVERY_ROWS_PARKED`.

After fresh W7 cutover, the exact non-destructive holder-authorized fixture and
independent readback may close only the live path it actually exercises. Any
additional applicable host/live recovery row needs a separately admitted
Owner/AEN work order and independent evidence before that resource may be
labeled `MEDIATED`; otherwise its signed matrix row remains
`COOPERATIVE_FENCED` or the resource remains parked. Production effects and
real secrets are always prohibited by Sector 10.

Every drill that is actually run records prestate, injection point, expected
terminal, observed terminal, resource release/reservation state, journal head,
and independent verifier. Missing evidence is a typed unresolved row, never an
inferred pass.
