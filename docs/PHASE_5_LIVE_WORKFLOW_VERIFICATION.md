# Phase 5 live-workflow verification

Verification date: 2026-07-14 through 2026-07-15, America/Detroit.

This record contains operational metadata only. It does not contain source bodies, prompts or model responses, credentials, tokens, cookies, encryption keys, or password material.

## Result

**Phase 5 is complete.** One isolated live Dropbox revision was synchronized, inspected, retrieved, synthesized, approved, and written back to Dropbox with its adjacent provenance manifest. The original input file was not overwritten. Screen recording was not required for this verification and remains deferred.

The full Dropbox corpus was deliberately not indexed. Seventeen original entries were visible under `/Corpus/Input`, so the small-test boundary was narrowed to `/Corpus/Input/Phase5-Test` before the first successful synchronization. The configured output boundary remained `/Corpus/Output`.

## Consent and boundaries

- The owner personally accepted the privacy acknowledgement.
- Active test corpus root: `/Corpus/Input/Phase5-Test`
- Active output root: `/Corpus/Output`
- Dropbox access type: App Folder
- Source behavior: read-only
- Output behavior: approval-gated
- Live providers: Dropbox and the dedicated OpenAI project

## First manual synchronization

The clean validation run completed with no retries or failures:

| Field                  | Verified value                    |
| ---------------------- | --------------------------------- |
| Trigger                | `manual`                          |
| Status                 | `completed`                       |
| Listed entries         | 2 (the test folder and one file)  |
| Uploaded/indexed files | 1                                 |
| Downloaded bytes       | 220,066                           |
| Parsed characters      | 213,258                           |
| Regex hits             | 17,807                            |
| Duration               | 23,235 ms                         |
| Dropbox file ID        | `id:UBxz2OssD0gAAAAAAAAAIA`       |
| Dropbox revision       | `016569c2e26667c000000036a1d3ee3` |
| Ingestion status       | `searchable`                      |

The Corpus interface displayed the exact filename, Dropbox identity, revision, searchable state, and regex trace for this revision.

## Contextual-status inspection

The interface exposed all required status controls: phenomenological report, hypothetical/subjunctive, cultural/linguistic, negated/disclaimed, and indeterminate. The retained live evidence in this small source set exercised hypothetical/subjunctive, negated/disclaimed, and indeterminate annotations. Their method was `deterministic_rules` and their review state was `rule-derived`; no status was presented as verification or refutation of a referent.

## Source-bounded chat

- Exact selected source revisions: 1
- Retrieval modes: exact, regex, and semantic
- Completed retained passages: 5
- Assistant model: `gpt-5.6-terra`
- Assistant citations: 2
- Provider retries: 0
- Citation preview: opened and verified against the frozen Dropbox file ID and revision
- Retrieval inspector: exact, regex, semantic, locator, provider-operation, and contextual-annotation metadata inspected

## Synthetic Architecture and Dropbox write

The `synthetic_architecture` run completed with one frozen source revision and five revision-backed citations. Citation validation passed. The draft and provenance were inspected before approval, and the owner-authorized approval was recorded before either Dropbox output was written.

| Artifact                  | Verified value                                                                                                                       |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Synthesis run             | `99b1c4bc-a5eb-4b97-822f-390343afef37`                                                                                               |
| Status                    | `completed`                                                                                                                          |
| Model                     | `gpt-5.6-terra`                                                                                                                      |
| Output status             | `written`                                                                                                                            |
| Markdown bytes            | 22,794                                                                                                                               |
| Markdown path             | `/Corpus/Output/2026-07-15__architecture-of-antigod-notgod-registerial-monad-field-modulation-and-di__0343afef37.md`                 |
| Manifest path             | `/Corpus/Output/2026-07-15__architecture-of-antigod-notgod-registerial-monad-field-modulation-and-di__0343afef37.md.provenance.json` |
| Markdown Dropbox revision | `016569c78552461000000036a1d3ee3`                                                                                                    |
| Manifest Dropbox revision | `016569c78656be7000000036a1d3ee3`                                                                                                    |

Dropbox showed both adjacent output files. The original input remained at its pre-test Dropbox modified time and size after the write; no source overwrite occurred.

## Dedicated OpenAI project

The Platform project filter was set to `AGNG Corpus Architect` (`proj_GSNbOBhneTVS8MRK8PZdA2J9`). The post-test provider state was intentionally small:

- Total spend for the selected period: `$0.28`
- Total model tokens: `101,145`
- Total model requests: `9`
- Hosted files: 1, ready
- Vector stores: 1, with one attached file
- Vector store ID: `vs_6a56e2f5f5588191964a1070d67f58cc`
- Estimated vector-store usage shown by Platform: 278 KB-hours

The project budget remains the previously confirmed `$12.00` monthly hard limit. The organization-level `$100.00` display is a separate organization control and does not replace the project limit.

## Diagnostic failures and compatibility corrections

Runs retains the failed diagnostic attempts that preceded the clean completion. They are an intentional audit trail, not unresolved live work. The following narrow corrections were required by the actual Node 24, Dropbox SDK, database, and two-process storage path:

1. Exact Dropbox revision downloads now use Dropbox's `rev:<revision>` addressing and verify the returned revision and file identity.
2. The Dropbox SDK boundary receives a narrow Node-native response `buffer()` compatibility shim.
3. Tenant/root-scoped path replacement tombstones a displaced active Dropbox identity before activating the replacement identity.
4. `NORMALIZED_STORAGE_DIR` is an absolute private path shared by the local web and worker processes.
5. Chat trace keys now remain unique when one retained passage contains repeated signals of the same retrieval mode.

Relevant implementation locations:

- `packages/dropbox/src/base-adapter.ts`
- `packages/dropbox/src/real-adapter.ts`
- `apps/worker/src/production-runtime.ts`
- `apps/web/app/(workspace)/chat/page.tsx`
- `.env.example`, `README.md`, and `docs/OPERATIONS.md`

## Current handoff state

- The local live application, worker, PostgreSQL, and Redis remain running.
- The active input boundary remains the isolated `/Corpus/Input/Phase5-Test` canary boundary.
- The full `/Corpus/Input` corpus has not been synchronized.
- Promotion to the full root is a separate, observable operation after this checkpoint; it should not reuse the canary sync idempotency key.
- The Phase 5 output and provenance manifest should be retained as the live validation artifact unless the owner later requests deletion.
