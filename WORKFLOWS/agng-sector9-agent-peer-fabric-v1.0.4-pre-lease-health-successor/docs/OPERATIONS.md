# Operations

## Day-to-day flow

1. An accountable root or AEN adapter creates a canonical task envelope for an
   already-ready AEN task.
2. The recipient has a current bounded `SECTOR9_RUNTIME_LEASE` for automatic
   provider wake-up. Renewal is an AEN task/Owner-policy event, not a Redis
   toggle. Installation of that lease requires a fresh v1.0.4 pre-lease health
   receipt whose C0/A0 receipt dependencies are already closed.
3. Context is split into L0–L4 capsules. `put-capsule` writes canonical bytes to
   CAS and returns its digest.
4. `sign-task` computes the idempotency key and signs the closed draft;
   `dispatch` calls the recipient A2A endpoint.
5. The endpoint writes the envelope to its durable incoming spool before
   appending a pointer to the recipient Redis Stream.
6. The peer worker validates risk, TTL, hop count, signatures, runtime lease,
   and dedup state.
7. For `READ_ONLY`/`LOCAL_LOW`, it resolves the exact live Agentastic terminal
   and performs one fixed `dev send`.
8. The agent runs `consume`, resolves L0/L1, rereads AEN, and executes only the
   admitted task.
9. The agent seals a result envelope. The origin's result worker verifies it
   against the original task, consumes a second one-shot permit, and sends the
   fixed `consume-result` directive.
10. The origin loads the result and closes the authoritative AEN receipt through
    the existing MCP flow.

## CLI examples

```sh
# Store context
agng-sector9 put-capsule --layer L2 --input repo-delta.json

# Validate without dispatch
agng-sector9 validate-task --input task-envelope.json

# Compute idempotency and sign a closed unsigned draft
agng-sector9 sign-task --root C0 --input task-draft.json \
  --output task-envelope.json

# Dispatch an already-admitted task
agng-sector9 dispatch --from C0 --to A0 --input task-envelope.json

# Ask the recipient to hold before execution; authoritative cancel remains AEN
agng-sector9 cancel-task --from C0 --to A0 --task s9task_... \
  --reason "Owner requested cancellation review."

# Recipient command invoked from the fixed Agentastic directive
agng-sector9 consume --root A0 --task s9task_0123456789abcdef0123456789abcdef

# Publish a compact result
agng-sector9 result --root A0 --task s9task_... --input result-envelope.json

# Origin command invoked by the fixed result-return directive
agng-sector9 consume-result --root C0 --task s9task_... --sha256 <64-hex>

# Rebuild both Redis pointer lanes from durable spools after Redis loss
agng-sector9 recover-spool --root A0
agng-sector9 recover-results --root C0

# Inspect runtime truth
agng-sector9 status
```

## Concurrent work

Concurrency comes from the AEN work package: disjoint scopes in the same wave
may be delivered to different roots simultaneously. Sector 9 does not infer
disjointness. If two tasks name the same write/control resource or concurrency
key, the second remains pending.

The `aen` object inside a task envelope is the recipient's execution binding.
The sender separately proves its own dispatch custody. For the six-edge smoke,
each root publishes its current receive binding as `<root>.json`; an origin
passes the directory to `prepare-smoke`, never its own token for both targets.

## Derived status

`status` compiles:

- Redis socket ping;
- three loopback peer/card endpoints;
- exact live Agentastic instance and terminal readback;
- immutable package manifest digest; and
- the newest preferred-transport pointer.

Spool/CAS integrity, stream pending counts, task histories, benchmark receipts,
and duplicate counters remain separate evidence commands in v1; `status` does
not silently infer them.

It never reports AEN triad, custody, or external surface green from local state.

## Event triggers

V1 accepts only bounded events:

- an AEN task becomes READY/RUNNING and an accountable root dispatches it;
- an exact Sector 9 spool entry appears;
- a process launched by the Sector 9 benchmark exits and exposes its own exit
  code/stderr digest;
- exact worktree task/result directories change.

There is no keypress, focused-window, global syscall, or arbitrary filesystem
surveillance.
