# CUR0 three-root dual-end handshake/custody repair v4

This is the successor execution package for the failed cross-endpoint certification exposed by G0's RCA. It is addressed to CUR0 because CUR0 must demonstrate that it can establish and complete its own three root handshakes. G0 remains only the bounded external-function root and the `CUR0–G0` party endpoint.

## What this corrects

The v3 flow treated CUR0's local atomic `3/3/1` commit as the live terminal and placed counterparty audit afterward. This v4 flow changes the terminal to a dual-end invariant:

```text
CUR0 coherent source state
+ A0/C0/G0 party-side materialization
+ identical endpoint readbacks
+ open-verdict nonparty verification
= dual-end green
```

PEACH remains transport-only. Counterparty materialization is an authenticated, effectful party CAS. Audit/certification cannot manufacture the missing subjects.

## Use

1. Copy the whole directory or its deterministic archive to the CUR0 task window.
2. Paste `execution/PASTE_THIS_TO_CUR0.v4.md` to CUR0.
3. CUR0 runs `node bin/verify-package.mjs` before using any work order.
4. CUR0 creates one durable run with `node bin/bootstrap-cur0-v4-run.mjs --target <target>`.
5. CUR0 generates the operation inventory with `node bin/create-live-adapter-skeleton.mjs --output <run>/LIVE_ADAPTER.v4.json`, implements every operation against authenticated stores/channels, validates it against `contracts/CUR0_LIVE_REPAIR_ADAPTER.v4.schema.json`, and runs `node bin/run-cur0-v4-waves.mjs --run <run> --adapter <run>/LIVE_ADAPTER.v4.json`.
6. CUR0 does one comprehensive RCA, repairs the authoritative leaf, materializes all three counterparty endpoints, obtains same-schema readbacks, and requests open-verdict verification.
7. The wave engine may claim green only when `bin/validate-completion-bundle.mjs --run <run-dir>` passes.

## Evidence discovery

The package does not pretend that G0's sealed artifacts are present in this workspace. `execution/EVIDENCE_DISCOVERY_AND_SINGLE_RCA_PROTOCOL.v4.md` requires CUR0 to locate and hash the actual run/iCloud/root-owned artifacts or request exact bytes from their issuing root. Dependency digest prefixes are leads, never accepted pins.

## Effect boundary

The package bytes themselves create zero live effects. The enclosed direct Owner order affirmatively authorizes the bounded handshake/custody repair effects when executed by authenticated roots. It does not authorize deployment, signing, funding, broadcast, public RPC, credential export, or unrelated custody changes.

## Terminal states

```text
CUR0_THREE_ROOT_DUAL_ENDPOINT_HANDSHAKES_AND_CUSTODY_GREEN
QUARANTINED_OR_BLOCKED_WITH_EXACT_EVIDENCE
IMPLEMENTATION_REQUIRED_CONTINUE
```

`IMPLEMENTATION_REQUIRED_CONTINUE` is not a terminal excuse: CUR0 implements missing in-scope machinery and resumes the same journal. Final adverse verification is bounded to two attempts per pair in one run.
