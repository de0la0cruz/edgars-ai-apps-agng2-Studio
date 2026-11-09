# CERG-R(ASe)LDLOMLAN — Harness Membrane integration blueprint v3.0

**Status:** design successor; not implemented, admitted, GREEN, or LIVE.
**Supersedes for design:** [v2.5](./CERG_RASE_LDLOMLAN_HARNESS_MEMBRANE_INTEGRATION_BLUEPRINT.v2.5.md) (SHA-256 `5e36fa47d564829f942d62bc04452f2e068df173d7ecd8636bc043370660acac`). v2.5, v2, and v1 stay byte-intact.
**What v3.0 adds:** a phase machine and an epistemic-graph projection for Spark, Neo4j, Delta Lake, and Ollama on the measured 24GB Mini. Segmentation is the graph’s intake, not a side tool.
**What v3.0 does not relax:** v2.5 §2. `membrane.py` stays a reference prototype. No import-and-execute. No `startswith` jail. No fuzzy `VERIFIED`. No constructor writes. No second product controller. No Path-1, GREEN, or LIVE.

Report: `REVIEWED_SOURCE_DESIGN_V3 / MEMBRANE_NOT_INTEGRATED / GRAPH_NOT_ADMITTED / GREEN_NOT_CLAIMED`.
NextExact after parent lock remains `H1_SOURCE_OUTPUT_CAPABILITIES`, then the graph slices below.

## 1. Hardware decision

`sysctl` on this host reported 25,769,803,776 bytes (24 GiB). An M5 Pro at 24GB and ~307 GB/s is faster than the M4 Pro the earlier budget assumed. Bandwidth is not extra RAM. macOS plus a desktop session still uses about 4–6GB. A planning prior of ~18GB usable is not today’s free-memory proof.

M06 still admits work from a measured `ResourceAdmissionReceipt`: pressure, RSS, wired, compressed, swap, disk reserve, model digest, and phase lease. A name in a cost table never admits a resident. Unknown cost is not zero.

Planning priors, refused as admission:

| Resident | Prior | Rule |
|---|---|---|
| Spark local | ~3–8GB; plan 6GB | One JVM. `--executor-memory` is ignored. **Refuse while any `llm:*` is resident.** |
| Neo4j small | ~2–3GB if pinned | Heap 1g + pagecache 1g. Default heuristic is forbidden. |
| DuckDB / Polars | ~0.8GB | Preferred lake reader on this SKU. |
| Embedder 0.3–0.6B | ~0.9–1.6GB | INDEX only. |
| 8–14B Q4 | ~5–8GB | Co-resident with Neo4j-small only. The 8B is the fit pick, not the quality pick. |
| 12–26B | ~7–16GB | Overnight EXTRACT only, with Spark and Neo4j down. |

Do not co-reside Spark, Neo4j, and a 12–26B reasoner. Philosophy text on this archive is small data. DuckDB or Polars plus the `deltalake` Rust bindings read Delta tables without a second operating system. Spark stays a later remote lakehouse. `admit("spark:local")` is false while any large LLM is resident.

## 2. What is kept from the graph note, and what is rejected

| Note | v3.0 disposition |
|---|---|
| Segmentation mints the citable unit before any triple | **Keep.** Intake stage of the graph. Skip it and every edge hangs off a title or a raw chunk. |
| `span_id` shared by LanceDB, Delta, Passage, and ADU | **Keep, widened.** v2.5 forbids dedupe on work id plus character offsets alone. `span_id = "{witness_id}:{revision}:{char_start}:{char_end}"`. |
| Closed roles and closed relations; no free-string predicates | **Keep.** |
| No `MERGE (:Philosopher {name: modelString})` | **Keep.** Names resolve through catalog / InPhO / SEP. Unresolved surfaces stay `ConceptMention`. |
| Parameterized Cypher; model never holds Bolt; allowlisted queries | **Keep.** |
| `commit_subgraph(dry_run=true)` default | **Keep.** |
| Neo4j heap and pagecache pinned at 1g / 1g; vectors stay in LanceDB | **Keep** as the host profile to test, not as a live admit. |
| DuckDB `regexp_extract` at INGEST for citation structure | **Keep** as a membrane-owned library key, not a model-authored pattern, and not a replacement of the Edgar Registry. |
| LangChain / LlamaIndex as the writer or the loop | **Reject.** Optional client of typed tools only. |
| Microsoft-style Leiden community summaries on this box | **Reject.** Second model-heavy job. |
| `VERIFIED_FUZZY` ADUs `MERGE` into Neo4j | **Reject.** v2.5: normalized or token-set match is `LOCATOR_CANDIDATE_ONLY`, never `VERIFIED`. Only an exact raw-byte span under the claimed witness and revision may commit. Fuzzy and paraphrase stay in the extract log. |
| `analysis/` as a rival durable tree the constructor creates | **Reject as a root.** The extract log is a descendant of the bound `GENERATIONS/RLDLOMLAN/<wave-set-id>/<run-id>/` route. Reverify `BIND.HOST.json`. Do not write the `RLDLOMLAN GENERATIONS/` stub, iCloud, or the source archive. |
| Hard-coded 18/22GB `MemoryGovernor` bookkeeping set | **Reject as authority.** Phase names below are the policy. Admission is still a measured M06 receipt and a verified unload. |

## 3. Integration thesis

```text
frozen source snapshot (read-only archive)
  -> M01 catalog view + attested citation scheme
  -> segment: canonical | embedding-TextTiling | Aquinas template
  -> Passage   span_id + citation + raw byte range + sha256
  -> regex ADU candidates on those spans only
  -> windowed model extract, closed roles, closed relations
  -> cite_verify = EXACT or typed non-success
  -> run-root extract log (Delta-friendly JSONL) first
  -> commit_subgraph only for EXACT, dry_run default
  -> Neo4j projection (rebuildable)
  -> query_graph template, then read_passage for wording
```

The graph answers “who supports this, from which span.” The corpus answers “what the sentence says.” The model does not quote an edge label. A retrieval hit is a candidate. A triple is a candidate interpretation. Neither is a philosophical verdict.

Neo4j is not the system of record. The extract log is. The live graph is a projection that M07 can drop and rebuild. Durable product registration stays on the existing A0 audit and G0 path. The membrane does not write LanceDB, Delta, or Neo4j because a tool was called; those stores move only inside an admitted phase behind the existing component boundary.

## 4. Phase machine

`MemoryGovernor.require_phase` in the prototype only edits a Python set. v3.0 phases are exclusive leases. A phase starts only with a current M06 receipt and ends only when the resident process is observed gone.

| Phase | May be resident | Must be down | Work |
|---|---|---|---|
| INGEST | DuckDB or Polars | Spark, LLM, Neo4j | Sanitize. Structure-first passages. Bronze Delta of spans. Citation regex from the named library. |
| INDEX | Small embedder + DuckDB + LanceDB | Large LLM, Spark, Neo4j | Embedding-TextTiling, one work at a time. Persist `Segment` spans. Load InPhO/SEP seed into a named subgraph only if Neo4j is in its own later lease, not beside the embedder and a reasoner. |
| EXTRACT | Exactly one LLM | Spark, and Neo4j unless the model is ≤14B Q4 and the receipt says so | Windowed triples on segments already persisted. |
| GRAPH_UP | Neo4j small (~2–3GB pinned) | Spark, 26B | Batched parameterized `MERGE` from the extract log. Default dry-run. |
| ANALYZE | Neo4j small + one 8–14B, or Neo4j + hybrid cloud | Spark, 26B | `query_graph` then `read_passage`. |

Overnight EXTRACT with Neo4j stopped may use a 26B. ANALYZE with Neo4j up may not. Hybrid cloud, if ever used, still receives only `MembraneResult` snippets and still needs its own provider admission. Snippet-only transfer is not consent.

Seatbelt, if tested, may allow loopback to `127.0.0.1:11434` and `127.0.0.1:7687` and must still deny source writes. Missing isolation fails closed. Seatbelt is not the sole boundary.

## 5. Segmentation as intake

Unchanged from v2.5 §5, now ordered as the producer of `Passage`:

1. Lossless native structure: Stephanus letter, Bekker window, Aquinas article, TEI heading, paragraph.
2. Aquinas `videtur` / `sed contra` / `respondeo` / `ad N` is already a segmenter. Do not re-tile it.
3. Optional INDEX embedding-TextTiling with the same small embedder, one work, minimum about 8–12 sentences, no cut inside one Platonic speech.
4. Persist `{seg_id, citation_start, citation_end, char_start, char_end, method, score}` beside the catalog. `seg_id` is never a citation.
5. ANALYZE looks up cuts. It does not resegment the archive.

`segment_work` in v2.5’s tool table is `segment_passage` on one pinned witness. One work at a time. Never “segment the corpus.”

## 6. Closed graph schema

Canonical nodes are loaded from the catalog, InPhO, or SEP. The model does not mint them.

- `Philosopher {id, name, inpho_id?, wikidata_id?}`
- `Work {id, title, citation_scheme, edition, language}` — scheme and language only when attested. No default `en` or `page`.
- `Passage {id=span_id, citation_start, citation_end, char_start, char_end, sha256}`
- `Segment {id, method, grain, char_start, char_end}` — covers passages; does not replace them.
- `Idea {id, label, inpho_id?, sep_slug?}`

Extracted nodes always hang off a `Passage`:

- `ADU {role, span_text, verify, method}` with `role` in `claim | premise | objection | definition | respondeo | sed_contra`.
- `ConceptMention {surface, normalized, inpho_id?}` until a catalog or batch aligner sets `MAPS_TO`. The model does not merge mentions.

Relations:

| Class | Edges | Who may write |
|---|---|---|
| Provenance | `IN_WORK`, `BY`, `COVERS`, `EXTRACTED_FROM` | Membrane, from the catalog and the span |
| Argument | `SUPPORTS`, `ATTACKS`, `UNDERCUTS`, `DEFINES` | Model classifies regex-nominated windows; commit only if both ends are `EXACT` |
| Doctrinal | `ASSERTS`, `INTERPRETS`, `COMMENTS_ON`, `CITES` | Only after exact verify |
| Taxonomy | `BROADER_THAN`, `INFLUENCED_BY`, `MAPS_TO` | InPhO or SEP seed at INDEX. Never LLM-authored |

Any other predicate stays in the extract log as `proposed`. It does not enter the projection.

InPhO (thinkers, ideas, journals) and SEP slugs are the backbone taxonomy. Extraction attaches mentions to passages. It does not invent the taxonomy.

## 7. Tools added to the v2.5 closed surface

These do not replace §4.2 of v2.5. They specialize it.

| Tool | Writes? | Guard |
|---|---|---|
| `segment_passage` | Run-local segment records only | One pinned witness. Structure first. |
| `extract_triples` | No | Windowed. Schema-checked. Unknown role or predicate rejected. |
| `cite_verify` | No | `EXACT` or typed non-success. Fuzzy does not unlock commit. |
| `commit_subgraph` | Neo4j projection only if `dry_run=false` and phase is `GRAPH_UP` | `EXACT` ADUs only. Both ends of an argument edge already `EXACT`. Extract log appended first. |
| `query_graph` | No | Allowlisted templates. 50-row cap. Returns citation keys, not prose. |
| `read_passage` | No | Wording from the frozen witness, not from the edge. |

Allowlisted templates: `arguments_in_work`, `support_chain`, `neighbors_of_work`, `paths_between`, `who_asserts`, `arguments_grounded_in`.

Cypher is membrane-owned and parameterized. The model never sends a query string. No `MERGE (a:Philosopher {name: $modelName})`.

Illustrative shape, not an authority to run:

```text
MATCH (w:Work {id: $work_id})
MERGE (p:Passage {id: $span_id})
  ON CREATE SET p.citation_start = $citation_start,
                p.char_start = $char_start,
                p.char_end = $char_end,
                p.sha256 = $sha256
MERGE (p)-[:IN_WORK]->(w)
```

Argument edges use a closed `rel` property. Unlisted `rel` values fail the schema before Bolt is touched.

## 8. One chapter, as a test story not a run

Metaphysics Γ.4, Ross, only after H1–H4 exist:

1. `segment_passage` with `method=canonical` yields Bekker-window passages. Optional `embedding_tiling` adds segments that cover them.
2. Named-library `definition` / argument cues nominate. They do not label.
3. `cite_verify` against that revision. Failures stay in the extract log. They are not merged.
4. Unknown relations drop.
5. `commit_subgraph(dry_run=false)` only for `EXACT` passage, ADU, and closed edges.
6. A later question uses `query_graph(template="support_chain")` and then `read_passage` on the returned Bekker keys.

The reasoner does not see the book. Spark does not start. Neo4j does not receive an unverified quote.

## 9. Stack map

| Piece | After v3.0 |
|---|---|
| Regex | Membrane-owned nominator. Also DuckDB SQL at INGEST over the named citation library. |
| Ollama / MLX | One loopback model, swapped by phase. |
| Neo4j | Topology and citation properties. 2–3GB cap when pinned. No free `MERGE`. Rebuildable. |
| Delta Lake | Bronze passages and silver extract-log snapshots under the run root. Query with DuckDB `delta_scan`. |
| Apache Spark | Demoted. Remote later. Refused beside any large LLM. |
| LlamaIndex / LangChain | Client of membrane tools, never the writer. |
| SEP | Fetch adapter, cached into the frozen source view, not a live extract schema. |
| InPhO | INDEX seed ontology and `MAPS_TO`. Not live extract schema. |
| GraphRAG | `query_graph` + `read_passage`. No community-summary job on this Mini. |

## 10. Gates added under H0–H7

v2.5’s H0–H7 order stands. v3.0 binds three extra receipts. None of them is current authority to build.

| Slice | Closes when |
|---|---|
| H1 still first | Pure catalog, bounded window reader, create-once staging. Zero source writes. |
| H4-seg | Structure-first passages for one work. Aquinas not re-tiled. `span_id` includes witness and revision. `seg_id` is not a citation. |
| H4-cite | Wrong locus, wrong revision, and fuzzy match do not return `EXACT`. |
| GRAPH-1 | Dry-run commit writes the extract log and zero Bolt transactions. |
| GRAPH-2 | A non-`EXACT` ADU and an unknown predicate produce zero nodes. Pinned Neo4j memory is what the process actually holds, or the phase does not start. |
| GRAPH-3 | `query_graph` returns keys; `read_passage` returns the raw span; the edge label is not the quotation. |

Negative tests 1–18 of v2.5 still bind. Add:

19. Spark process present denies EXTRACT and ANALYZE.
20. Neo4j up denies a 26B admit.
21. Identical character offsets in two revisions do not share a `span_id` and do not `MERGE` into one `Passage`.
22. `dry_run=true` performs zero Bolt writes.
23. A fuzzy or paraphrase row in the extract log is absent from Neo4j after commit.
24. Model-supplied Cypher and `MERGE` on a raw personal name are rejected before the driver.

## 11. Disposition

v2.5 remains the static-audit spine. v3.0 is the host-and-graph successor: segmentation mints the passage, exact verify stamps the ADU, the extract log is the record, and the membrane is the only path that may project a `MERGE`. Spark does not sit beside Ollama on this 24GB Mini. Nothing in this document admits a run, opens Bolt, or claims GREEN.
