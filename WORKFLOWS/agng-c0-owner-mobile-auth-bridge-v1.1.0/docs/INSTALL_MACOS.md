# macOS installation ceremony

Installation is a succession of independently evidenced gates. This document is not authorization to execute them. Administrative steps require a fresh, explicit Owner decision and a human operator with local macOS administrator control. Agents must never receive or request the administrator password.

## Phase 0 — immutable candidate audit

Resolve the candidate directory, verify `MANIFEST.sha256`, and run the declared tests and verifier with the already installed Node/npm. C0, A0, and G0 audit the same digest using `prompts/OWNER_IDENTICAL_AUDIT_INSTALL_PROMPT.md` plus their supplements. Stop on any mismatch.

Terminal: `C0_OWNER_MOBILE_BRIDGE_SPEC_AUDITED_READY_FOR_OWNER_BOOTSTRAP_DECISION` or typed non-success.

## Phase 1 — fresh Owner bootstrap decision

The Owner reviews the audit package and, if accepted, separately authorizes only the host bootstrap and non-effect smoke scope. Create a filled `root-stage-plan.json` from `examples/root-stage-plan.template.json` and validate it against `schemas/root-stage-plan.schema.json`.

The plan must bind exact manifest digest, worktree, `_agngmobile` and C0 account names, sealed Node version/architecture/digest, confirmed Mac and iPhone Tailscale addresses, exact tailnet name, Mac OpenSSH host-key fingerprint, bridge public-key digest, and `externalEffectsAuthorized=false`.

## Phase 2 — human root bootstrap

Using standard macOS administrative tools, the human operator must:

1. create dedicated non-root `_agngmobile` with no ordinary interactive workflow role;
2. arrange a dedicated group so `_agngmobile` can read C0 requests and C0 can read gateway decisions without either gaining opposite write access;
3. add `edgardelacruz` to that read-sharing group and refresh group membership safely;
4. generate a bridge-only client Ed25519 keypair outside the worktree and record the exact public-key file digest;
5. copy the already reviewed Node executable to a temporary root-owned, one-link, non-ACL path and bind its exact SHA-256, version, and architecture in the plan;
6. copy `scripts/bootstrap-root-install.sh` to a root-owned path under `/var/root` or `/usr/local/sbin`, set it non-group/world-writable, and compare its system `shasum` to the hash from the verified package manifest;
7. ensure no agent account receives passwordless sudo.

The packaged manifest intentionally covers package source, not the separately sealed `runtime/node`; the root-stage plan and root trust bind the runtime digest independently.

Do not manually run package JavaScript as root, do not manually populate the final install tree, and do not yet claim SSH readiness or install an unrestricted authorized key.

## Phase 3 — root stage and split-spool proof

The reviewed human administrator runs the root-owned Stage-0 shell bootstrap. Replace every digest/version/architecture placeholder from independently reviewed evidence. The command copies the candidate without following package links, checks the Owner-pinned bootstrap digest, manifest identity, every listed file, the exact file set, hardlink/symlink exclusions, plan digest, and root-owned Node digest/version/architecture before it installs or imports package JavaScript.

```sh
sudo /var/root/agng-owner-mobile-bootstrap-v1.1.0.sh \
  --candidate /Users/edgardelacruz/Desktop/Codex/2026-07-13/openai-codex-execution-prompt-ag-ng-2/WORKFLOWS/agng-c0-owner-mobile-auth-bridge-v1.1.0 \
  --expected-manifest-sha256 REPLACE_WITH_SHA256_OF_MANIFEST_SHA256 \
  --node-source /var/root/REPLACE_WITH_ROOT_OWNED_REVIEWED_NODE \
  --expected-node-sha256 REPLACE_WITH_REVIEWED_NODE_SHA256 \
  --expected-node-version REPLACE_WITH_EXACT_VERSION_SUCH_AS_v22.13.0 \
  --expected-architecture arm64 \
  --plan /absolute/path/to/root-stage-plan.json \
  --expected-plan-sha256 REPLACE_WITH_ROOT_STAGE_PLAN_SHA256 \
  --public-key /absolute/path/to/bridge-only.pub \
  --expected-bootstrap-sha256 REPLACE_WITH_VERIFIED_BOOTSTRAP_SCRIPT_SHA256
```

Stage 0 creates the root-owned package/runtime and then invokes the now-verified installed `root-stage-gateway.mjs`. Stage 1 re-verifies package/runtime bindings, numeric principals, and C0 group membership. It creates split spools and a gateway-only Ed25519 decision key. It performs the positive reads/writes and opposing negative writes. Any failed expectation aborts. Do not invoke `root-stage-gateway.mjs` directly from the candidate or through a system/user-owned Node.

The only success terminal is:

`ROOT_GATEWAY_STAGED_NOT_TRUSTED`

It emits a stage receipt and a candidate restricted authorized-key line. This does not establish network trust or installation.

## Phase 4 — restricted OpenSSH-over-Tailscale probes

The Owner/human operator must:

1. independently confirm current Mac and iPhone Tailscale identities and exact tailnet;
2. verify Tailscale SSH interception is disabled for this path;
3. configure tailnet policy so the iPhone identity/address reaches only the intended Mac TCP/22 surface as required;
4. enable/configure ordinary macOS Remote Login/OpenSSH for `_agngmobile` with no Full Disk Access needed by the relay;
5. inspect and install the exact root-produced key line containing `restrict`, exact `from="<iPhone Tailscale IPv4>"`, and the root-owned forced command;
6. pin the Mac OpenSSH host-key fingerprint at the client/Shortcut boundary;
7. prove valid `inspect` reaches only the forced gateway;
8. prove shell requests, unknown verbs, altered source address, wrong key, wrong host key, and writes outside allowed gateway operations fail;
9. capture redacted, immutable tailnet and restricted-SSH probe evidence and compute their digests.

Never use the candidate address in `config/host-bound.v1.1.json` as confirmation.

## Phase 5 — final root trust seal

From the stage receipt and reviewed probe evidence, prepare the exact Owner checklist outside the package at:

`.agng/state/c0/owner-mobile-bridge/owner/OWNER_SIGNOFF.json`

Validate it against `schemas/install-checklist.schema.json`. Root then atomically creates `/etc/agng-owner-mobile-bridge/host-trust.v1.json` with all fields enforced by `src/trust.mjs`, including the checklist digest and `externalEffectsAuthorized=false`. Its directory ancestry and file must be root-owned and not group/world writable.

After the checklist and all three evidence files have been reviewed and their digests placed in that checklist, the human administrator runs the exact installed sealer and flag grammar below. Replace only the four absolute evidence/checklist paths and the 64-lowercase-hex probe nonce; do not run a worktree copy, system `node`, or an agent-supplied wrapper.

```sh
sudo /usr/local/libexec/agng-owner-mobile-auth-bridge-v1.1.0/runtime/node \
  /usr/local/libexec/agng-owner-mobile-auth-bridge-v1.1.0/scripts/root-seal-gateway.mjs \
  --checklist /Users/edgardelacruz/Desktop/Codex/2026-07-13/openai-codex-execution-prompt-ag-ng-2/.agng/state/c0/owner-mobile-bridge/owner/OWNER_SIGNOFF.json \
  --grant-evidence /absolute/path/to/tailnet-grant-evidence.json \
  --probe-evidence /absolute/path/to/restricted-ssh-probe-evidence.json \
  --sshd-evidence /absolute/path/to/sshd-effective-config.txt \
  --expected-probe-nonce REPLACE_WITH_64_LOWERCASE_HEX_NONCE
```

The only success terminal is `ROOT_GATEWAY_TRUST_SEALED_NOT_LOCAL_SMOKE_GREEN`. It is not local install, device smoke, C0 authority, E4, or an external-effect permit.

The trust file is append-by-successor in governance terms: do not overwrite history to hide a changed key, host, runtime, or evidence set. A changed binding requires a new reviewed seal.

No daemon, cron job, LaunchAgent, agent, or age threshold may rotate this trust or either bridge key automatically. Rotation closes the relay and repeats the applicable Owner, root-stage, network-probe, final-seal, local-install, and smoke gates with a successor record.

## Phase 6 — C0 local installation

Only after final root trust exists and matches the exact checklist may authenticated C0, under an admitted AEN install task, run:

```sh
/usr/local/libexec/agng-owner-mobile-auth-bridge-v1.1.0/runtime/node \
  /usr/local/libexec/agng-owner-mobile-auth-bridge-v1.1.0/src/cli.mjs install \
  --checklist "$WORKTREE/.agng/state/c0/owner-mobile-bridge/owner/OWNER_SIGNOFF.json"
```

The installer re-verifies package bytes, trust/checklist/policy bindings, host preflight, and writes only the C0 worktree runtime tree and `LOCAL_HELPER_STAGED_NOT_SMOKE_GREEN` receipt. It does not build the Shortcut, install authorized keys, or assert smoke green.

## Phase 7 — Owner Shortcut and non-effect smoke

Build `AGNG_C0_OwnerAction` according to `SHORTCUT_BUILD.md`. Run disposable local-class tests plus dry routes to G0 and A1. Required fail-closed drills include empty route on AEN, A1 on AEN, G0 on A1 UI, wrong worktree, expired request, divergent replay, secret-like body, and unknown SSH command.

The C0 notifier reads Pushover token/user values from its own process environment. Inject them out of git only for the bounded notifier invocation. Do not preserve or forward that environment through `sudo`, `_agngmobile`, OpenSSH, the Shortcut, logs, or receipts; the Owner checklist's presence boolean does not prove secure storage or hide the values from the notifier process.

No smoke test may call a provider, sign, broadcast, mutate Supabase, or deploy Netlify. Only after all positive and negative evidence closes may the package report `C0_OWNER_MOBILE_BRIDGE_LIVE_SMOKE_GREEN`.

## Prohibited shortcuts

Do not run the gateway from the mutable worktree, use `edgardelacruz` as the SSH gateway, store decision files under the C0-owned worktree, share the gateway private key, grant passwordless sudo, accept a manually asserted tailnet address, enable arbitrary shell commands, or treat root staging as final trust.
