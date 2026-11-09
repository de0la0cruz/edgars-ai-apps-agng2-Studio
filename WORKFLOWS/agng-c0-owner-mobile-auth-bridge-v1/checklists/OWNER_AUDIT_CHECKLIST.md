# Owner audit checklist

Package path: `WORKFLOWS/agng-c0-owner-mobile-auth-bridge-v1/`

## Spec coherence

- [ ] Read `AGENTS_READ_FIRST.md`
- [ ] Constitution axioms acceptable (C0 lead; APPROVED ≠ publish; no secrets in push)
- [ ] Architecture matches intended phone ↔ desktop flow
- [ ] Threat model acceptable (Pushover visibility; SSH power)
- [ ] Routing grammar covers Approve→G0 for AEN and Approve→A0 for audit
- [ ] iOS Shortcut blueprint buildable by hand
- [ ] Desktop listener spec has no committed secrets
- [ ] Integration doc does not bypass E1–E7 / triad TUI seals

## Local bindings

- [ ] Worktree path correct
- [ ] Tailscale IPv4 confirmed live (not only candidate `100.85.12.105`)
- [ ] Shortcut name will be exactly `AGNG_C0_OwnerAction`
- [ ] Bridge state root `.agng/state/c0/owner-mobile-bridge/` acceptable

## Non-claims

- [ ] Understand SPEC terminal ≠ live smoke green
- [ ] Understand phone APPROVED ≠ Cosmos sign/broadcast
- [ ] Understand C0 routes G0; G0 still obeys parked surfaces

## Sign-off (Owner)

```text
Owner audited text package: YES / NO
Date (UTC):
Notes:
Terminal if YES: C0_OWNER_MOBILE_BRIDGE_SPEC_AUDITED_READY_TO_INSTALL
```
