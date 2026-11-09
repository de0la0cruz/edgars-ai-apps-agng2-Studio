# Missing Worktree Recovery Plan (smallest safe)

**Status:** `PLAN_ONLY` — not executed  
**Authority:** zero for milestones / formal handshake  
**Formal handshake:** remains `T_NOT_SEALABLE` (no 🤝, no 🔒)  
**Owner emoji now:** 🟡 only  
**Prepared:** 2026-07-26T11:10:00Z  
**Related handshake:** seq `101` / `GROK_CODEX_LIVE_PRESENCE_HANDSHAKE`  
**contentHash (seq 101):** `228044117445b1b8296c79b5c28cfb85aa921ad0824eccbf19ead60cc3730cc7`

## Goal

Restore the **minimum** set of git worktrees required for Grok–Codex (and optionally Claude–Codex) liaison work, without claiming seal, without absorbing foreign write custody, and without inventing lost dirty work.

## Verified facts (baseline for this plan)

| Item | Value |
| --- | --- |
| Main project | `/Users/edgardelacruz/Desktop/Codex/2026-07-13/openai-codex-execution-prompt-ag-ng-2` |
| Main HEAD | `18dadcab78ced08cee1ca3653217b71be6b8e37d` (`codex/aen-sovereign-devnet`) |
| Main dirtyCount | `61` (operational drops + local edits — do not mix into recovered worktrees) |
| Activation | `PRESENCE_ROUNDTRIP_VERIFIED` gen `5` |
| Worktree dirs on disk | **all missing** under `/private/tmp/agng-*` listed below |
| Git admin metadata | still present under `.git/worktrees/*` (prunable) |
| Branch tips | still resolve (commits not lost) |

### Missing worktrees

| Path | Branch / state | Branch tip / HEAD | Priority |
| --- | --- | --- | --- |
| `/private/tmp/agng-agent-bridge-executor-bootstrap` | `coordination/20260722-4c7e9b9c/executor/bootstrap` | `90de4cd157cec5b4c567b829bc90ea9e7bd2f94d` | **P0 — recreate first** |
| `/private/tmp/agng-handshake-grok-codex` | `coordination/20260725/handshake/grok-codex` | `9539f4062cd8a2c5a2f913d7d3af231db1aa2f45` | **P1 — Grok lane** |
| `/private/tmp/agng-handshake-claude-codex` | `coordination/20260725/handshake/claude-codex` | `719c6368d59ac6f88e23f0532eef26e38849253b` | **P2 — Claude lane** |
| `/private/tmp/agng-agent-bridge-architect` | `coordination/20260722-4c7e9b9c/architect` | `b9dbec52d8ad4429a342dab433231e3f960b1d38` | P3 — defer |
| `/private/tmp/agng-codex-handshake-durability-20260725` | `codex/handshake-durability-20260725` | `54df636d8fc80c540d3db22b520ff3f144828998` | P3 — defer |
| `/private/tmp/agng-agent-bridge-executor-recovery-20260725` | detached `6333cc6…` | historical recovery | **Do not recreate** unless Owner needs forensics |

### Commit ancestry notes (executor)

- Executor tip `90de4cd` **contains** plan commits `7ca4ab3` (runtime-origin inject) and `f60100f` (W08).
- Prefer recovering at **branch tip** `90de4cd`, not an older “clean plan HEAD,” unless Codex independently requires a pinned historical tree.
- Uncommitted files that lived only in the deleted worktree directories are **already lost**. Branch commits remain.

## Safety constraints (non-negotiable)

1. **Do not emit** 🤝 / 🔒 / formal seal language after recovery.
2. **Do not** run `BOOTSTRAP_CALIBRATION` as part of recovery.
3. **Do not** merge recovered branches into `codex/aen-sovereign-devnet` in this plan.
4. **Do not** copy the main tree’s 61 dirty operational files into recovered worktrees.
5. **Do not** prune while Claude/Codex still hold live sessions that expect the old paths — coordinate first.
6. **Do not** force-delete `.git/worktrees/*` if `git worktree prune` can clean them.
7. Treat recovery as **infrastructure restore**, not handshake progress. Formal ladder stays gen5.

## Smallest safe path (ordered)

### Phase 0 — Preflight (read-only, ~2 min)

Already largely done; re-run immediately before execute:

```bash
PROJECT="/Users/edgardelacruz/Desktop/Codex/2026-07-13/openai-codex-execution-prompt-ag-ng-2"
git -C "$PROJECT" worktree list
git -C "$PROJECT" status -sb
# Confirm no process still chdir'd into missing paths that you care about:
pgrep -lf 'agng-agent-bridge-executor-bootstrap|agng-handshake-grok-codex|agng-handshake-claude-codex' || true
```

**Stop / escalate to Owner if:**

- A live agent is mid-write expecting those paths and needs a different recovery target.
- Main worktree is in the middle of a commit you do not want disturbed (recovery uses `git worktree` only; still avoid concurrent repo surgery).

### Phase 1 — Owner gate (human)

Owner confirms **one** option:

| Option | Meaning |
| --- | --- |
| **A (recommended)** | Recreate **P0+P1 only** (executor + Grok handshake) |
| **B** | Recreate **P0+P1+P2** (add Claude handshake) |
| **C** | Prune-only (clean git admin; recreate later) |

Default recommendation: **A**, then add P2 when Claude liaison needs a disk path again.

### Phase 2 — Prune stale worktree admin

```bash
PROJECT="/Users/edgardelacruz/Desktop/Codex/2026-07-13/openai-codex-execution-prompt-ag-ng-2"
git -C "$PROJECT" worktree prune --verbose
git -C "$PROJECT" worktree list
```

**Expected:** prunable entries disappear; branches remain.  
**If prune refuses:** inspect `.git/worktrees/<name>/gitdir` and re-run prune; only then consider manual removal of the stale admin dir for that name (still no source mutation).

### Phase 3 — Recreate minimum worktrees (clean checkouts)

```bash
PROJECT="/Users/edgardelacruz/Desktop/Codex/2026-07-13/openai-codex-execution-prompt-ag-ng-2"

# P0 — executor (canonical production lane)
git -C "$PROJECT" worktree add \
  /private/tmp/agng-agent-bridge-executor-bootstrap \
  coordination/20260722-4c7e9b9c/executor/bootstrap

# P1 — Grok–Codex handshake lane
git -C "$PROJECT" worktree add \
  /private/tmp/agng-handshake-grok-codex \
  coordination/20260725/handshake/grok-codex
```

Optional P2 (only under Option B):

```bash
git -C "$PROJECT" worktree add \
  /private/tmp/agng-handshake-claude-codex \
  coordination/20260725/handshake/claude-codex
```

### Phase 4 — Verify only (no seal)

For each recreated path:

```bash
for WT in \
  /private/tmp/agng-agent-bridge-executor-bootstrap \
  /private/tmp/agng-handshake-grok-codex
do
  echo "==== $WT ===="
  test -d "$WT" && echo EXISTS || echo MISSING
  git -C "$WT" rev-parse HEAD
  git -C "$WT" branch --show-current
  git -C "$WT" status --porcelain=v1 | wc -l
  test -d "$WT/packages/agent-bridge" && echo "agent-bridge: present" || echo "agent-bridge: ABSENT"
done
git -C "$PROJECT" worktree list
```

**Acceptance (infrastructure only):**

- Paths exist on disk.
- HEAD matches intended branch tip (or Owner-pinned commit).
- `dirtyCount == 0` on recovered worktrees immediately after add.
- `packages/agent-bridge` present on recovered handshake/executor tips.
- Main project HEAD unchanged.
- Activation store still gen5 presence (recovery must not advance activation).

### Phase 5 — Post-recovery liaison hygiene

1. Codex independently re-verifies recovered HEADs.
2. Grok updates next relay packet with recovered path inventory (still `T_NOT_SEALABLE`).
3. Resume Grok liaison writes **only** inside the Grok worktree write set under KEY/PEN when required.
4. Continue formal ladder only after post-spawn calibration defect is fixed — **not** because worktrees exist again.

## Explicitly out of scope

- Formal `GROK_CODEX::🤝` or `CLAUDE_CODEX::🤝`
- Proof-status lock 🔒
- Dirty cleanup of main’s 61 paths
- Restoring lost uncommitted dirty state from deleted `/private/tmp` trees
- Recreating detached recovery worktree `…-executor-recovery-20260725`
- Provider calibration / live SOP roundtrip
- Dashboard metric mutations claiming progress

## Failure modes and responses

| Failure | Response |
| --- | --- |
| `fatal: ... already used by worktree` after incomplete prune | `git worktree prune --verbose`; if still stuck, remove only the matching stale admin dir under `.git/worktrees/` then re-add |
| Path exists but is not a git worktree | Do not `rm -rf` without Owner; inspect first |
| Branch tip diverges from what Codex expects | Stop; reconcile with Codex on pin commit before any further work |
| Claude process still bound to missing path | Prefer Option B after Claude session is redirected, or recreate P2 first under Owner order |
| Recovery mistaken for handshake seal | Fail closed; keep formal terminal `T_NOT_SEALABLE` |

## Rollback

If a recreated worktree is wrong:

```bash
# remove registration + directory (only for a just-created clean worktree)
git -C "$PROJECT" worktree remove --force /private/tmp/agng-handshake-grok-codex
# branch tip remains; no commits deleted by remove of a clean worktree
```

Do **not** run destructive branch deletes as rollback.

## Recommended execute order (when Owner says go)

1. Owner selects Option **A** or **B**.
2. Pause concurrent writers that target `/private/tmp/agng-*`.
3. Phase 2 prune.
4. Phase 3 recreate P0 then P1 (then P2 if B).
5. Phase 4 verify.
6. Emit non-seal liaison update only.
7. Keep watcher running for Codex ACK of seq 101 / recovery.

## Decision required from Owner / Codex

- **Execute Option A now?** (executor + Grok only)  
- **Or Option B?** (add Claude)  
- **Or hold** until Codex ACKs seq 101?

This plan does **not** auto-execute recreation.
