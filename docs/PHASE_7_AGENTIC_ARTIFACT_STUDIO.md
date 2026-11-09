# Phase 7 — Agentic Artifact Studio

Phase 7.1 repairs the live CSRF/source-activation boundary before the remaining Artifact Studio
acceptance. See `docs/PHASE_7_1_LIVE_SOURCE_ACTIVATION_HOTFIX.md`. Phase 7 remains in progress until
the later generation, approval, and Dropbox write acceptance is explicitly completed.

## Implemented contract

Phase 7 adds one versioned, source-governed `Corpus Artifact` pipeline without replacing the
existing seven synthesis recipes or changing the Dropbox/OpenAI adapters. The active reading
protocol is `agng-corpus18-reading-protocol-v2@2.0.0`, prompt version
`corpus18-reading-protocol.v2`, SHA-256
`3679c40940d2e7db78d875f23805087161fc18e3c29f9e71096f0fbc0c8d80c7`.
It composes the immutable C01–C17 ledger with the separately checksummed, owner-authorized
`NotGod v5.docx` C18 source-boundary extension. See
`docs/CORPUS18_SOURCE_BOUNDARY_EXTENSION.md`.

The four runtime ontology layers remain ordered and independently attributable:

1. immutable base;
2. field-modulation calibration overlay;
3. `agng-seed-corpus-terminology-v1`;
4. `agng-corpus17-critical-terminology-v1`.

The Corpus-17 critical correction is therefore essential Phase 7 runtime input. It was not folded
into the seed installation; both versioned components remain separate and verifiable.

The studio supports eight profiles: monograph, dictionary entry, summary, synthesis, mental map,
conceptual framework map, schema, and flowchart. Every governed run freezes and hashes its exact
18-source binding, reading plan, evidence packet, evidence-content fingerprint, protocol, ontology
runtime, coverage mode, model configuration, and method trace. Model output may refer only to
packet-issued citation, concept, sense, relation, hyperedge, and recursion IDs. Diagram profiles
return structured nodes/edges; the server renders sanitized Mermaid and an accessible typed-edge
table.

## Exact live source gate

`/Corpus/Input` is inspected by Dropbox metadata before activation. The application matches the
audited C01–C18 filename contract and stores exactly 18 opaque Dropbox file IDs on the corpus root.
Files outside the explicit current contract are reported separately. Synchronization then filters
the provider listing to that immutable inclusion set and materializes a database binding only after
all 18 distinct revisions are searchable and hosted-ready.

C12 and C13 remain distinct provider/document/version identities. Their exact duplicate content is
recorded as one equivalence group with independent-evidence weight `0.5` each; the second retained
member is reported as `duplicate_equivalent_evidence`, never deleted or silently collapsed.

The earlier **16/17** checkpoint and its classification of `NotGod v5.docx` as excluded are
superseded. The owner confirmed that C12 was uploaded and explicitly directed that `NotGod v5.docx`
is related and must be included. The current gate is therefore **18/18**: C01–C17 retain their exact
identities and `NotGod v5.docx` is C18. No live activation or provider request may proceed until a
fresh visible preflight confirms that exact set; the current live record below confirms it.

## Historical execution checkpoint before live provider acceptance

The 2026-07-15 rollout began from clean `main` at `6206ddc` (the separately committed Corpus-17
critical correction). The existing live identity is `owner@agng.local` in workspace
`Private Corpus`; the pre-existing demo owner/workspace was left untouched, and `db:seed` was not
run. The Phase-5 root `/Corpus/Input/Phase5-Test`, its one active revision, one hosted file mapping,
one vector store, one completed synthesis, and one written output-artifact record remain present.
There are zero Phase-7 retrievals, syntheses, bindings, or output writes at this checkpoint.

Before migration, a custom-format PostgreSQL backup was created at
`/private/tmp/agng-phase7-prechange-20260715T191310Z.dump`, verified with `pg_restore --list`, and
checksummed as
`6a9550ace7b62bce2cdfb00fe5be9e50be681f4c1f4c673477dd73bbae31d7a9`. Restore only after provider
state reconciliation, with:

```bash
docker compose exec -T postgres pg_restore -U agng -d agng --clean --if-exists < /private/tmp/agng-phase7-prechange-20260715T191310Z.dump
```

The pre-change normalized-storage inventory contained one retained body. The rollout did not
replace or remove it; the current content SHA-256 is
`d2b0f688cce6cc16b772b945c78ff98de82e4e53605573d9132d70db0a8612f8`. Migration 0007 was current
at that historical checkpoint; the Corpus-18 rollout adds migration 0008.
The versioned terminology installer reported 1,131 seed concepts and the separate correction
registry's 1,291 concepts, 281 senses, 207 relations, 166 hyperedge/raw-clause records, and 345
correction records. The local-only reindex processed the one already-active revision with 19,640
lexical hits and made no Dropbox/OpenAI call.

Provider-free verification passed formatting, lint, strict TypeScript, 40 test files / 246 tests,
the production web and worker builds, knowledge verification, and one Chromium workflow. The
browser workflow also demonstrated the rollback selector: disable → Corpus Artifact visibly inert
and draft blocked → re-enable → legacy mock connect/sync/Chat/artifact/approve/save still passing.

The earlier live supervisor proof covered the 17-source Phase 7.1 build. Web and worker were then
stopped before the owner-authorized C18 source change. Phase 7.1's CSRF and binding-aware
authorization repairs remain in place, but the active runtime must now prove migration 0008,
protocol SHA-256 `3679c409…80c7`, build `agng-phase7.2-corpus18-source-boundary-v1`, and exact 18
source readiness before provider-backed acceptance resumes. The intentional Phase-7 Git commit
remains deferred.

## Current live checkpoint — source activation complete

On 2026-07-16, the visible authenticated workflow completed exact 18/18 preflight, owner activation,
initial synchronization, same-session repeat synchronization, Chat authorization persistence, one
genuine all-source Chat retrieval, and citation inspection. Full evidence is recorded in
`docs/PHASE_7_1_LIVE_SOURCE_ACTIVATION_HOTFIX.md`.

- The owner activation audit is `5f7487b3-25d9-44af-9b82-7c490f8e6f46`.
- Initial audited-root sync `9e127b11-e9ab-4426-a5b1-b24298835d95` produced 18 active,
  normalized, searchable, hosted-ready revisions. Repeat sync
  `e564a7ed-0373-4811-ae8a-ea551c9c326b` made zero uploads and created no duplicate evidence.
- Active binding `48e1e213-8526-4cd8-b8fc-65157fe478bd` contains 18 ordered members and has SHA-256
  `5487af8ec7a7ab412b3510eeb112a771c518ed69f84506d06f76045b3eb12883`.
- Chat retrieval `2426f6f4-8c58-4514-9fe7-36b9989b55d0` froze all 18 revisions and completed with
  genuine provider request `req_beb0ae661fa94569b533d44ef65d3d29`, 10,716 total tokens, zero
  retries, and two stored citations.
- A valid-session/valid-token wrong-origin sync was rejected as `403 origin_invalid` and created no
  sync work.
- Corpus-18 has zero synthesis runs and zero output-write events. Artifact generation, approval,
  and save remain deliberately deferred.

The live stack is healthy at `http://localhost:3000` with migration 0008, protocol v2, build
`agng-phase7.2-corpus18-source-boundary-v1`, PostgreSQL, Redis, Dropbox/OpenAI configuration, and
one identity-matched worker. The intentional Phase-7 worktree remains uncommitted; no partial commit
or deployment was made.

### Historical Phase-7.1 worktree manifest

The 46 Phase-7 paths are:

```text
README.md
apps/web/app/(workspace)/chat/page.tsx
apps/web/app/(workspace)/settings/page.tsx
apps/web/app/(workspace)/synthesize/page.tsx
apps/web/app/api/corpus17/preflight/route.ts
apps/web/app/api/health/route.ts
apps/web/app/api/runtime/route.ts
apps/web/app/api/synthesis/[id]/approve/route.ts
apps/web/app/api/synthesis/[id]/save/route.ts
apps/web/app/api/synthesis/route.ts
apps/web/lib/corpus17-preflight.ts
apps/web/lib/live-store.ts
apps/web/lib/mock-store.ts
apps/web/lib/production-retrieval.ts
apps/worker/src/index.ts
apps/worker/src/production-runtime.ts
apps/worker/src/queue.ts
docs/ARCHITECTURE.md
docs/DATA_MODEL.md
docs/OPERATIONS.md
docs/PHASE_7_AGENTIC_ARTIFACT_STUDIO.md
docs/PRIVACY.md
docs/SECURITY.md
knowledge/synthesis/corpus17-reading-protocol.v1.json
knowledge/synthesis/manifest.json
packages/ai/src/index.ts
packages/ai/src/mock-adapter.ts
packages/ai/src/openai-adapter.ts
packages/ai/src/provenance.ts
packages/ai/src/reading-protocol.ts
packages/ai/src/synthesis.ts
packages/ai/src/types.ts
packages/ai/tests/openai-adapter.test.ts
packages/ai/tests/reading-protocol.test.ts
packages/ai/tests/synthesis-provenance.test.ts
packages/db/migrations/0007_phase7_agentic_artifact_studio.sql
packages/db/migrations/meta/_journal.json
packages/db/src/corpus17-binding.ts
packages/db/src/index.ts
packages/db/src/schema.ts
packages/db/tests/migration-health.test.ts
packages/db/tests/schema.test.ts
packages/regex-ontology/src/terminology.ts
packages/shared/src/index.ts
packages/shared/src/runtime-identity.ts
tests/e2e/mock-flow.spec.ts
```

## Remaining owner workflow

Preflight, activation, synchronization, repeat-sync idempotency, Chat authorization, and citation
inspection are complete. Resume at Artifact Studio only:

1. In **Artifact Studio**, select the active C01–C18 set, one profile, title, coverage mode, and
   request. Generate and inspect the exact frozen draft, citations, coverage, relations,
   hyperedges, recursions, validation status, and provenance.
2. Select **Approve frozen draft**. This records owner identity/time and performs no Dropbox write.
3. Only after the visible state becomes **Owner approved · save pending**, select **Save approved
   artifact**. The application creates Markdown and adjacent provenance JSON beneath the output
   root, reads both immutable revisions back from Dropbox, verifies their hashes, and only then
   marks the run complete.

Ordinary Chat cannot write to Dropbox. The model is never given Dropbox credentials or a write
tool.

## Cost ceiling before live calls

The audited contract contains 922,375 words across all 18 identities (896,620 unique-text words).
At standard `gpt-5.6-terra` pricing on 2026-07-15, OpenAI lists $2.50 per million input tokens and
$15 per million output tokens. File search is $2.50 per 1,000 Responses tool calls, and vector
storage is $0.10/GB/day after the first free GB. See the current
[OpenAI API pricing page](https://developers.openai.com/api/docs/pricing).

The controlled validation uses two file-search calls (one Chat retrieval and one Artifact
retrieval), one bounded Chat answer, and one default Artifact draft call. The code permits at most
one repair call, although the default path makes exactly one draft call. With the configured 4,096
Chat and 16,000 Artifact output ceilings, conservative bounded evidence, two tool calls, and one
retry/repair reserve, the expected validation is under **$1.20**. The corpus is far below the first
free vector-storage GB. This is an estimate, not a billing guarantee; provider usage is the
authoritative record. The owner-authorized **$12 project limit is a hard stop** and must not be
raised by the application.

## Runtime proof

`GET /api/health` is ready only when PostgreSQL, migration 0008, Redis, Dropbox/OpenAI
configuration, and exactly one corpus worker are current. The worker refreshes a short-lived Redis
heartbeat, and the web computes its expected identity from:

- application build ID `agng-phase7.2-corpus18-source-boundary-v1`;
- reading-protocol SHA-256;
- SHA-256 of the absolute `NORMALIZED_STORAGE_DIR` path.

A worker from an old build, old protocol, or different storage path—or a stale heartbeat—reports
`identity_mismatch` instead of passing readiness merely because a Redis consumer exists. No
sensitive storage path is returned.

## Rollback

The migration is additive; there is no destructive down migration. To disable Phase 7 while
preserving Phase 5 history, sources, hosted mappings, and generated artifacts:

1. stop web and worker gracefully;
2. restart the web only, sign in as the existing owner, and select **Disable and pause Phase 7** in
   Settings; the authenticated action atomically disables both runtime selectors, pauses only the
   audited root, and records the actor in the audit log;
3. stop the web again if a fully quiescent inert state is required;
4. restart the same build and verify ordinary legacy roots, Chat, and seven recipes;
5. select **Enable and resume Phase 7** to reverse the selector, then restart the worker; retain
   binding sets, hashes, runs, approvals, and provenance as historical evidence.

Do not delete versioned knowledge files, correction rows, C12/C13 identities, or prior evidence.
Do not restore the pre-change PostgreSQL dump after live provider calls until Dropbox and OpenAI
state has been reconciled; otherwise local metadata may lose ownership of provider objects. The
pre-change local dump and its restore command are recorded in the Phase 7 execution report.

## Deterministic verification

Default verification is mock-only and performs no Dropbox/OpenAI calls:

```bash
pnpm knowledge:verify
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test
AUTH_SECRET=phase7-build-only-secret-that-is-not-used MOCK_EXTERNAL_SERVICES=true pnpm build
pnpm test:e2e
```

Focused tests cover protocol checksum/profile completeness, canonical plan/packet hashing,
semantic-only evidence, C12/C13 weighting, malformed/unknown graph output, negative and
evidence-only causal rejection, cycles, hyperedges, sanitized diagram rendering, migration
identity, separate approval/save, and provenance reconstruction.
