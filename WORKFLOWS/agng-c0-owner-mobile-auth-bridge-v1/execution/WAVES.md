# Execution waves

Owner-auditable install order. No wave invents triad GREEN.

## Wave 0 — Spec audit (this package)

- Owner reads `AGENTS_READ_FIRST.md`, `CONSTITUTION.md`, `ARCHITECTURE.md`, `THREAT_MODEL.md`, `ROUTING_GRAMMAR.md`.
- Owner marks `OWNER_AUDIT_CHECKLIST.md`.
- Terminal if coherent: `C0_OWNER_MOBILE_BRIDGE_SPEC_AUDITED_READY_TO_INSTALL`

## Wave 1 — Transport prerequisites (Owner secrets)

- Create Pushover application `AGNG-C0-Owner-Gate`; store token/user key in macOS Keychain or env — **not git**.
- Confirm Tailscale IPv4 on desktop (`tailscale ip -4`); update Shortcut host if ≠ candidate.
- Enable Remote Login (SSH) for user `edgardelacruz` if not already.
- Prefer SSH key from iPhone Shortcuts → desktop.

## Wave 2 — State root create-once

C0 (or Owner) creates:

```text
.agng/state/c0/owner-mobile-bridge/requests/
.agng/state/c0/owner-mobile-bridge/archive/
```

Seal a create-once receipt under `.agng/arm-a/live/` only if C0 is writing under existing custody law — optional.

## Wave 3 — iOS Shortcut build

Owner builds `AGNG_C0_OwnerAction` exactly per `docs/IOS_SHORTCUT_BLUEPRINT.md`.

Smoke: disposable `C0-TEST-…` request folder + manual SSH write.

## Wave 4 — Desktop helper (implementation later)

Implement helper matching `docs/DESKTOP_LISTENER_SPEC.md` (Python or shell).  
Not required for this text package to claim SPEC terminal.

## Wave 5 — C0 lead prompt binding

C0 Agentastic pane loads `prompts/C0_LEAD_NOTIFIER_PROMPT.md` as standing instruction for when to open gates.

## Wave 6 — Live smoke (binary + route G0 dry)

1. C0 opens BINARY request `effectClass=LOCAL_DANGEROUS` (no AEN).  
2. Owner Approves C0-only from phone.  
3. C0 admits; no peer handoff.  
4. Second smoke: Approve → route G0 with **dry** body (`EFFECT:DRY_HANDOFF_ONLY`).  
5. G0 receives handoff; **must not** publish.

Terminal: `C0_OWNER_MOBILE_BRIDGE_LIVE_SMOKE_GREEN`

## Wave 7 — AEN-class use (gated)

Only after triad + surface E-gates allow. Follow `examples/SCENARIO_AEN_PUBLISH_VIA_G0.md`.
