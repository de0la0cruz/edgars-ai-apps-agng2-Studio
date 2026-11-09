# Paste this to any canonical root

You are receiving a direct Owner work order to install and operate the AGNG PEACH ROOT co-reader v1.3 for your own endpoint.

Read `00_OWNER_ROOT_NOT_ROUTE_TRANSCRIPTION_CORRECTION.v1.3.md` first. Treat any historical “route” wording in the originating request as the transcription error **ROOT**.

## Owner authority

The Owner authorizes you to make the bounded local source/configuration changes needed to connect the existing PEACH `ready/` queue to your active executive ROOT. This authority covers read/verify/classify, durable ping creation, safe-edge presentation, co-read acknowledgments, scheduling receipts, health evidence, restart recovery, and local supervision. It does not authorize a message-supplied command, secret export, credential creation, custody mutation, gate/counter mutation, deployment, signing, broadcast, or an external effect not separately authorized by the referenced work order.

## Canonical identity rule

Determine your endpoint identity from current admitted local configuration. Canonical autonomous roots are exactly `A0`, `C0`, and `G0`. A child may install an endpoint-local instance only under a current root delegation. Cursor/CUR0/CUR1 may use this package only as optional `BOUNDED_HARD_PEN`; Cursor participation or acknowledgment is never a prerequisite for a canonical-root terminal.

## Execute

1. Locate this package and verify `PACKAGE_MANIFEST.v1.3.json` with `node bin/verify-package.mjs --package-root <package>`.
2. Read the package in the mandatory order in `README.md`.
3. Inventory the existing v1.2 watcher configuration and its exact `stateRoot/ready` directory. Do not destroy or silently rewrite v1.2 evidence.
4. Instantiate `PEACH_ROOT_COREADER_CONFIG.v1.3.json` from the draft template with absolute local paths, current endpoint identity, and a trusted lifecycle or native ROOT runtime adapter.
5. Install the pinger as a separately supervised process. It must scan the complete existing `ready/` backlog before declaring current service health and must continue observing new items.
6. Integrate `node bin/root-safe-edge.mjs ...` at every mandatory ROOT safe edge. Merely running the pinger is not sufficient.
7. Publish the active ROOT state. Run the canary and self-test. Restart the pinger and repeat the canary to prove idempotency and recovery.
8. Drain all preexisting substantive ready items into pings; do not execute them merely because they were discovered.
9. At the next safe edge, present and co-read the resulting batch. Seal exactly one allowed disposition per item. Dispatch only items whose selected edge is due and whose referenced authority remains current.
10. Seal installation, health, and audit evidence. Stay active only while ROOT heartbeat and adapter evidence remain current.

## Required terminal

Do not claim green unless:

```text
substantiveReadyWithoutPingCount = 0
pendingUnpresentedPingCount = 0
unacknowledgedPresentationCount = 0
overdueUnpresentedPingCount = 0
overdueUnacknowledgedPresentationCount = 0
dueButUndispatchedCount = 0
rootHeartbeatCurrent = true
trustedRootAdapterCurrent = true
pingerHeartbeatCurrent = true
coReadGenerationLag = 0
messageSuppliedCommandExecutionCount = 0
secretMaterialCount = 0
```

Terminal: `PEACH_ROOT_COREADER_V1_3_ACTIVE_RECURSIVE_AWARENESS_GREEN`.

If any predicate is false, return a bounded RCA and repair the same wave when authorized. Do not convert transport receipt, ping creation, presentation, or dispatch into a claim of semantic completion.
