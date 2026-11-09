# C0↔G0 MCP wiring (Gate4 HOLD path)

Owner intent: C0 (Codex pane) sole-handles AGNG3z work while G0 does independent tasks. Face towers are looked only. Path-1 stays HOLD. This document does not claim product GREEN, LIVE, or AGNG3z GENERATED.

`gbotar0-bridge` is the Cursor↔Grok file channel. It is not the Relay look socket.

## Lawful servers

| Client | Server | Transport | Identity rule |
| --- | --- | --- | --- |
| C0 Codex | `gbotar0-bridge` | stdio `python -m bridge.stdio` | No secret. No `AEN_ROOT_ID`. |
| C0 Codex | `aen-triad` | stdio via `aen-triad-codex-launch.mjs` | Shared Codex config omits `AEN_ROOT_ID`. Pane/wrapper recovers C0. Do not hardcode C0 or C1/C2 inherit it. |
| A0 Claude | worktree `.mcp.json` `gbotar0-bridge` | stdio, no secret | Project MCP. Do not add C0 identity. |
| G0 Grok Bot | `user-bridge` | HTTP hop already connected | Do not paste the auth header into chat, commits, or provider config. |

Worktree pins: `.mcp.json`, `.cursor/mcp.json`, and `WORKFLOWS/agng-c0-g0-mcp-wiring-v1.0.0/snippets/`.

Mini AEN roots remain `C0` / `A0` / `G0`. `M-*` labels are seats, not `AEN_ROOT_ID` values.

## When Gate4 blocks Face tty-inject

Use the file channel and the AEN ledger. Do not paste into the G0 window.

Allowed: `bridge_status`, `ping_from_cursor`, `read_from_cursor`, `read_cursor_ping`, `aen_status`.

Forbidden: `ping_grok`, `lane_send`, `lane_wave`, `triad_fire`, and any Face tty-inject.

`gbotar0 ping-cursor` is the host file-channel check. `PASTE_POSTED` is not sent.

## Reload

Do not invent panes. Do not run `triad-fire` from this document. `INJECTED ≠ DONE`.

### C0 (Codex pane)

1. Confirm the pane is the C0 Agentastic terminal. Do not set `AEN_ROOT_ID=M-C0`.
2. If `gbotar0-bridge` is missing from the session tool list, restart that Codex session or use `/mcp` so it reloads `gbotar0-bridge` and `aen-triad`.
3. `aen_status` (when the triad server is up) must show `caller_root=C0`. A missing tool is `BRIDGE_UNAVAILABLE`, not a fake attest.
4. For Gate4 HOLD coordination, call `bridge_status` then `ping_from_cursor`. Do not `ping_grok`.
5. Optional owner-only aen-triad process repair: `gbotar0 mcp-pane-reload --lanes C0` (default dry-run). That is not this bridge and is not GREEN.

### A0 (Claude pane)

1. Reload project MCP so `.mcp.json` `gbotar0-bridge` is connected.
2. Keep A0's own `aen-triad` identity on A0. Do not add `AEN_ROOT_ID=C0` to shared worktree MCP.
3. Do not Face-inject C0 or G0.

### G0 (Grok / Grok Bot)

1. Leave `user-bridge` on the existing HTTP hop. Do not paste the bearer.
2. Confirm with `bridge_status` or `gbotar0 ping-cursor`.
3. Continue independent G0 work. C0 does not need a Face paste into this pane to sole-handle AGNG3z.

## Verify (no secrets, no GREEN)

```bash
node --test WORKFLOWS/agng-c0-g0-mcp-wiring-v1.0.0/tests/*.test.mjs
node WORKFLOWS/agng-c0-g0-mcp-wiring-v1.0.0/bin/verify.mjs
```

Expected terminal: `WIRED_NOT_GREEN`. Path-1 remains HOLD.
