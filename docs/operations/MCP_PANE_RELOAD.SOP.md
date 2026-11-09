# SOP — mcp-pane-reload (triad MCP on existing Agentastic pane)

## Face
- `gbotar0 mcp-pane-reload` (default **dry-run**)
- Mutate: `gbotar0 mcp-pane-reload --lanes A0,G0 --act`
- After MCP up, optional ask: `--attest` (types a short two-call `aen_attest` ask; **Relay does not attest**)
- Bridge: `WORKFLOWS/gbotar0-mcp-pane-reload/bin/mcp-pane-reload`

## Hard rules
- Roots only: **A0 / C0 / G0** (refuse `M-*` and children).
- Discover pane from `GbotAR0/state/router/LANE_PANES.json` and/or registry `agentastic_pane` — **never invent panes**.
- Recover relaunch command **only** from live process argv on that pane or Agentastic `agent.list` `last_command`. Shapes: Claude `claude --resume <uuid> --settings <path>`; Codex `codex resume <uuid>`; Grok `grok --continue` (or exact live argv). Missing session/settings → **STOP**.
- Kill **only** the agent process for that pane; wait for its `aen-triad-mcp-workflow` children to die. Never kill pane zsh/login. Never touch other panes. Serial one lane.
- Relaunch via `agent.send` with `also_inbox:false`, `newline:true`.
- Success: process running `aen-triad-mcp-workflow` with `AEN_ROOT_ID=<lane>` **and** `AGENTASTIC_TERMINAL_ID=<pane>` matching LANE_PANES.
- Never set `AEN_ROOT_ID=M-*`. Shared Codex keeps the launch wrapper. Do not restart Agentastic. Do not mint panes. **INJECTED ≠ DONE**.

## C0↔G0 file-channel (not this Face command)

`mcp-pane-reload` restarts `aen-triad-mcp-workflow` on a named root pane. It is not `gbotar0-bridge`.

When Gate4 blocks Face tty-inject, C0 uses the stdio file channel (`gbotar0-bridge` / `ping_from_cursor`) instead of `ping_grok` or pane inject. Reload those servers from `docs/operations/C0_G0_MCP_WIRING.md`. That path does not lift Path-1 and does not claim product GREEN.

## PANE_MISMATCH (workspace UUID ≠ terminal UUID)
Endpoint subjects look like `agentastic://{workspace|instance}/{terminal_id}/{ROOT}`.
`pane_key` must return the **terminal** (second UUID), not the workspace (first). Fail closed if the `agentastic://` form cannot yield a terminal UUID. Registry / LANE_PANES bind on the terminal UUID.

Write-forward CP: `land` STOPs `PANE_UNKNOWN` (does **not** add a next_verb) when the card’s `agentastic://` claim has no terminal UUID. `write-inject --act` STOPs `MCP_NOT_UP` instead of typing WRITE into a dead MCP — the lane cannot file the ER. Repair is `gbotar0 mcp-pane-reload`, not a sixth `next_verb`.

## Quoting
- Claude `--settings` paths under `Application Support` **must** be `shlex.quote`d before `agent.send`. Unquoted spaces leave the pane shell in `dquote>`.
