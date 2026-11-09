# Architecture

## Plane separation

```text
Owner / AEN MCP authority plane
  attest · work package · custody · E-gates · receipts
                         |
                         | digest-bound admitted task
                         v
C0 peer  <---------- A2A 1.0 loopback ---------->  A0 peer
   \                                                  /
    \---------------------- G0 peer -----------------/
                         |
              Redis Streams pointer fabric
                         |
       content-addressed Brotli capsules + durable spool
                         |
            Agentastic dev CLI over its Unix socket
                         |
             exact C0 / A0 / G0 live terminal
                         |
 signed result → result Stream → origin consume-result → AEN receipt
```

## Why both A2A and Redis

A2A supplies interoperable discovery, task lifecycle, and structured peer
operations. It is HTTP/JSON, not a binary shared-memory protocol. Sector 9
keeps those messages small by putting only the task contract and content
digests in A2A.

Redis Streams supplies a fast local wake-up queue with consumer groups,
acknowledgement, pending entries, and recovery. Pub/Sub is not used for task
delivery because it is at-most-once. Redis is not authoritative: every received
envelope is first sealed into the on-disk spool, and lost Redis state can be
reconstructed from that spool.

Each root process runs two consumers: one for inbound tasks and one for signed
results returning from tasks it originated. Result acceptance verifies the
producer signature, the exact original outgoing envelope, recipient membership,
and terminal. The result then wakes the origin with a fixed digest directive.

## Context capsules

- `L0`: protocol, root, task, epoch/fence, custody/status digests.
- `L1`: objective, exact scopes, dependencies, terminal, negative bounds.
- `L2`: relevant source map/diff and test commands.
- `L3`: provider/deployment/database/chain evidence when the admitted task
  actually requires it.
- `L4`: historical archive and superseded context.

L0 and L1 are always resolved. L2–L4 remain digest references until the agent
requests them. Canonical UTF-8 JSON is hashed before Brotli compression, so the
identity is independent of compression settings.

## Agent cards and signatures

Each peer exposes `/.well-known/agent-card.json` and a JSON-RPC endpoint on
`127.0.0.1`. Cards contain only the A2A 1.0 discovery model; legacy v0.3
aliases and `kind` discriminators are deliberately rejected. Install creates
Ed25519 peer keys, seals their public digests into the runtime registry, and
signs cards and task envelopes.

All peers run under one macOS user. Therefore these signatures protect against
accidental byte drift and cross-process confusion, not a malicious process with
the same user privileges. They never replace AEN authentication.

## Agentastic adapter

The runtime resolves the current Agentastic instance with `dev --json
instances`, validates all three terminal IDs and the exact worktree, and then
uses `dev send <terminal-id> <fixed-directive>`. Agentastic performs the actual
JSON-RPC call over its Unix socket. The raw socket is never exposed.

The fabric does not append to `.agentastic/inbox` itself and does not simulate
terminal identity. A changed/missing terminal yields `AGENTASTIC_BINDING_STALE`.

## A2A core profile

Sector 9 implements the A2A 1.0 JSON-RPC operations `SendMessage`, `GetTask`,
`ListTasks`, and `CancelTask`. Streaming and push notification capabilities are
declared false in v1. `SendMessage` uses `ROLE_USER`, a structured `data` Part,
message-level extension declaration/metadata, and `returnImmediately=true`.
The namespaced extension `urn:agng:sector9:digest-reference:1.0` carries the
exact Sector 9 envelope and its payload digest.
Cards use only A2A 1.0 discovery fields and carry an EdDSA JWS produced over
the RFC 8785-canonicalized card with `signatures` excluded. `CancelTask` keeps
the standard `{id, metadata}` parameters; the signed Sector 9 hold request is
inside namespaced metadata and never asserts authoritative AEN cancellation.

The package does not claim full A2A certification. Its conformance suite tests
the declared local profile, and the card never advertises unimplemented
operations.
