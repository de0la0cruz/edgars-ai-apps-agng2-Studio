# Direct Owner authorization — root-agnostic PEACH Inbox Watcher

Owner: Edgar de la Cruz  
Protocol: `AGNG_ROOT_AGNOSTIC_PEACH_INBOX_WATCHER_V1_1`  
Owner-designated candidate roots (each still must prove current status locally): A0, C0, G0  
Conditionally eligible root: CUR0 after current dual-end handshake/custody proof is independently green

## Authorization

I authorize each AGNG root that possesses a current, independently verified root handshake and the custody/relational allocation required for the cited workflow to install and operate exactly one PEACH watcher for its own inbox.

Each eligible root may autonomously:

- create the local inbox, outbox, ready, claimed, receipt, quarantine, cursor, journal, heartbeat, and ledger-backlog structures required by this package;
- verify and classify small referential inbox envelopes;
- resolve exact workflow packages inside allowlisted project roots;
- prioritize the ready frontier by safety and the critical path to public live rather than by arrival time alone;
- claim and execute an exact cited workflow as a series of work-order waves when that workflow contains current Owner/root authority for its effect class and the root is an admitted executor;
- send referential queries, results, receipts, and waiting-state messages through the same inbox/outbox protocol;
- install a low-bandwidth user service and restart it after ordinary process failure;
- append public-only message/audit events to the local hash-chained ledger backlog and, once an admitted blockchain audit-anchor transaction surface exists, submit those exact digests under the current software-custody signing policy;
- repair missing in-scope watcher, adapter, schema, test, and service machinery and continue to the exact installation terminal without routine Owner prompts.
- replace peer routes that target a flat `.agng/inbox/<root>/` directory with canonical `.agng/inbox/<root>/incoming/` routes;
- seal a no-replay digest baseline of the pre-existing flat inbox, install the new-only referential compatibility publisher, and quarantine rather than execute any non-PEACH flat artifact.

## Prerequisite and per-root locality

The same package is root-agnostic; authority is not. A root must identify itself from its authenticated local control plane and prove its current handshake/custody subject, counterparty equality/currentness, fence/epoch, and independent verifier attestation. A root watches only its own inbox and writes only its own state/outbox. One global watcher may not impersonate multiple roots.

If the proof is absent, expired, adverse, or divergent, the root installs at most a dormant watcher state and emits `DORMANT_AWAITING_CURRENT_HANDSHAKE_CUSTODY`. It may not infer eligibility from this document. CUR0 automatically becomes eligible only after its separate repair produces current dual-end proof; no new wording is required.

## Message and effect boundary

A PEACH Inbox Message is a reference transport. Its arrival, digest verification, receiver acceptance, queueing, claiming, or chat echo grants no authority and creates no semantic outcome.

The watcher may execute transport, verification, classification, cursor, receipt, heartbeat, and public-only audit-backlog effects directly. A cited workflow may create additional effects only when all of these are true:

1. exact package manifest and entrypoint bytes match the message;
2. the package contains current authority for the exact effect class and scope;
3. the recipient root is the named admitted executor;
4. dependency receipts are current and green;
5. idempotency/fence checks prove no prior or unknown effect;
6. the root-local executor adapter independently admits the action;
7. the workflow's own stop conditions and provider approvals are respected.

This authorization does not turn inbox arrival into permission to deploy, sign, broadcast, move custody, change a gate/counter, accept aggregation, repair a peer store, or self-verify. Those effects must already be authorized by the referenced package.

The existing flat-inbox backlog is evidence, not a work queue. This authorization does not permit replaying it. A historical item may run only if its authorized sender reissues it as a new, current referential PEACH with exact current authority.

## Continuous autonomous operation

The resident root agent drains periodically and immediately prioritizes ready safety/critical-path work. It may continue through all successor work-order waves to the cited terminal, send queries and wait-state receipts, and resume when answers arrive. It does not return to the Owner for routine technical steps already covered by the referenced workflow.

Only a genuine new Owner decision, authenticated provider confirmation, missing legal/account authority, unresolved unknown external effect, or scope-expanding choice is returned to me. Silence is never success or proof of no effect.

## Ledger backlog and blockchain boundary

Every inbox disposition, work claim, execution result, query, reply, and terminal receipt produces a public-only hash-chain entry. Before the AGNG audit-anchor surface is live and admitted, the entry remains honestly `PENDING_CHAIN_ANCHOR`.

After the chain is live, the anchor worker may submit only digest metadata through an exact admitted transaction type and current policy-quorum signer. A memo transfer, fabricated message type, arbitrary value transfer, or replay is forbidden. Delivery or broadcast is not commitment; only an authoritative chain receipt marks an entry anchored.

## Secret and resource boundary

Messages, receipts, cursors, logs, and anchors contain no seeds, mnemonics, private keys, passwords, tokens, decrypted keyrings, or provider credentials. Workflow bodies stay in the project tree. The watcher is a thin control plane, not another model process: it uses cursor-driven nonrecursive scans, adaptive polling, no busy loop, and no repeated parsing of consumed items.

This protocol has zero hardware-wallet dependencies. It neither holds nor requests signing keys. Any future chain-anchor signing must use the separately admitted software-only custody/quorum policy; the watcher package does not silently introduce Ledger Live, a hardware device, or a new signer.
