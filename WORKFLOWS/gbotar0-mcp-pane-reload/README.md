# gbotar0-mcp-pane-reload

Thin routed entry for the GbotAR0 face command `mcp-pane-reload`.

- **Face:** `gbotar0 mcp-pane-reload [--lanes A0,G0] [--act] [--attest]`
- **Law:** roots only (A0/C0/G0). Discover pane from `LANE_PANES` / registry. Recover relaunch argv from live process or `agent.list` — fail closed. Kill agent child only; never pane zsh; never other panes. Default dry-run. `INJECTED ≠ DONE`. Relay does not attest.
- **Pane key:** `agentastic://{workspace}/{terminal}/{ROOT}` → terminal UUID (second). Workspace UUID ≠ terminal UUID; that mismatch was the PANE_MISMATCH root cause.

See `docs/operations/MCP_PANE_RELOAD.SOP.md` and GbotAR0 `docs/sops/AEN_TRIAD_GREEN.SOP.md`.
