import { createHash } from "node:crypto";

import { and, asc, eq, inArray, isNull } from "drizzle-orm";

import {
  AUDITED_CORPUS_BINDING_SCHEMA_VERSION,
  AUDITED_CORPUS_BOUNDARY_PROFILE,
  AUDITED_CORPUS_SOURCE_COUNT,
  auditedCorpusSourceContract,
  corpus17SourceContract,
} from "@agng/regex-ontology";

import type { Database } from "./client.js";
import {
  activeDocumentVersions,
  corpus17BindingSets,
  corpus17SourceBindings,
  corpusRoots,
  documents,
  documentVersions,
  normalizedDocuments,
  ontologyContentEquivalenceGroups,
  openaiFileMappings,
} from "./schema.js";

export interface Corpus17BindingEntryRecord {
  corpusId: string;
  documentVersionId: string;
  normalizedDocumentId: string;
  document: {
    tenantId: string;
    corpusRootId: string;
    documentId: string;
    dropboxFileId: string;
    dropboxRevision: string;
    displayPath: string;
    sourceChecksum: string;
    normalizedChecksum: string;
    extension: string;
  };
  locatorMapSha256: string;
  contentEquivalenceGroupKey: string | null;
  independentEvidenceWeight: number;
}

export interface ActiveCorpus17BindingRecord {
  id: string;
  schemaVersion: typeof AUDITED_CORPUS_BINDING_SCHEMA_VERSION;
  tenantId: string;
  corpusRootId: string;
  bindingSha256: string;
  ontologyRuntimeSha256: string;
  readingProtocolSha256: string;
  entries: Corpus17BindingEntryRecord[];
}

export async function materializeCorpus17Binding(input: {
  db: Database;
  tenantId: string;
  corpusRootId: string;
  ontologyRuntimeSha256: string;
  readingProtocolSha256: string;
}): Promise<ActiveCorpus17BindingRecord> {
  const [root] = await input.db
    .select({
      boundaryProfile: corpusRoots.boundaryProfile,
      includedDropboxFileIds: corpusRoots.includedDropboxFileIds,
    })
    .from(corpusRoots)
    .where(
      and(
        eq(corpusRoots.tenantId, input.tenantId),
        eq(corpusRoots.id, input.corpusRootId),
        eq(corpusRoots.status, "active"),
        isNull(corpusRoots.deletedAt),
      ),
    )
    .limit(1);
  if (
    !root ||
    root.boundaryProfile !== AUDITED_CORPUS_BOUNDARY_PROFILE ||
    root.includedDropboxFileIds.length !== AUDITED_CORPUS_SOURCE_COUNT ||
    new Set(root.includedDropboxFileIds).size !== AUDITED_CORPUS_SOURCE_COUNT
  ) {
    throw new Error("The audited binding requires an exact 18-file root boundary.");
  }

  const rows = await input.db
    .select({
      documentId: documents.id,
      documentVersionId: documentVersions.id,
      normalizedDocumentId: normalizedDocuments.id,
      dropboxFileId: documents.dropboxFileId,
      dropboxRevision: documentVersions.dropboxRevision,
      displayPath: documents.displayPath,
      filename: documents.filename,
      extension: documents.extension,
      sourceSha256: normalizedDocuments.sourceSha256,
      normalizedSha256: normalizedDocuments.normalizedSha256,
      locatorMap: normalizedDocuments.locatorMap,
    })
    .from(documents)
    .innerJoin(
      activeDocumentVersions,
      and(
        eq(activeDocumentVersions.tenantId, documents.tenantId),
        eq(activeDocumentVersions.documentId, documents.id),
      ),
    )
    .innerJoin(
      documentVersions,
      and(
        eq(documentVersions.tenantId, activeDocumentVersions.tenantId),
        eq(documentVersions.id, activeDocumentVersions.documentVersionId),
        eq(documentVersions.ingestionStatus, "searchable"),
      ),
    )
    .innerJoin(
      normalizedDocuments,
      and(
        eq(normalizedDocuments.tenantId, documentVersions.tenantId),
        eq(normalizedDocuments.documentVersionId, documentVersions.id),
      ),
    )
    .innerJoin(
      openaiFileMappings,
      and(
        eq(openaiFileMappings.tenantId, documentVersions.tenantId),
        eq(openaiFileMappings.documentVersionId, documentVersions.id),
        eq(openaiFileMappings.normalizedDocumentId, normalizedDocuments.id),
        eq(openaiFileMappings.status, "ready"),
        isNull(openaiFileMappings.retiredAt),
        isNull(openaiFileMappings.deletedAt),
      ),
    )
    .where(
      and(
        eq(documents.tenantId, input.tenantId),
        eq(documents.corpusRootId, input.corpusRootId),
        inArray(documents.dropboxFileId, root.includedDropboxFileIds),
        eq(documents.status, "searchable"),
        isNull(documents.tombstonedAt),
      ),
    )
    .orderBy(asc(documents.dropboxFileId));
  const uniqueRows = new Map(rows.map((row) => [row.documentVersionId, row] as const));
  if (uniqueRows.size !== AUDITED_CORPUS_SOURCE_COUNT) {
    throw new Error(
      `The audited binding requires 18 searchable active revisions with ready hosted mappings; received ${uniqueRows.size}.`,
    );
  }

  const [equivalence] = await input.db
    .select({
      groupKey: ontologyContentEquivalenceGroups.groupKey,
      sourceIds: ontologyContentEquivalenceGroups.sourceIds,
      sourceSha256: ontologyContentEquivalenceGroups.sourceSha256,
      divisor: ontologyContentEquivalenceGroups.evidenceWeightDivisor,
    })
    .from(ontologyContentEquivalenceGroups)
    .where(
      eq(
        ontologyContentEquivalenceGroups.sourceSha256,
        corpus17SourceContract()[11]!.source_sha256,
      ),
    )
    .limit(1);
  if (
    !equivalence ||
    equivalence.divisor !== 2 ||
    !equivalence.sourceIds.includes("C12") ||
    !equivalence.sourceIds.includes("C13")
  ) {
    throw new Error("The installed C12/C13 content-equivalence divisor is unavailable.");
  }

  const available = [...uniqueRows.values()];
  const used = new Set<string>();
  const entries: Corpus17BindingEntryRecord[] = auditedCorpusSourceContract().map((source) => {
    const candidates = available.filter(
      (row) => row.sourceSha256 === source.source_sha256 && !used.has(row.documentVersionId),
    );
    const row = candidates.find(
      (row) => normalizeAuditedFilename(row.filename) === normalizeAuditedFilename(source.filename),
    );
    if (!row) {
      throw new Error(
        `Audited source ${source.corpus_id} could not bind uniquely by checksum and filename.`,
      );
    }
    used.add(row.documentVersionId);
    const duplicate = source.corpus_id === "C12" || source.corpus_id === "C13";
    return {
      corpusId: source.corpus_id,
      documentVersionId: row.documentVersionId,
      normalizedDocumentId: row.normalizedDocumentId,
      document: {
        tenantId: input.tenantId,
        corpusRootId: input.corpusRootId,
        documentId: row.documentId,
        dropboxFileId: row.dropboxFileId,
        dropboxRevision: row.dropboxRevision,
        displayPath: row.displayPath,
        sourceChecksum: row.sourceSha256,
        normalizedChecksum: row.normalizedSha256,
        extension: row.extension,
      },
      locatorMapSha256: canonicalSha256(row.locatorMap),
      contentEquivalenceGroupKey: duplicate ? equivalence.groupKey : null,
      independentEvidenceWeight: duplicate ? 1 / equivalence.divisor : 1,
    };
  });
  if (used.size !== AUDITED_CORPUS_SOURCE_COUNT)
    throw new Error("The audited source binding did not consume 18 identities.");
  const canonicalBinding = {
    schemaVersion: AUDITED_CORPUS_BINDING_SCHEMA_VERSION,
    corpusRootId: input.corpusRootId,
    entries,
  };
  const bindingSha256 = canonicalSha256(canonicalBinding);

  await input.db.transaction(async (transaction) => {
    const [existing] = await transaction
      .select({ id: corpus17BindingSets.id, active: corpus17BindingSets.active })
      .from(corpus17BindingSets)
      .where(
        and(
          eq(corpus17BindingSets.tenantId, input.tenantId),
          eq(corpus17BindingSets.corpusRootId, input.corpusRootId),
          eq(corpus17BindingSets.bindingSha256, bindingSha256),
        ),
      )
      .limit(1);
    if (existing?.active) return;
    await transaction
      .update(corpus17BindingSets)
      .set({ active: false, retiredAt: new Date() })
      .where(
        and(
          eq(corpus17BindingSets.tenantId, input.tenantId),
          eq(corpus17BindingSets.corpusRootId, input.corpusRootId),
          eq(corpus17BindingSets.active, true),
        ),
      );
    let bindingSetId = existing?.id;
    if (bindingSetId) {
      await transaction
        .update(corpus17BindingSets)
        .set({
          active: true,
          retiredAt: null,
          ontologyRuntimeSha256: input.ontologyRuntimeSha256,
          readingProtocolSha256: input.readingProtocolSha256,
        })
        .where(
          and(
            eq(corpus17BindingSets.tenantId, input.tenantId),
            eq(corpus17BindingSets.id, bindingSetId),
          ),
        );
    } else {
      const [inserted] = await transaction
        .insert(corpus17BindingSets)
        .values({
          tenantId: input.tenantId,
          corpusRootId: input.corpusRootId,
          schemaVersion: AUDITED_CORPUS_BINDING_SCHEMA_VERSION,
          bindingSha256,
          ontologyRuntimeSha256: input.ontologyRuntimeSha256,
          readingProtocolSha256: input.readingProtocolSha256,
          active: true,
        })
        .returning({ id: corpus17BindingSets.id });
      bindingSetId = inserted?.id;
      if (!bindingSetId) throw new Error("The Corpus-18 binding set could not be stored.");
      await transaction.insert(corpus17SourceBindings).values(
        entries.map((entry, ordinal) => ({
          tenantId: input.tenantId,
          bindingSetId: bindingSetId as string,
          corpusRootId: input.corpusRootId,
          corpusId: entry.corpusId,
          documentId: entry.document.documentId,
          documentVersionId: entry.documentVersionId,
          normalizedDocumentId: entry.normalizedDocumentId,
          dropboxFileId: entry.document.dropboxFileId,
          dropboxRevision: entry.document.dropboxRevision,
          sourceSha256: entry.document.sourceChecksum,
          normalizedSha256: entry.document.normalizedChecksum,
          locatorMapSha256: entry.locatorMapSha256,
          contentEquivalenceGroupKey: entry.contentEquivalenceGroupKey,
          independentEvidenceWeight: entry.independentEvidenceWeight,
          ordinal,
        })),
      );
    }
  });
  const loaded = await loadActiveCorpus17Binding(input.db, input.tenantId, input.corpusRootId);
  if (!loaded || loaded.bindingSha256 !== bindingSha256) {
    throw new Error("The active Corpus-18 binding could not be read back.");
  }
  return loaded;
}

export async function loadActiveCorpus17Binding(
  db: Database,
  tenantId: string,
  corpusRootId: string,
): Promise<ActiveCorpus17BindingRecord | null> {
  const [set] = await db
    .select()
    .from(corpus17BindingSets)
    .where(
      and(
        eq(corpus17BindingSets.tenantId, tenantId),
        eq(corpus17BindingSets.corpusRootId, corpusRootId),
        eq(corpus17BindingSets.active, true),
      ),
    )
    .limit(1);
  if (!set) return null;
  const rows = await db
    .select({
      corpusId: corpus17SourceBindings.corpusId,
      documentVersionId: corpus17SourceBindings.documentVersionId,
      normalizedDocumentId: corpus17SourceBindings.normalizedDocumentId,
      documentId: corpus17SourceBindings.documentId,
      dropboxFileId: corpus17SourceBindings.dropboxFileId,
      dropboxRevision: corpus17SourceBindings.dropboxRevision,
      displayPath: documents.displayPath,
      sourceSha256: corpus17SourceBindings.sourceSha256,
      normalizedSha256: corpus17SourceBindings.normalizedSha256,
      extension: documents.extension,
      locatorMapSha256: corpus17SourceBindings.locatorMapSha256,
      contentEquivalenceGroupKey: corpus17SourceBindings.contentEquivalenceGroupKey,
      independentEvidenceWeight: corpus17SourceBindings.independentEvidenceWeight,
    })
    .from(corpus17SourceBindings)
    .innerJoin(
      documents,
      and(
        eq(documents.tenantId, corpus17SourceBindings.tenantId),
        eq(documents.id, corpus17SourceBindings.documentId),
      ),
    )
    .where(
      and(
        eq(corpus17SourceBindings.tenantId, tenantId),
        eq(corpus17SourceBindings.bindingSetId, set.id),
      ),
    )
    .orderBy(asc(corpus17SourceBindings.ordinal));
  if (
    set.schemaVersion !== AUDITED_CORPUS_BINDING_SCHEMA_VERSION ||
    rows.length !== AUDITED_CORPUS_SOURCE_COUNT
  ) {
    throw new Error("The active audited Corpus-18 binding is incomplete or stale.");
  }
  return {
    id: set.id,
    schemaVersion: AUDITED_CORPUS_BINDING_SCHEMA_VERSION,
    tenantId,
    corpusRootId,
    bindingSha256: set.bindingSha256,
    ontologyRuntimeSha256: set.ontologyRuntimeSha256,
    readingProtocolSha256: set.readingProtocolSha256,
    entries: rows.map((row) => ({
      corpusId: row.corpusId,
      documentVersionId: row.documentVersionId,
      normalizedDocumentId: row.normalizedDocumentId,
      document: {
        tenantId,
        corpusRootId,
        documentId: row.documentId,
        dropboxFileId: row.dropboxFileId,
        dropboxRevision: row.dropboxRevision,
        displayPath: row.displayPath,
        sourceChecksum: row.sourceSha256,
        normalizedChecksum: row.normalizedSha256,
        extension: row.extension,
      },
      locatorMapSha256: row.locatorMapSha256,
      contentEquivalenceGroupKey: row.contentEquivalenceGroupKey,
      independentEvidenceWeight: row.independentEvidenceWeight,
    })),
  };
}

function normalizeAuditedFilename(filename: string): string {
  return filename
    .normalize("NFKC")
    .replace(/\(\d+\)(?=\.[^.]+$)/u, "")
    .toLocaleLowerCase("en-US");
}

function canonicalSha256(value: unknown): string {
  return createHash("sha256")
    .update(JSON.stringify(canonicalize(value)))
    .digest("hex");
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([left], [right]) => left.localeCompare(right, "en-US"))
        .map(([key, child]) => [key, canonicalize(child)]),
    );
  }
  return value;
}
