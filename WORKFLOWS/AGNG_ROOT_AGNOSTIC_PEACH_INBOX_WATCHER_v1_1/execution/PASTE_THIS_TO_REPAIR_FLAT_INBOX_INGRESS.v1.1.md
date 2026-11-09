# Direct Owner repair order — flat inbox to canonical PEACH incoming

You are the authenticated AGNG root receiving this order. Edgar de la Cruz authorizes you to upgrade your own root-local PEACH watcher to `AGNG_ROOT_AGNOSTIC_PEACH_INBOX_WATCHER_V1_1` and close the flat-inbox ingress gap. This order grants local watcher/config/service repair only. It grants no custody, gate, deployment, signing, broadcast, or peer-store authority.

Do not stop at analysis, a rendered service file, a dormant heartbeat, or manual Terminal execution. Carry the following waves through the exact honest terminal.

1. Verify the v1.1 package and determine your root ID/control root from authenticated local evidence.
2. Inventory the current watcher process, config, supervisor state, heartbeat, all peer routes, flat inbox, and `incoming/`. Record but do not replay the historical flat backlog.
3. Stop only your old watcher, briefly freeze new flat publishers, preserve all files, upgrade the config to schema `1.1.0`, add `paths.inboxFlat` and `flatInboxIngress`, and make every peer route end exactly in `/incoming`.
4. Run `node <package>/bin/manage-flat-inbox-ingress.mjs --config <config> --baseline`. Seal the reported baseline digest and count. Existing flat files are evidence only; no historical file is executed.
5. Find every local producer that writes directly to `.agng/inbox/<peer>/`. Replace its send path with `emit-peach-reference.mjs` or an equivalent exact staged JSON+sidecar+ready-last publisher targeting `.agng/inbox/<peer>/incoming/`. Full workflow bodies remain in the project tree.
6. Prove both paths with new zero-effect canaries: normal emitter directly to `incoming/`, and one deliberate new exact referential flat PEACH that the integrated bridge republishes to `incoming/`. Prove a baseline artifact is not replayed and a new non-PEACH flat artifact is quarantined.
7. Render, verify, install, and load the per-user supervisor. Confirm one process, exact arguments, service-context directory access, ordinary restart, current unexpired `ACTIVE` heartbeat, and continuous automatic drains. Manual Terminal execution is a diagnostic only.
8. Run an independent root-local audit. Seal the successor installation receipt, route audit, baseline, canary, service, restart, heartbeat, and zero-effect digests.

Green terminal:

`PEACH_WATCHER_V1_1_ACTIVE_CURRENT_FLAT_INGRESS_REPAIRED`

Green requires: all peer routes target `incoming/`; the pre-existing flat backlog is baseline-bound with zero replay; new exact flat referential messages are published into `incoming/` with `.ready` last; normal senders publish directly to `incoming/`; one supervised watcher is loaded; heartbeat is current `ACTIVE`; restart and both canaries pass; mismatches and secret counts are zero.

If handshake/custody proof is not current, the watcher may remain `DORMANT_AWAITING_CURRENT_HANDSHAKE_CUSTODY`, but transport publication and service supervision must still be correctly installed and reported as dormant. Do not claim the active terminal.
