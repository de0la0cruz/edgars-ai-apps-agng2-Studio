# AGNG Sector 9 Agent Peer Fabric v1.0.12 live-v1.0.10 predecessor-binding successor

V1.0.12 preserves the guarded v1.0.11 atomic-rollback seam and binds it to the
activation seam: an injected later-label collision now boots out exactly the
labels bootstrapped by this invocation in reverse order before the failure is
returned. It remains an install candidate, not a preferred transport, and
grants no lease or provider wake.

This create-once compatibility successor preserves the
`AGNG-SECTOR9-PEER-FABRIC/1.0.0` protocol while separating protocol-epoch
fences from the AEN scheduler's independently monotonic custody-token fences.
It also supports the live Agentastic 0.8 `dev --json instances` table before
performing JSON agent readback, and binds the configured host name to the
kernel host name or exact macOS LocalHostName. The v1.0.0 directory remains
immutable lineage.

This v1.0.12 successor preserves the immutable v1.0.11 package behavior and
its earlier lineage outside the activation rollback seam. Its bounded change
accepts no substitute for the observed v1.0.10 predecessor record. The
pre-lease health path still freshly reopens the configured preserved
rollback-lineage file and requires exact regular single-link bytes.

Sector 9 is the build-method layer for the existing AEN application. It gives
the live C0/A0/G0 Agentastic sessions a low-bandwidth, machine-readable peer
interface without replacing the AEN ledger or the provider CLIs.

The runtime separates five planes:

- **authority:** existing AEN MCP and append-only continuity ledger;
- **peer tasking:** A2A 1.0 JSON-RPC core operations on loopback;
- **data:** content-addressed Brotli capsules plus Redis Streams pointers;
- **execution wake-up:** Agentastic's supported `dev` JSON-RPC/Unix-socket CLI;
- **observation:** local structured spans, optionally forwarded to an OTel
  Collector.

The transport sends fixed short `consume` and `consume-result` instructions
rather than replaying long prompts. The recipient reads and verifies the exact
machine contract and only resolves the context layers it needs; its signed
result returns through the same low-bandwidth fabric to wake the origin.

## What becomes automatic

After Owner activation, already-admitted `READ_ONLY` and `LOCAL_LOW` AEN tasks
may be delivered to the exact live C0/A0/G0 terminal under a bounded runtime
lease. Every task or result wake consumes one distinct durable one-shot permit.
Parallel disjoint tasks can wake independently. Results return as signed digest
references and compact receipts.

## What does not become automatic

Sector 9 cannot allocate custody, attest a root, approve an Owner gate, promote
a candidate, write the AEN ledger, or perform a product/provider-control
surface effect. `LOCAL_HIGH` and `EXTERNAL` work remains held for its existing
AEN/Owner gates. The explicitly admitted `dev send` into an existing live
Codex/Claude/Grok session is itself a potentially billable provider invocation:
it becomes automatic only under a current runtime lease and one consumed
one-shot permit. A2A card signatures establish peer-fabric byte provenance
only; they are not AEN authority.

## Host target

The package is bound to:

`/Users/edgardelacruz/Desktop/Codex/2026-07-13/openai-codex-execution-prompt-ag-ng-2`

Place the directory at:

`WORKFLOWS/agng-sector9-agent-peer-fabric-v1.0.12-live-v110-predecessor-binding-successor`

The embedded work package contains only C0 implementation/source-freeze and a
dependent A0 independent audit. It grants no submission or installation lane.

## Commands

```sh
npm test
npm run verify
node src/cli.mjs doctor --config config/host-bound.v1.0.json
node src/cli.mjs install-plan --config config/host-bound.v1.0.json
node src/cli.mjs pre-lease-health --config config/host-bound.v1.0.json --aen-status /path/to/fresh-authenticated-aen-status.json --output /private/path/pre-lease-health.json
```

Operational tasking uses `put-capsule` → `sign-task` → `dispatch` → `consume`
→ `result` → `consume-result`. See `docs/OPERATIONS.md` for exact commands.

`install-lease` additionally requires `--health` and rejects absent, stale, or
mismatched health bytes before writing a lease. Mutating commands remain
separate and require the machine installation work order described in
`docs/INSTALL_MACOS.md`.
