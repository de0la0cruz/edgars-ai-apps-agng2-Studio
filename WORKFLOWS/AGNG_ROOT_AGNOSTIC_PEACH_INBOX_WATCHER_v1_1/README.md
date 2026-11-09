# AGNG root-agnostic PEACH Inbox Watcher v1.1

This package changes the prospective AGNG messaging mode from full work orders injected through a TTY to small, referential PEACH Inbox Messages. The canonical workflow package remains in an allowlisted project tree. The message identifies `package path + manifest SHA-256 + entrypoint + authority/effect class`; it never embeds the workflow body.

One package and one prompt apply to A0, C0, G0, and—after its own handshake/custody repair is current—CUR0. The recipient discovers its root identity locally and installs exactly one watcher for its own inbox. It must not watch or act for another root.

## PEACH v1.1 doctrine

```text
chat hints; inbox signals; tree holds; watcher verifies and schedules;
root agent executes; receipts return; cursor deduplicates;
custody/effects only through the named authorized workflow.
```

`PEACH_REFERENTIAL_INBOX_MESSAGE` means exact-byte delivery of a reference. It is not authority, execution, custody, handshake, gate state, or green status. Historical PEACH artifacts retain their historical meaning; this package does not retroactively rewrite them.

## v1.1 flat-inbox ingress repair

The only canonical watcher ingress is `.agng/inbox/<root>/incoming/`. Every configured peer route must end in `incoming`, and `emit-peach-reference.mjs` is the normal publisher.

For compatibility with producers that still create top-level files in `.agng/inbox/<root>/`, the same watcher contains a narrow publisher bridge. Installation first seals a digest inventory of every pre-existing flat JSON file as `EXISTING_FILES_RECORDED_NO_REPLAY`. Thereafter, the bridge considers only new create-once flat files. It promotes a file only when it is an exact `PEACH_REFERENTIAL_INBOX_MESSAGE`, has an exact sidecar, targets the local root and epoch, is stable, and contains no secret-like material. It copies the message and sidecar into `incoming/` and publishes `.ready` last. It retains the source and emits a disposition receipt. New non-PEACH or mutated-baseline files are quarantined with zero semantic effects.

The bridge does not reinterpret the historical backlog. Still-needed historical work must be reissued by its authorized sender as a new referential PEACH through the emitter.

## Components

- `execution/PASTE_THIS_TO_ANY_HANDSHAKE_ROOT.v1.md` — the same prompt for G0, A0, C0, and later CUR0.
- `OWNER_ROOT_AGNOSTIC_PEACH_WATCHER_AUTHORIZATION.v1.md` — direct Owner authorization and boundaries.
- `execution/ROOT_AGNOSTIC_INSTALL_AND_OPERATION_WAVES.v1.md` — installation, canary, service, and continuous-operation waves.
- `PEACH_REFERENTIAL_MESSAGING_CONSTITUTION.v1.md` — protocol, priority, effect, inbox/outbox, cursor, and ledger laws.
- `execution/ROOT_AGNOSTIC_PEACH_WATCHER_MACHINE_ORDER.v1.json` — machine-readable wave order.
- `bin/peach-watcher.mjs` — `--once` and low-bandwidth `--daemon` drain engine.
- `bin/emit-peach-reference.mjs` — create-once envelope/sidecar/ready publication.
- `bin/manage-flat-inbox-ingress.mjs` — explicit legacy baseline and diagnostic one-shot bridge.
- `bin/flat-inbox-ingress.mjs` — integrated new-only compatibility publisher.
- `bin/claim-ready-item.mjs` and `bin/complete-ready-item.mjs` — root-agent execution bridge.
- `bin/admit-result-reference.mjs` — exact peer-result/dependency admission after root-agent verification.
- `bin/render-supervisor.mjs` — renders, but does not silently install, a per-user macOS or Linux supervisor definition.
- `bin/self-test.mjs` and `bin/verify-package.mjs` — zero-effect executable canary and sealed-package verifier.
- JSON Schemas and draft templates for every durable record.

## Safety architecture

The watcher first publishes any eligible post-baseline flat PEACH into canonical `incoming/`, then scans only ready markers there. It verifies sidecars before parsing, uses durable flat-ingress and message cursors, resolves referenced packages only beneath configured trust roots, refuses symlinks and path traversal, and writes transport/hold/quarantine receipts plus a hash-chained ledger backlog entry. It never executes arbitrary shell supplied by a message.

Priority is critical-path-aware rather than FIFO:

1. safety/reconciliation;
2. currently ready critical path to public live;
3. blocking predecessor/reply;
4. normal authorized workflow;
5. maintenance.

Dependencies must already be green before a work item is ready. A ready item proves that the reference, routing class, configured effect-class ceiling, pair-specific handshake/custody gate, and dependencies passed the watcher's checks; it does not prove that the cited authorization semantically grants every requested action. The resident root agent must reread and enforce that authorization before execution. Time is only a tie-breaker within an equal ready priority. Heavy execution yields under the configured load barrier; inbox verification and safety messages do not.

## Installation prerequisite

The root must bind a current root-handshake/custody proof bundle and independent verifier attestation in its local watcher configuration. If the proof is absent, expired, divergent, or adverse, installation remains `DORMANT_AWAITING_CURRENT_HANDSHAKE_CUSTODY`. This is the expected CUR0 posture until its repair workflow is green.

## Quick start

1. From the package directory, verify the package: `node bin/verify-package.mjs --package-root "$PWD"`.
2. Paste `execution/PASTE_THIS_TO_ANY_HANDSHAKE_ROOT.v1.md` into the recipient root's authenticated task window.
3. The root completes the installation waves and generates its local config from `templates/PEACH_WATCHER_ROOT_CONFIG.draft.json`.
4. Stop the old watcher briefly, freeze flat publishers, and seal the no-replay baseline: `node bin/manage-flat-inbox-ingress.mjs --config <root-config.json> --baseline`.
5. Use `execution/ROOT_AGENT_OPERATIONS.v1.md` for exact emit, bridge, drain, claim, complete, dependency-admission, and supervisor operations.
6. Test one drain: `node bin/peach-watcher.mjs --config <root-config.json> --once`.
7. Install the rendered per-user service, verify it is loaded, then prove a fresh `ACTIVE` heartbeat and a real emitter-to-`incoming/` canary.

The package itself has zero external or semantic effects. The Owner authorization permits each already-qualified root to install its own watcher and execute only workflows whose independently verified authority/effect envelopes are within that root's current scope.
