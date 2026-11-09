# macOS installation

Installation is intentionally split between root agents’ auditable work and Owner-only host administration. No agent may improvise, run `sudo`, create the gateway account, or enable Remote Login on the Owner’s behalf.

## Wave 0 — exact candidate audit

Place the package at:

```text
/Users/edgardelacruz/Desktop/Codex/2026-07-13/openai-codex-execution-prompt-ag-ng-2/WORKFLOWS/agng-c0-owner-mobile-executive-bridge-v2.0.1
```

Verify the package manifest, Node/npm versions, `npm test`, and `npm run verify`. C0/A0/G0 independently inspect the same digest. Confirm active AEN source from authenticated MCP configuration; do not follow the stale v4 role-map pointer.

## Wave 1 — Owner host preparation

The Owner confirms and records, without secrets:

- live Mac and iPhone Tailscale IPv4 addresses and exact tailnet name;
- narrow tailnet grant from the iPhone to Edgars-Air TCP 22;
- Mac Ed25519 SSH host-key fingerprint;
- ordinary macOS OpenSSH/Remote Login, with Tailscale SSH interception disabled;
- dedicated `_agngmobile` non-admin account and group;
- `_agngmobile` has no password, sudo, secure token, alternate key, user rc, or general shell capability;
- `sshd` Match User policy described in `docs/SECURITY.md`;
- bridge-only iPhone public-key digest;
- root-owned Node binary digest/version/architecture;
- current AEN source root and manifest digest;
- exact effect-registry candidate digest;
- migration 003 digest;
- explicit understanding that phone Approve will execute automatically after delegation.

Create `root-stage-plan.json` from the template and validate it against its schema. Its authorization scope is `WAVES_1_9_EXECUTIVE_BRIDGE_ONLY`; it sets ambient authority false while authorizing request-scoped mobile execution.

## Wave 2 — Stage 0 root bootstrap

Never run a script from the user-writable candidate as root. The Owner copies `scripts/bootstrap-root-install.sh` to a root-controlled path, verifies its system SHA-256 against the manifested candidate, and invokes that root-owned copy with pinned candidate, manifest, Node, plan, bridge-key, effect-registry, and bootstrap digests.

Required arguments include:

```text
--candidate
--expected-manifest-sha256
--node-source
--expected-node-sha256
--expected-node-version
--expected-architecture
--plan
--expected-plan-sha256
--public-key
--effect-registry
--expected-effect-registry-sha256
--expected-bootstrap-sha256
```

Stage 0 verifies exact bytes before any candidate module executes, installs a root-owned immutable package/runtime, then runs Stage 1. Stage 1 creates split request/decision/execution spools, the gateway signing key, and `root-stage-receipt.v2.json`. Terminal: `ROOT_GATEWAY_STAGED_NOT_TRUSTED`.

Stage 0 is no-clobber. `/usr/local/libexec/agng-owner-mobile-executive-bridge-v2.0.1` and `/var/db/agng-owner-mobile-bridge` must not already exist. If either exists, stop and reconcile it against its receipts; do not delete or overwrite a partial or predecessor state merely to make installation continue.

## Wave 3 — restricted OpenSSH probe

The Owner installs only the staged authorized-key line and the reviewed `config/sshd-match-user.v2.conf` policy (or an exact semantically equivalent configuration whose effective output passes the sealer). The template's global `AllowUsers _agngmobile` deliberately makes the bridge account the only Remote Login principal; if that is not intended, stop and review a successor policy rather than weakening it ad hoc. Validate syntax and effective configuration before reloading `sshd`. From the iPhone, run the supplementary Shortcut SSH action with:

```text
probe <fresh-64-hex-nonce>
```

The pre-trust gateway accepts only this probe. Save the signed result, exact effective `sshd -T -C` output, and tailnet-grant evidence. The probe does not authorize execution.

## Wave 4 — final root trust seal

Run the root-owned installed Node and `scripts/root-seal-gateway.mjs` with the Owner checklist, grant evidence, probe evidence, effective-sshd evidence, and exact nonce. The sealer rechecks live account IDs, no-sudo posture, Tailscale identity, Tailscale SSH disabled, host key, authorized key, sshd policy, package, registry, and spools. It publishes root-owned no-clobber:

- `/etc/agng-owner-mobile-bridge/effect-registry.v2.json`
- `/etc/agng-owner-mobile-bridge/host-trust.v2.json`

Terminal: `ROOT_GATEWAY_TRUST_SEALED_EXECUTIVE_CAPABILITY_NOT_DELEGATED`.

## Wave 5 — local helper

Using the root-owned Node/CLI, run `install --checklist <exact checklist>`. This creates only the worktree runtime and install receipt. Terminal: `LOCAL_EXECUTIVE_HELPER_STAGED`; ambient effects remain false.

## Wave 6 — Shortcut

Build `AGNG_C0_OwnerAction` exactly as `docs/SHORTCUT_BUILD.md` specifies. Pin host key and the confirmed Tailscale identity. Run local/deny/malformed tests before any external class.

## Wave 7 — standing Owner delegation

Generate one immutable delegation candidate, review its effect classes, keys, registry digest, maximum TTL, and expiry, then ratify it in an interactive untagged Owner TTY as shown in `docs/AEN_INTEGRATION.md`.

Terminal: `OWNER_MOBILE_DELEGATION_ACTIVE`.

This is the last standing desktop approval. Do not add a second desktop gate to each phone-approved effect.

## Wave 8 — automatic broker

Run:

```sh
"$NODE" "$CLI" install-executive-broker
```

This installs and bootstraps the exact LaunchAgent. Terminal: `EXECUTIVE_BROKER_AUTOMATIC_DISPATCH_ACTIVE`.

No provider secret is stored in the plist.

## Wave 9 — two-way smoke

Use a non-production root-sealed fixture adapter or a provider-native dry-run target. Create an exact external AEN request, approve it on the phone, and prove that:

- E4 exact permit appears without a second desktop approval;
- broker dispatch occurs once;
- readback closes the expected test poststate;
- A0 independently verifies mismatch zero;
- replay produces no second effect.

Only then record `EXECUTIVE_BRIDGE_LIVE_TWO_WAY_SMOKE_GREEN`. A notification-only test cannot satisfy this terminal.
