# Fork A post-deployment software-custody assurance v3

This package begins only after the v2 public-deployment workflow has produced a verified `FORK_A_PUBLIC_DEPLOYMENT_GREEN_SOFTWARE_ONLY_CUSTODY` result. It converts the temporary execution posture into a durable software-only custody program without inventing a hardware dependency or falsely calling a policy broker “multisig.”

## Two honest modes

1. `ADDRESS_PRESERVING_ENCRYPTED_KEYRINGS_WITH_POLICY_QUORUM` — the immediate required fast path. It preserves the five accepted Step-1 addresses, keeps `chainSignatureThreshold=1`, requires encrypted chain-native software keyrings and a software approval quorum, proves five live address matches and five challenge signatures, tests restart/recovery, and installs continuous drift monitoring. It is **not on-chain multisig**.
2. `TRUE_ON_CHAIN_SOFTWARE_MULTISIG_MIGRATION` — optional and dormant unless the Owner separately selects it. It requires the actual AGNG binary to prove compatible multisig keys/sign modes, creates new account addresses, repeats Steps 1, 3, and 4, and—because the chain is already live—also executes an admitted live-state migration or successor-chain cutover. Repeating genesis paperwork alone does not move live balances.

## Required predecessor

The package pins but does not embed:

- Step 5.5/public deployment v2 archive SHA-256 `6b532b61e60e9eb79b79412f24666e215480ffc22d5d87e0525ee554e9d83ade`;
- v2 manifest SHA-256 `e6239562fc576701db023c729332f0eca8472e47109c0c7982ad979c2c356709`.

Package verification is self-contained and does not fail because an external archive is absent. Execution must locate and verify the actual v2 result, focused custody receipt, Step-1 binding, Step-3 freeze, Step-4 acceptance, live genesis/app hash, binary, and current signer stores.

## Execute

1. Run `node bin/verify-package.mjs`.
2. Preinstall the dormant run with `node bin/bootstrap-post-deployment-run.mjs --output <new-run-directory>`.
3. Paste `PASTE_THIS_TO_G0_POST_DEPLOYMENT_CUSTODY.v3.md` into the authenticated G0 task window.
4. G0 runs the waves in `POST_DEPLOYMENT_SOFTWARE_CUSTODY_WAVES.v3.md`, the PEACH contract, and the machine order.
5. The fast path must be finalized with:

   ```sh
   node bin/finalize-post-deployment-custody.mjs \
     --manifest <POST_DEPLOYMENT_SOFTWARE_CUSTODY_MANIFEST.v3.json> \
     --evidence <POST_DEPLOYMENT_SOFTWARE_CUSTODY_EVIDENCE.v3.json> \
     --continuous-policy <CONTINUOUS_SOFTWARE_CUSTODY_ASSURANCE_POLICY.v3.json> \
     --output <sealed-output-directory>
   ```

6. If true multisig is later selected, validate its compatibility/migration plan with `bin/validate-true-multisig-plan.mjs --plan <json> --owner-selection <json> --output <new-directory>` before any new address or chain effect.

The package bytes have zero live effects. The direct Owner order authorizes the post-green fast path. It does not silently select or execute the optional address-changing multisig branch.
