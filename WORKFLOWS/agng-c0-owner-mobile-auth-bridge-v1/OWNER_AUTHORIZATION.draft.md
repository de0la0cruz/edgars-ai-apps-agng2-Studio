# OWNER AUTHORIZATION — DRAFT (not yet effective)

**Status:** `DRAFT_NOT_YET_OWNER_SEALED`  
**Package:** `WORKFLOWS/agng-c0-owner-mobile-auth-bridge-v1`  
**Purpose:** Template for Owner to authorize *later* live install (Waves 1–6). Signing this draft does nothing until Owner replaces status and seals under project custody law.

## What would be authorized (when sealed)

1. Create bridge state directories under `.agng/state/c0/owner-mobile-bridge/`.  
2. Configure Pushover app `AGNG-C0-Owner-Gate` with secrets **outside git**.  
3. Build iOS Shortcut `AGNG_C0_OwnerAction` per blueprint.  
4. Allow **C0** to open mobile gates as LEAD notifier.  
5. Allow C0, after Owner `APPROVED||ROUTE:G0||…`, to emit **referential** handoffs to G0 (and similarly A0 / TRIAD).  
6. Run live smoke tests that do **not** publish/sign/broadcast.

## What remains unauthorized even after seal

- Automatic Cosmos sign / broadcast  
- Netlify `--prod` or Supabase mutations without surface E1–E7 + triad law  
- Treating phone APPROVED as cryptographic E4  
- Cursor/CUR0 acting as bridge lead  
- Committing Pushover tokens to the repository

## Owner seal block (fill later)

```text
Owner name: Edgar …
Date UTC:
Statement: I authorize Waves 1–6 of agng-c0-owner-mobile-auth-bridge-v1 under the package constitution.
Status: DRAFT_NOT_YET_OWNER_SEALED
Signature / seal method: (TUI Ed25519 / handwritten / other — TBD)
```

## Related package terminals

| Terminal | Meaning |
|---|---|
| `C0_OWNER_MOBILE_BRIDGE_SPEC_AUDITED_READY_TO_INSTALL` | Text package audited |
| `C0_OWNER_MOBILE_BRIDGE_LIVE_SMOKE_GREEN` | Live smoke passed (post-seal) |
