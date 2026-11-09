# AGNG triad PEACH ROOT co-reader v1.3

This successor closes the missing transition between a PEACH watcher placing substantive work in a ready queue and the active executive ROOT actually becoming aware of it.

The v1.2 path ended at:

```text
incoming -> verify -> classify -> ready queue
```

The v1.3 path is:

```text
incoming
  -> verify
  -> classify
  -> ready queue
  -> durable substantive ROOT attention ping
  -> safe-edge presentation to the active ROOT
  -> ROOT co-reading decision
  -> scheduled parallel / next-edge / post-atomic execution
  -> execution receipt
  -> ledger backlog
```

`READY` no longer means `ROOT_AWARE`. A substantive message is ROOT-aware only after a digest-bound co-read acknowledgment exists.

## Canonical scope

Required canonical roots are exactly `A0`, `C0`, and `G0`. Current admitted children inherit only their root's exact delegated scope. Cursor remains optional `BOUNDED_HARD_PEN`; Cursor awareness or acknowledgment is never required.

## Package capabilities

- creates a current active-ROOT heartbeat;
- converts every substantive ready item into a durable ROOT attention ping;
- coalesces counts in a file doorbell without losing individual messages;
- presents pings by priority at mandatory safe workflow edges;
- requires the active ROOT to acknowledge every presented item with a scheduling disposition;
- dispatches due work at the selected edge without pretending dispatch is completion;
- detects overdue unpresented, unacknowledged, and undispatched items;
- preserves the main atomic task unless an exact safety/authority invalidation requires a stop before the next mutation;
- supports parallel work only after a surface-disjointness decision;
- appends every transition to an endpoint-local ledger backlog;
- never executes a command supplied by a message.

## Mandatory read order

1. `00_OWNER_ROOT_NOT_ROUTE_TRANSCRIPTION_CORRECTION.v1.3.md`
2. `OWNER_ROOT_COREADER_AUTHORIZATION.v1.3.md`
3. `PEACH_ROOT_AWARENESS_CONSTITUTION.v1.3.md`
4. `execution/PASTE_THIS_TO_ANY_CANONICAL_ROOT.v1.3.md`
5. `execution/INSTALL_AND_OPERATE_ROOT_COREADER_WAVES.v1.3.md`
6. `execution/ROOT_COREADER_MACHINE_ORDER.v1.3.json`
7. contracts and templates
8. `research/IMPLEMENTATION_BOUNDARY.v1.3.md`
9. `PACKAGE_MANIFEST.v1.3.json`

## Verify

```sh
node bin/verify-package.mjs --package-root .
```

## Runtime tools

```text
publish-root-state.mjs       active ROOT heartbeat and atomic-task context
signal-ready-backlog.mjs      complete ready backlog -> durable pings + doorbell
root-coreader.mjs            present pending substantive pings at a safe edge
ack-coread-batch.mjs          ROOT decisions for every presented ping
dispatch-due-work.mjs         mark due work dispatched at the selected edge
root-awareness-health.mjs    SLA and stranded-work audit
```

The package is executable but does not install itself into a target runtime merely by existing.

## Success terminal

`PEACH_ROOT_COREADER_V1_3_ACTIVE_RECURSIVE_AWARENESS_GREEN`

This terminal requires zero overdue substantive pings, zero unacknowledged presentations, zero silently parked substantive ready items, current ROOT heartbeat, safe-edge co-reading evidence, restart recovery, and zero unauthorized external effects.
