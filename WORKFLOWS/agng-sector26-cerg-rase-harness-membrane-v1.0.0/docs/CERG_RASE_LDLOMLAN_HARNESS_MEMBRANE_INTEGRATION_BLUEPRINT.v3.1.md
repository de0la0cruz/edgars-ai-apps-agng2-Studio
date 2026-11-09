# CERG-R(ASe)LDLOMLAN — Harness Membrane integration blueprint v3.1

**Status:** design successor after Capp0’s exact review. Not admitted, not integrated, not GREEN, not LIVE.
**Supersedes for design:** [v3.0](./CERG_RASE_LDLOMLAN_HARNESS_MEMBRANE_INTEGRATION_BLUEPRINT.v3.0.md) (SHA-256 `ef1013070821a2ba20a16f750fc514075cbf2d51f5f0bbfa132e036fb6193e4e`), the draft Capp0 reviewed. That file stays byte-intact.
**Static-audit spine, unchanged:** [v2.5](./CERG_RASE_LDLOMLAN_HARNESS_MEMBRANE_INTEGRATION_BLUEPRINT.v2.5.md) (SHA-256 `5e36fa47d564829f942d62bc04452f2e068df173d7ecd8636bc043370660acac`). v2.5, v2, and v1 stay byte-intact. This file does not rewrite v2.5’s historical nextExact.
**Merge source:** [CAPP0_V3_REVIEW_AND_MERGE_REQUIREMENTS.20260925.md](./CAPP0_V3_REVIEW_AND_MERGE_REQUIREMENTS.20260925.md). Eight findings and seven negative tests are resolved here. The review is not a runtime admission.
**What v3.1 does not relax:** v2.5 §2. `membrane.py` stays a reference prototype. No import-and-execute. No `startswith` jail. No fuzzy `VERIFIED`. No constructor writes. No second product controller. No Path-1, GREEN, or LIVE. No model pull, Spark start, Bolt open, or source/store edit follows from this document.

Report: `CAPP0_V3_REVIEW_MERGED / H1_IMPLEMENTED_NOT_AUDIT_PASS / MEMBRANE_NOT_INTEGRATED / GRAPH_NOT_ADMITTED / GREEN_NOT_CLAIMED`.

## 0. Current-state erratum (H1)

v2.5’s historical nextExact after parent lock was `H1_SOURCE_OUTPUT_CAPABILITIES`. That sentence stays in v2.5.

The create-once corrected-forward receipt `receipts/H1_SOURCE_OUTPUT_CAPABILITIES_CORRECTED_FORWARD.20260925T131800Z.v2.json` records a local implementation and 11/11 tests. Its own terminal is `C0_H1_IMPLEMENTATION_COMPLETE_NOT_AUDIT_PASS`. `admitted=false`. `integrated=false`. `green=false`. `live=false`. H1 is neither unstarted nor passed.

NextExact from that receipt: designated independent A0 audit of the exact corrected bytes, then G0 successor integration only if that audit PASS. This blueprint does not perform that audit.

## 1. Host identity

Measured on this host at merge time: `machdep.cpu.brand_string=Apple M4 Pro`, `hw.memsize=25769803776` (24 GiB). v3.0’s “M5 Pro” and 307 GB/s are dropped. They were attachment claims, not host measurements.

A fixed 4–6 GB operating-system reserve and a fixed ~18 GB usable budget are not operating facts. M06 admits heavy work only from a current `ResourceAdmissionReceipt`: pressure, free/active/wired/compressed memory, swap delta, process RSS of every resident, disk reserve, model digest, and phase-specific peaks. A chip name, a model-size table, or a Neo4j/DuckDB/Spark gigabyte figure is a hypothesis to canary. It is not an eligibility threshold. A wrong-chip or stale resource profile never admits heavy work. Process unload is observed, not inferred from a Python set.

## 2. What the graph note still contributes, and what the review removes

| Claim in the pasted note or in v3.0 | v3.1 |
|---|---|
| Segmentation before triples, so edges do not hang off a title or a raw chunk | **Keep as candidate intake.** A segmenter does not mint source authority. |
| Shared span identity across LanceDB, Delta, Passage, and ADU | **Keep, replaced.** Full domain-separated digest over witness, source digest, revision, and UTF-8 byte offsets. Character offsets are not the key. |
| Closed roles; no free-string predicates; no `MERGE` of a philosopher by model name | **Keep as staging law.** Those labels are candidates until a versioned schema and an independent audit admit a current `EdgeKind`. |
| Parameterized queries; model never holds Bolt | **Keep.** The membrane still never commits. |
| `dry_run` default | **Keep, widened.** Preview writes zero bytes to Delta and to Neo4j. |
| Neo4j heap/pagecache pins; vectors in LanceDB | **Planning priors to canary.** Not admission. Topology stays Neo4j; vectors stay LanceDB. |
| DuckDB or Polars plus `deltalake` instead of local Spark | **Rejected as a substitute.** Supplemental read-only planning tools may be tested separately. They do not replace Spark 3.5.7 or Delta 3.3.x. |
| Spark demoted to a later remote lakehouse | **Rejected.** Spark 3.5.7 bounded local catalysis stays constitutional. Leverage is time separation, not omission. |
| LangChain / LlamaIndex as writer or loop | **Reject.** Optional client of typed tools. Default path extraction and text-to-Cypher stay disabled. |
| Leiden community summaries on this Mini | **Reject.** Second model-heavy job. |
| `VERIFIED_FUZZY` committed into Neo4j | **Reject.** Exact raw bytes are necessary for a quotation. They do not by themselves make a relation source-explicit. |
| `analysis/` as a rival durable root | **Reject.** Run-local candidates stay descendants of the bound `GENERATIONS/RLDLOMLAN/<wave-set-id>/<run-id>/` route. |
| Membrane is the process that `MERGE`s | **Reject.** Membrane stages a create-once projection candidate. MINI/G0 is the sole durable writer. |

## 3. Constitutional bindings this blueprint does not amend

S13 v2.7.0 `CONSTITUTIONAL_COMPONENTS.md`: a constitutional component participates in every production run. Spark 3.5.7 is the bounded local catalysis engine. Delta Lake 3.3.x with Spark 3.5.7 is the selected ledger. Replacing either needs a separately named protocol successor, a migration, canaries, and Owner acceptance.

S13B `CONSTITUTIONAL_ADDENDUM.md`: five RASe parts remain. Production evidence still seals `RESULT_REGISTRY`, `RESULT_EXCHANGE`, `RESULT_ASTSP`, `RESULT_SSE`, and `RESULT_RASE_SPARK` in the same run. M06 default heavy-phase exclusivity remains `OLLAMA_GENERATION xor MLX_DENSE xor SPARK_CATALYSIS xor MAINTENANCE_COMPACTION`.

`AUTHORITY_AND_TRUTH.md` (v2.7.0): admitted graph state is Neo4j through MINI/G0. Temporal processing history is Delta through MINI/G0. Air, agents, LlamaIndex, and Spark are not that writer. The G0 gateway requires a current writer lease bound to the live epoch and fence.

LinkML `rase_graph.yaml` v2.2.0 `EdgeKind` does not contain `SUPPORTS`, `ATTACKS`, `UNDERCUTS`, `DEFINES`, `ASSERTS`, `INTERPRETS`, `COMMENTS_ON`, `INFLUENCED_BY`, or `BROADER_THAN`. Current kinds used for this mapping discussion are `EXPLICIT_RELATION`, `COUNTERPOINT_TO`, `CITES`, `SEMANTIC_NEIGHBOR`, `DERIVED_FROM`, and `RELATION_UNKNOWN`, among the enum already published. A new label enters only by a versioned schema successor. `RELATES {rel: ...}` is not a backdoor.

S13B M03 relation statuses stay `SOURCE_EXPLICIT_ARGUMENT_RELATION`, `EDITORIAL_ARGUMENT_ANNOTATION`, `ARGUMENT_RELATION_CANDIDATE`, and `RELATION_UNKNOWN`. Exact span verification proves where the words are. It does not establish that the relation is source-explicit.

S13B M02: InPhO, SEP, SKOS, or OWL material is imported only as a frozen, digest-addressed `EXTERNAL_REFERENCE` after license, provenance, privacy review, exact version and hash, mapped scope, human or Owner admission, and a G0 read-only reference join. No Tier 1A/1B mutation, no source-fact minting, no global `owl:sameAs`. This blueprint does not fetch into the Owner source archive. Missing reference data is `EXTERNAL_REFERENCE_UNBOUND`. It does not fabricate `Philosopher` or `Idea` nodes.

## 4. Integration path

```text
cergctl freezes run / question / witnesses
  -> M01 exact source window (UTF8_BYTE)
  -> five RASe terminals, including resource-isolated local SPARK_CATALYSIS
  -> seal RESULT_RASE_SPARK, stop Spark, observe the process gone
  -> M04 context and optional precomputed segmentation candidates
  -> M02 / M03 candidate senses, arguments, and proposed triples
  -> exact quote verifier + evidence-rank guard
  -> run-local immutable candidate / events
  -> membrane stages a create-once graph-projection candidate
  -> G0 gateway: epoch, fence, writer lease, LinkML digest,
     exact input hashes, idempotency, policy
  -> only then MINI/G0 commits the admitted snapshot / projection
  -> Neo4j bounded query template
  -> re-open M01 source bytes for wording
  -> M05 critique, one A0 audit, G0 registration
  -> M07 lifecycle
```

No new controller and no tenth component. The membrane validates and stages. It does not `MERGE`. A JSONL file and a membrane tool call are not an independent system-of-record admission. A separately admitted G0 append event precedes or atomically binds projection intent. An unknown partial effect is `UNKNOWN_EFFECT` and is reconciled under the same idempotency key. It is not a second blind `MERGE`.

Neo4j remains a rebuildable projection of admitted state (`REBUILDABLE_CACHE` where M07 says so). It is not the source filesystem, the Regular Expression Registry, or the custody ledger. Durable registration stays on the existing A0 audit and G0 path.

## 5. Phase machine

Phases are exclusive leases. A phase starts only with a current M06 receipt and ends only when the resident process is observed gone. Spark is not omitted from the run. It is stopped before generation.

| Phase | May be resident | Must be down | Work |
|---|---|---|---|
| RASe including `SPARK_CATALYSIS` | Spark 3.5.7 local, under its existing lease | Ollama generation, MLX dense, a second heavy phase | Five terminals. Seal `RESULT_RASE_SPARK`. |
| INGEST structure | Light orchestration; optional DuckDB/Polars read-only probe | Spark, LLM, Neo4j writer | Structure-first passage *candidates* from attested markup. Citation regex from the named library. Not a Spark replacement. |
| INDEX | Small embedder, only if the receipt admits it | Spark, large LLM | Optional embedding-TextTiling. Persist `Segment` navigation. Do not load InPhO/SEP unless `EXTERNAL_REFERENCE` is already admitted. |
| EXTRACT | Exactly one LLM | Spark | Windowed candidate triples on persisted spans. |
| GRAPH_STAGE | None of the durable stores | Spark, LLM | Validate and write the run-local projection candidate. `dry_run` is this phase: zero Delta bytes, zero Bolt bytes. |
| GRAPH_COMMIT | Neo4j only through the G0 lease | Spark, 26B, membrane Bolt | G0 commits the admitted snapshot. Membrane has no driver. |
| ANALYZE | Neo4j read plus one admitted 8–14B, or hybrid cloud under its own provider admission | Spark | Allowlisted query template, then `read_passage`. |

Overnight EXTRACT with Neo4j down may request a larger model only if that request’s own M06 receipt admits it. Co-residence of Spark, Neo4j, and a large reasoner is not granted by this page. Seatbelt, if tested, may allow loopback to `127.0.0.1:11434` and `127.0.0.1:7687` and must still deny source writes and deny membrane writes to Bolt and Delta. Missing isolation fails closed.

## 6. Segmentation

Unchanged contract from v2.5: `segment_passage` proposes boundaries for one pinned witness. It returns method, profile, score, and source offsets. A segment id is never a citation.

v3.1 adds only the intake order:

1. Attested native structure already in the witness (Stephanus, Bekker, Aquinas article, TEI heading, paragraph) becomes a `Passage` *candidate* linked to the M01 `CorpusWitness` and that witness’s citation scheme. The source bytes and the scheme determine the citable locus. The segmenter does not.
2. Optional embedding-TextTiling yields `Segment` navigation that may cover one or more passage candidates. It does not replace citation keys and it does not create a source fact.
3. “Aquinas is already a segmenter,” a minimum of 8–12 sentences, and “no cut inside one Platonic speech” are genre-aware test candidates. They are not universal rules. Suppress a split from attested structural markup and from evaluation, not from an assumed corpus identity.
4. ANALYZE looks up persisted cuts. It does not resegment the archive.

## 7. Span identity

v3.0’s `witness_id:revision:char_start:char_end` is withdrawn. It collides across source replacement, offset convention, normalization, and delimiter ambiguity.

Key input is the canonical structured tuple, retained beside the digest so a store can reconstruct it:

```text
schema_version
source_snapshot_digest
witness_id
source_digest
revision_id
offset_unit = UTF8_BYTE
start_byte
end_byte
```

`span_id` is the full SHA-256 of that tuple under the domain separator `agng.passage-span.v1\0`. H1’s window reader already accepts only `UTF8_BYTE`. A code-point offset, a different revision, or different bytes is a different id. Work, edition, translation, and citation scheme live on the M01 witness, not inside a shortened key.

LanceDB, Delta, and Neo4j may share that digest only after each store’s existing schema adapter validates its own join. Renaming rows is not a migration. Every join keeps its evidence class and source digest.

## 8. Graph candidates, not a new live schema

The model does not mint canonical nodes. Unresolved surface forms stay candidates until a catalog or an admitted `EXTERNAL_REFERENCE` aligns them. Missing InPhO or SEP is `EXTERNAL_REFERENCE_UNBOUND`.

Extracted argument units always attach to a passage candidate and carry an M03 status. A model-proposed `SUPPORTS` whose quotation is `EXACT` remains `ARGUMENT_RELATION_CANDIDATE`. It is not `SOURCE_EXPLICIT_ARGUMENT_RELATION` and it is not `EdgeKind.EXPLICIT_RELATION`.

| Proposed family | Staging label | Live graph |
|---|---|---|
| Provenance from catalog and span | `IN_WORK`, `BY`, `COVERS`, `EXTRACTED_FROM` | Only if a current `EdgeKind` and G0 policy already allow that provenance. Otherwise the label stays in the candidate record. |
| Argument, model-classified on nominated spans | `SUPPORTS`, `ATTACKS`, `UNDERCUTS`, `DEFINES` | Candidate until exact relational evidence and an independent audit map it. `COUNTERPOINT_TO` is the current counter-kind, not a synonym granted here. |
| Doctrinal | `ASSERTS`, `INTERPRETS`, `COMMENTS_ON` | Same rule. Exact wording is necessary and not sufficient. `CITES` already exists and still needs its own evidence class. |
| Taxonomy | `BROADER_THAN`, `INFLUENCED_BY`, `MAPS_TO` | Never from the model, from similarity, or from an unbound external file. Only a frozen `EXTERNAL_REFERENCE` after the admission in §3. |

Anything else stays `proposed` on the run-local candidate. It does not enter the live graph.

## 9. Tools

These specialize v2.5 §4.2. They do not replace it.

| Tool | Writes? | Guard |
|---|---|---|
| `segment_passage` | Run-local segment candidates only | One pinned witness. Structure first. `seg_id` is not a citation. |
| `extract_triples` | No | Windowed. Unknown role rejected. Proposed predicates stay candidates. |
| `cite_verify` | No | `EXACT` raw UTF-8 bytes, or a typed non-success. Exact does not set relation status to source-explicit. |
| `stage_projection` | Run-local candidate only | Create-once. Validates schema digest, hashes, and idempotency. Zero Bolt. Zero Delta. |
| `commit_subgraph` | Not a membrane tool | Withdrawn as a membrane write. G0 commits, and only with a current lease and fence. `dry_run` never reaches G0 mutation. |
| `query_graph` | No | Allowlisted templates. 50-row cap. Returns citation keys and evidence class, not prose. |
| `read_passage` | No | Wording from the frozen witness bytes, not from an edge label. |

Allowlisted templates remain `arguments_in_work`, `support_chain`, `neighbors_of_work`, `paths_between`, `who_asserts`, `arguments_grounded_in`. Each result is a candidate retrieval. The corpus sentence comes back only through `read_passage`.

Illustrative Cypher from v3.0 is not authority to run, and it is not membrane-owned. The model does not send Cypher. The membrane does not send Cypher. G0’s existing gateway does, after admission, with parameters bound to the staged candidate. No `MERGE` on a raw personal name.

## 10. One chapter, as a test story not a run

Metaphysics Γ.4, Ross, only after the A0 H1 audit PASS and the later gates exist:

1. Five RASe terminals for that frozen witness, including Spark, then Spark observed stopped.
2. `segment_passage` yields Bekker-window passage candidates from the attested scheme. Optional tiling adds segments that cover them and do not replace the Bekker keys.
3. Named-library cues nominate. They do not label.
4. `cite_verify` against that revision’s UTF-8 bytes. A failure stays a candidate. An exact quote of a model-proposed support stays `ARGUMENT_RELATION_CANDIDATE`.
5. `stage_projection` writes the run-local candidate. Dry-run stops there.
6. Only a later G0 lease may commit admitted nodes and current `EdgeKind` values.
7. A later question uses `query_graph` and then `read_passage` on the returned Bekker keys.

The reasoner does not see the book. Spark does not stay up beside it. Neo4j does not receive an unverified quote or a relation the source did not explicitly state.

## 11. Stack map

| Piece | After v3.1 |
|---|---|
| Regex | Named-library nominator inside the membrane. Also usable as a DuckDB read-only probe. Never a replacement of the Edgar Registry. |
| Ollama / MLX | Loopback inference, one heavy phase at a time, after Spark is stopped. |
| Neo4j | Admitted topology through MINI/G0. Vectors stay in LanceDB. Memory pins are canary priors. |
| Delta Lake 3.3.x | Constitutional ledger through MINI/G0, with Spark 3.5.7. Not a DuckDB-owned bronze/silver the membrane appends. |
| Apache Spark 3.5.7 | Constitutional local catalysis in `SPARK_CATALYSIS`. Required `RESULT_RASE_SPARK`. Then stopped. Not remote-optional. |
| DuckDB / Polars / `deltalake` | Supplemental read-only planning tools under a separate test. Not the selected contract. |
| LlamaIndex / LangChain | Client of membrane tools, never the writer. |
| SEP / InPhO | Frozen `EXTERNAL_REFERENCE` or `EXTERNAL_REFERENCE_UNBOUND`. Not fetched into the source archive by this blueprint. |
| GraphRAG | `query_graph` + `read_passage`. No community-summary job on this Mini. |

## 12. What to measure

Against a frozen baseline, two quality effects: span and citation reconstruction, including counterpassage retrieval; and relation-status confusion plus unsupported promotion count, with absolute zero tolerance for promoting a candidate to source-explicit. Host cost is measured per complete verified run: peak pressure, swap, RSS, queue time, phase transition, and graph rebuild time. A larger triple count is not deeper philosophy.

## 13. Gates

v2.5 H0–H7 order stands. H1’s local implementation is the erratum in §0. Later slices are not current authority to build.

| Slice | Closes when |
|---|---|
| H1 audit | Designated A0 audit of the corrected-forward bytes. PASS is not claimed here. |
| H4-seg | Structure-first passage candidates for one witness. `span_id` is the full digest in §7. `seg_id` is not a citation. Genre minima are probes, not universal cuts. |
| H4-cite | Wrong locus, wrong revision, wrong offset unit, and fuzzy match do not return `EXACT`. Exact quote does not set `SOURCE_EXPLICIT_ARGUMENT_RELATION`. |
| GRAPH-1 | Staging and dry-run write zero Bolt bytes and zero Delta bytes. |
| GRAPH-2 | A membrane Bolt or Delta write without a current G0 lease and fence is denied. A non-exact unit and an unknown predicate produce zero live nodes. |
| GRAPH-3 | `query_graph` returns keys and evidence class; `read_passage` returns the raw span; the edge label is not the quotation. |

Negative tests 1–18 of v2.5 still bind. v3.0’s tests 19–24 are superseded by these seven:

19. On this M4 Pro, a wrong-chip label or a stale resource profile never admits heavy work. Unload is observed.
20. The same run still seals five RASe terminals. Spark is stopped before generation. It is not omitted, and DuckDB does not stand in for `RESULT_RASE_SPARK`.
21. A membrane-originated Bolt or Delta write is denied without the current G0 lease and fence. Dry-run writes zero bytes to both stores.
22. An exact quote plus a model-proposed `SUPPORTS` remains `ARGUMENT_RELATION_CANDIDATE`, not `SOURCE_EXPLICIT` and not `SOURCE_EXPLICIT_ARGUMENT_RELATION`.
23. The same numeric offsets across changed bytes, revisions, or offset units receive different full span ids. Each store join retains evidence class and source digest.
24. Unbound InPhO or SEP returns `EXTERNAL_REFERENCE_UNBOUND`. It does not write `CERG-R(ASe)LDLOMLAN SOURCE/` and it does not mutate the Registry.
25. A partial graph transaction yields `UNKNOWN_EFFECT` and reconciliation under the same idempotency key. It does not issue a second blind `MERGE`.

## 14. Disposition

v2.5 remains the static-audit spine. v3.0 remains the reviewed draft. v3.1 is the design source of truth: segmentation proposes the passage, exact bytes locate the quotation, relation status stays candidate until the source or an editorial office says otherwise, Spark runs and then stops, and only MINI/G0 may commit Neo4j or Delta. Nothing in this document admits a run, opens Bolt, or claims GREEN.
