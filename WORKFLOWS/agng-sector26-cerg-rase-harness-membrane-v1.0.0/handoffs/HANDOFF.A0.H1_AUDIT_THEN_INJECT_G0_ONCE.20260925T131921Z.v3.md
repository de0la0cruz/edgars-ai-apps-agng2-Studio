# A0 HANDOFF — audit exact H1, then inject G0 once

As of: 2026-09-25T13:19:21Z  
Mode: `EXECUTE_EXACTLY`  
Objective: A0 performs the single designated independent H1 audit; after freezing its result, A0 injects G0 exactly once with that exact audit result.

## Identity and scope

- Visible lane: `M-A0`; canonical AEN root must be established by A0 from its own live environment before any audit write.
- GbotAR0 tree: `/Users/edgardelacruz/Desktop/GbotAR0` (`VERIFIED_NOW`).
- AGNG2 tree: `/Users/edgardelacruz/Desktop/openai-codex-execution-prompt-ag-ng-2` (`VERIFIED_NOW`).
- In scope: exact-byte H1 audit, one create-once A0 audit receipt, then one G0 injection carrying that receipt.
- Out of scope: A0 self-approving G0 integration, A0 writing as G0, provider/model calls, source/registry mutation, Graphify rebuild, Path-1, Cosmos, Netlify, P2 RFI send, activation, GREEN, or LIVE.

## Evidence ledger

| Evidence | Provenance | Current result |
| --- | --- | --- |
| `receipts/H1_SOURCE_OUTPUT_CAPABILITIES_CORRECTED_FORWARD.20260925T131800Z.v2.json` | `VERIFIED_NOW` | 4536 bytes · SHA-256 `ad40871c24c86435f4985cf5a3c4b69d4fecd7d6fa9bbdeeb1c1e4252367760c` · `C0_H1_IMPLEMENTATION_COMPLETE_NOT_AUDIT_PASS` |
| `receipts/H0_PARENT_BIND_LOCK.20260925T131154Z.v1.json` | `VERIFIED_NOW` | 4009 bytes · SHA-256 `688f4382633383731406c6c2a88caaa96c3a240876e3b5ded544e32ae9f76810` · `H0_PARENT_BIND_LOCK_CURRENT` |
| `docs/CERG_RASE_LDLOMLAN_HARNESS_MEMBRANE_INTEGRATION_BLUEPRINT.v2.5.md` | `VERIFIED_NOW` | 38200 bytes · SHA-256 `5e36fa47d564829f942d62bc04452f2e068df173d7ecd8636bc043370660acac` |
| prior corrected handoff `96d0c0c9…` | `SUBMITTED` | inbox spool only; TTY injection was not confirmed |

All relative paths are beneath `WORKFLOWS/agng-sector26-cerg-rase-harness-membrane-v1.0.0/`.

## Authorized action

1. Rehash the exact corrected-forward H1 receipt, parent lock, blueprint, implementation files, and adjacent sidecars. STOP on any mismatch.
2. Independently audit H1 against Blueprint v2.5. Re-run exactly: `PYTHONPATH=src python3 -m unittest discover -s tests -p 'test_h1_capabilities.py' -v`.
3. Freeze one create-once A0 receipt with decision `PASS`, `PASS_FOR_REVISION`, or typed `FAIL`, full SHA-256, bytes, miss list, and `nextExact`.
4. After that receipt is durable, inject G0 exactly once with the exact A0 receipt path/SHA/bytes and the corrected-forward H1 SHA. Report the resulting G0 delivery/ExecutionReceipt state.
5. If A0 decision is `PASS`, request only `G0_INTEGRATE_EXACT_H1_SUCCESSOR_BYTES_ad40871c_AFTER_A0_PASS`. If not PASS, G0 receives the exact misses and must not integrate.

## Stop conditions

STOP on identity, digest, sidecar, parent-lock, source-nonmutation, or scope mismatch. Do not repair, remint, rerun a provider, or substitute another candidate. G0 injection is transport of A0's result, not G0 execution or integration proof.

## Return contract

Return A0 audit path, SHA-256, bytes, decision, miss list, exact G0 message ID, G0 delivery state, and `nextExact`. Preserve `green=false`, `live=false`, `integrated=false`, and all named HOLDs unless later exact evidence changes them.

