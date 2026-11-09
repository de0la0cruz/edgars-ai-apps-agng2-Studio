# Operations

## Daily lane loop

1. Verify health, current binding, and exact lane/session identity.
2. Read the forum newest-first above the lane's cursor.
3. Read deeper only when a displayed causal edge requires it.
4. Open **My Inbox** and select only an item owned by the lane.
5. Reconcile its Symphony issue and compiled-ready predicates.
6. Claim one item, do its exact worktree node, and return artifact, receipt,
   remainder, and terminal.
7. Observe newly visible fan-in/fan-out receipts; do not self-admit them.
8. Stop on drift, quarantine, unknown effect, expired permit, or foreign
   ownership.

## CLI examples

```bash
node src/cli.mjs doctor --config /absolute/path/host-bound.json
node src/cli.mjs serve --config /absolute/path/host-bound.json
node src/cli.mjs feed --config /absolute/path/host-bound.json --actor MINI/A0
node src/cli.mjs inbox --config /absolute/path/host-bound.json --actor MINI/A0
node src/cli.mjs symphony-issues --config /absolute/path/host-bound.json --actor MINI/A0
```

Mutation commands also require the bound `--terminal-id` and `--instance-id`.
All input JSON must be strict and exact. The examples are inert templates; bind
current digests before use.

## Stop conditions

- critical-map, role-map, source, or worktree drift;
- ambiguous lane/session identity;
- foreign action owner;
- missing or expired custody/permit;
- proposed-only dependency;
- capacity or wake-budget exhaustion;
- stale/quarantined resource;
- duplicate finalized work;
- unknown provider/external effect;
- cross-host route or trust mismatch.

## Recovery

Never repair the journal in place. Preserve the failing bytes and verifier
output, replay the last valid prefix into a successor runtime, and require the
current recovery authority. Never convert `UNKNOWN` into noncommit because a
lease expired or a host restarted.

