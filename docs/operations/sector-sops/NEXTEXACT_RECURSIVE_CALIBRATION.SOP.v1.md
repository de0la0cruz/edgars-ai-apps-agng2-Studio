# NEXTEXACT_RECURSIVE_CALIBRATION.SOP.v1

**Owner:** t2269u · **Kind:** Face/relay calibration law (not a ninth routine)  
**Seat:** Agentastic ag-ng-2 worktree is SoT for receipts; GbotAR0 front-run mirrors WT.

## Intent
`nextExact` must be re-derived every Face/relay turn **and** every lean look from live WT evidence. Face-chat memory alone is insufficient. Stale `NOW.json` without recompute is non-canonical.

## Inputs (all four, every turn)
1. **ACTIVE critical-path body/order** — C0 freeze map serial gates (e.g. `.agng/state/c0/s13/C0_T2263U_CRITICAL_PATH_MAP_AND_CURRENT_BINDINGS…`) + ACTIVE critical-map protocol bind when ACTIVE.
2. **Live receipts/context** — newest create-once lane receipts; honor `INJECTED≠DONE`, `QUEUED≠DONE`, `RECEIVED≠DONE`, `SPOOL_ONLY≠on-TTY`.
3. **ACTIVE critical map gates** — current gate (e.g. step 3 parallel closures vs step 4 J0); do not skip named Owner words.
4. **WT source** — `gbotar0 measure` / LATEST pins + `.agng/state/**` on Mini Desktop worktree.

## Algorithm (fail-closed)
1. Read ACTIVE path ordinal from freeze/bindings + any ACTIVE map registration/readback.
2. Collect newest receipts for open branches (3A/3B/3C/3D or later). Prefer lane `nextExact` / `missList` / `firstMiss` over Face narrative.
3. Rank Owner words: named HOLD/lift/seal/adopt from receipts beat chat. Never invent missing Owner words.
4. Emit one primary `nextExact` string + optional `namedGates[]` / `alsoNamed[]`.
5. Write identical bytes to:
   - `Desktop/GbotAR0/state/relay/front-run/NOW.json` (+ `.sha256`)
   - `Desktop/openai-codex-execution-prompt-ag-ng-2/.agng/state/relay/front-run/NOW.json` (+ `.sha256`)
6. Append JOURNAL line with `calibrationInputs` digests (receipt shas), not chat paraphrase.

## Laws
- Path-1 HOLD until product join honestly cleared (gate 6 only).
- Mini triad GREEN ≠ product GREEN.
- Do not invent DDB0799C lift, J0 seal, SUPABASE_APPLY, PATH1_START, SIGN, BROADCAST, NETLIFY, JOINED_PRODUCT accept.
- Partial historical Face stamp-without-recompute is **non-compliant** after t2269u.

## Gaps to name (examples)
- `S13A_C0_READBACK_PENDING`
- `DDB0799C_HOLD` → `OWNER_LIFT_DDB0799C_FOR_EXACT_S13B09_WRITE_FORWARD`
- `P9 RECEIPT_SUBJECT_MISMATCH` when receipt subject ≠ expected endpoint/workspace
- Lean STOP without WT recompute

## Verify
`NOW.nextExact` on GbotAR0 front-run **equals** WT relay front-run; both cite latest receipt shas; SOP sha pinned in Owner stamp / front-run pin.

Not GREEN. Not LIVE. Not a remint.
