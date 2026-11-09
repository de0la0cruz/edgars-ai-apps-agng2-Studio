# Instruction — play, do not only read

When a **new** receipt carries `BODY_MATCH_REQUIRED`:

1. Confirm pins (`bodyClass`, `workflowPackageId`, `workflowManifestSha256`, `successorClaim`). If missing → STOP. Do not guess.
2. Play:
   ```
   node WORKFLOWS/agng-receipt-body-match-elicitation-v1.0.0/scripts/look-match.mjs <claim.json>
   ```
3. Treat stdout as the match-receipt. Claimant bytes stay untouched.
4. `CORRESPONDS` is LOOK evidence, not GREEN, not inject, not may-act.
5. Mismatch → successor receipt / addendum / new package / SUCCESSOR map per seat index. Never overwrite sealed bytes.
6. If `SUCCESSOR` is present without `BODY_MATCH_REQUIRED` → do nothing with this apparatus.

On the Grok Bot box or Mini: after LOOK, if you opened search tabs or extra windows to do the compare, close them. Leave the match-receipt and the memory. Do not leave the desk dirty.
