# Sector 14 architecture

## 1. Trust construction

Sector 14 uses several independent mechanisms because no one mechanism proves
the full claim:

| Mechanism | Supplies | Does not supply |
|---|---|---|
| Secure Enclave P-256 key | Non-exportable device-local private-key operations and stable public-key identity | Honest host measurements, protected agent RAM, scheduler liveness, or model identity |
| `mach_continuous_time` | Monotonic elapsed-time observation that includes system sleep | Execution during power-off, cross-boot continuity, an alarm interrupt, or resistance to a compromised kernel/hypervisor |
| Absolute self-loop | Drift-free deadline calculation and local periodic execution | Restart supervision or hardware trust |
| `launchd` KeepAlive plus independent scheduled watchdog | Coordinator restart plus separately observed liveness/deadline misses | Cryptographic proof or immunity to a privileged host attacker |
| Docker verifier | Process and filesystem separation for deterministic re-verification | A Mac SEP key, encrypted guest memory, or protection from host/Docker compromise |
| AEN hash chain | Append-only application lineage, epoch/fence binding, and custody continuity | Public finality or resistance to rollback of all local storage by a privileged attacker |
| Cosmos/CometBFT commitment | Replicated cross-reboot continuity and independently verifiable finalized history | Confidentiality, host execution integrity, or approval of private content |

The resulting assurance is stronger than the predecessor nonce echo and is
honest about its limits.

## 2. Planes

```mermaid
flowchart TB
    subgraph E["Evidence plane"]
      R["A0/C0/G0 loop receipts"]
      M["Measured files + runtime bindings"]
    end
    subgraph H["Native host plane"]
      A["Coordinator self-loop"]
      W["Independent watchdog"]
      K["Secure Enclave key"]
    end
    subgraph V["Verification plane"]
      D["Hardened Docker verifier"]
    end
    subgraph C["Continuity plane"]
      L["AEN append-only event"]
      B["Finalized Cosmos commitment"]
    end
    R --> D
    M --> D
    D --> A
    W --> A
    A --> K
    K --> D
    D --> L
    L --> B
```

### Native host plane

The coordinator runs the absolute-deadline loop and invokes a native,
code-signed macOS signer helper because the production key is accessed through
Security.framework. Neither owns a Cosmos key or content-approval authority.
The signer holds only a Keychain reference to the Secure Enclave key; the
private key itself is never exported.

The watchdog is a separate process and `launchd` label. The packaged jobs may
invoke the same measured Node CLI with different subcommands; that is process
separation, not binary independence or an OS security boundary. The measured
API design gives least-privilege separation: coordinator and watchdog load
distinct digest-bound, self-contained modules, and the watchdog factory's
accepted/returned interface omits the G0 writer and activation authority.
Production loads each module only from its exact bytes through the pinned
reviewed loader and statically rejects discovered local/file/network and
dynamic imports. These constraints detect an
out-of-contract measured module; they do not stop same-user RCE from reading or
invoking the coordinator bytes because both jobs share one service account and
Node runtime. The coordinator is kept alive, while the
notify-only watchdog is invoked every 300 seconds. It cannot sign or advance
state. The packaged watchdog reads the bounded per-root state view, evaluates each
next deadline, writes only a local watchdog observation, and sends a nudge on
overdue/absent state. It does not inspect arbitrary host processes, and the
coordinator does not consume a reciprocal watchdog channel. The production
evidence adapter must separately bind current launchd/service health and those
local observations before reporting `watchdog_state=GREEN`.

The coordinator plist uses unconditional `KeepAlive=true` and a 300-second
restart throttle. A clean or null-return exit is still a typed daemon failure,
not successful completion; deliberate maintenance uses the exact
`bootout`/`bootstrap` path. Both packaged jobs send stdout/stderr to `/dev/null`; the
package claims neither a log-rotation system nor automatic crash-loop
quarantine. Typed G0/AEN receipts remain the evidence path.

### Verification plane

For each A0/C0/G0 root record, the verifier operates twice. PRECHECK receives a
root-specific unsigned request plus the shared evidence manifest and nonsecret
policy/binding. Its receipt digest is included in that root's signed request.
POSTCHECK receives the final root-specific signed wrapper, recomputes the
signature/join/state, and emits a receipt bound to that envelope digest. The
POSTCHECK receipt is outside the signature it verifies, avoiding a circular
digest. Its container must have:

- no network;
- a read-only root filesystem;
- all Linux capabilities dropped;
- `no-new-privileges`;
- a non-root user;
- a read-only evidence mount and a single bounded output mount;
- no Docker socket, host PID/IPC namespace, privileged mode, devices, secrets,
  SSH agent, or project-root mount;
- pinned image/build-context digest, CPU/memory/PID limits, and an explicit
  health result.

The coordinator never accepts the verifier's declared success alone. It
parses each schema-valid receipt, recomputes its digest, and verifies its exact
join. G0 admission requires both PRECHECK and POSTCHECK.

### Continuity plane

G0 appends the verified result to the existing AEN ledger; Sector 14 does not
create a competing truth database. A minimal commitment is then processed
through Sector 12.5. The full local envelope remains private. The public chain
receives only allowlisted nonsecret fields and their digest.

## 3. Hourly protocol

```mermaid
sequenceDiagram
    participant L as A0 / C0 / G0
    participant A as Coordinator
    participant S as Secure Enclave
    participant V as Docker verifier
    participant G as AEN / G0
    participant C as Cosmos finality
    G->>A: Pending directive + G0 admission receipt
    A->>A: Wait for absolute continuous-time deadline
    A->>G: Bind exact directive for execution
    G-->>A: Signed current AEN/finality/auth receipt
    L->>A: Shared evidence + root-specific continuity
    loop A0, C0, then G0 record
      A->>V: PRECHECK root request + shared evidence
      V-->>A: Root PRECHECK receipt and state
      A->>S: Sign exact root request bound to PRECHECK
      S-->>A: Root-specific P-256 signature
      A->>V: POSTCHECK host-signed root-labeled wrapper
      V-->>A: Root envelope-bound POSTCHECK receipt
      A->>G: Root envelope plus both verifier digests
    end
    G-->>A: Three admissions + nonsecret aggregate
    G->>C: Aggregate commitment via Sector 12.5
    C-->>G: Code-zero + readback + header/AppHash proof
```

### Schedule, admission, and execution binding

The durable directive is deliberately stable and incomplete as current-state
evidence. It contains the slot identity, boot, cadence index/deadline, stable
host/policy/writer/key joins, and predecessor AEN/finality floors. Its separate
receipt, protocol
`AGNG-SECTOR14-DURABLE-SLOT-DIRECTIVE-ADMISSION/1.0` and state
`DURABLE_SLOT_DIRECTIVE_ADMITTED_CURRENT`, proves the predecessor-head →
advancement-event → directive-admission-event → post-admission-head sequence.

Once the deadline is due, the exact `MINI/G0` provider executes
`bindPendingDirectiveForExecution({directiveDigest})` while one
`BEGIN_IMMEDIATE` snapshot is held. The resulting exact-PEM Ed25519 wrapper,
protocol `AGNG-SECTOR14-SLOT-EXECUTION-BINDING/1.0` and state
`SLOT_EXECUTION_BINDING_AUTHENTICATED_CURRENT`, binds current AEN
epoch/fence/head, current chain height/hash, Sector 12.5 binding, finality-
ancestry validation, a fresh `SLOT_START/DURABLE_SLOT_DIRECTIVE` status, the
enforcement-admission record, and the native observation.

The provider returns the wrapper together with full `provenance_evidence`.
That evidence includes the ancestry-validation admission and either the
adopted anchor plus its cryptographic-validation/adoption objects, or the
aggregate, finalized aggregate, projection, raw full Sector 12.5 receipt,
signed validation wrapper, and G0 finality-validation admission. Validation
joins each artifact to the host binding ID and the exact measured finality-
adapter executable/configuration and verification-key fingerprint. Signed
digest labels without the matching full artifacts are insufficient.

Its strict provenance union has two cases. `ADOPTED_ANCHOR_BOOTSTRAP` binds the
adopted predecessor anchor, its validation/adoption evidence, and an in-snapshot
proof that no eligible Sector 14 validated finality exists. It cannot advance
the adopted height/hash. `SECTOR14_VALIDATED_FINALITY` binds the exact aggregate
commitment, finalized aggregate, projection, full Sector 12.5 receipt, signed
validation wrapper, and G0 finality-validation admission. The provider selects
the latest eligible record by canonical G0 ledger-event order. After the first
eligible Sector 14 finality, anchor fallback is permanently forbidden; a
malformed newer record blocks instead of being skipped.

The slot source proves pre-call ≤ signed observation ≤ post-call in one boot,
and the coordinator independently limits receipt age to the inclusive
120-second window. The plan, slot record, and commit guard bind the directive,
admission-receipt, execution-binding-receipt, and
`slot_execution_provenance_evidence_digest`. The G0 atomic commit
rechecks current extension/no conflict and consumes the pending directive while
creating its successor. These are strong anti-race and custody joins, not
protection against compromise of the G0 adapter, direct database access, or
the G0 Ed25519 key.

### Deadline algorithm

Let `t0` be the first eligible deadline tick recorded in the adopted
boot/session cadence anchor, `I` the 3,600-second interval converted using the
captured Mach timebase, and `k` the zero-based cadence index. Equivalently, the
root attestation sequence is `n = k + 1`. The allowed early window is 30
seconds and allowed lateness is 120 seconds. The expected deadline is:

```text
deadline(k) = t0 + k * I
deadline(n) = t0 + (n - 1) * I
```

The loop sleeps only as an optimization. On every wake it reads the continuous
clock again and compares against the absolute deadline. It never computes the
next deadline as “now + one hour,” which would accumulate drift.

If execution occurs after the configured lateness window, the coordinator emits a
single `ATTESTATION_GAP` covering the missed sequence range, sets local status
red, and advances to the next future absolute deadline. It must not create one
token for every missed hour and must not timestamp a new proof as if it had
existed earlier.

The watchdog's 300-second `StartInterval` is deliberately not a second cadence
clock. Its minute-five observation can discover that a slot exceeded the
120-second lateness allowance; it cannot retroactively classify that slot as
timely.

UTC never drives cadence or proves elapsed hardware time. It is nevertheless a
security-relevant input for finite Owner-authorization leases. Invalid or
ambiguous UTC therefore fails authorization closed. Sector 14 does not claim
that this lease clock is hardware-rooted; policy must express this dual role
without calling UTC informational for every security decision.

### Sleep, reboot, and power loss

`mach_continuous_time` includes sleep, so sleep cannot silently extend an hour.
If the Mac wakes after a deadline, the gap rule applies.

The counter begins at an arbitrary point and is not a cross-boot identity. Each
boot therefore creates a new boot-session record that links:

- the prior finalized attestation/chain commitment;
- the new boot identifier and first continuous tick;
- the current AEN head, epoch, and fence;
- the same enrolled public-key fingerprint; and
- the new executable/configuration measurements.

The first post-boot root set is never `LOCAL_HW_GREEN`; it records the
transition as degraded/red. One subsequent real on-time production cadence slot
is required before local green can return.

The finalized Cosmos commitment is the external anti-rollback reference. If
the local database claims a predecessor older than the latest finalized public
commitment, Sector 14 quarantines instead of selecting whichever history is
convenient.

## 4. Canonical attestation envelope

Each root-specific signed request uses the exact
`AGNG_SORTED_JSON_UTF8_LF_V1` profile: recursively sorted object keys, compact
UTF-8 JSON, supported integer/string/boolean/null/array/object types only,
followed by exactly one LF byte. The signed request contains exactly the
protocol/purpose/host role, host-binding digest, and measured runtime-binding
digest; root/slot/challenge/
sequence/predecessor/boot identity; observed continuous tick, absolute deadline,
and informational UTC; AEN epoch/fence/event head; latest finalized predecessor
chain ID/height/block hash; evidence-manifest digest; policy digest; PRECHECK
receipt digest; and one `PRECHECK_*` state.

The host binding, whose digest is signed, records the Mach timebase and enrolled
SEP fingerprint. The shared evidence manifest, whose digest is signed, carries
host/root endpoint and liveness evidence; signer/coordinator/watchdog and
configuration measurements; timer/gap state; predecessor finality evidence;
Docker verifier identity/controls; policy digest; and any boot transition. The
production PRECHECK must compare those values to the exact adopted binding and
policy—not merely confirm that the manifest hashes to its supplied digest.

For green, the production verifier performs this explicit comparison matrix;
no `null`, omitted pair, truthy-only shortcut, or caller assertion is accepted:

| Evidence field | Adopted comparison source |
|---|---|
| `host.host_id`, `host.hardware_model`, `host.os_build` | `host_binding.host.logical_host_id_private`, `host_binding.host.hardware_model_identifier`, `host_binding.host.macos_build` |
| `host.architecture`, `host.chip_family`, `host.physical_memory_bytes` | exact `arm64`/Apple M4/16-GiB-class policy values and corresponding observed host-binding fields |
| `host.system_integrity_protection`, `host.secure_boot`, `host.filevault`, `host.third_party_kernel_extension_policy` | exact policy posture and independently observed host-binding posture; unknown or drift is red |
| root `endpoint_subject_digest`, `runner_executable_digest`, `runner_config_digest` | same root's record in `host_binding.aen.root_endpoints` |
| root `session_binding_digest`, process/loop ticks | three distinct current runtime records; unique digests and maximum age 300 seconds |
| `measurements.package_manifest_digest` | `host_binding.package_manifest_digest_sha256` |
| `measurements.attested_component_tree_digest` | stable pre-runtime digest recomputed from selected component measurements—including the exact Node runtime, distinct coordinator/watchdog adapter modules, and three runner executable/configuration pairs—then compared with `host_binding.components.attested_component_tree_digest_sha256`; it excludes itself, `runtime_config_digest`, and `code_signature_state` |
| native signer/coordinator/watchdog executable and code-requirement digests | exact corresponding `host_binding.components` fields |
| `measurements.node_runtime_executable_digest`, `measurements.node_runtime_code_requirement_digest` | exact `host_binding.components.node_runtime_executable_digest_sha256` / `node_runtime_code_requirement_digest_sha256` and runtime top-level `node_runtime_executable_sha256` / `node_runtime_code_requirement_sha256`; launchd must invoke `host_binding.paths_private.node_runtime_executable_absolute` exactly |
| coordinator/watchdog launchd plist digests | exact corresponding `host_binding.components` fields |
| `measurements.runtime_config_digest` | runtime self-binding digest derived from exact `machine/runtime-config` canonical bytes with only its self-digest field zeroed; it is signed/verified separately from the stable component tree, the enforcement proof binds it before effects, and the final activation record separately preserves the final file hash |
| `measurements.coordinator_adapter_module_digest` | `host_binding.components.coordinator_adapter_module_digest_sha256` and the runtime top-level `coordinator_adapter_module_sha256` |
| `measurements.watchdog_adapter_module_digest` | `host_binding.components.watchdog_adapter_module_digest_sha256` and the distinct runtime top-level `watchdog_adapter_module_sha256` |
| Docker build-context and verifier image digests | `host_binding.docker.build_context_digest_sha256` and immutable `host_binding.docker.image_digest` |
| verifier policy and public-projection schema digests | exact corresponding `host_binding.components` fields |
| `measurements.final_activation_schema_digest` | `host_binding.components.final_activation_schema_digest_sha256`; the final record separately preserves the adopted schema digest as `adopted_digests.final_activation_schema_sha256` |
| AEN schema-head digest | stable adopted schema-head anchor in the host binding |
| current AEN epoch, fence, and event head | due-time G0-signed execution-binding receipt plus commit-time extension/no-conflict checks against directive floors and stable activation anchors; these mutable values do not rewrite the host or runtime binding |
| policy digest and timer interval/lateness | exact adopted policy bytes and schedule values |
| chain ID and predecessor height/hash | adopted Sector 12.5 chain binding and a predecessor not older than the trusted anchor |

`attested_component_tree_digest` is deliberately a pre-runtime stable tree. It
covers only the selected Sector 14 component set and runner pairs enumerated
above, including the Node runtime and both distinct adapter modules. It excludes its own digest, the separately bound runtime-config digest,
and the dynamic code-signature state. It is never a digest of the project
worktree, corpus, RASe generations, models, or arbitrary mutable content.

That root's immutable envelope adds its schema/assurance profile, the shared
evidence manifest, PRECHECK receipt, signer/public key, signature algorithm/
canonicalization, signature, and `SIGNED` state. POSTCHECK
then computes `LOCAL_HW_GREEN`, `LOCAL_HW_DEGRADED`, or `LOCAL_HW_RED` for that
root. Its envelope-bound receipt cannot be inside the signature it is verifying
and is stored separately at AEN admission.

A0, C0, and G0 use one shared slot/evidence/policy/AEN epoch/fence/deadline and
latest finalized predecessor anchor, but each has a distinct `root_id`,
challenge, sequence lineage, and previous attestation digest. G0 forms the
nonsecret aggregate only after all three root envelopes are mutually consistent
and `LOCAL_HW_GREEN`. The aggregate itself is not SEP-signed.

The chain fields inside each signed request describe the **latest finalized
predecessor** used for continuity and rollback detection. They cannot describe
finality of the current slot: the three-root aggregate has not yet been formed
or published. Current-slot chain finality is a separate post-publication receipt
and only that later receipt can establish `CHAIN_FINAL_GREEN` for the aggregate.

The following are not valid measurements:

- a “hash of process memory”;
- an agent's self-declared name;
- a terminal title without its bound endpoint/session identity;
- a cloud model's marketing name or subscription tier;
- an unpinned remote API response;
- a mutable path without its bytes and digest;
- an Ollama model name without the model/profile digest already established by
  its owning sector.

## 5. Root-loop automation

Sector 14 does not send hourly natural-language prompts to Claude, Codex, or
Grok. That would consume provider capacity and still would not prove identity.
Each bound root runner instead maintains a lightweight local loop that exposes a
typed liveness record containing its endpoint subject, process start identity,
current AEN epoch/fence, admitted executable/configuration digests, and last
completed custody state.

The production collector must obtain three distinct endpoint subjects and
three distinct session-binding digests, bind their runner evidence, and reject
any record older than the policy's 300-second loop-age limit. These are
root-bound liveness facts. They are not root signatures or model approvals.

Each host-bound root also has a
`receipt_verification_public_key_fingerprint_sha256`, but that key is not a
signature over the hourly liveness record. MINI/G0's key verifies the separate
signed aggregate-admission proof before finalization; A0/C0 keys bind their
separate adoption/audit receipt capabilities. Those custody uses cannot be
relabelled as three hourly hardware keys, model approvals, or independent
agent-behavior attestations.

The cryptographic families remain purpose-separated: SEP hourly envelopes use
P-256 `ECDSA_P256_SHA256_DER` and a pinned SPKI digest; Owner and AEN/G0
receipts use Ed25519 with the exact PEM bytes base64-encoded and fingerprinted
as SHA-256 of those PEM bytes; the Sector 12.5 validator uses its separately
host-bound P-256 identity.

The Owner adopts one exact standing automation policy. Deterministic hourly
verification under that policy is not a fresh semantic root approval. Any
policy change, exception, key rotation, external message expansion, or
conflicting measurement returns to Owner/root gates.

### Stable-runtime invariant

Runtime effect state and overall constitutional status are deliberately
different. A rendered runtime is either `SECTOR14_SHADOW_BOUND` with
`STAGING_ONLY`, or `SECTOR14_ENFORCED` with `LIVE_AEN_APPEND` through the bound
G0 writer. The latter is admitted only by an authenticated
`AGNG-SECTOR14-ENFORCEMENT-ADMISSION-PROOF/1.0.0` whose state is
`ENFORCED_EFFECT_AUTHORIZED_NOT_YET_GREEN`; it is not an assertion of overall
live/green. The later post-canary activation record must first be validated
without side effects and then registered by the distinct atomic G0 authority
before it establishes the historical `LIVE_SECTOR14_LOCAL_TEE` terminal. That
sequence does not rewrite the enforced runtime or its digest.

The final activation record and its validation/registration receipts are
historical bootstrap facts. They never cache LIVE indefinitely. Current status
uses an independent native clock observation and one measured `MINI/G0`
`BEGIN_IMMEDIATE` latest-state read. The reader signs one exact latest source,
selected by canonical G0 ledger-event order across four disjoint classes:
`GREEN_AGGREGATE`, `ADMITTED_GREEN_TRIAD_BLOCKED`,
`ADMITTED_NON_GREEN_TRIAD`, and `AGGREGATE_GAP`.

Only a `GREEN_AGGREGATE` source may enter the positive branch; it must then join
its exact aggregate record, local triad, same-slot on-time clock and finality,
current binding/authorization, convergence, and a fresh current-boot recovered
runtime-health observation. The other three classes are durable red sources:
they do not borrow a clock or finality from an earlier green aggregate. The
historical finalized aggregate and its finality-validation admission are kept
in separately named snapshot fields for continuity only; they cannot convert a
later red, blocked, or gap source to green.

The first execution lineage uses `ADOPTED_ANCHOR_BOOTSTRAP`; it remains usable
through failed or gapped slots until an eligible
`SECTOR14_VALIDATED_FINALITY` exists. Thereafter bootstrap is permanently
forbidden. Validated-finality recovery requires exact chain-id/height/block-hash
equality across the selected provenance, its ancestry admission, and the
current directive floor; a malformed or unequal newer record blocks rather than
being skipped.

The decision is not merely printed. The measured
`currentLiveDecisionStore` performs an exact latest-snapshot compare-and-swap
inside `BEGIN_IMMEDIATE` and appends a
`CURRENT_LIVE_DECISION_DURABLY_ADMITTED` receipt. It records expected red health
outcomes even when the relevant finite authorization is expired or revoked;
this narrow failure-write capability cannot authorize a positive effect.
Cryptographic, schema, binding, or storage-corruption failures remain thrown
errors rather than forged health receipts.

All SQLite-backed paths share one connection bootstrap invariant. Immediately
after open, outside any transaction/savepoint and before statement preparation,
the adapter enables and reads back `PRAGMA foreign_keys=ON` and
`PRAGMA recursive_triggers=ON` as integer `1`, journal mode `WAL` as string
`wal`, synchronous `FULL` as integer `2`, and busy timeout `5000` as integer
`5000`. The exact seven-key guard is reverified before every constitutional
transaction; mismatch is `SQLITE_CONNECTION_BOOTSTRAP_GUARD_FAILED`. The same gate applies to the G0
slot writer, cutover/convergence writers, final-activation registration writer,
and current-LIVE reader. Replace-style or mutating-upsert conflict handling is
forbidden on append-only Sector 14 state. Independent `BEFORE INSERT` natural-
identity collision guards make replacement fail even if connection pragmas are
hostile; byte-identical replay is recognized by explicit read-and-compare, not
by overwriting the row.

For every enforced slot, the coordinator obtains the proof anew from the
authenticated G0 authority and revalidates its exact runtime/host/policy/
writer/adapter/key joins, expiry, nonrevocation, gate set, and G0
authentication. The due-time execution provenance contains the complete
Ed25519-signed `slot_start_authorization_status_receipt` and its exact latest
authorization-state events—not just its digest. It must be purpose
`SLOT_START`, subject `DURABLE_SLOT_DIRECTIVE`, same boot as the execution
observation, checked no later than that observation and no more than 300
seconds earlier; its UTC check must precede execution UTC and its finite,
unrevoked grant must remain valid at execution. It repeats authorization
validation immediately before the atomic G0 commit. A proof that expires or is
revoked between evidence collection and commit cannot authorize the write.

Both the activation authorization and standing-publication authorization have
finite, non-null UTC expiries. Either becoming expired, revoked, stale,
request-mismatched, or otherwise noncurrent after cutover prevents new
signing/admission/publication and computes red. Enforcement remains fail-closed;
the predecessor nonce-echo path does not silently regain freshness authority.

Proof construction is nonrecursive. G0 first appends a predecessor
authorization event that binds the activation candidate but does **not**
contain the not-yet-created proof digest. Its digest becomes
`g0_predecessor_authorization_event_digest` inside the proof. A later distinct
cutover/adoption event may store the completed proof digest. The fresh
authorization-status receipt in the authentication wrapper binds the proof
digest, both exact Owner authorization records, their expiry/revocation state,
and a check time no more than 300 seconds old.

The stable proof-record identity is only `digestCanonical(proof.record)`, equal to
`authentication.record_digest`. The outer wrapper is intentionally mutable:
each revalidation replaces its authorization-status/verification receipt. A
final activation record that needs the last commit-time status binds that
complete receipt separately as
`authorization_status_receipt_digest_sha256`—equal to the outer
`authentication.verification_receipt_digest`, not only the receipt's nested
body digest—and never redefines the stable proof-record digest.

Final-record validation uses another purpose-bound `FINAL_ACTIVATION` status
receipt over the exact record digest and emits
`FINAL_ACTIVATION_VALIDATED_READY_FOR_DISTINCT_G0_REGISTRATION` without writing
AEN. Registration then samples a second, later same-record status and native
boot/monotonic/UTC observation inside one `BEGIN_IMMEDIATE` G0 transaction. Its
three connection-local guards are exactly
`sector14_registration_clock_boot_session_id`,
`sector14_registration_clock_continuous_ns`, and
`sector14_registration_clock_utc`. Reusing the validation receipt, accepting a
caller clock, changing boot domains, or lacking a guard fails closed.

The adopted runtime configuration is an activation binding, not an hourly
snapshot. Successive normal slots must carry the same
`runtime_binding_digest` even as the current AEN event head/fence and finalized
predecessor advance. The pending directive supplies only schedule and
predecessor floors. Current values come from the measured, G0-signed due-time
execution-binding receipt and are joined to the directive admission, request,
evidence, prior state, and admission transaction. They are never rewritten into
the runtime file just to make the next hour possible.

The immutable runtime `binding` contains exactly the activation anchors
`mode`, `activated`, `host_binding_digest`, `policy_digest`,
`g0_writer_binding_digest`, `initial_cadence_anchor_monotonic_ns`,
`initial_cadence_boot_session_id`, `adopted_aen_epoch_id`,
`minimum_aen_fence_anchor`, `initial_aen_event_head_sequence`,
`initial_aen_event_head_digest`, `chain_id`, `trusted_minimum_height`,
`trusted_minimum_block_hash`, and `signer_key_fingerprint`.

The runtime top level separately binds the exact Node runtime path, executable
digest, and code-requirement digest plus absolute paths and SHA-256 digests for
the coordinator adapter and the watchdog-only adapter. Each adapter is one
self-contained ESM file loaded from its bytes; there is no transitive
dependency-closure digest. Changing Node or either module changes the runtime
digest and requires a successor; the watchdog must never be pointed at the
coordinator/G0 adapter as a shortcut.

For each slot, the directive provider first supplies the immutable schedule
plus admission proof. At due time it supplies current `host_id`, cadence
boot/anchor, AEN epoch/fence/head-sequence/head-digest, and selected predecessor
chain height/hash together with the unchanged policy/host/writer/key
identifiers in the signed execution receipt. Validation enforces stable
equality, admission ancestry, minimum anchors, canonical finality selection,
nonrollback, observation freshness, and same-sequence hash consistency before
PRECHECK and again at the atomic commit.

A policy, adapter, writer identity, key fingerprint, host binding, capability,
or activation-anchor change requires a new digest-exact successor ceremony.
A normal
second and later slot under unchanged activation bytes is a required canary;
if it forces runtime digest drift, activation fails.

### Recoverable cutover boundary

Sector 14 never claims one transaction across SQLite, immutable files, and
`launchd`. Cutover first creates a canonical
`agng.sector14.cutover-preparation.v1` object over the exact enforced runtime,
plists, adapters, Node runtime, verifier, evaluator, and expected AEN
predecessor, then admits its digest and preparation event to the append-only
`sector14_cutover_preparations` table. After both jobs are quiesced, G0 commits
only the authoritative CURRENT/ENFORCED rows, `prepared_cutover_digest`,
prepared runtime pointer/digest, `runtime_convergence_state='PENDING_POSTCOMMIT'`,
and cutover event in SQLite.
That database commit immediately disables legacy freshness and is therefore
fail-closed. Loading the prepared plists/runtime and verifying the actual
process arguments is a second, resumable postcommit phase. It appends a typed
`sector14_cutover_convergence_receipts` row and advances the control state to
`CONVERGED` only on exact equality. A database/process mismatch is
`RED_CUTOVER_RUNTIME_MISMATCH`; recovery completes the exact prepared switch
and never treats legacy challenge/echo as authoritative. The private phase
journal is useful recovery evidence but is not the PREPARED or convergence
authority.

The live PREPARED object binds these exact launchd vectors; its nullable
machine template is a separate schema branch and cannot masquerade as live:

```text
coordinator = [NODE, --disallow-code-generation-from-strings, CLI,
               coordinator, --config, POLICY, --runtime, RUNTIME]
watchdog    = [NODE, --disallow-code-generation-from-strings, CLI,
               watchdog, --config, POLICY, --runtime, RUNTIME, --notify-only]
```

The convergence schema likewise separates `NOT_OBSERVED_TEMPLATE` from live
receipts. `CONVERGED` requires both services loaded, exact labels, those exact
vectors, no mismatch fields, and a valid initial-or-forward receipt chain. A
red receipt keeps every observed field nonnull, names at least one allowlisted
prepared/observed delta, and can never be relabeled green by omitting evidence.

A reboot is the deliberate exception to “new current cadence anchor means new
runtime.” The initial activation boot/anchor remains immutable in the runtime
record. G0 admits a later boot's current anchor only through a digest-bound boot
transition and gap receipt linked to the predecessor. No Owner/runtime successor
is required merely because the Mini rebooted. The first post-boot slot is red;
only the next real on-time cadence slot may return local green.

## 6. Public projection

The public record is a projection, never a full envelope. The exact top-level
allowlists are frozen to the reference core exports:

| Object | Exact top-level fields |
|---|---|
| `ROOT_LOCAL_COMMITMENT` | `schema`, `assurance_profile`, `attestation_digest`, `signed_request_digest`, `signer_key_fingerprint`, `host_id_digest`, `host_binding_digest`, `boot_session_digest`, `slot_id`, `root_id`, `sequence`, `observed_utc`, `local_state`, `postcheck_state`, `policy_digest`, `evidence_manifest_digest`, `aen_epoch_id`, `aen_fence`, `aen_event_head_sequence`, `aen_event_head_digest`, `predecessor_chain_anchor`, `commitment_digest` |
| `AGGREGATE_PUBLIC_COMMITMENT` | `schema`, `assurance_profile`, `slot_id`, `sequence`, `boot_session_digest`, `signer_key_fingerprint`, `host_binding_digest`, `aen_epoch_id`, `aen_fence`, `aen_event_head_sequence`, `aen_event_head_digest`, `policy_digest`, `evidence_manifest_digest`, `predecessor_chain_anchor`, `chain_state`, `root_commitment_digests`, `aggregate_state`, `aggregate_commitment_digest` |

Each `predecessor_chain_anchor` contains exactly `state`, `chain_id`, `height`,
and `block_hash`. Each member of `root_commitment_digests` contains exactly
`root_id`, `commitment_digest`, and `local_state`.

The public transaction carries the three-root aggregate: shared slot/sequence/
boot/key/binding/AEN/policy/evidence values, the predecessor-chain anchor,
chain/aggregate state, and three `{root_id, commitment_digest, local_state}`
records. It does not contain `previous_public_commitment`, raw endpoint data, or
full root envelopes.

The reference core enforces exact fields, a forbidden-key set, known private-
value and forbidden-pattern scans, and the 8,192 canonical-byte ceiling. The
production release path must invoke that exact measured implementation with the
adopted policy, bind its result before Mini signing, and pass negative canaries.
An alternative release implementation is a versioned successor, not a silent
bypass.

Absolute paths, usernames, terminal transcripts, source text, corpus or
generation material, environment variables, private configurations, raw
nonces, model prompts, and credentials are forbidden.
