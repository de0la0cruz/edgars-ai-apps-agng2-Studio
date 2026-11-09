# A0 designated independent audit — S26 H1 source/output capabilities

## Objective

Audit the exact C0 H1 successor bytes against Blueprint v2.5. Do not repeat H0's static attachment audit. Decide only whether this H1 slice satisfies its source/output capability contract and negative tests. A0 does not integrate, register, activate, or mint GREEN/LIVE.

## Authority and parent

- Owner lead: `/Users/edgardelacruz/Desktop/GbotAR0/state/owner/OWNER_DECISION_T2394U_C0_LEAD_FACE_TOWER_CG_R_MEMBRANE_V2_5.20260925T130158Z.v1.json` · SHA-256 `e5a03b5f8e571c985d7dc406c71fc5b18a84da5b1fec99b77170f66be64c4b86`
- Owner execute: `/Users/edgardelacruz/Desktop/GbotAR0/state/owner/OWNER_DECISION_T2395U_C0_EXECUTE_PARENT_LOCK_THEN_H1.20260925T130158Z.v1.json` · SHA-256 `1b87390b3431b024a831e7550add03114ea6af09fca3ff5a583cd7aff48e9ef5`
- Blueprint v2.5: `docs/CERG_RASE_LDLOMLAN_HARNESS_MEMBRANE_INTEGRATION_BLUEPRINT.v2.5.md` · SHA-256 `5e36fa47d564829f942d62bc04452f2e068df173d7ecd8636bc043370660acac`
- Parent lock: `receipts/H0_PARENT_BIND_LOCK.20260925T131154Z.v1.json` · SHA-256 `688f4382633383731406c6c2a88caaa96c3a240876e3b5ded544e32ae9f76810` · 4009 bytes
- H1 receipt: `receipts/H1_SOURCE_OUTPUT_CAPABILITIES.20260925T131352Z.v1.json` · SHA-256 `0e0cfe0e492312f846c71a5ea3fee171f1c21afc3ddb8b8080e404cb3c78fd09` · 4455 bytes

All relative paths above are beneath `WORKFLOWS/agng-sector26-cerg-rase-harness-membrane-v1.0.0/` unless absolute.

## Exact audit contract

1. Rehash every implementation file named in the H1 receipt and both receipt sidecars.
2. Re-run `PYTHONPATH=src python3 -m unittest discover -s tests -p 'test_h1_capabilities.py' -v` without importing or executing the reference attachment.
3. Verify constructor purity, nonempty frozen catalog requirement, unsupported-item retention, descriptor-safe traversal/symlink/race behavior, bounded `pread`, explicit UTF-8 byte offsets, create-once identical replay, changed-duplicate conflict, and no source writes.
4. Verify no active v2.7.0 predecessor or S13B v1 schema was changed by this slice.
5. Inspect for untested bypasses, especially path replacement, output-root aliasing, catalog identity drift, partial-write behavior, and accidental whole-source reads.
6. Return create-once `PASS`, `PASS_FOR_REVISION`, or exact typed `FAIL` with a miss list. A PASS authorizes only a G0 successor-integration request for these exact bytes.

## Negative boundaries

- Reference attachment is evidence only; do not import or execute it.
- No provider/model call, source write, registry write, Graphify rebuild, Path-1 action, Cosmos action, Netlify action, or P2 RFI send.
- `C0_H1_IMPLEMENTATION_COMPLETE_NOT_AUDIT_PASS` is not A0 PASS, admission, integration, activation, GREEN, or LIVE.
- G0 must not integrate until this exact audit closes PASS.

## Requested return

Create-once audit path, SHA-256, byte count, decision, miss list, and `nextExact`. If PASS: `C0_REQUEST_G0_INTEGRATE_EXACT_H1_SUCCESSOR_BYTES_AFTER_A0_PASS`. Otherwise: one bounded revision or exact stop, as the audit contract determines.

