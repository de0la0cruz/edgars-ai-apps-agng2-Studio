# AGNG Sector 11 — Dual-Host Mirror Fabric

This package turns the Mac Mini and MacBook Air into one **task fabric**, not one
imaginary SMP computer. The Mini remains the only canonical worktree, AEN
ledger, publication surface, and approval host. The Air supplies ancillary
compute through durable, signed, exact-counterpart capsules.

The canonical endpoint namespace is:

- `MINI/A0`, `MINI/C0`, `MINI/G0`, and exactly six bound `MINI/<child>` endpoints;
- `AIR/A0`, `AIR/C0`, `AIR/G0`, and the same six `AIR/<child>` mirrors.

The package never invents the six child identifiers. Installation reads the
current `.agentastic/role-map.v5-triad.json` on both hosts, binds exactly six
matching child IDs, and refuses activation on disagreement. `A1`, `A3`, and
`G4` are examples mentioned by the Owner, not an asserted complete child set.

## Authority in one sentence

Air computes and proposes; the exact Mini counterpart verifies and applies;
Mini children may publish only within a separately current AEN child-publication
contract; Mini roots alone approve; the relay itself never mints authority.

## What is executable

The zero-dependency Node CLI implements:

- topology validation and fail-closed Mini/Air binding;
- Ed25519 endpoint keys and a public trust registry;
- Brotli-compressed, signed, content-bound task/result/PEACH envelopes;
- exact 1:1 counterpart routing in both directions;
- durable inboxes, idempotent replay, delivery receipts, and pending queues;
- constrained OpenSSH transport with no shell, PTY, or forwarding;
- fixed Agentastic wake directives for already-running sessions;
- a roots-first activation plan and machine-readable AEN work package.

Read `AGENTS_READ_FIRST.md`, then `docs/INSTALL_MACOS.md`. This artifact is a
verified install candidate. It becomes canonical only through the existing AEN
admission and Owner-authorized activation ceremony described in the package.
