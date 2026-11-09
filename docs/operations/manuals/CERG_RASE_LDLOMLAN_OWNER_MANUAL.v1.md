# CERG-R(ASe)LDLOMLAN Owner Manual

Version: 1.0.0  
Product runtime: CERG-R(ASe)LDLOMLAN v2.7.0  
Command face: `./bin/cerg`  
Status as measured 2026-09-17: `GREEN/LIVE` on boot `7BCD2D40-8BF6-4076-B353-D34B39BE078A`

## 1. What the playable structure is

CERG-R(ASe)LDLOMLAN is a resumable, evidence-bound control surface for one
bounded Sector 13 run. It takes an exact RunPlan and operator case, creates an
immutable checkpoint chain under `GENERATIONS/RLDLOMLAN`, consumes exact
evidence descriptors in causal order, and opens a result only after five lens
results, one candidate, one designated audit, and one G0 registration agree by
digest.

The face coordinates evidence. It does not impersonate C0, A0, G0, or a
producer; mint admission or custody; convert `RECEIVED` into execution; promote
a candidate to canon; or write source/registry bytes.

## 2. Current live activation

Use this exact activation until a later create-once successor is selected:

```text
path: /Users/edgardelacruz/Desktop/openai-codex-execution-prompt-ag-ng-2/.agng/state/G0/s13b/LIVE_SECTOR13_G_RAG_OP_CONSTITUTIONAL_CORE.20260917T121232Z.v1.json
sha256: 1ea662d9b2a28ceaf1911c5c454a3886da011f10037c0bfc8939901582c6789c
bytes: 12949
token: LIVE_SECTOR13_G_RAG_OP_CONSTITUTIONAL_CORE
```

The record carries 18 applicable v2.7.0 activation gates. Its
`all23GatesPass=true` field is an explicitly documented compatibility alias for
the current verifier; it does not claim that v2.7.0 has 23 gates.

Always run `doctor` before a new operating session. A reboot, changed record,
or wrong digest blocks the product before a checkpoint is written.

## 3. Owner quick start

Run from the repository root:

```bash
cd /Users/edgardelacruz/Desktop/openai-codex-execution-prompt-ag-ng-2

CERG_ACTIVATION="$PWD/.agng/state/G0/s13b/LIVE_SECTOR13_G_RAG_OP_CONSTITUTIONAL_CORE.20260917T121232Z.v1.json"
CERG_ACTIVATION_SHA="1ea662d9b2a28ceaf1911c5c454a3886da011f10037c0bfc8939901582c6789c"
CERG_GENERATIONS="$PWD/GENERATIONS/RLDLOMLAN"

./bin/cerg face
./bin/cerg doctor \
  --activation-record "$CERG_ACTIVATION" \
  --activation-sha256 "$CERG_ACTIVATION_SHA"
```

The healthy doctor terminal is:

```text
CERG_PRODUCT_DOCTOR_PASS
```

Anything else is a stop condition. Do not substitute another activation path
or digest merely to make doctor pass.

## 4. Inputs for a new run

A new run requires two frozen JSON files.

### 4.1 RunPlan

The plan must validate against:

```text
WORKFLOWS/agng-sector13-g-rag-op-constitutional-v2.7.0-cerg-full-run-product/
  schemas/playable-run-plan.v1.schema.json
```

It binds all 19 required fields, including the request, source selection, live
registry, component lock, routing, roles, G0 custody/currentness, resource
profile, five-lens evidence contract, one-auditor contract, limits, output root,
acceptance conditions, and no-effect boundaries.

Use the prior canary plan only as a shape reference:

```text
.agng/state/c0/s13/cerg-v270-activation-20260917T114002Z/
  V270_CANARY_RUN_PLAN.v1.json
```

Do not copy its expired admission, currentness, resource, or run bindings into
a new run. A fresh run needs fresh exact pins.

The plan's `output.resolved_run_root` must resolve strictly beneath:

```text
/Users/edgardelacruz/Desktop/openai-codex-execution-prompt-ag-ng-2/GENERATIONS/RLDLOMLAN
```

Recommended layout:

```text
GENERATIONS/RLDLOMLAN/<wave-set-id>/<run-id>/
```

### 4.2 Operator case

The case has exactly four fields:

```json
{
  "schema": "agng.sector13.operator-case.v1",
  "run_id": "<same-run-id-as-plan>",
  "case_id": "<stable-case-id>",
  "question": "<the bounded owner question>"
}
```

The `run_id` must equal the plan's `run_id`. Once checkpoint 000 exists, the
run cannot be rebound to a different plan or case.

## 5. The whole-structure command

With fresh plan and case paths:

```bash
CERG_PLAN="/absolute/path/to/RUN_PLAN.json"
CERG_CASE="/absolute/path/to/OPERATOR_CASE.json"

./bin/cerg run \
  --activation-record "$CERG_ACTIVATION" \
  --activation-sha256 "$CERG_ACTIVATION_SHA" \
  --generation-root "$CERG_GENERATIONS" \
  --plan "$CERG_PLAN" \
  --case "$CERG_CASE"
```

This is the reusable one-command entry point. On its first invocation it:

1. verifies the activation digest, live predicates, and current boot;
2. validates the strict RunPlan and operator case;
3. confirms the resolved run root is inside `GENERATIONS/RLDLOMLAN`;
4. writes create-once `checkpoint-000.json`; and
5. ingests every exact evidence descriptor presently available in causal order.

If no fresh admission descriptor exists, the normal result is:

```text
terminal: CERG_FULL_RUN_WAITING
stage: PLAN_READY
named_waits: [ADMISSION]
exit code: 3
```

Waiting is a successful, fail-closed checkpoint—not a product failure.

## 6. Run directories

Unless overridden, the face derives:

```text
<run-root>/
  00-control/sector-13b/cerg-face/
    checkpoint-000.json
    checkpoint-001.json
    ...
    evidence/
      <descriptor>.json
```

Every checkpoint is create-once and points to its predecessor. The face
revalidates referenced plan, case, evidence, artifacts, digests, byte counts,
run identity, stage, and bindings whenever it reads the chain.

## 7. Evidence sequence

Evidence descriptors use schema `agng.sector13.operator-evidence.v1` and exact
fields `schema`, `run_id`, `kind`, `status`, `artifact`, and `bindings`.

| Order | Kind | Required status |
| --- | --- | --- |
| 1 | `ADMISSION` | `ADMITTED` |
| 2 | `RESULT_REGISTRY` | `ACCEPTED` |
| 2 | `RESULT_EXCHANGE` | `ACCEPTED` |
| 2 | `RESULT_ASTSP` | `ACCEPTED` |
| 2 | `RESULT_SSE` | `ACCEPTED` |
| 2 | `RESULT_RASE_SPARK` | `ACCEPTED` |
| 3 | `CANDIDATE` | `PROPOSED_NOT_CANONICAL_NOT_APPROVED` |
| 4 | `AUDIT` | `PASS` |
| 5 | `REGISTRATION` | `G0_REGISTERED_PROPOSED_NOT_CANONICAL_NOT_APPROVED` |

The five results may arrive in any order within their barrier. Candidate,
audit, and registration are strictly ordered.

`AUDIT.bindings.candidate_sha256` must bind the exact candidate. Registration
must bind both `candidate_sha256` and `audit_sha256`. Each artifact reference is
an absolute path plus exact SHA-256 and byte count.

The face discovers `*.json` descriptors whose schema and `run_id` match. File
presence alone is not evidence: every descriptor and artifact is revalidated.

## 8. Continue, inspect, and finish

### Continue with the same one-command form

Re-run the exact `./bin/cerg run ...` command after new evidence lands. It is
idempotent and resumes the same checkpoint chain.

### Explicit resume

```bash
./bin/cerg resume \
  --activation-record "$CERG_ACTIVATION" \
  --activation-sha256 "$CERG_ACTIVATION_SHA" \
  --generation-root "$CERG_GENERATIONS" \
  --state-root "/absolute/run-root/00-control/sector-13b/cerg-face" \
  --evidence-root "/absolute/run-root/00-control/sector-13b/cerg-face/evidence"
```

### Read status

```bash
./bin/cerg status \
  --activation-record "$CERG_ACTIVATION" \
  --activation-sha256 "$CERG_ACTIVATION_SHA" \
  --generation-root "$CERG_GENERATIONS" \
  --state-root "/absolute/run-root/00-control/sector-13b/cerg-face"
```

### Open the completed result

```bash
./bin/cerg result \
  --activation-record "$CERG_ACTIVATION" \
  --activation-sha256 "$CERG_ACTIVATION_SHA" \
  --generation-root "$CERG_GENERATIONS" \
  --state-root "/absolute/run-root/00-control/sector-13b/cerg-face"
```

`result` opens only a `COMPLETE` chain. Its output remains explicitly
noncanonical and unapproved even when the designated audit passed and G0
registered it.

## 9. State machine

```text
PLAN_READY
  waits: ADMISSION
    |
    v
ADMITTED_WAITING_RESULTS
  waits: any missing REGISTRY / EXCHANGE / ASTSP / SSE / RASE_SPARK
    |
    v
EVIDENCE_BARRIER_CLOSED_WAITING_CANDIDATE
  waits: CANDIDATE
    |
    v
CANDIDATE_READY_WAITING_AUDIT
  waits: AUDIT
    |
    v
AUDIT_PASSED_WAITING_REGISTRATION
  waits: REGISTRATION
    |
    v
COMPLETE
```

## 10. Export is a separately guarded write

`export` is not part of ordinary read/control operation. It is the sole
`G0_GUARDED_WRITE` command on the product board and requires an exact B3 write
plan, live G0 currentness, a consumable writer lease/custody chain, Neo4j
credentials, and a lawful create-once destination:

```bash
./bin/cerg export \
  --activation-record "$CERG_ACTIVATION" \
  --activation-sha256 "$CERG_ACTIVATION_SHA" \
  --config /absolute/path/to/runtime.toml \
  --snapshot-id '<exact-snapshot-id>' \
  --dest "$CERG_GENERATIONS/<wave-set-id>/<run-id>/01-rase-export/sector-13b-witness/<name>.json" \
  --write-plan /absolute/path/to/B3_STORE_WRITE_PLAN.json
```

Only MINI/G0 may perform this write. Do not use `--allow-incomplete` in routine
operation; it relaxes the five-evidence-class requirement and needs separate,
explicit authority.

## 11. Exit codes and terminals

| Exit | Meaning |
| --- | --- |
| `0` | Command completed for its exact scope. |
| `2` | `CERG_PRODUCT_BLOCKED` or another fail-closed command error. |
| `3` | `CERG_FULL_RUN_WAITING`; checkpoint is valid and named evidence is still required. |

Important terminals:

- `CERG_PRODUCT_DOCTOR_PASS` — activation and current boot verified.
- `CERG_FULL_RUN_WAITING` — valid checkpoint with named waits.
- `CERG_FULL_RUN_COMPLETE` — exact evidence chain is complete.
- `B9_OPERATOR_STATUS` — read-only current stage report.
- `B9_RESULT_OPENED_FROM_EXACT_REGISTERED_CANDIDATE` — completed result opened.
- `CERG_PRODUCT_BLOCKED` — stop and reconcile the exact error.

## 12. Recovery rules

- Interruption: rerun the identical `run` command or use `resume` with the same
  roots. Never create a replacement run ID merely because the process stopped.
- Identical evidence: read-only no-op; no duplicate checkpoint.
- Changed evidence at an existing kind: conflict and stop.
- Wrong run ID or out-of-order evidence: reject before successor checkpoint.
- Changed plan/case: reject; create a genuinely new run instead.
- Stale activation after reboot: obtain a new exact activation successor; do
  not edit the old record.
- Corrupt checkpoint: preserve it and reconcile from the last verified
  predecessor. Do not rewrite history.
- Source or registry drift: stop. A downstream success cannot waive drift.

## 13. What GREEN/LIVE means—and does not mean

The v2.7.0 command surface, exact activation, current-boot doctor, owner-selected
canary, designated A0 audit, and G0 registration are GREEN/LIVE.

That does not pre-authorize a future run's admission, producer calls, result,
export, Path-1 effect, publication, or canon promotion. Each new run must carry
its own current plan, admission, evidence, audit, and registration chain.

The first fresh admission-consuming run remains a separately observed
checkpoint. The product is ready to perform it lawfully; activation does not
pretend it already happened.

