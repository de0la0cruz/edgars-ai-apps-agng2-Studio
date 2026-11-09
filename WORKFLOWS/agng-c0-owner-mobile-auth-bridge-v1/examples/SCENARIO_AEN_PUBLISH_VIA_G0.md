# Scenario: Authorize and publish to AEN via G0 (Owner mobile)

## Intent

Owner is away from the desktop. C0 has prepared an AEN-related subject (bytes + digest).  
Owner wants to approve from iPhone and **route G0** to handle authorization/publishing work under triad law.

## Preconditions

1. Triad roots A0/C0/G0 are the canonical agents (role-map v5).  
2. For **real** publish/sign/broadcast: `aen-triad-mcp-workflow` surface gates E1–E7 + Owner cryptographic seal as required.  
3. This bridge is installed at least through Wave 6 smoke, or Owner accepts Spec-only dry narrative.

## Happy path (dry-capable)

```text
[C0] Prepare subject bytes; compute subjectSha256; write local readiness note
[C0] Open BINARY request:
       effectClass=AEN_EXTERNAL_REQUEST
       suggestedRoute=ROUTE:G0
       subjectSummary=short; no secrets
[C0] Pushover → iPhone
[Owner] Tap URL → AGNG_C0_OwnerAction
[Owner] Menu: Approve → route G0 (AEN/publish)
[Shortcut] SSH writes:
       APPROVED||ROUTE:G0||EFFECT:AEN_PUBLISH subjectSha256:<hex> …
[C0] Admit; archive request
[C0] Write C0_TO_G0_OWNER_MOBILE_ROUTED_HANDOFF to G0 inbox (referential)
[G0] Verify digest; check triad + E-gates
[G0] If gates red: refuse effect; report hold
[G0] If gates allow + Owner seal present: execute only allowed publish steps
[A0] Optional: Owner may separately ROUTE:A0 for audit before G0 effect
```

## Failure / hold examples

| Event | Correct behavior |
|---|---|
| Owner Deny | C0 stops; no G0 handoff |
| Phone APPROVED but triad NOT_GREEN | G0 accepts handoff as notice; **no** publish |
| Phone APPROVED without subjectSha256 | G0 QUARANTINE; ask C0 to re-gate |
| Tailscale down | Request EXPIRED; C0 falls back to local terminal prompt |
| Owner types secrets into BODY | C0/G0 refuse to echo into receipts; redact; re-ask |

## What success looks like

- Mobile path recorded as Owner predicate for `requestId`.  
- G0 owns publish execution under AEN packages.  
- C0 remains coordinator.  
- No agent claims GREEN solely from Pushover delivery.
