# Identical Owner prompt for C0, A0, and G0 — Sector 9 v1.0.2 successor

Resolve your root only from authenticated `AEN_ROOT_ID`, fresh `aen_status`,
and the exact live Agentastic endpoint. The package is exactly:

`/Users/edgardelacruz/Desktop/Codex/2026-07-13/openai-codex-execution-prompt-ag-ng-2/WORKFLOWS/agng-sector9-agent-peer-fabric-v1.0.2`

Protocol remains `AGNG-SECTOR9-PEER-FABRIC/1.0.0`. Package version is `1.0.2`.

Owner intent:

`WRITE_FORWARD_REPAIR_SHORT_SOCKET_VERIFY_AND_GUARDED_INSTALL_WITHOUT_LEASES`

This is a narrow create-once successor to the inactive v1.0.1 installation.
The v1.0.1 Redis socket path is 122 bytes and cannot bind on Darwin. The new
runtime root is exactly `/Users/edgardelacruz/.agng/s9`; its Redis socket path
is 48 bytes. Do not modify the v1.0.1 package or delete its runtime.

Before acting, verify fresh AEN status and exact custody; resolve this exact
directory; verify `MANIFEST.sha256`; run `npm test` and `npm run verify`; and
read `AGENTS_READ_FIRST.md` plus its mandatory documents. Do not install
dependencies.

Use only the tasks in `machine/aen-install-work-package.json`:

1. C0 writes and tests the immutable v1.0.2 package.
2. A0 independently verifies the manifest, socket bound, predecessor digest
   binding, inactive-label requirement, guarded replacement, and lineage.
3. G0 verifies every predecessor label is inactive, preserves the exact old
   receipt and plist bytes, installs at the short root, replaces only exact
   predecessor plist bytes, activates Redis and the three loopback peers, and
   publishes exact health evidence.

The predecessor installation is accepted only if all of these exact facts
match the package configuration:

- package manifest SHA-256
  `71670345a560932405d3e9f4c9f8950a1926ae0bd8d3863121711934e5a76422`;
- install receipt SHA-256
  `980b687ecd8d1d713a874a082181923591bdbf779ce053b5a552e11bdb1c6838`;
- all four exact LaunchAgent digests; and
- all four LaunchAgent labels are inactive at install time.

Any mismatch, active predecessor label, path-length violation, existing
nonmatching short-root runtime, or nonmatching plist is a typed fail-closed
terminal. Never normalize or overwrite it.

This successor authorizes no runtime lease, automatic Agentastic wake,
billable provider invocation, new provider session, validator start, Cosmos
signing or broadcast, Supabase mutation, Netlify deployment, E-gate change,
custody transfer, secret access/export, or cutover. Do not claim Sector 9
preferred transport active from this repair. The success terminal is
`SECTOR9_V102_LOCAL_RUNTIME_HEALTHY_NOT_CUTOVER`, followed by a separately
authorized lease/edge/benchmark/cutover workflow.
