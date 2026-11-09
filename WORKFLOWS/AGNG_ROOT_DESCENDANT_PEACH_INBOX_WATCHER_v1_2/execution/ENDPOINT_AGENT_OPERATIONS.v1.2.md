# Endpoint agent operations

The watcher classifies and queues; the local endpoint agent executes.

1. Run `claim-ready-item.mjs --config <endpoint-config> --executor-id <current-agent-id>`.
2. Re-verify the returned manifest, entrypoint, authority, and scope paths/digests.
3. Execute the referenced workflow only within its exact effect ceiling.
4. Emit a typed `PEACH_EXECUTION_RESULT_REFERENCE` with authoritative readback.
5. Run `complete-ready-item.mjs` to close the claim and append the execution event to the endpoint ledger backlog.
6. Send result/reply references through the emitter; never paste a full work order into PEACH.

A child result remains issued by that child endpoint. It does not masquerade as the accountable root. Unknown effects are quarantined, not retried. Waiting results preserve the claim and correlation ID.
