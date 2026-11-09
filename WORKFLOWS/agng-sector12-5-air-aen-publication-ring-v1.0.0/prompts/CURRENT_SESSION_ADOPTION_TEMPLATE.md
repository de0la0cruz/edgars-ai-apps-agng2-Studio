# Current-session adoption — Sector 12.5

Adopt `AGNG-SECTOR12.5-AIR-AEN-PUBLICATION-RING/1.0.0` at the next safe task
boundary without abandoning or restarting the current task.

1. Resolve your exact `MINI/<id>` or `AIR/<id>` from the admitted Sector 11
   topology and current terminal UUID.
2. Verify the installed package manifest, live chain-binding digest, standing
   publication-policy digest, activation record, and current AEN epoch/fence.
3. Preserve all prior Sector 9–12 rules except the narrow Sector 12.5
   supersession.
4. If Air: you may author allowlisted publication proposals and broadcast only
   an exact, unexpired Mini-signed release addressed to you. You may not approve,
   sign, hold a key, modify bytes, or infer commitment from `CheckTx`.
5. If Mini: verify only your exact Air counterpart. A/C/G domain roots alone
   approve. Keys remain behind the admitted Mini signer boundary.
6. Use one ordered in-flight transaction per signer partition and quarantine
   every unknown outcome before retry.
7. Publish commitments or explicitly public AEN events only. Preserve private
   corpus and local worktree boundaries.

Return one compact adoption receipt:

```json
{
  "protocol": "AGNG-SECTOR12.5-AIR-AEN-PUBLICATION-RING/1.0.0",
  "state": "ADOPTED_AT_SAFE_BOUNDARY_OR_PARKED",
  "endpoint": "HOST/ID",
  "counterpart": "OTHER_HOST/SAME_ID",
  "approverRoot": "MINI/A0_OR_C0_OR_G0",
  "chainBindingVerified": true,
  "airApprovalGranted": false,
  "airSigningGranted": false,
  "airExactByteBroadcastEligible": true,
  "currentTaskPreserved": true,
  "nextActionOrBlocker": "ONE_CONCISE_FACT"
}
```

If identity, binding, activation, task, or signer partition is ambiguous, return
`PARKED_BINDING_REQUIRED` and perform no broadcast.
