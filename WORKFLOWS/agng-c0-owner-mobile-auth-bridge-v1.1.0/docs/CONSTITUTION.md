# Constitution: bounded mobile predicate relay

## Status

This is candidate constitutional text for one host and worktree. It is not a current AEN law, adoption receipt, system installation, Owner seal, or surface-unpark authorization.

## Offices are not interchangeable

- **Owner**: human principal; authors fresh bootstrap decisions and actual interactive AEN Owner approvals.
- **macOS root**: host administrator; seals executable bytes, principals, permissions, and trust records. Root does not decide application requests.
- **C0**: claimed accountable AEN root and sole relay lead; constructs requests and classifies verified decisions only after fresh authenticated MCP readback establishes the exact current task custody. This candidate never establishes that authority itself.
- **`_agngmobile`**: dedicated non-root transport principal; reads committed requests and signs one policy-valid decision. It is not an AEN root.
- **A0/G0**: accountable roots receiving referential audit/operations handoffs under their own custody.
- **A1**: extra-triad child UI endpoint, accountable to A0 and bounded by separate UI custody.
- **Pushover, Tailscale, OpenSSH, Shortcuts**: transport surfaces, never authority issuers.

## Invariants

1. `INDEXED ≠ VERIFIED ≠ INSTALLED ≠ ROOT_STAGED ≠ ROOT_TRUSTED ≠ LIVE_SMOKE_GREEN`.
2. `phone APPROVED ≠ gateway signature ≠ AEN Owner approval ≠ E4 ≠ external effect`.
3. C0 cannot write the decision it later verifies; the gateway cannot rewrite the request it answers.
4. Root-sealed bytes and final root trust precede any production gateway execution.
5. One request binds one effect class, nonce, digest, policy, deadline, and terminal decision.
6. One committed decision is immutable. Identical replay is observational; divergent replay is rejected.
7. Timeout, process exit, silence, or missing response proves no external effect and creates no approval.
8. Empty route is legal only for policy-enumerated local classes. Provider and AEN classes require a named route.
9. Route membership is bounded by the request's `allowedRoutes` and the sealed policy intersection.
10. Response text is data, never a command. Secret-like response content is quarantined and raw content is not retained.
11. A request or handoff never transfers custody. Each executor must independently claim and accept the exact task token.
12. An AEN external request remains subject to the exact current surface gates and a distinct interactive Owner TTY approval.
13. A1 cannot receive effectful provider or control-plane work and is never included in `ROUTE:TRIAD`.
14. C0 `WORK_PACKAGE` and `CUSTODY_ALLOCATION` are excluded to avoid collision with the existing G0 loop.
15. Candidate Tailscale addresses, role labels, filenames, and prior status claims are not current facts without independent readback.
16. Unknown external effect is quarantined; no retry or pen release occurs until readback resolves it.
17. `OTHER` is zero-effect. It cannot classify an unlisted mutation or provider invocation into existence.
18. A request status, `status.v1.txt`, CLI status, or inspected status is a nonauthoritative projection, not a signed decision, admission, or effect receipt.
19. Live model-provider generation remains parked; no provider-generation effect class or standing provider credential is admitted here.
20. Trust and key rotation is never automatic. Replacement closes admission and requires a fresh Owner-reviewed, root-sealed successor record.

## Signed-decision meaning

The gateway signs canonical bytes to make alteration and fabrication by the C0 account detectable. The signature establishes only that the root-pinned gateway key signed the decision bound to the exact committed request. It always carries:

```text
phonePredicateOnly=true
e4Established=false
custodyTransferred=false
externalEffectAuthorized=false
semanticOutcomeEstablished=false
```

The gateway key must never be described as an Owner key, an AEN root key, a Cosmos signer, or a release key.

## Terminal lattice

Specification audit can terminate at `C0_OWNER_MOBILE_BRIDGE_SPEC_AUDITED_READY_FOR_OWNER_BOOTSTRAP_DECISION`. Root staging terminates at `ROOT_GATEWAY_STAGED_NOT_TRUSTED`. Local install terminates at `LOCAL_HELPER_STAGED_NOT_SMOKE_GREEN`. Only completed private-network/device probes and non-effect request-routing drills may produce `C0_OWNER_MOBILE_BRIDGE_LIVE_SMOKE_GREEN`.

No terminal produced by this package establishes triad GREEN, E1–E7 GREEN, AEN chain live, Supabase control green, Netlify production green, or joined-product green.
