# Install and cut over on the Apple M4 Mini

This is an execution map, not permission to mutate the physical host. Use the
identical Owner steering prompt and current AEN custody ceremony. Commands in
the package are inert until their owning gate is satisfied.

## 1. Physical-host preflight

C0 performs read-only discovery and records exact output digests. A0 repeats
the security-critical checks independently. G0 creates an unbound activation
work record without changing live status.

Required facts:

- architecture is `arm64`, hardware is the intended Apple M4 Mini, and physical
  memory is the expected 16 GiB class;
- exact macOS product version/build and current boot session;
- Secure Boot policy is Full Security, SIP is enabled, FileVault is enabled,
  and no unreviewed third-party kernel extension is admitted;
- the canonical project root, active AEN database, event head, epoch/fence,
  owner key, root endpoint subjects, and predecessor `aen_attest` state;
- exact Docker Desktop/engine/Compose versions, context, socket, current
  resource settings, and absence of a remotely exposed daemon;
- current Sector 12.5 chain ID, allowlisted message type, Mini signer partition,
  account, trusted finality state, and RPC/query endpoints;
- available Xcode/Swift toolchain and code-signing identities without exporting
  or repurposing any credential.

Sector 14 does not automatically enable FileVault, SIP, Full Security, MDM,
Docker Business features, remote access, or a code-signing identity. A failed
or unknown requirement is a blocker for live status, not an invitation to
change the Mac silently.

## 2. Stage immutable bytes

1. Verify the delivered archive/checksum and internal manifest.
2. Copy it into a versioned, noncanonical staging directory outside source,
   corpus, registries, generations, and active AEN state.
3. Run dependency-free package tests and JSON/schema/syntax checks.
4. Record toolchain versions and all produced binary/configuration digests.
5. Verify each coordinator/watchdog adapter is one self-contained ESM file.
   Reject local, absolute, `file:`, network, re-exported local, and dynamic
   imports; production loads only the measured bytes through the pinned
   reviewed loader. No
   separate dependency-closure digest exists. This static check detects drift
   in reviewed bytes; it is not a complete reachability proof, authorization
   sandbox, or same-user RCE boundary.
6. Pin the exact Node runtime absolute path, executable SHA-256, and macOS
   code/designated-requirement digest. The rendered plists must use that exact
   executable; a PATH-resolved or silently upgraded Node binary is forbidden.
7. In shadow, keep both adapter files regular, nonsymlink, and not group/world
   writable. Before ENFORCED mode, an attended local-admin Owner step installs
   the reviewed copies in a versioned `root:wheel` location, owned by UID 0,
   still without group/world write, and readable by the LaunchAgent identity.
   Hash after the ownership/mode transition. A terminal agent must not invoke
   `sudo` or change this custody without that explicit ceremony.
8. Build the native signer, coordinator/watchdog, and Docker verifier image only from
   the verified local package context. No floating tag is admissible.
9. If local code signing is used, record its designated requirement and binary
   digest. An ad-hoc signature supplies code-structure enforcement, not a
   third-party developer identity; never claim otherwise.

The Docker image must be addressed by immutable image digest. Do not mount the
project root or Docker socket into it.

Create the private append-only phase/failure journal before the first staged
mutation. Each record binds phase, task/idempotency key, input digests,
result/receipt digests, terminal, and predecessor journal digest. It supports
safe resume but is not an AEN ledger, approval record, or source of green.

## 3. Bind the host

First copy the manifested candidate policy into a host-private activation area.
The only permitted candidate-to-adopted transformation is changing
`policy_status` from `CONSTITUTIONAL_POLICY_CANDIDATE_NOT_ACTIVE` to
`CONSTITUTIONAL_POLICY_ADOPTED_ACTIVE`; every other key, value, and array order
must remain exactly equal to the manifested candidate. Run the measured
adopted-policy validator over both canonical objects before using the adopted
digest. Do not edit the packaged candidate or insert host facts into policy.
Owner, A0, C0, and G0 admit the exact adopted-policy digest; any other change is
a new WRITE_FORWARD policy successor. If the executable validator/schema is
absent, activation is blocked rather than improvised.

G0 materializes `config/host-binding.template.json` into a new activation-scoped
record. C0 then renders `machine/runtime-config.template.json` by deterministic
field mapping from that exact host-binding digest; A0 independently checks the
mapping. Every `null` must be replaced from observed evidence. Empty strings,
generic hostnames, `latest`, environment-dependent paths, or inferred defaults
are invalid.

The runtime document supplies the immutable CLI activation state, exact Node
runtime path/executable/code-requirement digests, distinct
absolute measured coordinator- and watchdog-adapter paths, daemon loop mode,
writer/capability binding, and
cadence/AEN/chain activation anchors. Current hourly AEN heads/fences and
predecessor finality values come from the bound state provider; they must not
force the runtime file or digest to change each hour.
The host binding keeps stable adoption anchors—`adopted_epoch_id`,
`minimum_fence_anchor`, `initial_event_head_digest_sha256`, and the trusted
chain anchor—rather than pretending an hourly mutable head is a static host
identity. The runtime self-binding digest and final file hash are added first
to the enforcement-admission proof and later referenced by the final activation
record; each rendered launchd plist binds the exact runtime path and is
separately measured. No adapter may translate or override a bound field
silently.

C0 verifies the complete record against the running components. A0 recomputes
the binding digest from independently collected facts. If the three views
differ, stop in `QUARANTINED_BINDING_CONFLICT`.

The binding does not carry a self-digest. G0/AEN, the enforcement-admission
proof, and the final activation record store the SHA-256 of the final canonical
binding bytes. Host-binding adoption, effect admission, final-live computation,
and the `AEN_ATTESTATION_COMMITMENT_V1` standing publication authorization are
separately receipted acts.

Do not add approval flags, authorization IDs, canary results, or current
launchd-loaded observations to the host binding. It is stable facts/config
only. Those mutable/adoption facts belong to the authenticated G0 enforcement
proof, final activation record, and runtime evidence.

## 4. Enroll the Secure Enclave identity

Key enrollment is a one-time Owner ceremony:

1. Confirm no active Sector 14 key already exists under the exact application
   tag/access group.
2. Generate a NIST P-256 key with `kSecAttrTokenIDSecureEnclave` in the bound
   Keychain context. The private key is not exported.
3. Use an accessibility class explicitly compatible with the adopted
   background service. The package baseline is
   `kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly`, so the service remains
   blocked after reboot until that user has unlocked once.
4. Export only the public key, derive its SHA-256 fingerprint, and bind the
   fingerprint to the activation work evidence; the enforcement proof and
   final activation record later bind the exact enrolled fingerprint.
5. Run one shadow canary through the signer's only admitted protocol and
   purpose—`AGNG-SECTOR14-HARDWARE-BOUND-ATTESTATION/1.0` and
   `AEN_HOURLY_ROOT_ATTESTATION`—and bind its signed-request and signature
   digests to the activation work evidence and final activation record after
   the host binding bytes are final. The
   canary digests do not live inside the host binding they commit to; that would
   be circular. Do not invent a generic enrollment or gap signing domain that
   the native signer does not implement.
6. Have A0 independently verify the public key, signature algorithm, challenge,
   Keychain attributes that are observable, and nonreplacement rule.

Enrollment records host-observed SEP attributes; it does not manufacture an
Apple remote-attestation certificate. Public verification later proves
possession/use of the pinned P-256 key, not Apple-certified SEP provenance.

Do not generate a new key on an error. An unexpected existing key, missing key,
or changed public fingerprint is quarantined and requires Owner-directed
recovery.

## 5. Stage the two launchd jobs

The package installs two distinct labels in the exact adopted service domain:

- `com.agng.sector14.coordinator`
- `com.agng.sector14.watchdog`

The coordinator owns the self-enforced absolute-deadline loop and invokes the
native SEP signer helper through a bounded interface. `launchd` owns coordinator
restart; the separately scheduled watchdog only observes liveness and stale
deadlines and cannot sign or restart state itself. Each receives only the minimum
explicit environment and filesystem permissions. Neither plist contains a
secret.

Before enforcement, run both jobs as their actual user LaunchAgent identity.
Prove that identity can read the two UID-0-owned adapter files and start the
bound modules, but cannot write, replace, rename over, chmod, or chown either
file. This is a custody canary, not proof of isolation from same-user RCE: the
two jobs still share a service account and Node runtime.

The watchdog job points to its distinct measured, self-contained watchdog
adapter. It must never load the coordinator adapter or expose a G0 writer or
activation-authority factory through its returned surface. A canary must prove
that invoking the watchdog subcommand returns only the bounded read/local-
observation/nudge interface. This does not prove that malicious code running as
the same user cannot separately invoke the coordinator subcommand or read its
module.

Use modern ServiceManagement registration when the packaged deployment
supports it; otherwise use the reviewed launchd plist path appropriate to the
bound service account. Never load an unrendered template. Validate the rendered
plist, executable ownership/mode, arguments, working paths, logs, and code
requirement before bootstrap.

The packaged baseline is coordinator `KeepAlive=true` with a 300-second
throttle, a notify-only watchdog every 300 seconds, and both stdout/
stderr paths set to `/dev/null`. Do not claim crash-loop quarantine or log
rotation unless a later measured successor actually implements them.
An injected clean coordinator exit must be observed as a typed failure and
relaunched after the throttle; a deliberate exact `bootout` must remain stopped
until the corresponding reviewed `bootstrap`.

Before effect admission, the rendered jobs may be loaded only against the
staging-only shadow runtime so their real cadence/restart behavior can be
measured. They must not have canonical AEN or publication capability. Cutover
binds the separately rendered `SECTOR14_ENFORCED` runtime; it never turns an
unmeasured plist or mutable argument into a live job.

Because the baseline key becomes available only after first unlock, a rebooted
job must report `BLOCKED_KEYCHAIN_PRE_FIRST_UNLOCK`, not generate a replacement
or claim a missed proof.

## 6. Start the isolated verifier

Start one small verifier container—not one VM per AI provider—with the policy's
required controls:

- image digest pinned;
- `network_mode: none`;
- read-only root filesystem;
- non-root user, all capabilities dropped, no-new-privileges;
- 128 MiB memory cap, exact policy/host JSON string `cpu_limit="0.25"`, and
  32 PID cap; reject a fractional JSON number or any other spelling before
  handing the validated quota to Docker;
- read-only evidence input and bounded output only;
- no host, SSH, credential, project, source, model, Keychain, AEN DB, Cosmos
  key, or Docker socket mount.

The 16 GiB machine continues to run its existing cloud-agent clients and local
systems. Sector 14 must not allocate three 3-GiB VMs or change Docker Desktop's
global memory setting without a separate capacity decision.

## 7. Shadow and failure canaries

While the predecessor remains authoritative, run at least:

- valid enrollment and valid slot;
- wrong key, wrong root subject, missing/duplicate root-specific envelope, and
  divergent shared evidence/slot/deadline;
- mutated payload/signature/policy/binding/binary/config/image;
- replayed sequence, wrong previous digest, stale AEN epoch/fence, and local
  history older than the finalized public anchor;
- simulated early/on-time/late/multiple-missed deadlines using a test-only
  injected clock; production must refuse that clock;
- real sleep/wake, coordinator restart, watchdog invocation failure/recovery,
  Docker loss/recovery,
  and reboot/first-unlock transition;
- public-projection secret/path/source-text redaction;
- CheckTx success followed by execution failure, delayed inclusion, wrong
  AppHash/readback, and RPC disagreement;
- proof that no test modified source, registries, generations, canonical
  artifacts, or predecessor evidence.

At least one shadow interval must run for a real 3,600 seconds under the
measured production clock and launchd pair. A virtual-clock or accelerated
interval may test failure logic but cannot satisfy the enforcement gate.

The shadow pass must also prove every production seam rather than infer it from
reference unit tests: exact evidence-to-binding/runtime comparison in PRECHECK,
authenticated G0 single-writer admission, content-aware public
projection scanning plus the 8,192-byte ceiling, and the bound Sector 12.5
finality adapter. A schema-only precheck, in-memory store, key-name-only scan,
or caller-provided finality booleans cannot pass activation.

Also canary the exact coordinator surfaces in `docs/ADAPTER_CONTRACT.md`:
durable G0 slot-directive plus
`DURABLE_SLOT_DIRECTIVE_ADMITTED_CURRENT` event-lineage receipt; exact
`bindPendingDirectiveForExecution({directiveDigest})` provider metadata;
full `provenance_evidence` and measured host-binding/finality-adapter/key joins;
same-boot pre-call ≤ signed ≤ post-call observations and inclusive 120-second
freshness; both `ADOPTED_ANCHOR_BOOTSTRAP` and
`SECTOR14_VALIDATED_FINALITY` branches; permanent anchor-fallback exclusion,
malformed-newer-finality rejection, receipt substitution rejection, and
provenance-artifact substitution rejection, exact
`slot_execution_provenance_evidence_digest`, and commit-time current-extension/
successor CAS; in-transaction slot clock;
read-only final-activation evidence loading; separate atomic final registration
with all three `sector14_registration_clock_*` functions; canonical-latest
historical current-LIVE evidence; and a `MINI/G0` `BEGIN_IMMEDIATE` atomic
latest-state read. Prove none accepts caller clock, caller authorization, or a
caller-selected evidence bundle.

Mock keys and virtual clocks are test-only. Their presence in a production
binding is a blocker.

Canary every production SQLite path—the hourly coordinator writer, cutover and
convergence writers, final-activation registration writer, and current-LIVE
atomic reader. Immediately after each connection opens, while autocommit is
active and before any transaction/savepoint or statement preparation, execute
and read back `PRAGMA foreign_keys=ON` and
`PRAGMA recursive_triggers=ON` as integer `1`,
`PRAGMA journal_mode=WAL` as string `wal`,
`PRAGMA synchronous=FULL` as integer `2`, and
`PRAGMA busy_timeout=5000` as integer `5000`. Require the exact seven-key
`sqliteConnectionGuards` metadata and reverify it before each constitutional
transaction. Any mismatch must return
`SQLITE_CONNECTION_BOOTSTRAP_GUARD_FAILED`. Repeat after restart or reopen.
Prove a controlled `REPLACE`, `INSERT OR REPLACE`, and
`ON CONFLICT ... DO UPDATE` attempt cannot mutate an append-only admitted row.
No canary may leave a test row or change existing canonical bytes.

## 8. Admit effects, cut over, then compute live

The Owner reviews and signs the exact policy/binding/manifest/key/enforcement
candidate digest. `MINI/C0`, `MINI/A0`, and `MINI/G0` provide their distinct
adoption receipts. Under that attended grant, G0 applies the append-only
migration only into `STAGED` mode; legacy freshness remains authoritative and
canonical Sector 14 effects remain disabled. A0 independently verifies the
SQL authorization/immutability/negative gates and issues the exact
schema-adoption receipt.

G0 then authenticates the exact
`AGNG-SECTOR14-ENFORCEMENT-ADMISSION-PROOF/1.0.0` with state
`ENFORCED_EFFECT_AUTHORIZED_NOT_YET_GREEN`. That proof binds all adopted bytes,
the distinct `SECTOR14_LOCAL_TEE_ACTIVATION` and
`AEN_ATTESTATION_COMMITMENT_V1` Owner authorizations, the canonical G0 writer,
the canary receipt set, the schema-adoption receipt, and the pre-live gates. It
does not claim a first live slot or current-slot finality.

Cutover is a recoverable two-phase procedure:

Before every `BEGIN IMMEDIATE` below, establish and read back the production
connection pragmas described in the canary gate. A failed or ambiguous
readback blocks the operation; it is not repaired inside the transaction.

1. Render, validate, and freeze the exact enforced runtime, both launchd
   plists, root-owned adapters, Node/runtime bytes, adopted policy/host binding,
   production freshness evaluator, and verifier binding. Materialize and
   validate `machine/cutover-preparation.template.json` with
   `validateCutoverPreparation()`, compute
   `deriveCutoverPreparationDigest()` over the exact canonical object, require
   that digest as the SQL primary key, and append it plus the exact
   `SECTOR14_CUTOVER_PREPARED` G0 event to
   `sector14_cutover_preparations`. This typed row is the durable `PREPARED`
   authority; the private phase journal is only resume evidence. Replace every
   template null and bind the exact coordinator argument vector `[NODE,
   --disallow-code-generation-from-strings, CLI, coordinator, --config,
   POLICY, --runtime, RUNTIME]` and watchdog vector `[NODE,
   --disallow-code-generation-from-strings, CLI, watchdog, --config, POLICY,
   --runtime, RUNTIME, --notify-only]`. The live-schema branch rejects empty,
   short, reordered, additional, or obsolete-VM-flag vectors.
2. Stop both jobs and prove there is no in-flight shadow or legacy challenge.
3. In one `BEGIN IMMEDIATE` transaction, revalidate the authenticated proof and
   current Owner authorization-status receipt, recheck the AEN head/fence and
   exact preparation row, promote the candidate binding to CURRENT, change the
   staged protocol to ENFORCED, persist `prepared_cutover_digest`,
   `prepared_runtime_binding_digest`, `prepared_runtime_config_path`, and
   `runtime_convergence_state='PENDING_POSTCOMMIT'`, leave
   `convergence_receipt_digest` null, and append the cutover event. Do not claim that this SQLite
   transaction also changes files or launchd processes.
4. After commit, load the exact PREPARED plists/runtime, start the jobs, compare
   their running arguments and all measured bytes with the database pointer,
   validate the canonical convergence object, and append its exact
   `sector14_cutover_convergence_receipts` row only after
   `validateCutoverConvergenceReceipt()` and canonical digest equality. Advance the control state to
   `CONVERGED` only with that receipt; otherwise record
   `RED_CUTOVER_RUNTIME_MISMATCH` and remain fail-closed. The nullable
   `NOT_OBSERVED_TEMPLATE` branch is never a receipt. A live `CONVERGED`
   receipt requires nonnull evidence, exact labels/vectors, both services
   loaded, and no mismatches; a live red receipt requires nonnull observations
   and at least one exact allowlisted mismatch field.

The database commit is the fail-closed authority boundary. A pre-commit crash
leaves STAGED/legacy authority and resumes the same PREPARED work. A
post-commit/pre-switch crash leaves the database ENFORCED and reports
`RED_CUTOVER_RUNTIME_MISMATCH` until the exact prepared switch completes; it
never re-enables legacy freshness. Missing or changed prepared bytes are
quarantined. The final `AGNG-SECTOR14-FINAL-ACTIVATION-RECORD/1.0.0` does not exist
yet; otherwise the first live canary would depend circularly on its own result.

After the cutover fence:

- legacy challenge/echo remains queryable but cannot satisfy freshness;
- the coordinator, native signer, and watchdog use only production clock/key interfaces;
- if cutover remains in the same adopted boot session, the first immediate slot
  may establish `LOCAL_HW_GREEN` after PRECHECK, SEP signing, POSTCHECK, and AEN
  admission; after any boot change, the first post-boot slot cannot be green;
- the already-admitted real 3,600-second shadow interval must remain valid, and
  the first effect-authorized slot must retain the same enforced runtime digest;
- one public-safe commitment must reach verified chain finality;
- overall live status is withheld until all three root slots and chain evidence
  are current.

After those facts exist, G0 constructs the immutable final activation record
from only preexisting triad/head, finality, enforcement, and authorization
evidence. It contains no self-digest or later validation/registration receipt.
The measured `validate-final-activation` CLI samples native time, obtains the
complete evidence through read-only `finalActivationAuthority`, verifies a
fresh purpose-bound status, and emits the separate
`FINAL_ACTIVATION_VALIDATED_READY_FOR_DISTINCT_G0_REGISTRATION` receipt with no
registration side effect.

The measured `register-final-activation` CLI then passes only that immutable
record and validation receipt to `finalActivationRegistrationAuthority`. That
authority must enter `BEGIN_IMMEDIATE`, sample a second later same-boot native
observation and fresh same-record authorization inside the transaction, and
install the exact three connection-local SQL guards
`sector14_registration_clock_boot_session_id`,
`sector14_registration_clock_continuous_ns`, and
`sector14_registration_clock_utc`. The same transaction appends the distinct
`SECTOR14_LOCAL_TEE_LIVE` event and final row and returns
`FINAL_ACTIVATION_REGISTERED`. Caller clock/auth fields, a replayed validation
lease, a missing guard, or cross-boot registration fail closed. SQLite does not
compute SHA-256; measured canonical validation remains mandatory. A0
recomputes it independently, and C0 verifies resource and immutability
evidence. The same effect-authorized runtime digest is retained; there is no
rewrite from an “ENFORCED” runtime into a separate “LIVE” runtime.

The final record binds both policy forms—`policy_candidate_sha256` for the
manifested candidate and `policy_sha256` for the status-only active
derivative—and `final_activation_schema_sha256`. PRECHECK must already have
joined that schema to
`host_binding.components.final_activation_schema_digest_sha256` through
`measurements.final_activation_schema_digest`. A missing or substituted schema
digest is an activation blocker.

Finally, `current-live` must sample the native clock independently and obtain
one canonical-latest historical view plus one `MINI/G0` `BEGIN_IMMEDIATE`
atomic latest-state view. Only a `CURRENT_LIVE_GREEN` result permits the system
to emit the historical terminal:

```text
LIVE_SECTOR14_LOCAL_TEE
```

## 9. Installation receipt

The final receipt reports absolute local paths privately, version/digest of
every adopted component, key fingerprint, service-domain/labels, Docker image
digest and controls, predecessor/cutover event heads and fences, test/canary
counts, first real scheduled interval, chain transaction/block/application
proof, root and Owner signatures, source/canon before/after digests, failures,
and the computed terminal.

The public receipt contains only the allowlisted projection.
