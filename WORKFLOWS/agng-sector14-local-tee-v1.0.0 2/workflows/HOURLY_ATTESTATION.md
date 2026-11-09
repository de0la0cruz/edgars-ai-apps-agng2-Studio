# Hourly attestation workflow

## Slot inputs

Each `slot_id` is unique. Its immutable durable directive binds the schedule,
host/boot, stable policy/host/writer/key identifiers, and predecessor
AEN/finality floors; it is not a current-state snapshot. The directive arrives
with a separate G0 admission receipt. At the deadline, a separate G0-signed
execution-binding receipt captures the current AEN epoch/fence/head, current
trusted predecessor finality, current authorization, and native observation.
The slot plan, A0/C0/G0 requests, admission transaction, and successor all join
those exact objects while each root retains its own fresh challenge, sequence,
and previous-attestation digest.

The AEN head is always the pair `aen_event_head_sequence` plus
`aen_event_head_digest`. Fence alone is insufficient because several admitted
events may share one fence. State rejects a lower head sequence and rejects a
different digest at the same sequence.

## Deterministic order

1. **Schedule admission:** call `loadCurrentSlotDirective()` and require exactly
   `{ directive, admission_receipt }`. Validate the immutable directive and its
   protocol `AGNG-SECTOR14-DURABLE-SLOT-DIRECTIVE-ADMISSION/1.0` receipt in
   state `DURABLE_SLOT_DIRECTIVE_ADMITTED_CURRENT`; that receipt must prove the
   predecessor-head → advancement-event → directive-admission-event →
   post-admission-head lineage. A bare directive is invalid.
2. **Due-time execution binding:** wait using native continuous time until the
   directive deadline, then call
   `bindPendingDirectiveForExecution({directiveDigest})`. In one G0
   `BEGIN_IMMEDIATE` snapshot, select the canonical latest eligible finality
   by ledger-event order, sample current AEN/chain/auth state, and return an
   exact-PEM Ed25519-signed
   `AGNG-SECTOR14-SLOT-EXECUTION-BINDING/1.0` receipt in state
   `SLOT_EXECUTION_BINDING_AUTHENTICATED_CURRENT`. The method returns exactly
   `{ receipt, provenance_evidence }`. Its
   `finality_provenance` is exactly `ADOPTED_ANCHOR_BOOTSTRAP` or
   `SECTOR14_VALIDATED_FINALITY`; anchor fallback is permanently forbidden
   after an eligible Sector 14 finality exists, and a malformed newer finality
   fails closed. Validate the full external `provenance_evidence` behind every
   digest: the ancestry admission plus either the adopted anchor/validation/
   adoption set or the aggregate/finalized/projection/raw Sector 12.5/signed
   validation/G0-admission set. The provenance also carries the complete
   signed `slot_start_authorization_status_receipt` and exact latest
   authorization-state events. Verify `SLOT_START/DURABLE_SLOT_DIRECTIVE`,
   same boot, checked monotonic time no later than execution and at most 300
   seconds earlier, UTC ordering, and finite unrevoked authority still valid at
   execution. Bind the exact host binding ID, measured finality-adapter
   executable/configuration, and verification-key fingerprint.
3. **Deadline and authorization:** take a post-call native observation; require
   the same boot, require the signed observation to be at or after both the
   deadline and pre-call observation and no later than the post-call
   observation, then require the coordinator's later same-boot observation to
   place it within the inclusive 120-second freshness window. Reload the
   authenticated enforcement proof and require the execution receipt's
   `authorization_status_receipt_digest` and
   `enforcement_admission_record_digest` to join the exact current
   `SLOT_START/DURABLE_SLOT_DIRECTIVE` authority for the directive digest.
4. **Evidence:** collect distinct, fresh endpoint/session/runner/liveness facts
   for all three bound roots and canonicalize one shared evidence manifest.
5. **Per root request:** create A0, C0, and G0 PRECHECK requests with shared
   evidence/policy/slot/continuity fields and distinct root lineage.
6. **Per root PRECHECK:** Docker verifies each unsigned request, shared evidence,
   measurements, predecessor, deadline, and redaction. It emits that root's
   `precheck_receipt` and `PRECHECK_*` state.
7. **Per root signed request:** bind `host_binding_digest`,
   `runtime_binding_digest`, `evidence_manifest_digest`, and
   `verifier_receipt_digest`, then ask SEP to sign the exact
   `AGNG_SORTED_JSON_UTF8_LF_V1` bytes.
8. **Per root envelope:** create immutable `SIGNED` envelope with signed
   request, shared evidence, PRECHECK receipt, signer/public key, and signature.
9. **Per root POSTCHECK:** Docker verifies the final envelope/signature and
   emits an envelope-digest-bound receipt outside the signature.
10. **Per root local state:** compute exactly one of `LOCAL_HW_GREEN`,
   `LOCAL_HW_DEGRADED`, or `LOCAL_HW_RED` and have G0 append exact digests.
11. **Commit-time authorization:** immediately before the atomic G0 append,
    reload the proof and a new status receipt. Expiry, revocation, stale AEN
    head, invalid UTC, or mismatch makes the slot red and withholds the effect.
    This receipt is purpose `SLOT_COMMIT` and type `LOCAL_TRIAD`; the native
    admission clock is sampled inside the same atomic writer transaction.
    Before preparing statements or entering that transaction, with no transaction/savepoint
    active, the production connection executes and
    sets and reads back `PRAGMA foreign_keys=ON` and
    `PRAGMA recursive_triggers=ON` as integer `1`,
    `PRAGMA journal_mode=WAL` as string `wal`,
    `PRAGMA synchronous=FULL` as integer `2`, and
    `PRAGMA busy_timeout=5000` as integer `5000`. Exact
    `sqliteConnectionGuards` additionally require `journalMode:'wal'`,
    `synchronous:'FULL'`, `synchronousValue:2`, `busyTimeoutMs:5000`, and
    `verifiedEveryTransaction:true`. Any missing marker or readback is
    `SQLITE_CONNECTION_BOOTSTRAP_GUARD_FAILED` and admits no slot or successor.
    `commitSlotAdmissions` then compare-and-swaps the exact pending
    `slotDirectiveDigest`; its guard carries
    `require_pending_slot_directive_cas: true` plus the same
    `slot_directive_digest`, `slot_directive_admission_receipt_digest`, and
    `slot_execution_binding_receipt_digest`, and
    `slot_execution_provenance_evidence_digest`. It also exact-joins the execution
    receipt's current AEN head, `sector12_5_binding_digest`,
    `finality_ancestry_validation_admission_digest`, and canonical
    `finality_provenance` digest. The G0 transaction must recheck canonical
    latest extension/no-conflict and advance the successor in the same commit.
    A pragma failure, directive/receipt substitution, stale or skipped finality,
    malformed newer finality, or early successor advance admits no slot.
    `REPLACE`, `INSERT OR REPLACE`, and
    `ON CONFLICT ... DO UPDATE` are forbidden retry mechanisms for append-only
    records; a retry verifies byte-identical existing evidence.
12. **Aggregate:** require exactly A0/C0/G0, common shared fields, synchronized
   sequence/deadline, and three `LOCAL_HW_GREEN` results. G0 forms the nonsecret
   aggregate; it is not SEP-signed.
13. **Chain:** Mini signs the exact aggregate under the standing policy;
    Sector 12.5 handles broadcast and the adopted digest-pinned validator
    verifies the complete finality artifact set. Its signed typed validation is
    admitted through G0 before `CHAIN_FINAL`. Publication authorization is
    purpose `PUBLICATION_RELEASE`, type `SECTOR12_5_PUBLICATION_RELEASE`, and
    binds the exact signed-`TxRaw` release subject. Preserve the raw receipt's
    `observedAtUtc` and uppercase `txHash`; the derived projection cannot replace
    it. The policy's 1,800-second deadline is enforced by a typed timing receipt
    and measured adapter/SQL join. Late/cross-boot cryptographic finality remains
    historical `CHAIN_FINAL_GREEN`, but overall/current LIVE is red.

The three host-signed root envelopes are automated logical binding/liveness
evidence. They do not assert hourly model approvals or three independent root
signatures.

The execution-binding Ed25519 receipt is G0 custody evidence over a current
database snapshot; it is not a fourth root approval, a SEP envelope, or a
claim that the G0 adapter/database is protected from privileged compromise.
Direct database or G0-key custody remains a privileged boundary.

## No circular proof

Each signed request includes its PRECHECK receipt digest because PRECHECK exists
before signing. POSTCHECK verifies the final root envelope and therefore cannot
be inside that envelope without a circular digest. AEN admission binds both by
storing their separate exact digests.

## Late or incomplete slot

Any root-specific request may explicitly report degraded/red evidence. If one
root cannot produce a signed envelope at all, or PRECHECK cannot run, the
watchdog emits a typed observation and the G0/AEN path records the corresponding
gap/failure outside the missing hardware envelope.
It is forbidden to forge a root record, reuse a prior record, or form an
aggregate that claims the missing root.

If a valid signed red/degraded envelope exists, preserve it as evidence. A
hardware signature authenticates the bytes; it does not turn their status
green.

A local-green aggregate that finalizes after the adopted finality deadline
remains historical local evidence; late finality cannot retroactively make its
hourly overall state green.

## Interrupted execution and reboot reanchor

Every root's predecessor is typed: `GENESIS`, `ADMITTED_ATTESTATION`, or
`ROOT_GAP`, with the exact predecessor digest and slot. Do not collapse a gap
into an attestation or omit its continuity edge.

If execution has a due-time binding but remains incomplete after the allowed
lateness, G0 atomically admits a stale-binding closure after it has admitted the
absolute-cadence successor directive. The closure preserves all existing
partial evidence, creates the exact three root gaps plus aggregate gap, binds
the consumed→successor CAS, and contains no public commitment. It cannot invoke
SEP to manufacture a late replacement. Exact replay is allowed only for the
same canonical closure.

Its state is exactly `STALE_EXECUTION_BINDING_RED_GAP_DURABLY_CLOSED` and its
separate G0 admission is required after successor directive admission; neither
the closure nor an earlier partial can be repurposed as a public commitment.
This recovery path is an activation prerequisite, not a SQLite-v4 capability:
the production adapter must own and prove
`closeStaleSlotDirectiveGapAtomic`. If it cannot, the native path fails closed
with `SECTOR14_STALE_CLOSURE_REQUIRES_ADAPTER_OWNED_ATOMIC_PRIMITIVE`; it writes
no durable root-state, plan, or partial-projection substitute.

On a boot change, the measured G0 provider must create and validate the
schema-bound boot-transition reanchor bundle and its distinct G0 admission.
It carries the previous typed root-continuity map and binds the fresh-boot
successor directive/admission. It is the only way to reanchor a stale prior-boot
directive; callers cannot supply a replacement schedule or continuity view.
The slot source accepts only that exact returned successor directive/admission;
any substitution is `BOOT_TRANSITION_REANCHOR_SUCCESSOR_SUBSTITUTION`.
This is a production-adapter activation gate: it must prove
`atomicBootTransitionReanchor` and
`reanchorAfterBootTransition(...)` with the exact bundle/admission CAS. SQLite
v4 does not claim native reanchor custody; an unavailable primitive fails
closed as `SECTOR14_BOOT_REANCHOR_REQUIRES_ADAPTER_OWNED_ATOMIC_PRIMITIVE`.

Current status selects the newest canonical source across
`GREEN_AGGREGATE`, `ADMITTED_GREEN_TRIAD_BLOCKED`,
`ADMITTED_NON_GREEN_TRIAD`, and `AGGREGATE_GAP`. Only `GREEN_AGGREGATE` enters
same-slot finality validation; without full finality it is durable red as
`LATEST_GREEN_AGGREGATE_FINALITY_PENDING`. Historical finality never repairs a
later non-green source.
