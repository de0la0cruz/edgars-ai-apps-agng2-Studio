PRAGMA foreign_keys=ON;
PRAGMA journal_mode=WAL;
PRAGMA synchronous=FULL;

CREATE TABLE IF NOT EXISTS sector12_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS source_revisions (
  revision_id TEXT PRIMARY KEY,
  source_path TEXT NOT NULL,
  content_sha256 TEXT NOT NULL,
  media_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  indexed_at_utc TEXT NOT NULL,
  active INTEGER NOT NULL CHECK(active IN (0,1)),
  UNIQUE(source_path, content_sha256)
) STRICT;

CREATE INDEX IF NOT EXISTS source_revisions_active_path
  ON source_revisions(source_path, active);

CREATE TABLE IF NOT EXISTS ast_nodes (
  node_id TEXT PRIMARY KEY,
  revision_id TEXT NOT NULL REFERENCES source_revisions(revision_id),
  parent_node_id TEXT,
  node_type TEXT NOT NULL,
  value TEXT,
  value_normalized TEXT,
  heading_path_json TEXT NOT NULL,
  statement_kind TEXT,
  start_line INTEGER NOT NULL,
  end_line INTEGER NOT NULL,
  start_offset INTEGER NOT NULL,
  end_offset INTEGER NOT NULL,
  parser_id TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS explicit_relations (
  relation_id TEXT PRIMARY KEY,
  revision_id TEXT NOT NULL REFERENCES source_revisions(revision_id),
  source_node_id TEXT NOT NULL REFERENCES ast_nodes(node_id),
  subject TEXT NOT NULL,
  predicate TEXT NOT NULL,
  object TEXT NOT NULL,
  assertion_class TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS chunks (
  chunk_id TEXT PRIMARY KEY,
  revision_id TEXT NOT NULL REFERENCES source_revisions(revision_id),
  source_path TEXT NOT NULL,
  text TEXT NOT NULL,
  text_sha256 TEXT NOT NULL,
  heading_path_json TEXT NOT NULL,
  ast_node_ids_json TEXT NOT NULL,
  statement_kinds_json TEXT NOT NULL,
  start_line INTEGER NOT NULL,
  end_line INTEGER NOT NULL,
  start_offset INTEGER NOT NULL,
  end_offset INTEGER NOT NULL,
  active INTEGER NOT NULL CHECK(active IN (0,1))
) STRICT;

CREATE VIRTUAL TABLE IF NOT EXISTS chunk_fts
  USING fts5(chunk_id UNINDEXED, text, tokenize='unicode61');

CREATE TABLE IF NOT EXISTS exchange_occurrences (
  occurrence_id TEXT PRIMARY KEY,
  exchange_id TEXT NOT NULL,
  revision_id TEXT NOT NULL REFERENCES source_revisions(revision_id),
  chunk_id TEXT NOT NULL REFERENCES chunks(chunk_id),
  source_path TEXT NOT NULL,
  surface TEXT NOT NULL,
  canonical_surface TEXT NOT NULL,
  start_offset INTEGER NOT NULL,
  end_offset INTEGER NOT NULL,
  evidence_class TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS embeddings (
  chunk_id TEXT NOT NULL REFERENCES chunks(chunk_id),
  profile_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  model_digest TEXT NOT NULL,
  dimensions INTEGER NOT NULL,
  normalization TEXT NOT NULL,
  vector BLOB NOT NULL,
  chunk_text_sha256 TEXT NOT NULL,
  PRIMARY KEY(chunk_id, profile_id)
) STRICT;

CREATE TABLE IF NOT EXISTS index_runs (
  run_id TEXT PRIMARY KEY,
  started_at_utc TEXT NOT NULL,
  completed_at_utc TEXT NOT NULL,
  corpus_root TEXT NOT NULL,
  projection_sha256 TEXT NOT NULL,
  embedding_profile_id TEXT,
  receipt_json TEXT NOT NULL,
  receipt_sha256 TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS query_receipts (
  query_id TEXT PRIMARY KEY,
  created_at_utc TEXT NOT NULL,
  query_sha256 TEXT NOT NULL,
  projection_sha256 TEXT NOT NULL,
  embedding_profile_id TEXT,
  receipt_json TEXT NOT NULL,
  receipt_sha256 TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS synthesis_candidates (
  candidate_id TEXT PRIMARY KEY,
  query_id TEXT NOT NULL REFERENCES query_receipts(query_id),
  created_at_utc TEXT NOT NULL,
  content TEXT NOT NULL,
  content_sha256 TEXT NOT NULL,
  evidence_chunk_ids_json TEXT NOT NULL,
  status TEXT NOT NULL,
  candidate_json TEXT NOT NULL,
  candidate_sha256 TEXT NOT NULL
) STRICT;
