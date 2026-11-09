# macOS installation runbook

No step in this document is authorized by package possession. The identical
Owner prompt, current AEN work package, accepted task custody, and returned
fences govern execution. The package is initially incapable of activation:
`runtimeMode=CANDIDATE` and `allowActivation=false`.

## W0 — immutable and factual preflight

C0, A0, and G0 run independent, read-only lanes:

- resolve package and worktree with `pwd -P`; verify the manifest, package
  tests, and no untracked package mutation;
- call `aen_status`; bind current root endpoint, epoch/fence, active pens,
  quarantines, Owner holds, and task capacity;
- use supported Agentastic `dev --json` discovery for instance, terminals,
  worktrees, and sessions; never follow a stale pointer as live authority;
- inventory installed Sector 9 status without requiring it to be active;
- record `sw_vers`, architecture, UID, active console user, sleep/lock/remote
  session state, displays, Node version, launchd domain, existing labels,
  sockets, processes, and path collisions;
- inspect current TCC grants through supported UI/read-only capability probes;
  do not modify or reset privacy state;
- map live writers, worktrees, terminal inputs, clipboard users, GUI automation
  tools, aliases/wrappers, and direct bypass paths;
- compile exact candidate filesets from real paths and current revisions; and
- run source/tests and verify the broker can operate without npm install,
  Redis, Docker, root, EndpointSecurity, DTrace, or network access.

Any mismatched host, endpoint, worktree, existing incompatible label/socket,
unknown journal, or unprovable fileset overlap is a typed blocker. Do not delete
or overwrite a collision.

Read-only package/config checks use:

```sh
PACKAGE_DIR="$(cd "/Users/edgardelacruz/Desktop/Codex/2026-07-13/openai-codex-execution-prompt-ag-ng-2/WORKFLOWS/agng-sector10-computer-use-custody-v1.0.5-single-designated-audit-write-forward-successor" && pwd -P)"
node src/cli.mjs verify-config --config "$PACKAGE_DIR/config/host-bound.v1.0.json"
node src/cli.mjs doctor --config "$PACKAGE_DIR/config/host-bound.v1.0.json"
```

`doctor` can close only
`SECTOR10_DOCTOR_STATIC_CHECKS_ONLY_HOST_READBACK_REQUIRED`. It reports Node,
platform, architecture and Darwin socket-length compatibility while fixing
`hostInstallCapabilityEstablished=false`, `hostBindingsCurrent=false` and
`aenStatusEstablished=false`; authenticated macOS, Agentastic and AEN
readbacks remain separate W0 prerequisites.

## W1 — shadow broker

After the exact G0 install task is READY and claimed:

1. copy verified bytes into a digest-named immutable runtime version;
2. create worktree state directories mode 0700 and the short socket parent
   `/Users/edgardelacruz/.agng-sector10/run` mode 0700, then bind mode-0600
   `/Users/edgardelacruz/.agng-sector10/run/custodyd.sock`; do not use a symlink
   or the overlength worktree socket path;
3. materialize an inactive current-user LaunchAgent at the one canonical path
   `/Users/edgardelacruz/Library/LaunchAgents/local.agng.sector10.custodyd.plist`
   with the unique label `local.agng.sector10.custodyd` and absolute paths;
4. materialize a runtime shadow config from the verified package template and
   fresh host admission; do not modify the package config;
5. stop at `SECTOR10_SHADOW_MATERIALIZED_NOT_STARTED`; C0 and A0 independently
   verify the receipt, copied manifest, shadow config, versioned runtime and
   inactive LaunchAgent bytes;
6. only after those receipts match, G0 re-reads its exact live AEN task/fence,
   prepares a fresh claimed-context capsule containing
   `START_SHADOW_RUNTIME`, and bootstraps `custodyd` in observation-only mode;
   and
7. verify health, permissions, signature rejection, append/restart recovery,
   and zero effect on existing workflows.

Shadow mode records would-claim/would-conflict decisions but grants no
executable lease. Close `SECTOR10_SHADOW_GREEN` only after C0 and A0 verify the
G0 install receipt and at least one representative trace from each live root.

The materializer first writes a durable record conforming to
`schemas/shadow-install-receipt.schema.json`. Its
`SECTOR10_SHADOW_MATERIALIZED_NOT_STARTED` terminal proves bytes on disk only.
The content-addressed runtime version must retain the exact admitted
`MANIFEST.sha256` bytes; C0 and A0 compare those bytes and their digest rather
than accepting a regenerated equivalent-looking file.
The separate launchd readback must establish
`SECTOR10_SHADOW_LAUNCHD_RUNNING_READBACK`; neither terminal can issue an
executable lease.

The host mutations require a fresh file validated by
`schemas/host-agent-install-admission.schema.json`. The package validates its
closed shape, hashes, times and claimed G0/task/epoch/fence bindings, but it
does not cryptographically query AEN or authenticate this same-UID JSON. Its
receipt therefore fixes `aenAdmissionAssurance` to
`CLAIMED_AEN_CONTEXT_OWNER_PROMPT_BOUND_NOT_CRYPTOGRAPHICALLY_VERIFIED` and
`aenAdmissionCryptographicallyVerifiedByThisPackage=false`. The authenticated
Owner prompt plus the acting root's independent live AEN readback of the exact
approved work package, accepted task custody and current fence are conjunctive
prerequisites. With both layers established, use:

```sh
node src/cli.mjs prepare-shadow-install-admission \
  --candidate-config "$PACKAGE_DIR/config/host-bound.v1.0.json" \
  --manifest "$PACKAGE_DIR/MANIFEST.sha256" \
  --intent /absolute/private/path/shadow-install-admission-intent.json \
  --output /absolute/task-scoped/path/host-agent-admission.json

node src/cli.mjs materialize-shadow \
  --config "$PACKAGE_DIR/config/host-bound.v1.0.json" \
  --admission /absolute/path/to/host-agent-admission.json

node src/cli.mjs start-shadow \
  --config /absolute/path/to/runtime-shadow-config.json \
  --admission /absolute/path/to/host-agent-admission.json
```

`START_SHADOW_RUNTIME` must be present in the admission for the second command.
If a fresh capsule is needed before start, rerun
`prepare-shadow-install-admission` with the verified runtime shadow as
`--candidate-config` and a new live-readback intent. Materialization alone
never implies start. The builder's
`SHADOW_INSTALL_ADMISSION_PREPARED_FROM_CLAIMED_AEN_CONTEXT` terminal is a
canonical capsule result, not proof that AEN authenticated it.

## W2 — cooperative CLI/resource fencing

- in three independently admitted tasks, have each authenticated root create
  and attest only its own key; G0 never generates/reads a sibling private key,
  shadow stays keyless, and only public-key attestations may become W7
  compiler evidence;
- shadow-register exact terminal, worktree, FILESET, PROCESS_GROUP and test
  resources; record that only a later Owner-signed exact FILESET may be
  compiled into ACTIVE v1 and ambient ACTIVE registration remains denied;
- prove atomic multi-resource claims, unpredictable fences, incompatible mode
  rejection, capacity, deadline, queue aging, signature verification, replay
  rejection, and whole-worktree fallback;
- integrate `sector10ctl` into C0/A0/G0 task runners so every participating
  mutation checks its current ACTIVE lease/fence immediately before acting;
- prove separate-terminal and disjoint-fileset concurrency; and
- prove overlapping terminal/fileset/ref/database claims serialize.

At this point the strongest honest terminal is
`SECTOR10_COOPERATIVE_FENCED_GREEN`. Same-UID direct execution paths still cap
the claim unless they are separately eliminated and proved.

Each root runs this exact command only for its authenticated `ROOT_ID`, using
the latest verified runtime shadow config and its own current endpoint/AEN
attestation evidence digest. Private output is outside the worktree and mode
0600; the public key and attestation go to the dedicated shared public-
attestations directory. A root must never point an output into a sibling's key
directory:

```sh
node src/cli.mjs generate-root-attestation \
  --candidate-config /absolute/path/to/shadow.<sha256>.json \
  --root "$ROOT_ID" \
  --key-id "sector10-${ROOT_ID}-v1" \
  --attestation-evidence-sha256 '<current-source-evidence-sha256>' \
  --private-key-output "/Users/edgardelacruz/.agng-sector10/keys/${ROOT_ID}/private.sector10-${ROOT_ID}-v1.pem" \
  --public-key-output "/Users/edgardelacruz/.agng-sector10/public-attestations/${ROOT_ID}/${ROOT_ID}.public.sector10-${ROOT_ID}-v1.pem" \
  --attestation-output "/Users/edgardelacruz/.agng-sector10/public-attestations/${ROOT_ID}/${ROOT_ID}.attestation.sector10-${ROOT_ID}-v1.json"
```

On first execution this v1 ceremony creates a fresh Ed25519 key and a private
`<private-key-path>.ceremony-intent.v1.json`. An interrupted retry may resume
only when that exact intent and existing private key match; source derives and
byte-verifies the missing public key/attestation outputs. A divergent intent,
orphan public/attestation output, different key path, or general key-import
request is a conflict and remains parked. This is idempotent fixed-ceremony
recovery, not ambient key reuse.

## W3 — stable GUI actuator materialization and manual prerequisites

The W3 machine effect is build/materialization only. It requires a fresh
claimed-context record validated by
`schemas/actuator-materialization-admission.schema.json`: exact G0 endpoint and
task `sector10-g0-actuator-materialize`, current config epoch and positive AEN
fence, package/source/AEN/custody digests, a window no longer than five
minutes, exactly `MATERIALIZE_ACTUATOR`, and external effects false. As in W1,
the unsigned record is usable only with the authenticated Owner prompt and an
independent live AEN readback; package validation does not cryptographically
establish those AEN claims.

G0 recomputes the sorted inventory of one-link regular files under
`actuator/`, hashes each file, and hashes the canonical inventory. The build
input separately binds that source digest, `/usr/bin/xcrun`/Swift path and
version digest, host architecture, release configuration and arguments. On
macOS only, each attempt uses a fresh source snapshot and Swift scratch tree
under:

`<worktree>/.agng/state/sector10/actuator/builds/<build-input-digest>/`

It ad-hoc signs the exact executable with identifier
`local.agng.sector10.actuator.v1`, performs strict codesign readback, and uses
`/usr/bin/lipo -archs` to prove that the binary contains the current
`/usr/bin/uname -m` host architecture. Before either fixed install path is
written, it writes the signed bytes to a content-addressed artifact path and
seals `SECTOR10_ACTUATOR_BUILD_ARTIFACT` beside the build root. That closed
record binds source/build identities, executable digest/size/architectures,
and the successful Swift, codesign and lipo command receipts. An exact retry
loads and verifies this seal and reuses its bytes; it never recompiles after
the crash seam and silently installs a different Mach-O. Immediately before
fixed writes it reruns lipo against the sealed bytes and requires the unique
architecture set still contain the current host architecture. It then uses
no-clobber writes for the versioned executable and stable path. Admission
freshness is rechecked before signing, before the artifact seal and before each
first write; every fixed command is capped by the admission deadline:

`<worktree>/.agng/state/sector10/actuator/versions/<build-input-digest>/agng-sector10-actuator`

`<worktree>/.agng/state/sector10/actuator/bin/agng-sector10-actuator`

Run only:

```sh
node src/cli.mjs prepare-actuator-materialization-admission \
  --candidate-config /absolute/path/to/current-candidate-config.json \
  --intent /absolute/private/path/actuator-admission-intent.json \
  --output /Users/edgardelacruz/Desktop/Codex/2026-07-13/openai-codex-execution-prompt-ag-ng-2/.agng/state/sector10/admissions/actuator-materialization.<sha256>.json

node src/cli.mjs materialize-actuator \
  --config /absolute/path/to/current-candidate-or-active-config.json \
  --admission /Users/edgardelacruz/Desktop/Codex/2026-07-13/openai-codex-execution-prompt-ag-ng-2/.agng/state/sector10/admissions/actuator-materialization.<sha256>.json
```

The admission is first written no-clobber under that task-scoped admissions
directory and its exact path/digest is fixed before the G0 claim. Do not point
the materializer at an unscoped Downloads/sibling-worktree record.

The pre-install seal must validate against
`schemas/actuator-build-artifact.schema.json`. The durable materialization
receipt under `.agng/state/sector10/receipts/` must validate against
`schemas/actuator-materialization-receipt.schema.json` and close only
`SECTOR10_ACTUATOR_MATERIALIZED_NOT_ACTIVATED`. It proves exact source,
toolchain/build input, build-artifact record/path/digest, executable, fixed
paths, codesign and admission bindings; it
fixes actuator execution, TCC authorization, live events and external effects
to false. Its assurance is exactly
`CLAIMED_AEN_CONTEXT_OWNER_PROMPT_BOUND_NOT_CRYPTOGRAPHICALLY_VERIFIED`.

C0 closes the explicit source/receipt verification task. Only then may the
Owner follow
`MACOS_TRUST_AND_PERMISSIONS.md` one capability at a time. G0 records the human
predicate without acting on TCC and runs only the explicit
DRY_RUN fixture that posts zero events. Use the stable installed executable and
private absolute evidence paths:

```sh
(
  umask 077
  set -C
  test ! -e /absolute/private/path/focus-probe.v1.json
  test ! -e /absolute/private/path/focus-dry-run-action.v1.json
  test ! -e /absolute/private/path/focus-dry-run-receipt.v1.json

  /absolute/path/to/agng-sector10-actuator --probe-focus \
    > /absolute/private/path/focus-probe.v1.json

  node scripts/build-focus-dry-run-fixture.mjs \
    --probe /absolute/private/path/focus-probe.v1.json \
    > /absolute/private/path/focus-dry-run-action.v1.json

  /absolute/path/to/agng-sector10-actuator \
    --input /absolute/private/path/focus-dry-run-action.v1.json \
    > /absolute/private/path/focus-dry-run-receipt.v1.json
)
```

The private parent directory must already be mode 0700 and owned by the
current UID. `umask 077` plus noclobber `set -C` prevents world-readable
creation or replacement through these redirects; verify each output is a
one-link regular mode-0600 file before consuming it.

Do not pass `--live` or a broker socket. The first record must validate as
`AGNG_COMPUTER_USE_FOCUS_PROBE` with
`FOCUS_PROBE_OBSERVED_NO_EFFECT`; it contains only a normalized title digest,
never the raw title or screenshot, and explicitly records zero events, broker,
clipboard and TCC mutation. The builder accepts only a successful probe no more
than one minute old and emits a short-lived canonical DRY_RUN action. The final
receipt must be `DRY_RUN_VALIDATED`, `effectiveMode=DRY_RUN`, with zero events
and no broker contact. If the probe is unavailable, stale, focus changes, or
any check fails, discard the derived action, resolve only the factual/manual
prerequisite, and take a new probe; never reuse or edit it into passing.

A0 then independently audits the
receipt, focus-failure behavior, and clipboard non-use/future simulation.
Lease-tagged event attribution,
Owner-input abort, live focus failure and independent poststate tests
require the later ACTIVE runtime plus an exact holder-signed
`AUTHORIZE_ACTUATION`; they cannot be claimed from materialization or TCC
presence. Unavailable Input Monitoring or readback leaves the `GUI_SESSION`
row cooperative/parked.

## W4 — clipboard non-use and future-contract simulation

Source-verify that the native actuator contains no pasteboard import, clipboard
utility, paste key chord, or clipboard action type. Prove bounded text uses
`TEXT_ENTRY_WITHOUT_CLIPBOARD`. Test that any v1 pasteboard mutation request is
rejected. Then run only a pure non-secret state-machine simulation of the
future custom-UTI/nonce/digest/change-count/ownership-safe-cleanup protocol,
including overwrite, expiry, malformed payload and sensitive-data rejection.
Do not read or mutate the live general pasteboard. Close
`CLIPBOARD_LIVE_MUTATION_PARKED_V1`.

## W5 — mediation preparation (no activation)

C0 enumerates every current call site for each resource proposed as mediated
and prepares exact remediation plus rollback candidates. G0 records the
Owner-reviewed operational disposition of each direct bypass. A0 attempts to
bypass through shell aliases, raw Agentastic socket, alternate helper, stale
config, direct Accessibility script, clipboard utility, and process signal.
W5 does not disable a still-required path merely to manufacture a zero count;
an unresolved bypass keeps that resource cooperative or parked until a fresh,
resource-specific W7 cutover can preserve a reachable operational path.

Compile only the exact unsigned activation-request candidate and evidence with
the current AEN reference, proposed exact static resources, three public-key
attestations, service identities, and bypass evidence. Do not emit an ACTIVE
configuration or set `allowActivation=true` in W5. A resource may be proposed
as `MEDIATED` only when A0 records `bypassCount=0` for its declared boundary.
The unsigned request has exactly one closed `enforcementByResource` row for
each proposed exact static resource and each exact canonical FILESET in
`authorizedDynamicResources`. Other resources retain their weaker status; a
mixed matrix is not upgraded by its strongest row.

## W6 — restart and recovery

Run only the closed pre-W7 proof below. It does not exercise live GUI/TCC,
Agentastic, console/sleep, provider, external-effect, or production recovery.
Those rows remain `LIVE_HOST_RECOVERY_ROWS_PARKED` and cannot block the basic
local-custody cutover, but any affected resource stays below `MEDIATED` until a
fresh post-cutover Owner/AEN task exercises that exact row. Never use production
effects.

Run the packaged non-effectful host proof against the latest verified runtime
shadow config and write its closed receipt to an absolute private path outside
the immutable package:

```sh
node scripts/run-w6-host-proof.mjs \
  --config /absolute/path/to/runtime-shadow-config.json \
  --output /absolute/private/path/w6-host-proof.receipt.json
```

The receipt document class is `AGNG_SECTOR10_W6_HOST_PROOF_RECEIPT`. This
sealed v1 runner executes 42 substantive deterministic cases plus the
`temporary_state_removed` case, so a green receipt has `caseCount=43`,
`passedCount=43`, `failedCount=0`, `temporaryStateRemoved=true`, and terminal
`SECTOR10_W6_HOST_PROOF_GREEN_NON_EFFECTFUL`. It uses disposable `mkdtemp`
state and performs no GUI, TCC, network, provider, production, clipboard or
other external effect. C0 source-verifies the runner/receipt; A0 independently
checks the exact case-catalog digest, zero semantic mismatch/duplicate
mutation/leak, recovery and reported latency/resource measurements. A green
local suite does not establish live GUI mediation or W7 cutover authority.
Its strongest terminal is the bounded
`SECTOR10_W6_HOST_PROOF_GREEN_NON_EFFECTFUL`, not a global recovery-green
claim.

## W7 — closure and adoption

C0 seals source/integration evidence, G0 operational evidence, and A0
independent mismatch-zero evidence. Receipts bind the same package/runtime
digests, AEN head, resource catalog, enforcement matrix, and recovery results.
The Owner then makes a fresh signed decision for the precise resources to
adopt. Its `candidateConfigSha256` must bind the latest verified W1/W6 runtime
shadow config at `.agng/state/sector10/config/shadow.<sha256>.json`, not the
packaged authoring template. Only after that signature may G0 run
`compile-active`, independently verify the emitted ACTIVE successor, and start
that exact config.

The record must name `ownerKeyId` and
`ownerPublicKeySpkiSha256`. The latter is the SHA-256 of canonical DER SPKI for
the exact PEM passed as `--owner-public-key`. Compiler verification proves
possession of that supplied key and exact key-to-record binding only. Before G0
claims cutover, A0 must obtain an independent Owner/AEN-source readback of the
canonical key ID/fingerprint and verify the cited AEN approval receipt itself.
A matching opaque receipt digest or a signature under a G0-supplied public key
does not establish canonical Owner identity. Any unavailable or mismatched
readback leaves W7 parked.

The executable W7 ceremony is explicit and serial. Angle-bracket values are
resolved to digest-bound private paths before the corresponding claim.

1. Each root has already run `generate-root-attestation` in W2 for itself.
   C0 assembles only their published attestations:

```sh
node src/cli.mjs assemble-root-attestations \
  --candidate-config /absolute/path/to/shadow.<sha256>.json \
  --a0 /Users/edgardelacruz/.agng-sector10/public-attestations/A0/A0.attestation.sector10-A0-v1.json \
  --c0 /Users/edgardelacruz/.agng-sector10/public-attestations/C0/C0.attestation.sector10-C0-v1.json \
  --g0 /Users/edgardelacruz/.agng-sector10/public-attestations/G0/G0.attestation.sector10-G0-v1.json \
  --output /absolute/private/path/root-attestation-set.<sha256>.json
```

2. In an Owner-controlled TTY, outside every root lane, the Owner creates the
   procedural W7 key once. The workflow forbids putting the private key in the
   worktree, an agent prompt, or any admitted root scope. This is procedural,
   not hostile isolation: same-UID processes could technically read a mode-0600
   PEM, so authenticated Owner-channel/AEN fingerprint readback remains
   mandatory and affected resources cannot be called `MEDIATED` merely from
   this file separation:

```sh
node src/cli.mjs generate-owner-key \
  --candidate-config /absolute/path/to/shadow.<sha256>.json \
  --key-id '<owner-confirmed-procedural-key-id>' \
  --private-key-output /Users/edgardelacruz/.agng-sector10/owner/private.<id>.pem \
  --public-key-output /Users/edgardelacruz/.agng-sector10/public-attestations/owner.public.<id>.pem
```

3. After A0 independently verifies the key fingerprint and cited AEN approval,
   C0 prepares the exact unsigned authorization from the Owner-provided intent;
   only the Owner signs it:

```sh
node src/cli.mjs prepare-active-authorization \
  --candidate-config /absolute/path/to/shadow.<sha256>.json \
  --manifest "$PACKAGE_DIR/MANIFEST.sha256" \
  --owner-public-key /Users/edgardelacruz/.agng-sector10/public-attestations/owner.public.<id>.pem \
  --root-attestations /absolute/private/path/root-attestation-set.<sha256>.json \
  --intent /absolute/private/path/owner-active-intent.<sha256>.json \
  --output /absolute/private/path/active-authorization.unsigned.<sha256>.json

# Owner-controlled TTY only; roots are procedurally forbidden from this key.
node src/cli.mjs sign-active-authorization \
  --candidate-config /absolute/path/to/shadow.<sha256>.json \
  --manifest "$PACKAGE_DIR/MANIFEST.sha256" \
  --owner-public-key /Users/edgardelacruz/.agng-sector10/public-attestations/owner.public.<id>.pem \
  --owner-private-key /Users/edgardelacruz/.agng-sector10/owner/private.<id>.pem \
  --unsigned-authorization /absolute/private/path/active-authorization.unsigned.<sha256>.json \
  --output /absolute/private/path/active-authorization.signed.<sha256>.json
```

4. C0/G0 compile and verify the deterministic successor. G0 then claims the
   exact `sector10-g0-active-cutover` materialization task and prepares/signs
   its own at-most-five-minute admission using only the exact W2 G0 key. This
   admission permits materialization and private staging; it is not the later
   post-verification start admission:

```sh
node src/cli.mjs compile-active \
  --candidate-config /absolute/path/to/shadow.<sha256>.json \
  --manifest "$PACKAGE_DIR/MANIFEST.sha256" \
  --authorization /absolute/private/path/active-authorization.signed.<sha256>.json \
  --owner-public-key /Users/edgardelacruz/.agng-sector10/public-attestations/owner.public.<id>.pem \
  --output /absolute/private/path/runtime-active.<sha256>.json

node src/cli.mjs verify-config --config /absolute/private/path/runtime-active.<sha256>.json

node src/cli.mjs prepare-active-cutover-admission \
  --config /absolute/private/path/runtime-active.<sha256>.json \
  --manifest "$PACKAGE_DIR/MANIFEST.sha256" \
  --authorization /absolute/private/path/active-authorization.signed.<sha256>.json \
  --intent /absolute/private/path/g0-cutover-admission-intent.<sha256>.json \
  --output /absolute/private/path/g0-cutover-admission.unsigned.<sha256>.json

node src/cli.mjs sign-active-cutover-admission \
  --config /absolute/private/path/runtime-active.<sha256>.json \
  --manifest "$PACKAGE_DIR/MANIFEST.sha256" \
  --authorization /absolute/private/path/active-authorization.signed.<sha256>.json \
  --g0-private-key /Users/edgardelacruz/.agng-sector10/keys/G0/private.sector10-G0-v1.pem \
  --unsigned-admission /absolute/private/path/g0-cutover-admission.unsigned.<sha256>.json \
  --output /absolute/private/path/g0-cutover-admission.signed.<sha256>.json
```

5. G0 materializes only. The source copies the exact active inputs, writes the
   digest-named ACTIVE config and proof destinations, and stages the ACTIVE
   plist privately. It records, but does not replace or load, the one
   auto-discovered canonical path
   `/Users/edgardelacruz/Library/LaunchAgents/local.agng.sector10.custodyd.plist`.
   C0 and A0 independently verify the durable content-addressed receipt,
   staged plist bytes/arguments, canonical destination and no-start facts:

```sh
node src/cli.mjs materialize-active \
  --config /absolute/private/path/runtime-active.<sha256>.json \
  --candidate-config /absolute/path/to/shadow.<sha256>.json \
  --owner-public-key /Users/edgardelacruz/.agng-sector10/public-attestations/owner.public.<id>.pem \
  --authorization /absolute/private/path/active-authorization.signed.<sha256>.json \
  --admission /absolute/private/path/g0-cutover-admission.signed.<sha256>.json
```

6. Only after both materialization audits close does G0 obtain fresh live AEN
   custody for exact task `sector10-g0-active-start`. It creates a new claimed
   AEN-context intent, prepares a record bound to the exact materialization
   receipt/proof, signs it with the exact G0 key, and presents that fresh
   signed admission to `start-active`:

```sh
node src/cli.mjs prepare-active-start-admission \
  --config /Users/edgardelacruz/Desktop/Codex/2026-07-13/openai-codex-execution-prompt-ag-ng-2/.agng/state/sector10/config/active.<sha256>.json \
  --manifest "$PACKAGE_DIR/MANIFEST.sha256" \
  --authorization /absolute/private/path/active-authorization.signed.<sha256>.json \
  --materialization-receipt /absolute/path/to/content-addressed-active-materialization-receipt.json \
  --materialization-proof /absolute/path/to/active-materialization-proof.<active-sha256>.json \
  --intent /absolute/private/path/g0-active-start-admission-intent.<sha256>.json \
  --output /absolute/private/path/g0-active-start-admission.unsigned.<sha256>.json

node src/cli.mjs sign-active-start-admission \
  --config /Users/edgardelacruz/Desktop/Codex/2026-07-13/openai-codex-execution-prompt-ag-ng-2/.agng/state/sector10/config/active.<sha256>.json \
  --manifest "$PACKAGE_DIR/MANIFEST.sha256" \
  --authorization /absolute/private/path/active-authorization.signed.<sha256>.json \
  --materialization-receipt /absolute/path/to/content-addressed-active-materialization-receipt.json \
  --materialization-proof /absolute/path/to/active-materialization-proof.<active-sha256>.json \
  --g0-private-key /Users/edgardelacruz/.agng-sector10/keys/G0/private.sector10-G0-v1.pem \
  --unsigned-admission /absolute/private/path/g0-active-start-admission.unsigned.<sha256>.json \
  --output /absolute/private/path/g0-active-start-admission.signed.<sha256>.json

node src/cli.mjs start-active \
  --config /Users/edgardelacruz/Desktop/Codex/2026-07-13/openai-codex-execution-prompt-ag-ng-2/.agng/state/sector10/config/active.<sha256>.json \
  --receipt /absolute/path/to/content-addressed-active-materialization-receipt.json \
  --start-admission /absolute/private/path/g0-active-start-admission.signed.<sha256>.json
```

`materialize-active` requires `MATERIALIZE_ACTIVE_RUNTIME`. `start-active`
requires the distinct current `SECTOR10_HOST_AGENT_ACTIVE_START_ADMISSION`,
whose sole operation is `CUTOVER_ACTIVE_RUNTIME` and whose exact task is
`sector10-g0-active-start`; materialization custody cannot be reused.
Materialization copies exact authorization, Owner public key and
materialization admission bytes into digest-named private `active-inputs/`
paths. The staged LaunchAgent binds the ACTIVE config plus
`--candidate-config`, `--authorization`, `--owner-public-key`, `--admission`,
`--materialization-proof`, `--start-admission-proof`, `--start-permit` and
`--cutover-proof`. At every ACTIVE process start, `serve` re-verifies package,
canonical inputs, four distinct Ed25519 keys, both G0 admission lineages,
historical authorization window and deterministic compiled bytes before
journal mutation. `start-active` follows those sealed materialization paths
and admits only the fresh signed start record; it accepts no caller
substitution for the materialized lineage. Never reuse a W1 or materialization
admission as start authority.

The compiled `activation.authorizationStrength` is exactly
`PROCEDURAL_OWNER_KEY_SIGNATURE_OPAQUE_AEN_RECEIPT_DIGEST`. It must not be
reported as cryptographic proof that Sector 10 verified AEN Owner identity or
the receipt behind `aenApprovalReceiptSha256`.

The compiler must also derive the ACTIVE journal path as
`.agng/state/sector10/journal-active/<activation-record-sha256>`. It never
points ACTIVE at the shadow journal or migrates shadow observations into
executable state. Snapshot restore requires an exact canonical-config digest
match; a cross-config snapshot is rejected, while a same-config ACTIVE restart
preserves its unresolved lease/quarantine facts.

Before `bootout`, `start-active` must revalidate the fresh signed start
admission, read the current socket and prove the
predecessor is the exact verified CANDIDATE shadow: matching config digest,
executable capability disabled, zero issued/existing executable leases, empty
lease and queue sets, and no resource quarantine. `launchctl print` must also
bind the exact shadow candidate path. Missing, mismatched, non-quiescent, or
already-different service state stops before bootout. If the exact requested
ACTIVE successor is already current, return the typed already-current result;
do not restart it or invalidate its fences.

Cutover also creates a mode-0600 no-clobber
`SECTOR10_ACTIVE_CUTOVER_LOCK` at the deterministic receipt path. A live owner
returns `ACTIVE_CUTOVER_ALREADY_IN_PROGRESS` before predecessor readback. A
dead owner leaves `ACTIVE_CUTOVER_LOCK_STALE_RECONCILIATION_REQUIRED`; never
delete it merely to retry. A clean pre-bootout stop or successful cutover
removes only the exact unchanged singleton; a post-bootout unknown retains it.

After bootout and proven launchd/socket drain, the installer atomically
replaces the one canonical shadow plist with the previously verified staged
ACTIVE bytes. It first preserves the exact expected shadow bytes in a private
digest-bound backup, then rereads and seals the replacement digest; it never
places a second same-label plist in `~/Library/LaunchAgents`. Still before
bootstrap, it copies/seals the fresh signed start admission, writes
`SECTOR10_ACTIVE_START_ADMISSION_PROOF_POINTER`, then durably commits
`SECTOR10_ACTIVE_START_PERMIT` binding both admission digests, the drain
readbacks and canonical-plist replacement digest. That exact post-drain
lineage record is the only restart basis if the short-lived start admission
later expires. The ACTIVE LaunchAgent follows content-addressed
materialization, start-admission and cutover proof pointers. The derivation
terminal
`ACTIVE_RUNTIME_SIGNED_DERIVATION_REVERIFIED` must identify either
`DURABLE_POST_DRAIN_ACTIVE_START_PERMIT` or
`PRIOR_SUCCESSFUL_CUTOVER_RECEIPT`; absence or mismatch stops before journal
mutation.

W7 writes two different content-addressed records. Materialization produces
`SECTOR10_ACTIVE_RUNTIME_MATERIALIZED_NOT_STARTED` conforming to
`schemas/active-materialization-receipt.schema.json`. Only exact launchd and
broker readback may then produce
`SECTOR10_ACTIVE_RUNTIME_STARTED_LOCAL_CUSTODY_ONLY` conforming to
`schemas/active-cutover-receipt.schema.json`. CLI output adds a `receiptPath`
projection for the caller; hash and verify the durable record without that
projection.

Any failure after the bootout attempt crosses an ambiguous service-effect
boundary. The installer writes a durable
`SECTOR10_ACTIVE_CUTOVER_RECOVERY_RECEIPT` with terminal
`ACTIVE_CUTOVER_OUTCOME_UNKNOWN_RECONCILIATION_REQUIRED`, exact phase/readback
digests plus the nullable start-admission/canonical-replacement digests and any
committed `startPermitSha256`, `outcomeEstablished=false`,
`blindRetryAuthorized=false`, and
`ownerAenReconciliationRequired=true`, then returns
`ACTIVE_CUTOVER_RECONCILIATION_REQUIRED`. Preserve that receipt and the current
launchd/socket state. Do not rerun start, restore the shadow by assumption, or
claim ACTIVE until a fresh Owner/AEN reconciliation work order establishes the
actual service/config state.

If that recovery receipt cannot itself be published after bootout, the exact
terminal is `ACTIVE_CUTOVER_RECOVERY_PUBLICATION_FAILED_STATE_RETAINED`. The
singleton and all observable state remain untouched; no retry is authorized.

If ACTIVE launchd/broker success and its content-addressed cutover receipt are
already established but release of the singleton fails, preserve
`SECTOR10_ACTIVE_CUTOVER_LOCK_CLEANUP_RECEIPT` and terminal
`ACTIVE_RUNTIME_ESTABLISHED_LOCK_CLEANUP_RECONCILIATION_REQUIRED`. Do not
repeat cutover: the active outcome is known. Reconcile only the exact retained
or replaced lock through a fresh Owner/AEN work order. This package exposes no
automatic stale-lock retirement command, so that row remains an explicit
manual/read-only reconciliation prerequisite until a successor supplies one.
If the cleanup receipt itself cannot be published, stop at
`ACTIVE_CUTOVER_LOCK_CLEANUP_PUBLICATION_FAILED` with the already established
ACTIVE outcome intact and the lock state unresolved.

After cutover, G0 has a separate fresh-W7-gated task for one exact disposable,
non-secret LIVE fixture. It must follow CLAIM offer -> signed ACCEPT -> exact
holder-signed `AUTHORIZE_ACTUATION` -> actuator report -> independent readback
precommit -> holder CLOSE or typed quarantine. A0's live audit depends on that
G0 fixture; A0 never substitutes its own execution for the missing operational
evidence. Specifically, G0 leaves a successful posted-event fixture in
`READING_BACK`; A0 observes through an independent path and signs
`SUBMIT_READBACK` with the exact integer fence vector; only then may G0 sign
`CLOSE` consuming that readback ID/receipt. If A0 cannot establish a typed
outcome, G0 marks unknown and no close/retry occurs.

Until that decision and signed compilation, stop at the highest established
candidate terminal. An
adoption decision can activate Sector 10 custody for named local resources; it
still cannot approve an external product effect or silently weaken a prior
gate.

## Rollback

Rollback first sets runtime acceptance to drain/deny new claims, then resolves
every ACTIVE/READING_BACK/UNKNOWN lease, unloads only Sector 10 user agents,
and restores the prior integration pointers. The canonical plist may be
restored only from the exact private shadow backup after its digest and actual
service/socket state are independently reconciled; a backup's presence alone
is not rollback authority. Preserve the runtime version, ACTIVE and shadow
journals, quarantine, receipts, replacement/backup evidence and launchd
diagnostics. Never delete evidence or assume unload means an in-flight action
did not occur.
