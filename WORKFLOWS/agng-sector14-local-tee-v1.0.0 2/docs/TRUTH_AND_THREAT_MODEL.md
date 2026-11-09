# Truth and threat model

## Constitutional claim

Sector 14 provides **hardware-bound local identity signing, deterministic
measurement receipts, monotonic within-boot scheduling evidence, explicit gap
detection, independent process/container verification, append-only AEN
lineage, and finalized cross-reboot anti-rollback commitments**.

It does not provide confidential computing for arbitrary application code on
Apple silicon.

## Why the distinction matters

Apple's Secure Enclave is a dedicated isolated security subsystem. The public
Security.framework interface lets an application create supported private keys
whose private material is not exportable and ask the Secure Enclave to perform
cryptographic operations. It does not let Sector 14 load Claude, Codex, Grok,
Node, Python, Docker, an agent loop, or arbitrary memory into Secure Enclave
protected execution.

Apple's Virtualization.framework and Docker Desktop provide useful logical
isolation. They do not supply a public Apple API for encrypted, remotely
attestable third-party guest memory comparable to Intel SGX/TDX or AMD SEV.
Sector 14 therefore keeps signing native and uses Docker only for independent
verification.

## Claims matrix

| Claim | Status | Exact interpretation |
|---|---|---|
| The private attestation key is hardware protected | Supported | A persistent NIST P-256 key is generated with the Secure Enclave token and is never exported by Sector 14. |
| A valid signature proves the bound key signed the exact digest | Supported | Subject to correct public-key enrollment and signature verification. |
| Every Sector 14 signature uses the SEP key | Not supported | Hourly hardware envelopes use SEP P-256 `ECDSA_P256_SHA256_DER`; Owner and AEN/G0 authorization, liveness, status, and admission receipts use exact-PEM Ed25519; the Sector 12.5 validator has a separately bound P-256 identity. |
| An Ed25519 key name or decoded DER fingerprint is sufficient | Not supported | Signed AEN wrappers carry the exact PEM bytes in base64, and the admitted fingerprint is SHA-256 of those exact PEM bytes. Algorithm, PEM bytes, fingerprint, purpose, and signed canonical payload must all join. |
| A P-256 signature carries a remotely verifiable Apple SEP-origin certificate | Not supported | The ordinary public key/signature does not itself include an Apple attestation certificate. SEP provenance is host-assisted through controlled enrollment and observed Security.framework attributes. |
| A signature proves all measurement statements are true | Not supported | macOS assembles the envelope; a compromised producer can ask the hardware key to sign dishonest bytes. |
| The unattended signer resists same-user or authorized-service RCE | Not supported | This package does not provide a caller-authenticated XPC enclave. If the native signer is directly callable, compromised code in its authorized user/service context may invoke it. |
| Hashing the signer/coordinator neutralizes RCE | Not supported | A file digest detects changed admitted bytes; it neither proves the running process is uncompromised nor prevents an admitted binary from being invoked or exploited. |
| Agent memory is encrypted from macOS | Not supported | The agents do not execute inside the Secure Enclave or a confidential VM. |
| Changing UTC/time zone/NTP rewrites the cadence | Prevented by design | Deadlines use a monotonic continuous clock. UTC does not determine cadence, but it is a fail-closed security input for finite Owner-authorization expiry. |
| Architecture/chip/memory/FileVault/KEXT posture can drift silently | Prevented for green | Every manifest carries exact typed posture and PRECHECK compares it with the adopted policy/host binding; unknown or changed values make the slot non-green. |
| The clock itself executes the hourly job | Not supported | The self-loop and `launchd` execute code; the clock is an observation source. |
| Sleep can hide a missed hour | Detected | The selected continuous clock includes sleep, and a late wake yields a gap. |
| Power-off periods contain attestations | Not supported | No local code runs while powered off. A reboot transition and missing-period gap are recorded. |
| A raw `CNTVCT_EL0` value is unspoofable to a guest | Not supported | Guests see virtualized time under host control. Production uses the documented host API and still does not claim compromised-kernel resistance. |
| Docker is a TEE | Not supported | It is an isolated verifier inside Docker Desktop's Linux VM, still subordinate to the host. |
| Docker plus a SEP signature proves agent memory or model behavior | Not supported | The verifier checks typed evidence and cryptographic joins; it cannot inspect or attest an agent's complete runtime state, reasoning, remote inference, or model behavior. |
| Separate coordinator/watchdog adapter modules isolate same-user code | Not supported | Distinct self-contained measured modules and factory surfaces provide least-privilege contract separation, but both launchd jobs share the user account and pinned Node runtime. They are not an XPC/sandbox/ACL isolation boundary. |
| Static adapter-source scanning is an authorization sandbox | Not supported | The allowlist scanner is fail-closed lint/drift detection over exact reviewed bytes. It cannot prove complete JavaScript reachability or contain constructor/global escape, Node `vm`, same-user RCE, or a compromised host. |
| A durable slot directive proves current AEN/finality | Not supported | The directive is an immutable cadence/predecessor floor. Current state requires its exact G0 admission receipt plus a fresh due-time G0 Ed25519 execution-binding receipt and commit-time extension/no-conflict checks. |
| The G0 execution-binding receipt makes direct database/key custody trusted against privilege | Not supported | It authenticates exact bytes and closes schedule/current-state races inside the adopted adapter contract. Compromise of the G0 adapter, direct database authority, receipt key, or privileged host remains outside the guarantee. |
| A finalized chain commitment proves the agent executed correctly | Not supported | It proves that consensus finalized a commitment to claimed evidence. Local verification establishes what the commitment represents. |
| The final activation row is perpetual current LIVE | Not supported | It is historical bootstrap evidence. Current state is recomputed as `CURRENT_LIVE_GREEN|CURRENT_LIVE_RED` from an independent native clock sample and one measured G0 atomic latest-state read. |
| Expiry or revocation prevents the system from recording RED | Not supported | Positive effects stop, but the narrow measured current-decision store may atomically append a reasoned non-authorizing RED against the exact latest snapshot. It cannot turn that failure-write capability into green/sign/release authority. |
| Finalized continuity detects local rollback | Supported within model | A local history older or divergent from the trusted finalized commitment is rejected. It does not restore deleted private evidence. |
| The receipt proves a remote model's identity/weights | Not supported | Cloud model execution is outside the local attestation boundary. Local model digests may be referenced only when another adopted sector supplies them. |
| Process memory hashing proves runtime integrity | Not supported | Memory is mutable, nondeterministic, incomplete, and host-readable. Sector 14 deliberately does not use it. |

## Assets

- the AEN root endpoint bindings and their current liveness;
- the Sector 14 Secure Enclave private-key capability and enrolled public key;
- AEN event history, epoch, custody fences, PEACH receipts, and activation
  record;
- coordinator, native signer, watchdog, verifier, configuration, policy,
  launchd, Docker image,
  and package bytes;
- full local attestation envelopes and verification receipts;
- Cosmos publication signer custody and trusted finality state;
- private local paths, configuration, source/corpus, generations, prompts, and
  credentials.

## Adversaries and failures considered

1. An unprivileged local process modifies a measured file, kills a job,
   replays an old envelope, changes wall time, forges a root name, or writes a
   fake verifier receipt.
2. A compromised or malicious agent emits instructions through corpus/model
   output or tries to expand its filesystem/network/chain authority.
3. A container process tries to reach the network, Docker socket, project
   tree, host PID namespace, credentials, or signing service.
4. Local storage is restored from an old backup while the public AEN chain
   retains a newer finalized commitment.
5. The Mac sleeps, reboots, powers off, experiences memory pressure, loses
   Docker, or loses chain connectivity across a deadline.
6. A chain RPC lies, a transaction fails in execution, or a broadcast receipt
   is misrepresented as finality.
7. An operator accidentally binds the wrong host, key, root endpoint, chain,
   image, binary, or policy.

## Explicitly outside the guarantee

- a fully compromised macOS kernel, hypervisor, Secure Enclave firmware, or
  physical hardware adversary;
- denial of service by a privileged administrator, shutdown, disk destruction,
  or network partition;
- confidentiality of active agent memory from the host;
- correctness, truthfulness, safety, or provider identity of model output;
- security of an unmeasured dependency, RPC server, cloud provider, or terminal
  application;
- recovery of deleted private evidence from a public digest;
- validator-set safety beyond the adopted CometBFT trust assumptions.

When an out-of-model event is suspected, status is `QUARANTINED`; the system
does not claim that the hardware signature overcomes it.

## Threat controls

| Threat | Required control | Failure result |
|---|---|---|
| Envelope replay | sequence, previous digest, boot session, continuous tick, AEN head, finalized predecessor | `QUARANTINED_REPLAY` |
| Wall-clock manipulation | cadence, lateness, replay, and gap decisions use continuous ticks rather than UTC; Owner-grant expiry and fresh authorization-status receipts still use UTC and fail closed on invalid/ambiguous time | `RED_CLOCK_BINDING` for cadence-binding drift; authorization withheld on invalid/expired UTC status |
| Missed execution | absolute deadlines, self-loop, watchdog, gap receipt | inspector `RED_DEADLINE_MISSED`; admitted slot `RED_GAP`; per-root `LOCAL_HW_RED` |
| Measured-file drift | immutable manifest and byte hashes, exact Node runtime executable/code requirement, self-contained adapter bytes and enforced root-owned custody; code-signing evidence where available | `RED_MEASUREMENT_DRIFT` |
| Wrong key or key deletion | pinned public-key fingerprint; no automatic replacement | `QUARANTINED_KEY_IDENTITY` |
| Fake root identity | exact host-qualified endpoint/session binding and current AEN epoch/fence | `QUARANTINED_ROOT_BINDING` |
| Verifier compromise or bypass | digest-bound independent receipt, hardened container, coordinator recheck | `RED_VERIFIER` |
| Local history rollback | compare local head to trusted finalized public commitment | `QUARANTINED_ROLLBACK` |
| Chain ambiguity | trusted header/validator evidence, code-zero execution, application readback | chain pending/failed with live status withheld, or `QUARANTINED_CHAIN` |
| Public data leak | allowlisted projection and negative redaction scan before signing/broadcast | `BLOCKED_PUBLIC_PROJECTION` |
| Prompt injection | all evidence content is data; no execution of embedded instructions | `QUARANTINED_INPUT` |
| Unadmitted SEP signature | exact binding/sequence, Docker PRECHECK+POSTCHECK, G0 one-writer admission, AEN epoch/fence, and standing-policy checks | Signature is preserved as evidence but cannot become `LOCAL_HW_GREEN` or authorize publication |
| Replayed final-activation validation lease | separate read-only validation receipt; later atomic G0 registration samples a new `FINAL_ACTIVATION` status and native clock through connection-local guards | registration refused; no LIVE event/row |
| SQLite pragma/durability drift or replace-style mutation | on every connection, outside a transaction and before statement preparation, set/read back foreign keys and recursive triggers as integer `1`, journal mode `wal`, synchronous `FULL`/integer `2`, and busy timeout integer `5000`; reverify the exact seven-key guard before each transaction; forbid replace/mutating UPSERT on append-only tables | `SQLITE_CONNECTION_BOOTSTRAP_GUARD_FAILED`; no admission, successor advance, registration, or current-green decision |
| Duplicate constitutional identity | independent `BEFORE INSERT` collision guards plus adapter read-and-compare idempotency; never replace or mutate an admitted identity | identical bytes may be returned as replay; any conflicting bytes fail closed |
| Stale/substituted slot state or finality fallback | G0 directive-admission lineage; same-boot pre-call ≤ signed ≤ post-call execution receipt; inclusive 120-second coordinator freshness; canonical G0-ledger finality selection; both receipt digests in plan/slot/commit CAS; permanent anchor-fallback exclusion after eligible Sector 14 finality | `SLOT_EXECUTION_BINDING_*` or `SLOT_DIRECTIVE_CAS_CONFLICT`; no root admission or successor advance |

“UTC is informational” applies to cadence and attested elapsed time only.
Authorization leases use UTC as a security-relevant expiry input and therefore
fail closed when trusted UTC cannot be established; this lease clock is not
hardware-rooted by Sector 14. A policy that labels wall time informational for
all security decisions while still enforcing UTC expiry is internally
inconsistent and cannot be adopted LIVE.

## Managed Device Attestation

Apple Managed Device Attestation can attest device identity and security posture
through device-management or ACME flows and Apple attestation servers. It is
not an arbitrary local application-payload signing API and requires a managed
deployment/backend validation context. Sector 14 therefore does not claim or
require it. A future managed-device successor could add its certificate as a
separate evidence type without weakening or silently replacing the local
contract.

Even then, Apple Managed Device Attestation is device/posture attestation, not
an API for certifying arbitrary Sector 14 payload execution. A remote chain
observer in this version can verify that the pinned P-256 key signed exact
bytes; it cannot independently derive from that signature alone that Apple SEP
generated or used the key.

## Key-oracle limitation

An unattended background key must be usable without a physical confirmation on
every hour. A sufficiently privileged compromise of the active user context may
therefore be able to invoke the signing service even though it cannot export the
private key. Schema validation, measurement checks, process separation, rate
limits, a digest-bound signing interface, and chain review reduce misuse; they
do not erase this limitation. It is a principal reason Sector 14 is not called
host-compromise-resistant confidential computing.

The same limitation applies to same-user remote-code execution and to an
already authorized service context. Binary hashing and code-signature evidence
do not neutralize RCE. The delivered package does not implement a caller-
authenticated XPC enclave or another hardware-isolated caller-authorization
boundary. If the native signer remains directly callable, **signing-oracle
resistance is an out-of-profile activation caveat, not a solved property**.

This does not make every signature green. The AEN verifier, adopted
host/policy binding, root-record freshness, PRECHECK/POSTCHECK joins, G0
single-writer boundary, sequence/replay rules, and narrow Cosmos standing policy
must all admit the exact object. An unadmitted or out-of-window hardware
signature remains non-green evidence and cannot by itself release a chain
effect.
