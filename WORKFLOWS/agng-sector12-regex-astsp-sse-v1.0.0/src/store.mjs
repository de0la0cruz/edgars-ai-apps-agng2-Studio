import { DatabaseSync } from "node:sqlite";
import { canonicalJson, nowIsoUtc, sha256, stableId } from "./canonical.mjs";
import { cosineSimilarity, float32Bytes, vectorFromFloat32Bytes } from "./embedding.mjs";
import { projectionDigest } from "./registry.mjs";

const SCHEMA = `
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
CREATE INDEX IF NOT EXISTS source_revisions_active_path ON source_revisions(source_path, active);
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
CREATE INDEX IF NOT EXISTS ast_nodes_revision ON ast_nodes(revision_id);
CREATE INDEX IF NOT EXISTS ast_nodes_statement_kind ON ast_nodes(statement_kind);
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
CREATE INDEX IF NOT EXISTS chunks_revision ON chunks(revision_id);
CREATE INDEX IF NOT EXISTS chunks_active_path ON chunks(active, source_path);
CREATE VIRTUAL TABLE IF NOT EXISTS chunk_fts USING fts5(chunk_id UNINDEXED, text, tokenize='unicode61');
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
CREATE INDEX IF NOT EXISTS exchange_occurrences_exchange ON exchange_occurrences(exchange_id, chunk_id);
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
CREATE INDEX IF NOT EXISTS embeddings_profile ON embeddings(profile_id);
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
`;

function normalizeForSearch(value) {
  return String(value ?? "").normalize("NFKC").toLocaleLowerCase("und").replace(/\s+/gu, " ").trim();
}

function ftsQuery(text) {
  const tokens = text.normalize("NFKC").match(/[\p{L}\p{N}_-]{2,64}/gu)?.slice(0, 24) ?? [];
  if (tokens.length === 0) return null;
  return [...new Set(tokens.map((token) => `"${token.replace(/"/gu, '""')}"`))].join(" OR ");
}

export class Sector12Store {
  constructor(path, options = {}) {
    this.path = path;
    this.readOnly = options.readOnly === true;
    this.db = new DatabaseSync(path, { timeout: options.timeoutMs ?? 5000, readOnly: this.readOnly });
    if (this.readOnly) this.db.exec("PRAGMA query_only=ON; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
    else {
      this.db.exec("PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;");
      this.db.exec(SCHEMA);
    }
  }

  close() {
    this.db.close();
  }

  transaction(work) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      try { this.db.exec("ROLLBACK"); } catch {}
      throw error;
    }
  }

  bindProjection(projection) {
    const digest = projectionDigest(projection);
    const existing = this.db.prepare("SELECT value FROM sector12_meta WHERE key='projection_sha256'").get();
    if (existing && existing.value !== digest) throw new Error(`RUNTIME_PROJECTION_MISMATCH:bound=${existing.value}:requested=${digest}`);
    this.db.prepare("INSERT OR IGNORE INTO sector12_meta(key,value) VALUES('projection_sha256',?)").run(digest);
    this.db.prepare("INSERT OR IGNORE INTO sector12_meta(key,value) VALUES('source_registry_sha256',?)").run(projection.sourceRegistry.sha256);
    this.db.prepare("INSERT OR IGNORE INTO sector12_meta(key,value) VALUES('protocol',?)").run(projection.protocol);
    return digest;
  }

  projectionSha256() {
    return this.db.prepare("SELECT value FROM sector12_meta WHERE key='projection_sha256'").get()?.value ?? null;
  }

  activeRevision(sourcePath) {
    return this.db.prepare("SELECT * FROM source_revisions WHERE source_path=? AND active=1").get(sourcePath) ?? null;
  }

  indexDocument(document) {
    return this.transaction(() => {
      const active = this.activeRevision(document.sourcePath);
      if (active?.content_sha256 === document.contentSha256) return { state: "UNCHANGED", revisionId: active.revision_id };
      if (active) {
        this.db.prepare("UPDATE source_revisions SET active=0 WHERE revision_id=?").run(active.revision_id);
        this.db.prepare("UPDATE chunks SET active=0 WHERE revision_id=?").run(active.revision_id);
      }
      this.db.prepare(`INSERT OR IGNORE INTO source_revisions(revision_id,source_path,content_sha256,media_type,size_bytes,indexed_at_utc,active)
        VALUES(?,?,?,?,?,?,1)`).run(document.revisionId, document.sourcePath, document.contentSha256, document.mediaType, document.sizeBytes, nowIsoUtc());
      this.db.prepare("UPDATE source_revisions SET active=1 WHERE revision_id=?").run(document.revisionId);

      const insertNode = this.db.prepare(`INSERT OR REPLACE INTO ast_nodes(node_id,revision_id,parent_node_id,node_type,value,value_normalized,heading_path_json,statement_kind,start_line,end_line,start_offset,end_offset,parser_id)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`);
      for (const item of document.astNodes) insertNode.run(item.nodeId, document.revisionId, item.parentNodeId ?? null, item.type, item.value ?? null, normalizeForSearch(item.value), JSON.stringify(item.headingPath ?? []), item.statementKind ?? null, item.sourceRange.startLine, item.sourceRange.endLine, item.sourceRange.startOffset, item.sourceRange.endOffset, document.parserId);

      const insertRelation = this.db.prepare(`INSERT OR REPLACE INTO explicit_relations(relation_id,revision_id,source_node_id,subject,predicate,object,assertion_class)
        VALUES(?,?,?,?,?,?,?)`);
      for (const relation of document.explicitRelations) insertRelation.run(relation.relationId, document.revisionId, relation.sourceNodeId, relation.subject, relation.predicate, relation.object, relation.assertionClass);

      const insertChunk = this.db.prepare(`INSERT OR REPLACE INTO chunks(chunk_id,revision_id,source_path,text,text_sha256,heading_path_json,ast_node_ids_json,statement_kinds_json,start_line,end_line,start_offset,end_offset,active)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,1)`);
      const deleteFts = this.db.prepare("DELETE FROM chunk_fts WHERE chunk_id=?");
      const insertFts = this.db.prepare("INSERT INTO chunk_fts(chunk_id,text) VALUES(?,?)");
      const insertOccurrence = this.db.prepare(`INSERT OR REPLACE INTO exchange_occurrences(occurrence_id,exchange_id,revision_id,chunk_id,source_path,surface,canonical_surface,start_offset,end_offset,evidence_class)
        VALUES(?,?,?,?,?,?,?,?,?,?)`);
      const insertEmbedding = this.db.prepare(`INSERT OR REPLACE INTO embeddings(chunk_id,profile_id,provider,model,model_digest,dimensions,normalization,vector,chunk_text_sha256)
        VALUES(?,?,?,?,?,?,?,?,?)`);
      for (const chunk of document.chunks) {
        insertChunk.run(chunk.chunkId, document.revisionId, document.sourcePath, chunk.text, chunk.textSha256, JSON.stringify(chunk.headingPath), JSON.stringify(chunk.astNodeIds), JSON.stringify(chunk.statementKinds), chunk.sourceRange.startLine, chunk.sourceRange.endLine, chunk.sourceRange.startOffset, chunk.sourceRange.endOffset);
        deleteFts.run(chunk.chunkId);
        insertFts.run(chunk.chunkId, chunk.text);
        for (const occurrence of chunk.occurrences ?? []) insertOccurrence.run(occurrence.occurrenceId, occurrence.exchangeId, document.revisionId, chunk.chunkId, document.sourcePath, occurrence.surface, occurrence.canonicalSurface, occurrence.startOffset, occurrence.endOffset, occurrence.evidenceClass);
        if (chunk.embedding) {
          const { profile, vector } = chunk.embedding;
          if (vector.length !== profile.dimensions) throw new Error("INDEX_EMBEDDING_DIMENSION_MISMATCH");
          insertEmbedding.run(chunk.chunkId, profile.profileId, profile.provider, profile.model, profile.modelDigest, profile.dimensions, profile.normalization, float32Bytes(vector), chunk.textSha256);
        }
      }
      return { state: active ? "REVISED" : "INDEXED", revisionId: document.revisionId };
    });
  }

  recordIndexRun(receipt) {
    const bytes = canonicalJson(receipt);
    this.db.prepare(`INSERT INTO index_runs(run_id,started_at_utc,completed_at_utc,corpus_root,projection_sha256,embedding_profile_id,receipt_json,receipt_sha256)
      VALUES(?,?,?,?,?,?,?,?)`).run(receipt.runId, receipt.startedAtUtc, receipt.completedAtUtc, receipt.corpusRoot, receipt.projectionSha256, receipt.embeddingProfile?.profileId ?? null, bytes, sha256(bytes));
    return sha256(bytes);
  }

  exactRanked(exchangeIds, limit = 100) {
    if (!exchangeIds.length) return [];
    const placeholders = exchangeIds.map(() => "?").join(",");
    return this.db.prepare(`SELECT o.chunk_id AS id, COUNT(*) AS hits
      FROM exchange_occurrences o JOIN chunks c ON c.chunk_id=o.chunk_id
      WHERE c.active=1 AND o.exchange_id IN (${placeholders}) GROUP BY o.chunk_id ORDER BY hits DESC, o.chunk_id ASC LIMIT ?`).all(...exchangeIds, limit);
  }

  lexicalRanked(query, limit = 100) {
    const match = ftsQuery(query);
    if (!match) return [];
    return this.db.prepare(`SELECT f.chunk_id AS id, bm25(chunk_fts) AS score
      FROM chunk_fts f JOIN chunks c ON c.chunk_id=f.chunk_id
      WHERE chunk_fts MATCH ? AND c.active=1 ORDER BY score ASC, f.chunk_id ASC LIMIT ?`).all(match, limit);
  }

  structuralRanked(query, seedChunkIds = [], limit = 100) {
    const normalized = normalizeForSearch(query).slice(0, 256);
    const output = [];
    if (normalized) {
      output.push(...this.db.prepare(`SELECT DISTINCT c.chunk_id AS id
        FROM ast_nodes a JOIN chunks c ON c.revision_id=a.revision_id
        WHERE c.active=1 AND (a.value_normalized LIKE ? OR lower(coalesce(a.statement_kind,''))=?)
        ORDER BY c.chunk_id ASC LIMIT ?`).all(`%${normalized}%`, normalized, limit));
    }
    if (seedChunkIds.length) {
      const placeholders = seedChunkIds.slice(0, 50).map(() => "?").join(",");
      output.push(...this.db.prepare(`SELECT DISTINCT sibling.chunk_id AS id
        FROM chunks seed JOIN chunks sibling ON sibling.revision_id=seed.revision_id AND sibling.heading_path_json=seed.heading_path_json
        WHERE seed.chunk_id IN (${placeholders}) AND sibling.active=1 ORDER BY sibling.chunk_id ASC LIMIT ?`).all(...seedChunkIds.slice(0, 50), limit));
    }
    const seen = new Set();
    return output.filter((item) => !seen.has(item.id) && seen.add(item.id)).slice(0, limit);
  }

  semanticRanked(profile, queryVector, limit = 100) {
    const rows = this.db.prepare(`SELECT e.chunk_id AS id,e.vector,e.dimensions,e.chunk_text_sha256,c.text_sha256
      FROM embeddings e JOIN chunks c ON c.chunk_id=e.chunk_id WHERE e.profile_id=? AND c.active=1`).all(profile.profileId);
    return rows.map((row) => {
      if (row.dimensions !== profile.dimensions || row.chunk_text_sha256 !== row.text_sha256) throw new Error(`STALE_OR_INCOMPATIBLE_EMBEDDING:${row.id}`);
      return { id: row.id, similarity: cosineSimilarity(queryVector, vectorFromFloat32Bytes(row.vector, row.dimensions)) };
    }).sort((left, right) => right.similarity - left.similarity || left.id.localeCompare(right.id)).slice(0, limit);
  }

  chunksByIds(ids) {
    if (!ids.length) return [];
    const placeholders = ids.map(() => "?").join(",");
    const rows = this.db.prepare(`SELECT * FROM chunks WHERE active=1 AND chunk_id IN (${placeholders})`).all(...ids);
    const map = new Map(rows.map((row) => [row.chunk_id, row]));
    return ids.map((id) => map.get(id)).filter(Boolean);
  }

  recordQueryReceipt(receipt) {
    const bytes = canonicalJson(receipt);
    const digest = sha256(bytes);
    this.db.prepare(`INSERT INTO query_receipts(query_id,created_at_utc,query_sha256,projection_sha256,embedding_profile_id,receipt_json,receipt_sha256)
      VALUES(?,?,?,?,?,?,?)`).run(receipt.queryId, receipt.createdAtUtc, receipt.querySha256, receipt.projectionSha256, receipt.embeddingProfile?.profileId ?? null, bytes, digest);
    return digest;
  }

  queryReceipt(queryId) {
    const row = this.db.prepare("SELECT receipt_json,receipt_sha256 FROM query_receipts WHERE query_id=?").get(queryId);
    if (!row || sha256(row.receipt_json) !== row.receipt_sha256) throw new Error("QUERY_RECEIPT_MISSING_OR_CORRUPT");
    return JSON.parse(row.receipt_json);
  }

  recordCandidate(candidate) {
    const bytes = canonicalJson(candidate);
    const digest = sha256(bytes);
    this.db.prepare(`INSERT INTO synthesis_candidates(candidate_id,query_id,created_at_utc,content,content_sha256,evidence_chunk_ids_json,status,candidate_json,candidate_sha256)
      VALUES(?,?,?,?,?,?,?,?,?)`).run(candidate.candidateId, candidate.queryId, candidate.createdAtUtc, candidate.content, candidate.contentSha256, JSON.stringify(candidate.evidenceChunkIds), candidate.status, bytes, digest);
    return digest;
  }

  verifyIntegrity() {
    const sqlite = this.db.prepare("PRAGMA integrity_check").get();
    const foreignKeys = this.db.prepare("PRAGMA foreign_key_check").all();
    const projection = this.projectionSha256();
    if (sqlite.integrity_check !== "ok" || foreignKeys.length || !projection) throw new Error("RUNTIME_INTEGRITY_FAILED");
    const activeDocuments = this.db.prepare("SELECT COUNT(*) AS count FROM source_revisions WHERE active=1").get().count;
    const activeChunks = this.db.prepare("SELECT COUNT(*) AS count FROM chunks WHERE active=1").get().count;
    return { state: "RUNTIME_VERIFIED", projectionSha256: projection, activeDocuments, activeChunks };
  }
}

export function revisionId(sourcePath, contentSha256) {
  return stableId("rev", sourcePath, contentSha256);
}
