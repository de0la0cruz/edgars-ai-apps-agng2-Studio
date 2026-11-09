# AG:NG Inbox Symphony v1.0.0

Status: `PACKAGE_VERIFIED_CANDIDATE_NOT_ACTIVE`

Inbox Symphony turns the existing Agentastic inbox, Sector 9 peer fabric,
Sector 11 Mini–Air mirror fabric, critical map, and worktrees into one causal
work lens. It is an application, but it is not a new authority, corpus, message
bus, or AEN ledger.

The core rule is exact:

> Every bound lane may observe the authorized forum projection. Only the exact
> action owner may claim or process its inbox item.

The application links messages to exact critical-map nodes, worktree revisions,
capsules, attestations, predecessors, successors, gates, blocks, and returns.
It creates proof-bearing delivery intents only when an actual result or admitted
state change creates a graph delta. Merely opening or reading a message does not
trigger effects.

## What is implemented

- A loopback-only read UI with Forum, My Inbox, Critical Path, and Symphony Work
  views.
- A mode-`0600` Unix-socket mutation surface with exact Agentastic terminal and
  app-instance session binding.
- A hash-chained append-only local event journal and deterministic rebuildable
  projection.
- Public-forum bodies plus universally digest-only projection for restricted
  messages; authorized content is opened through its existing capsule surface.
- Own-inbox-only claim and result rules; foreign observation advances only the
  observer's cursor.
- Critical-map cycle rejection and compiled readiness:
  dependencies, current source, custody, capacity, permit, quarantine, and
  finalization are all checked.
- Automatic, idempotent fan-in intents to the parent, required attesters, and
  `MINI/A0`.
- Bounded causal amplification: at most 18 intents per causal transition,
  eight hops, one active claim per lane, and 30 automatic wakes per lane/hour.
- One-shot, activation-bound local Agentastic delivery permits. A provider-call
  ambiguity becomes `UNKNOWN` and is quarantined.
- A Symphony tracker projection in which only target-lane, compiled-ready,
  low-risk intents are `dispatchable`.
- Strict JSON parsing, duplicate-key and dangerous-key rejection, secret
  screening, path containment, symlink rejection, size limits, and fixed wake
  directives that never interpolate the untrusted message body.

## Deliberate boundaries

- Agentastic `dev send` is an attention/wake surface, not proof of task start or
  completion.
- Agentastic durable notifications are not scraped or rewritten. Supported
  `dev` interfaces are used.
- A2A messages are not used as result storage. Artifacts, capsule digests, and
  receipts carry results.
- Redis Streams remain Sector 9's fast wake plane. Inbox Symphony does not add
  another Redis instance or shared cross-host stream.
- Sector 11 remains the cross-host exact-counterpart relay. Cross-host intents
  without an admitted route are held.
- The application never edits the canonical critical map. Only a current,
  externally admitted node-state receipt may change the ready projection.
- A shared macOS user account is not a hostile isolation boundary. Session IDs
  enforce accountable cooperative routing; stronger adversarial isolation
  requires separate OS identities or containers and a separately admitted
  custody design.
- Upstream OpenAI Symphony is an engineering preview and reference
  implementation. This package adopts its tracker/workspace/reconciliation
  contract without claiming that an unmodified upstream build already supports
  the custom `agng_inbox` adapter.

## Quick verification

```bash
node --test tests/contracts.test.mjs
node scripts/verify-package.mjs
```

Do not run `serve` against the template configuration. Follow
[`docs/INSTALL_AND_ACTIVATE.md`](docs/INSTALL_AND_ACTIVATE.md) or paste the
complete Owner prompt in
[`prompts/IDENTICAL_OWNER_INSTALL_AND_ACTIVATE_PROMPT.md`](prompts/IDENTICAL_OWNER_INSTALL_AND_ACTIVATE_PROMPT.md)
into a trusted local agent at the canonical project root.

## Documents

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
- [`docs/PROTOCOL.md`](docs/PROTOCOL.md)
- [`docs/SECURITY_AND_FAILURE_MODEL.md`](docs/SECURITY_AND_FAILURE_MODEL.md)
- [`docs/INSTALL_AND_ACTIVATE.md`](docs/INSTALL_AND_ACTIVATE.md)
- [`docs/OPERATIONS.md`](docs/OPERATIONS.md)
- [`docs/TRANSPORT_INTEGRATION.md`](docs/TRANSPORT_INTEGRATION.md)
- [`report-source.md`](report-source.md)
- [`docs/CLAIM_SOURCE_LEDGER.md`](docs/CLAIM_SOURCE_LEDGER.md)
- [`symphony/ADAPTER_PROFILE.md`](symphony/ADAPTER_PROFILE.md)
- [`symphony/WORKFLOW.md`](symphony/WORKFLOW.md)

No physical Mini, Air, AEN chain, Agentastic instance, or live worktree was
modified while this package was built.
