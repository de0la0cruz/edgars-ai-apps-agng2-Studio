# Install and operate ROOT co-reader — work-order waves

## Wave 0 — Freeze identity and evidence

- Resolve endpoint, accountable root, current endpoint epoch, v1.2 watcher state root, and exact `ready/` path.
- Verify this package and the installed v1.2 package.
- Record current ready backlog count, oldest timestamp, highest priority, watcher heartbeat, and active ROOT state.
- Stop on digest mismatch, symlink/path escape, unknown endpoint identity, or stale root delegation.

Terminal: `W0_EXACT_LOCAL_SURFACES_BOUND`.

## Wave 1 — Install the durable pinger

- Instantiate the v1.3 config.
- Create the ROOT-awareness state tree.
- Run `signal-ready-backlog.mjs --once` to convert every substantive preexisting ready item into a create-once ping.
- Install `signal-ready-backlog.mjs --daemon` under the endpoint's existing supervisor, with one daemon per acting endpoint.
- The pinger may use filesystem events or bounded polling. It must use a durable digest cursor and backoff; no full-content busy loop.
- P4 maintenance remains non-pinging unless explicitly promoted. Unknown classification pings fail-closed.

Terminal: `W1_ZERO_SUBSTANTIVE_READY_WITHOUT_PING`.

## Wave 2 — Bind the active ROOT adapter

- Add `root-safe-edge.mjs` to the executor lifecycle at every mandatory edge:
  `AFTER_TOOL_RESULT`, `BEFORE_MUTATION`, `BEFORE_COMMIT`, `AFTER_TEST`, `ATOMIC_STEP_COMMITTED`, `BEFORE_EXTERNAL_EFFECT`, and `IDLE_HEARTBEAT`.
- Publish current ROOT identity, workflow, atomic task, surfaces, checkpoint, and last co-read doorbell generation.
- Treat the native event/terminal hint only as wake-up. The exact file batch is authoritative.
- A file-only pinger without a lifecycle/native adapter is `DEGRADED_PINGER_ONLY`, never green.

Terminal: `W2_TRUSTED_SAFE_EDGE_ADAPTER_CURRENT`.

## Wave 3 — Co-read and schedule

- Present pending pings in priority order at a safe edge.
- The ROOT reads the referenced ready item and verified work-order bytes before deciding.
- Seal exactly one disposition per presented item.
- `RUN_PARALLEL_NOW` requires current authority/dependencies, write-surface disjointness, capacity, and no shared CAS/plan-head mutation.
- P0 safety/authority invalidation blocks before the next mutation. P1 must be surfaced at the next tool/safe edge. Overlapping work defers to an atomic commit boundary, not indefinitely.
- New pings arriving during co-reading remain in the next generation and cause another pass.

Terminal: `W3_PRESENTED_GENERATION_ACKNOWLEDGED`.

## Wave 4 — Dispatch without conflating completion

- At each edge, run the due dispatcher.
- Dispatch receipts name exact ready item, decision, authority, workflow, scheduled edge, and execution surface.
- The endpoint executor may execute only through the preexisting authorized-work-order handler. The ROOT co-reader never runs a command embedded in a PEACH.
- Completion uses the v1.2 execution result/reference path and is separately verified.

Terminal: `W4_DUE_WORK_DISPATCHED_OR_EXPLICITLY_HELD`.

## Wave 5 — Restart and recursive-arrival proof

- Restart the pinger and ROOT runtime adapter.
- Publish two substantive test items during an active atomic task: one disjoint P1 and one overlapping P3.
- Prove P1 can be scheduled in parallel only after disjointness; prove P3 defers to `ATOMIC_STEP_COMMITTED` without interrupting the atomic step.
- Publish a P0 after a presentation batch is created; prove it is retained for the immediate next co-read and blocks before mutation.
- Prove redelivery does not duplicate pings, acknowledgments, dispatches, or effects.

Terminal: `W5_RESTART_AND_RECURSIVE_ARRIVAL_GREEN`.

## Wave 6 — Health, audit, and activation

- Run `root-awareness-health.mjs`.
- Independently compare the complete v1.2 `ready/` directory to ping/ack/dispatch state.
- Confirm SLA counts, ROOT heartbeat, adapter receipt, pinger heartbeat, generation equality, zero secret material, and zero message-command execution.
- Seal the installation receipt and health report.

Terminal: `PEACH_ROOT_COREADER_V1_3_ACTIVE_RECURSIVE_AWARENESS_GREEN`.

## Continuous operation

The pinger keeps observing while the executive ROOT works. The ROOT runtime adapter invokes co-reading at safe edges. Health is re-evaluated periodically and whenever the doorbell generation advances. Green is revoked if the ROOT heartbeat, pinger heartbeat, or trusted adapter expires, or if any substantive item exceeds its awareness SLA.
