# Service installation and supervision

The renderer creates a per-user service definition with exact absolute arguments and no shell interpolation. Rendering is not installation. The executing root must verify the rendered digest, copy it into the root's admitted per-user supervisor location, load it, and record the supervisor's actual service identifier and heartbeat in the installation receipt.

On macOS, use a LaunchAgent in the authenticated user's `~/Library/LaunchAgents/` domain. On Linux, use a user unit in `~/.config/systemd/user/`. Do not install a system-wide daemon, do not place credentials in the service definition, and do not run more than one watcher for a root. The watcher's directory lock is the second line of defense, not a substitute for correct service ownership.

The installed process is only the thin watcher. It does not start a model process, invoke a shell, or execute message-supplied commands. The resident authenticated root agent claims ready work separately.

Supervisor activation is permitted only after:

1. package and local config verification;
2. current dual-end handshake/custody proof or a deliberately dormant configuration;
3. the one-shot and restart tests;
4. confirmation that logs are root-local, secret-free, and size-managed by the local operational policy.

Changing the node binary, watcher bytes, config bytes, trust root, root epoch, or handshake fence invalidates the prior installation receipt and requires a successor receipt.
