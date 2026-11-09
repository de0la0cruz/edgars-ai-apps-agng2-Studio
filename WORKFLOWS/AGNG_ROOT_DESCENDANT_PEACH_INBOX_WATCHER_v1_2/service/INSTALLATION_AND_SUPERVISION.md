# Installation and supervision

Render and install exactly one service per concrete endpoint config. The service name includes the endpoint ID, so `A0` and `A1` are separate processes, locks, cursors, and heartbeats even when they share an accountable root.

```sh
node bin/render-supervisor.mjs \
  --config /absolute/path/PEACH_WATCHER_ENDPOINT_CONFIG.json \
  --node /absolute/path/to/node \
  --watcher /absolute/path/to/bin/peach-watcher.mjs \
  --platform darwin \
  --output-directory /absolute/output
```

Use `linux` for a systemd user unit. Loading the generated definition is an explicit local installation step. Verify from the service context—not only an interactive terminal—that the package, config, accountable-root proof, child registry/receipt when applicable, peer receipts, inbox, state, and ledger paths are readable/writable as intended.

The watcher is active only while both the root proof and child delegation gate (if any) are current. It falls dormant after expiry/fence mismatch; a supervisor restart must not bypass that gate. A root watcher must never be pointed at a child’s inbox, and no global unit may drain multiple endpoints.

Recommended idle polling is 15 seconds with exponential backoff to 120 seconds, or an OS filesystem event source with the same ready-last/stability rules. Busy loops and recursive full-inbox parsing are forbidden.
