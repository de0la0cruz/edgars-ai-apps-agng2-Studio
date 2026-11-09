# Context, Evaluation and Recursive Growth

## 1. Context is a disclosed jurisdiction

No fixed chunk size permanently solves philosophical context. A small span may
preserve exactness while severing a qualification; a full work may preserve
scope while exhausting the model and obscuring local evidence. Sector 13 B
therefore compiles a query-specific `ContextEnvelope` rather than treating one
chunking profile as truth.

The planner starts from cited source spans and may expand along exact ASTsp and
witness relations:

1. target span;
2. containing paragraph/block;
3. argument episode or local discourse unit;
4. containing section;
5. relevant sibling/counter-section;
6. work/edition summary for navigation; and
7. cross-witness or cross-work material selected by a separate evidence lens.

Every included item declares why it was selected, its primary/secondary status,
its token/character cost and its evidence class. Every plan records truncation,
boundary warnings and excluded near-boundary candidates.

Hierarchical or recursive summaries are content-addressed descendants of exact
spans. They may select where to look. They may not replace exact source evidence
in a claim citation, and a summary may not summarize itself or a descendant.

## 2. Retrieval plans preserve tier isolation

The planner compiles independent lens results before synthesis:

- lexical registry/mirror;
- exchange occurrence;
- ASTsp structure;
- SSE semantic rank;
- Spark/hybrid candidate evidence.

It records per-lens rank and abstentions. It never adds incomparable raw scores.
The fan-in may use all lenses only after each isolated receipt exists or has a
typed insufficiency terminal. Generated essays and Spark works can provide
questions or formulations, but they remain secondary context and cannot replace
frozen primary RASe/source evidence.

## 3. Evaluation architecture

### Probe sets

Each active profile binds:

- a frozen calibration set used to tune thresholds;
- a disjoint frozen holdout set used for acceptance;
- source snapshot and witness-manifest digests;
- annotation protocol and adjudicator office;
- expected evidence class, citation spans and allowed abstention; and
- coverage across works, genres, dates/languages present, structural forms,
  concept drift, argument status, negation and unanswerable questions.

Generated outputs from the profile under test are forbidden as probe authority.
Synthetic probes may test mechanics but cannot replace human-reviewed holdout
evidence.

### Mandatory metric families

| Family | Required observations |
|---|---|
| Retrieval | recall@k, precision@k, MRR/nDCG where labels support them, duplicate collapse, self-match exclusion |
| Citation | locator resolution, byte/text reconstruction, claim coverage, stale-revision rate |
| Epistemic | evidence-class confusion, relation-status confusion, unsupported-upgrade count |
| Philosophical | witness identity, concept-sense discrimination, argument-unit/relation accuracy, counterevidence capture |
| Calibration | abstention rate, selective risk, false-answer rate on unanswerable/underspecified probes |
| Generation | duplicate/near-duplicate rate, distinction yield, counterpressure, remainder, cross-cycle development |
| Operations | p50/p95 latency, queue delay, retry/conflict rate, resource-block rate, peak disk/memory |

RAGAS/ARES-style context relevance, faithfulness and answer relevance may be
computed as advisory signals. They are not the whole acceptance gate. Any
LLM-based judge records model/profile/prompt digest and is checked against the
human-reviewed set. A model cannot be the only judge of its own output.

### Acceptance

Absolute zero-tolerance failures:

- source/canon/registry mutation;
- unresolvable primary citation;
- hidden sibling-tier contribution;
- generated or semantic evidence labeled source explicit;
- argument candidate labeled explicit without exact relational language;
- cache/summary treated as source;
- unauthorized writer or approval office; and
- missing resource-admission receipt.

Quality thresholds are bound from a measured baseline and Owner-approved
profile. A successor must be non-regressive on protected metrics and disclose
tradeoffs. Formal artifact count is reported separately from generative yield.

### Frozen-probe successor execution

The v1.1.0 evaluator takes three independent inputs: the exact Owner-frozen
probe body, a separately produced observation body, and a semantic threshold
profile. The evaluator verifies all source byte spans before scoring. It never
copies `expectedEvidenceClass` or `expectedRelationStatus` into observations,
and it cannot PASS while observations are absent, threshold values are not
Owner-bound to a measured baseline, or non-regression is not comparable.

The package ships a strict threshold proposal for review. Manifest inclusion
binds its bytes to the package candidate; it does not constitute Owner
acceptance of those values. Inventory thresholds for probe count and isolated
profile count are reported separately and cannot substitute for semantic
accuracy, citation integrity, abstention, unsupported-upgrade, or
non-regression predicates.

Shadow output is successor-only. `meta-control-run.mjs --shadow` requires an
explicit `--output` path and opens it create-exclusively. The predecessor fixed
path `META_CONTROL_RUN.shadow.json` is rejected even if absent.

## 4. Derivative growth classes

The 100 MB-scale primary corpus can create a much larger secondary estate.
Sector 13 B controls the estate by identity and reachability rather than by a
single byte cap.

Each artifact records:

- content digest and logical identity;
- exact parents and source snapshot;
- evidence/generation/admission status;
- storage class and current references;
- rebuild recipe and profile digests if rebuildable;
- successor/supersession links;
- compaction eligibility; and
- recursion-exclusion ancestry.

### Storage policy

- Deduplicate byte-identical content while retaining all citation identities.
- Preserve manifests, receipts, approvals, admissions, finality and quarantine.
- Permit eviction/rebuild only for records explicitly marked
  `REBUILDABLE_CACHE` whose admitted inputs and executable profile still exist.
- Compact Delta/LanceDB/runtime stores only through store-specific maintenance
  operations; never equate compaction with historical deletion.
- Keep failed and partial work when needed for idempotency, unknown-effect
  quarantine, root-cause analysis or successor ancestry.
- Compute a run-close reachability graph before any cleanup.

## 5. Recursion firewall

When the Owner later adds a generated candidate to a new source snapshot:

1. create a source-successor receipt;
2. preserve the candidate's full derivative lineage;
3. assign a new source identity and revision without deleting the candidate;
4. mark ancestor families from which it was derived;
5. exclude it as independent support for claims about those ancestors by
   default;
6. allow it as primary evidence when the inquiry concerns the new text itself,
   its revision history or reception; and
7. require explicit query intent to cross the ancestry firewall.

This prevents recursive self-confirmation while allowing a genuinely living
canon. The generated text can become a new source witness, but its evidentiary
relation to its ancestors remains visible.

## 6. Closing a run

Run closure requires:

- all context plans and tier receipts terminal;
- evaluation report and metric provenance;
- resource-admission and release receipts;
- lifecycle/reachability manifest;
- source/canon/registry before-and-after digests;
- zero unauthorized promotions;
- A0 audit and G0 registration status; and
- a final terminal of success, typed insufficiency or quarantine.

Silence, timeout, quota completion and file count are not closure.
