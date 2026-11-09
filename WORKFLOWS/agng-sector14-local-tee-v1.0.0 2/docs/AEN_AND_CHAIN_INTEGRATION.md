# AEN and Sector 12.5 integration

## One constitutional history

Sector 14 adds typed events and receipts to the existing AEN lineage. It does
not create an attestation ledger beside AEN. Local files used as a spool or
Docker input are rebuildable transport artifacts; their existence is not G0
admission.

The reference coordinator invokes an atomic `commitSlotAdmissions` interface.
In production that interface must be supplied by the bound
`G0_AEN_SINGLE_WRITER_ADMISSION_BOUNDARY` adapter, which revalidates the exact
three root admissions, current epoch/fence/head, PRECHECK/POSTCHECK joins, and
aggregate before appending. The in-memory reference store is test-only and is
not constitutional G0 custody.

The migration records:

- adopted policy, host binding, key enrollment, component measurements, and
  cutover fence;
- hourly shared evidence plus A0/C0/G0 host-signed, root-labeled envelopes;
- Docker PRECHECK receipt, SEP signature, and Docker POSTCHECK receipt;
- G0 registration result;
- gap, boot transition, recovery, key lifecycle, and incident events; and
  public commitment/finality evidence.

Hourly execution records bind the current AEN epoch/fence and previous event
head. The durable slot directive binds predecessor floors and schedule only;
its admission receipt and later due-time execution-binding receipt prove how
that stable directive reached the current AEN/finality view. Existing
append-only/hash-chain triggers and verification remain mandatory.

SQL enforcement is part of custody, not a deployment detail. `ENFORCED` mode
must join the CURRENT host binding to a live Owner authorization whose exact
type is `AEN_ATTESTATION_COMMITMENT_V1` and whose digests bind the adopted
policy, host binding, runtime/public schemas, and Sector 12.5 release contract.
Triggers must prevent mutation/deletion of adopted bytes; supersession is a new
WRITE_FORWARD record. If the predecessor `owner_authorizations` schema cannot
prove type, digest, expiry, and revocation semantics, cutover remains blocked.

That custody begins at connection open. Every production reader and writer
must, outside any transaction/savepoint and before preparing statements, set
and query `PRAGMA foreign_keys=ON` and
`PRAGMA recursive_triggers=ON` as integer `1`, journal mode `WAL` as string
`wal`, synchronous `FULL` as integer `2`, and busy timeout `5000` as integer
`5000`. The exact seven-key guard is reverified before every constitutional
transaction; mismatch is `SQLITE_CONNECTION_BOOTSTRAP_GUARD_FAILED`. The check
is connection-local and repeats after every reopen. No append-only Sector 14 table
may be written with `REPLACE`, `INSERT OR REPLACE`, or
`ON CONFLICT ... DO UPDATE`; conflict recovery compares exact canonical bytes
and digests or appends a typed forward successor. `BEFORE INSERT` collision
guards cover constitutional primary and natural identities independently of
those pragma settings, so a duplicate identity can neither delete/reinsert nor
silently mutate the admitted row.

Current-LIVE loss is also AEN evidence. The measured
`currentLiveDecisionStore` compare-and-swaps the exact latest snapshot and
appends `CURRENT_LIVE_GREEN` or reasoned `CURRENT_LIVE_RED` with a typed
`CURRENT_LIVE_DECISION_DURABLY_ADMITTED` receipt. Only the current-query status
path may encode `AUTHORIZATIONS_INACTIVE` for expected expired/revoked grants;
that permits a non-authorizing red append, never a green/sign/release effect.

## Durable schedule and due-time current binding

The canonical G0 store owns one exact `PENDING` durable directive. It is an
immutable schedule/predecessor-floor object, not permission to reuse the AEN
head or finality that existed when it was created. The provider returns that
object with an
`AGNG-SECTOR14-DURABLE-SLOT-DIRECTIVE-ADMISSION/1.0` receipt in state
`DURABLE_SLOT_DIRECTIVE_ADMITTED_CURRENT`, which joins the predecessor event
head, schedule advancement event, directive-admission event, and resulting AEN
head without a digest cycle.

At the deadline, `bindPendingDirectiveForExecution({directiveDigest})` holds one
G0 `BEGIN_IMMEDIATE` snapshot and returns exactly `{ receipt,
provenance_evidence }`. The receipt is the exact-PEM Ed25519-signed
`AGNG-SECTOR14-SLOT-EXECUTION-BINDING/1.0` wrapper in state
`SLOT_EXECUTION_BINDING_AUTHENTICATED_CURRENT`. It binds the current AEN
epoch/fence/head, current trusted chain height/hash, exact Sector 12.5 binding,
`finality_ancestry_validation_admission_digest`, current
`SLOT_START/DURABLE_SLOT_DIRECTIVE` status, and the enforcement-admission
record. The strict provenance is either:

- `ADOPTED_ANCHOR_BOOTSTRAP`, only while the same snapshot proves no eligible
  Sector 14 validated finality exists and without advancing the adopted
  height/hash; or
- `SECTOR14_VALIDATED_FINALITY`, joining the exact aggregate commitment,
  finalized aggregate, finality projection, full Sector 12.5 receipt, signed
  validation wrapper, and finality-validation admission.

The latest eligible record is selected by canonical G0 ledger-event order. A
newer malformed finality blocks; it cannot be skipped. Once eligible Sector 14
finality exists, the adopted-anchor fallback is permanently unavailable. The
signed wrapper itself is the latest-selection receipt—there is no self-
referential selection digest.

The separate full `provenance_evidence` must validate every signed digest. It
contains the ancestry-validation admission and either the adopted predecessor
anchor plus its validation/adoption objects, or the aggregate, finalized
aggregate, projection, raw full Sector 12.5 receipt, signed validation wrapper,
and G0 finality-validation admission. These exact objects join the host
`binding_id`, measured finality-adapter executable/configuration digests, and
finality verification-key fingerprint. Caller-selected summaries or bare
digest strings cannot pass.

The slot plan, slot record, and atomic guard carry
`slot_directive_admission_receipt_digest` and
`slot_execution_binding_receipt_digest` plus
`slot_execution_provenance_evidence_digest` beside the directive digest. The G0
commit validates their exact AEN/finality/auth joins, rechecks canonical latest
extension and same-sequence/hash nonconflict, compare-and-swaps the pending
directive, and writes its successor in the same transaction. This contract
depends on privileged G0 adapter, database, and Ed25519-key custody; append-only
SQL, exact reviewed bytes, signatures, and canaries narrow that boundary but do
not make it host-compromise resistant.

SQLite v4 has no constitutional SHA-256 implementation and does not compute a
canonical JSON digest. Before any final-record insert, the measured G0 adapter
must validate the exact final schema/joins, canonicalize with
`AGNG_SORTED_JSON_UTF8_LF_V1`, compute the SHA-256, and supply that digest to
the G0 registration event and row. SQL then joins typed JSON fields, digest,
triad/finality rows, and the exact G0 event and enforces append-only custody. A
caller digest accepted by SQL without that measured adapter receipt is not
proof.

The live adapter must reload and validate the G0-authenticated enforcement
proof before each enforced slot and again immediately before its atomic commit.
Both checks bind the exact runtime, host, policy, writer, adapter, SEP
fingerprint, root-adoption receipts, Owner authorization digest, expiry, and
nonrevoked state. The production G0 adapter and SQL gate must independently
join a fresh, append-only authorization-status/revocation record to the same
adopted authorization and CURRENT binding. If the live schema proves only a
foreign key, expiry, or caller boolean and cannot prove nonrevocation, LIVE
activation is blocked. A cached proof, a once-true boolean, or an authorization
that expires/revokes during the slot cannot release an append.

The stable adopted enforcement digest is the canonical digest of its `record`,
not the changing outer wrapper. Every load returns a fresh authentication /
authorization-status receipt; the exact commit-time receipt is stored with the
admission while the proof-record digest remains constant.
The final record's `authorization_status_receipt_digest_sha256` is the digest
of the complete fresh `authentication.authorization_status` object, including
its internal body digest; it is the outer
`authentication.verification_receipt_digest`, not merely the nested body
digest. That receipt also carries both `ACTIVE` status values and a current AEN
event-head sequence/digest at least as new as the slot admission view.

There are two distinct AEN events around the proof. The first is the G0
predecessor authorization event: it binds the activation candidate and is
created without any proof digest. Its digest is then embedded in the proof.
Only a later cutover/adoption event stores the completed proof digest. Reusing
one event for both sides would create a forbidden digest cycle.

Cutover also does not pretend SQLite owns filesystem or process effects. The
exact enforced runtime, Node executable/code requirement, adapters, plists,
and evaluator are frozen under a canonical preparation object whose digest and
G0 event are admitted to `sector14_cutover_preparations`. G0 then commits only
CURRENT/ENFORCED rows, `prepared_cutover_digest`, the runtime pointer/digest,
`runtime_convergence_state='PENDING_POSTCOMMIT'`, and the cutover event.
That commit is immediately fail-closed. Loading and postchecking the prepared
launchd jobs is a separate resumable step whose typed convergence row advances
the control state to `CONVERGED`; a mismatch is
`RED_CUTOVER_RUNTIME_MISMATCH`, never permission to restore legacy freshness.

## Root roles and records in one slot

| Root | Constitutional responsibility outside the host signing loop | Hourly logical evidence rule |
|---|---|---|
| `MINI/C0` | Lead implementation and coordination | Fresh distinct C0 endpoint/session/runner evidence; host-signed envelope has `root_id=C0` and its own lineage |
| `MINI/A0` | Independently audit adoption/cutover and AEN/Cosmos custody | Fresh distinct A0 endpoint/session/runner evidence; host-signed envelope has `root_id=A0` and its own lineage |
| `MINI/G0` | Single-writer register verified results/aggregate | Fresh distinct G0 endpoint/session/runner evidence; host-signed envelope has `root_id=G0` and its own lineage |

Each record uses the already-bound AEN root identity and exact host-qualified
endpoint evidence. The same enrolled host SEP key signs three distinct
root-specific requests; this proves the bound Mini key operation, not three
independent hardware devices, root approvals, or model-behavior attestations.
The aggregate is not SEP-signed.

The root endpoint binding's receipt-verification fingerprint serves separate
custody evidence: G0's verifies the signed aggregate-admission proof and A0/C0
fingerprints bind adoption/audit receipts. It does not make the hourly
endpoint/session/runner liveness object a root-signed or model-signed record.
Those AEN receipts use Ed25519 and bind the exact PEM bytes whose SHA-256 is the
admitted fingerprint; they never reuse the SEP P-256 envelope key or the
separately bound Sector 12.5 P-256 validation key.

## Public commitment transaction

Only `AEN_ATTESTATION_COMMITMENT_V1` is eligible for automated publication under
the standing authorization. A compliant public object contains:

```text
schema + assurance_profile
slot_id + sequence + boot_session_digest
aen_epoch_id + aen_fence
aen_event_head_sequence + aen_event_head_digest
policy_digest + shared evidence_manifest_digest
latest finalized predecessor_chain_anchor
three {root_id, root commitment_digest, local_state} records
chain_state + aggregate_state + aggregate_commitment_digest
```

It excludes all three signed envelopes and every private data class enumerated
in policy. The per-root public commitments are deterministically projected and
audited before G0 forms the aggregate.

## Approval, signing, broadcast, and finality

```mermaid
sequenceDiagram
    participant R as Standing-policy custody gate
    participant S as Mini Cosmos signer
    participant A as Air origin lane
    participant N as Cosmos network
    participant M as Bound Sector 12.5 validator
    R->>S: Exact admitted commitment + Sector 12.5 custody artifacts
    S-->>A: Immutable signed TxRaw + one-shot release
    A->>N: Broadcast exact TxRaw
    N-->>A: CheckTx response
    M->>N: Verify inclusion, execution, readback, header/AppHash
    M-->>R: Chain-final receipt
```

If Air is unavailable, the existing authorized Mini broadcast path may be used.
If Air broadcasts, Sector 12.5 requires the exact originating lane, immutable
TxRaw digest, expiry, one-shot permit, and no byte mutation. Air never receives
the SEP key, Cosmos signing key, or Mini root approval authority.

The three hourly SEP envelopes are not reused as Cosmos approvals. Sector 14
hands the admitted aggregate to the existing Sector 12.5 custody path, which
must supply its exact binding, proposal, approval, release, attempt, and
finality artifacts under the Owner-adopted standing authorization. No new
natural-language or model approval is implied by a root label.

The local SEP signature and Cosmos transaction signature are cryptographically
and constitutionally distinct:

- each SEP signature binds one root-specific request, through its shared
  evidence-manifest digest, to the enrolled Mini key;
- the Cosmos signature authorizes one exact public transaction under existing
  custody; and
- CometBFT finality establishes replicated commitment, not the truth of the
  underlying host measurements.

The finalized chain height/hash/AppHash embedded in a root's signed local
payload is necessarily the latest trusted **predecessor continuity anchor**.
It is not and must never be labeled finality for that current root slot. Only
after all three local root records are admitted can their aggregate be
published; its subsequent inclusion/readback/light-client receipt is stored
separately and may then set the aggregate to `CHAIN_FINAL_GREEN`.

## Finality gate

The host-bound Sector 12.5 finality adapter invokes the already-adopted
`validateFinalityReceipt` path over the exact binding, proposal, root approval,
release, effect-attempt, and finality artifacts. That adapter performs the
actual network, header/validator, AppHash, and application-state verification.
Sector 14's `finalizeAggregate` validates only the resulting typed receipt and
its exact aggregate join; it does not independently run a CometBFT light
client, and caller-supplied booleans alone are never proof. Activation binds the
adapter executable, configuration, trust root, receipt-verification identity,
and validated artifact-set digest.

The full Sector 12.5 receipt remains the authoritative raw artifact. Its exact
camelCase `observedAtUtc`, uppercase raw `txHash`, immutable signed-`TxRaw`
release, and attempt provenance must validate before Sector 14 derives the
projection's `sector12_5_observed_at_utc` and lowercase transaction hash. The
finality-timing receipt binds that raw observation. A caller-supplied timestamp,
hash-only assertion, or normalized projection without the raw receipt is not
proof.

The measured G0 path cryptographically verifies the signed validation wrapper
and aggregate-admission proof before inserting the exact
`sector14_finality_validation_admissions` record. Only that admitted validation
may support the later `CHAIN_FINAL` event. SQLite fields and projections retain
the joins; they do not themselves perform signature or light-client
verification.

Final activation is noncircular. The final record binds only evidence that
already exists: the enforcement-proof record digest, exact admitted root triad
and G0 aggregate-admission event/head, aggregate public commitment, typed
Sector 12.5 finality projection and signed validation wrapper, and the fresh
authorization-status receipts. The measured validator uses a purpose-bound
`FINAL_ACTIVATION` status and native observation to emit
`FINAL_ACTIVATION_VALIDATED_READY_FOR_DISTINCT_G0_REGISTRATION` without a write.
The later `register-final-activation` path enters `BEGIN_IMMEDIATE`, samples a
second same-record authorization and native boot/monotonic/UTC observation,
and uses the exact three `sector14_registration_clock_*` connection guards
inside the transaction that writes the distinct `SECTOR14_LOCAL_TEE_LIVE`
event and final row. Its typed receipt is `FINAL_ACTIVATION_REGISTERED`; the
validation authorization cannot be replayed for registration. The final record
never embeds the digest of that distinct event or either post-record receipt.
It also binds the manifested candidate-policy digest, the status-only active
policy digest, and the adopted final-activation schema digest. The schema
digest must already join `measurements.final_activation_schema_digest` to
`host_binding.components.final_activation_schema_digest_sha256`.

`CHAIN_FINAL_GREEN` requires all of:

1. exact chain ID and transaction bytes/digest;
2. committed transaction inclusion;
3. code-zero application execution;
4. expected application state readback or Merkle proof against AppHash;
5. verified header/validator-set continuity from an adopted trusted header;
6. expected attestation digest/sequence/public predecessor in state; and
7. no conflicting light-client evidence.

The policy also sets a 1,800-second finality deadline from the local admission
monotonic sample. The exact boundary is on time; one nanosecond later is
`LATE`, and a changed boot domain is `CLOCK_DOMAIN_CHANGED`. Cryptographically
valid finality remains historical `CHAIN_FINAL_GREEN` in either non-on-time
case, but cannot retroactively establish hourly/current LIVE green. The typed
timing receipt and measured adapter/SQL join are mandatory.

Synchronous broadcast reports CheckTx and cannot close this gate. The voting
threshold is greater than two-thirds of voting power; node count alone is not
the threshold.

## Local versus chain status

| Local | Chain | Computed result |
|---|---|---|
| valid/current | final/on-time | `CURRENT_LIVE_GREEN` if final activation is validated/registered and every current authorization/convergence gate passes |
| valid/current | pending within deadline | `LOCAL_HW_GREEN` + chain pending |
| valid/current | late, cross-boot, overdue, or unavailable | historical local/finality evidence is preserved; current decision is `CURRENT_LIVE_RED` |
| invalid, missing, stale, or gap | any | corresponding local `RED_`/`QUARANTINED_`; chain cannot repair it |
| any | conflicting/invalid | `QUARANTINED_CHAIN` |

No public commitment changes source, canon, a registry, a generation folder, a
Sector 13 graph, or a local AEN file. It commits to evidence only.

## Current-source and finality separation

`CURRENT_LIVE` does not select a historical finality receipt as its local
source. In one G0 ledger order it selects the newest of four source classes:
`GREEN_AGGREGATE`, `ADMITTED_GREEN_TRIAD_BLOCKED`,
`ADMITTED_NON_GREEN_TRIAD`, and `AGGREGATE_GAP`. The snapshot stores the
historical finalized aggregate and finality-validation admission separately for
continuity. The adopted predecessor bootstrap anchor remains eligible across
failed slots until the first eligible Sector 14 validated finality exists; once
that successor fact exists, bootstrap is permanently forbidden. Neither source
can cause a later blocked/non-green/gap source to be current green.

Only the green-aggregate branch loads and joins the exact aggregate record,
same-slot local clock, and on-time finality. If its full finality does not yet
exist, current status is durable red with
`LATEST_GREEN_AGGREGATE_FINALITY_PENDING`; it does not borrow an earlier
finality. The three other source branches are already red and do not request
unrelated finality evidence.
