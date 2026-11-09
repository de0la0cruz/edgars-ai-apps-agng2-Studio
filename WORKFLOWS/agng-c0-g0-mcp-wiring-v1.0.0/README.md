# C0↔G0 MCP wiring v1.0.0

Minimal lawful path so the C0 Codex pane can call G0 file-channel tools when Gate4 blocks Face tty-inject. G0 keeps independent work. This package does not start engines, attest, lift Path-1, or claim product GREEN / LIVE / AGNG3z GENERATED.

Terminal: `WIRED_NOT_GREEN`. Path-1: `HOLD`.

## What already exists

- Worktree `.mcp.json` and `.cursor/mcp.json` server `gbotar0-bridge` (`python -m bridge.stdio`, no secret).
- Shared Codex `aen-triad` via `aen-triad-codex-launch.mjs`. That config must omit `AEN_ROOT_ID` so C1/C2 cannot inherit C0.
- Grok Bot plugin `user-bridge` on the local HTTP hop. Do not paste the auth header.
- AEN triad MCP (`WORKFLOWS/aen-triad-mcp-workflow`) for ledger/PEACH between C0, A0, and G0.

`gbotar0-bridge` is not the Relay look socket.

## Gate4 HOLD tools

Use: `bridge_status`, `ping_from_cursor`, `read_from_cursor`, `read_cursor_ping`, `aen_status`.

Do not use: `ping_grok`, `lane_send`, `lane_wave`, `triad_fire`. Those are Face paste or inject.

## Verify

```bash
node --test WORKFLOWS/agng-c0-g0-mcp-wiring-v1.0.0/tests/*.test.mjs
node WORKFLOWS/agng-c0-g0-mcp-wiring-v1.0.0/bin/verify.mjs
```

Reload steps: `docs/operations/C0_G0_MCP_WIRING.md`.
