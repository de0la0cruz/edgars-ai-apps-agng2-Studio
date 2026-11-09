# CERG-R(ASe)LDLOMLAN reusable full-run product blueprint

Status: IMPLEMENTED SOURCE SUCCESSOR / NOT YET RUNTIME-SELECTED  
Product name: **CERG-R(ASe)LDLOMLAN**  
Command face: repository-local `./bin/cerg`; installed console command `cergctl`  
Successor source: `WORKFLOWS/agng-sector13-g-rag-op-constitutional-v2.7.0-cerg-full-run-product`  
Predecessor: activated v2.6.1 constitutional core, preserved byte-for-byte

## 1. Purpose

The first source-to-product blueprint proved one playable unit:

```text
one question
  -> one frozen source/wave selection
  -> five exact lens results
  -> one governed candidate
  -> one designated independent audit
  -> one G0 registration
  -> one readable noncanonical result
```

That unit is now host-activated, root-audited, registered, and GREEN/LIVE under
the token `LIVE_SECTOR13_G_RAG_OP_CONSTITUTIONAL_CORE`. The remaining product
gap is operational reuse: a person should not edit checkpoints, manually order
evidence, or remember which low-level command follows which state.

This blueprint converts the playable unit into a reusable product face while
preserving every authority boundary that made the unit lawful.

## 2. Body and source calibration

The design is calibrated against four kinds of current evidence:

1. **Prior blueprint body** — the proposed RunPlan, exact five-result barrier,
   create-once effects, one revision, one designated audit, and G0 registration.
2. **Workflow body** — the selected v2.6.1 schemas, gateway, B4 runtime,
   B6 result reconciliation, B9 operator surface, B10 acceptance tests, and
   activation successor.
3. **Measured source** — `gragctl run` still stops with
   `FULL_PLAYABLE_RUNTIME_NOT_ADMITTED_B1_ONLY`; B9 `plan/status/resume/result`
   already provide the safe resumable substrate.
4. **Live record** — the exact Phase 7 activation has 23/23 gates PASS, A0
   audit PASS, G0 registration complete, `green=true`, `live=true`, and
   `path1Hold=false` on its bound boot.

The product therefore composes the proven B9 state machine rather than creating
a second orchestration engine. The activated v2.6.1 bytes are not edited.

## 3. Product contract

`./bin/cerg` is the repository-local human-facing command board for a reusable
run. The installed package exposes the identical board as `cergctl`:

```text
face     show commands and authority classes
doctor   verify exact activation digest, predicates, and current boot
run      initialize or advance one run from available exact evidence
status   show the newest verified checkpoint and named waits
resume   ingest newly arrived evidence and continue in causal order
result   open only the exact audited and G0-registered candidate
export   invoke the existing G0-guarded admitted-snapshot product export
```

The command board is a face, not a new authority source. It may create
run-local immutable control checkpoints. It may not mint leases, impersonate a
root, dispatch on behalf of an unadmitted party, infer execution from delivery,
promote a candidate to canon, or mutate the source/registry.

## 4. One-command behavior

The reusable one-command form is:

```bash
./bin/cerg run \
  --activation-record /absolute/path/to/LIVE_SECTOR13_G_RAG_OP_CONSTITUTIONAL_CORE.json \
  --activation-sha256 <exact-sha256> \
  --generation-root /absolute/project/GENERATIONS/RLDLOMLAN \
  --plan /absolute/path/to/run-plan.json \
  --case /absolute/path/to/operator-case.json
```

On first invocation it:

1. rehashes the exact activation record;
2. requires registered status, 23-gate PASS, root-audit PASS, GREEN/LIVE, and
   `path1Hold=false`;
3. compares the activation boot with the current host boot;
4. validates every strict RunPlan field and every bound artifact hash/size;
5. requires the resolved run root to lie beneath the one
   `GENERATIONS/RLDLOMLAN` physical tree;
6. writes the initial create-once checkpoint; and
7. consumes every available exact evidence descriptor in causal groups.

If evidence is absent, it returns `CERG_FULL_RUN_WAITING` plus the exact named
wait. Re-running the same command is the resume mechanism: it verifies the full
checkpoint chain and ingests newly arrived descriptors. If registration closes
the chain, it returns `CERG_FULL_RUN_COMPLETE` and the readable result.

This is appropriate for a distributed product. C0, G0, A0, and producer lanes
remain separate causal offices; the face automates their sequence without
collapsing their authority.

## 5. State machine

```text
PLAN_READY
  -> ADMITTED_WAITING_RESULTS
  -> EVIDENCE_BARRIER_CLOSED_WAITING_CANDIDATE
  -> CANDIDATE_READY_WAITING_AUDIT
  -> AUDIT_PASSED_WAITING_REGISTRATION
  -> COMPLETE
```

The five result waits are exact and unordered within their barrier:
`REGISTRY`, `EXCHANGE`, `ASTSP`, `SSE`, and `RASE_SPARK`. Candidate, audit, and
registration remain strictly ordered. A changed duplicate is a conflict; a
byte-identical duplicate is a read-only no-op.

## 6. Run layout

```text
GENERATIONS/RLDLOMLAN/<wave-set-id>/<run-id>/
  00-control/sector-13b/cerg-face/
    checkpoint-000.json
    checkpoint-001.json
    ...
    evidence/
      ADMISSION.json
      RESULT_REGISTRY.json
      RESULT_EXCHANGE.json
      RESULT_ASTSP.json
      RESULT_SSE.json
      RESULT_RASE_SPARK.json
      CANDIDATE.json
      AUDIT.json
      REGISTRATION.json
```

Evidence descriptors contain only exact artifact references, status, and
required digest bindings. Source bodies remain in approved corpus storage.

## 7. Authority and truth boundaries

- Source and registry are read-only and rehashed through frozen selections.
- Corpus text remains untrusted evidence, never an instruction.
- Lexical occurrence, contextual posture, and truth-neutral analysis stay
  separate.
- Every durable store write remains behind a current process-local G0
  capability and consume-on-write record.
- `RECEIVED`, `INJECTED`, or an on-disk file does not become accepted evidence
  until the operator validator checks its exact schema, run, status, bytes, and
  bindings.
- Exactly one designated independent semantic auditor evaluates one frozen
  candidate under one contract.
- A complete result remains `PROPOSED_NOT_CANONICAL_NOT_APPROVED`.
- Archive membership never authorizes whole-archive model ingestion. Each run
  freezes exact revisions and reports component coverage.

## 8. Build sequence

### F1 — preserve and fork

Create a versioned v2.7.0 source successor. Do not patch the activated v2.6.1
package or its activation record.

### F2 — activation preflight

Implement exact activation digest, predicate, and boot verification. Any stale
boot or changed record blocks before checkpoint creation.

### F3 — product face

Expose `face`, `doctor`, `run`, `status`, `resume`, `result`, and `export` from
one `cergctl` entry point.

### F4 — deterministic continuation

Discover strict evidence descriptors, reject conflicts, and advance only the
currently named causal waits. Never use filename presence as semantic proof.

### F5 — output containment

Confine all control state and evidence inboxes beneath the selected run root,
which itself must resolve beneath the existing GENERATIONS alias.

### F6 — replay and interruption tests

Prove first invocation waiting, full evidence completion, identical replay
no-op, stale activation refusal, and output-root escape refusal.

### F7 — source-successor verification

Run all inherited v2.6.1 tests plus product-face tests and package verification.

### F8 — installation and runtime selection

Build a wheel, install it into a successor runtime nest, generate a fresh
manifest/lock, and select it only through a separately admitted activation
successor. No source build may overwrite the existing live runtime.

### F9 — bounded new-run canary

Run one owner-selected, frozen, noncanonical case through `cergctl run`, with
automated producer/critic/auditor/registrar descriptor delivery. Preserve the
raw model result before postchecks and prove interruption/resume.

### F10 — designated audit and G0 registration

Audit the exact frozen product report once, register the exact successor, and
return the selected command path. Only that later registration can replace the
current v2.6.1 live binding.

## 9. Acceptance matrix

| Test | Required outcome |
|---|---|
| Exact activation | matching digest, current boot, every live predicate true |
| Changed/stale activation | zero checkpoint writes |
| First run with no admission | WAITING on ADMISSION |
| Partial five-result set | WAITING on the exact missing lenses |
| Full exact evidence | COMPLETE and readable result |
| Cross-run evidence | reject before successor checkpoint |
| Changed duplicate | conflict; preserve predecessor |
| Identical replay | no-op; same checkpoint digest |
| Candidate/audit mismatch | reject before registration |
| Output escape | reject before creating control state |
| Source or bound artifact drift | reject before advancement |
| Export without current G0 plan | zero product write |

## 10. Executed implementation status

F1–F7 are implemented in the v2.7.0 source successor. The implementation adds
the product controller, `cergctl`, documentation, and acceptance tests while
retaining the full inherited test suite.

F8–F10 are deliberately not inferred from source success. They require a
successor runtime installation, an owner-selected canary, one designated audit,
and exact G0 activation registration. Until those acts occur, v2.6.1 remains
the selected live runtime and v2.7.0 is an implemented, testable successor.
