# Architecture

## Planes

```text
Owner / current AEN authority
            |
            v
 AEN task + custody + epoch/fence
            |
            v
 Sector 9 digest transport / Agentastic supported dev send
        (delivery and wake only)
            |
            v
 sector10ctl -- signed local command
            |
            v
 sector10-custodyd (no TCC, 0600 Unix socket)
   | CAS claim/queue | append journal | policy/readback state
   |                 |
   |                 +--> content-addressed evidence / AEN result offer
   v
 agng-sector10-actuator (stable binary; one process per admitted action)
   |
   +--> Agentastic terminal input / Accessibility actuation
   +--> AX focus/window observation; separate readback adapters remain gated
   +--> direct bounded Unicode text entry (no clipboard/paste API)
```

The separation limits the TCC-bearing component. `custodyd` owns arbitration
and history but cannot click, type, capture, or observe protected input. The
actuator is not a daemon: G0 installs one reviewed stable binary and an admitted
holder invokes a fresh process for each exact action. After ACCEPT, the holder
signs one `AUTHORIZE_ACTUATION` command binding the complete lease-bearing
action envelope and bounded batch count. That process accepts only the closed
action envelope and obtains a one-shot live validation from the broker over the
private local socket for every batch. Every callback binds the durable
`actionAuthorizationId`; neither possession of action JSON nor possession of a
lease alone authorizes event posting. It never
interprets peer text as a shell command and has no LaunchAgent.

## Host identities

At authoring:

| Office | Agentastic endpoint | Sector 10 lane |
|---|---|---|
| C0 | `agentastic://98C04EC8-C271-4A5E-8179-FCA33F789026/1BAB5740-A4A2-41E8-B91D-2C60BADD55CC/C0` | source and execution integration lead |
| A0 | `agentastic://98C04EC8-C271-4A5E-8179-FCA33F789026/7816818C-CC4A-4BDB-A505-D4BEF16B8E34/A0` | independent security, conflict, and recovery audit |
| G0 | `agentastic://98C04EC8-C271-4A5E-8179-FCA33F789026/D94C140A-FE85-4DB5-BDE0-BDD41115AC12/G0` | host installation and operations lead |
| A1 | terminal `612102C2-CF69-4FF1-9047-79B3168E6129` | extra-triad UI pen; exact delegation only |

The Agentastic instance subject and terminal UUIDs must be rediscovered before
each activation. The observed send/process instance `38185`, authoring epoch
`epoch_local_20260813_9cb592af`, and fence `1` are hints, not current authority.

## Broker state machine

```text
CLAIM
  -> typed rejection
  -> CUSTODY_QUEUED -> OFFERED | CUSTODY_QUEUE_EXPIRED_KNOWN_NONCOMMIT
  -> OFFERED(actual fences)
       -> signed ACCEPT -> ACTIVE
       -> EXPIRED_SAFE / KNOWN_NONCOMMIT
ACTIVE
  -> DRAINING
  -> READING_BACK
  -> EXPIRED_PENDING_RECONCILIATION
  -> UNKNOWN_QUARANTINED
  -> RELEASED / LOCAL_POSTSTATE_ESTABLISHED | KNOWN_NONCOMMIT | COMMITTED
broker restart while in flight -> RECOVERY_REQUIRED
UNKNOWN_QUARANTINED | EXPIRED_PENDING_RECONCILIATION | RECOVERY_REQUIRED
  -> signed RECONCILE -> RELEASED / KNOWN_NONCOMMIT | COMMITTED
```

`EXPIRED`, `PROCESS_DIED`, `FOCUS_LOST`, and `OWNER_INPUT` are events, not
terminal proof. If an operation had entered its effect window, the state moves
through readback or quarantine rather than directly to release.

## Atomic multi-resource claims

The client submits the complete resource set once. `custodyd` canonicalizes and
sorts the IDs, validates every exact registered instance and compatibility,
then commits the entire offer with one journal transition. It never returns a
subset.
This eliminates circular waits. A hard deadline prevents indefinite queue
occupancy; priority aging prevents normal work from starving behind a stream of
new critical requests.

Dynamic resources use typed registration:

- `FILESET:<sha256>`: SHA-256 of exact canonical
  `{paths,renameBoundary,caseSensitive,worktreeRealpathSha256}` metadata;
- `PROCESS_GROUP:<safe-id>`: exact
  `{pid,processGroupId,sessionId,launchEvidenceSha256}` metadata;
- `EXTERNAL_EFFECT:<SURFACE>:<req_32hex>`: one already AEN/Owner-authorized
  effect request with exact target, idempotency-key and AEN-permit digests,
  never a wildcard claim.

The packaged `FILESET:*`, `PROCESS_GROUP:*`, and `EXTERNAL_EFFECT:*` rows are
CANDIDATE test templates only. `REGISTER_RESOURCE_INSTANCE` can model an exact
append-only instance in shadow tests; wildcard claims are always invalid. The
activation compiler strips all templates, and ACTIVE registration returns
`RESOURCE_TEMPLATE_MISMATCH`. A fresh Owner authorization may instead name a
closed `authorizedDynamicResources` set of exact FILESET entries, each bound to
canonical metadata, one configured root/endpoint, work order/task/current
epoch, AEN evidence and a per-resource enforcement row. The compiler revalidates
and embeds only those concrete FILESET resources. PROCESS_GROUP and
EXTERNAL_EFFECT authority remains parked in ACTIVE v1.

If typed fileset overlap cannot be proven, all mutators claim the whole exact
worktree exclusively. This may reduce concurrency; it does not guess.

## GUI operation transaction

1. Claim `GUI_SESSION:<console-user>` plus every dependent resource.
2. Confirm console UID, current Aqua session, stable actuator code identity,
   required TCC capabilities, and display revision.
3. Resolve frontmost bundle/PID and the focused AX window. The v1 action binds
   console user/UID, bundle ID, PID, AX role/subrole, normalized title hash and
   rounded frame. Window ID and observation timestamp are not v1 wire fields;
   do not claim they are bound without a successor schema.
4. Have the exact ACTIVE lease holder sign `AUTHORIZE_ACTUATION` over the
   complete action/focus/scope/batch vector; persist the authorization and its
   exact signed-envelope digest before starting the actuator.
5. Compare the declared precondition, holder authorization and lease/fence immediately before each
   atomic input burst.
6. Tag generated CoreGraphics events with lease-scoped `userData`. If the event
   tap is disabled, focus changes, the display revision changes, or untagged
   physical input occurs, stop and reread.
7. Execute the bounded action; never accept arbitrary script or selector text
   from a task envelope.
8. Establish the expected poststate using a separate fresh AX/API/screen
   observation. The action's return value is not readback.
9. Append the terminal receipt, then release. If no decisive readback exists,
   quarantine.

The initial design serializes GUI mutation within the one console Aqua session.
Concurrency may later be expanded only for a separately proved independent UI
session/display/input domain; separate windows or Spaces alone do not establish
that independence.

## Runtime placement

The installer materializes a sealed runtime copy under:

`<worktree>/.agng/state/sector10/versions/<package-digest>/`

Mutable runtime state is separated into `journal/`, `config/`, `logs/`,
`receipts/`, and digest-named `versions/`; registry, queue and quarantine state
live in canonical content-addressed engine-state checkpoints. A
`STATE_TRANSITION_COMMITTED` event stores only the exact
`SECTOR10_ENGINE_STATE_CHECKPOINT_REF` (`stateSha256`, derived filename and
byte length), never an unbounded inline engine state. The current and immediate
predecessor private sidecars are retained after the new event/head durably bind
the successor; safe startup prunes crash-orphaned extras only after verification.
Each sidecar is capped at 16 MiB. At the 75% closure reserve, new claims,
registrations, successor precommits, actuation authorizations and new batch
reservations fail with `ENGINE_STATE_CAPACITY_RESERVE`, while closure,
independent readback, reconciliation, expiry and completion of already-admitted
handoff remain reachable. Broker status exposes exact total/reserve/remaining
bytes and the capacity terminal.

The Unix socket uses the shorter exact path
`/Users/edgardelacruz/.agng-sector10/run/custodyd.sock`: the original worktree
socket path exceeds Darwin `sockaddr_un.sun_path`. Its parent is mode 0700 and
the socket mode 0600. The path must be used literally; a symlink does not solve
the kernel pathname-length boundary and is forbidden. A user LaunchAgent keeps
`custodyd` available in the logged-in session. The actuator is separately
versioned so TCC grants remain bound to one stable path/code identity. Package
bytes remain immutable.

The activation compiler produces a new exact `ACTIVE` runtime configuration;
it never edits `config/host-bound.v1.0.json`. Its candidate input is the latest
independently verified W1/W6 runtime shadow config under
`.agng/state/sector10/config/shadow.<sha256>.json`, not the immutable packaged
authoring template, so the freshly admitted epoch and endpoints survive.
It deterministically replaces the shadow journal path with
`.agng/state/sector10/journal-active/<activation-record-sha256>`. ACTIVE never
opens or reinterprets the shadow journal. Engine snapshots bind the canonical
config digest, so only an exact same-config restart may restore lease, queue,
registration, reservation, or quarantine state.
Until that successor exists and all gates close, the packaged candidate cannot
activate.

The candidate sets `requireSignedCommands=true` but intentionally contains no
live root public keys and cannot accept executable commands. Before an ACTIVE
successor is compiled, each authenticated root independently creates a fresh
key with `generate-root-attestation` and publishes only its public
self-attestation. A failed fixed ceremony can resume only from an exact
private intent/key match and source-derived identical outputs; divergent or
general key reuse remains parked. The active
loader requires all three public keys plus the Owner activation key. All four
keys must be Ed25519 and all four canonical SPKI fingerprints must be distinct.
G0 never generates or reads sibling private keys, and no root key may alias the
procedural Owner key.

The compiler consumes a fresh
`SECTOR10_ACTIVE_RUNTIME_AUTHORIZATION` validated by
`schemas/active-runtime-authorization.schema.json`. A procedural Ed25519 key
signs its canonical bytes. The record binds `ownerKeyId` and the SHA-256 of the
canonical DER SPKI derived from the exact public-key PEM supplied to the
compiler, so a different key cannot verify the same record. This proves
possession of that supplied key; Sector 10 does **not** establish that the key
is the canonical AEN Owner key or dereference and authenticate the AEN receipt
whose digest is carried in the record. Before cutover, A0 must independently
compare the SPKI fingerprint and key ID with an Owner-confirmed/AEN-source
readback and separately verify the cited AEN approval receipt. Without those
readbacks, the activation remains procedurally signed but Owner/AEN identity is
not established.

The authorization binds that exact verified runtime shadow candidate config and package
manifest, AEN approval receipt, issue/expiry, an exact list of static resources,
an optional closed list of exact Owner-signed FILESET resources and their
root/endpoint/task/epoch/AEN registration authority,
all three independently self-signed root public-key attestations, and a closed
`enforcementByResource` matrix. Every row binds its own A0 evidence and bypass
count; `MEDIATED` requires that row's `bypassCount=0`. Mixed
`COOPERATIVE_FENCED` and `MEDIATED` rows are lawful and the compiled config
derives `weakestEnforcementLevel` without upgrading weaker rows. The ACTIVE
catalog contains only exact Owner-authorized static IDs plus exact compiled
FILESET IDs and has no dynamic templates. Ambient registration, PROCESS_GROUP,
and EXTERNAL_EFFECT remain parked.
Compiler verification derives the canonical SPKI fingerprint for each root
public key and requires three distinct key IDs plus four distinct fingerprints
across Owner, A0, C0, and G0.
The root self-signatures prove possession of the configured key but do not
replace authenticated endpoint/AEN attestation, which remains an independent
admission prerequisite. Mode-0600 PEMs under the same macOS UID do not provide
hostile sibling isolation: root separation and distinct-verifier status are
procedural/AEN facts. Any unremoved same-UID key-read path caps the affected
resource at `COOPERATIVE_FENCED`.
Compilation embeds the same `aenApprovalReceiptSha256`; `activatedAtUtc` is
deterministically the Owner authorization's `issuedAtUtc`, never the compiler's
wall clock. Materialization and cutover reproduce those bytes independently.

`materialize-active` copies the exact Owner public key, signed authorization
and G0-signed materialization admission into digest-named private
`.agng/state/sector10/config/active-inputs/<active-config-sha256>/` files. It
stages the ACTIVE plist privately while naming the one canonical login-discovered
path `/Users/edgardelacruz/Library/LaunchAgents/local.agng.sector10.custodyd.plist`;
materialization neither replaces nor loads that canonical file. After C0/A0
verify the materialized bytes, G0 must obtain a distinct fresh AEN task and
sign `SECTOR10_HOST_AGENT_ACTIVE_START_ADMISSION` over the exact receipt/proof.
Only after exact predecessor drain does cutover atomically replace the
canonical shadow plist with the staged ACTIVE bytes, preserve the exact shadow
backup, seal the replacement digest and write the start-admission proof plus
post-drain permit before bootstrap. The ACTIVE LaunchAgent names the active
config plus candidate, authorization, Owner key, materialization admission,
materialization proof, start-admission proof, start permit and cutover proof.
ACTIVE `serve` re-verifies the complete signed derivation before it can mutate
the active journal. `SECTOR10_ACTIVE_START_PERMIT` supplies durable restart
authority after the short start admission expires; a prior successful cutover
pointer becomes the long-term startup basis. A no-clobber
`SECTOR10_ACTIVE_CUTOVER_LOCK` serializes the cutover itself and is not an
authority token.
