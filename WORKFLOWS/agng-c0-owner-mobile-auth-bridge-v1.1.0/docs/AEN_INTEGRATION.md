# AEN and MCP integration

## Integration boundary

The package is a relay adjacent to AEN; it is not an MCP server, ledger writer, task scheduler, custody authority, or Owner-approval implementation. It never reads or writes `~/.aen-mesh/state/aen-continuity.sqlite3` directly. Current AEN state enters only through a caller-produced operation-context projection derived from installed MCP tools. That projection can reference separately preserved source evidence; it is not itself authenticated by this relay.

The current package-bound C0 origin and authority state is `CLAIMED_NOT_ESTABLISHED_REQUIRES_AEN_MCP_READBACK`. An operation-context file is a caller-supplied projection containing an `aen_status` digest; this relay can validate its structure, freshness window, and host bindings but cannot authenticate the underlying MCP exchange. C0 and every recipient must independently perform fresh authenticated MCP readback before relying on task, custody, epoch, fence, or root identity.

The active tool names are:

- `aen_status`
- `aen_submit_work_package`
- `aen_claim_task`
- `aen_accept_custody`
- `aen_task_signal`
- `aen_peach_publish`
- `aen_peach_receive`
- `aen_peach_verify`
- `aen_request_external_action`

Do not invent aliases or simulate responses when a tool is missing.

## C0 open/admit sequence

1. C0 calls `aen_status` and verifies its authenticated root/endpoint, current epoch/fence, ledger health, task, accepted custody tokens, quarantines, and holds.
2. C0 creates an operation context within the configured freshness window. It authorizes only the operation and scope required by the request.
3. `open` validates that context and the request specification, commits the request, and optionally sends the minimal push.
4. The gateway records a signed phone predicate. No AEN state changes.
5. Before `admit`, C0 obtains a new `aen_status` and operation context. Admission fails if task, operations, scope, custody, epoch, fence, or freshness no longer matches.
6. C0 writes a referential handoff. Every recipient independently rereads AEN state and acquires its own exact task custody before work.

## External-action boundary

For a chain, provider, Netlify, or Supabase action, mobile approval is at most an Owner intent predicate. The executor must separately establish:

- triad current and ledger lineage intact;
- the exact admitted task and current custody fence;
- all current E1–E7 gates for the exact surface and target;
- an `aen_request_external_action` record bound to exact bytes/target/idempotency key;
- the distinct interactive, untagged Owner TTY approval when required:

```text
aenmesh owner approve <req_id> --confirm <req_id>
```

- independent effect readback and a typed terminal.

The relay never calls this command. `AEN_SIGN_REQUEST` and `AEN_BROADCAST_REQUEST` remain separate requests and permits. Netlify Preview is not production. Supabase branch/dry-run is not a production mutation.

## PEACH and routing

PEACH proves exact-byte relay receipts under its own protocol; it does not transfer custody or establish semantic outcome. The installed v1 triad broker broadcasts each PEACH item to both sibling roots, so PEACH must not be described as target selective. This package uses target-specific file handoffs for routing and may publish a compact triad-wide audit capsule separately.

Pair proofs remain pair-specific and cannot be reused. The third root verifies each pair according to active AEN law.

## A1 boundary

A1 is endpoint `612102C2-CF69-4FF1-9047-79B3168E6129`, not a triad root. `ROUTE:A1` may notify a separately admitted UI task only. It never grants A1 MCP ceremony, PEACH validation, secrets, Netlify, Supabase, provider, signer, chain, custody-minting, or external-effect authority.

## Supabase and Netlify

The relay stores no Supabase or Netlify credentials. Supabase RLS and SQL grants are independent controls; evidence of one does not establish the other. Production mutation requires exact project/target readback and a separate permit. Netlify production requires exact site/context/readback and a separate production permit. Neither can be inferred from a phone predicate or triad GREEN.

Live model-provider generation is also parked. This relay has no provider-generation effect class, does not receive a model-provider credential, and may not reinterpret `OTHER` as generation. A future provider call needs a separately ratified one-shot class, exact input/output/cost/idempotency scope, and external-effect readback.
