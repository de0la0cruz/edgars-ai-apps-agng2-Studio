# AGNG C0 Owner Mobile Executive Bridge v2.0.1

This is the two-way successor to `agng-c0-owner-mobile-auth-bridge-v1.1.0`. The predecessor remains immutable and non-executing. This package changes the constitutional effect of an authenticated iPhone approval:

> After one explicit desktop/root ratification of the bounded mobile delegation, `APPROVED` on the iPhone establishes E4 for one exact AEN external request, consumes one one-shot effect permit, and causes the root-sealed broker to dispatch that exact registered plan automatically. No second desktop approval is required for that effect.

The package is a candidate until the host ceremony finishes. Copying, reading, testing, or verifying it does not activate anything.

## macOS permission successor

This create-once successor keeps the request spool and each committed request directory at exact mode `0750`, exact `c0Uid:gatewayGid` ownership, and no macOS ACL. On the admitted macOS/APFS host, children inherit the parent group without a setgid bit. Every group/world-write rejection, symlink check, `O_NOFOLLOW` open, before/after identity check, TOCTOU guard, shared-file `0640` rule, C0-only `0600` rule, and link-count check remains unchanged. See `docs/MACOS_PERMISSION_SUCCESSOR.md` for the bound facticity and supersession record.

## Exact host binding

- Worktree: `/Users/edgardelacruz/Desktop/Codex/2026-07-13/openai-codex-execution-prompt-ag-ng-2`
- Triad roots: C0, A0, G0
- C0: `1BAB5740-A4A2-41E8-B91D-2C60BADD55CC`
- A0: `60C5A837-E8D5-4414-B7EA-E85721EF841D`
- G0: `D94C140A-FE85-4DB5-BDE0-BDD41115AC12`
- A1: `612102C2-CF69-4FF1-9047-79B3168E6129`, non-root UI pen only
- Epoch expectation: `epoch_local_20260813_9cb592af`, fence `1`; every use must reread current state
- Mobile SSH principal: `_agngmobile`
- Transport: ordinary macOS OpenSSH over a confirmed Tailscale path, not assumed Tailscale SSH

## Authority model

There are three distinct layers:

1. The Owner performs a once-only desktop/root ceremony. It seals the phone key, gateway decision key, policy, effect registry, host identity, and source/runtime digests, then signs an AEN `OWNER_MOBILE_EXECUTIVE_DELEGATION` with the existing Owner Ed25519 key.
2. Each C0 request binds one existing `aen_request_external_action` request, one subject digest, one target/scope digest, one gate bundle, one G0 task and exact custody resource, one idempotency key, and one root-sealed execution/readback plan.
3. An authenticated phone `APPROVED` is a delegated Owner signature over those exact bytes. The broker atomically establishes E4 for that request, claims the one-shot permit, executes with `shell:false`, and closes from independent readback.

Ambient external authority remains false. The delegation is bounded authority, not custody transfer and not an unlimited signer/deployer credential.

## Mandatory separations

- AEN sign and AEN broadcast are separate request IDs and permits.
- Netlify preview and production deploy are separate request IDs and permits.
- Provider generation only seals a candidate; candidate admission is separate.
- Supabase staging and production targets are separately bound.
- A1 never receives an external request, permit, secret, or effect plan.
- MCP creates requests and evidence only. The separately installed broker executes.

## Execution ladder

```text
AEN external request PENDING
  -> E1/E2/E3/E5/E6/E7 exact evidence GREEN
  -> exact G0 RUNNING task + accepted EXECUTE/CONTROL custody
  -> Pushover notification
  -> Owner opens supplementary Shortcut link
  -> forced OpenSSH gateway inspects exact request bytes
  -> iPhone APPROVED
  -> signed delegated decision (E4 exact request GREEN)
  -> automatic broker CAS claim
  -> fixed registered argv dispatch
  -> exact readback
  -> COMMITTED | KNOWN_NONCOMMIT | UNKNOWN_QUARANTINED
```

Timeout, silence, transport failure, lease expiry, or process exit never proves noncommit. An unknown effect is consumed and quarantined; it is never automatically retried.

## Package entry points

- [AGENTS_READ_FIRST.md](AGENTS_READ_FIRST.md) — mandatory read order and stop conditions
- [docs/CONSTITUTION.md](docs/CONSTITUTION.md) — authority law
- [docs/INSTALL_MACOS.md](docs/INSTALL_MACOS.md) — complete host ceremony
- [docs/OPERATIONS.md](docs/OPERATIONS.md) — request and execution operation
- [docs/SECURITY.md](docs/SECURITY.md) — trust boundary and threat model
- [config/sshd-match-user.v2.conf](config/sshd-match-user.v2.conf) — reviewed restricted-SSH policy template
- [machine/aen-install-work-package.json](machine/aen-install-work-package.json) — v1 scheduler-compatible waves
- [prompts/OWNER_IDENTICAL_EXECUTIVE_INSTALL_PROMPT.md](prompts/OWNER_IDENTICAL_EXECUTIVE_INSTALL_PROMPT.md) — identical prompt for C0/A0/G0

## Verification

From the candidate directory, without installing dependencies:

```sh
node --version
npm --version
npm test
npm run verify
```

The package uses Node built-ins only. A successful package verifier means exact candidate bytes and internal contracts are consistent; it does not mean the bridge is installed, the standing delegation is active, or an external surface is authorized.

## Activation terminals

The meaningful progression is:

```text
EXECUTIVE_PACKAGE_VERIFIED_CANDIDATE_NOT_ACTIVE
ROOT_GATEWAY_STAGED_NOT_TRUSTED
ROOT_GATEWAY_TRUST_SEALED_EXECUTIVE_CAPABILITY_NOT_DELEGATED
LOCAL_EXECUTIVE_HELPER_STAGED
OWNER_MOBILE_DELEGATION_ACTIVE
EXECUTIVE_BROKER_AUTOMATIC_DISPATCH_ACTIVE
EXECUTIVE_BRIDGE_LIVE_TWO_WAY_SMOKE_GREEN
```

Only the last three together establish a live two-way bridge. They still do not authorize any unspecified effect; each phone approval must bind one exact request and permit.
