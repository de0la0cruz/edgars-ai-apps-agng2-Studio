# Primary research sources

The package’s platform choices were checked against primary documentation current at packaging time.

## Apple and OpenSSH

- Apple Remote Login: <https://support.apple.com/guide/mac-help/allow-a-remote-computer-to-access-your-mac-mchlp1066/mac>
- Apple Shortcuts URL scheme: <https://support.apple.com/guide/shortcuts/open-create-and-run-a-shortcut-apd624386f42/ios>
- OpenSSH `sshd` authorized-key restrictions: <https://man.openbsd.org/sshd.8>
- OpenSSH server configuration: <https://man.openbsd.org/sshd_config>

Remote Login provides SSH/SFTP and can restrict users. The package closes SFTP/general shell through the dedicated forced-command policy rather than relying on Remote Login’s user list alone.

## Tailscale

- Tailscale SSH platform support: <https://tailscale.com/docs/features/tailscale-ssh>
- Tailnet grants syntax: <https://tailscale.com/docs/reference/syntax/grants>

Normal macOS Standalone/App Store clients do not provide the Tailscale SSH server component; this package therefore uses macOS OpenSSH over a Tailscale IP and proves Tailscale SSH interception disabled.

## Pushover

- Message API: <https://pushover.net/api>

The implementation respects supplementary URLs, payload limits, TTL display behavior, explicit status/body semantics, 429, and bounded concurrent connections. A 2xx response that is not an exact documented success is delivery-unknown.

## Netlify

- Netlify CLI deploy: <https://docs.netlify.com/api-and-cli-guides/cli-guides/get-started-with-cli/>
- Atomic deploy model: <https://docs.netlify.com/deploy/create-deploys/>

Draft/preview deployment and production deployment are different effects; production requires its own class and permit.

## Supabase

- Supabase MCP security guidance: <https://supabase.com/docs/guides/getting-started/mcp>
- Database backups and restore: <https://supabase.com/docs/guides/platform/backups>

Hosted MCP is treated as development-only; production mutation goes through an exact registered adapter, separate grants/RLS evidence, Owner mobile permit, and readback.

## Cosmos SDK

- Transaction lifecycle and broadcast modes: <https://docs.cosmos.network/main/learn/advanced/transactions>
- Cosmos SDK CLI transaction commands: <https://docs.cosmos.network/main/user/run-node/txs>

Signing, broadcasting, CheckTx acceptance, inclusion, application-state readback, and recovery are distinct terminals.

## Local source evidence

The implementation was also checked against the supplied `aen-triad-mcp-workflow` v1 scheduler/service/migration source. Host agents must resolve and hash the actual installed source through authenticated configuration; a sibling source copy is not automatically canonical.
