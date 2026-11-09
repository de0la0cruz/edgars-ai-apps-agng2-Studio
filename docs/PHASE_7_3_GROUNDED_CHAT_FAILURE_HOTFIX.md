# Phase 7.3 grounded Chat failure hotfix

## Historical failure boundary

The owner acceptance query reached the active Corpus-18 binding and completed bounded retrieval.
Durable run `501e87f9-db3b-497f-90a5-73ee27b7c55e` froze 18 sources and retained 20 passages.
Its file-search operation completed without provider retries, but the run had zero answer citations and
zero committed chat messages. This confines the historical failure to the second, grounded-answer
operation or its validation/persistence path; Dropbox synchronization and retrieval were not the
failure.

The previous adapter retained only the answer's parsed payload. The provider response status,
`incomplete_details`, answer request ID, and answer usage were discarded before validation. The
OpenAI SDK returns `output_parsed = null` for non-completed Responses. That null was passed into the
grounded Zod schema, and the streaming route then replaced every typed error with `The grounded chat
request failed.` The exact historical answer status cannot be reconstructed after the fact because
the application did not persist it. No diagnostic provider call was made to speculate about it.

## Repair

- The OpenAI adapter now checks response status and incomplete reason before grounding validation.
  Safe status, request/response identity, and usage survive as typed metadata. Completed invalid
  output is stored only in a private non-rendered system message with redacted issue counts; it is
  never written to logs or the public error payload.
- The ordinary Chat output ceiling is 8,192 tokens for the bounded monograph acceptance query. A
  `max_output_tokens` incomplete response remains fail-closed and is identified explicitly; it does
  not silently continue or create an artifact.
- SSE failures distinguish request, retrieval, answer generation, answer validation, and atomic
  persistence. The UI displays a safe stage plus run/request references.
- User message, assistant answer, and citation links commit in one database transaction.
- `GET /api/chat` rehydrates only the signed-in user's latest committed answer from PostgreSQL. A
  reload does not call Dropbox or OpenAI.
- The exact Phase 7.3 query is a byte-for-byte fixture. A focused test proves ordinary Chat creates
  no synthesis and no output artifact.
- Playwright forces mock mode, empty provider credentials, an isolated database name, Redis DB 15,
  and temporary normalized storage even when a live `.env` exists.

No migration, synchronization, reindex, upload, vector-store mutation, synthesis, approval, or
Dropbox write is part of this hotfix. The immutable ontology components and active Corpus-18 binding
are unchanged.

## Recovery checkpoint

Before source edits, the worker and web were stopped in that order. The protected local recovery
bundle is `phase7.3-20260716T125832Z` under the owner's Application Support backup directory. The
directory is mode `0700`; its source snapshot, binary patch, database dump, and 19-record normalized
checksum inventory are mode `0600`. The bundle excludes `.env` and normalized corpus bodies from
the source archive.

## Validation

The provider-free preflight must run with mock mode forced, provider credentials empty, the isolated
test database/Redis namespace, and temporary normalized storage. Focused adapter, SSE, client, and
retrieval tests must pass before the complete repository gate. Live acceptance is recorded only
after that gate and a clean restart of exactly one web process and one worker.

## Controlled live result

The single authorized live submission reused completed 18-source retrieval run
`501e87f9-db3b-497f-90a5-73ee27b7c55e` with 20 retained passages. The provider completed generation,
but the answer failed the application citation/grounding audit. The UI showed the safe
`answer_validation` stage and run ID. Because this was not a provider-proven
`max_output_tokens` incomplete response, no continuation or second paid call was authorized.

The call occurred immediately before private invalid-output durability was added, so its answer
request ID, token usage, raw invalid output, and exact validation issue counts are unrecoverable.
The existing run is now durably marked `chat_citation_validation_failed` without inventing those
missing fields. The post-call counts remained unchanged at 14 sync runs, 6 retrieval runs, 3
committed assistant messages, 1 synthesis run, and 1 output artifact. No Dropbox or artifact action
occurred.

The repaired path now preserves any future completed validation failure atomically as a private
system message, records only safe issue counts on the retrieval run, restores that failure on page
reload, and includes the provider request identity in the safe owner-visible error. A successful
answer clears the run-level failure and commits user, assistant, and citation rows atomically.
