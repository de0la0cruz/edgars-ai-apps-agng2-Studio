# macOS trust and permissions

## Trust partition

Sector 10 uses two local identities:

1. `sector10-custodyd` arbitrates resources, verifies signed commands, and
   appends the journal. It is a current-user LaunchAgent on a mode-0600 Unix
   socket and receives no TCC grant.
2. `agng-sector10-actuator` performs only the fixed GUI/observation primitives
   enumerated by the package. It is a stable installed binary invoked as one
   bounded process per admitted action—not a daemon or LaunchAgent. The Owner
   grants each needed privacy capability manually after reviewing that exact
   identity.

Do not run either as root. Do not give the shell, Agentastic, Codex, Claude,
Grok, Node, or the whole terminal application a broader permission merely to
make a test pass. A stable minimal actuator avoids turning every child process
of a terminal into a computer-use principal.

## Capability matrix

| Operation | Possible macOS privacy capability | Package rule |
|---|---|---|
| query AX application/window/control state | Accessibility | grant only to stable actuator if W3 needs AX |
| post synthetic keyboard/pointer events | Accessibility / post-event policy as enforced by installed macOS | verify with a non-destructive fixture; fail closed if unavailable |
| passively observe global physical input for Owner-input abort | Input Monitoring | separate optional grant; without it, report Owner-input observation unavailable and keep the `GUI_SESSION` resource row below `MEDIATED` |
| capture pixels/windows with ScreenCaptureKit | Screen & System Audio Recording | separate optional grant; prefer AX/API readback when sufficient |
| send Apple Events to another application | Automation / Apple Events consent | not enabled by default; exact target and operation need a later policy extension |
| read ordinary files in the admitted worktree | BSD mode/ACL plus privacy-protected-folder policy | worktree only; no Full Disk Access |

The installed macOS version is the factual authority. Apple can change prompts
and enforcement details. W0 records `sw_vers`, executable paths, code-signing
metadata, current console user, and capability probes without changing a
privacy setting.

## Manual grant ceremony

After W0/W2 close and before W3 actuation:

1. G0 produces the exact actuator path, SHA-256, bundle identifier,
   TeamIdentifier/designated-requirement readback where present, and requested
   capability list.
2. C0 verifies the bytes correspond to the reviewed package source.
3. A0 verifies least privilege and confirms the broker itself is not listed.
4. The Owner manually opens System Settings and grants one named capability to
   the exact actuator identity.
5. G0 relaunches only the exact actuator binary if macOS requires a fresh
   process and runs a bounded non-destructive capability probe.
6. A0 compares the before/after inventory and seals a receipt without screen
   contents, keystrokes, or secret values.

Repeat separately for each capability. A single green result cannot be copied
to another TCC service.

No package step may directly modify `/Library/Application Support/com.apple.TCC`,
the user TCC database, privacy preference files, or MDM configuration. No
automatic `tccutil reset` is permitted. Revocation is an Owner action through
System Settings followed by a successor receipt.

## Event attribution and Owner-input abort

Synthetic CoreGraphics events are tagged with a value derived from the current
lease ID and Sector 10 fence through `CGEventSource.userData`. The tag aids
attribution; it is not a secret or authority token and must not contain one.
Where Input Monitoring is granted, an event tap compares incoming keyboard and
pointer events with the actuator PID/tag. Untagged physical input triggers:

```text
OWNER_INPUT_OBSERVED
-> stop new synthetic events
-> snapshot current focus
-> enter READING_BACK
-> close known outcome or quarantine unknown outcome
```

An event tap can be disabled by the system for timeout or policy. That event is
fail-closed. The actuator never responds by suppressing Owner input or silently
recreating an unbounded tap.

## Focus fingerprint

Before every atomic input burst, the v1 wire binds and compares exactly:

- console account name and UID;
- frontmost application bundle ID and PID;
- focused AX window role/subrole;
- normalized title digest and rounded frame; and
- the action envelope's lease ID, epoch, fence, scope digest and expiry.

Login-session identity, WindowServer window number, display inventory/revision,
target-control identity/value and observation time remain required surrounding
preflight/readback evidence when relevant, but they are not fields in the
closed v1 `expectedFocus` object. Do not claim those facts are digest-bound to
the v1 action unless a successor schema adds them. A display or session change
still invalidates the surrounding operation precondition and forces readback.

Window titles are mutable and may contain secrets; store only a normalized
digest unless a separately reviewed fixture is explicitly non-sensitive. The
normative title digest is SHA-256 over UTF-8 after Unicode NFC normalization
and collapse of every whitespace run to one ASCII space.
Never use screen coordinates alone as a durable target.

## Screen evidence

Screenshots can contain secrets, messages, access tokens, or unrelated windows.
The default readback is an application API, accessibility property, file
digest, process status, or provider readback. If pixels are indispensable:

- scope ScreenCaptureKit to the exact display/window/application filter;
- minimize the capture rectangle and retention;
- redact before archival;
- record capture configuration and digest, not raw pixels, unless the work
  order explicitly requires the artifact; and
- never attach raw screen content to a peer prompt.

## Session constraints

`custodyd` runs in the current logged-in user's launchd GUI domain, but its
lease alone does not establish which console session is current. Before a GUI
claim, the acting root must preflight that `edgardelacruz` is the active
console user. Immediately before any event, the native actuator must perform
its exact session/focus capability recheck and fail closed if that evidence is
unavailable or changed. Fast user switching, login-window state, screen lock,
sleep, remote desktop focus changes, display hot-plug, and Agentastic restart
invalidate the GUI precondition and require fresh readback. They do not prove
non-effect.
