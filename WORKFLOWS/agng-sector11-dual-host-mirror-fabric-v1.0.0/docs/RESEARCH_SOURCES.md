# Primary-source research calibration

- A2A Protocol 1.0 specification and release notes: application-level agent
  discovery/task interoperability, signed Agent Cards, and multiple bindings;
  not CPU pooling or AEN authority. <https://a2a-protocol.org/dev/specification/>
  and <https://a2a-protocol.org/latest/whats-new-v1/>
- Apple IP over Thunderbolt: supported direct Mac-to-Mac network interface.
  <https://support.apple.com/en-gb/guide/mac-help/mchld53dd2f5/mac>
- Apple Remote Login: macOS OpenSSH service and user scoping.
  <https://support.apple.com/en-nz/guide/mac-help/mchlp1066/mac>
- Apple `launchd` jobs: user agents and keep-alive service lifecycle.
  <https://developer.apple.com/library/archive/documentation/MacOSX/Conceptual/BPSystemStartup/Chapters/CreatingLaunchdJobs.html>
- OpenSSH `sshd_config`: `ForceCommand`, `DisableForwarding`, `PermitTTY`, and
  related server controls. <https://man.openbsd.org/sshd_config>
- Tailscale connection types and grants: direct-versus-relayed verification and
  deny-by-default least-privilege connectivity.
  <https://tailscale.com/docs/reference/connection-types> and
  <https://tailscale.com/docs/features/access-control/grants>
- Git FAQ, push, and bundle: do not cloud-sync a live repository/worktree; move
  Git objects and refs through Git protocols or bundles.
  <https://git-scm.com/docs/gitfaq>, <https://git-scm.com/docs/git-push>, and
  <https://git-scm.com/docs/git-bundle>
- Redis Streams: consumer groups, pending entries, acknowledgment, and reclaim.
  Useful host-locally, but not an authority plane and not exposed across hosts.
  <https://redis.io/docs/latest/develop/data-types/streams/>
- Codex `AGENTS.md`: instruction discovery and per-run loading behavior.
  <https://learn.chatgpt.com/docs/agent-configuration/agents-md>

The package intentionally rejects unsupported claims in the supplied research:
separate vendor CLIs cannot mount one another's raw KV cache; macOS cannot merge
two machines' ordinary process cores into one address space; DTrace/SIP changes
are unnecessary; a shared writable folder is not a safe distributed scheduler;
and transport telemetry cannot replace custody or approval.
