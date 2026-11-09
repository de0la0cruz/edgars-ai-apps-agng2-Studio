# Sequential installation on the Mac Mini M4

This is the logical order. A live agent must first inspect the current project,
resolve actual paths and processes, preserve uncommitted work, and obtain the
required AEN/Owner authorization for host writes and network downloads.

## Phase 0 — evidence and freeze

1. Confirm the real repository root from workspace configuration, applications,
   packages, database/migrations, `knowledge/regex`, and applicable instruction
   files.
2. Record branch, status, uncommitted diff, Node/pnpm versions, active web/worker
   processes, database migration state, and backups without exposing secrets.
3. Hash the live immutable base and all enabled field/seed/Corpus-17 component
   artifacts. Do not assume filenames or installation state.
4. Run the current full test baseline.

## Phase 1 — import the candidate

Copy the top-level package directory to:

```text
WORKFLOWS/agng-sector12-regex-astsp-sse-v1.0.0
```

From that copied directory:

```bash
node scripts/verify-package.mjs
node --test tests/*.test.mjs
```

Expected states are `PACKAGE_VERIFIED_CANDIDATE_NOT_ACTIVE` and all tests pass.

## Phase 2 — bind without activation

Copy `config/source-binding.template.json` to an ignored host configuration and
fill only discovered paths. Then verify the actual source and embedded
projection:

```bash
node src/cli.mjs doctor \
  --source-registry /absolute/project/knowledge/regex/Phenomenological_Differential_Topologics_Regex_Database.json

node src/cli.mjs verify-registry \
  --source /absolute/project/knowledge/regex/Phenomenological_Differential_Topologics_Regex_Database.json \
  --projection knowledge/regular-exchange/base-projection.v1.json
```

Any checksum/count mismatch is a blocker. A new authoritative registry version
requires a new projection artifact and version; do not edit v1.

## Phase 3 — structural-only proving run

Initialize the local reference runtime under an ignored `.sector12` directory:

```bash
node src/cli.mjs init \
  --db /absolute/project/.sector12/regular-exchange.sqlite3 \
  --projection knowledge/regular-exchange/base-projection.v1.json

node src/cli.mjs index \
  --db /absolute/project/.sector12/regular-exchange.sqlite3 \
  --projection knowledge/regular-exchange/base-projection.v1.json \
  --corpus /absolute/authorized/read-only/corpus
```

Review the receipt before enabling embeddings. This proves Tier 1 + Tier 2 and
measures document/chunk size.

## Phase 4 — local embedding candidate

Install/start Ollama through an Owner-approved host method. Model download is a
network/storage effect and is not performed by this package. Pull exactly one
candidate first, then read its installed digest from the documented local
`GET /api/tags` endpoint. Copy and fill the embedding template with that digest.

Run the golden evaluation before setting
`productionEligibleAfterEvaluation=true`. Index with the profile:

```bash
node src/cli.mjs index \
  --db /absolute/project/.sector12/regular-exchange.sqlite3 \
  --projection knowledge/regular-exchange/base-projection.v1.json \
  --corpus /absolute/authorized/read-only/corpus \
  --embedding-profile /absolute/ignored/embedding-profile.json
```

Ollama is called only on loopback, the installed digest must match, and
oversized inputs fail because truncation is disabled.

## Phase 5 — real-world query and candidate

```bash
node src/cli.mjs query \
  --db /absolute/project/.sector12/regular-exchange.sqlite3 \
  --projection knowledge/regular-exchange/base-projection.v1.json \
  --embedding-profile /absolute/ignored/embedding-profile.json \
  --text "archive, factual governor, and structural incompletion"
```

Select at least two receipt chunk IDs and write a Spark only beneath the
disjoint candidate root. Never point `--output-root` inside the corpus.

## Phase 6 — application integration and adoption

C0 maps the proven reference onto existing application packages and additive
migrations. G0 owns scheduled incremental indexing. A0 reruns parity,
provenance, and retrieval evaluation. Add the concise `AGENTS.md`/`CLAUDE.md`
imports only after checking instruction budgets and existing content. Inject
the current-session adoption prompt into active Codex, Claude, and Grok
sessions; restart/new sessions are the reliable instruction-loading boundary.

## Phase 7 — AEN activation

Produce an activation receipt containing exact package, registry/component,
parser, chunker, embedding, database migration, evaluation-set, test, backup,
and rollback digests. C0, G0, and A0 submit their independent attestations. The
existing Mini-root approval and Owner authorization process decides activation.
