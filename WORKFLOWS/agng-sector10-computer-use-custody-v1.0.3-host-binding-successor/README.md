# AGNG Sector 10 Computer-Use Custody v1.0.3 Host-Binding Successor

This immutable successor preserves the v1.0.2 W6 realpath corrections and
repairs the factual Agentastic A0 terminal binding discovered by the closed W0
host inventory. The packaged configuration binds the observed live A0 pane,
but the authoring-time AEN root entry still names the predecessor endpoint.
Therefore W1 is fail-closed until A0 performs a fresh exact-endpoint
attestation and C0/A0/G0 independently close the host-binding join with zero
mismatches.

The exact machine work package stops after shadow materialization and two
independent byte/nonexecutability verifications. It contains no shadow-start,
W2-W7, TCC, LaunchAgent bootstrap, or external-effect task.

Sector 10 is the shared-host concurrency and handoff layer for the existing
AEN triad on macOS. It gives C0, A0, and G0 one deterministic place to claim,
queue by priority, heartbeat, release, hand off by dual consent, quarantine,
and recover the computer
resources they actually share, without converting the whole Mac into a single
global lock.

## Outcome

The package implements a per-user `sector10-custodyd` broker on a mode-0600
Unix socket and a separate stable-identity `agng-sector10-actuator` executable
invoked once per admitted macOS GUI action. There is no actuator daemon or
actuator LaunchAgent. The closed `node src/cli.mjs` interface is the command
surface. All transitions
are append-only WRITE_FORWARD records in the local hash chain. Mutating ACTIVE
broker commands bind exact root/endpoint and canonical bytes. CLAIM records
add the work-order/task, protocol epoch, AEN evidence digest, resource set,
operation-intent digest, TTL, expected-poststate digest and idempotency key;
the separate sealed operation intent carries detailed preconditions/recovery.
Because the full native action envelope includes broker-assigned lease/fence
fields, the ACTIVE holder separately signs `AUTHORIZE_ACTUATION` after ACCEPT;
the actuator's per-batch callbacks bind that durable authorization ID and the
exact holder-signed envelope.

The broker transactionally offers an unpredictable fence after admission; a
separate signed `ACCEPT` commits that offered lease to `ACTIVE`. A configured
non-holder must sign an exact, fresh `SUBMIT_READBACK` precommit before holder
CLOSE, recovery RECONCILE, or WRITE_FORWARD can consume it. A readback receipt
alone releases nothing. Expiry, process exit, lost focus,
revocation, or silence cannot prove that an action did not happen; ambiguity
becomes `UNKNOWN` and reserves the resource until reconciliation.

The packaged root and procedural Owner keys are mode-0600 files under one
macOS UID. They prove exact bytes/configured-key possession, not hostile office
isolation. With that factual layout, every signing-dependent row remains at
most `COOPERATIVE_FENCED` unless a separately proved OS/Keychain/HSM boundary
removes the same-UID key-read and direct-actuator bypasses. The schema can
represent `MEDIATED`, but the label is not reachable merely by installing this
package.

## Deliberately small architecture

- AEN MCP and its continuity ledger remain the only authority plane.
- Sector 9 remains the low-bandwidth peer transport and existing-session wake
  plane after its own activation.
- Sector 10 is the local resource-custody plane.
- Agentastic provides the exact existing terminals and supported `dev send`
  interface; its raw socket and message arrival grant no custody.
- One GUI actuator holds the stable TCC identity. The broker itself receives no
  Accessibility, Screen Recording, Input Monitoring, or Automation grant.
- The general clipboard is not an inter-agent bus. Structured digest capsules
  are. The v1 actuator never reads, writes, or pastes through it; text entry is
  direct CoreGraphics Unicode. The pasteboard remains a conflict/exclusion
  resource for inventory and a future separately authorized successor.

## What can remain concurrent

Model inference, read-only repository inspection, separate terminal output,
separate processes, content-addressed capsule reads, and mutations over exact
disjoint FILESET resources expressly compiled from the W7 Owner authorization
can proceed independently. Otherwise source writes use conservative whole-
worktree custody. PROCESS_GROUP and EXTERNAL_EFFECT remain shadow-only in
ACTIVE v1.

## What is exclusive

Mutating the same Agentastic terminal input, current Aqua GUI focus, general
pasteboard, display/Space configuration, overlapping files, the same Git ref,
the same database head, or the same external-effect request is exclusive under
its existing custodian. Sector 10 v1 directly enforces only catalogued static
resources and Owner-compiled exact FILESET resources; it does not claim live
process-group/external-effect mediation. GUI
observation may overlap actuation, but stale observation never proves an
actuation poststate.

## Host binding

Target worktree:

`/Users/edgardelacruz/Desktop/Codex/2026-07-13/openai-codex-execution-prompt-ag-ng-2`

Installation location:

`WORKFLOWS/agng-sector10-computer-use-custody-v1.0.3-host-binding-successor`

Live endpoint subjects at authoring are recorded in
`config/host-bound.v1.0.json`. Every run must rediscover and compare them.
Provider brand never establishes root identity.

## Safe execution order

For W0-W6, authority is the identical Owner prompt delivered through the
authenticated Owner channel together with live AEN approval and accepted
custody for the exact work package and task. The packaged Owner record is a
null-signed, non-executable illustration; no separate pre-W1 seal exists.
The W1/W3 admission builders produce deterministic same-UID claimed-context
capsules, not cryptographic AEN attestations. Each acting root must therefore
re-read the live AEN task and fence before its mutation. W7 uses a separate,
fresh, resource-specific Owner Ed25519 ceremony.

1. W0 independently inventory AEN, Agentastic, Sector 9, TCC, console session,
   resource conflicts, direct bypasses, and package bytes.
2. W1 materialize without start, obtain C0/A0 byte verification, then let G0
   start the exact verified shadow and join representative traces from all
   three roots; it observes and journals but blocks no existing workflow.
3. W2 prove exact terminal and candidate/fileset/ref classification plus
   WRITE_FORWARD recovery. Process-group behavior remains shadow-classified.
4. W3 build and codesign the stable GUI actuator under a bounded
   claimed-context capsule conjoined with G0's independent live readback of
   its exact AEN task; seal the exact signed bytes and command receipts before
   either fixed install path so crash recovery reuses rather than rebuilds;
   then obtain each Owner-granted TCC permission manually
   and run only the native `--probe-focus` -> deterministic builder ->
   no-`--live` no-event DRY_RUN sequence. Live focus/Owner-input-abort proof
   waits for the W7 ACTIVE runtime and holder-signed action authorization.
5. W4 prove the v1 actuator has no clipboard path, test conflict detection, and
   validate the future nonce/custom-UTI/change-counter model without live
   pasteboard mutation.
6. W5 inventory all direct bypasses, prepare reviewed remediation and rollback
   plans, and prepare an unsigned, exact per-resource activation-request
   candidate. Do not disable a still-required path before fresh W7 cutover;
   leave every unresolved surface cooperative or parked and do not activate.
7. W6 run the packaged non-effectful 43-case engine/journal/broker-model proof;
   C0 and A0 verify its closed receipt independently. Native LIVE GUI,
   Agentastic/session, sleep/lock and external-effect recovery rows remain
   explicitly parked and cannot support a `MEDIATED` row until separately run.
8. W7 require C0/G0/A0 receipts for the same bytes, a fresh Owner-signed
   per-resource cutover, ACTIVE compilation from the latest verified runtime
   shadow config, independently reproduced materialization with a private
   staged successor for the one canonical LaunchAgent, and—only after C0/A0
   verify it—a distinct fresh G0-signed start authority. Cutover proves shadow
   drain, atomically replaces/readbacks the canonical plist, commits a durable
   post-drain start permit, and then proves ACTIVE health. The start proves
   local custody only; each resource retains the enforcement level in the
   signed matrix.

The exact machine graph is `machine/installation-plan.json`. Send the same
text in `prompts/OWNER_IDENTICAL_SECTOR10_INSTALL_PROMPT.md` to C0, A0, and G0.

## Candidate verification

```sh
npm test
npm run verify
PACKAGE_DIR="$(cd "/Users/edgardelacruz/Desktop/Codex/2026-07-13/openai-codex-execution-prompt-ag-ng-2/WORKFLOWS/agng-sector10-computer-use-custody-v1.0.3-host-binding-successor" && pwd -P)"
node src/cli.mjs verify-config --config "$PACKAGE_DIR/config/host-bound.v1.0.json"
node src/cli.mjs doctor --config "$PACKAGE_DIR/config/host-bound.v1.0.json"
```

Verification establishes package integrity only. It does not install, grant
TCC, activate mediation, or authorize an external effect.
The `doctor` success terminal is deliberately
`SECTOR10_DOCTOR_STATIC_CHECKS_ONLY_HOST_READBACK_REQUIRED`; it does not prove
current macOS/Agentastic/AEN bindings or host install capability.
