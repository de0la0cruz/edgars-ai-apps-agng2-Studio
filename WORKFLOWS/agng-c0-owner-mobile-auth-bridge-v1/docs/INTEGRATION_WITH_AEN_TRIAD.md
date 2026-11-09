# Integration with AEN triad MCP and parked surfaces

## Mapping to triad Owner edges

| Bridge event | Triad meaning |
|---|---|
| C0 opens mobile request tagged `AEN_EXTERNAL_REQUEST` | Proposal that Owner may later approve an `EXTERNAL_ACTION` owner-request |
| Owner `APPROVED` on phone | **Human predicate recorded** for `requestId` — analogous to intent for E4, **not** automatic E4 GREEN |
| C0 `ROUTE:G0` after APPROVED | G0 receives a PEACH/MCP task to prepare or execute **only if** surface E1–E7 allow |
| Owner still uses `aen` TUI Ed25519 seal | Remains authoritative where machine order requires cryptographic Owner seal |

## Required sequence for “authorize and publish to AEN”

```text
1. Triad preflight: aen_status; roots current; pairs as required for the wave
2. C0 prepares exact subject bytes + digests (local only)
3. C0 opens mobile bridge request:
     effectClass=AEN_EXTERNAL_REQUEST
     suggestedRoute=ROUTE:G0
4. Owner on iPhone: Approve → route G0  (or Deny)
5. C0 admits response; publishes referential handoff to G0 inbox
6. G0 verifies digests; opens/continues aen external request if needed
7. Owner completes any required cryptographic E4 in aen-triad TUI
8. Only then: G0 sign/broadcast/publish under surface package law
```

Skipping steps 1, 7, or 8 because the phone said APPROVED is a **protocol violation**.

## PEACH handoff shape (text contract)

C0 writes to `.agng/inbox/g0/incoming/` (and mirrors notice to A0 if audit wanted):

```text
documentClass: C0_TO_G0_OWNER_MOBILE_ROUTED_HANDOFF
requestId: C0-…
ownerResponseStatus: APPROVED
ownerRoute: ROUTE:G0
subjectSha256: …
effectClass: AEN_EXTERNAL_REQUEST
mobileBridgeReceiptSha256: …
completionCanSatisfyTriadGate: false
custodyEffectAllowed: false
deliveryRequiredForProgress: false
```

Same nonblocking discipline as triad Cursor notices: transport ≠ semantic GREEN.

## Relationship to unpark map

This bridge accelerates **Owner attention** for E4-class human predicates.  
It does **not** replace Path1/W8, pair seals, or E5–E7 preflights.
