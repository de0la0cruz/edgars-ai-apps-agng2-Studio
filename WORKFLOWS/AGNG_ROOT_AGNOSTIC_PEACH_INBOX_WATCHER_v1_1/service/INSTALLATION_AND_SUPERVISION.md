# Service installation and supervision

The renderer creates a per-user service definition with exact absolute arguments and no shell interpolation. Rendering is not installation. The executing root must verify the rendered digest, copy it into the root's admitted per-user supervisor location, load it, and record the supervisor's actual service identifier and heartbeat in the installation receipt.

On macOS, use a LaunchAgent in the authenticated user's `~/Library/LaunchAgents/` domain. On Linux, use a user unit in `~/.config/systemd/user/`. Do not install a system-wide daemon, do not place credentials in the service definition, and do not run more than one watcher for a root. The watcher's directory lock is the second line of defense, not a substitute for correct service ownership.

The installed process is only the thin watcher. It does not start a model process, invoke a shell, or execute message-supplied commands. The resident authenticated root agent claims ready work separately.

The v1.1 watcher also performs bounded flat-inbox compatibility publication before each canonical drain. Do not install a second bridge daemon. The service must have read/write access to the exact local flat inbox, `incoming/`, state, receipt, quarantine, outbox, and ledger paths. A Terminal process having access does not prove the LaunchAgent has access. Prove service-context access with a no-effect canary and a fresh heartbeat emitted by the supervised PID.

Supervisor activation is permitted only after:

1. package and local config verification;
2. current dual-end handshake/custody proof or a deliberately dormant configuration;
3. the one-shot and restart tests;
4. confirmation that logs are root-local, secret-free, and size-managed by the local operational policy.
5. a sealed no-replay flat-inbox baseline and all peer routes ending in `/incoming`.

Changing the node binary, watcher bytes, config bytes, trust root, root epoch, or handshake fence invalidates the prior installation receipt and requires a successor receipt.

`SUPERVISOR_DEFINITION_RENDERED_NOT_INSTALLED` is not active. Green requires the definition to be installed and loaded in the authenticated user's service domain, the exact expected PID/arguments to be running, restart to succeed, and `heartbeat.watcherStatus=ACTIVE` to be unexpired. If macOS privacy controls deny the service's configured path, relocate the root-local control plane to an admitted user-writable nonprotected path or grant the per-user service the required path access. Do not claim a manually held terminal session as the production supervisor.
