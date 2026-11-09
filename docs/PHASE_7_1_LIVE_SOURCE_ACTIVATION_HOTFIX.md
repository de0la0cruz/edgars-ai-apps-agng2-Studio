# Phase 7.1 live source-activation hotfix

> Current source-boundary note: the owner subsequently required `NotGod v5.docx` to be included as
> additive C18. Any 17-source checkpoint below is historical evidence for the hotfix, not the
> current activation gate. Current activation uses protocol v2 and requires exact C01–C18; see
> `docs/CORPUS18_SOURCE_BOUNDARY_EXTENSION.md`.

Prompt identity: `agng-phase7.1-live-source-activation-hotfix-v1`

Overall Phase 7 remains **in progress** until the separately deferred Artifact Studio
generation/approval/write acceptance is complete. This hotfix stops after one real, all-source Chat
verification and must not write an output artifact.

## Preserved boundary

The hotfix was started on `main` at baseline commit
`6206ddc1854f8056dfda6622b07e2cb2af2cddeb`, on top of the intentionally uncommitted Phase-7
worktree. No reset, checkout, stash, clean, or partial commit was used.

The pre-hotfix safety material is outside the repository:

- worktree source bundle:
  `/private/tmp/agng-phase7.1-worktree-20260715T220035Z.tar.gz`, SHA-256
  `0480df47706bfbf965dc4fe2dca5ed670d2ad32de7752c2be5c5e95897d79c1d`;
- tracked binary patch:
  `/private/tmp/agng-phase7.1-tracked-20260715T220035Z.patch`, SHA-256
  `e64be8f7ce6efbfcf4da2b4c6308ff7929d60843ead0309bbcd456e97f2f0e81`;
- PostgreSQL custom archive:
  `/private/tmp/agng-phase7.1-prehotfix-20260715T220035Z.dump`, SHA-256
  `4033a09999c0154f9c7f651e61817fa24065e0642db9da90d6313c9e75a6a625`.

`pg_restore --list` validated the archive. The normalized-storage inventory contained one file,
whose filename and content SHA-256 were both
`d2b0f688cce6cc16b772b945c78ff98de82e4e53605573d9132d70db0a8612f8`.

## Proven failures

The canonical direct-local origin is `http://localhost:3000`, with
`TRUST_PROXY_HEADERS=false` and `MOCK_EXTERNAL_SERVICES=false`. The preserved authenticated browser
session could load `/chat` and `/api/state`, while the server log recorded `POST /api/sync` returning 403. No active sync, retrieval, or synthesis job existed at the boundary, and the rejected request
created no new `sync_runs` row or provider work.

The CSRF failure was a token-lifecycle defect, not an origin allowlist or authentication defect:

1. `/api/runtime` issued the readable `agng_csrf` double-submit cookie for eight hours.
2. The Better Auth session outlived that cookie.
3. Authenticated workspace pages loaded `/api/state` but did not refresh the CSRF cookie.
4. After cookie expiry, `apps/web/lib/client-api.ts` omitted `x-csrf-token`.
5. `apps/web/lib/http.ts` correctly failed closed before synchronization persistence or enqueueing.

Chat's initial zero-source state was separately correct. At the diagnostic boundary the database had
one searchable Phase-5 revision, no audited Corpus-17 root, no active binding set, and no binding
members. The client also could not distinguish an absent selection for a newly activated binding
from an intentionally empty selection.

## Repair

- The existing exact-origin plus double-submit design remains in force.
- Before a mutation, the client reissues the existing CSRF cookie only when it is absent. A single
  retry is permitted only after a server-classified `csrf_invalid` 403, which proves the first
  mutation was rejected before business logic. Origin failures are never retried.
- Security rejections return a non-secret `origin_invalid` or `csrf_invalid` code and request ID;
  production authentication failure remains a distinct 401.
- The server-derived live read model marks a Corpus-17 document authorized only when the current
  active binding row still resolves through the active exact revision, normalized locator, ready
  hosted mapping, ready root vector store, enabled runtime, active root, active Dropbox connection,
  and authenticated tenant.
- A new active binding defaults to all 17 ordered members. A deliberate subset is persisted against
  that binding checksum. A new checksum invalidates the stale selection and defaults to the new
  exact set.
- Chat polls only while the audited binding is not ready, exposes stage-specific guidance, and does
  not require logout or application restart to observe activation.
- Retrieval verifies each selected source against the immutable active binding row and freezes the
  selected versions in C01–C17 order before provider retrieval.

No schema change or migration was required. The hotfix application build identity is
`agng-phase7.1-live-source-activation-hotfix-v1`; ontology and reading-protocol checksums are
unchanged.

## Provider-free verification

- focused security/source tests: 7 files, 22 tests passed;
- full unit/integration run: 42 files, 254 tests passed;
- full TypeScript check passed;
- full lint passed;
- knowledge verification passed with the four-layer runtime checksum
  `b6479dc84e241ec67a5af63ca8531c1cc2124a54236cc50673d88ccd47e5358f`.

The canonical isolated `pnpm test:all` invocation passed formatting, lint, TypeScript, all 42 test
files / 254 tests, both builds, and knowledge verification. Its final browser runner was prevented
from binding `127.0.0.1:3000` by the command sandbox (`EPERM`), after the application build had
already completed. The unchanged browser stage was then run once outside that bind-restricted
sandbox and passed its one Chromium workflow in 21.3 seconds. The canonical command was not rerun.
After the final documentation-only update, formatting, lint, and TypeScript were checked again and
passed.

## Controlled live-rollout checkpoint

The OpenAI project operator page showed the existing hard spend limit of **$12.00**, current
limit-period spend of **$0.47**, and **$11.53** headroom. The selected usage period showed $0.28,
101,145 tokens, and 9 requests. Even a conservative worst case of all 17 pending hosted uploads plus
one bounded Chat request remains well below the available headroom; the limit was not changed.

The live local stack now runs build `agng-phase7.1-live-source-activation-hotfix-v1` at
`http://localhost:3000`. `GET /api/health` reports live mode with web, PostgreSQL, Redis, seven
migrations, Dropbox/OpenAI configuration, and exactly one worker all `ok`. The worker identity
matches the web build, protocol SHA-256, and normalized-storage-path SHA-256. There were no queued
or running sync, retrieval, or synthesis rows before the worker started.

After Docker and the separate web/worker processes were restarted on 2026-07-16, the canonical
browser session remained authenticated and `GET /api/health` was green. The visible authenticated
**Settings → Corpus-17 boundary → Inspect /Corpus/Input** action then completed one read-only Dropbox
metadata preflight. It reported **16/17 metadata identities**, one missing identity, zero ambiguous
identities, and one excluded unrelated direct file. Activation remained disabled.

The observed ledger was:

- included: C01 `AntiGod v1 8.txt`, C02 `AntiGod v2 6.txt`, C03 `NotGod v1 3(1).docx`, C04
  `NotGod v2 3(1).docx`, C05 `NotGod v3 4(1).docx`, C06 `NotGod v4(2).docx`, C07
  `NotGod v6(1).docx`, C08 `NotGod v7.docx`, C09 `NotGod v8.docx`, C10
  `•AntiGod__NotGod• v1.txt`, C11 `•AntiGod__NotGod•, v2 3.txt`, C13 `AntiGod v3 4.txt`, C14
  `•AntiGod__NotGod•, v3 6(1).txt`, C15 `AntiGod v4 5.txt`, C16
  `•AntiGod__NotGod•, v4 2(1).txt`, and C17 `AntiGod v5.txt`;
- missing: C12 `AntiGod v3 3.txt`;
- excluded: `/Corpus/Input/NotGod v5.docx`.

The exact C12 local source remains outside Dropbox at
`/Users/edgardelacruz/Library/Mobile Documents/com~apple~CloudDocs/AntiGod v3 3.txt`, 172,222 bytes,
SHA-256 `820defa2b04b277a81e0a848e4fa0f4662744e868bd2e569a9cdceb028f652b9`.

The task stopped at the mandatory owner file checkpoint. The exact set was not activated; no
audited-root synchronization, binding, real Chat request, OpenAI request/object, or output artifact
was created. The application did not copy the local archive file into the read-only source root.
After the owner adds that exact file to Dropbox `/Corpus/Input`, resume this same task at the visible
preflight action. Do not repeat the backup, code repair, test gate, or budget check unless relevant
bytes or provider usage changed. Do not treat the provider-free results alone as hotfix completion.

## Superseding Corpus-18 live completion

The historical stop above was resumed after the owner uploaded C12 and then explicitly required
`NotGod v5.docx` to remain related corpus evidence. The owner direction supersedes the original
17-source exclusion: the immutable C01-C17 ledger remains intact and the separately checksummed
source-boundary extension appends `NotGod v5.docx` as C18. The current activation gate is therefore
exact C01-C18 under `audited_corpus18_v1`; no requested corpus document is excluded from that gate.

Before migration 0008, PostgreSQL was backed up to
`/private/tmp/agng-corpus18-prechange-20260716T112515Z.dump`. The custom archive is 3,232,975 bytes,
has SHA-256 `20969f927e0370bf47c26310910f8afc757ceb1abde3169abcc60025bf110acf`,
and passed `pg_restore --list` through the repository's PostgreSQL 18 container. The current
normalized-document inventory contains 19 rows and has redacted ordered-inventory SHA-256
`a59b289990ed6ec7e228ebdc0bd560f152265275ea18c1e2bf6d804952a5eab9`.

Provider-free verification passed `knowledge:verify`, formatting, lint, strict TypeScript, 42 test
files / 255 tests, and both production builds. The canonical `test:all` browser stage alone could
not bind `127.0.0.1:3000` inside the command sandbox (`EPERM`); its unchanged isolated Chromium
stage then passed 1/1 outside that bind restriction. No live provider was used by those checks.

The authenticated visible live workflow then passed:

- Settings preflight found 18/18 unique audited metadata identities, with no missing or ambiguous
  slot. Owner `owner@agng.local` in `Private Corpus` activated the exact set; audit event
  `5f7487b3-25d9-44af-9b82-7c490f8e6f46` records `corpus18.boundary.activated` for root
  `8d5048ad-a8aa-4163-9a99-5c7ac1874d6e`.
- The first audited-root run `9e127b11-e9ab-4426-a5b1-b24298835d95` completed with 19 provider
  entries listed, exactly 18 inclusion-set files uploaded, 4,192,187 bytes downloaded, 5,749,744
  parsed characters, 372,028 lexical hits, zero retries, and zero failures. The nested Phase-5 root
  remained isolated in run `97fb5c68-ebf4-4d2d-8ebd-80e6f319cfd6` and performed no upload.
- The active binding is `48e1e213-8526-4cd8-b8fc-65157fe478bd`, schema
  `agng-corpus18-binding-v1`, hash
  `5487af8ec7a7ab412b3510eeb112a771c518ed69f84506d06f76045b3eb12883`, with exactly 18 ordered
  members. C12 and C13 remain distinct Dropbox/document/version identities in equivalence group
  `corpus17:C12-C13:sha256:820defa2`, each with independent-evidence weight `0.5`. C18 is
  `NotGod v5.docx`, source SHA-256
  `9c012801d5717227c639c310f822bb494a946be68a05d779813a3dfa414c0618`.
- Without logout or restart, the second audited-root run
  `e564a7ed-0373-4811-ae8a-ea551c9c326b` completed with zero listed changes, zero uploads, zero
  downloaded bytes, zero retries, and zero failures. The paired isolated Phase-5 delta run
  `3f72b8d4-9c91-45e3-bd8c-a2e1e1922b15` was also empty. The durable ledger remains 19 active
  documents/versions/normalized bodies/hosted mappings across both roots (18 audited plus one
  Phase-5), two ready root-isolated vector stores, one active binding, and 18 binding members; no
  duplicate document or revision key exists.
- An authenticated mutation carrying the valid CSRF carrier but forged origin
  `http://127.0.0.1:3000` was rejected with `403 origin_invalid`, request ID
  `f6d1b8b2-f50b-4647-8cf8-6b3813180d76`. It created zero `sync_runs` rows and no queue/provider
  work.
- Chat refreshed and reloaded to 18/18 authorized without database edits, logout, or restart. Real
  retrieval `2426f6f4-8c58-4514-9fe7-36b9989b55d0` froze 18 exact sources before retrieval and
  completed with 20 retained passages, model `gpt-5.6-terra`, 10,652 input tokens, 64 output
  tokens, 10,716 total tokens, zero retries, and provider request
  `req_beb0ae661fa94569b533d44ef65d3d29`. Its protocol, binding, reading-plan, and evidence-packet
  hashes are respectively `3679c40940d2e7db78d875f23805087161fc18e3c29f9e71096f0fbc0c8d80c7`,
  `5487af8ec7a7ab412b3510eeb112a771c518ed69f84506d06f76045b3eb12883`,
  `8daa0af50747da81850edcd36cd71e26b71dfbc2fb432ded04ee83f3059af252`, and
  `abe7a24c76f9d3e027a9b2c871618c4fec7bfbc911f2586c1b9c0a5c132f2d75`.
- Stored citations `6251c7f1-21b6-4244-8b19-8d09d909b857` and
  `ef938e07-7b7a-49b9-8c7b-8e6dbc0f86b7` remain inside the frozen source set. The first was opened
  visibly and resolved to `/Corpus/Input/•AntiGod__NotGod• v1.txt`, immutable Dropbox revision
  `016569bb76c689d000000036a1d3ee3`, line 1, passage SHA-256
  `d4c309f41eee9f1f7d67e7a6cd42373a36779765ca070c4cfa866780db982ea6`.

The pre-provider operator record was the unchanged $12.00 project hard limit, $0.47 limit-period
spend, and $11.53 headroom. At the recorded rates, the one Chat request calculates to $0.03009:
$0.02663 input, $0.00096 output, and $0.00250 for one file-search call. The project remains below
the first free vector-storage GB. The final operator-page read was signed out, so this calculation
is grounded in application/provider telemetry rather than a newly observed rounded billing total;
the hard limit was not changed.

There are zero Corpus-18 synthesis runs and zero Phase-7 output-write audit events. No source or
output file was written, moved, renamed, deleted, or overwritten. The live stack remains healthy at
`http://localhost:3000`: build `agng-phase7.2-corpus18-source-boundary-v1`, protocol v2, migration
0008, PostgreSQL, Redis, Dropbox/OpenAI configuration, and exactly one identity-matched worker are
all green. This source-activation hotfix is complete; overall Phase 7 remains in progress at the
separately deferred Artifact Studio generation, owner approval, and save acceptance.
