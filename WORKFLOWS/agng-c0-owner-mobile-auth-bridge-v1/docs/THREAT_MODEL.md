# Threat model

## Assets

- Owner attention / approval as E4-class predicate  
- Ability to route publish work to G0  
- Tailscale reachability to desktop  
- Pushover account  
- Agentastic triad continuity (must not be confused with this pipe)

## Trust boundaries

| Zone | Trust |
|---|---|
| iPhone Owner unlock | Human Owner |
| Pushover servers | Third party — message content may be visible to Pushover; **minimize secrets** |
| Tailscale mesh | Encrypted path Owner phone ↔ desktop |
| SSH into macOS | Equivalent to local shell as `edgardelacruz` — **restrict to write under bridge state root** |
| Worktree `.agng/` | Project evidence; treat as sensitive operational data |
| A0/G0/C0 models | Untrusted for inventing APPROVED |

## Threats and mitigations

| Threat | Mitigation |
|---|---|
| Stolen phone approves prod | Phone lock + Pushover priority discipline; E4 still requires separate triad/E-gate evidence for real publish; optional PIN step in Shortcut |
| Pushover body leaks secrets | Never put tokens/keys/RPC passwords in `message`; digests and short subjects only |
| Cross-request overwrite | Unique `requestId` directories; reject writes to non-PENDING requests |
| SSH as full shell | Shortcut scripts use fixed echo/cat paths only; consider dedicated `agng-bridge` user later |
| C0 auto-routes to G0 without Owner | Require explicit `ROUTE:G0` or menu choice; default hold |
| Replay old APPROVED | One-shot request; archive on admit; expiry UTC |
| Cursor or malware forges response file | Optional detached sha256 sidecar written by Shortcut is hard; instead C0 verifies Tailscale peer + mtime + requestId binding + Owner confirmation phrase |
| Infinite poll blocks triad | Hard timeout → EXPIRED; C0 continues other work |
| Confusing APPROVED with broadcast | Constitution axiom 3; scenario docs |

## Explicit non-protections

This bridge does **not**:

- Provide cryptographic Owner signatures (Ed25519) by itself — that remains `aen-triad` owner seal where required.  
- Replace hardware keys for Cosmos signing.  
- Guarantee delivery if Tailscale is offline (fail closed).
