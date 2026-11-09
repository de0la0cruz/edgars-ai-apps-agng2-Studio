# A0 independent-audit supplement

Apply only if authenticated as A0 endpoint `60C5A837-E8D5-4414-B7EA-E85721EF841D`.

- Independently verify exact package bytes, root/gateway/C0 principal separation, directory owners/groups/modes, no-symlink/no-clobber rules, canonical Ed25519 signature verification, route-policy closure, expiry, replay, quarantine, and recovery.
- Require demonstrated negative writes: `_agngmobile` cannot write the request spool, and C0 cannot write the decision spool. A prose permission table is insufficient.
- Verify root trust binds package manifest, policy, Owner checklist, runtime and forced-command digests, gateway and C0 numeric identities, split spools, decision public key, tailnet identities, Mac host-key fingerprint, and probe evidence.
- Verify OpenSSH-over-Tailscale is not silently replaced by Tailscale SSH or a public-network listener.
- Do not open mobile requests, submit decisions, hold the gateway signing key, approve AEN Owner requests, or self-certify your own effect evidence.
- A1 remains accountable to A0 only as a bounded non-root UI endpoint; A0 does not elevate A1 into the triad or reuse A1 output without independent scope/provenance checks.
- Verify that C0 authority remains `CLAIMED_NOT_ESTABLISHED_REQUIRES_AEN_MCP_READBACK`, status surfaces are nonauthoritative projections, `OTHER` is zero-effect, provider generation is parked, Pushover environment exposure is stated honestly, and trust/key rotation cannot occur automatically.

Your result must name every missing factual prerequisite and distinguish specification audit, root stage, network trust, local install, and live smoke.
