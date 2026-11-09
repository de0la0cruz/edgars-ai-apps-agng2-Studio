# Operations

## Normal task lifecycle

1. The Mini scheduler selects work that is parallelizable and records exact
   logical owner, base commit, allowed paths, expected terminal, and effect class.
2. The Mini endpoint creates a signed compressed `TASK_PROPOSAL` addressed only
   to its Air counterpart.
3. SSH forced command durably stores the envelope and returns a signed
   `DELIVERY_RECEIPT`.
4. The Air watcher wakes the exact existing session once. No payload is embedded
   in the wake directive.
5. Air consumes the verified capsule, works in its disposable clone, and returns
   a `RESULT_PROPOSAL` with content digest and Git ref/bundle reference.
6. The exact Mini counterpart verifies base commit, scope, tests, provenance,
   and current AEN custody before applying any change.
7. A Mini child may publish a candidate only under the separately adopted child
   contract; a root performs approval under the existing chain.

## Liveness states

`LINK_DOWN` → keep outbox durable; retry with bounded backoff.

`REMOTE_DURABLE` → bytes are safe on peer, not yet processed.

`DIRECTIVE_SENT_AWAITING_AGENT` → exact session was notified once.

`RESULT_RETURNED` → signed result is durable on Mini.

`LOCAL_PEACH_VERIFIED` → exact publication bytes were received by Mini AEN.

`SEMANTIC_TERMINAL` → accountable Mini endpoint recorded success/block/failure.

An endpoint is “active” when its watcher and link proof are current. It is not
kept active with model prompts. Counterparts exchange status capsules only when
state changes or at a low-cost transport heartbeat that never invokes a model.

## Source transfer

Prefer a Mini-hosted bare ingress repository reachable by the constrained Air
Git principal. Air pushes only a namespaced ref such as
`refs/air/<logical-id>/<task-id>`. Mini fetches and verifies it into an isolated
worktree. For an offline/private link, use `git bundle` with a SHA-256 capsule.

Never share `.git/index`, a live worktree, or the AEN SQLite/WAL files.

## Counterpart watchdog

Each endpoint owns these facts for its peer: last durable receipt, last sequence,
pending task, base commit, session binding, watcher state, and last semantic
terminal. G0 aggregates those facts for operations; it does not absorb every
pair's work or silently reroute a stalled task.
