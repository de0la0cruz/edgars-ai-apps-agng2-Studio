# AGNG Sector 14 — Local Trusted Execution Environment

Protocol: `AGNG-SECTOR14-LOCAL-TEE/1.0.0`

Candidate status:
`PACKAGE_VERIFIED_CONSTITUTIONAL_SUCCESSOR_CANDIDATE_NOT_ACTIVE`

Sector 14 replaces the hourly AEN nonce-echo ceremony with an automated,
hardware-bound local attestation fabric for the canonical Apple-silicon Mini.
It combines a persistent Secure Enclave P-256 signing key, a
`mach_continuous_time` deadline chain, two supervised host processes, an
isolated Docker verification plane, the existing append-only AEN event chain,
and finalized Cosmos/CometBFT commitments.

The package name uses the Owner's term **Local TEE**. Its precise security claim
is narrower:

> Sector 14 is a host-assisted, hardware-bound local attestation and
> anti-rollback system. It is not an SGX/TDX/SEV-style confidential-computing
> enclave, does not encrypt an agent's application memory from macOS, and does
> not remain trustworthy after a fully privileged host compromise.

The exact assurance-profile token is
`HOST_ASSISTED_HARDWARE_BACKED_ATTESTATION_NOT_CONFIDENTIAL_TEE`.

That boundary is constitutional. No operator, agent, status receipt, chain
event, or future package may shorten it to “hardware enclave” or “host-proof
execution.”

## What changes

- The legacy two-call `aen_attest` challenge/echo is no longer sufficient for
  root freshness after activation.
- A coordinator constructs a canonical, schema-validated request and invokes a
  native macOS helper to ask a persistent, non-exportable Secure Enclave P-256
  key to sign the exact canonical bytes.
- The schedule uses absolute deadlines derived from
  `mach_continuous_time`, which continues across sleep. A missed interval is
  recorded once as a gap and makes the affected status red; it is never
  backfilled with invented hourly proofs.
- Each slot begins from an immutable G0-admitted schedule directive, then gains
  a distinct due-time, exact-PEM Ed25519-signed G0 execution binding for the
  current AEN head, authorization, and latest trusted finality. This prevents a
  precreated schedule object from masquerading as current execution state.
- `launchd` keeps the coordinator alive, while a separately labeled,
  notify-only watchdog runs every 300 seconds to observe liveness and overdue
  slots. The coordinator also runs its own deadline loop. Neither process
  uses wall-clock time for cadence. Authenticated host UTC has only the narrow,
  fail-closed security role of evaluating finite Owner-authorization expiry,
  and that check is bounded by a same-boot monotonic status receipt.
- A hardened, networkless Docker container first PRECHECKs each root-specific
  request against the shared evidence manifest, then POSTCHECKs that root's
  final hardware-signed wrapper.
  Docker is a verification boundary, not the root of trust.
- G0 admits exact verified digests to the existing AEN append-only history. A
  minimal public-safe commitment is finalized through the already-adopted
  Sector 12.5 publication ring.
- Local verification and chain finality remain separately visible. Overall
  Sector 14 green requires both.

## What does not change

- The Mini is the singular canonical host. Air holds no Secure Enclave key,
  root identity, AEN signer key, approval custody, or canonical local writer.
- `MINI/A0`, `MINI/C0`, and `MINI/G0` remain the only approving roots. C0 leads
  implementation, A0 audits independently, and G0 is the single durable
  registrar.
- Sector 12.5 still governs Cosmos transaction approval, signing, optional
  exact-byte Air broadcast, inclusion, application readback, and finality.
- Sector 13 data planes, RASe source/canon, REGEX/Exchange registries,
  generations, embeddings, and Spark outputs remain immutable inputs. Sector
  14 measures admitted executables and configuration; it does not reinterpret
  or promote content.
- The AEN epoch, custody fence, WRITE_FORWARD, PEACH receipts, owner gates, and
  append-only event chain remain authoritative.
- An attestation is evidence about a bound local execution state. It is not an
  approval of generated content or proof that a remote Claude, Codex, or Grok
  model behaved correctly.

## Constitutional topology

```mermaid
flowchart TB
    L["Shared slot: A0 / C0 / G0"] --> P["Three root PRECHECKs"]
    T["launchd watchdog"] --> H["Coordinator + native signer"]
    P --> H
    H --> S["Three SEP-signed root envelopes"]
    S --> V["Three root POSTCHECKs"]
    V --> A["G0 admission + nonsecret aggregate"]
    A --> C["Sector 12.5 Cosmos commitment"]
```

The signing key is hardware protected, but the envelope is assembled by
macOS. The verifier therefore proves that signed bytes satisfy Sector 14's
contract; it cannot prove that a compromised host supplied honest measurements.
The finalized chain supplies continuity and rollback detection, not runtime
confidentiality.

The ordinary P-256 public key/signature carries no remotely verifiable Apple
SEP-origin certificate. Hardware provenance is host-assisted through attended
enrollment and observed Security.framework attributes. A remote chain observer
can verify a pinned-key signature, but cannot infer SEP origin from that
signature alone.

Sector 14 deliberately uses three distinct key roles. Hourly hardware
envelopes use the enrolled Secure Enclave P-256 key and
`ECDSA_P256_SHA256_DER`, pinned by SPKI digest. Owner and AEN/G0 authorization,
liveness, admission, and status receipts use Ed25519; the signer wrapper carries
the exact PEM bytes in base64, and its fingerprint is SHA-256 of those exact PEM
bytes. The Sector 12.5 finality validator uses its separately host-bound P-256
verification identity. None of these keys may substitute for another.

The three root labels are logical endpoint/liveness bindings signed by the same
Mini SEP key. They are not three hardware keys, three independent root
signatures, autonomous root approvals, or proofs of model behavior. Root/Owner
approval remains at adoption, cutover, exception, and AEN/Cosmos custody gates.

## Status model

| Status | Meaning |
|---|---|
| `PRECHECK_GREEN`, `PRECHECK_DEGRADED`, `PRECHECK_RED` | State embedded in the signed payload from the pre-signing verifier pass. It is not the final local state. |
| `SIGNED` | Wrapper contains the bound Secure Enclave signature. A signature authenticates bytes; it does not imply green. |
| `LOCAL_HW_GREEN`, `LOCAL_HW_DEGRADED`, `LOCAL_HW_RED` | State computed only after Docker POSTCHECK and AEN admission evaluate the final wrapper and all required evidence. |
| `CHAIN_FINAL_GREEN` | The adopted, digest-pinned Sector 12.5 validator has validated the exact full finality artifact set and produced a signed typed projection for this aggregate. Sector 14 validates that projection's signature, schema, digests, and joins; it does not independently run a CometBFT light client. |
| `ENFORCED_EFFECT_AUTHORIZED_NOT_YET_GREEN` | An authenticated G0 enforcement-admission proof has admitted the exact Owner/root adoption, policy, host/runtime/writer bindings, and narrow standing-publication authorization. The `SECTOR14_ENFORCED` runtime may append through G0, but the sector is not yet live/green. |
| `FINAL_ACTIVATION_VALIDATED_READY_FOR_DISTINCT_G0_REGISTRATION` | The measured validator accepted the immutable final-activation record using a fresh `FINAL_ACTIVATION` authorization receipt and native boot/monotonic/UTC observation. Validation has no registration side effect. |
| `FINAL_ACTIVATION_REGISTERED` | A distinct measured `MINI/G0` authority refreshed `FINAL_ACTIVATION` authorization, sampled clock and authorization inside one `BEGIN_IMMEDIATE` transaction, and registered the exact validated record. |
| `CURRENT_LIVE_GREEN`, `CURRENT_LIVE_RED` | A current query result computed from an independent native clock sample and one atomic latest-state G0 read. It is never copied from the historical activation record. |
| `LIVE_SECTOR14_LOCAL_TEE` | Historical activation terminal established only after exact record validation and distinct G0 registration. Current operational green additionally requires a fresh `CURRENT_LIVE_GREEN` decision. |
| `RED_DEADLINE_MISSED` | The watchdog/deadline inspector has detected an overdue slot. This is an operational terminal, not a signed-payload state. |
| `RED_GAP` | A missed cadence interval has been admitted with a typed gap receipt. Each affected root's local result is `LOCAL_HW_RED`; no replacement proof is manufactured. |
| `STALE_EXECUTION_BINDING_RED_GAP_DURABLY_CLOSED` | A due-time execution binding aged past the admitted grace period before a complete triad was committed. The production G0 adapter atomically records the exact partial evidence, three root gaps, one aggregate gap, and the next absolute-cadence directive; it emits no public commitment and never retroactively signs the stale slot. The bundled SQLite v4 path fails closed unless that adapter-owned primitive is proved. |
| `SECTOR14_BOOT_REANCHOR_REQUIRES_ADAPTER_OWNED_ATOMIC_PRIMITIVE` | A boot transition lacks the production adapter's measured atomic reanchor bundle/admission/CAS primitive. SQLite v4 does not claim reanchor custody, so the prior-boot directive cannot be silently continued or replaced. |
| Runtime-health `CONVERGED`, `DRIFTED`, `UNKNOWN` | Append-only observations of the exact runtime config, coordinator/watchdog launch arguments, and G0 writer binding. Only a fresh current-boot `RECOVERED` observation normalizes to `CONVERGED`; drift, a stale observation, or a cross-boot observation keeps current LIVE red. |
| `RED_CUTOVER_RUNTIME_MISMATCH` | The authoritative database says Sector 14 is enforced but the exact prepared runtime/plists are not the running bytes. The system is fail-closed and resumes the prepared switch; it never falls back to legacy freshness. |
| `QUARANTINED` | Identity, signature, sequence, measurement, policy, binding, or chain evidence is contradictory or unknown. |

Green is computed from evidence. A root, daemon, model, Docker container, or
operator cannot assert it by label.
The final activation record preserves the first successful canary; it is not a
perpetual cached LIVE bit. Current LIVE is recomputed through a measured
`MINI/G0` `BEGIN_IMMEDIATE` latest-state reader. It selects exactly one latest
local source by canonical G0 ledger-event order: `GREEN_AGGREGATE`,
`ADMITTED_GREEN_TRIAD_BLOCKED`, `ADMITTED_NON_GREEN_TRIAD`, or `AGGREGATE_GAP`.
The historical anchor is the frozen `FINAL_ACTIVATION_REGISTERED` record and
its exact `final_activation_record_digest` plus
`final_activation_registration_receipt_digest`; it is provenance, not current
validation eligibility. Registration itself requires a fresh authorization
status event immediately adjacent to `SECTOR14_LOCAL_TEE_LIVE` at the G0 head;
preinserted LIVE state or an interposed event fails closed.
Only `GREEN_AGGREGATE`, with its same-slot on-time finality, current binding,
fresh authorization, and a fresh current-boot recovered runtime-health
observation, can be green. The historical finalized aggregate/finality is a
separate continuity field and cannot turn a later blocked, non-green, or gap
source green.

## Read order and activation

1. `AGENTS_READ_FIRST.md`
2. `docs/TRUTH_AND_THREAT_MODEL.md`
3. `docs/CONSTITUTIONAL_SUCCESSOR.md`
4. `docs/ARCHITECTURE.md`
5. `docs/ADAPTER_CONTRACT.md`
6. `docs/INSTALL_MACOS_M4.md`
7. `workflows/ACTIVATION.md`
8. the identical Owner steering prompt in `prompts/`

`config/host-binding.template.json` and
`machine/runtime-config.template.json` are intentionally unbound. The exact
pre-live shape is `machine/enforcement-admission-proof.template.json`, and the
post-canary record is `machine/final-activation-record.template.json`. Its
read-only validation output is separately shaped by
`machine/final-activation-validation-receipt.template.json`; atomic G0
registration is governed by
`schemas/final-activation-registration-receipt.schema.json`. No script may
guess a project root, Keychain access group, root endpoint subject, Docker image
digest, AEN database, chain ID, RPC endpoint, or current AEN head. G0 records
live values; C0 validates them; A0 independently recomputes them; the Owner and
Mini roots adopt the exact resulting digest.

The packaged `config/policy.v1.json` remains a manifested constitutional
candidate. LIVE activation materializes a host-specific adopted-policy copy in
the private activation area outside the package. Its only allowed change is
`policy_status` to `CONSTITUTIONAL_POLICY_ADOPTED_ACTIVE`; every other field
must equal the manifested candidate under the executable adopted-policy
validator. Both the candidate digest and active derivative digest are retained;
the final activation record binds them as `policy_candidate_sha256` and
`policy_sha256`. It records the exact resulting digest and
requires distinct Owner, A0, C0, and G0 adoption records. The host binding,
enforcement-admission proof, final activation record, and
standing-publication authorization are separate objects.
No object contains or asserts its own whole-object digest; its digest is stored
by the external adopting record/AEN event to avoid circularity.

The host-binding document contains stable facts and configuration only. It has
no approval/adoption section and no mutable “job loaded” observations. An
authenticated G0 **enforcement-admission proof** separately binds the
pre-live Owner/root approvals, authorizations, and adopted host/runtime digests;
only that proof may authorize `SECTOR14_ENFORCED` AEN effects. After the first
real slot and its aggregate reach current local and chain green, the immutable
final activation record is constructed, validated without side effects, and
then registered by a distinct atomic G0 operation using a newly sampled
`FINAL_ACTIVATION` authorization receipt. Only that sequence establishes the
historical `LIVE_SECTOR14_LOCAL_TEE` terminal.
Shadow mode has neither claim. This split prevents the final receipt from being
a prerequisite for the very canaries it records.

Where this package says “enforcement-admission proof digest,” it means the
stable `digestCanonical(proof.record)` value stored as
`authentication.record_digest`. The outer authentication wrapper carries a
fresh authorization-status receipt and therefore changes on revalidation; it
is per-check evidence, not the stable proof-record identity.

The reference core is an executable contract harness, not by itself the
production trust boundary. Activation requires bound production paths that
(a) compare every PRECHECK measurement with the adopted policy, host binding,
and measured runtime bytes, (b) enforce the authenticated G0 single-writer
append, (c) bind the exact public-projection allowlist, private-value/pattern
scan, and 8,192-byte limit into the release path,
and (d) validate Sector 12.5 finality before Sector 14 joins that receipt.
Each coordinator/watchdog adapter is one separately digest-bound,
self-contained ESM file loaded only from its exact measured bytes by the pinned
runtime loader.
Local/file/network imports and dynamic import are forbidden, so there is no
separate adapter dependency-closure digest. The exact Node runtime executable,
its code requirement, and both adapter bytes are measured. In enforced mode,
both adapter files are regular, nonsymlink, UID-0-owned files with no
group/world write bit; an explicit local-admin Owner step installs that custody
and a canary proves the user LaunchAgent can read but cannot mutate them.
The source/import check is a static drift/lint gate for reviewed bytes, not a
complete reachability proof, authorization sandbox, or same-user RCE boundary.
Installation also maintains a private append-only phase/failure journal for
resumability; that journal has no AEN or status authority.

The production coordinator adapter must expose the exact durable G0 slot
directive and admission receipt, due-time signed execution-binding/finality
selection, atomic slot writer with an in-transaction admission-clock sample,
read-only final-activation evidence loader, atomic final-activation registration
authority, canonical-latest historical current-LIVE reader, and read-only
`BEGIN_IMMEDIATE` atomic current-state reader plus the append-only
`currentLiveDecisionStore` defined in
`docs/ADAPTER_CONTRACT.md`. Caller-supplied clock, authorization, or evidence
bundles cannot replace those measured interfaces.

The slot directive carries only immutable cadence and predecessor floors.
`loadCurrentSlotDirective()` returns it with the exact
`DURABLE_SLOT_DIRECTIVE_ADMITTED_CURRENT` receipt. At the deadline,
`bindPendingDirectiveForExecution({directiveDigest})` must return the signed
`SLOT_EXECUTION_BINDING_AUTHENTICATED_CURRENT` receipt. The latter selects
exactly `ADOPTED_ANCHOR_BOOTSTRAP` before any eligible Sector 14 finality or
`SECTOR14_VALIDATED_FINALITY` afterward, binds the exact Sector 12.5 and
ancestry-validation digests, and returns the full provenance artifacts behind
those labels. Its directive/admission/receipt/provenance-evidence digests are
carried through the atomic slot CAS. The full artifacts must join the exact
host binding ID, measured Sector 12.5 validator executable/configuration, and
verification key. This mechanism relies on measured G0
adapter/database/key custody; it is not a confidential or privileged-host-
resistant execution boundary.

Every production SQLite connection is itself a measured custody seam. Before
preparing statements and while no transaction/savepoint is active, it must set
and read back foreign keys/recursive triggers as integer `1`, journal mode as
`wal`, synchronous mode `FULL` as integer `2`, and busy timeout as integer
`5000`. The exact seven-key `sqliteConnectionGuards` marker is reverified before
each constitutional transaction. Any mismatch is
`SQLITE_CONNECTION_BOOTSTRAP_GUARD_FAILED`. This is repeated on every open.
Append-only Sector 14 tables forbid `REPLACE`, `INSERT OR REPLACE`, and
`ON CONFLICT ... DO UPDATE`; an idempotent retry verifies the existing
canonical bytes/digest instead of mutating them.
Independent `BEFORE INSERT` collision guards protect each constitutional
primary or natural identity even against a replace-style connection with
pragmas disabled; a duplicate is either byte-identical verified replay or a
hard conflict.

Cutover is recoverable two-phase work, not a fictional transaction spanning
SQLite, files, and `launchd`. Phase 1 freezes the exact enforced runtime,
plists, adapters, Node runtime, verifier, and evaluator, creates the canonical
`agng.sector14.cutover-preparation.v1` object, and appends its digest to
`sector14_cutover_preparations` with the exact G0 AEN preparation event. That
row—not the private phase journal—is the authoritative `PREPARED` record.
Phase 2 stops the jobs and commits only database authority inside one SQLite
transaction, including `prepared_cutover_digest`, the prepared runtime
pointer/digest, and `runtime_convergence_state='PENDING_POSTCOMMIT'`; that
commit immediately creates the fail-closed enforcement boundary. A separate,
resumable launchd switch then loads the exact prepared bytes. Its typed
`sector14_cutover_convergence_receipts` row advances the control record to
`CONVERGED` or `RED_CUTOVER_RUNTIME_MISMATCH`. A crash after the database commit
leaves Sector 14 red until exact convergence; it never reactivates legacy
freshness.
Absence of any exact comparison, enforcement path, or adapter is a blocker, not
a reason to weaken the contract.

The package may be tested on another host, but it may become live only on the
bound Apple-silicon Mini after the physical-host canaries complete. Package
verification is not activation.

## Activation terminals

- `SECTOR14_PACKAGE_VERIFIED_NOT_BOUND`
- `SECTOR14_HOST_AND_SEP_BOUND`
- `SECTOR14_SHADOW_ATTESTATION_GREEN`
- `SECTOR14_SCHEDULED_INTERVAL_GREEN`
- `ENFORCED_EFFECT_AUTHORIZED_NOT_YET_GREEN`
- `SECTOR14_CHAIN_CANARY_FINAL`
- `LIVE_SECTOR14_LOCAL_TEE`
- or a typed `BLOCKED_`, `RED_`, `UNKNOWN_`, or `QUARANTINED_` terminal that
  preserves the original evidence.
