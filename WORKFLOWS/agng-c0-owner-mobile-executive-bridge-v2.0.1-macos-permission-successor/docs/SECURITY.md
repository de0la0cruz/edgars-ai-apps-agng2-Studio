# Security model

## Threat boundary

All ordinary agents share the `edgardelacruz` OS principal. Therefore environment variables, worktree files, and C0-labelled JSON do not authenticate an Owner. The production mobile decision boundary is instead:

- dedicated non-admin `_agngmobile` principal;
- one bridge-only Ed25519 SSH key restricted by source Tailscale IP;
- root-configured `sshd` Match User policy;
- root-owned forced launcher, Node runtime, package, policy, and registry;
- gateway-only Ed25519 decision key;
- split request/decision spools;
- signed exact request snapshot and response;
- Owner-signed standing delegation in AEN.

This assumes ordinary agent processes lack passwordless/noninteractive root. If that assumption fails, the boundary collapses and must remain parked.

## SSH posture

Use ordinary macOS Remote Login/OpenSSH over Tailscale. Do not claim Tailscale SSH server support unless the installed Mac client is the open-source `tailscale`/`tailscaled` variant and that different design is separately audited.

The `_agngmobile` effective policy must require only public-key authentication, the exact root-owned `AuthorizedKeysFile`, exact `ForceCommand`, no password/keyboard-interactive/empty-password/hostbased/GSSAPI/Kerberos authentication, no PTY, no user rc/environment, no agent/TCP/streamlocal/X11 forwarding, no listen/open forwarding, no tunnel, no alternate authorized-keys command, no certificate/principals bypass, one session, and only `_agngmobile` in the allowed user set. The reviewed template is `config/sshd-match-user.v2.conf`; the final sealer validates effective `sshd -T -C` output, not the presence of the template.

The key line additionally uses `restrict`, exact `from=` Tailscale IP, and exact root-owned launcher. The Shortcut pins the Mac host-key fingerprint. Request IDs are public correlation labels, not capabilities.

## Phone UI integrity

Before displaying Approve, the Shortcut calls `inspect` through the forced gateway and displays:

- effect class and exact target;
- subject, target-scope, gate-bundle, and execution-plan digests;
- AEN request ID;
- environment and operation;
- expiry;
- warning that Approve will execute automatically and may create a public, financial, provider, database, or chain effect.

The Shortcut never runs arbitrary shell, never sends body text as a command, and never invokes Netlify, Supabase, Cosmos, model providers, or AEN owner CLI itself.

## Decision integrity

Submission is strict canonical JSON encoded as unpadded base64url and bound to request ID, request digest, 128-bit nonce, and server deadline. The gateway validates policy before signing. Decision publication uses a no-clobber claim and `.ready` digest. Divergent replay is rejected.

## Execution safety

- External requests route only to G0.
- A1 is structurally excluded.
- Exact task/custody is reread from AEN at execution time.
- The broker is a bounded service actor accountable to the exact G0 task; its macOS process UID is not treated as a root identity or custody token.
- Root-owned effect registry constrains every command.
- Shell evaluation is forbidden.
- Only named environment keys cross into the adapter.
- Output is capped and stored by digest; secret-like readback is rejected.
- One request and idempotency key can create only one permit.
- Unknown effects are quarantined and never retried.

## Secrets

No secret belongs in the package, request, Pushover body, decision, AEN event, receipt, test fixture, or handoff. Pushover credentials are currently supplied to the bounded notifier process environment; that process can read them, so this is not a secret-isolation boundary. Provider adapters should use Keychain/HSM or a separately scoped controller and return only non-secret receipts.

## Remaining host facts

The package cannot establish the Mac’s actual account posture, Tailscale identities, tailnet grant, SSH host key, Remote Login policy, effect adapter binaries, AEN source path, credentials, or provider targets from this environment. The Owner/root ceremony must prove those facts. Any missing fact is a blocking prerequisite, not a value to infer.
