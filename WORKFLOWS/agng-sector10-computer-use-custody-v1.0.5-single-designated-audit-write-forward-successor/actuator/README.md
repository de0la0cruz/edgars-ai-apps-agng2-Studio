# Optional native macOS actuator

Status: `CANDIDATE_NOT_INSTALLED`, `DEFAULT_DRY_RUN`, `AUTOMATIC_ACTIVATION=false`.

This Swift package is a deliberately narrow local computer-input actuator for
Sector 10. It accepts only canonical, bounded JSON describing one of:

- `KEY_CHORD`;
- `TEXT_ENTRY_WITHOUT_CLIPBOARD`; or
- `POINTER_CLICK` with the left button inside the already focused AX window.

It has no third-party dependencies and contains no clipboard, shell, arbitrary
command, application-launch, AppleScript, URL-launch, TCC-modification, or
service-install path. It never activates itself.

## Platform and permission boundary

Compilation requires macOS, the macOS SDK, Swift 5.9 or newer, and the package's
macOS 13 deployment floor. A live test additionally requires explicit Owner
approval and Owner-granted Accessibility and Input Monitoring access for the
exact built/code-signed actuator identity. The program uses preflight APIs only;
it never opens a privacy prompt or modifies TCC.

Linux can run only the static contract verifier:

```sh
python3 scripts/verify_contract.py
```

Build on the intended Mac without installing or activating anything:

```sh
swift build -c release
```

## Read-only focus and display probe

The stable actuator exposes one non-actuating discovery mode so a host agent can
construct an exact focus-bound dry-run without guessing AX fields:

```sh
(
  umask 077
  set -C
  test ! -e /absolute/private/path/focus-probe.v1.json
  /absolute/path/to/agng-sector10-actuator --probe-focus \
    > /absolute/private/path/focus-probe.v1.json
)
```

`--probe-focus` is mutually exclusive with `--input`, `--broker-socket`, and
`--live`. It does not read the broker-socket environment fallback. It performs
only TCC preflight calls, display enumeration, console/frontmost-process
readback, and AX focused-window readback. Its canonical
`AGNG_COMPUTER_USE_FOCUS_PROBE` record contains the console name/UID,
frontmost bundle/PID, AX role/subrole, SHA-256 of the normalized title, rounded
window frame, display-topology digest, and Accessibility/listen/post preflight
booleans. It explicitly records zero events and false broker, clipboard,
screenshot, TCC-mutation, raw-title, and secret-value fields. It never records
the raw title. A missing Accessibility grant produces a typed no-effect failure
record and nonzero exit.

The portable deterministic builder turns one successful probe no more than one
minute old into an exact five-minute `DRY_RUN` action. The fixed key-chord
fixture is parsed and planned but cannot post because the native command omits
`--live`; its synthetic lease and authorization identifiers are fixture-only:

```sh
(
  umask 077
  set -C
  test ! -e /absolute/private/path/focus-dry-run-action.v1.json
  test ! -e /absolute/private/path/focus-dry-run-receipt.v1.json
  node scripts/build-focus-dry-run-fixture.mjs \
    --probe /absolute/private/path/focus-probe.v1.json \
    > /absolute/private/path/focus-dry-run-action.v1.json
  python3 actuator/scripts/verify_contract.py \
    --action /absolute/private/path/focus-dry-run-action.v1.json
  /absolute/path/to/agng-sector10-actuator \
    --input /absolute/private/path/focus-dry-run-action.v1.json \
    > /absolute/private/path/focus-dry-run-receipt.v1.json
)
```

The private parent directory must already be a current-UID mode-0700 real
directory. Verify every redirected result is a one-link mode-0600 regular file
before treating it as evidence.

The expected terminal is `DRY_RUN_VALIDATED` with `effectiveMode=DRY_RUN`,
`eventsPosted=0`, empty broker validation/report arrays, matching observed-focus
and expected-focus digests, and the same display-topology digest as the probe.
Any mismatch or expiry requires a fresh probe; never add `--live` to this
fixture. The probe schema and non-authoritative example are
`schemas/focus-probe.schema.json` and `examples/focus-probe.example.json`.

## Dry-run and live dual intent

Without `--live`, every valid action remains a dry-run even if its envelope says
`requestedMode=LIVE`. Dry-run parses the closed contract, verifies canonical
bytes and bounds, derives digests/event tag, and verifies console user,
frontmost bundle/PID, focused AX window and display topology. It posts no event
and does not require the broker socket.

Live execution requires all of the following:

1. canonical action bytes with `requestedMode=LIVE`;
2. an explicit `--live` command-line flag;
3. a canonical absolute broker socket from `--broker-socket` or
   `AGNG_SECTOR10_BROKER_SOCKET`;
4. a socket file owned by the current effective UID with mode exactly `0600`,
   under a same-UID directory not writable by group/other;
5. matching same-UID peer credentials from `getpeereid`;
6. Accessibility, CoreGraphics post-event, and listen-event preflights;
7. an active listen-only event tap that aborts on untagged keyboard/pointer
   input or tap disablement;
8. unchanged display topology and an exact console/app/PID/focused-window
   fingerprint; and
9. a fresh broker `ALLOW` response bound to the action, lease, epoch, fence,
   focus digest, batch index and random challenge immediately before every
   bounded batch.

Example invocation after a separate Owner-authorized build and broker start:

```sh
.build/release/agng-sector10-actuator \
  --input /absolute/path/to/canonical-action.json \
  --broker-socket /absolute/path/to/custodyd.sock \
  --live
```

That command is documentation, not an activation instruction.

## Closed action contract

Top-level keys are exactly:

```text
action, actionAuthorizationId, actionId, documentClass, expectedFocus, lease,
operationIntentSha256, requestedMode, schemaVersion
```

Required identities are:

```text
schemaVersion = 1.0
documentClass = AGNG_COMPUTER_USE_ACTION
```

The action is compact UTF-8 JSON with recursively sorted keys, no insignificant
internal whitespace, integer numeric fields, no duplicate or unknown keys, and
at most 65,536 bytes. One outer line ending is tolerated. The lease expires no
more than 900 seconds after validation. Identifiers and SHA-256 fields are
strictly bounded.
`actionId` is an opaque `act_<32 lowercase hex>` value so receipts cannot turn
an identifier field into a covert text log.

`expectedFocus` binds the current console username/UID, exact frontmost bundle
ID/PID, and focused AX window role, subrole, title digest, and integer-rounded
frame. The title digest uses UTF-8 SHA-256 after NFC normalization and collapse
of every whitespace run to one ASCII space. The title itself is never written
to the receipt.

Action payloads are mutually exclusive:

- A key chord has key code `0...127`, unique enumerated modifiers, and `1...8`
  repetitions. Each down/up pair is its own broker-validated batch.
- Text has `1...512` Unicode scalars, rejects control/format/private/unassigned
  categories, and is emitted directly with CoreGraphics Unicode keyboard events
  in batches of at most 16 extended characters and 128 UTF-16 units. Neither a pasteboard nor a
  paste command exists in this target.
- A pointer click is left-button only, one or two clicks, on an active display
  and inside the exact expected focused-window frame. Each click pair is its own
  broker-validated batch.

Use the portable verifier to check a candidate's static shape before moving it
to macOS:

```sh
python3 scripts/verify_contract.py --action /absolute/path/to/canonical-action.json
```

Use `--action -` to validate canonical action bytes from standard input without
creating a temporary file.

Before installation, check that the configured socket fits Darwin's bounded
`sockaddr_un.sun_path`:

```sh
python3 scripts/verify_contract.py \
  --socket-path /Users/edgardelacruz/.agng-sector10/run/custodyd.sock
```

The Swift runtime remains the authoritative validator for expiry, AX focus,
TCC, display state, socket peer and broker freshness.

## Broker callback

The actuator sends one compact canonical JSON line per batch over AF_UNIX:

```text
protocolVersion=AGNG-SECTOR10-CUSTODY/1
operation=VALIDATE_ACTUATION
requestedMode=LIVE
```

The request binds action/lease/epoch/fence/scope/action/focus digests, action
type, batch index/count, event count, and a fresh 128-bit challenge. The broker
must return one compact canonical JSON line with:

```text
protocolVersion=AGNG-SECTOR10-CUSTODY/1
operation=VALIDATE_ACTUATION_RESULT
decision=ALLOW
```

All request bindings and the challenge must echo exactly. `validUntilUtc` must
be in the future, no later than the lease expiry, and no more than ten seconds
from actuator readback. `validationReceiptSha256` must be a lowercase SHA-256
digest. Any denial, malformed data, timeout, EOF, stale response, mismatch, or
oversized response aborts before the corresponding batch.

## Receipts and truth boundary

Receipts are compact structured JSON and include only identifiers, digests,
focus metadata, counts, validation receipt references and typed terminals. They
never include typed text, key codes, modifiers, window titles, or clipboard
content.

`eventsPosted` means only that Quartz event-post calls occurred. A successful
actuator terminal is therefore:

```text
EVENTS_POSTED_AWAITING_INDEPENDENT_READBACK
```

It deliberately preserves `semanticOutcomeEstablished=false` and
`custodyTransferred=false`. Partial posting is
`ACTUATION_PARTIAL_QUARANTINED`; it must not be retried until readback resolves
the effect.

## Enforcement limit

The official actuator path is broker-mediated, but the resource remains at most
`COOPERATIVE_FENCED` while a same-UID direct bypass exists. Mode-0600 sockets,
peer credentials, event tags and the event tap exclude accidental cross-root
use and detect ordinary concurrent human/foreign input, but another process
under the same UID can bypass or imitate them. Live use is valid only while the
broker holds the exact exclusive `GUI_SESSION` custody lease and all
participating roots use the broker-mediated path. A0 may label an individual
resource `MEDIATED` only after independently proving every named direct bypass
absent or disabled; this same-UID design is never `HARD_ISOLATED`.
