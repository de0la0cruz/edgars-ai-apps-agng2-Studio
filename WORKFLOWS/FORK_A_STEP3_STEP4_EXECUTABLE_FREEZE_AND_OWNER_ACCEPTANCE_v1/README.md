# Fork A Steps 3–4 Executable Freeze and Owner Acceptance v1

This package directs the locally hosted AI to complete Fork A Step 3 as an executable, reproducible value-profile freeze and then materialize Step 4 as a detached Owner acceptance of the exact completed Step-3 bytes.

It is not a blank form package. It is an Owner-authorized source implementation and evidence order.

## Fixed objective

```text
STEP3_EXECUTABLE_FREEZE_GREEN
  -> STEP4_ACCEPT_EXACT_EXECUTABLE_VALUE_PROFILE_FREEZE_ONLY
  -> STEP5_READINESS_AND_SEPARATE_AUTHORIZATION_HANDOFF
```

The critical path remains the fastest truthful route from the existing local AGNG application to:

1. the separate `AGNG_AEN_VALUE_V1` ledger runtime;
2. an exact accepted genesis freeze;
3. a separately authorized Step-5 activation/cutover;
4. the locally hosted AI application using an authenticated server-side ledger bridge; and
5. a Netlify-hosted client and Supabase-backed application layer that never holds a chain signer or privileged secret in browser code.

## What the Owner authorizes

The Owner authorizes AI to act as the Owner's technical execution facility: inspect the real local repository, implement missing source, create hermetic tests and fixtures, build and run the loopback value chain, gather local calibration facts, seal provenance, independently audit the result, and create the exact Step-4 acceptance without requiring the Owner to operate developer tools or transcribe hashes.

The AI must still distinguish technical work from irreducible external confirmation. Missing code, wiring, test fixtures, local services, commands, evidence, or forms are implementation tasks. They are not Owner blockers.

Read [OWNER_DIRECT_EXECUTION_AUTHORIZATION_FORK_A_STEPS3_4.v1.md](OWNER_DIRECT_EXECUTION_AUTHORIZATION_FORK_A_STEPS3_4.v1.md) first.

## Run on the local computer

From the extracted package:

```sh
node bin/verify-package.mjs
node bin/bootstrap-local-run.mjs --target /absolute/path/to/the/real/agng/repository
```

The verifier prints a strict receipt. The bootstrap command verifies again and stores that receipt in a new target-repository run directory. It does not depend on the earlier three-pair schema archive, a sealed two-pair base, or any unbundled verification artifact.

The package includes the exact Step-1 v2 authorization archive and sidecar. If the completed Step-1 binding is not present locally, the AI executes that bounded order first and then resumes Step 3. The package does not fabricate a green Step-1 result or a missing Step-2 receipt.

Then give the generated `NEXT_LOCAL_AI_PROMPT.md` to the AI operating inside that repository. The AI must execute [FORK_A_STEP3_STEP4_MACHINE_ORDER.v1.json](FORK_A_STEP3_STEP4_MACHINE_ORDER.v1.json), not merely summarize it.

When Step 3 is actually green, the local AI runs:

```sh
node /path/to/this/package/bin/finalize-step3-step4.mjs \
  --target /absolute/path/to/the/clean/step3-freeze-worktree \
  --evidence /absolute/path/to/STEP3_EVIDENCE_INDEX.v1.json \
  --output /absolute/path/to/step3-step4-output
```

That command independently hashes every evidence file, validates the fixed profile/chain/green predicates, produces the completed Step-3 result, and materializes the Step-4 acceptance and detached checksums. It refuses to create Step 4 from a source-only or failing candidate.

## Non-effect and Step-5 boundary

Step 4 always records:

```text
install=false
start=false
sign=false
broadcast=false
cutover=false
public_rpc=false
funding=false
```

This does not end the critical path. After Step 4, the AI must immediately create the Step-5 readiness packet and continue all non-effect implementation/preflight work. Actual Step-5 cutover requires its own exact authorization record because Step 4 is deliberately not that authorization.

## Success conditions

Success is not “code written.” It is:

- `STEP3_EXECUTABLE_FREEZE_GREEN` with exact digests and independent audit;
- `ACCEPT_EXACT_EXECUTABLE_VALUE_PROFILE_FREEZE_ONLY` bound to those same bytes;
- zero secret material in public evidence;
- D1A unchanged and provably disjoint;
- no Step-5 live effect mislabeled as Step 4; and
- a complete Step-5 readiness handoff on the shortest remaining path to the live application.
