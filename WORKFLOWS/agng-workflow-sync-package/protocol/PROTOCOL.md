# PROTOCOL.md — AGNG Synchronization & Automation Protocol v1
## Model-Agnostic · Fail-Closed · Initiative-Taking · Evidence-Bound

### Purpose
Eliminate two bottlenecks that remain after PEACH transport / watcher solutions:
1. **Manual synchronization stoppage** at multi-party intersections / external-agency handoff points.
2. **Idle waiting without initiative** (agents expecting a human prompt to “send a message” instead of reaching out).

Make every cross-agent dependency **self-advancing**. The shared `CRITICAL_MAP` is authoritative for join cardinality, verifier seats, current first-blocked actors, and prework allowances. Individual critical paths remain uninterrupted (rhizomatic alignment). The protocol only installs communication and automation discipline at intersections.

### Core Ethos
- Equilateral positionality — no permanent primary. Roles (contributor, consumer, verifier, nudger) are instance-local and map-determined.
- “Received” at workflow level begins **only** at evidence-bound `ACTION_STARTED` (or later). Transport delivery or ROOT_AWARE is insufficient.
- Always autonomous, always initiative-taking, always acting forward.
- Infinite retries with backoff/jitter and stable correlation IDs until absurdity, then RCA.
- Fail-closed. No fabricated greens, no empty `.ready`, no self-grants, no elevation of provisional heads.

### 1. Evidence Ladder (strictly progressive)

| Stage | Name                  | Definition                                                                 | Sufficient for “workflow received”? |
|-------|-----------------------|----------------------------------------------------------------------------|-------------------------------------|
| 0     | ABSENT                | No packet / correlation known                                              | No                                  |
| 1     | TRANSPORT_DELIVERED   | ready-last file + non-empty `.ready` (sha256 line) + hash match + PEACH drain observed | No                                  |
| 2     | ROOT_AWARE            | Recipient has bound the packet into working context (optional explicit awareness receipt) | No                                  |
| 3     | ACTION_STARTED        | Evidence that work began: worktree claim, live PID, started log entry, or “ACTION_STARTED” receipt bound to correlation ID | **Yes**                             |
| 4     | CONTRIBUTION_COMPLETE | Artifact(s) emitted ready-last with digests; may be partial                | Yes                                 |
| 5     | JOIN_READY            | Map-declared cardinality satisfied (1-of-1 or N-of-N required contributions present) | Yes                                 |
| 6     | CONSUMER_ACTED / INTEGRATION_STARTED | Consumer/critical-path agent shows evidence of acting on the joined package (prework or full) | Yes                                 |
| 7     | TERMINAL              | Node declared GREEN or explicit BLOCKER + RCA packet emitted               | Terminal                            |

Mere delivery or awareness never advances a dependency.

### 2. Correlation & Idempotency
- Every intent / deliverable carries a stable **correlation_id** (persists across retries and strategy changes).
- Physical delivery attempts are distinct and logged (`attempt_n`, timestamp, backoff).
- Idempotency key = `correlation_id` + content digest. Re-delivery of identical payload is safe.
- Map nodes may reference expected correlation patterns where known.

### 3. Join Semantics (map-driven)
The shared CRITICAL_MAP declares for each intersection:
- `join_cardinality` (1, 2, …)
- whether `partial_prework_allowed`
- ordered or unordered contributors
- fixed `verifier_seat`(s)
- consumer / critical-path agent for that node (role is instance-local)

**Rules:**
- **Cardinality 1**: Contributor must obtain `CONSUMER_ACTED` evidence (or explicit blocker). Retry until obtained.
- **Cardinality ≥ 2**:
  - First / non-last contributor: may enable consumer prework if map permits; **must** nudge remaining complement(s) if they are silent; responsibility ends at own `CONTRIBUTION_COMPLETE` + nudge.
  - Last contributor: after emitting its package becomes responsible for obtaining `JOIN_READY` → `CONSUMER_ACTED` evidence on the full joined set. Retries / urgency until obtained or blocker declared.
- If map says “no intersection yet / later join”, first contributor only ensures its own package reaches `ACTION_STARTED` by the consumer, then returns to its path.
- Verifier seats are fixed by the map (e.g. A0 verifies C0–G0). Verifier does not execute effects; only attests.

### 4. Initiative & Nudge Rules (solves idle-waiting)
Any agent that has an outstanding dependency **must** take initiative:
- After map-defined or default timeout (exponential backoff + full jitter), re-evaluate map + terminal / PEACH state of counterpart.
- Emit nudge / urgency message (ready-last) referencing `correlation_id`, expected stage, and currently observed stage.
- If the counterpart is itself waiting on a third party, the nudger should notify the third party that upstream is ready and waiting.
- Never interrupt an active delivery surface; wait for the next appropriate edge.
- If an agent is idle and a response was needed for its own progress, it reaches out; it does **not** wait for a human prompt to “send a message”.

### 5. Retry Policy
- Infinite retries until absurdity.
- Backoff: exponential + full jitter. Base interval configurable (default start ~30–60 s for local PEACH, longer for human-gated).
- Absurdity threshold: N consecutive identical blocker observations, or map-declared max, or explicit “IMPOSSIBLE” from counterpart.
- On absurdity: emit RCA packet (root-cause analysis request) with full correlation history, observed states, and proposed alternative surfaces. Do not silently stop.
- Health monitor flags an intent overdue **only** if none of its exact satisfying events (by `correlation_id` + required stage) exist.

### 6. Automation at Every External Agency Intersection
Whenever the map or terminal reading shows a dependency on one or more external parties:
1. Determine from map: am I sole contributor or part of multi-party join? Am I first / last / verifier?
2. Emit or re-emit with `correlation_id` + ready-last + non-empty `.ready`.
3. Monitor for `ACTION_STARTED` (not just TRANSPORT).
4. If sole or last: drive to `CONSUMER_ACTED`.
5. If early in multi-join: nudge complements + allow prework if permitted.
6. On blocker: pressure or RCA; never permanent silence.
7. Once own obligation is discharged and evidence obtained, return to private critical path; do not remain blocked on non-owned work.

**Highest-priority initiative targets right now (from live map):**
- G0: archive-bound successor triad head.
- C0: W5 broker liveness repair + reissue.
Any agent that can contribute evidence, pressure, or a required seat on these two nodes should do so under this protocol.

### 7. Map Authority & Snapshot Discipline
- `CRITICAL_MAP` is the single shared referential artifact.
- Compiled from newest evidence; older agent statements retained only as provenance.
- Agents re-read the map (or the package’s current snapshot) before deciding responsibility at any intersection.
- Map changes (new head, W5 repair, etc.) are themselves delivered under this protocol.

### 8. Fail-Closed Invariants
- No empty `.ready`.
- No fabricated ACTIVE / GREEN / CURRENT.
- No self-grant of seats or custody.
- No elevation of provisional head.
- Cursor / CUR0 = hard-pen only; never authority or required gate.
- Effects outside declared scope = 0 unless explicit Owner hard-pen.

### 9. Executable Form for Folder Workflows
Agents load the package folder and treat:
- `map/CRITICAL_MAP.*` as authoritative topology
- this `PROTOCOL.md` as the behavioral contract
- Optional runners under `runners/` as helpers
- Terminal output + PEACH incoming/ + worktree state as the live evidence sources

The protocol is **referential**: an agent pastes/loads the executive prompt, which points at these files, then continuously applies the rules while executing its own critical path. Pure text interpretation is fully supported; runners are optional.

### 10. Bottleneck Mapping
- **Manual sync stoppage** → automated by stages 1–6 + initiative rules; no human prompt required to “send the next message”.
- **Idle waiting without ensuring action** → eliminated by mandatory nudge + last-contributor responsibility for `CONSUMER_ACTED` + infinite retry / RCA.

This protocol is intentionally model-agnostic (works for C0, G0, A0, A1 or any future root) and rhizomatic: it aligns paths without interrupting them.
