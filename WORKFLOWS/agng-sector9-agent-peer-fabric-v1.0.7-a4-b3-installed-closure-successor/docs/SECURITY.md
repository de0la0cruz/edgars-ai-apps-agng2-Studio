# Security model

## Trust boundaries

The three Agentastic agents and Sector 9 services run as `edgardelacruz`.
Process-level signatures, Unix-socket permissions, and read-only sealed copies
prevent accidental confusion and expose tampering; they do not withstand a
malicious process with the same UID. AEN custody remains the constitutional
boundary.

## Network and process policy

- Peer HTTP endpoints bind only `127.0.0.1`.
- Redis disables TCP and uses a mode-0700 Unix socket.
- The package never exposes the Agentastic socket.
- The `dev` binary must resolve from an allowlisted absolute path, be a regular
  file, and not be group/world writable.
- Child processes receive a scrubbed environment containing only PATH, HOME,
  USER, LOGNAME, LANG, and required Agentastic selectors. Provider, Supabase,
  Netlify, Pushover, and chain secrets are never forwarded by Sector 9.
- No task field becomes a command. `dev send` receives a fixed directive built
  from strict task/root/digest identifiers.

## Input limits

JSON is rejected for duplicate or prototype-polluting keys. Identifiers,
digests, roots, risk classes, timestamps, routes, and fields are closed enums or
strict patterns. Control and bidirectional characters are forbidden from
display strings. The maximum envelope is 64 KiB and the maximum capsule is 16
MiB. Larger artifacts must be separately admitted files with their own digest.

## Secrets and privacy

Capsules must not contain API keys, access tokens, service-role secrets,
passwords, private keys, mnemonics, `.env` contents, or hidden chain-of-thought.
Source excerpts must be the minimum needed for the task. A best-effort scanner
rejects common secret forms, but scanner success is not proof of absence.

OTel spans contain only identifiers, byte counts, state transitions, latency,
and digests. Prompt text, capsule contents, secrets, and terminal scrollback are
not telemetry fields.

## Loop and cost controls

The runtime never launches a new Agentastic provider session. It sends only to
the three already-live terminals. Each root accepts one outstanding automatic
task, at most 30 automatic task-or-result wake-ups per hour, and at most eight
handoff hops. Each lease contains the same finite number of unique one-shot
invocation permits; the filesystem consumption claim is written before `dev
send`. Duplicate message IDs and idempotency keys resolve to the existing task.

These controls bound notification/provider churn; they do not estimate vendor
cost. A consumed permit remains consumed after timeout because the provider
outcome may be unknown. Any later background-session launcher requires a
separate Owner runtime policy and is not present in v1.

## External effects

An Agentastic `dev send` can wake a cloud-backed Codex, Claude, or Grok session
and is therefore treated as an executing, potentially billable provider
effect—not as a passive notification. It requires an existing exact terminal,
a current bounded runtime lease, and one unused one-shot invocation permit
consumed before the call. The signed result-return wake consumes a separate
permit. Ambiguous process or provider outcomes never restore a permit.

`LOCAL_HIGH` and `EXTERNAL` envelopes can be stored and inspected, but the
worker returns `HELD_FOR_EXISTING_AEN_GATE` and does not inject them into an
agent terminal. Sector 9 contains no Netlify deploy, Supabase mutation, Cosmos
sign/broadcast, billing, account, provider-key adapter, or new-session launcher.
