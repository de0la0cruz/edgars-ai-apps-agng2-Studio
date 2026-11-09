# Installation and supervision

## Two required live bindings

This package has two independently supervised parts:

1. **Attention pinger** — continuously scans the complete v1.2 `ready/` directory and creates digest-idempotent attention pings.
2. **ROOT runtime adapter** — invokes `root-safe-edge.mjs` from the active ROOT lifecycle at every mandatory safe edge and presents exit `42` batches to that ROOT for co-reading.

The first cannot substitute for the second.

## Attention-pinger command

```sh
/usr/bin/env node <package>/bin/signal-ready-backlog.mjs \
  --config <absolute-config-path> --daemon
```

Supervise it with the endpoint's native service manager. On macOS, use one `launchd` agent owned by that endpoint; on Linux use one `systemd --user` unit. Bind absolute executable/config paths, a stable working directory, `KeepAlive`/restart-on-failure, bounded restart backoff, and separate stdout/stderr logs. Do not place credentials in service definitions.

## Optional low-cost wake-up stream

```sh
/usr/bin/env node <package>/bin/root-attention-doorbell-watch.mjs \
  --config <absolute-config-path> --daemon
```

Its JSON-lines output may feed a native message-boundary adapter. It is only a wake-up hint; the referenced batch and acknowledgment are authoritative.

## Mandatory ROOT safe-edge hook

At each lifecycle boundary invoke:

```sh
/usr/bin/env node <package>/bin/root-safe-edge.mjs \
  --config <absolute-config-path> \
  --root-runtime-instance <current-instance-id> \
  --workflow <current-workflow-id> \
  --task <current-atomic-task-id> \
  --checkpoint <mandatory-safe-edge> \
  --surface <affected-surface>
```

- Exit `0`: no ROOT co-reading batch is outstanding; due scheduled dispatches were emitted.
- Exit `42`: pause only at this safe edge, open the exact `batchPath`, co-read every referenced item, write a decision batch, and run `ack-coread-batch.mjs`.
- Any other exit: fail closed; do not cross a mutation/external-effect boundary until reconciled.

After a successful canary, seal `PEACH_ROOT_RUNTIME_ADAPTER_BINDING_EVIDENCE`, then install the current receipt:

```sh
node <package>/bin/install-root-adapter-receipt.mjs \
  --config <config> --evidence <binding-evidence.json> --ttl-seconds <bounded-ttl>
```

The receipt may not outlive the evidence.

## Backlog-first start order

1. Run the pinger once over the complete backlog.
2. Start supervision.
3. Bind the ROOT adapter.
4. Co-read until no pending presentation remains.
5. Run health.

Starting only at step 2 without step 1 recreates the parked-backlog defect.

## Load behavior

Default polling is five seconds. The pinger hashes/parses only unpinged ready candidates and otherwise performs directory metadata reads. Do not shorten below the configured floor, run more than one pinger per endpoint, or use a busy loop. Heavy referenced work is never executed by the pinger.
