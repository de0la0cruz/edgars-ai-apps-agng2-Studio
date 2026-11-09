# AGNG C0 Owner Mobile Auth Bridge 1.1.0

Host-bound, fail-closed mobile decision relay for the AEN C0 lead on `Edgars-Air`. This package is a **candidate**, not an installation receipt and not an authority grant.

## What it does

1. C0 opens a request from a freshly generated AEN operation-context projection that is explicitly marked `CLAIMED_NOT_ESTABLISHED_REQUIRES_AEN_MCP_READBACK`; the package validates its shape and digest references but does not establish C0 authority.
2. The request is committed to a C0-owned request spool.
3. Pushover carries only a compact notification and Shortcut deep link to the Owner's iPhone.
4. The Shortcut uses ordinary macOS OpenSSH over the private Tailscale network as `_agngmobile`.
5. A root-owned forced command accepts only `inspect <requestId>` and `submit <requestId> <base64url-envelope>`.
6. The gateway validates policy, commits one no-clobber decision, and signs its canonical payload with a gateway-only Ed25519 key.
7. C0 verifies file ownership, modes, ready digest, request binding, policy binding, root-pinned public key, and signature before recording an admission and optional referential handoff.

It does **not** execute the requested work.

## Custody planes

| Plane | Principal | May write | Must not write |
|---|---|---|---|
| Request producer | `edgardelacruz` / C0 | request spool, C0 archive/outbox | decision spool, gateway key, root trust |
| Mobile gateway | `_agngmobile` | decision spool | request spool, AEN ledger, C0 archive |
| Host trust | macOS `root` | installed source/runtime, spool topology, `/etc` trust | application decisions or AEN approvals |
| AEN authority | authenticated triad roots and Owner | only admitted MCP/AEN transitions | authority inferred from mobile transport |

The split prevents C0 from manufacturing the decision it later verifies and prevents the remote gateway from rewriting the request it answers.

## Canonical paths

- worktree: `/Users/edgardelacruz/Desktop/Codex/2026-07-13/openai-codex-execution-prompt-ag-ng-2`
- worktree state: `.agng/state/c0/owner-mobile-bridge`
- installed source: `/usr/local/libexec/agng-owner-mobile-auth-bridge-v1.1.0`
- root trust: `/etc/agng-owner-mobile-bridge/host-trust.v1.json`
- request spool: `/var/db/agng-owner-mobile-bridge/requests`
- decision spool: `/var/db/agng-owner-mobile-bridge/decisions`
- gateway home/secrets: `/var/db/agng-owner-mobile-bridge/{home,secrets}`
- Owner checklist after probes: `.agng/state/c0/owner-mobile-bridge/owner/OWNER_SIGNOFF.json`

The package does not trust the candidate address `100.85.12.105`. The Owner must establish the current Mac and iPhone tailnet identities, Mac OpenSSH host-key fingerprint, tailnet TCP/22 evidence, and restricted-key probe evidence before root trust is sealed.

## Integrity check

From the candidate directory, use the existing local runtime only:

```sh
node --version
npm --version
npm test
npm run verify
```

Do not install dependencies to force a pass. `MANIFEST.sha256` must match the exact candidate file set. After any authorized package edit, regenerate and independently verify the manifest before treating the bytes as a new candidate.

The closed operational JSON shapes, their exact source writers/readers, and synthetic fixtures are cataloged in [RECORD_SCHEMAS.md](docs/RECORD_SCHEMAS.md). A schema-valid fixture is not digest-valid, signature-valid, root-sealed, or authoritative evidence.

## Installation is a multi-principal ceremony

Installation is intentionally not one agent command. Read [INSTALL_MACOS.md](docs/INSTALL_MACOS.md). In summary:

1. C0, A0, and G0 audit the same digest; no mutation is authorized.
2. the Owner separately authorizes a precise administrative bootstrap;
3. a human administrator creates `_agngmobile` and the sharing group, then runs the separately root-owned, digest-pinned Stage-0 shell bootstrap—never candidate JavaScript as root;
4. Stage 0 verifies/copies the package and reviewed Node before invoking the installed root stage, which creates split spools and a gateway decision key, proves opposing write denials, and stops at `ROOT_GATEWAY_STAGED_NOT_TRUSTED`;
5. the Owner installs a restricted bridge-only public key and proves ordinary OpenSSH over the intended tailnet path;
6. root seals `host-trust.v1.json` against the package, runtime, policy, public keys, users, spools, network identities, and evidence digests;
7. C0 runs the local installer with the separately stored Owner checklist;
8. the Owner builds the Shortcut and runs non-effect smoke tests.

No agent receives administrator credentials, unrestricted SSH, passwordless sudo, or the gateway signing key. The current notifier implementation reads `AGNG_PUSHOVER_TOKEN` and `AGNG_PUSHOVER_USER` from the C0 notifier process environment. Those values must be injected out of git by the Owner/operator and are therefore visible to that process and host-level process/debug/crash surfaces; they must never be exposed to `_agngmobile`, the Shortcut, a push body, a receipt, or an agent prompt.

## Runtime commands

The C0 side, after final root trust and local install, exposes:

```text
doctor [--context fresh-c0-context.json]
open --spec request.json --context fresh-c0-context.json [--ttl 900] [--no-push]
wait <requestId> [--timeout seconds]
status <requestId>
admit <requestId> --context fresh-c0-context.json [--no-agentastic]
```

`status` is an operator-facing projection, not an authority or effect receipt. `status.v1.txt` begins as `PENDING_NONAUTHORITATIVE` and is not a signed source of truth. Establish a decision only from the root-pinned signed decision plus matching `.ready`, and establish work/effects only from their separate current custody, admission, and independent readback evidence.

The forced SSH side exposes only the protocol grammar:

```text
inspect <requestId>
submit <requestId> <strict-base64url-response-envelope>
```

It does not expose a shell.

## Authority flags

Every gateway decision and downstream handoff preserves:

```text
phonePredicateOnly=true
e4Established=false
custodyTransferred=false
externalEffectAuthorized=false
semanticOutcomeEstablished=false
```

For an AEN external action, the real approval remains an independently opened AEN request and the interactive, untagged Owner TTY command `aenmesh owner approve <req_id> --confirm <req_id>`, followed by the exact surface gates and independent readback.

`OTHER` is zero-effect and may classify or request an A0 audit only. It cannot stand in for a provider-generation, filesystem-mutation, deploy, database-control, signing, or broadcast class. Live provider generation remains parked and has no effect class in this package. Trust/key replacement is never scheduled or automatic; it requires bridge closure and a new Owner-reviewed, root-sealed successor.

Start with [AGENTS_READ_FIRST.md](AGENTS_READ_FIRST.md). Give the same [Owner audit/install prompt](prompts/OWNER_IDENTICAL_AUDIT_INSTALL_PROMPT.md) to C0, A0, and G0, then append only that office's supplement.

The exact relationship to the earlier immutable v1/compressed design, including every security-hardening successor delta, is recorded in [PROVENANCE.md](docs/PROVENANCE.md).
