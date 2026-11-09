# ADR-001: Current provider APIs and SDK boundaries

- **Status:** Accepted
- **Reviewed:** 2026-07-13
- **Scope:** OpenAI, Dropbox, runtime, and parser integration choices

## Context

AG:NG Corpus Architect needs current provider APIs without scattering unstable SDK shapes through domain logic. It also needs deterministic tests that never call external services and must preserve source authorization, citations, and approval boundaries when SDKs evolve.

Primary references reviewed for this decision:

- [OpenAI file search](https://developers.openai.com/api/docs/guides/tools-file-search)
- [OpenAI retrieval/vector stores](https://developers.openai.com/api/docs/guides/retrieval)
- [OpenAI production practices](https://developers.openai.com/api/docs/guides/production-best-practices)
- [OpenAI model catalog](https://developers.openai.com/api/docs/models)
- [OpenAI JavaScript SDK v6.46.0 release](https://github.com/openai/openai-node/releases/tag/v6.46.0)
- [Dropbox OAuth guide](https://developers.dropbox.com/oauth-guide)
- [Dropbox JavaScript SDK reference](https://dropbox.github.io/dropbox-sdk-js/Dropbox.html)
- [Dropbox SDK v10.34.0 release](https://github.com/dropbox/dropbox-sdk-js/releases/tag/v10.34.0)
- [Dropbox webhooks](https://www.dropbox.com/developers/reference/webhooks)

## Decision

### OpenAI

- Pin official `openai` `6.46.0`.
- Use the Responses API for grounded answers and structured synthesis; do not use the Assistants API.
- Use OpenAI Files plus vector stores for normalized documents and invoke Responses `file_search` once with `include: ["file_search_call.results"]` for inspectable retrieval. Map and persist only revision-authorized results, then make a separate tool-free Responses call over that bounded evidence so answer generation cannot perform an untracked second search.
- Apply `tenant_id`, `corpus_root_id`, and selected `document_id` attribute filters before hosted search, then verify every hosted result against the active local mapping.
- Use current ranking controls (`score_threshold`, ranker, and hybrid semantic/text weights) through typed configuration.
- Pin the default environment value to `gpt-5.6-terra`, which the current model documentation identifies as the GPT-5.6 balance of intelligence and cost and supports Responses/file search. Keep all model choice in `OPENAI_MODEL` and validate behavior with evals before changing it.
- Parse structured outputs using `openai/helpers/zod` and validate citations again against stored local evidence.

The Files API currently uses `purpose: "assistants"` for files intended for vector-store retrieval in the official SDK type/API. That provider field is retained at the narrow upload boundary; it does **not** mean this application uses the Assistants API.

### Dropbox

- Pin the official registry package `dropbox` `10.34.0`. An upstream `v10.35.0`
  GitHub tag was visible during review, but the installable package used by this
  locked build was `10.34.0`; do not claim or pin an unpublished registry
  artifact.
- Use standards-compliant authorization-code OAuth with `state`, PKCE S256, exact redirect validation, short-lived access tokens, and offline refresh tokens because workers synchronize without an active browser.
- Use the official SDK's account, list/continue, download, upload/upload-session, refresh, and revoke behavior.
- Verify webhook raw bytes with HMAC-SHA256 using the app secret and enqueue cursor continuation work.
- Keep source read policy and output containment in application code because Dropbox content-write scope applies to the app's entire Dropbox access boundary.

Dropbox's generated/public TypeScript types have gaps around several binary response and refresh shapes. A single `createSdkTransport` boundary contains the minimal casts, and every argument/result crosses a Zod-validated typed adapter before domain code sees it. No cast is allowed to bypass path, revision, size, or containment validation.

### Runtime and persistence

- Pin Node `24.18.0` and pnpm `11.13.0`.
- Use strict TypeScript `6.0.3`; TypeScript 7 was not selected because the repository's lint/build ecosystem was not yet aligned for this implementation review.
- Use Next.js `16.2.10`/React `19.2.7`, PostgreSQL `18.4`, Redis `8.2.7`, BullMQ `5.79.3`, and Drizzle ORM `0.45.2`.
- Run Next development and production builds through its supported Webpack path with an explicit `.js` → TypeScript extension alias. The shared packages intentionally use Node-compatible ESM `.js` specifiers; Turbopack 16.2.10 does not remap those source specifiers while transpiling workspace packages.
- PostgreSQL is the durable trace; Redis is the retry/progress/cancellation queue.

### Document parsing

- TXT/Markdown/JSON are decoded without executing document content.
- CSV uses `csv-parse`, DOCX uses Mammoth raw-text extraction, and text-bearing PDF uses `pdf-parse`.
- Scanned/encrypted/empty/corrupt PDFs receive an explicit non-searchable outcome. OCR is not fabricated.
- Parser libraries remain behind a registry so a security/maintenance replacement does not alter retrieval or citation contracts.

## Consequences

- Provider API drift is concentrated in `packages/ai` and `packages/dropbox`.
- Real and deterministic mock adapters share typed contracts, allowing default automation to stay offline.
- Hosted metadata remains small and opaque; readable paths and precise citation maps remain local.
- Application validation is stricter than provider success: a provider response can succeed yet still be rejected for source-boundary, revision, locator, or structured-output reasons.
- Dependency/model upgrades require primary-doc review, typecheck, unit/integration tests, prompt-injection evals, and a non-sensitive live smoke test before this ADR is amended.

## Rejected alternatives

- **Assistants API:** rejected in favor of Responses and current vector-store/file-search capabilities.
- **A general orchestration framework:** rejected; typed adapters and a bounded application tool loop keep authority inspectable.
- **Filename-only identity:** rejected because moves, duplicate names, and revisions require Dropbox file ID/revision/hash identity.
- **Model-issued Dropbox write tool:** rejected; a validated, approval-gated application action owns writes.
- **Sending whole corpora in prompts:** rejected in favor of revision-aware bounded retrieval.
- **Provider metadata as the citation source of truth:** rejected; local stored revision/locator records authorize citations.
