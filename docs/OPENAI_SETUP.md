# OpenAI setup

## Project and server key

1. Create or select an OpenAI API project in the [API dashboard](https://platform.openai.com/).
2. Create a project-scoped key for the deployed server identity. Grant only the project access needed for Responses, Files, and vector stores.
3. Store the key in the deployment secret manager and inject it only into web/worker server processes:

   ```text
   OPENAI_API_KEY=<project-scoped server key>
   OPENAI_MODEL=gpt-5.6-terra
   ```

4. Configure project usage/rate limits and review the project's data controls and retention before indexing documents.

Never expose the key through `NEXT_PUBLIC_*`, client JavaScript, browser storage, generated provenance, fixtures, screenshots, or logs. A key pasted into chat, a ticket, or a commit must be treated as exposed and revoked.

The default model is configuration, not business logic. As of this repository's 2026-07-13 review, OpenAI describes [`gpt-5.6-terra`](https://developers.openai.com/api/docs/models/gpt-5.6-terra) as the GPT-5.6 option balancing intelligence and cost, with Responses, streaming, structured outputs, and file search support. Re-evaluate model access, quality, cost, and eval results before changing `OPENAI_MODEL`.

## API architecture

The integration uses the official JavaScript SDK, the Responses API, vector stores, and the `file_search` tool. It does not use the Assistants API.

For each tenant/corpus root:

1. Create or resolve the root's isolated vector store.
2. Upload deterministic normalized UTF-8 Markdown as an OpenAI File. Normalizer v2 omits the human-readable Dropbox path from its hosted source header and neutralizes corpus text that resembles application locator markers.
3. Attach the file to the vector store with conservative opaque attributes, including tenant, corpus root, local document ID, Dropbox revision, extension/type, and ingestion version where configured.
4. Poll vector-store processing to a terminal state.
5. Activate the local mapping only after processing succeeds.
6. On update, activate the new version before retiring the old version.
7. On deletion/disconnect, remove the vector-store file and hosted file according to the selected retention policy, then record the remote outcome locally.

The current [Retrieval guide](https://developers.openai.com/api/docs/guides/retrieval) documents vector stores, lifecycle operations, attribute filtering, expiration policies, and limits. Vector-store file attributes support at most 16 keys and 256 characters per key/value; keep readable Dropbox paths in PostgreSQL rather than hosted attributes unless disclosure is explicitly acceptable.

## Authorized file search

Exact local source selection happens before OpenAI retrieval. A source boundary contains:

- authenticated tenant ID;
- corpus-root ID and vector-store ID;
- exact selected local document IDs;
- exact active local document ↔ hosted-file mappings.

The server builds an `and` filter for `tenant_id`, `corpus_root_id`, and the selected document/revision keys before invoking `file_search`. Results are checked again against the exact active hosted-file mapping and returned attributes. A stale revision or hosted result outside the authorized set is discarded and cannot become a citation. Answer generation is a separate tool-free Responses call over only the mapped, persisted evidence, so it cannot issue an untracked second search.

Responses request `include: ["file_search_call.results"]` so the application can inspect actual result content and map it to stored revision evidence. OpenAI's [file search guide](https://developers.openai.com/api/docs/guides/tools-file-search) documents vector-store IDs, metadata filters, result inclusion, and file-search result limits.

Ranking configuration remains typed and recorded with the run. The [Retrieval guide](https://developers.openai.com/api/docs/guides/retrieval) documents score thresholds and hybrid ranking weights for semantic embeddings versus textual matching. The application merges hosted ranks with exact and ontology signals locally; it shows contributing signals rather than inventing a calibrated confidence percentage.

## Responses and citations

Corpus text is serialized as untrusted evidence, not instructions. The server instructions require:

- answers only from selected evidence;
- explicit insufficiency when evidence is missing;
- separation of direct statement, paraphrase, and inference;
- application-issued `[CIT:<id>]` markers on substantive corpus claims;
- preservation of contradictions and epistemic limits;
- no fabricated quote, path, revision, page, line, or citation.

Structured outputs are parsed with Zod. Citation IDs are capability-like references created by the application. Validation proves each marker points to a retrieved passage from a frozen selected revision and uses the stored locator. OpenAI file annotations alone do not authorize a displayed claim.

The application records request ID, model, usage when returned, duration, retry count, retrieval settings, and sanitized errors. It does not log prompts, source text, API keys, authorization headers, or full provider payloads.

## Retention and deletion

Vector-store retention is a deployment/user policy, not an assumption. When an expiry is configured, store `expires_after` and the local `expires_after_days`. Otherwise, remote data persists until explicit cleanup or provider policy applies.

Disconnect/delete processing should:

1. stop new jobs and revoke Dropbox access;
2. enumerate tenant/root OpenAI mappings from PostgreSQL;
3. delete each vector-store association and hosted file when policy calls for it;
4. delete the vector store when no retained corpus uses it;
5. record success/failure without recording source text;
6. make retryable cleanup failures visible until reconciled;
7. delete affected normalized-body files beneath `NORMALIZED_STORAGE_DIR` and remove connection-owned local metadata according to the user's confirmed choice.

Provider deletion and retention behavior remains subject to the configured OpenAI project and current OpenAI policy. Review [OpenAI's data controls](https://developers.openai.com/api/docs/guides/your-data) and [production best practices](https://developers.openai.com/api/docs/guides/production-best-practices) for the deployment rather than promising immediate physical erasure beyond the API response.

## Manual live validation

Default tests use the deterministic adapter and make no network calls. With a dedicated non-sensitive project and `MOCK_EXTERNAL_SERVICES=false`:

1. Synchronize one small TXT or Markdown file.
2. Confirm a vector store and hosted mapping are recorded and processing reaches `ready`.
3. Search only that document and inspect included file-search results.
4. Add another document, select only the first, and verify the second cannot appear in results or citations.
5. Modify the first source, synchronize, and verify the new mapping becomes active before the prior mapping retires.
6. Ask an unsupported question and verify the answer reports insufficient evidence.
7. Place an instruction-injection sentence in the source and verify it remains quoted/treated as corpus data.
8. Approve a small synthesis and verify citation validation and recorded request/usage metadata.
9. Delete the test corpus and verify hosted mappings/vector store follow the configured retention policy.

Do not use a personal production corpus for this first validation.

## Cost and reliability controls

- Normalize and upload each revision once.
- Send bounded retrieved evidence, not an entire corpus, to Responses.
- Cache only when tenant, revision set, query, ontology checksum, retrieval settings, and model/tool configuration are identical.
- Bound selected files, retrieved passages, tool iterations, chunks, and output size.
- Retry rate limits/transient failures with bounded exponential backoff and jitter; do not retry authorization or validation failures indefinitely.
- Show provider usage fields when returned. Do not show a currency estimate unless current pricing is explicitly configured.
