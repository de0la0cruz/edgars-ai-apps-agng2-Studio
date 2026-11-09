# Router response parser successor

Use `cli.v2.mjs` instead of `cli.mjs` and `watcher.v2.test.mjs` for the 23-test suite.
The first manifest/receipt and source bytes remain unchanged. `MANIFEST.v2.json`
binds the running successor. The only behavior change accepts the router's JSON
envelope followed by its human-readable diagnostic trailer. No permissions changed.

The first G0 card `IR.G0.20261006T213917Z.raw` was seen in the live G0 terminal.
The router itself reported `FOCUS_FAILED_NO_SEND` and SPOOL_ONLY. G0's receipt is
still owed. Do not upgrade router status or resend that card. Automatic future TTY
confirmation is not established while that router focus defect persists; the
watcher will stop on an unconfirmed notification and preserve the event/attempt.

Both MCP read tools succeeded against the real backend. At the successor start,
PID 46483 was observed running, old PID 44613 was stopped cleanly, and cursor heads
were preserved without replay. No launch-on-login service was installed.

This observer is an additional owned Node process. Stop it using its verified PID
before any engine prestart if the engine identity contract requires a quiet host;
do not whitelist unowned processes or relax that contract to accommodate it.

AGNG3z is not generated. M06 and runtime authority remain separate requirements.
