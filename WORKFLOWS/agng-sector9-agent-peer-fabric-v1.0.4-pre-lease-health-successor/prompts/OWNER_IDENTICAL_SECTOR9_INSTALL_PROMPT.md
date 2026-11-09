# Identical Owner prompt for C0, A0, and G0 — Sector 9 v1.0.4 successor

Resolve your root only from authenticated `AEN_ROOT_ID`, fresh `aen_status`,
and the exact live Agentastic endpoint. The package is exactly:

`/Users/edgardelacruz/Desktop/Codex/2026-07-13/openai-codex-execution-prompt-ag-ng-2/WORKFLOWS/agng-sector9-agent-peer-fabric-v1.0.4-pre-lease-health-successor`

Protocol remains `AGNG-SECTOR9-PEER-FABRIC/1.0.0`. Package version is `1.0.4`.

Owner intent:

`WRITE_FORWARD_VERIFY_GUARDED_INSTALL_AND_REQUIRE_FRESH_PRE_LEASE_HEALTH`

This is a create-once successor to immutable v1.0.3 source and the exact
installed v1.0.2 runtime. It replaces a temporal current-ledger assertion with
a hermetic synthetic SQLite fixture and adds a mandatory pre-lease health
receipt. Do not modify the v1.0.3 package.

Before acting, verify fresh AEN status and exact task custody; resolve this
exact directory; verify `MANIFEST.sha256`; run `npm test` and `npm run verify`;
and read `AGENTS_READ_FIRST.md` plus its mandatory documents. Do not install
dependencies.

Use only `machine/aen-install-work-package.json`, in dependency order:

1. C0 freezes and tests the immutable v1.0.4 package.
2. A0 independently verifies source, fail-closed behavior, installed-v1.0.2
   lineage, replacement and rollback.
3. G0 guarded-replaces only the exact installed v1.0.2 runtime and plists,
   preserving a whole-runtime rollback directory and exact lineage.
4. C0 and A0 independently read back installed bytes and rollback lineage.
5. G0 compiles a fresh short-lived pre-lease health receipt only when the AEN
   ledger and triad are GREEN, exact C0/A0/G0 endpoints are all found in one
   live Agentastic instance, Redis and all peers/LaunchAgents are exact and
   healthy, no lease exists, and PEACH remains fallback. C0 and A0 receipts are
   required.
6. Only after step 5 closes may any root-specific bounded lease task become
   READY. `install-lease` rejects absent, stale, or mismatched health bytes.

The installed predecessor is accepted only when the manifest, receipt, all
four plist digests, inactive-label proof, and runtime root exactly match
`config/host-bound.v1.0.json`. A mismatch, active label, existing archive,
partial replacement, stale AEN readback, split Agentastic instance, missing
root terminal, existing lease, or failed runtime health is a typed fail-closed
terminal and must not be normalized or retried blindly.

This package does not itself authorize submission, installation, restart,
lease creation, provider invocation, a new provider session, Cosmos,
Supabase, Netlify, E-gate change, custody transfer, secret access, or cutover.
Each future effect requires the exact approved task and fresh custody in the
machine plan. Until measured cutover closes, report
`SECTOR9_RUNTIME_INSTALLED_NOT_CUTOVER` or a typed non-success; never infer
preferred transport from package verification or pre-lease health alone.
