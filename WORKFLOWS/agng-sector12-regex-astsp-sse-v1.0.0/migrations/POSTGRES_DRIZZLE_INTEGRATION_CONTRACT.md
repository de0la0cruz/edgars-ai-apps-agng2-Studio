# PostgreSQL/Drizzle integration contract

Do not execute the SQLite reference migration against PostgreSQL. Inspect the
existing schema, tenant keys, document revision tables, ontology component
tables, retrieval runs, and synthesis provenance first.

The additive migration must preserve these composite identities:

- projection version: `tenant + source_registry_sha256 + projection_sha256`;
- AST node: `tenant + source_revision + parser_profile + node_id`;
- chunk: `tenant + source_revision + parser/chunker profile + chunk_id`;
- embedding: `tenant + chunk_id + embedding_profile/model_digest`;
- query/candidate: existing tenant-owned run identity plus immutable receipt
  digest.

Reuse existing source revisions, chunks, ontology concepts/surfaces, vector
references, and synthesis candidates when they preserve the contract. Add only
missing normalized fields/tables. Use a forward migration and an inert/disabled
rollback; never drop or rewrite historical runs. Generate the Drizzle migration
from the current repository, review SQL, test on a backup/transactional local
database, and record its exact digest in the activation record.
