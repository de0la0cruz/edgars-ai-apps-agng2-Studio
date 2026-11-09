# Architecture

## Data path

```text
caller projection marked CLAIMED_NOT_ESTABLISHED
+ fresh authenticated AEN MCP readback required
                    |
                    v
C0 / edgardelacruz --commit--> request spool (C0-owned, gateway-readable)
                    |
                    +--minimal HTTPS notification--> Pushover --> iPhone
                                                               |
                                                               v
                              ordinary OpenSSH over Tailscale private address
                                                               |
                                      restricted key + root-owned forced command
                                                               |
                                                               v
                                           _agngmobile policy validation
                                                               |
                                          canonical Ed25519 signed decision
                                                               |
                    decision spool (gateway-owned, C0-readable) --verify--> C0
                                                               |
                                    archive + referential A0/G0/A1 handoff only
```

Tailscale supplies the private network path. macOS OpenSSH supplies SSH authentication and forced-command enforcement. This design does not enable or depend on the Tailscale SSH server.

## Root-sealed host plane

The trusted gateway executable is `/usr/local/libexec/agng-owner-mobile-auth-bridge-v1.1.0/runtime/node` invoking root-owned package source. `/etc/agng-owner-mobile-bridge/host-trust.v1.json` binds exact package and policy digests, executable and forced-command digests, numeric principals, spool paths, decision public key, bridge public key, tailnet identities, Mac host-key fingerprint, probe evidence, and the Owner checklist digest.

The root trust record explicitly sets `passwordlessSudoAvailable=false` and `externalEffectsAuthorized=false`. It is a host-integrity attestation, not an application decision.

## Split spool topology

```text
/var/db/agng-owner-mobile-bridge/
├── requests/   owner=C0 uid, group=gateway gid, mode=02750
├── decisions/  owner=gateway uid, group=gateway gid, mode=0750
├── secrets/    owner=gateway uid, mode=0700
├── home/       owner=gateway uid, mode=0700
├── authorized-key.line          root-created staging artifact
└── root-stage-receipt.v1.json   ROOT_GATEWAY_STAGED_NOT_TRUSTED
```

Committed request and decision files use restrictive modes and no-clobber publication. A decision directory contains `decision.v1.json` and `.ready`; `.ready` carries the SHA-256 of the exact decision bytes and is written last. C0 verifies ownership, regular-file/no-symlink requirements, link count, mode, ready digest, signature, request digest, nonce, policy digest, and authority flags.

`status.v1.txt` is only a local projection initialized to `PENDING_NONAUTHORITATIVE`; it is deliberately outside the gateway decision authority and may remain stale. The CLI `status` and `inspect.status` fields explicitly carry `statusProjectionAuthoritative=false`. They never replace the committed request, root-pinned signed decision, admission receipt, or external readback.

The worktree holds C0's local install receipt, archive, outbox, and Owner signoff—not the gateway private key or authoritative decision spool.

## Remote command surface

The bridge-only SSH public key is restricted to the confirmed iPhone tailnet IP and forced command. The clean-environment launcher accepts `SSH_ORIGINAL_COMMAND` but the Node gateway recognizes only:

```text
inspect C0-YYYYMMDDTHHMMSSZ-<32-lowercase-hex>
submit  C0-YYYYMMDDTHHMMSSZ-<32-lowercase-hex> <strict-base64url>
```

Newlines, NUL, unknown verbs, shell syntax, and malformed IDs are rejected. The submitted value must decode canonically into the response-envelope schema. No response body is executed.

## Handoff topology

- `ROUTE:C0` or a legal empty local route: C0 retains classification; no peer write authority is created.
- `ROUTE:A0`: target-specific immutable file handoff plus Agentastic pointer.
- `ROUTE:G0`: same, followed by independent gate/custody checks.
- `ROUTE:A1`: C0 worktree outbox plus pointer; still requires an independent A1 UI work order and pen.
- `ROUTE:TRIAD`: A0 and G0 receive references; C0 remains lead; A1 is excluded.

The active PEACH v1 broker broadcasts to both sibling roots and is not a target-selective transport. If PEACH is used for audit continuity, the capsule must say so; exact routing remains the file handoff.

The architecture contains no provider-generation executor and no automatic trust-rotation process. `OTHER` is zero-effect. Key or trust succession requires the bridge to close and a fresh Owner/root ceremony to bind new bytes and evidence.
