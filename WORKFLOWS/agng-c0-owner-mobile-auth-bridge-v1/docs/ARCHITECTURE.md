# Architecture

## End-to-end flow

```text
[Agentastic panes]
   A0 (Claude)     G0 (Grok)     C0 (Codex) ← LEAD NOTIFIER
        │              │              │
        │              │         needs Owner predicate
        │              │              ▼
        │              │    [.agng/state/c0/owner-mobile-bridge]
        │              │         create requestId + PENDING
        │              │              │
        │              │         HTTPS POST (Pushover API)
        │              │              ▼
        │              │         [Pushover → APNs]
        │              │              ▼
        │              │         [iPhone notification]
        │              │              │ tap URL
        │              │              ▼
        │              │         [Shortcut: AGNG_C0_OwnerAction]
        │              │         Approve / Deny / Edit / Route text
        │              │              │
        │              │         SSH over Tailscale → Edgars-Air
        │              │              ▼
        │              │    write response.v1.txt for requestId
        │              │              │
        │              └──────────────┼── C0 polls, admits response
        │                             │
        ▼                             ▼
   if ROUTE:A0                   if ROUTE:G0
   audit / verify                AEN publish / provider ops
```

## Why C0 is lead

- C0 lane = source / bridge / application integration and is already the natural place to pause before G0 publishes.  
- One notifier avoids triple-push storms from A0/G0.  
- Owner talks to one pipe; routing language fans work to peers.

## State layout (worktree-local)

```text
.agng/state/c0/owner-mobile-bridge/
  config.local.md                 # Owner-filled bindings; gitignored recommended
  listener.pid                    # optional
  requests/
    <requestId>/
      request.v1.json             # structured request (see schemas/)
      prepop.v1.txt               # text shown/edited on phone
      status.v1.txt               # PENDING | APPROVED | DENIED | MODIFIED | EXPIRED | QUARANTINED
      response.v1.txt             # STATUS||ROUTE||BODY
      admit.v1.json               # C0 admission after parse
      pushover.v1.json            # non-secret delivery metadata only
  archive/
    <requestId>/...
```

> Implementation note: this TEXT package specifies paths. Create-once install is Wave 2+. Prefer per-`requestId` files over a home-directory global `auth_status.txt`.

## Session isolation

Do **not** key solely on `/dev/ttys*`. Agentastic panes can change TTYs on reopen.

Primary key: **`requestId`** =  
`C0-<UTC>-<8 hex>`  
Example: `C0-20260814T165300Z-a1b2c3d4`

Secondary correlation (optional in payload):  
`agentasticTerminalId` (e.g. C0 pane id) + `worktreeRoot`.

## Pushover deep link

```text
shortcuts://run-shortcut?name=AGNG_C0_OwnerAction&input=text&text=<MODE>%7C%7C<requestId>
```

Where `<MODE>` ∈ `BINARY` | `EDIT` | `ROUTE`.

URL-encode `||` as `%7C%7C` when required.

## Desktop listener responsibilities (C0-owned process)

1. Accept `open_request` from C0 CLI / small helper invoked by C0.  
2. Write PENDING files.  
3. POST Pushover (tokens from env, never argv logged).  
4. Poll `response.v1.txt` until terminal status or timeout.  
5. Print result to C0 terminal stdout / write receipt.  
6. On `ROUTE:*`, print the exact peer handoff PEACH path C0 must publish.

## Bidirectional “effectful” meaning

| Direction | Effect |
|---|---|
| Desktop → iPhone | Creates an Owner attention obligation + deep-link capability |
| iPhone → Desktop | Mutates only the named request’s state files over Tailscale SSH |
| Desktop → A0/G0 | Only after APPROVED + explicit route: PEACH/MCP referential work item |

No direction may silently unpark Cosmos/Netlify/Supabase.
