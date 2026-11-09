# G0 bridge ping watcher

Owner-requested C0 implementation, 2026-10-06. Notification infrastructure only;
not an AGNG3z generation backend, admission, G0 impersonation, or permission bypass.
The existing pinned bridge and AEN service are unchanged. Node 24, no new dependencies.

## Connection and actions

Connects to the existing MCP backend at `http://127.0.0.1:8787/bridge/mcp`.
The private bearer stays in memory. The only tool calls are `read_cursor_ping` and
`read_from_cursor`. No arbitrary URL, tool call, shell command, source body logging,
provider call, ledger mutation, or engine start is exposed.

The two shared Grok Bot/Cursor mailboxes are **not authenticated G0-origin messages**.
Every observation says so. Incoming text is data, never execution authority.
G0 is the notification recipient and requested independent verifier; it remains
responsible for checking its own identity, custody, permissions, and current admissions.

```sh
node WORKFLOWS/agng-g0-bridge-watcher-20261006/cli.mjs once
node WORKFLOWS/agng-g0-bridge-watcher-20261006/cli.mjs watch --notify-g0
node WORKFLOWS/agng-g0-bridge-watcher-20261006/cli.mjs status
node --test WORKFLOWS/agng-g0-bridge-watcher-20261006/watcher.test.mjs
```

`once` baselines existing mailboxes without replaying them. `watch` polls every 10s.
`--notify-g0` uses the existing routed `route send G0 ... --act` path after a fresh
canonical pane/workspace/worktree check. It sends only a fixed metadata notice, never
the message body. The receipt distinguishes TTY confirmation from execution.
At most one notice per cycle and one every 30 seconds; each is reserved durably
before invocation. Unknown/spooled/denied delivery stops without retry. Three
consecutive read transport failures stop; no auto-attest or automatic permissions.

State: `.agng/state/c0/s26/g0-bridge-watcher-20261006/`, private to the user.
`STATE.json` is a replaceable cursor. `events/` and `deliveries/` are create-once.
Only SHA-256 identities, byte counts, timestamps, and typed status are retained.
Stop with Ctrl-C or SIGTERM to the watcher PID recorded in `WATCHER.lock`.
No LaunchAgent/autostart is installed. Do not delete a lock without proving its
process is gone. SIGKILL/power-loss leaves a lock intentionally requiring review.

## Honest limits

- The upstream bridge overwrites its mailbox files. Multiple pings between polls
  can be lost upstream; this observer cannot promise all-event or exactly-once delivery.
- Digests identify the bridge's returned projection, **not exact original file bytes**.
- Repeated identical projections produce one event, even after restarting.
- Delivery is at-most-once attempt: a crash after reservation requires reconciliation,
  not blind resend. G0 receipt/result is separate from a TTY notification.
- No always-on process is implied by source/tests. Read STATE time and actual PID.
- No ASTSP/RASe result, M06, runtime selection, product PASS/GREEN/LIVE, or admission
  is granted by this watcher. Path-1/Cosmos/Netlify/P2 RFI remain on HOLD.

## Plan and verification boundary

1. Connect to the existing backend without changing pinned bridge bytes.
2. Baseline, then capture changed projections with a persistent cursor/outbox.
3. Reserve one scoped notice, verify route, send through existing TTY router once.
4. On denial or uncertain delivery stop; reconcile rather than re-execute.
5. Ask G0 to independently check this exact implementation and report findings.

Tests use deterministic fake messages and a fake transport; a separate live read
smoke test is required to establish actual backend connectivity. Tests are not an
independent audit, and the watcher cannot resolve the expired G0 custody itself.
