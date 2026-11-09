# `agng_inbox` Symphony Tracker Adapter Profile

This profile maps Inbox Symphony's read-only HTTP projection to the language-
agnostic tracker contract in OpenAI Symphony's `SPEC.md`.

## Provider configuration

```yaml
tracker:
  kind: agng_inbox
  provider:
    endpoint: http://127.0.0.1:8765
    lane: $AGNG_LANE_ID
  active_states: [Ready, In Progress]
  terminal_states: [Done, Failed, Canceled]
```

`endpoint` must be literal loopback. `lane` must be one exact bound
`MINI/<id>` or `AIR/<id>` identity. There is no secret. Mutation tools call the
mode-`0600` Unix socket from the bound Agentastic session and never receive an
AEN, provider, or transport key.

## Adapter reads

- `fetch_issues_by_states(states)`:
  `GET /api/v1/symphony/issues?actor=<lane>`, filter by normalized state while
  preserving response order.
- `fetch_issues_by_ids(ids)`:
  same endpoint, then exact opaque intent-ID selection. A requested malformed
  or missing ID is a refresh error, not silent absence.
- `dispatchable`:
  consume exactly as returned. Do not reconstruct it from message text,
  relations, or labels.

## Normalized issue

The issue ID is the capsule-intent ID. `native_ref` contains only its target
lane, capsule digest, and critical-map node. `blocked_by` is explicit. Labels
are descriptive only. The adapter must never turn a label or model inference
into eligibility.

## Writes and tools

The tracker adapter is read-only. Agent tools may call only:

- observe a visible message;
- claim the exact lane's inbox item;
- return artifact/receipt/remainder for the exact claim;
- ask the existing AEN/root workflow for a gate;
- record a transport disposition when the caller owns that office.

The tools do not expose raw credentials or generic file/shell mutation.

## Compatibility statement

The upstream experimental Elixir reference implementation does not ship this
custom adapter. Register this profile in the chosen Symphony implementation or
use Inbox Symphony's built-in equivalent scheduler projection. Do not select
`tracker.kind: agng_inbox` until the implementation's capability probe lists it.
