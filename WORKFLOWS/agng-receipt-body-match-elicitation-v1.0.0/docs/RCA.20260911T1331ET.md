# RCA — PLAY STOPPED 2026-09-11

Honest stop. green=false. No hollow OS. No overwrite. Calibrated below.

## What was already true

- GbotAR0 pwd `/Users/edgardelacruz/Desktop/GbotAR0` present (lens host).
- Live bind `config/worktree.bind.json` = `gbotar0.worktree.bind/1.0` · `control-tower-bind` · worktree already AGNG2. Create-once. Left untouched. Correct.
- Probe `config/probes/S_RECEIPT_BODY_MATCH.json` written create-once. Measure `BODY_MATCH_SOT_PRESENT_LOOK_ONLY`. Correct.

## Why scripts said MODULE_NOT_FOUND

1. **Cwd plane.** Prompt used repo-relative `WORKFLOWS/agng-receipt-body-match-elicitation-v1.0.0/scripts/…` from GbotAR0 pwd. Those files live in Mini AGNG2, not inside GbotAR0. Relative resolve from the lens = missing module.
2. **This Cursor Mini shell still cannot see `/Users/edgardelacruz/Desktop/GbotAR0`.** Two views of one Desktop. Do not treat Cursor-absent as “invent the OS.”
3. **seat-bind.mjs (old) would have overwritten** the live control-tower bind with schema `AGNG_GBOTAR0_WORKTREE_BIND_V1`. GbotAR0’s refuse to overlay look/dump/host/green onto it was the correct create-once hold. The script was the defect, not the stop.

Cite target `agng-sector13-does-not-exist/...` is *supposed* to be absent. That refuse never ran because the opener script never launched.

## Correction (done in package)

- `seat-bind.mjs` no longer writes `config/worktree.bind.json` if it exists. Successor sidecar only: `config/worktree.bind.LOOK-SEAT.v1.json`.
- Probe is create-once (no rewrite if present).
- look/open commands are **absolute** paths under Mini AGNG2.
- Next play: `cd` AGNG2, then run scripts. Do not run relative from GbotAR0.

## What “bound to Mini” now means

The control-tower bind already points at AGNG2. That hop is **done**. Remaining hop is LOOK play from AGNG2 cwd (open-body + look-match), plus optional sidecar. Not a remint of `worktree.bind.json`.
