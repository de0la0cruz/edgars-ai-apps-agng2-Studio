# Operations

The executable CLI source and closed schemas are normative for spelling. This
document defines the required transaction and evidence semantics.

## Per-operation lifecycle

### 1. Resolve authority

The acting root obtains current `aen_status`, verifies its exact Agentastic
endpoint, task, accepted custody, AEN epoch/fence and resource revisions, then
constructs an operation intent. Never import another root's custody token or
reuse an example value.

### 2. Model dynamic resources, then authorize only exact v1 instances

In CANDIDATE/shadow tests, model each dynamic instance with one canonical
`REGISTER_RESOURCE_INSTANCE` payload carried in an `UNSIGNED_CANDIDATE`
nonauthority envelope:

- `FILESET:<sha256>` where the digest is over exact canonical metadata
  `{paths,renameBoundary,caseSensitive,worktreeRealpathSha256}`. Paths are NFC,
  worktree-relative, slash-delimited, dot-segment-free, sorted, and case-folded
  when the observed volume is case-insensitive;
- `PROCESS_GROUP:<safe-id>` with exact metadata
  `{pid,processGroupId,sessionId,launchEvidenceSha256}`; or
- `EXTERNAL_EFFECT:<SURFACE>:<req_32hex>` with exact metadata
  `{surface,requestId,targetSha256,idempotencyKeySha256,aenPermitSha256}` from
  the already admitted AEN request.

Candidate registration is append-only and digest-bound. Template IDs ending `:*`
cannot be claimed. Re-registering a different body for the same ID is a
collision and must stop.

For ACTIVE v1, the fresh Owner-signed activation may carry a closed
`authorizedDynamicResources` array of exact `FILESET:<sha256>` entries only.
Each entry binds its canonical metadata, registration evidence, configured
root and endpoint, work order, task, current protocol epoch and AEN evidence
digest, and requires its own `enforcementByResource` row. Compilation re-runs
the same FILESET canonicalization, strips every template, and embeds the exact
FILESET as a concrete catalog resource. Consequently there is no ambient
dynamic authority: ACTIVE `REGISTER_RESOURCE_INSTANCE` fails closed with
`RESOURCE_TEMPLATE_MISMATCH`, and an exact FILESET omitted from the Owner
record cannot be claimed. Unlisted paths use the static whole `WORKTREE`
exclusively.

`PROCESS_GROUP` and `EXTERNAL_EFFECT` remain candidate/shadow models only and
parked for ACTIVE v1. Their real operations continue solely under prior AEN
controls; Sector 10 must not claim to mediate them.

### 3. Claim all resources atomically

Submit one signed custody claim validated by
`schemas/custody-claim.schema.json`. It contains the complete resource set,
operation class, idempotency key, priority, soft TTL, hard deadline and exact
digests/classes binding the AEN authority, operation intent, expected poststate
and readback. Preconditions and recovery semantics live in the separately
sealed operation-intent artifact bound by those digests; do not add undeclared
fields to the executable CLAIM payload.
`payloadSha256` must equal SHA-256 of canonical JSON for every other claim
field. The outer broker envelope has its own `payloadSha256`, equal to SHA-256
of the entire claim object including that inner digest.

The broker returns one of:

- `CLAIM_COMMITTED` with an `OFFERED` lease, lease ID, actual unpredictable
  resource fences and committed journal head; the holder still has no mutation
  authority until a separate signed `ACCEPT` commits the lease `ACTIVE`;
- `CUSTODY_QUEUED` plus ticket/deadline/blockers and
  `resourcesAllocated=0`, with no authority to act;
- a typed rejected/error result; or
- a typed quarantine conflict when an unknown effect reserves a resource.

An offer and queue acknowledgement are not active custody. Never act before
the exact ACCEPT response and current-state readback.

### 4. Revalidate then act

Immediately before mutation, compare:

- current AEN task/epoch/fence and root endpoint;
- current Sector 10 lease/fence and hard deadline;
- exact resource revisions and operation preconditions;
- GUI focus/display/TCC state where relevant; and
- idempotency/effect request state.

The holder heartbeats during long local computation but cannot extend beyond
the hard deadline. Renewal is a successor event and is refused after an effect
enters unknown state.

The broker itself performs one serialized bounded internal expiry sweep while
listening. The sweep commits an `INTERNAL_EXPIRY_SWEEP` journal successor only
when a lease, queue entry, or handoff precommit actually changes. Client/root
`TICK` is a diagnostic or manual test surface only; lease, queue, and precommit
expiry must never depend on a root polling or submitting `TICK`.

Before admitting capacity-growing work, the broker measures canonical durable
engine state. A 16 MiB checkpoint bound and 75% closure reserve protect the
ability to close existing custody: at `ENGINE_STATE_CAPACITY_RESERVE`,
`REGISTER_RESOURCE_INSTANCE`, `CLAIM`, `PREPARE_HANDOFF_SUCCESSOR`,
`AUTHORIZE_ACTUATION`, and a new actuation-batch reservation fail closed. Do
not retry with a new command ID. Readback, CLOSE, RECONCILE, expiry and lawful
completion of already-precommitted handoff remain admissible; drain those paths
and open an Owner/AEN-bound capacity recovery work order.

Every mutation or actuator request must present an action/intent digest exactly
equal to the `operationIntentSha256` copied into the committed lease. A valid
fence with different action bytes is rejected. Acquire a fresh claim for every
different action; a generic GUI/terminal lease is not ambient authority.

For computer use, the pre-claim intent is lease-independent to avoid a circular
digest. Canonicalize exactly
`{schemaVersion:"1.0",documentClass:"AGNG_COMPUTER_USE_OPERATION_INTENT",actionId,requestedMode,expectedFocus,action}`
and claim its SHA-256 as `operationIntentSha256`. After the broker assigns the
lease/fence, build the full action envelope carrying that same intent digest;
`actionEnvelopeSha256` then binds the complete envelope. Before launching the
native process, the exact ACTIVE holder signs one `AUTHORIZE_ACTUATION` broker
command conforming to `schemas/actuation-authorization.schema.json`. Its opaque
`actionAuthorizationId` and signed-envelope digest durably bind the lease,
root/endpoint, GUI resource/fence, scope, action/focus/payload digests, action
type, LIVE mode and batch count. A lease or action file without that committed
holder authorization is non-executable.

An unused post-grant authorization is never silently preserved as ambient
power. Drain, close, expiry or restart resolves it to
`CANCELLED_KNOWN_NONCOMMIT`; only a reservation already reported through the
effect window follows the independent-readback/unknown path.

Every per-batch broker callback carries the authorization ID, both digests and
the exact scope, action-payload, focus,
action-type, requested-mode and batch vector. The broker's ALLOW response
echoes that complete vector and adds a one-shot `reservationId`, freshness
deadline and `validationReceiptSha256`. The actuator verifies every echo and
digest before posting. It then sends exactly one `REPORT_ACTUATION` for that
reservation. Exact report replay returns the established response; different
report bytes quarantine instead of reinterpreting the effect. The broker
matches the intent to the lease; the actuator verifies both intent
construction and the full envelope.

Candidate tests may model a PROCESS_GROUP claim for spawned multi-process
work. In v1 ACTIVE, the template is absent: launch in a distinct process
group/session where supported, record PID/PGID/ancestry, keep control under the
prior AEN lane, and never claim Sector 10 mediation or kill by an unvalidated
broad pattern.

### 5. Read back and close

A configured root/endpoint distinct from the lease holder performs the factual
observation, then signs `SUBMIT_READBACK` with the exact executable payload in
`schemas/independent-readback-command.schema.json`. It binds a unique
`readbackId`, current lease and epoch, typed outcome, operation-intent and
expected-poststate digests, the exact resource vector with integer fences,
factual readback and independence evidence, current AEN evidence, and a fresh
observation/expiry window no longer than five minutes. Prefer a different
evidence path from the effect path: file digest after editor action, API/AX
state after click, database head after transaction, provider query after
request. The lease holder may not self-submit this independent readback.

The broker returns a current-boot one-shot precommit conforming to
`schemas/readback-receipt.schema.json`; it binds the verifier's signed envelope
digest and a `readbackReceiptSha256`. The precommit is evidence, not release.
For ordinary closure, only the exact lease holder signs `CLOSE` with matching
outcome, `readbackId`, and receipt digest. `RECONCILE` or `ATOMIC_HANDOFF`
consumes the same kind of exact precommit in its own lawful lane. One precommit
can be consumed once. Expiry or restart closes the unused precommit as
`EXPIRED_SAFE`/known noncommit but does not establish the underlying effect or
release the lease; a fresh factual observation is required.

Only `LOCAL_POSTSTATE_ESTABLISHED`, `KNOWN_NONCOMMIT`, or `COMMITTED` can close
and release. An unresolved or partial effect is marked unknown and remains
quarantined. The final lease retains the factual `readbackSha256` and exact
`readbackReceiptSha256` from the consumed independent record.

`AGNG_COMPUTER_USE_ACTUATION_RECEIPT` proves only typed preflight, broker
reservations/reports and Quartz post-call counts. Even its successful live
terminal is `EVENTS_POSTED_AWAITING_INDEPENDENT_READBACK`; it always carries
`semanticOutcomeEstablished=false` and `custodyTransferred=false`. Do not close
the lease from that receipt alone.

## GUI operations

The GUI instruction uses an opaque `actionId` matching
`^act_[0-9a-f]{32}$` so identifiers cannot smuggle semantics. It is a fixed
typed primitive with bounded arguments, such as
focus a declared window/control, insert a content-addressed non-secret text
artifact, or press an enumerated key. Peer/free-form text never chooses an
executable selector, application path, AppleScript, shell, URL, or key
sequence. The actuator checks the focus fingerprint before each bounded burst
and returns a typed result for independent readback.

If the Owner touches the keyboard/pointer, the screen locks, frontmost app or
window changes, a display revision changes, or the event tap stops, the
actuator stops. The current lease enters readback; it is not handed to another
agent automatically.

## Clipboard exclusion in v1

The v1 native actuator has no `NSPasteboard`, `pbcopy`, `pbpaste`, or paste-key
primitive. Bounded non-secret text uses `TEXT_ENTRY_WITHOUT_CLIPBOARD` and
CoreGraphics Unicode events. Any v1 request for pasteboard mutation is rejected
as `PASTEBOARD_LIVE_MUTATION_PARKED_V1`; a pasteboard lease alone cannot make it
executable.

W4 tests conflict classification and a pure state-machine simulation of the
future contract only. A future successor would have to acquire GUI plus
pasteboard together, use a custom UTI/nonce/digest/change count, verify target
poststate, and restore or clear only if still owner. It requires new reviewed
source, tests, package bytes and Owner authorization.

## Parallel work

Each root announces exact resources before starting. The broker can offer in
parallel when sets are compatible. Examples:

- C0 edits `FILESET:A`, A0 snapshot-reads immutable candidate bytes, and G0
  controls `PROCESS_GROUP:tests` concurrently;
- C0 and A0 may each write their distinct terminals;
- no two roots may actuate the one GUI session;
- writing distinct source files still conflicts if both touch the same Git
  index/ref, generated output, lockfile, database, or rename parent;
- long inference requires no GUI lease unless its terminal is automatically
  mutated.

## Queued priority and cooperative handoff

A higher-priority request does not steal or reassign a live fence. Sector 10
v1 queues it under the fixed priority/aging policy. Sector 9 may deliver a
nonauthoritative holder notification, but the broker has no preemption command
or forced reassignment state. A responsive holder may
enter `BEGIN_DRAIN`, stop new work, seal readback/checkpoint, and use the
dual-consent handoff below. An unresponsive holder reaches expiry and
readback/quarantine; it is never force-reassigned. Owner physical input is a
different actuator safety signal: it stops GUI event emission immediately but
still requires readback and never transfers custody.

Atomic WRITE_FORWARD requires two distinct signed commands. First, the exact
successor signs `PREPARE_HANDOFF_SUCCESSOR` with the predecessor lease ID and
its complete claim. The broker checks the exact same resource vector, current
predecessor lifetime, distinct root/endpoint, blockers and unused idempotency
key, then returns a bounded precommit with `successorAcceptanceId`, claim digest
and successor authorization-envelope digest. This precommit is not custody.

After entering DRAINING and sealing a checkpoint, a distinct configured root
must sign and precommit `SUBMIT_READBACK` for
`LOCAL_POSTSTATE_ESTABLISHED`, bound to the predecessor's exact intent,
expected poststate, resources and integer fences. Only the signed current
predecessor root/endpoint may submit `ATOMIC_HANDOFF`. Its closed
payload binds the predecessor lease, unexpired acceptance ID, successor-claim
digest, successor-authorization digest, checkpoint, predecessor
`readbackId`, and `predecessorReadbackReceiptSha256`. The broker
consumes that exact successor consent, releases the predecessor and activates
the successor with a new unpredictable fence in one journal successor. Broker
restart or precommit expiry closes the unconsumed successor intent as
`KNOWN_NONCOMMIT`. The readback verifier, successor, and predecessor each sign
their own distinct office; no root outside that office or transport can sign
for another.

## Command identity and replay

Every mutating signed envelope has one opaque `commandId`. The broker commits
the canonical envelope digest and original response core in the same durable
journal successor as the state change. Exact replay of that same envelope
returns the original response and journal head—even after restart—without
executing the operation again. Reusing the ID with any different canonical
bytes returns `COMMAND_ID_REUSE_CONFLICT_QUARANTINED`; the new bytes do not
execute. A client timeout triggers lookup/replay of the exact original
envelope, never a newly minted approximation.

## Observability and privacy

Journal and receipts record typed commands, resource IDs, digests, timestamps,
state changes, exit/result codes, and redacted diagnostics. Never record hidden
reasoning, raw keystrokes, clipboard content, screenshots by default, access
tokens, environment values, private keys, recovery phrases, or provider
prompts/responses beyond separately admitted content-addressed artifacts.

Structured logs are tamper-evident only after hash chaining and independent
anchoring; same-UID files are not “immutable.” Each closure offers the journal
head to AEN and to A0 for independent verification.

## Operational status commands

Every implementation must expose read-only equivalents of:

- package/runtime/config digest and enforcement matrix;
- broker health, socket owner/mode and launchd identity;
- current registered resources and revisions;
- active, queued, revoking, reading-back and quarantined claims;
- journal verification from genesis to current head;
- Agentastic/AEN binding freshness; and
- TCC capability probes without secret or database disclosure.

Status output is evidence, not permission. It must never mutate, renew, close,
or retry a claim.

The supported local command surfaces are:

```sh
node src/cli.mjs serve --config /absolute/path/to/runtime-config.json
node src/cli.mjs status --socket /Users/edgardelacruz/.agng-sector10/run/custodyd.sock
node src/cli.mjs sign-command --config /absolute/path/to/runtime-config.json \
  --operation CLAIM --root C0 --payload /absolute/path/to/claim.json \
  --private-key /Users/edgardelacruz/.agng-sector10/keys/C0/private.sector10-C0-v1.pem
node src/cli.mjs send --socket /Users/edgardelacruz/.agng-sector10/run/custodyd.sock \
  --request /absolute/path/to/signed-command.json
node src/cli.mjs verify-journal --config /absolute/path/to/runtime-config.json
```

Installation and key/cutover ceremonies are also closed CLI surfaces:

```text
prepare-shadow-install-admission
materialize-shadow
start-shadow
generate-root-attestation
prepare-actuator-materialization-admission
materialize-actuator               # seals build artifact before fixed paths
generate-owner-key                 # Owner-controlled TTY only
assemble-root-attestations
prepare-active-authorization
sign-active-authorization          # Owner-controlled TTY only
compile-active
prepare-active-cutover-admission
sign-active-cutover-admission      # G0 key only
materialize-active
prepare-active-start-admission
sign-active-start-admission        # G0 key; fresh post-audit task only
start-active                       # requires fresh signed start admission
```

Exact flags and sequencing are normative in `src/cli.mjs` and
`INSTALL_MACOS.md`. W1/W3 preparation consumes unsigned claimed-AEN intents
and does not cryptographically authenticate AEN. `materialize-actuator`
durably seals `SECTOR10_ACTUATOR_BUILD_ARTIFACT` and content-addressed signed
bytes before either fixed path; exact crash recovery reuses the seal and never
rebuilds. `start-active` accepts only the materialized ACTIVE config, its
content-addressed materialization receipt, and a distinct current G0-signed
`SECTOR10_HOST_AGENT_ACTIVE_START_ADMISSION` prepared after C0/A0
materialization verification. The installed ACTIVE `serve` invocation
internally carries the exact candidate, authorization, Owner public key,
materialization admission, materialization proof, start-admission proof,
post-drain start permit and cutover proof paths. A user must not invoke ACTIVE
`serve` by reconstructing those arguments from memory.

ACTIVE signing requires the explicit exact root-local `--private-key` created
and digest-bound by that root's W2 receipt. The downstream task must admit the
one resolved file, not its parent key directory; never search for or borrow
another root's key. Candidate signing uses only the explicit
`UNSIGNED_CANDIDATE` marker and remains non-executable. `status` is the sole
unsigned public request. `sign-command` signs a strict
broker envelope; it does not establish AEN authority. Timeout from `send` means
the command outcome may be unknown and must first be resolved by exact
command-ID replay. If no committed receipt establishes the effect, follow the
lease/effect reconciliation path; never assume timeout means noncommit.
