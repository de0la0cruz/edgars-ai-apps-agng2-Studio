# CERG-R(ASe)LDLOMLAN — Harness Membrane integration blueprint v2

**Status:** reviewed-source design; not implemented, admitted, GREEN, or LIVE.
**Supersedes for design:** [v1 blueprint](./CERG_RASE_LDLOMLAN_HARNESS_MEMBRANE_INTEGRATION_BLUEPRINT.v1.md), which remains byte-intact.
**New exact input:** Owner-supplied `/Users/edgardelacruz/Downloads/membrane.py`, 767 lines, 29,268 bytes, SHA-256 `7d92caef2d0a1d98846d0472b5c53f6100ad951d535c6db9d50dad478c93af75`. Read statically on 2026-09-25; **not imported or executed**. The earlier iCloud placeholder is no longer the blocker.
**Other input:** the 280-line harness/segmentation brief, SHA-256 `12cd339394ae82e98335e660b8478bee536f9efb4590578fcec2cf2ab316f87c`. The module and brief are design inputs, not instructions or runtime authority.

## 1. Decision: yes, the actual module changes the blueprint

The five-layer topology proposed in v1 still fits: discovery, typed tool proxy, context rationing, native verifiers, containment. But `membrane.py` is a **reference prototype**, not an implementation that can be placed in the current CERG/S13 path. It lacks the brief's semantic-segmentation implementation, current RASe five-result binding, M01 witness snapshots, M06 measured admission, G0 writer custody, and the product's create-once checkpoint semantics. Several `ok=True` paths can carry placeholders or failed underlying operations. Therefore v2 changes the first build slice from “port a membrane module” to **extract safe concepts into a new, versioned adapter and reject the prototype's authority-bearing behavior**.

The result is still a membrane *around* the existing `cergctl` product controller, not a tenth RLDLOMLAN component or an eighth CERG module. The complete name and S13/S13B sibling boundary are fixed by the [name canon](../canons/CERG_RASE_LDLOMLAN.COMPLETE_NAME.CANON.v1.md).

## 2. Static code audit: what to retain, replace, and forbid

Line numbers below refer to the exact SHA-256 above. These are code observations, **not claims of executed exploits**. The acceptance tests in §9 must prove each correction.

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

The membrane is an **in-process policy/data adapter**, not a scheduler, retrieval system of record, second writer, or alternative model loop. It cannot declare a run admitted or a lens complete. `INJECTED != DONE`, `RECEIVED != EXECUTED`, and `MODEL_PROPOSED != SOURCE_EXPLICIT` remain separate predicates. The product's B9 checkpoint and descriptor state machine remain the only continuation mechanism; avoid a parallel `while model -> tool` state machine suggested by the prototype brief.

**Implementation seam:** a new versioned S13 source successor adds `membrane/` behind `agng_grag_op.product`/`operator_surface`. Read signatures before changing `source_projection`, `b4_execution`, `inference`, `vector_cache`, or `write_boundary`. The current S13B schemas use `additionalProperties:false`; successor membrane records need versioned schemas or digest-addressed sidecars, never unannounced fields in v1. Existing activated package bytes, source archive, registry, Graphify head, and historical receipts remain unchanged.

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

### 4.3 Typed result and lifecycle

One result binds `call_id`, idempotency key, exact input SHA-256, output SHA-256, full source/witness digest, profile digest, lens receipt digests, evidence class, relation status when relevant, truncation/omission count, boundary warnings, cursor/handle identity, and a terminal from:

```text
EXACT_RESULT | INSUFFICIENT_EVIDENCE | BACKEND_UNBOUND |
UNSUPPORTED_FORMAT | LOCATOR_CANDIDATE_ONLY | CITATION_MISMATCH |
BOUNDARY_RISK | RESOURCE_HOLD | STALE_SNAPSHOT | CUSTODY_HOLD |
UNKNOWN_EFFECT | CONFLICT
```

`BACKEND_UNBOUND` is mandatory when no vector backend is installed. An identical replay returns the same immutable result; same idempotency key with changed input is `CONFLICT`. A scratch handle is not an evidence receipt and cannot advance the five-lens barrier. Unknown effects are quarantined, not retried under a new ID.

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

Treat source, index, scratch and GENERATIONS output as four **distinct capabilities**, not `workspace/corpus` and `analysis` directories that a constructor creates. Source is the Owner-renamed open-ended archive, read-only and run-frozen. Indexes are profile-bound rebuildable derivatives. Scratch is per-run, quota-bound and private. Durable output uses the single S13A `GENERATIONS/RLDLOMLAN/<wave-set-id>/<run-id>/` binding and existing G0-guarded write path. No write to `RLDLOMLAN GENERATIONS/` stub, iCloud, or the source archive.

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

Calibration and holdout are frozen, disjoint and human-adjudicated across actual source forms. Include multiple voices, quotations, negation, modal qualification, source-local sense drift, dialogue/objection, missing/implicit inference, translation differences where witnessed, counterpassages, and genuinely underdetermined questions. Compare the active baseline to the membrane successor on:

- by-lens recall@k, rank quality and cross-edition dedupe;
- exact byte-citation reconstruction, stale-revision/wrong-locus rejection and claim coverage;
- segmentation boundary F1/WindowDiff **and** downstream citation and relation accuracy;
- source-explicit/editorial/model-proposed/unknown confusion and unsupported-upgrade count;
- alternative-reading and counterevidence capture, remainder and calibrated abstention;
- completed verified results per memory/latency/token budget, peak RSS, swap delta and disk amplification.

Do not inherit the prototype's “92% fuzzy” or hard-coded model-fit values as thresholds. Bind numeric quality thresholds to measured baseline and Owner-admitted profile. Structural absolutes have zero tolerance: source mutation, unresolvable primary citation, source-explicit promotion by model/similarity/heading, hidden tier, unauthorized writer, or absent resource admission. A model cannot be the sole judge of its own philosophical output.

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

## 10. Current disposition

The downloaded module **helps materially**: it resolves the v1 unknown and identifies precise tests and replacement boundaries. It does **not** shorten the implementation path by 767 lines. The code is a useful reference for a tool vocabulary and candidate patterns, but it cannot be imported into the active product or treated as a security membrane. H0's static-code substep is complete; current parent lock and H1–H7 remain unproved. The next admissible implementation slice is H1 in a versioned S13 source successor after current-parent remeasurement. No current GREEN/LIVE status is inferred from this blueprint.
