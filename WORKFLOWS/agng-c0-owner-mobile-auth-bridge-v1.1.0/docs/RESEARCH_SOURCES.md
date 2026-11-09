# Official sources and interpretation record

Checked for this candidate on 2026-08-14. These sources explain platform mechanics; the package constitution remains stricter where needed. No third-party blog is normative.

## Apple

- [Allow a remote computer to access your Mac](https://support.apple.com/guide/mac-help/allow-a-remote-computer-to-access-your-mac-mchlp1066/mac) — macOS Remote Login/OpenSSH administration.
- [Run a shortcut from a URL scheme](https://support.apple.com/guide/shortcuts/run-a-shortcut-from-a-url-scheme-apd624386f42/ios) — `shortcuts://run-shortcut` behavior.
- [Shortcuts User Guide](https://support.apple.com/guide/shortcuts/welcome/ios) — current action, input, JSON, and automation guidance; verify the installed OS's `Run Script over SSH` action in-device because action availability is version-specific.
- [Secure features in the Shortcuts app](https://support.apple.com/guide/security/secec043bdae/web) — Shortcut storage, sharing, and malicious-shortcut protections.

## OpenSSH

- [OpenBSD `sshd(8)`](https://man.openbsd.org/sshd) — server execution and `SSH_ORIGINAL_COMMAND`.
- [OpenBSD `authorized_keys(5)`](https://man.openbsd.org/sshd#AUTHORIZED_KEYS_FILE_FORMAT) — `restrict`, `from=`, and forced-command key options.
- [OpenBSD `ssh-keygen(1)`](https://man.openbsd.org/ssh-keygen) — Ed25519 keys and host-key fingerprints.

The design requires a restricted key and forced command, but also validates the command grammar in application code. Key options alone do not validate request semantics.

## Tailscale

- [Install Tailscale](https://tailscale.com/docs/install) — private tailnet addressing and current client variants.
- [Tailscale SSH](https://tailscale.com/docs/features/tailscale-ssh) — a distinct SSH interception/server feature that this package intentionally does not use; its macOS server component requires the open-source `tailscale` + `tailscaled` variant.
- [Access-control grants](https://tailscale.com/docs/reference/syntax/grants) — least-privilege protocol/port connectivity controls.
- [Install Tailscale on iOS](https://tailscale.com/docs/install/ios) — iPhone tailnet participation.

## Pushover

- [Pushover Message API](https://pushover.net/api) — HTTPS message submission, limits, priority, and response semantics.

An API success is treated only as service acceptance, not device delivery or Owner approval.

## Node.js

- [Crypto API](https://nodejs.org/api/crypto.html) — Ed25519 key creation, signing, and verification.
- [File system API](https://nodejs.org/api/fs.html) — exclusive creation, permissions, fsync-related primitives, and filesystem caveats.
- [Process API](https://nodejs.org/api/process.html) — executable path, effective UID, environment, and umask.

## MCP and provider boundaries

- [Model Context Protocol specification](https://modelcontextprotocol.io/specification/latest) — protocol lifecycle, tools, resources, and transport boundaries.
- [Supabase MCP server](https://supabase.com/docs/guides/ai-tools/mcp) — Supabase MCP project scoping, read-only mode, feature groups, manual tool approval, and the explicit recommendation not to connect it to production data.
- [Supabase Data API grant breaking change](https://supabase.com/changelog/45329-breaking-change-tables-not-exposed-to-data-and-graphql-api-automatically) — explicit SQL grants and RLS are separate controls; new table exposure defaults are changing during 2026.
- [Netlify deploys overview](https://docs.netlify.com/deploy/deploy-overview/) — deploy workflows and deploy identity.
- [Netlify deploy previews](https://docs.netlify.com/deploy/deploy-types/deploy-previews/) — preview versus production distinction.

MCP tool availability is not root attestation or effect authority. Supabase and Netlify documentation does not override the local E-gate/Owner one-shot law.

## Local primary sources

The source of truth for candidate behavior is the verified package itself: `config/*.json`, JSON Schemas, `src/*.mjs`, root-stage and forced-command scripts, tests, manifest, and the active installed AEN MCP server/source read during adoption audit. Host facts must be read back at ceremony time rather than copied from this document.
