# AEN Executable Truth Addendum v1.1.0

This package is a **corrective, additive constitution** for
`AEN-TRIAD/1.0.0`. It does not replace the installed local MCP bridge, its
hash-chained provisional ledger, PEACH, triad handshakes, or the C0/A0/G0
peer-root model. It adds the machine contracts required to make claims about
custody, artifacts, external effects, arms, and terminal truth independently
verifiable.

The package was extracted from *Archive Entry XXIII — The Custodial Topology
of Executable Truth*. Its constitutive value is not the archive's vocabulary;
it is the set of missing state distinctions and guards that can now be made
executable.

## Controlling result

```text
authenticated authority
  -> scoped standing eligibility
  -> bounded active pen
  -> factual prerequisites
  -> transactional CAS + current epoch/revision
  -> immutable candidate digest
  -> guarded effect permit
  -> external effect
  -> independent readback
  -> durable terminal receipt
  -> release or quarantine
```

No provider is a permanent architect. A Codex, Claude, or Grok invocation that
generates one parable holds only the task-local operation
`GENERATE_CANDIDATE`. The immutable candidate is subsequently admitted,
verified, persisted, published, or anchored only under separate custody and
effect authority.

## Arms

- **Arm A — Regular Exchange:** Netlify/Supabase cloud application and its
  server-side model adapters. Current runtime topology must be audited from
  source and provider state; this package does not invent a persistent worker.
- **Arm B — Personal Agent Desktop:** explicit successor/fork using Agentastic,
  the local MCP triad, and the local continuity ledger.
- **Arm C+ — Unspecified:** nonexistent until an exact specification digest is
  freshly ratified. A new arm inherits neither credentials nor active custody.

All arms may eventually emit cryptographic events to AEN Cosmos, but Cosmos
remains `PARKED` until a separate live-chain activation proves signer,
broadcast, commitment, readback, header binding, and recovery. A transaction
hash or successful `CheckTx` is not a committed ledger fact.

## Read order

1. [`AGENTS_READ_FIRST.md`](AGENTS_READ_FIRST.md)
2. [`machine/constitution.json`](machine/constitution.json)
3. [`machine/terminal-profiles.json`](machine/terminal-profiles.json)
4. [`machine/surface-contracts.json`](machine/surface-contracts.json)
5. [`docs/CONSTITUTIONAL_ADDENDUM.md`](docs/CONSTITUTIONAL_ADDENDUM.md)
6. [`docs/ARM_TOPOLOGY.md`](docs/ARM_TOPOLOGY.md)
7. [`docs/EFFECT_PROTOCOL.md`](docs/EFFECT_PROTOCOL.md)
8. [`docs/BROADCAST_AND_CONTEXT.md`](docs/BROADCAST_AND_CONTEXT.md)
9. [`docs/ADOPTION_RUNBOOK.md`](docs/ADOPTION_RUNBOOK.md)
10. Schemas, examples, migration, source, and tests.

The identical Owner instruction for C0, A0, and G0 is in
[`prompts/OWNER_ACTIVATION_PROMPT.md`](prompts/OWNER_ACTIVATION_PROMPT.md).

## What this package can and cannot establish

The package can establish that the addendum is internally coherent, parseable,
tested, content-addressed, and ready for an audited adoption ceremony. It does
not by itself prove that a desktop host, provider account, production database,
Netlify site, or Cosmos chain has changed. Those facts require execution and
independent readback on the actual host and surfaces.

Run:

```bash
npm test
npm run verify
```

Do not apply `migration/002_executable_truth.sql` to the canonical database
until the adoption runbook's backup, audit, dry-run, triad review, and fresh
Owner ratification gates are closed.
