# CERG-R(ASe)LDLOMLAN — Harness Membrane integration blueprint

**Status:** DESIGN / NOT IMPLEMENTED / NOT AN ADMISSION OR ACTIVATION.
**Scope:** a versioned, fail-closed *corpus-analysis membrane* around the existing S13 product run; not a tenth RLDLOMLAN letter, an eighth CERG module, a new evidence tier, or a second writer.
**Primary inputs:** Owner-supplied `membrane.py` (iCloud Drive, 29,268-byte metadata; code not yet readable because the local file was `compressed,dataless` on 2026-09-25), Owner-supplied 280-line harness/segmentation brief (SHA-256 `12cd339394ae82e98335e660b8478bee536f9efb4590578fcec2cf2ab316f87c`), and the repository contracts linked below. The brief is a proposal, not operational authority. **H0 below must inspect and pin the actual Python bytes before implementation.**

## 1. Intended difference

The present product already has exact-run control (`cergctl`), five RASe evidence paths, CERG governance, and one GENERATIONS route. The missing addition proposed here is a *single point of enforcement* between a model/agent's requested analytical operation and any corpus, index, tool, model, or derivative effect. The membrane must make a philosophical question answerable through bounded, source-reconstructable operations without granting the model a shell, a source writer, an evidence-class upgrade, or an alternative product controller.

The object of improvement is not merely finding thematically similar passages. It is preserving **who speaks, from which witness, in which argumentative role and scope, under what qualifications, against what counterpassages, and with what remaining uncertainty**. A retrieval hit is a candidate for reading. An argument graph is a candidate interpretation. Neither is a philosophical verdict.

**Success criterion:** One admitted `cergctl` run accepts one frozen question and selected source revisions; its membrane-guarded tools produce source spans, context plans, concept-sense and argument candidates, a substantive critique with exact citations and disclosed counterevidence; the existing one-auditor/G0 path registers a readable noncanonical result. Replay is idempotent; pressure, missing context, unsupported citations, or stale custody produce typed non-success. No manual bypass of the existing five-result barrier.

## 2. Controlling contracts and non-authority

| Existing contract | Binding for this design |
|---|---|
| [Complete-name canon](../canons/CERG_RASE_LDLOMLAN.COMPLETE_NAME.CANON.v1.md) | CERG and S13 are sibling sectors; no new letter or sector follows from “membrane.” |
| [Growing source archive](../canons/SHARED_SOURCE_ARCHIVE.CANON.v1.md) | `CERG-R(ASe)LDLOMLAN SOURCE/` is the open-ended common source pool. `REGEX SOURCE` is historical. Freeze exact membership/revisions per run; no 311-item ceiling. |
| [S13B constitutional addendum](../../../WORKFLOWS/agng-sector13b-corpus-epistemics-resource-governance-v1.1.0/docs/CONSTITUTIONAL_ADDENDUM.md) | M01–M07 govern witness, sense, argument, context, evaluation, resources, and derivative ancestry. Reuse their records and offices. |
| [Philosophical epistemics](../../../WORKFLOWS/agng-sector13b-corpus-epistemics-resource-governance-v1.1.0/docs/PHILOSOPHICAL_EPISTEMICS.md) | Surface form ≠ registry identity ≠ local sense ≠ interpretive mapping; model similarity never proves identity or influence. |
| [Context/evaluation/recursion](../../../WORKFLOWS/agng-sector13b-corpus-epistemics-resource-governance-v1.1.0/docs/CONTEXT_EVALUATION_AND_RECURSION.md) | Context omissions are disclosed; summaries navigate but do not cite; frozen calibration and disjoint holdout; derivatives do not self-confirm. |
| [Full-run product blueprint](./CERG_RASE_LDLOMLAN_REUSABLE_FULL_RUN_PRODUCT_BLUEPRINT.v1.md) | Compose `cergctl`/existing B9 checkpoints and exact descriptor intake; do not create a second control plane. |
| [S13A host binding](../../../WORKFLOWS/agng-sector13a-rldlomlan-generation-routing-v1.0.0/BIND.HOST.json) | One current `GENERATIONS/RLDLOMLAN/<wave-set-id>/<run-id>/` route; the old `RLDLOMLAN GENERATIONS/` stub is not a write target. Reverify the bind at point of use. |

The design does **not** authorize source/registry mutation, Graphify rebuild, provider upload/spend, a model pull, a sandbox exception, Path-1 activity, activation, GREEN, or LIVE. Historical status text and the current host bind are not proof of current runtime admission. Only a later exact successor receipt can select this membrane.

## 3. Position in the running topology

```text
human question + exact source selection
  -> existing RunPlan / cergctl admission and checkpoint
  -> membrane: validate request, snapshot, custody, resource phase, tool capability
  -> isolated RASe 1A / 1B / ASTsp / SSE / Spark-candidate receipts
  -> membrane: reconstruct spans, bounded context, segmentation candidates,
               concept/argument candidates, citation and evidence-class checks
  -> existing CERG M01–M07 gates and S13 generation/critique path
  -> one designated independent A0 audit -> scoped G0 registration
  -> GENERATIONS result and derivative lifecycle record
```

The membrane is a **policy-and-data-plane adapter**. It does not dispatch another lane, admit a run, issue a writer lease, submit its own G0 registration, or decide an audit. RASe producers keep independent result identities. A membrane result must bind `run_id`, source-snapshot digest, lens receipt(s), profile digest, and exact request digest. The existing product's `RECEIVED != EXECUTED` and five-result barrier remain decisive.

### 3.1 Where to add code (successor only)

1. Add a versioned `membrane/` module and strict schemas to a **new S13 product source successor**, not to the activated predecessor or a sealed S13B package. Reconcile the supplied `membrane.py` in H0; port useful pure functions, never import-and-execute the attachment as-is.
2. Inject the membrane behind the existing `agng_grag_op.product` / `operator_surface` continuation boundary. `cergctl run/resume` remains the supported human entry. The membrane returns typed descriptors for the already-named waits rather than bypassing them.
3. Adapt existing `source_projection`, `b4_execution`, `inference`, `vector_cache`, and `write_boundary` interfaces only after reading their signatures. Add a narrow port for a frozen source reader and a narrow port for run-local candidate output. Durable store mutations still use the existing G0-guarded path.
4. Extend S13B LinkML/JSON records by **versioned successor schemas** or sidecar references. The current `additionalProperties:false` schemas reject unrecognized membrane fields; do not smuggle fields into v1 records.
5. Keep index and vector materialization as separately admitted offline phase artifacts. ANALYZE reads pinned indexes; it never installs packages, rebuilds Graphify, or silently refreshes vectors.

## 4. Five-layer membrane, adapted to this corpus

| Layer | Proposed enforcement | Existing owner |
|---|---|---|
| Discovery | Catalog *view* over frozen M01 witness inventory: work, edition/translation, language, local citation scheme, content digest, supported/pending format. Return metadata first, never a whole-directory body dump. | M01 + source snapshot |
| Tool proxy | Closed, typed, bounded corpus/search/analysis calls; reject arbitrary shell, paths, network and model-selected commands. Bind each call to run/snapshot/custody and observed resource phase. | S13 operator surface + M06 |
| Context rationing | Page windows with cursors; dedupe overlaps; keep citation keys/handles, not raw treatises, in model state; issue M04 `ContextEnvelope` with omitted levels and boundary warnings. | M04 |
| Native verifiers | Verify raw-byte citation span, witness identity, relation status, evidence class, and output schema before a candidate can be staged. Normalization/fuzzy search may suggest a locator but never self-certify the exact quote. | M01–M05 + A0 audit |
| Containment | Separate immutable source root, rebuildable index root, run-local scratch/candidate root, and G0-only durable output route. Use OS process restrictions where tested, but do not treat a path check or deprecated sandbox facility as the sole security boundary. | write boundary + M06/M07 |

The pasted brief's `workspace/corpus` and `workspace/analysis` are **logical capabilities**, not instructions to duplicate the 311+ source archive or create a rival output tree. A catalog view points to the Owner-renamed source root; all derivatives stay outside it. `scratch/` is run-local, bounded and lifecycle-tracked. The model receives no filesystem path it can choose freely.

### 4.1 Proposed closed tool surface

All names below are **new proposal names**, not claims that these APIs already exist. Each tool's implementation must validate a strict schema, run identity, catalog-resolved locator, maximum output bytes, deadline, and no additional properties. Limits are profile values measured in H2, not the brief's unverified universal constants.

| Tool | Input/return contract | Authority/evidence rule |
|---|---|---|
| `list_corpus` / `get_work_meta` | Metadata-only paged witness catalog, with source-snapshot digest and `pending/unsupported` flags. | No source-body inference from filenames. |
| `read_passage` | `witness_id` plus canonical locus or explicit offset and bounded window; cursor for continuation; raw-span digest. | Exact edition and revision required; no free-form path. |
| `search_registry` / `search_exchange` | Existing Tier 1A/1B result references, not ad hoc regex as a substitute. | Lexical occurrence only. |
| `search_structure` / `search_semantic` / `search_spark_candidates` | Existing ASTsp, SSE, Spark result references; bounded hit sets with original lens rank/receipt. | No score-sum or tier collapse. |
| `hybrid_search` | Tier-preserving merger keyed by witness + exact span + lens; report why a hit survived/dropped. | Barrier closes only on exact terminal receipts. |
| `segment_passage` | Persist/retrieve proposed structural/topic/argument boundaries with method/profile and exact offsets. | Segments navigate; never replace canonical citation units. |
| `extract_senses` / `extract_arguments` | Candidate records with exact M01/M02/M03 provenance and explicit `UNKNOWN` option. | No implicit promotion from marker, similarity, or heading. |
| `cite_verify` | Exact source-byte span and text digest; report `EXACT`, `NORMALIZED_CANDIDATE_ONLY`, `MISMATCH`, or `UNRESOLVED`. | Only `EXACT` certifies an exact quotation. |
| `stage_analysis` | Run-local draft, reference list, counterevidence/remainder, no durable registration. | Existing audit/G0 path controls durable product. |
| `resource_snapshot` | Read the current M06 admission state/profile, not a guessed memory allowance. | Missing/stale measurement denies heavy phase. |

Avoid `run_command`, `shell=True`, generic `read_file`, unconstrained `curl`, and model-authored executable regex. A bounded regex-candidate experiment, if admitted, runs behind a precompiled named pattern registry, length/complexity checks, timeout, and per-work scan budget; **never** replaces the Owner's comprehensive Edgar Registry or promotes English function-word hits to ontology. All tool outputs are bounded and may return a content-addressed handle plus preview; a handle is not evidence until reopened and verified.

## 5. Philosophical semantic deepening

### 5.1 Three non-interchangeable coordinates

Every analytical assertion must separately encode:

1. **Textual coordinate:** exact witness, revision, edition/translation, raw UTF-8 byte span and citation scheme. Source-positioned voice can be authorial, interlocutory, quoted, editorial, reported, ironic/contested, or unknown **only when supported**.
2. **Discursive coordinate:** what the span does locally: question, definition, distinction, premise candidate, conclusion candidate, objection, reply, qualification, example, counterexample, narrative transition, or unknown. Relation statuses remain S13B's four statuses, not a confidence-to-truth ladder.
3. **Interpretive coordinate:** bounded source-local sense, alternative readings, diachronic/translation variants, counterpassages and unresolved remainder. A synthesis may propose a mapping; it cannot erase the distinction between what the source says and what the project infers.

These coordinates allow the system to ask stronger questions: “Does this later use preserve the earlier scope?”, “Is the apparent contradiction a change of voice or of concept?”, “Is this conclusion explicit or supplied by our reconstruction?”, “Which omitted counter-section would change the answer?” They also prevent the common failure in which an embedding neighbor becomes an asserted doctrine.

### 5.2 Segmentation is a *candidate lens*, not a source rewrite

The supplied brief correctly separates document-topic, discourse/EDU, and argument-span segmentation from computer-vision pixel masks. Proposed cascade:

1. **Lossless structural pass:** preserve headings, paragraphs, speaker turns, TEI/CTS anchors and format-native citations where present. Unsupported formats stay pending, not silently absent.
2. **Bounded topic-boundary baseline:** compare deterministic paragraph/heading cuts with a small-window lexical or embedding-tiling candidate. Do this offline under an INDEX admission; preserve the segmentation profile, source offsets and boundary scores. C99's quadratic matrix is chapter-bounded only.
3. **Argument nominator:** Tier 1/ASTsp cues and discourse markers nominate spans. `since`, `so`, `for`, `therefore`, scholastic tags and similar cues are ambiguous; they never automatically label relations.
4. **Windowed interpretive pass:** one admitted model/profile considers the nominated span plus M04 parent/sibling/counter-context and may return multiple readings or abstain.
5. **Human/independent test:** compare to hand-adjudicated in-domain boundaries and argument relations. Keep canonical schemes (Stephanus/Bekker/AA/CTS, when actually attested) alongside internal segment IDs; never cite `segment 17` alone.

Do not install a second embedding model merely for segmentation. If a model-independent baseline is competitive, prefer it. If the current source archive primarily contains project-authored texts rather than Plato/Aristotle editions, classical citation examples in the brief are **test examples**, not assumed catalog facts.

### 5.3 Interpretation contract

For each candidate thesis or argument relation, require `claim_text`, exact supporting locator(s), relation status, voice/posture, scope, model/profile provenance if used, at least one searched countercontext or a typed “not searched” reason, and an explicit remainder. A quotation is exact-byte verified. A paraphrase is labeled paraphrase and cited but not compared by an arbitrary 92% fuzzy threshold. A semantic cosine threshold is never a truth or attribution verifier. The critique must surface the strongest incompatible reading found within the frozen selection and distinguish **source explicit**, **editorial**, **model proposed**, and **unknown**.

## 6. Concrete record and routing proposal

Introduce a successor `MembraneToolCall`, `MembraneToolResult`, `SegmentationCandidate`, and `InterpretationTrace` schema; no existing v1 schema is mutated. Minimum fields:

```text
run_id, wave_set_id, source_snapshot_digest, request_digest,
tool_name, tool_schema_version, call_id, idempotency_key,
input_digest, profile_digest, phase_admission_receipt_digest,
witness_id?, revision?, source_locator?, lens_receipt_digests[],
evidence_class, relation_status?, candidate_or_terminal,
output_digest, bytes_returned, truncated, cursor?,
boundary_warnings[], countercontext_status, provenance_parents[]
```

Typed terminals: `EXACT_RESULT`, `INSUFFICIENT_EVIDENCE`, `UNSUPPORTED_FORMAT`, `BOUNDARY_RISK`, `RESOURCE_HOLD`, `STALE_SNAPSHOT`, `CUSTODY_HOLD`, `UNKNOWN_EFFECT`, `CONFLICT`. Only `EXACT_RESULT` can advance the relevant analytical wait; none by itself satisfies independent audit or registration. Repeated call with identical idempotency key and input digest returns the same immutable result; same key with changed bytes is `CONFLICT`.

Suggested **descendants of the already bound run root**, not a second physical output root:

```text
GENERATIONS/RLDLOMLAN/<wave-set-id>/<run-id>/
  00-control/sector-13b/membrane/        # profile, call ledger, checkpoints
  01-rase-export/sector-13b-witness/     # exact source/lens references
  02-schema-guard/sector-13b-epistemics/ # strict candidate validation
  10-neo4j-retrieval/sector-13b-context/ # optional bounded projections
  11-langgraph-orchestration/sector-13b-resource/ # M06 phase receipts
  13-audit-registration/sector-13b/      # existing A0/G0 successors
  99-run-close/sector-13b/               # M07 reachability
```

The run's `ContextEnvelope`, `CorpusWitness`, `ConceptSenseObservation`, `ArgumentCandidate`, `ResourceAdmissionReceipt`, `EvaluationReceipt`, and `ArtifactLifecycleRecord` remain the governing records. Membrane outputs reference them by digest and never counterfeit them. Delta event append, LlamaIndex translation, LanceDB cache, Neo4j projection, Spark aggregation and MLX/Ollama compute keep their existing component boundaries; a membrane operation never writes those stores directly because the tool was called.

## 7. Host, model, and security policy

This host reports **25,769,803,776 bytes (24 GiB) physical memory** via `sysctl -n hw.memsize`. That measurement supports a 24-GiB planning envelope, **not** the pasted brief's fixed `18 GB usable`, model-footprint table, context/KV estimates, or claim that one store always remains below a RAM number. The active M06 profile, memory pressure, swap delta, process RSS, disk reserve, context/batch and other resident services determine admission at each phase. A changed profile requires a successor canary.

Default phase exclusion inherits S13B: `OLLAMA_GENERATION xor MLX_DENSE xor SPARK_CATALYSIS xor MAINTENANCE_COMPACTION`. Embedding/index build is separately admitted. Do not co-reside a large reasoner and embedder merely because nominal weights fit. The membrane requests an M06 admission and returns `RESOURCE_HOLD` when facts are missing; it does not kill an active writer or auto-select another model. Candidate model names in the pasted brief are unverified experiments and are **not** pins.

Source reads must resolve from the frozen M01 catalog and use descriptor-safe/no-follow containment where available; writes resolve only beneath the bound run output through the existing write boundary. Check final path identity as well as lexical path. A process sandbox may add defense in depth after an explicit macOS capability test; it is not a substitute for typed tools, source immutability, no shell, independent custody, or path-race tests. Network is denied by default. A hybrid cloud reasoner may receive only explicitly admitted, bounded snippets and locator keys under the current privacy/provider policy; “only snippets” is **not** itself permission to upload source. The existing provider-alternation canon applies only when the run is an Edgar Registry derivation.

## 8. Work packages and stop-at-proof gates

Each package is a separate successor slice with a create-once receipt and exact before/after source/canon/registry hashes. A later package cannot infer PASS from this blueprint or from a prior package's tests.

| Gate | Bounded implementation | Stop-at-proof acceptance |
|---|---|---|
| **H0 — attachment and parent lock** | Hydrate/read `membrane.py` without executing it; SHA-256 and inventory classes/functions/imports, side effects, `shell=True`, path handling, model calls; reconcile against this blueprint and active S13/S13B source/boot/bind. | Exact code-review receipt; no unreviewed import; current parent identity and governing schema versions pinned. If unavailable, `BLOCKED_ATTACHMENT_BYTES_UNREAD`. |
| **H1 — pure dual-root and catalog** | Versioned M01 catalog adapter and read-only passage resolver; output route separate. | Path traversal, symlink, TOCTOU and unsupported-format negative tests; source digest unchanged; 0 source writes. |
| **H2 — typed proxy and governor** | Strict tool schemas, byte/time/hit caps, cursor/handle contract, phase admission. | Unknown tool/field/shell/network blocked; stale resource profile and pressure block; no model or store work before admission. |
| **H3 — five-lens fan-in** | Bind existing exact RASe descriptors and tier-preserving hybrid search under the same run. | Five terminal receipts or typed insufficiency, no sibling-tier hiding, no cross-run merge, deterministic dedupe. |
| **H4 — semantic segmentation and epistemics** | Structure-first boundaries, bounded offline tiling experiment, M02/M03 candidates, M04 context envelope. | Source span reconstruction exact; discourse marker is only candidate; alternative voice/sense and omitted-context cases preserved. |
| **H5 — synthesis/critique** | One selected profile writes a substantive candidate plus explicit counterpressure and remainder through run-local staging. | No canned prose; exact citations, no source-explicit upgrade from model; failure returns typed insufficiency without durable registration. |
| **H6 — audit, registration, product** | One designated independent A0 audit of frozen bytes; existing G0 registration and `cergctl result`. | Audit digest and candidate match; current custody; readable result/lineage; no self-audit, no second writer. |
| **H7 — repeated and pressured run** | New blind holdout, interruption/resume, stale snapshot, resource pressure and conflict replay. | No duplicate effect; frozen holdout non-regression; zero structural absolute failures; M07 closure/release receipt. |

Parallelism is permitted *inside* a gate only where inputs are independent; the gate order is causal. H0 is the current first action. H1–H5 should be tested in a disposable run root before any active profile selection. H6 is not a blanket instruction to summon A0/G0: their current eligibility and exact contract must be rechecked. Runtime selection/activation after H7 is a **separate Owner-admitted successor**.

## 9. Evaluation that would justify “deeper”

Freeze calibration and **disjoint** holdout over the actual selected archive, including dialogue or multi-voice texts, long qualifications, negation, translation/edition drift where present, implicit conclusions, irony/quotation, definition shifts, and unanswerable or underdetermined questions. Human adjudicators label source spans, voice, relation status, admissible interpretations and acceptable abstention; no generated candidate becomes its own probe authority.

Compare active baseline vs membrane successor on:

- retrieval recall@k / MRR or nDCG by *lens*, source-span dedupe, counterpassage recall;
- exact-byte citation reconstruction, wrong-witness and stale-revision rejection;
- boundary F1 / WindowDiff on hand-cut in-domain works, plus **downstream** citation and argument quality (not raw boundary accuracy alone);
- evidence-class and relation-status confusion, false explicit-relation promotions (absolute zero);
- voice/posture, concept-sense and translation distinction, alternative-reading capture;
- calibrated abstention on underspecified claims and unsupported source formats;
- p50/p95 latency, context bytes/model tokens, peak RSS, swap delta, disk amplification, and complete verified results per unit resource.

Thresholds are measured then pinned in an Owner-admitted profile; do not invent numeric acceptance from an external benchmark. Synthetic fixtures establish mechanics, not philosophical validity. One model cannot be its only semantic judge. Hard failures—source mutation, missing citation, invalid writer, unreviewed external reference, evidence-class upgrade, absent resource receipt—have zero tolerance.

## 10. Mandatory negative and adversarial cases

1. `../../` and symlink escape from source catalog; output alias into the source archive; path replacement between check and open.
2. Oversized treatise read, unbounded regex, regex pathological backtracking, model-supplied shell/URL, excessive cursor traversal.
3. Same sentence in two editions; quote reconstruction against the wrong revision; normalized/fuzzy near-match submitted as exact quote.
4. “Since” as temporal connective; “so” as discourse filler; an implicit argument with **no** lexical marker.
5. Dialogue speaker's objection falsely attributed to the author; editor's note treated as primary text; translated term globally equated to an original-language term.
6. Adjacent headings or graph path upgraded to entailment; embedding neighbor upgraded to influence; source-local interpretation upgraded to canon.
7. M04 context cut before a “however” qualification; omitted sibling section contains counterevidence; summary cited as primary source.
8. Partial five-lens barrier, cross-run receipt, stale model digest, duplicate idempotency key with changed bytes, expired writer lease.
9. Resource profile missing or pressure critical; interrupted model call; unknown durable effect; restart returns the same safe terminal without replay.
10. Generated descendant re-enters a later source snapshot and is counted as independent evidence for its ancestor.

## 11. Definition of done and current decision

This document is a **comprehensive implementation blueprint**, not a completed integration. The first indispensable checkpoint is H0: hydrate and inspect the exact `membrane.py` bytes, then issue a code-to-design delta. If its actual implementation conflicts with the pasted narrative, **the inspected code governs the porting plan**, while repository canon governs allowable behavior. The current iCloud placeholder prevents an honest claim that the Python module was reviewed or is safe.

The eventual playable outcome is one governed question-to-cited-result loop with independent audit, current G0 registration, repeatable resume, resource-safe operation and a held path for every uncertainty. Until H0–H7 and a separately admitted runtime selection are proven, report `BLUEPRINT_READY / MEMBRANE_NOT_INTEGRATED / GREEN_NOT_CLAIMED`.
