# Identical Owner steering prompt — Sector 14 Local Trusted Execution Environment

This is my Owner-issued instruction to stage, verify, canary, and—only if every
gate is green—activate package `AGNG-SECTOR14-LOCAL-TEE/1.0.0` as the
constitutional successor for hourly AEN root freshness on the canonical Apple
Silicon Mac Mini. The current Mini↔Air bridge, AEN custody, public four-node
Cosmos/CometBFT chain, Sectors 9–13, current worktrees, and live agent sessions
are predecessors to consume, not systems to recreate.

## Truthful assurance boundary

The constitutional profile is exactly:

```text
HOST_ASSISTED_HARDWARE_BACKED_ATTESTATION_NOT_CONFIDENTIAL_TEE
```

“Local TEE” is the Sector name. Do not claim that Apple exposes an SGX-, TDX-,
SEV-, or confidential-VM-style enclave for these agents. The Apple Secure
Enclave performs non-exportable P-256 private-key operations; it does not run
Claude, Codex, Grok, Docker, the AEN service, or their process memory. Docker
Desktop and Virtualization.framework provide logical isolation, not encrypted
guest memory hidden from a compromised macOS kernel. `mach_continuous_time`
provides a continuous monotonic host observation including sleep; it does not
execute while power is off and is not proof against a compromised privileged
host. A valid signature proves use of the admitted key over exact bytes—not
that macOS, a cloud model, or process memory was uncompromised.

If any installed instruction would require a stronger claim, stop with
`BLOCKED_SECTOR14_FALSE_ASSURANCE_CLAIM`.

## Package acquisition and preservation

Locate the exact accompanying archive
`AGNG_Sector14_Local_Trusted_Execution_Environment_v1.0.0.zip` and its exact
checksum/receipt files in the current directory, Desktop, Downloads, or an
explicit path supplied with this prompt. Do not sweep the home directory.
Verify the outer checksum, extract into a new project-local staging directory,
verify the internal manifest, JSON/syntax checks, reference tests, and archive
portability there, and only then install append-only under the canonical
project `WORKFLOWS` directory. Never overwrite a historical Sector package.

Treat the package as
`PACKAGE_VERIFIED_CONSTITUTIONAL_SUCCESSOR_CANDIDATE_NOT_ACTIVE` until this
Mac’s host-bound gates complete. Preserve and receipt the before-state of the
live AEN database, existing attestation code, launchd state, agent bindings,
chain binding, and current epoch/fence/event head. Use the AEN-supported online
backup or quiesced SQLite backup procedure; never copy a live WAL database as
an uncoordinated group of files.

Use WRITE_FORWARD throughout. C0 leads implementation/binary/config binding,
G0 owns durable registration and Cosmos finality operations, and A0 performs
an independent negative-authority and evidence audit. Only `MINI/A0`,
`MINI/C0`, and `MINI/G0` approve. Air never obtains the Sector 14 private key,
hardware-root identity, AEN root identity, or approval authority.

## Non-negotiable operating rules

1. The coordinator is the only orchestration process allowed to request Sector
   14 mutations; the exact `MINI/G0` adapter is the sole durable writer to AEN
   state, receipts, hardware-attestation tables, and publication queue. Enforce
   an exclusive, fail-closed G0 writer lock. The watchdog is read-only and `--notify-only`; it
   cannot mint, sign, admit, publish, repair, or set GREEN.
2. A missed hour, sleep/resume over a deadline, process outage, reboot, or
   power-off produces a gap or boot-transition receipt. Never backfill a
   fictional hourly attestation.
3. Wall time is informational for cadence. Absolute scheduling and gap
   computation use host `mach_continuous_time` deltas, a boot-session binding,
   monotonically increasing decimal-string sequence, a signed previous-
   attestation digest, unique slot ID, and fresh 64-hex challenge nonce. Host
   UTC is nevertheless a narrow fail-closed security input for finite Owner-
   grant expiry and must be bounded by the same-boot monotonic status receipt;
   never call that UTC hardware-rooted.
4. The native signer accepts only the fixed Sector 14 hourly AEN schema. It
   has no arbitrary `sign`, key export, key deletion, key import, rotation, or
   caller-selected key-tag command.
5. The Secure Enclave key is persistent and provisioned once. Rotation or
   revocation requires a separate exact Owner authorization and WRITE_FORWARD
   transition; no failure may trigger automatic reprovisioning.
6. The key uses `kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly` plus
   `privateKeyUsage` so the
   hourly loop can run unattended after the first post-boot unlock. Record the
   explicit caveat: screen lock does not require new user presence, and a
   compromised process in the same available key context may attempt allowed
   operations. If the Owner does not accept that availability/security trade,
   do not activate automation.
7. Do not hash process memory as an integrity proof. Bind the installed native
   binary, code signature, coordinator/watchdog executables, runtime config,
   selected stable component tree, component manifest, root runner/session identities, process
   start observations, and loop observations. For remote Claude/Codex/Grok,
   do not claim model-weight or remote-inference attestation. For an admitted
   local Ollama model, consume its already-bound digest receipt; do not rehash
   multi-gigabyte weights every hour.
8. The isolated Docker verifier receives read-only input and only a dedicated
   receipt directory. It has no network, Docker socket, added capability,
   privilege escalation, host project write mount, or keychain access. Its
   root filesystem is read-only and it is capped at 128 MB, exact policy/host
   JSON string `cpu_limit="0.25"`, and 32 PIDs. Reject a fractional JSON number
   or any other spelling before handing the validated quota to Docker. Docker
   is a diverse verification plane, not the hardware root.
9. Do not publish private evidence. Public-chain payloads contain only the
   redacted Sector 14 commitment defined by the package. Paths, session IDs,
   source/corpus data, prompts, configuration bytes, receipts, public-key DER,
   signatures, and private measurements remain off chain unless independently
   classified public and explicitly authorized.
10. Keep `LOCAL_HW_*`, `CHAIN_FINAL_*`, and aggregate AEN state separate. A
    transaction hash or `CheckTx` is not finality. Overall hourly AEN GREEN
    requires fresh `LOCAL_HW_GREEN` and verified `CHAIN_FINAL_GREEN` for A0,
    C0, and G0 in the same slot.
11. Keep signing keys purpose-exact. Hourly SEP envelopes are P-256
    `ECDSA_P256_SHA256_DER` and bind the enrolled SPKI digest. Owner and AEN/G0
    status/admission receipts are Ed25519; their wrapper carries exact PEM bytes
    in base64 and fingerprints those exact PEM bytes. The Sector 12.5 validator
    has a separately host-bound P-256 identity. Never substitute them.

## Critical-path execution

### 1. Bind live facts without changing them

Resolve and receipt:

- canonical project/worktree and installed predecessor digests;
- `arm64` Apple Silicon hardware model, 16-GB memory fact, exact macOS build,
  current boot session, Full/Reduced Security state, FileVault state, and SIP;
- current authenticated Mini root/session/endpoint bindings;
- current AEN database, epoch, fence, event-chain head, and existing
  `aen_attest` behavior;
- chain ID, genesis digest, four-node identities, current trusted
  CometBFT light-client height/hash/witnesses, and Sector 12.5 finality path;
- Docker Desktop engine/version/context and current resource pressure.

Do not change Secure Boot, SIP, FileVault, login, MDM, or recovery policy. Full
Security and SIP enabled are activation requirements unless the Owner issues a
separate constitutional exception. Managed Device Attestation is not a local
payload signer and is not required unless this Mac is actually enrolled in a
compatible managed-device program.

### 2. Verify and build the native attestor

Inspect `swift/Package.swift` and the complete native source before compiling.
Build the release executable with the installed Apple Swift toolchain on this
Mac. Prove the result is an `arm64` macOS executable linked to Security.framework
and that it exports only `provision`, `public-key`, `clock`, and
`sign-attestation`. Reject any generic signing or key-management surface.

Use one of these explicit code-signing profiles and record which:

- `DEVELOPER_ID_NOTARIZED`: only when an already-configured, Owner-authorized
  Developer ID identity and notarization workflow exists. Do not extract or
  solicit credentials, upload corpus/project data, or claim notarization until
  Apple’s ticket is returned and stapled/verified.
- `LOCAL_AD_HOC_NOT_NOTARIZED`: for same-host local operation, apply an ad-hoc
  signature with no timestamp, verify it strictly with `codesign`, bind the
  final executable hash and designated-requirement evidence, and state plainly
  that this is not notarization or publisher identity.

Do not silently fall back from a configured Developer ID failure to ad-hoc.
Never code-sign a changing build directory and then continue compiling into it;
copy the frozen release binary to its versioned installed path first.

Run `sector14-attestor provision` exactly once in the intended logged-in
LaunchAgent user context. If the fixed key tag already exists, verify and
consume it. If it resolves to anything other than a Secure Enclave P-256 key,
stop. Require the native lookup to report
`OBSERVED_EXACT_BASELINE_ACCESS_CONTROL`; a same-tag SEP key whose exact
`kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly`/`privateKeyUsage`
access-control object cannot be observed is not admissible. Capture only the
public SPKI DER, its SHA-256 fingerprint, fixed tag, observed accessibility,
observed default keychain access group, binary digest, and code-signature
evidence in the stable host-binding candidate. Do not invent or add a custom
access-group entitlement: bind the exact group returned by Security.framework
to the final code requirement. Finalize the stable host-binding candidate and
runtime digests before the enrollment canary. Then prove a noninteractive
background-signing canary from the exact LaunchAgent user/session after first
unlock; this tests the operational context without upgrading the assurance
claim. Store its signed-request/signature digests only in the external
   pre-live enforcement-admission proof and canonical AEN event—not inside the
   host binding signed by the canary. Restart the binary and prove the
   fingerprint is stable. Do not
delete or rotate the key as a test.

### 3. Freeze the isolated verifier image

Inspect `docker/Dockerfile`, `docker/compose.yaml`, and `docker/verifier.mjs`.
Build the Dockerfile separately, only from an exact base reference ending in
`@sha256:<64 lowercase hex>`. The production Compose file is run-only: set
`SECTOR14_VERIFIER_IMAGE_REFERENCE` to the already-built immutable image ID or
repository digest; never allow Compose to rebuild from a mutable tag. Prefer an
already-present base image. If an image pull is required, stop for the
existing network/package-authority gate; do not infer permission from Docker
being installed. Record the final local Docker image ID and source base digest.

The verifier image does not contain or self-report its own final image ID. Build
it first, obtain the immutable local `sha256:` ID from host-side Docker inspect,
then place that ID in the evidence manifest and pass the same expected binding
to the one-shot verifier. This two-step binding is deliberate and has no
self-referential image digest.

Validate the rendered Compose configuration and independently inspect a canary
container to prove: `NetworkMode=none`, read-only rootfs, all capabilities
dropped, no-new-privileges, no Docker socket, only read-only input plus the
dedicated output directory, and the stated memory/CPU/PID limits. Image
self-report is not sufficient; after container creation, compare the running
container’s host-inspected `.Image`/image ID to the admitted binding and bind
that `docker inspect` receipt. Memory plus swap must both be capped at 128 MB;
host-inspected `NanoCpus` must equal `250000000`; and the PID limit must equal
32. These observations must join the exact policy/host string
`cpu_limit="0.25"` through the measured verifier control, not JSON-number
coercion.

### 4. Stage schema and runtime

Apply `migrations/004_sector14_hardware_attestation.sql` first to a verified
clone of the AEN database. Run SQLite integrity and foreign-key checks and
prove live migration versions 1, 2, and 3 exist with their expected names and
digests, version 4 is absent, append-only triggers, composite slot/root
identities, immutable publication events, and legacy-deprecation gates. If
version 4 already exists under any other name or digest, stop; never use
`INSERT OR IGNORE` to conceal a collision. The migration begins in
`STAGED`; it must not silently deactivate a live predecessor.

Before host adoption, hash the exact admitted
`schemas/final-activation-record.schema.json` bytes and bind the result as
`host_binding.components.final_activation_schema_digest_sha256`. Every hourly
evidence manifest must carry that same value as
`measurements.final_activation_schema_digest`. The measured final-record
validator's receipt supplies it to SQL as `validator_schema_digest`; a missing
or unequal value blocks PRECHECK and final activation.

Execute v4 only through a driver that stops on the first SQL error and
explicitly rolls back/closes the failed transaction. If using the `sqlite3`
shell, require `-bail`; a default shell that continues after an error is not an
authorized migration runner. Before touching the live backup, prove three
failure fixtures—missing v3, a conflicting v4 row, and any pre-existing
`sector14_*` object—leave zero new Sector 14 objects after rollback. Then prove
the exact v1→v2→v3→v4 chain passes `integrity_check` and `foreign_key_check`.

Create a mode-0700 runtime root outside canon/source and mode-0600 configs,
requests, envelopes, receipts, and locks. Render a new immutable file from
`machine/runtime-config.template.json`; never run the template itself. In
SHADOW use `activation_state=SECTOR14_SHADOW_BOUND`,
`effect_mode=STAGING_ONLY`, `store_scope=SHADOW_STAGING`, and set all five
capabilities false. The enforced runtime uses
`activation_state=SECTOR14_ENFORCED`, `effect_mode=LIVE_AEN_APPEND`,
`store_scope=CANONICAL_AEN`, and `live_aen_append=true`; public-chain
sign/publish/broadcast and source mutation remain false because those effects
stay in their existing custody planes. Do not rewrite the immutable runtime
document to the external terminal `LIVE_SECTOR14_LOCAL_TEE`: that terminal is
earned only by the distinct final activation record after the first current
local-and-chain cycle.

Install the selected stable component tree and exact Node interpreter into one
immutable, content-addressed location. Bind the Node executable's absolute path,
raw-file SHA-256, and canonical macOS designated-requirement digest in the
runtime, host binding, and evidence. Bind distinct coordinator and watchdog
modules as self-contained single-file ESM loaded from their exact measured
bytes by the measured runtime. The exact coordinator built-in allowlist is
`["node:child_process","node:crypto","node:fs","node:fs/promises","node:path","node:sqlite","node:url","node:util"]`;
the exact watchdog allowlist is
`["node:crypto","node:fs","node:fs/promises","node:path","node:sqlite"]`.
The reviewed static source policy rejects discovered local, `file:`, network,
dynamic/computed import, `require`/`createRequire`, runtime resolver, `eval`,
and `new Function` use. Treat this as a fail-closed drift/lint gate over exact
reviewed root-owned bytes—not as a complete JavaScript reachability proof,
authorization sandbox, capability isolation, or RCE containment. Node `vm` is
not an OS security boundary, and no `vm`/SyntheticModule/global restriction may
be cited as an authority gate. There is no unmeasured transitive adapter closure. The watchdog
module receives only the sanitized watchdog runtime/state projection; it must
not import, resolve, or evaluate the coordinator/G0/signer module. Do not allow
either live adapter or Node path to resolve mutable project-worktree or package-
manager content after binding. Negative authority ultimately rests on the exact
reviewed digest/custody, narrow returned interfaces, and authenticated G0 writer
gate. This measured module split is defense in depth, not an OS mandatory-
access-control boundary against same-user or privileged-host compromise.
Maintain a mode-0600 append-only local
phase/failure journal for each slot. The journal is recovery state, not AEN
authority: only the exact G0 adapter may durably admit its content.

In `SECTOR14_ENFORCED`, the coordinator must not derive cadence from an
adapter-supplied `startIndex`, an in-memory counter, or a mutable local clock
anchor. Its slot source must re-read one digest-bound `PENDING` durable slot
directive and its exact admission receipt from the atomic `CANONICAL_AEN`
`MINI/G0` provider on every iteration. The directive is an immutable schedule
and predecessor floor, not a snapshot of current AEN/finality. Require
`loadCurrentSlotDirective()` to return exactly `{ directive,
admission_receipt }`, with protocol
`AGNG-SECTOR14-DURABLE-SLOT-DIRECTIVE-ADMISSION/1.0` and state
`DURABLE_SLOT_DIRECTIVE_ADMITTED_CURRENT` proving the predecessor →
advancement → directive-admission → post-admission event chain.

At the due deadline, require the exact provider method
`bindPendingDirectiveForExecution({directiveDigest})`. It must hold one G0
`BEGIN_IMMEDIATE` snapshot, select the canonical latest eligible finality by
G0 ledger-event order, sample current AEN/finality and fresh
`SLOT_START/DURABLE_SLOT_DIRECTIVE` authorization for that exact digest, and
return exactly `{ receipt, provenance_evidence }`. `receipt` is the
exact-PEM Ed25519-signed
`AGNG-SECTOR14-SLOT-EXECUTION-BINDING/1.0` receipt in state
`SLOT_EXECUTION_BINDING_AUTHENTICATED_CURRENT`. Require exact metadata
`atomicExecutionBindingRead=true`,
`canonicalFinalitySelectionByG0LedgerOrder=true`,
`anchorFallbackPermanentlyForbiddenAfterSector14Finality=true`,
`failsClosedOnMalformedNewerFinality=true`, and
`signsExecutionReceiptWhileSnapshotHeld=true`. The receipt must bind
`sector12_5_binding_digest`,
`finality_ancestry_validation_admission_digest`, and exactly one
`finality_provenance`: `ADOPTED_ANCHOR_BOOTSTRAP` only while it proves no
eligible Sector 14 finality exists, or `SECTOR14_VALIDATED_FINALITY` with the
exact aggregate/finalized-aggregate/projection/full-receipt/signed-validation/
validation-admission digests. Once an eligible Sector 14 finality exists,
anchor fallback is permanently forbidden; a malformed newer record blocks
rather than licensing an older selection. Require the full external
`provenance_evidence` behind every digest: the exact ancestry admission plus
either the adopted anchor/validation/adoption objects or the aggregate,
finalized aggregate, projection, raw full Sector 12.5 receipt, signed
validation wrapper, and G0 finality-validation admission. Every object must
join the host `binding_id`, bound Sector 12.5 finality-adapter executable and
configuration digests, and bound verification-key fingerprint; a digest label
alone is not evidence.

Require pre-call ≤ signed observation ≤ post-call in one boot, a coordinator
freshness age no greater than the inclusive 120-second limit, and exact
`slot_directive_admission_receipt_digest` plus
`slot_execution_binding_receipt_digest` and
`slot_execution_provenance_evidence_digest` joins in plan, slot record, and
commit guard. A crash before commit must return the same directive and idempotency key;
only the same atomic G0 commit that rechecks current extension/no conflict,
admits the slot, and advances all root continuity may compare-and-swap that
directive to its successor. A restart after commit must expose only the
successor. `SECTOR14_SHADOW_BOUND` uses the disjoint `SHADOW_STAGING` directive
store. Prove crash-before-commit replay, crash-after-commit successor
selection, stale/substituted receipt rejection, predecessor/finality rollback
rejection, malformed-newer-finality failure, and no backfill/skip before
enforcement. Do not describe this adapter/direct-database/key boundary as
resistant to privileged `MINI/G0` compromise.

The production coordinator adapter must expose and canary all of these exact
surfaces: the directive-provider metadata and methods above;
`store.samplesAdmissionClockInsideAtomicCommit=true`,
`store.atomicSlotDirectiveCas=true`, and
`store.advancesSlotDirectiveAtomically=true`; read-only
`finalActivationAuthority` with scope
`FINAL_ACTIVATION_VALIDATION_READ_ONLY`; atomic
`finalActivationRegistrationAuthority` with scope
`FINAL_ACTIVATION_REGISTRATION_ATOMIC`, `transactionMode=BEGIN_IMMEDIATE`, and
the three exact ordered `sector14_registration_clock_*` guards;
`currentLiveEvidenceReader` with scope
`CURRENT_LIVE_HISTORICAL_READ_ONLY` and `canonicalLatestOnly=true`; and
`currentStateReader` with scope `CURRENT_LIVE_READ_ONLY`,
`atomicLatestRead=true`, `transactionMode=BEGIN_IMMEDIATE`. No caller-selected
clock, authorization, or evidence bundle may enter these paths.

Copy the candidate policy outside the manifested package before adoption;
validate and hash that copy, then change exactly one field: `policy_status`
from `CONSTITUTIONAL_POLICY_CANDIDATE_NOT_ACTIVE` to
`CONSTITUTIONAL_POLICY_ADOPTED_ACTIVE`. Every other parsed value must remain
identical under the strict policy validator. Bind both the original package
candidate-policy digest and the separately adopted-policy digest. Any second
field change is schema drift and blocks adoption. Never mutate
`config/policy.v1.json` in the installed package. Keep the stable
host-binding candidate free of activation approvals, authorization decisions,
enrollment-canary outputs, mutable launchd loaded state, and final activation
records. Candidate approvals and the enrollment canary belong in the external
append-only enforcement-admission proof and canonical AEN events; the distinct
final activation record is created only after the first triad and chain-final
cycle.

Derive a non-circular `activation_candidate_digest` over an exact typed
projection containing the stable host-binding digest, adopted policy digest,
runtime-binding digest, G0 writer binding, SEP fingerprint, immutable verifier
image, migration v4 identity, and cutover intent. The Owner activation request
must bind that candidate digest under exact scope
`SECTOR14_LOCAL_TEE_ACTIVATION`. Both grants require an explicit finite,
non-null future `expires_at`; a non-expiring authorization is invalid. A
separate unexpired standing authorization
must use exact scope `AEN_ATTESTATION_COMMITMENT_V1`. Record distinct A0, C0,
and G0 approval events for the same candidate digest. Only after those three
approvals and the post-binding enrollment canary exist may G0 create the
append-only `sector14_enforcement_admissions` record. This record authorizes the
cutover but is explicitly `ENFORCED_EFFECT_AUTHORIZED_NOT_YET_GREEN`; it is not
the filesystem/process `PREPARED` marker or the final activation record and
cannot produce the live terminal.

Revalidate both the activation authorization and the separately scoped
standing authorization for each exact effect. Require purpose/type pairs
`SLOT_START/DURABLE_SLOT_DIRECTIVE`, `SLOT_COMMIT/LOCAL_TRIAD`,
`PUBLICATION_RELEASE/SECTOR12_5_PUBLICATION_RELEASE`,
`FINAL_ACTIVATION/FINAL_ACTIVATION_RECORD`, and
`CURRENT_LIVE_QUERY/CURRENT_LIVE_STATE_SNAPSHOT` as applicable. Recheck before
every canonical runtime-state write. Require a fresh authenticated G0
status receipt, both states `ACTIVE`, both `*_revoked=false`, finite non-null
future expiries, exact request/subject/digest/scope joins, and a receipt AEN-head
sequence/digest at least as current as the slot view. Expiry, revocation, stale
head, non-`APPROVE`, request mismatch, or invalid status emits
`ENFORCEMENT_AUTHORIZATION_EXPIRED`, `ENFORCEMENT_AUTHORIZATION_REVOKED`, or
`ENFORCEMENT_AUTHORIZATION_STATUS_INVALID` as applicable, withholds new work
and final activation, and forces RED. Never auto-renew and never restore legacy
freshness; a daemon-start check grants no lifetime authority.

Derive bindings exactly: policy and host-binding digests are SHA-256 of their
parsed objects encoded with `AGNG_SORTED_JSON_UTF8_LF_V1`, not hashes of pretty
file bytes; each coordinator/watchdog adapter-module digest is SHA-256 of that
module's distinct raw file bytes. For the
non-circular runtime digest, clone the exact runtime object, set only
`runtime_binding_digest` to 64 lowercase zeroes, encode with that same
canonical-line profile, SHA-256 it, and insert the result. Require top-level
policy/host digests to equal their nested binding values and
`binding.g0_writer_binding_digest` to equal the writer-binding digest. Validate
every absolute path and its hash before each launch. Bind host ID, key
fingerprint, Docker image ID, AEN database/epoch/fence/head, chain/finality
profile, root endpoints, and public-commitment schema. No secret may enter
config, logs, command-line arguments, or Docker environment.

Render both launchd plists with `scripts/render-launchd.mjs` into a staging
directory. Pass the immutable runtime JSON file with the exact CLI option
`--runtime`; never use obsolete `--runtime-config`/`--state-directory` arguments
or pass a directory where the CLI expects JSON. Private locks/spools remain
inside the host-bound adapter configuration, not launchd argv. Before
rendering, resolve the exact Node
executable, refuse a symlink or service-writable install, compare its raw bytes
to `node_runtime_executable_sha256`, and independently capture/hash its macOS
designated requirement exactly as bound by
`node_runtime_code_requirement_sha256`. The renderer's `--node` path and both
plist program paths must equal that runtime binding. The bound
`ProgramArguments` digests must cover the exact reviewed argument arrays. The
current renderer includes `--disallow-code-generation-from-strings`; bind it
as a measured execution hardening flag only, never as authorization,
isolation, or RCE containment. There is no `vm` module flag or VM isolation
claim. The arrays are exactly:

```text
coordinator = [NODE, --disallow-code-generation-from-strings, CLI,
               coordinator, --config, POLICY, --runtime, RUNTIME]
watchdog    = [NODE, --disallow-code-generation-from-strings, CLI,
               watchdog, --config, POLICY, --runtime, RUNTIME, --notify-only]
```

The cutover schemas must validate the empty/null machine templates only in
their explicit template branches. A live PREPARED or CONVERGED object requires
nonnull evidence; CONVERGED additionally requires both exact labels/services,
the exact arrays above, and no mismatch fields. A live red convergence receipt
must retain the nonnull observations and enumerate at least one exact
allowlisted delta. Lint both outputs with
`plutil`. They
must run as a logged-in user
LaunchAgent so the intended Data Protection Keychain context is available:

- `com.agng.sector14.coordinator`: `RunAtLoad` + unconditional
  `KeepAlive=true`, a 300-second restart throttle, self-enforced
  absolute monotonic deadline loop, and exclusive caller of the bound G0
  single-writer adapter;
- `com.agng.sector14.watchdog`: `RunAtLoad` plus `StartInterval=300`,
  read-only/notify-only. Its adapter purpose is exactly `WATCHDOG` and it may
  load only the separately hashed watchdog-only module and use only a local
  watchdog observation store, never evaluate the coordinator module or receive
  the canonical G0 writer/signer handles. Its five-minute launch is an
  independent bounded-lag nudge, not the
  attested timer source or a wall-hour alignment rule.

Both jobs are Aqua LaunchAgents. They run only while the bound GUI user is
logged in; first-unlock key availability does not keep them alive at the login
window. Treat logout, login-session loss, and subsequent relaunch as a real
gap/RED condition and test that boundary. Do not call this 24/7 automation.
Their stdout/stderr are deliberately `/dev/null` so launchd cannot grow
unbounded text logs. Durable typed staging/AEN receipts are the evidence plane;
activation must prove every failure path emits or is independently detected by
the five-minute watchdog.

Do not overwrite an existing plist. If either label exists, verify whether it
is the exact installed version; otherwise stop with a collision receipt. Do
not load either job until shadow configuration and negative tests pass.

### 5. Execute shadow and adversarial canaries

In `STAGED` mode and without changing current GREEN, run at least:

1. accelerated coordinator-loop timing with absolute monotonic deadlines and
   no cumulative sleep drift;
2. exact A0, C0, and G0 precheck → native sign → Docker postcheck flows;
3. fingerprint stability across process restart;
4. changed system wall clock/timezone simulation that does not change
   monotonic ordering;
5. sleep/resume gap simulation and reboot-transition simulation, both producing
   RED/gap evidence rather than backfilled GREEN;
6. coordinator crash/restart with exclusive writer-lock recovery and no double
   sequence or duplicate slot; the phase journal must reuse a byte-identical
   existing native signed wrapper after a write-before-G0-commit crash rather
   than invoke nondeterministic ECDSA signing again. Bind
   `signedRequestTemplateDigest`, the persisted slot-plan `idempotencyKey`, and
   `resumeRequired=true`; a retry may validate/reuse the existing exact partial
   envelope but may not call SEP a second time;
7. watchdog invocation proving notify-only behavior;
8. rejection of missing/extra/coerced fields, noncanonical JSON, duplicate
   keys, missing LF, stale/replayed nonce, repeated sequence, wrong previous
   digest, wrong root/session/epoch/fence/boot ID, changed evidence/policy,
   altered monotonic observation, altered precheck receipt, signature, SPKI, or
   Docker image binding;
9. refusal of a software/mock key in production and failure when Secure
   Enclave signing is unavailable;
10. legacy nonce-echo rejection after enforcement in the database clone;
11. public-commitment redaction tests proving sensitive measurements and
    signatures cannot enter the Cosmos payload;
12. freshness tests proving an old `roots.status='ATTESTED'` row cannot remain
    GREEN after `next_deadline_monotonic_ns`, and current-slot chain finality is
    required; separately prove the adopted 1,800-second finality deadline has a
    typed timing receipt plus measured adapter/SQL enforcement and that a late
    receipt cannot turn the historical slot green;
13. logout/login-session-loss simulation proving the Aqua jobs stop, the
    watchdog cannot fabricate liveness, and recovery records a gap before a new
    current slot;
14. verifier receipt write-before-commit retries proving the exact existing
    canonical receipt is reused, while a same-name byte conflict is rejected.
15. coordinator supervision proving an injected clean/null daemon exit produces
   typed failure evidence and relaunches only after the 300-second throttle,
   while deliberate exact `bootout` remains stopped until reviewed
   `bootstrap`.
16. adapter-custody/interface canaries proving exact reviewed bytes and
   allowlist-lint results, the watchdog factory returns no G0 writer/signing
   surface, and no VM/source-policy mechanism is counted as same-user
   isolation, authorization, or RCE containment.
17. durable-slot canaries proving the exact admission event lineage, due-time
   signed execution binding, pre-call ≤ signed ≤ post-call same-boot ordering,
   120-second coordinator freshness, both strict finality-provenance variants,
   permanent bootstrap-fallback exclusion after first Sector 14 finality,
   malformed-newer-finality fail-closed behavior, receipt substitution
   rejection, full provenance-artifact substitution rejection, measured
   finality-adapter/key joins, and commit-time latest-extension/CAS recheck.
18. execution-lease canaries proving that the complete signed
   `slot_start_authorization_status_receipt` and its latest authorization
   state events are inside provenance evidence; reject a digest-only, wrong
   subject, wrong boot, post-execution, over-300-second, UTC-reversed, expired,
   revoked, or substituted lease.
19. continuity/recovery canaries proving typed
   `GENESIS|ADMITTED_ATTESTATION|ROOT_GAP` predecessor chains, gap→gap and
   reboot continuity, stale-binding closure admission/CAS after successor
   admission with no public commitment, and the measured boot-reanchor
   bundle/admission path. Require adapter `atomicBootTransitionReanchor` plus
   `reanchorAfterBootTransition(...)` exact CAS proof; absent proof is
   `SECTOR14_BOOT_REANCHOR_REQUIRES_ADAPTER_OWNED_ATOMIC_PRIMITIVE`, never an
   SQLite v4 or in-memory substitute.
20. current-LIVE union canaries proving that the newest ledger source across
   `GREEN_AGGREGATE`, `ADMITTED_GREEN_TRIAD_BLOCKED`,
   `ADMITTED_NON_GREEN_TRIAD`, and `AGGREGATE_GAP` controls status; an earlier
   finality cannot repair a later red source, a green aggregate without its
   complete same-slot finality is `LATEST_GREEN_AGGREGATE_FINALITY_PENDING`,
   and an interposed event between snapshot and decision forces retry.

The Docker precheck input has exactly five keys: `precheck_request`,
`evidence_manifest`, `policy_document`, `host_binding_document`, and
`runtime_document`. It recomputes and joins all three bound-document digests,
the runtime self-binding/effect fence, and state, but its receipt never echoes
private binding values. The precheck receipt file is compact sorted JSON
with exactly one LF. Its SHA-256 is computed over those exact bytes, embedded
in the signer request, and joined to the embedded precheck receipt during
postcheck. Docker POSTCHECK likewise accepts exactly `envelope`,
`policy_document`, `host_binding_document`, and `runtime_document`; it
recomputes all three signed document digests and derives the admitted SEP
fingerprint from the signed host-binding document rather than an unbound caller
allowlist. The native signature covers
the compact sorted signed request plus exactly one LF. Do not sign a precomputed
monotonic value: input must use `AUTO`, and the native process replaces it with
its own `mach_continuous_time` observation.

### 6. Load in shadow, admit enforcement, then perform one controlled cutover

Load the two verified LaunchAgents without enforcing Sector 14. Observe at
least one full real hourly boundary and multiple five-minute watchdog checks. Confirm
memory pressure stays acceptable and the three cloud-agent sessions are not
being prompted hourly; liveness evidence is gathered by lightweight local
runners.

Before cutover, require A0’s independent audit, C0’s exact binary/config/schema
receipt, and G0’s database/chain readiness receipt. Require no in-flight legacy
challenge. Freeze the selected stable component tree, policy, host binding,
both exact self-contained adapter files, pinned Node executable, G0 writer
binding, verifier image, enforced runtime, and
both enforced launchd plists in a new immutable content-addressed install. Do
not load them yet. Admit the exact candidate under all three Mini root
approvals, the enrollment canary, and the two distinct Owner authorizations.
Each authorization must be `APPROVE`, exact-scope, subject/digest-bound, have a
finite non-null future expiry, and be joined to its canonical AEN event. The authenticated
`sector14_enforcement_admissions` row authorizes effect. Separately insert and
validate the append-only `sector14_cutover_preparations` row only after the
enforced runtime JSON, pinned Node and designated requirement, CLI, two
self-contained adapters, two rendered plists, verifier image and freshness
evaluator are fsynced in immutable custody. Its digest and absolute enforced-
runtime pointer are the durable typed `PREPARED` authority. Before insertion,
run `validateCutoverPreparation()`, derive its canonical digest with
`deriveCutoverPreparationDigest()`, require exact equality with the SQL primary
key, and store the full immutable JSON plus projected columns. A private
installer phase journal is recovery evidence only and cannot substitute for
that row.

Then perform a recoverable two-phase cutover:

For every production SQLite connection opened during preparation, cutover,
hourly admission, final-activation registration, or current-LIVE evaluation,
immediately after open and while no transaction or savepoint is active, set and
read back `PRAGMA foreign_keys=ON` and `PRAGMA recursive_triggers=ON` as integer
`1`, `PRAGMA journal_mode=WAL` as string `wal`,
`PRAGMA synchronous=FULL` as integer `2`, and
`PRAGMA busy_timeout=5000` as integer `5000` before preparing statements.
Require exact adapter metadata `journalMode:'wal'`, `synchronous:'FULL'`,
`synchronousValue:2`, `busyTimeoutMs:5000`, and
`verifiedEveryTransaction:true` in addition to both boolean guards, and
reverify before every constitutional transaction. Fail exactly as
`SQLITE_CONNECTION_BOOTSTRAP_GUARD_FAILED` otherwise. Do not use `REPLACE`,
`INSERT OR REPLACE`, or `ON CONFLICT ... DO UPDATE` against an append-only
Sector 14 table. Run a physical canary proving the production connections reject a
controlled forbidden mutation and preserve all previously admitted row bytes.
On a disposable clone, also prove the independent `BEFORE INSERT` collision
guards reject every duplicate constitutional primary or natural identity even
when the test connection disables both pragmas. Never disable either pragma on
a production connection.

1. In one `BEGIN IMMEDIATE` SQLite transaction, join the effect-authorizing
   enforcement admission and exact PREPARED cutover row; transition the exact
   host binding to `CURRENT`; bind the G0 writer/policy, preparation digest,
   runtime-binding digest and absolute runtime pointer; set
   `sector14_protocol_control.mode='ENFORCED'`,
   `runtime_convergence_state='PENDING_POSTCOMMIT'`, and
   `legacy_nonce_enabled=0`; and leave every pre-seeded runtime row RED. Commit
   only if the installed freshness evaluator and database triggers already make
   current hardware deadline/slot/finality—not stale `roots.status`—the GREEN
   authority.
2. After that commit, at a safe launchd boundary, `bootout` only the two exact
   digest-verified shadow labels and `bootstrap` the two exact PREPARED enforced
   plists/runtime. A same-label job whose path/arguments/digest do not match the
   admitted shadow predecessor or PREPARED successor is a collision blocker,
   never something to unload by name alone. Confirm the loaded arguments,
   runtime digest, pinned Node bytes/designated requirement, CLI bytes,
   purpose-specific adapter digest, plist/ProgramArguments digest, verifier
   image, freshness evaluator, and DB mode converge before admitting a slot.
   Append an exact `sector14_cutover_convergence_receipts` row and advance the
   control state to `CONVERGED`; any difference instead appends
   `RED_CUTOVER_RUNTIME_MISMATCH`. The first convergence receipt is sequence
   `1` with predecessor `GENESIS`; after a recorded mismatch, only a sequence
   `2` receipt that extends the exact prior receipt digest may converge the
   same preparation forward. Before SQL insertion, run
   `validateCutoverConvergenceReceipt()`, compute its canonical digest, and
   require equality with the row primary key; SQL projection alone does not
   validate the full object. No enforced slot or final activation is
   admissible until the exact PREPARED successor is `CONVERGED`. The legacy
   route must now return
   `LEGACY_ATTESTATION_DEPRECATED_SECTOR14` without deleting history.

Filesystem/launchd changes are not claimed atomic with SQLite. A crash before
the SQL commit leaves the verified shadow jobs and admitted PREPARED row; resume the
same candidate. A crash after the commit but before both enforced jobs converge
is a typed DB/runtime mismatch and therefore RED. Resume only from the exact
PREPARED digests; never create a new candidate implicitly, never roll the
database back to legacy freshness, and never weaken a trigger or clear a
challenge to force convergence. Successful convergence is
`SECTOR14_ENFORCED_NOT_YET_LIVE`; do not emit the live terminal here.

The convergence receipt chain is deterministic: the first receipt has
`receipt_sequence="1"` and
`previous_convergence_receipt_digest="GENESIS"`. If it is RED, the only
permitted recovery receipt is sequence `"2"`, points exactly to that RED
receipt digest, and proves the same preparation. An unlinked CONVERGED update,
receipt substitution, or second independent genesis is a blocker.

### 7. Prove one real AEN hourly finality cycle

For the first enforced slot, revalidate both Owner authorizations, create three
separately signed root envelopes, postcheck them, and admit them through the
Mini roots. Only afterward may the authenticated G0 writer create the immutable
`sector14_aggregate_admissions` triad record and its canonical AEN event. Create
one redacted aggregate commitment whose subject digest is that exact admission
digest. Route it through the live Sector 12.5 Cosmos
publication ring. Mini retains approval/signing custody; the authorized exact
Air lane may broadcast only the immutable Mini-signed `TxRaw` under its
one-shot release. Invoke the digest-pinned Sector 12.5 validator and then Sector
14 `finalizeAggregate` over the exact binding, proposal, approval, release,
attempt, full-finality, validator implementation/configuration, verification
key, committed code-zero, state-readback, header, validator-set, and AppHash
artifacts. Cryptographically verify the signed validation wrapper and G0
aggregate-admission proof, then insert the exact
`sector14_finality_validation_admissions` record. Only after that measured
admission may G0 append the `CHAIN_FINAL` event. Sector 14 checks wrapper
signature, schema, digests, and joins; it does not independently run a
CometBFT light client. SQL projections and booleans are storage/join evidence,
not cryptographic verification, and arbitrary `evidence_json` is not finality.
An unknown broadcast outcome quarantines and never auto-retries.

Preserve and validate the full Sector 12.5 receipt's exact camelCase
`observedAtUtc`, raw uppercase `txHash`, and immutable signed-`TxRaw`
release/attempt provenance. The derived Sector 14 projection may normalize to
`sector12_5_observed_at_utc` and lowercase transaction hash only after the raw
receipt validates. The timing receipt must bind that raw observation. Do not
accept a caller timestamp or transaction-hash-only assertion.

Only after the three current runtime rows point to that exact admitted triad,
the authenticated G0 aggregate exists, and the typed Sector 12.5 receipt is
joined to its `CHAIN_FINAL` event may G0 create the separate append-only
`sector14_final_activation_records` row and canonical final-activation event.
Treat validation and registration as two distinct effects. The measured
`validate-final-activation --config ACTIVE_POLICY --runtime RUNTIME --record
FINAL_RECORD` command returns `VALIDATED_NO_REGISTRATION_SIDE_EFFECT` and a
receipt whose state is
`FINAL_ACTIVATION_VALIDATED_READY_FOR_DISTINCT_G0_REGISTRATION`, binding its own
fresh `FINAL_ACTIVATION` status receipt. Then invoke
`register-final-activation --config ACTIVE_POLICY --runtime RUNTIME --record
FINAL_RECORD --validation-receipt VALIDATION_RECEIPT`. The measured G0
registration adapter
must then enter `BEGIN IMMEDIATE`, sample native
boot-session/continuous-time/UTC inside it, and refresh a second status receipt
for the same canonical record digest. Connection-local callbacks expose that
fixed in-transaction sample through the exact
`sector14_registration_clock_boot_session_id`,
`sector14_registration_clock_continuous_ns`, and
`sector14_registration_clock_utc` guards, and recheck latest
`ACTIVE`/unrevoked/finite-expiry state inside the same transaction that
appends the LIVE event and row. No caller supplies clock or authorization
fields; a missing guard function, delayed validation-time lease, or clock drift
blocks registration. Registration remains on the validation boot with a
strictly later continuous time; a boot transition requires revalidation first.
The signed `current_aen_event_head_*` separately binds the attestation/AEN
floor; it neither selects the local source nor shares a sequence with SQLite.
The local physical-ledger chain is predecessor `H` → refreshed status event
`H+1` → `SECTOR14_LOCAL_TEE_LIVE`/final row `H+2`. The bundle must carry
`registration_authorization_ledger_predecessor` `{event_sequence,event_hash}`
for `H`; `H+1` names the final-activation digest as subject and the canonical
signed status receipt as payload, while `registration_predecessor_binding`
remains AEN-only. Preinserted LIVE state or any interposed local event is a
fail-closed blocker.
The command returns `ATOMIC_G0_REGISTRATION_COMMITTED` with a typed
`FINAL_ACTIVATION_REGISTERED` receipt. That registered post-canary record—not
the enforcement admission or validation alone—is the SQL basis for the
historical terminal `LIVE_SECTOR14_LOCAL_TEE`.
The registration authority must return the complete proof bundle:
`{ registration_receipt, registration_authorization_status_receipt,
registration_authorization_state_events, registration_authorization_ledger_event,
registration_authorization_ledger_predecessor, registration_predecessor_binding
}`; a receipt-only return is a blocker.
Current LIVE retains that frozen `FINAL_ACTIVATION_REGISTERED` provenance only
through the exact `final_activation_record_digest` and
`final_activation_registration_receipt_digest`; it is not present-time
validation eligibility.
The record binds `policy_candidate_sha256`, active `policy_sha256`, and
`final_activation_schema_sha256`; PRECHECK must already have joined the latter
through `measurements.final_activation_schema_digest` and
`host_binding.components.final_activation_schema_digest_sha256`.
Treat the final activation record and both receipts as immutable bootstrap
history, not a cached perpetual LIVE bit. Run `current-live --config
ACTIVE_POLICY --runtime RUNTIME`; it must independently sample native time,
load canonical-latest history, and perform one `MINI/G0` `BEGIN_IMMEDIATE`
atomic latest-state read. It must select the newest source by ledger order
across `GREEN_AGGREGATE`, `ADMITTED_GREEN_TRIAD_BLOCKED`,
`ADMITTED_NON_GREEN_TRIAD`, and `AGGREGATE_GAP`, while preserving historical
finality in separate fields. Only a fresh-current-boot `RECOVERED` runtime
observation and a `GREEN_AGGREGATE` with complete same-slot on-time finality
may be `CURRENT_LIVE_GREEN`; otherwise admit exact `CURRENT_LIVE_RED`. A green
aggregate awaiting full finality is
`LATEST_GREEN_AGGREGATE_FINALITY_PENDING`, not a provisional green result. If
the 1,800-second finality timing receipt/adapter/SQL join is absent, stop
activation rather than accepting a policy-only number.

Do not treat printed current status as complete. Require the measured
`currentLiveDecisionStore` contract: authority `MINI/G0`, scope
`CURRENT_LIVE_DECISION_ATOMIC`, `atomicLatestSnapshotCas=true`,
`appendOnlyDecisionLog=true`, `recordsRedWithoutActiveAuthorization=true`,
`transactionMode=BEGIN_IMMEDIATE`, exact `sqliteConnectionGuards`, and method
`commitCurrentLiveDecision({ decision })`. It must return a validated
`CURRENT_LIVE_DECISION_DURABLY_ADMITTED` receipt over the exact decision and
latest snapshot. Expected expiry, revocation, lateness, or newer failure is
appended as reasoned red with `NON_AUTHORIZING_HEALTH_FAILURE`; a signature,
schema, binding, or corruption failure remains a blocker rather than being
normalized into health red. Exact replay returns the already-admitted receipt;
conflicting bytes for one decision identity fail
`CURRENT_LIVE_DECISION_CONFLICT`, and stale-snapshot CAS fails
`CURRENT_LIVE_SNAPSHOT_CAS_CONFLICT`.

The G0 current-LIVE sequence is exact: record the `CURRENT_LIVE_QUERY`
authorization/status, append the signed current-state snapshot as the next
ledger event, then append the decision as its direct next event. Any interposed
source, gap, failure, runtime-health, authorization, binding, or finality event
invalidates the snapshot/decision adjacency and requires a new atomic read.

## Failure and recovery

Fail closed to `LOCAL_HW_RED` on signer/key mismatch, expired deadline, missed
interval, unjoined precheck, invalid signature, writer-lock ambiguity, root or
AEN drift, invalid code signature, Docker-control drift, chain rollback, or
unresolved finality. Preserve the last valid attestation as history but never
as current GREEN. Keep predecessor data and services available for forensic
readback; do not silently reactivate legacy nonce attestation. Recovery creates
a new gap/boot-transition/current-slot record and continues the hash chain.

If either finite Owner authorization expires, is revoked, is no longer
`APPROVE`/`ACTIVE`, has a stale or mismatched status receipt, or cannot be
evaluated against trustworthy UTC, append the typed authorization failure and
perform no new SEP, canonical AEN, signer, publication, or broadcast effect.
The enforced database remains fail-closed; legacy freshness does not return.

Power-off time cannot be attested locally. On reboot, require first user unlock,
stable admitted key fingerprint, an explicit boot-transition receipt, and a
new current-slot attestation before GREEN. Do not automate a reboot, login,
FileVault unlock, Secure Boot change, key rotation, or chain reset.

## Required completion receipt

Return one consolidated receipt containing package/manifest/archive digests;
installed versioned path; predecessor and before-state digests; hardware/macOS/
Secure Boot/SIP/FileVault facts; native build architecture, code-signing
profile, executable digest, fixed key tag, public SPKI fingerprint, and key
stability proof; Docker base/image IDs and inspected restrictions; migration/
integrity/foreign-key/trigger results; runtime/config/policy/launchd digests;
single-writer and watchdog proofs; every negative canary; A0/C0/G0 envelopes,
precheck/postcheck and deadline evidence; legacy-deprecation proof; public
redaction proof; Cosmos transaction/finality/AppHash evidence; current local,
chain, and aggregate states; final-record validation and atomic registration
receipts; current-LIVE decision; gaps/failures; and exactly one terminal:

```text
LIVE_SECTOR14_LOCAL_TEE
SECTOR14_ENFORCED_NOT_YET_LIVE
SECTOR14_INSTALLED_SHADOW_NOT_ENFORCED
BLOCKED_SECTOR14_<EXACT_REASON>
QUARANTINED_SECTOR14_<EXACT_REASON>
```

Never print `CONFIDENTIAL_TEE_GREEN`, never report physical-Mac execution that
did not occur, and never claim activation merely because the package tests or
Secure Enclave signature passed. Begin now; execute the critical path rather
than merely describing it.
