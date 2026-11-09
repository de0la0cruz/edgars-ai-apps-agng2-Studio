# Steal report — iCloud `cosmos-inbox-protocol` and `agng-inbox-symphony-v1.0.0`

Sources (this host):

- `/Users/edgardelacruz/Library/Mobile Documents/com~apple~CloudDocs/cosmos-inbox-protocol`
- `/Users/edgardelacruz/Library/Mobile Documents/com~apple~CloudDocs/agng-inbox-symphony-v1.0.0`

Stolen into this overlay as **structures**, namespaced `agng.cosmos-il.*`. Not seated as S09. Not a fourth bus. Those originals are not rewritten. Path-1 is not started.

## Steal (ranked)

1. **Ownership axiom + named `accept`.** Process iff owner. Observer door is `request_owner_action` only. Capsule landing (`dev notify`) is not ack.
2. **Unrelated = absence of an edge.** Do not store a synthetic `unrelated` link.
3. **Link taxonomy.** `successor` · `unlocks` · `dependent` · `predicate` · `gate` · `barrier` · `attest` · `correlated`.
4. **Capsule performatives + re-entry.** Processing a capsule executes that performative only; never replay `source_message.effects_on_process`.
5. **Matcher as compiler.** Confidence bands 0.70 / 0.82. Compile `effects_on_process` in gate → predicate → barrier → successor → dependent → movement order. `NO_LINK` wins.
6. **State machine + lease.** `unseen → peeked → processing → capsules_staged → capsules_emitted → acked → sealed` plus `attesting` / `stale` / `waiting`. Lease 120s.
7. **Storm brakes.** Idempotency `sha256(source + link_type + target + performative + effect_index)`. Cooldown 15m. Hop-limit 2 (max 3). Max 8 capsules per process. Fanout > k requires a gate.
8. **History gravity.** Foreign non-frontier body is `ERR_HISTORY_GRAVITY` outside first-contact or a too-new dive. Restricted items stay globally visible as routing metadata; unauthorized body is `ERR_RESTRICTED_BODY` even on the frontier.
9. **Unclaimed quarantine.** Unmatched incoming lives unowned until host/matcher stamps `owner_lane`.
10. **Dual-pane SOP + join key.** `thread_id == beads == Symphony issue == critical-map locus`.
11. **WORKFLOW hooks as adapter hooks.** `after_create` mints incoming; `before_run` peeks; they do not themselves dispatch.

## Steal from Inbox Symphony (ranked)

1. **One-shot delivery permit.** Exact binding + exclusive consume. Overlay analog is a consumption token (`agng.cosmos-il.capsule-permit.v1`), not an AEN SIGN/BROADCAST permit.
2. **Strict JSON.** `JSON.parse` only; reject `__proto__` / `constructor` / `prototype`, duplicate keys, extra keys. No eval. No YAML.
3. **UNKNOWN quarantine.** Ambiguous or unknown effect is sticky `UNKNOWN_QUARANTINED`. It cannot unlock and cannot be retried as success.
4. **Host-local vs Mini↔Air.** This host uses notify / allowlisted `dev send` / `agng-sector9`. Cross-host uses existing Sector 11 only. The overlay does not open SSH and does not invent a journal.
5. **Receipts are not authority.** A transport receipt does not establish AEN authority or semantic success.

## Reject / invert

| iCloud / prior draft | This overlay |
|---|---|
| Opening a linked message is a Symphony poll event | Opening is observe. Only a compiled-ready lane-addressed capsule is dispatchable. |
| Forum as operative social feed | Forum is observability + causal context. Not a social network. |
| `~/.cosmos-inbox/bus.db` as the bus | Overlay the three existing surfaces. No fourth bus. |
| "The application is the rhizome" as sovereignty | Rhizomic *linkage* is effectuated by the app. Authority stays AEN + owner drain. |
| `FORUM_POST` as work | Observe-only performative. |
| Chat / `dev notify` as done | Landing only. Work record = immutable capsules and receipts. |

## Host bind

iCloud names Agentastic as the primary UI. This package binds to **this Mini / AG:NG-2 worktree** and the three surfaces already on disk (Agentastic projections, S15A/S9 spools, S11 inbox/outbox).
