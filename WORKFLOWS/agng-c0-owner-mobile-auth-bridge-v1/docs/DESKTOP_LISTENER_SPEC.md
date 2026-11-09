# Desktop listener / gate — TEXT SPEC (no secrets)

This is the **auditable contract** for a future `c0_owner_mobile_bridge` helper.  
This package does **not** ship live credentials or claim a running daemon.

## Purpose

C0 (LEAD) calls the gate when a terminal action needs Owner authorization or text return.  
Helper: write request files → Pushover → poll → parse `ROUTING_GRAMMAR` → return to C0.

## Configuration (env / local secrets — never commit)

| Name | Purpose |
|---|---|
| `AGNG_PUSHOVER_TOKEN` | Pushover application token |
| `AGNG_PUSHOVER_USER` | Pushover user/group key |
| `AGNG_BRIDGE_ROOT` | Default: `<repo>/.agng/state/c0/owner-mobile-bridge` |
| `AGNG_BRIDGE_DEFAULT_TTL_SEC` | Default `900` |
| `AGNG_TAILSCALE_HINT` | Optional display-only IP for messages |

## Directory layout

```text
$AGNG_BRIDGE_ROOT/
  requests/
    <requestId>/
      request.v1.json
      status.v1.txt          # PENDING | APPROVED | DENIED | MODIFIED | EXPIRED | QUARANTINED
      prepop.v1.txt          # optional
      response.v1.txt        # Owner (via Shortcut SSH)
      admit.v1.json          # written by helper after successful parse
      pushover.v1.json       # non-secret metadata only (http status, timestamp)
  archive/
    <requestId>/…          # moved after admit or expiry
```

## `requestId` generation

```text
C0-<UTC compact Z>-<8 lowercase hex>
example: C0-20260814T165312Z-a1b2c3d4
```

Do **not** use TTY alone as the primary key (cross-talk risk). Optionally *record* `tty` inside `request.v1.json` for human display.

## `request.v1.json` required fields

See `schemas/OWNER_MOBILE_REQUEST.schema.md`.

Minimum:

- `schemaVersion`: `1`
- `requestId`
- `openedAtUtc`
- `expiresAtUtc`
- `leadRoot`: `C0`
- `mode`: `BINARY` | `EDIT`
- `effectClass`
- `subjectSummary` (≤ 240 chars, no secrets)
- `subjectSha256` (optional but required for AEN-class)
- `suggestedRoute` (optional: `ROUTE:G0` …)
- `worktreeAbsPath`
- `tty` (optional)
- `peerContext`: `{ "a0Connected": bool, "g0Connected": bool }` (observational)

## Pushover payload rules

POST `https://api.pushover.net/1/messages.json`

| Field | Rule |
|---|---|
| `title` | `AGNG C0 · <effectClass>` |
| `message` | `requestId` + summary + TTL; **no tokens** |
| `url` | `shortcuts://run-shortcut?name=AGNG_C0_OwnerAction&input=text&text=<MODE>%7C%7C<requestId>` |
| `url_title` | `Open AGNG Owner Action` |
| `priority` | `0` default; `1` only for E4-class; never `2` without Owner opt-in |

On HTTP failure: leave status PENDING; C0 may fall back to local terminal prompt.

## Poll loop

1. Sleep 1.0s (or 0.5s).  
2. Read `status.v1.txt` and/or `response.v1.txt`.  
3. If `response.v1.txt` present and parseable per `ROUTING_GRAMMAR.md` → admit.  
4. If `now > expiresAtUtc` → write `EXPIRED`; archive; return failure to C0.  
5. Never busy-spin CPU.

## Admit algorithm

1. Parse response line.  
2. Write `admit.v1.json` with parsed fields + `admittedAtUtc` + hashes of request/response bytes.  
3. Move directory to `archive/`.  
4. Return to caller: `{ status, route, body, requestId, admitSha256 }`.

## Pseudocode (reference only — not executable claim)

```text
function c0_owner_gate(mode, effectClass, summary, sha256?, suggestedRoute?):
  id = new_request_id()
  write request.v1.json + status PENDING + optional prepop
  pushover_send(mode, id, summary)
  loop until timeout:
    if response file ready: return admit(parse(response))
  return EXPIRED
```

## C0 CLI integration points

| Moment | Call |
|---|---|
| Dangerous shell / publish prep | `BINARY` + `LOCAL_DANGEROUS` or `AEN_EXTERNAL_REQUEST` |
| Owner text edit needed | `EDIT` |
| After APPROVED + ROUTE:G0 | Emit PEACH handoff (see INTEGRATION doc) — **separate** from gate return |

## Explicitly out of scope for v1 helper

- Docker-only state without host bind mount (this worktree is native host path)  
- Multi-Owner multi-tenant  
- Cryptographic Owner Ed25519 seals (triad TUI)  
- Auto-unpark of Netlify/Cosmos/Supabase
