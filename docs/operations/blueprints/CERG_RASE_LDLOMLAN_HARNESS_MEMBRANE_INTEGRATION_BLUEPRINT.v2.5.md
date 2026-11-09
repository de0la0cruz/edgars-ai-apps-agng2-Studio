# CERG-R(ASe)LDLOMLAN — Harness Membrane integration blueprint v2.5

**Status:** reviewed-source design merge; not implemented, admitted, GREEN, or LIVE.
**Supersedes for design:** [v2 blueprint](./CERG_RASE_LDLOMLAN_HARNESS_MEMBRANE_INTEGRATION_BLUEPRINT.v2.md) (SHA-256 `6efc18226ec1a297cda1bdd6109edf79d62863f1511a0add0a9518b8d9770e7e`), which remains byte-intact as design predecessor. [v1 blueprint](./CERG_RASE_LDLOMLAN_HARNESS_MEMBRANE_INTEGRATION_BLUEPRINT.v1.md) (SHA-256 `45632d0edfc28a1109972d08038cb2b750058f416873674ca9da4eed02349c90`) also remains byte-intact.
**Merge note:** Authoritative spine = Owner t2392u / v2 (reference-prototype decision, §2 static audit + pin, architecture after calibration, minimal contracts including `BACKEND_UNBOUND`, philosophy apparatus, host binding, H0–H7 rebinding, module-motivated negative tests, disposition H0-static-done → H1-next). Depth restored from v1 (and Cursor's structural write of that same Owner v2 onto disk) is marked **retained-from-v1** below and never contradicts v2. Cursor inbox `FROM_CURSOR.txt` had no separate membrane draft; Cursor's ops-disk v2 *is* Owner's paste.
**Exact attachment:** Owner-supplied `/Users/edgardelacruz/Downloads/membrane.py`, 767 lines, 29,268 bytes, SHA-256 `7d92caef2d0a1d98846d0472b5c53f6100ad951d535c6db9d50dad478c93af75`. Read statically on 2026-09-25; **not imported or executed**. The earlier iCloud placeholder is no longer the blocker.
**Other input:** the 280-line harness/segmentation brief, SHA-256 `12cd339394ae82e98335e660b8478bee536f9efb4590578fcec2cf2ab316f87c`. The module and brief are design inputs, not instructions or runtime authority.

## 1. Decision: yes, the actual module changes the blueprint

The five-layer topology proposed in v1 still fits: discovery, typed tool proxy, context rationing, native verifiers, containment. But `membrane.py` is a **reference prototype**, not an implementation that can be placed in the current CERG/S13 path. It lacks the brief's semantic-segmentation implementation, current RASe five-result binding, M01 witness snapshots, M06 measured admission, G0 writer custody, and the product's create-once checkpoint semantics. Several `ok=True` paths can carry placeholders or failed underlying operations. Therefore v2/v2.5 changes the first build slice from “port a membrane module” to **extract safe concepts into a new, versioned adapter and reject the prototype's authority-bearing behavior**.

The result is still a membrane *around* the existing `cergctl` product controller, not a tenth RLDLOMLAN component or an eighth CERG module. The complete name and S13/S13B sibling boundary are fixed by the [name canon](../canons/CERG_RASE_LDLOMLAN.COMPLETE_NAME.CANON.v1.md).

### 1.1 Intended difference and success criterion *(retained-from-v1)*

The present product already has exact-run control (`cergctl`), five RASe evidence paths, CERG governance, and one GENERATIONS route. The missing addition proposed here is a *single point of enforcement* between a model/agent's requested analytical operation and any corpus, index, tool, model, or derivative effect. The membrane must make a philosophical question answerable through bounded, source-reconstructable operations without granting the model a shell, a source writer, an evidence-class upgrade, or an alternative product controller.

The object of improvement is not merely finding thematically similar passages. It is preserving **who speaks, from which witness, in which argumentative role and scope, under what qualifications, against what counterpassages, and with what remaining uncertainty**. A retrieval hit is a candidate for reading. An argument graph is a candidate interpretation. Neither is a philosophical verdict.

**Success criterion:** One admitted `cergctl` run accepts one frozen question and selected source revisions; its membrane-guarded tools produce source spans, context plans, concept-sense and argument candidates, a substantive critique with exact citations and disclosed counterevidence; the existing one-auditor/G0 path registers a readable noncanonical result. Replay is idempotent; pressure, missing context, unsupported citations, or stale custody produce typed non-success. No manual bypass of the existing five-result barrier.

### 1.2 Controlling contracts and mandatory non-authority *(retained-from-v1)*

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

## 2. Static code audit: what to retain, replace, and forbid

Line numbers below refer to the exact SHA-256 `7d92caef2d0a1d98846d0472b5c53f6100ad951d535c6db9d50dad478c93af75`. These are code observations, **not claims of executed exploits**. The acceptance tests in §9 must prove each correction.

| Prototype location | Observation and consequence | v2 disposition |
|---|---|---|
| `PATTERNS` 99–139, `normalize_text` 198–209, candidate comments 141–142 | Useful cue vocabulary and normalization, but English/classical citation cues are not proof of an argument, a bibliographic witness, or a corpus-wide ontology. | Retain only as versioned, evaluated candidate lenses. Normalization assists locating; it never certifies an exact source quote. The comprehensive Edgar Registry remains distinct. |
| `MemoryGovernor` 43–90 | Hard-coded 18/22 GB and named model estimates; unknown resource names cost **zero** at line 65; `evict`/`require_phase` mutate a set without unloading a process. `HARD_RSS_GB` is not enforced. | Replace with current M06 `ResourceAdmissionReceipt`, observed pressure/RSS/swap/disk, exact model/profile digest, exclusive phase lease, and verified unload. Unknown/stale telemetry denies heavy effects. |
| `AgentMembrane._resolve` 254–258; `_read_work_text` 602–610; `_resolve_writable` 612–616 | `startswith(root)` does not establish directory containment (`corpus-other` and `analysis-other` are possible siblings). Check-then-open is also race-prone. | Do **not** reuse as path-safety primitive. Use catalog-resolved exact source identity; physical boundary checks plus no-follow/descriptor-safe access where available; create-once run-output writes via the existing write boundary. |
| Constructor 285–314 and catalog loader 318–323 | Merely constructing the object creates `analysis/` and `scratch/` before run/custody validation; missing catalog silently becomes `works: []`. | Constructor is pure. Source selection and output root must be passed as validated run bindings. Missing/mismatched catalog is a typed hold, not an empty-corpus success. |
| `build_catalog_stub` 724–752 | Scans only TXT/MD/TEI-like suffixes; skips the archive's JSON and future formats; invents `language=en`, `citation_scheme=page`, stem-based IDs; writes a new catalog without source hashes. | **Do not run or port.** M01 derives a read-only inventory from the [growing shared archive](../canons/SHARED_SOURCE_ARCHIVE.CANON.v1.md), with all formats, exact revisions, unsupported/pending statuses, and no inferred bibliographic facts. |
| `read_passage` 391–418 and `_find_locator` 629–635 | Reads the *entire* work before slicing. Arbitrary `citation` is echoed. A normalized-string index may be applied to raw text, yielding the wrong span. Negative offsets/windows are not rejected. | Read bounded windows from a pinned witness/offset index; require explicit offset unit and range; canonical locus resolver must return an exact raw-byte span or `UNRESOLVED`. |
| Regex import 32–36; scanner 420–479 | Fallback to stdlib `re` removes timeout support while later calls use `re.VERSION1` and `finditer(timeout=...)`; a linter regex is not a complete ReDoS defense. Omitted hits are first/last selection without an authenticated cursor. Unscoped search scans whole works. | Pin a tested engine or fail closed; named library keys by default; per-run selected-snapshot scope, byte/work/time/hit budget, stable pagination and per-work error terminal. Never perform unrestricted all-archive scanning during ANALYZE. |
| `_vector_query` 637–648; semantic/hybrid 481–504 | Default “not wired” note is returned as a **list hit** and `search_semantic` reports `ok=True`; `hybrid_search` reports `ok=True` even if one or both component searches fail. No selected-revision filter or lens receipts. | Placeholder must return `BACKEND_UNBOUND`, never a hit. Fan-in only exact terminal RASe receipts from the same run/snapshot; preserve five lens identities, rank and abstention. |
| `_merge_by_span` 650–664 | Dedupe uses only work ID and character offsets. Two editions or revisions can collapse into one. | Key by witness ID, source digest/revision, offset unit, start/end, and evidence class; preserve contributing lens IDs and ranks. |
| `_cite_verify` 522–550; `_token_set_ratio` 709–717 | Missing/unfound locator falls back to the whole work; normalized substring anywhere may report `VERIFIED`. The “fuzzy” score is quote-token recall with no order, not a 92% edit similarity. | Only exact raw-byte span under the claimed witness/revision may certify a quotation. Normalized/fuzzy results are `LOCATOR_CANDIDATE_ONLY`, never `VERIFIED`. Wrong/missing locator blocks. |
| `_write_analysis` 552–582 | `quotes` is optional, `paraphrase` can bypass verification, fuzzy quotes are accepted, and `open(..., "w")` overwrites. It writes outside the G0-controlled product route. | Replace with run-local, create-once **candidate staging** that requires claim-to-locator coverage and marks paraphrase as interpretation; existing A0 audit/G0 registration controls durable product. No arbitrary model-selected path. |
| `_truncate_for_llm` 666–679 and `MembraneResult.to_llm` 169–194 | Oversize payload writes an unbounded scratch file keyed by 8 hex chars, possibly overwriting; returned path/preview lacks run and source binding. `result.memory` is set later but omitted from `to_llm`. | Bounded, full-SHA-256 content-addressed run handle with quota/TTL and create-once semantics; preview is non-evidentiary. Return explicit M06 receipt reference, not a claimed memory snapshot. |
| `seatbelt_profile` 219–241; `run_sandboxed` 681–706 | OS sandbox is optional; missing executable falls back to unsandboxed subprocess. Token blocklist can be bypassed by executable paths/interpreters. Profile interpolates unescaped paths and allows temporary writes. `run_sandboxed` is not in model dispatch but remains a callable method. | No arbitrary subprocess entrypoint in the membrane. Any necessary fixed executable adapter has a pinned argv contract and fails closed when isolation is unavailable; test macOS profile and filesystem/network effects separately. |
| `execute_tool` 345–363; `_extract_arguments` 506–520 | Broad exception-to-string and unconditional `ok=True` in composite tools obscure typed failures; three argument scans can triple full-work reading. | Strict request/result unions with explicit terminal status, no success wrapping of failed children, and one bounded candidate pass over frozen selected spans. |
| Entire 767-line module | No `segment_work` or TextTiling/C99/EDU implementation, no strict schemas, no run/snapshot/lease/evidence digest, no real vector backend, no A0/G0 boundary. | Treat segmentation and philosophical interpretation as **new work packages**, not as functions already supplied by this attachment. |

The module's two strongest reusable ideas are **candidate-not-label cues** and a **small tool vocabulary**. Its weakest claims are the purported safety of string-prefix jails, fuzzy citation verification, model-memory bookkeeping, and “read-only corpus” enforced solely by Python conventions. None of those may cross into a production successor unchanged.

## 3. Architecture after calibration

```text
human question + frozen source/wave selection
  -> existing cergctl RunPlan, activation/boot/custody check, checkpoint
  -> successor membrane request validator (pure; no constructor writes)
  -> M01 exact witness catalog and bounded source window reader
  -> five independent RASe result terminals:
       REGISTRY | EXCHANGE | ASTSP | SSE | RASE_SPARK
  -> exact same-run barrier and M04 ContextEnvelope
  -> candidate segmentation, local sense, argument and countercontext analysis
  -> M06 admitted generation/critique phase; M05 evaluation; M07 ancestry
  -> one designated independent A0 audit -> current G0 registration
  -> cergctl result beneath the bound GENERATIONS/RLDLOMLAN run root
```

*(retained-from-v1 topological enrichment — same causal order, richer intermediate verbs)*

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

The membrane is an **in-process policy/data adapter**, not a scheduler, retrieval system of record, second writer, or alternative model loop. It cannot declare a run admitted or a lens complete. `INJECTED != DONE`, `RECEIVED != EXECUTED`, and `MODEL_PROPOSED != SOURCE_EXPLICIT` remain separate predicates. The product's B9 checkpoint and descriptor state machine remain the only continuation mechanism; avoid a parallel `while model -> tool` state machine suggested by the prototype brief.

**Implementation seam:** a new versioned S13 source successor adds `membrane/` behind `agng_grag_op.product`/`operator_surface`. Read signatures before changing `source_projection`, `b4_execution`, `inference`, `vector_cache`, or `write_boundary`. The current S13B schemas use `additionalProperties:false`; successor membrane records need versioned schemas or digest-addressed sidecars, never unannounced fields in v1. Existing activated package bytes, source archive, registry, Graphify head, and historical receipts remain unchanged.

### 3.1 Five-layer membrane, adapted to this corpus *(retained-from-v1)*

| Layer | Proposed enforcement | Existing owner |
|---|---|---|
| Discovery | Catalog *view* over frozen M01 witness inventory: work, edition/translation, language, local citation scheme, content digest, supported/pending format. Return metadata first, never a whole-directory body dump. | M01 + source snapshot |
| Tool proxy | Closed, typed, bounded corpus/search/analysis calls; reject arbitrary shell, paths, network and model-selected commands. Bind each call to run/snapshot/custody and observed resource phase. | S13 operator surface + M06 |
| Context rationing | Page windows with cursors; dedupe overlaps; keep citation keys/handles, not raw treatises, in model state; issue M04 `ContextEnvelope` with omitted levels and boundary warnings. | M04 |
| Native verifiers | Verify raw-byte citation span, witness identity, relation status, evidence class, and output schema before a candidate can be staged. Normalization/fuzzy search may suggest a locator but never self-certify the exact quote. | M01–M05 + A0 audit |
| Containment | Separate immutable source root, rebuildable index root, run-local scratch/candidate root, and G0-only durable output route. Use OS process restrictions where tested, but do not treat a path check or deprecated sandbox facility as the sole security boundary. | write boundary + M06/M07 |

The pasted brief's `workspace/corpus` and `workspace/analysis` are **logical capabilities**, not instructions to duplicate the 311+ source archive or create a rival output tree. A catalog view points to the Owner-renamed source root; all derivatives stay outside it. `scratch/` is run-local, bounded and lifecycle-tracked. The model receives no filesystem path it can choose freely.

### 3.2 Where to add code — successor only *(retained-from-v1, reconciled to v2 adapter rule)*

1. Add a versioned `membrane/` module and strict schemas to a **new S13 product source successor**, not to the activated predecessor or a sealed S13B package. Reconcile `membrane.py` as **reference only**; extract safe concepts into the adapter; never import-and-execute the attachment as-is.
2. Inject the membrane behind the existing `agng_grag_op.product` / `operator_surface` continuation boundary. `cergctl run/resume` remains the supported human entry. The membrane returns typed descriptors for the already-named waits rather than bypassing them.
3. Adapt existing `source_projection`, `b4_execution`, `inference`, `vector_cache`, and `write_boundary` interfaces only after reading their signatures. Add a narrow port for a frozen source reader and a narrow port for run-local candidate output. Durable store mutations still use the existing G0-guarded path.
4. Extend S13B LinkML/JSON records by **versioned successor schemas** or sidecar references. Do not smuggle fields into v1 records.
5. Keep index and vector materialization as separately admitted offline phase artifacts. ANALYZE reads pinned indexes; it never installs packages, rebuilds Graphify, or silently refreshes vectors.

## 4. Minimal contracts for the successor

### 4.1 Run-bound request

Every call requires `run_id`, `wave_set_id`, request digest, source-snapshot digest, selected witness IDs/revisions, tool/profile version, input digest, evidence-contract digest, and exact M06 phase-admission reference where heavy work applies. A model cannot supply a raw source path, choose a global search scope, pick an arbitrary output path, or convert a status into an authority.

### 4.2 Closed tool surface

| Proposed tool | Data contract and maximum effect |
|---|---|
| `list_corpus`, `get_work_meta` | Paginated M01 metadata, including supported/pending format and unknown bibliographic fields. No corpus body or synthetic citation scheme. |
| `read_passage` | One pinned witness and exact locus/UTF-8 byte range; bounded window and cursor; source digest and raw-span digest returned. |
| `search_registry`, `search_exchange`, `search_structure`, `search_semantic`, `search_spark_candidates` | Read exact current RASe receipt/result references; preserve separate evidence classes, ranks and insufficiency terminals. No implicit re-extraction or index build. |
| `hybrid_search` | Fan-in only after five-terminal barrier; dedupe by witness+revision+span while retaining all lens contributors. |
| `segment_passage` | Retrieve or propose structure/topic/argument boundaries for a bounded selected witness. Return method/profile/score and source offsets; never cite segment ID as source. |
| `extract_senses`, `extract_arguments` | Candidate-only M02/M03 records; include voice, scope, alternative reading and searched countercontext. |
| `cite_verify` | Exact source bytes at exact claimed witness/revision/range; `EXACT` or typed non-success. Normalized candidate is not verified. |
| `stage_analysis` | Create-once run-local candidate with claim-to-citation coverage; no durable registration or source write. |
| `resource_snapshot` | Current measured M06 status/receipt reference. Unknown, stale or critical measurement blocks a heavy phase. |

Strict schemas reject extra fields, negative windows, zero/negative hit limits, empty source selection, unsupported locale/offset unit, and stale descriptors. Per-call maximum bytes, hit count, works scanned, elapsed time, model tokens and scratch quota come from a measured profile. The attachment's 2,400 characters/40 hits/12 neighbors/0.2 seconds are **prototype defaults**, not acceptance thresholds.

Avoid `run_command`, `shell=True`, generic `read_file`, unconstrained `curl`, and model-authored executable regex. A bounded regex-candidate experiment, if admitted, runs behind a precompiled named pattern registry, length/complexity checks, timeout, and per-work scan budget; **never** replaces the Owner's comprehensive Edgar Registry or promotes English function-word hits to ontology. All tool outputs are bounded and may return a content-addressed handle plus preview; a handle is not evidence until reopened and verified.

### 4.3 Typed result and lifecycle

One result binds `call_id`, idempotency key, exact input SHA-256, output SHA-256, full source/witness digest, profile digest, lens receipt digests, evidence class, relation status when relevant, truncation/omission count, boundary warnings, cursor/handle identity, and a terminal from:

```text
EXACT_RESULT | INSUFFICIENT_EVIDENCE | BACKEND_UNBOUND |
UNSUPPORTED_FORMAT | LOCATOR_CANDIDATE_ONLY | CITATION_MISMATCH |
BOUNDARY_RISK | RESOURCE_HOLD | STALE_SNAPSHOT | CUSTODY_HOLD |
UNKNOWN_EFFECT | CONFLICT
```

`BACKEND_UNBOUND` is mandatory when no vector backend is installed. An identical replay returns the same immutable result; same idempotency key with changed input is `CONFLICT`. A scratch handle is not an evidence receipt and cannot advance the five-lens barrier. Unknown effects are quarantined, not retried under a new ID.

### 4.4 GENERATIONS run-root descendants *(retained-from-v1)*

Suggested **descendants of the already bound run root**, not a second physical output root (S13A bind reverify at point of use):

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

Introduce successor `MembraneToolCall`, `MembraneToolResult`, `SegmentationCandidate`, and `InterpretationTrace` schemas; no existing S13B v1 schema is mutated. Minimum fields:

```text
run_id, wave_set_id, source_snapshot_digest, request_digest,
tool_name, tool_schema_version, call_id, idempotency_key,
input_digest, profile_digest, phase_admission_receipt_digest,
witness_id?, revision?, source_locator?, lens_receipt_digests[],
evidence_class, relation_status?, candidate_or_terminal,
output_digest, bytes_returned, truncated, cursor?,
boundary_warnings[], countercontext_status, provenance_parents[]
```

## 5. Philosophy-specific semantic apparatus

The analytical unit is not a “document” or an embedding vector. It is a **source-positioned passage within a witness**, with three separate coordinates:

1. **Textual:** exact edition/translation/revision, UTF-8 byte span, canonical citation scheme only if actually attested, and a supportable speaker/quotation/editorial posture.
2. **Discursive:** question, definition, distinction, premise candidate, conclusion candidate, objection, reply, qualification, counterexample, transition or unknown; a typed relation with S13B's explicit/editorial/candidate/unknown status.
3. **Interpretive:** source-local sense, scope, competing readings, diachronic or translation distinctions, strongest counterpassage found, limitations and unresolved remainder.

The cue patterns in `membrane.py` can nominate “because,” “therefore,” “sed contra,” modal language, etc. They cannot determine whether “since” is temporal, whether a dialogue speaker is the author, whether a term retained its sense, or whether a relation is philosophically sound. A structurally adjacent or semantically similar span never upgrades itself to source-explicit argument or metaphysical identity. Preserve `UNKNOWN` as a positive result.

**Segmentation is absent from the Python module.** Build it separately: (a) lossless format/native structure; (b) deterministic paragraph/heading baseline; (c) optional offline, one-work-at-a-time lexical/embedding tiling; (d) bounded argument-span nomination; (e) model critique only on admitted M04 windows. Keep source citation units (Stephanus/Bekker/AA/CTS only when present) beside internal segment IDs. Persist boundaries with method/profile and exact offsets; no source rewriting. Compare segmentation against in-domain human cuts *and* downstream citation/argument quality. A default `language=en` or `page` from the stub is forbidden.

**Citation law:** exact quote = exact raw-byte span under the claimed witness and revision. Normalized/fuzzy matching may help the user locate a candidate passage, but the candidate must be re-opened and verified at a new exact range. Paraphrases remain labeled interpretation with citation and cannot bypass claim-to-evidence coverage. The prototype's token-set score is not an acceptance metric.

## 6. Host and containment binding

The host measured 25,769,803,776 bytes (24 GiB) of physical memory via `sysctl -n hw.memsize` during v1 planning. That is not a proof that a fixed 18 GB is usable today. Inherit [M06's measured host profile](../../../WORKFLOWS/agng-sector13b-corpus-epistemics-resource-governance-v1.1.0/docs/HOST_RESOURCE_GOVERNANCE.md): current memory pressure, process RSS, wired/compressed/swap, disk reserve, model digest/context, graph/index residency, and phase locks. Default heavy-phase exclusivity remains `OLLAMA_GENERATION xor MLX_DENSE xor SPARK_CATALYSIS xor MAINTENANCE_COMPACTION`. Indexing/embedding is a separate admitted phase. A model-name estimate or bookkeeping `resident` set never admits work.

Treat source, index, scratch and GENERATIONS output as four **distinct capabilities**, not `workspace/corpus` and `analysis` directories that a constructor creates. Source is the Owner-renamed open-ended archive, read-only and run-frozen. Indexes are profile-bound rebuildable derivatives. Scratch is per-run, quota-bound and private. Durable output uses the single S13A `GENERATIONS/RLDLOMLAN/<wave-set-id>/<run-id>/` binding and existing G0-guarded write path. No write to `RLDLOMLAN GENERATIONS/` stub, iCloud, or the source archive. **S13A bind note *(retained-from-v1)*:** reverify `BIND.HOST.json` at point of use; the old stub path is never a write target.

No generic subprocess method belongs on the model tool surface. If a fixed utility is necessary, its exact executable, argv schema, environment, filesystem/network policy and timeout are tested independently; missing isolation fails closed. A macOS Seatbelt profile, even if available, is defense in depth and does not cure an arbitrary interpreter command, incorrect file containment, a source upload, or an unauthorized G0 write. Cloud/hybrid inference is disabled until its own provider/privacy admission; snippet-only transfer is not automatic consent.

## 7. Work packages, owners, and receipts

Preserve the sequential H0–H7 topology from v1, but rebind its stop conditions to the actual code. Each slice writes one create-once receipt with input/output hashes and before/after source/canon/registry digests; no gate passes because another agent said it did. Roles below are **proposed implementation offices**, not tasking or current authority grants.

| Gate | Exact slice | Receipt that closes it |
|---|---|---|
| **H0 — source audit + parent lock** | **Static attachment audit complete:** pin `7d92caef…` and the table in §2. Still remeasure active S13/S13B package, boot, host binding, source snapshot, custody and schema versions before a build. | Code-review receipt plus current parent/bind lock; not PASS merely because the source file was read. |
| **H1 — source and output capabilities** | New pure catalog adapter, bounded exact-window reader, safe locator and create-once run staging. No `build_catalog_stub`, `startswith` jail, full-work read, constructor writes or overwrite. | Traversal/symlink/race/format tests; exact source digest unchanged; unsupported items retained; 0 source writes. |
| **H2 — proxy and resource admission** | Strict tool/result schemas, typed error propagation, no arbitrary subprocess, full-digest scratch handles, M06 measured admission. | Missing engine/backend/telemetry fails closed; unknown cost never zero; no heavy effect before current receipt. |
| **H3 — five independent RASe paths** | Bind same-run Registry, Exchange, ASTsp, SSE and Spark descriptors. No reference-module `search_regex` or placeholder `_vector_query` as receipt substitute. | Five exact terminals or typed insufficiency; per-lens ranks/classes preserved; cross-run/edition merge rejected. |
| **H4 — philosophical context and segmentation** | M01–M04 witness/sense/argument/context records; offline structure-first segmentation candidate; exact citation verifier. | Wrong locator/edition/normalized offset rejected; cues stay candidates; qualification and countercontext survived windowing. |
| **H5 — bounded generation and critique** | One admitted model/profile produces substantive candidate, alternative reading, counterpressure and remainder through run-local staging. | No canned prose, no implicit explicit-relation promotion, claim-to-citation coverage; no durable registration on insufficiency. |
| **H6 — independent audit and product** | One designated A0 audit of exact bytes; current G0 registration; readable `cergctl result`. | Audit/candidate digest match, current custody, one writer, full lineage and noncanonical label. |
| **H7 — repeatability and pressure** | Blind disjoint holdout, interrupt/resume, duplicate/conflict, unsupported corpus formats, host pressure and source-drift canary. | No duplicate effect, zero structural absolute failures, non-regression against bound baseline, M07 release/reachability receipt. |

Only after H7 may a **separately admitted** runtime-selection successor consider this implementation. C0 can own schema/adapter design, G0 product integration and registration, M-AX structural/MLX evaluation, M-GX embeddings, and A0 one designated independent semantic audit **if their current offices and admissibility are confirmed at execution time**. No role receives a new lease or approval from this paragraph.

## 8. Evaluation: evidence of deeper semantic analysis

Calibration and holdout are frozen, disjoint and human-adjudicated across actual source forms. Include multiple voices, quotations, negation, modal qualification, source-local sense drift, dialogue/objection, missing/implicit inference, translation differences where witnessed, counterpassages, and genuinely underdetermined questions. Compare the active baseline to the membrane successor on *(v2 spine + retained-from-v1 metric detail)*:

- by-lens recall@k / MRR or nDCG, rank quality, source-span dedupe, and counterpassage recall;
- exact byte-citation reconstruction, stale-revision/wrong-locus/wrong-witness rejection and claim coverage;
- segmentation boundary F1/WindowDiff **and** downstream citation and relation accuracy (not raw boundary accuracy alone);
- source-explicit/editorial/model-proposed/unknown confusion and unsupported-upgrade count (absolute zero for false explicit-relation promotions);
- voice/posture, concept-sense and translation distinction; alternative-reading and counterevidence capture; remainder and calibrated abstention;
- completed verified results per memory/latency/token budget, p50/p95 latency, peak RSS, swap delta and disk amplification.

Do not inherit the prototype's “92% fuzzy” or hard-coded model-fit values as thresholds. Bind numeric quality thresholds to measured baseline and Owner-admitted profile. Structural absolutes have zero tolerance: source mutation, unresolvable primary citation, source-explicit promotion by model/similarity/heading, hidden tier, unauthorized writer, or absent resource admission. A model cannot be the sole judge of its own philosophical output. Synthetic fixtures establish mechanics, not philosophical validity.

## 9. Negative tests that the actual module specifically motivates

1. Catalog path `corpus-other/…` and output `analysis-other/…` must not pass a string-prefix containment check; symlink swap between check and open must not write/read outside bounds.
2. Constructing the adapter with an invalid/missing RunPlan must create **zero** directories or files. Missing catalog must not return a successful empty inventory.
3. An archive JSON or future format must appear as supported or pending/unsupported; no default `en` language or `page` citation invented; duplicate stems retain distinct witness IDs.
4. A 20-MB work with a 200-character request must not be wholly read into memory merely to return the window. Negative offsets and windows reject.
5. Normalization that changes character count must not shift raw byte offsets. Wrong/unfound locus and right quote elsewhere in the work must not verify.
6. Shuffled quote words and a near-match must not pass `_token_set_ratio` into exact citation. Missing `quotes` and `paraphrase:true` cannot authorize a cited product.
7. Missing `regex` dependency must fail the regex tool closed; pathological input, unbounded scan and omitted-hit cursor must obey pinned budget.
8. Unwired vector backend returns `BACKEND_UNBOUND`, never a list-shaped hit; `hybrid_search` cannot report success when a required child failed.
9. Identical offsets in different revisions/editions do not dedupe as one source. Five RASe lenses remain distinguishable after fan-in.
10. Arbitrary executable path, interpreter `-c`, missing Seatbelt and command-token evasion never open a subprocess route.
11. Unknown model cost or stale/critical M06 data denies admission; a set mutation masquerading as unload is caught by observed process residency.
12. Oversized result may use a full-digest run handle only within quota; identical replay is no-op, changed duplicate conflicts, and scratch preview cannot satisfy evidence.

*(retained-from-v1 adversarial cases still binding when not subsumed above — keep as additional checklist coverage)*

13. `../../` and symlink escape from source catalog; output alias into the source archive.
14. “Since” as temporal connective; “so” as discourse filler; an implicit argument with **no** lexical marker.
15. Dialogue speaker's objection falsely attributed to the author; editor's note treated as primary text; translated term globally equated to an original-language term.
16. Adjacent headings or graph path upgraded to entailment; embedding neighbor upgraded to influence; source-local interpretation upgraded to canon.
17. M04 context cut before a “however” qualification; omitted sibling section contains counterevidence; summary cited as primary source.
18. Generated descendant re-enters a later source snapshot and is counted as independent evidence for its ancestor.

## 10. Current disposition

The downloaded module **helps materially**: it resolves the v1 unknown and identifies precise tests and replacement boundaries. It does **not** shorten the implementation path by 767 lines. The code is a useful reference for a tool vocabulary and candidate patterns, but it cannot be imported into the active product or treated as a security membrane. H0's static-code substep is complete; current parent lock and H1–H7 remain unproved. The next admissible implementation slice is H1 in a versioned S13 source successor after current-parent remeasurement. No current GREEN/LIVE status is inferred from this blueprint.

**v2.5 merge disposition:** design SoT advances to this merge document. v2 and v1 remain byte-intact predecessors. Report `REVIEWED_SOURCE_DESIGN_MERGE / MEMBRANE_NOT_INTEGRATED / GREEN_NOT_CLAIMED`. NextExact after parent lock: `H1_SOURCE_OUTPUT_CAPABILITIES`.
