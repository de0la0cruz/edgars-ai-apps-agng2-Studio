# CERG Studio runtime 1.3.2

This additive runtime executes S13 + S26 as one source-analysis and generation unit, with local source processing and Claude cloud generation and review. Its output is a proposed, noncanonical local result. It does not activate the frozen historical production package or confer publication approval.

## Successor scope

This version addresses explicit quoted-phrase retrieval, duplicate evidence windows, and bounded continuation within a verified native source unit. Generation, critique, revision, final audit, their schemas, and the one-revision budget are unchanged from 1.3.0. The 1.3.0 package, installation, canary, and held runs remain immutable. A new accepted canary and independent result-bound review are required before activation.

## Start

Run `bin/cerg-play-v1.3.2 play` from the Studio folder. The user-facing `play-cerg.command` launcher checks/starts the dedicated Neo4j and Ollama services first. Select one to four catalog source leaves and enter a question. The runner selects bounded exact passages and executes the full pipeline:

1. Freeze source revisions and validate the selection with LinkML and Pydantic.
2. Run Registry, Exchange, ASTsp, SSE and RASe Spark, including actual embeddings, LanceDB, LlamaIndex/Neo4j, Apache Spark and Delta.
3. Release embedding and Spark workers; generate a candidate with Claude using only host-defined evidence IDs.
4. Critique in a fresh process/context; perform at most one requested revision in total. Revision keeps claim positions and preserves every role already judged grounded, correctly attributed and issue-free, while addressing flagged roles without broadening source qualifications. If the critique passes but the final audit rejects, the unused revision can address that audit, followed by fresh validation and audit.
5. Validate exact citation membership, source revisions, schema, exact quoted support, named-source attribution cues and raw completion identity.
6. Audit in another fresh model context; register and render locally only after PASS.

Generation, revision, critique and final audit use Claude Code 2.1.312 with the exact service model identifier `claude-opus-5-5`, high effort, and the existing first-party Claude Max OAuth login. Generation and review have separate hash-bound profiles and schemas. Every stage uses a fresh process/context; revisions receive the previous candidate and explicit feedback, while critique and audit receive the candidate and bounded evidence without the author's conversation. This provides separate review contexts, not different model providers.

The question, selected source passages, evidence catalog, lens contributions and candidate are sent to Claude as required by each stage. The archive as a whole is not sent. Source processing, embeddings, databases, checkpointing and results remain local. The hosted model identifier is not a pinned weight snapshot. Private reasoning stays in the raw provider trace; only canonical final candidate or review JSON reaches the next stage.

Every generation or review call starts in a new empty directory with safe mode, no persistent session, no user/project settings, no skills, and an empty strict MCP configuration. File, shell, browser and agent tools are unavailable. The only exposed tool is Claude's internal `StructuredOutput` JSON formatter. Safe mode disables CLAUDE.md context, auto memory, user hooks and installed plugins. Managed policy can still apply executable hooks, so this adapter requires all known pinned macOS policy paths to be absent before authentication, before a source-bearing call, and after completion. It reads no policy contents and refuses presence, symlinks or an unverifiable check; the pinned CLI still lists its two built-in plugins, which receive no executable tool capability. The CLI binary, flags, schema, system prompt and generation/review profiles are hash-bound. Raw private JSONL, including model reasoning, is saved before validation; only the canonical final JSON reaches subsequent stages.

These model reviews are distinct from human review and the historical A0/G0 roles. The host creates a hash-bound catalog of exact source quotes with document-scoped evidence IDs. The generator selects those IDs; the host supplies quotes and source locators. Each claim receives a verdict against only its chosen quotations, with full selected passages used to check qualifications. Exact quote membership is checked mechanically; semantic support remains a model judgment. All selected passages reach generation; per-lens prompt projections expose item counts and omissions while retaining complete hash-bound artifacts on disk.

The summary, alternative and counterpressure are analysis roles and must be labeled `INFERENCE` in both generated and resolved candidate schemas. Factual claim entries may be `PARAPHRASE` or `INFERENCE`. These labels do not bypass quotation support, source attribution, qualification or scope checks; a rejected candidate is never relabeled into acceptance.

## Commands

- `bin/cerg-play-v1.3.2 doctor` checks installed components, local services and the current verified installation binding.
- `bin/cerg-play-v1.3.2 sources` inventories every archive file, including unsupported files.
- `bin/cerg-play-v1.3.2 run --source '<opaque-source-id>' --question 'Your question'` starts a new run.
- `bin/cerg-play-v1.3.2 status --run-id ID` checks receipts.
- `bin/cerg-play-v1.3.2 resume --run-id ID` resumes at a completed stage boundary. Completed runs replay without model or store effects.
- `bin/cerg-play-v1.3.2 verify --run-id ID` also rechecks exact source revisions.
- `bin/cerg-play-v1.3.2 result --run-id ID` locates a completed result.

## Bounds and recovery

Selection uses the independently pinned source-support extraction package for all usable catalog leaves, including archive members, text, structured data, PDF/Office documents, images, and supported audio. It streams complete derivative maps with bounded selected evidence: one to four documents, at most 48 windows and 12,000 characters. Unsupported or empty leaves remain visible with their actual pending reason. Coverage records state extraction and selection omissions.

Generation and review prompts are capped at 128 KiB. Each fresh call permits at most two model messages, with a second message allowed only after the native JSON formatter rejects the first for a genuine schema violation. Limits are 8,192 output tokens per model request, 16,384 aggregate output tokens including reasoning, 540 seconds, and 1 MiB combined stdout/stderr. Generation accepts only the exact GeneratedCandidate schema with the host's allowed evidence-ID enum; the host then resolves those IDs to immutable quotations and source locators.

The first malformed input and its actual formatter error remain in the private trace; nothing is manually coerced. Generation schema repair preserves already valid text, role-appropriate kind, evidence-ID lists, claim positions and limitations; a genuinely invalid enum or analysis-role `PARAPHRASE` label can be corrected after an actual formatter schema error. A valid analysis-role `INFERENCE` label and valid factual-claim labels remain protected. Review formatting repair preserves typed judgments, claim identities and issue lists. A valid review, including REVISE, cannot trigger a formatting repair. This bounded schema correction is separate from the pipeline's one permitted substantive revision.

The enclosing worker has a 600-second timeout and owns the entire process group. Success requires a closed response, exact model/tool/auth identity, both stream EOFs, and verified process cleanup. There is no model fallback or network retry. Generation and review require network access and the existing first-party Claude Max login. Source files are read-only; outputs live beneath `GENERATIONS/RLDLOMLAN/studio-v1.3.2/<run-id>`.

LangGraph uses SQLite checkpoints plus create-once stage journals and artifact hashes. A partially started stage, code/dependency drift, changed source, invalid model output or failed audit produces a hold. No automatic effect retry or fabricated success receipt occurs. Preserve a held run for diagnosis and start a new run after fixing its cause; do not remove journals to force replay.

The dedicated Neo4j namespace is per run; vectors live in LanceDB. Apache Spark/Delta is distinct from the RASe Spark proposal capsules. Generated Markdown is rendered as inert text. Frozen `bin/cerg`, `bin/cerg-s26` and historical packages are retained. The browser bridge can select this version only after a separately verified 1.3.2 installation is recorded and the owner activates its environment setting. Earlier 1.2 and 1.3 jobs continue to dispatch through their original entrypoints.

Validation evidence and the current successful run are recorded in `runtime/studio-runtime-v1.3.2/installation.json` when final verification succeeds.

Local workers require at least 48 GiB physical memory, 32 GiB measured free/inactive/speculative memory, and 50 GiB free disk. Source-processing workers remain bounded and are released before language-model stages. The optional Qwen3-Next download is not required by the selected hybrid profile.

The earlier 8B and 32B local models remain installed for diagnostics. They are not automatic fallbacks for the selected cloud generation/review profiles; prior failed local candidates and reviews remain preserved. Playback verification requires four freshly qualified positive, negative, role/scope, and limitation-negative controls for the exact Claude review profile, plus an independent review of the completed result. Historical failed controls, fixture corrections and manual predicate adjudications remain separate immutable evidence. A completed pipeline alone does not establish verified readiness.

Runtime1.3.2 requires a verdict for every limitation in addition to the existing claim roles. Each limitation must be supported within the selected evidence and must distinguish extraction, selection, and source scope. A revision preserves accepted limitations exactly at their original positions and may change only flagged limitations; the one-total-revision budget is unchanged. The browser reports the exact reviewed claim and limitation counts only for a verified1.3.2 accepted result. Earlier runtimes and their evidence remain unchanged.
