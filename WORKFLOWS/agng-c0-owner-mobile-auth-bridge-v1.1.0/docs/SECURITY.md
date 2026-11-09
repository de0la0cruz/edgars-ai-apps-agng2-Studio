# Security model

## Protected assets

- integrity of the Owner's mobile predicate;
- exact request and decision bytes;
- C0/A0/G0/A1 identity and scope distinctions;
- gateway decision private key;
- root-owned executable and trust record;
- private tailnet/OpenSSH path and pinned Mac host identity;
- Pushover credentials and bridge-only SSH private key;
- separation from AEN Owner, provider, deployment, database, and chain credentials.

## Trust boundaries and controls

### C0 versus gateway

Different Unix principals and opposing spool permissions replace the prior same-user design. Root stage must prove both negative writes, not merely inspect mode bits. C0 is a read-only member of the gateway group solely so it can verify decisions; this must not grant decision-spool creation or key access.

### Gateway versus root

`_agngmobile` executes root-owned, digest-bound Node/source through a root-owned forced command. It cannot modify those bytes or `/etc` trust. Its home and signing key are gateway-only. It is non-root and receives no sudo capability.

### Network boundary

- connect only to the Owner-confirmed Mac Tailscale address;
- restrict the tailnet policy to the Owner iPhone identity/address and Mac TCP/22 target;
- use macOS OpenSSH, not Tailscale SSH interception;
- pin the exact Mac OpenSSH host-key fingerprint in the Shortcut/client;
- restrict the bridge public key with `restrict`, exact `from=`, and exact forced command;
- disable password use for this key and do not embed a password in Shortcuts;
- reject a public-IP fallback.

Remote Login should expose only the dedicated gateway account for this purpose; Full Disk Access is not required by this bridge. Any broader host SSH policy is an Owner-controlled prerequisite and must be audited separately.

### Message boundary

Pushover receives request ID, optional push-safe short summary, TTL, suggested route, and the Shortcut deep link only. The HTTPS form necessarily carries the Pushover application token and user key to Pushover. In this implementation those credentials are read from `AGNG_PUSHOVER_TOKEN` and `AGNG_PUSHOVER_USER` in the C0 notifier process environment, so they are visible to that process and potentially to privileged host inspection, debuggers, or crash capture. They are not placed in the notification title/message/deep link, worktree, receipt, Shortcut, `_agngmobile` environment, or agent prompt. Pushover service acceptance does not prove device or human receipt.

The Shortcut first calls `inspect`, shows server-returned values, and submits a schema-bound response envelope. The server, not the phone, decides expiry and policy legality.

### Decision boundary

The signature is Ed25519 over canonical payload bytes. The trust record pins the public key. C0 rejects bad ownership, bad mode, bad ready digest, bad signature, bad request binding, bad policy binding, expired response, divergent replay, secret-like content, disallowed routes, and authority flags that claim more than a mobile predicate.

## Required proof matrix

| Probe | Expected result |
|---|---|
| C0 creates request-spool probe | success |
| gateway reads request-spool probe | success |
| gateway writes request spool | failure |
| gateway creates decision-spool probe | success |
| C0 reads decision-spool probe | success |
| C0 writes decision spool | failure |
| restricted key runs `inspect` | forced-command JSON only |
| restricted key asks for shell/unknown verb | failure |
| connection from unapproved tailnet source | failure |
| wrong Mac host key | client abort |
| expired/divergent/secret-like submission | expired, rejected, or quarantined |

Positive probes without corresponding negative probes are insufficient for the final trust seal.

## Residual risks

A compromised unlocked iPhone or bridge SSH private key can submit a mobile predicate during a request's TTL. A compromised `_agngmobile` account can sign a predicate but cannot rewrite C0 requests or root-owned code. A compromised C0 account can create requests but cannot forge gateway decisions. macOS root compromise defeats host integrity. Pushover or tailnet outages cause fail-closed unavailability. None of these credentials should have provider, AEN Owner, Cosmos, Netlify, or Supabase authority.

## Secret response

Never print, log, archive, or broadcast Pushover tokens, SSH private keys, decision private keys, Supabase secrets, model-provider keys, Cosmos keys, passwords, recovery phrases, or `.env` values. Do not pass the Pushover environment through `sudo`, SSH, the forced gateway, test output, or Agentastic. On suspected key compromise: stop admission, revoke the affected key, quarantine pending requests, and perform a new root/Owner ceremony that issues a successor trust record while preserving prior receipts. There is no timed, background, unattended, or automatic trust/key rotation.
