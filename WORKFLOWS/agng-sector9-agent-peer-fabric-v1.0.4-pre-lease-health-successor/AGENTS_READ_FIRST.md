# AGNG Sector 9 — read first

Protocol: `AGNG-SECTOR9-PEER-FABRIC/1.0.0`

Package state: `INSTALL_CANDIDATE_NOT_ACTIVE`

This is an effectful local-install package. It can install and activate a local
peer fabric after the AEN work package and exact local custody are approved. It
does authorize the exact finite existing-session Agentastic/provider wake-ups
encoded by current runtime leases. It does not authorize Cosmos, Supabase,
Netlify, production, account, billing, secret, new-session, or other external
effects.

Resolve identity from authenticated AEN and Agentastic host evidence. Never
infer `C0`, `A0`, or `G0` from the model brand. G0 is the preferred installer
for this one work package only; that assignment is not a permanent office.

Read in this order:

1. `AGENTS_READ_FIRST.md`
2. `config/host-bound.v1.0.json`
3. `config/policy.v1.0.json`
4. `docs/CONSTITUTION.md`
5. `docs/ARCHITECTURE.md`
6. `docs/RESEARCH_FINDINGS.md`
7. `docs/AEN_INTEGRATION.md`
8. `docs/SECURITY.md`
9. `docs/INSTALL_MACOS.md`
10. `docs/OPERATIONS.md`
11. `docs/BENCHMARK_AND_CUTOVER.md`
12. `docs/RECOVERY.md`
13. `docs/RECORD_SCHEMAS.md`
14. every schema, example, source file, test, and machine document
15. the role-specific supplement under `prompts/`

Then run, without installing dependencies:

```sh
node --version
npm --version
npm test
npm run verify
```

Before any host write, the accountable root must call `aen_status`, use the
current epoch/fence, claim the exact READY task, accept every returned custody
token, and start the task. Sector 9 never manufactures those facts.

V1.0.4 additionally requires `pre-lease-health` after guarded installation and
C0/A0 installed-byte readback. No runtime lease may be installed unless its
exact short-lived health receipt binds fresh authenticated AEN status, one live
Agentastic instance containing all three exact terminals, exact local runtime
health and rollback lineage, zero existing leases, and two independent receipt
requirements. The health receipt grants no lease or external effect itself.

Terminals:

- candidate verified: `SECTOR9_PACKAGE_VERIFIED_CANDIDATE_NOT_ACTIVE`
- installed but not preferred: `SECTOR9_RUNTIME_INSTALLED_NOT_CUTOVER`
- live smoke closed: `SECTOR9_LIVE_SMOKE_GREEN`
- measured and adopted: `SECTOR9_PREFERRED_BUILD_TRANSPORT_ACTIVE`
- typed non-success: exact factual blocker, with existing paths untouched
