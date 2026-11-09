import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";

import { and, eq, sql } from "drizzle-orm";

import {
  ONTOLOGY_DATABASE_SHA256,
  CORPUS17_CORRECTION_COMPONENT_ID,
  CORPUS17_CORRECTION_SHA256,
  corpus17Completeness,
  SEED_TERMINOLOGY_COMPONENT_ID,
  RegexOntology,
  loadOntologyDatabase,
  terminologyLexicalTerms,
  type LoadedCorpus17Correction,
  type LoadedSeedTerminology,
  type LoadedOntology,
  type LoadedTerminologyComponent,
} from "@agng/regex-ontology";

import { createDatabase, databaseUrlFromEnvironment, type Database } from "./client.js";
import {
  ontologyComponents,
  ontologyConcepts,
  ontologyContentEquivalenceGroups,
  ontologyCorrectionRecords,
  ontologyHyperedges,
  ontologyRecursionArchitectures,
  ontologyRelationEvidence,
  ontologyRelations,
  ontologySenses,
  ontologySurfaces,
  regexDatabaseVersions,
} from "./schema.js";

const TERMS_SHA256 = "673675af7ff6658ba350dacc3bde1d28917ba20a2df025db8d53926845d14607";
const GUIDE_SHA256 = "c7730916ae1819045feb410a2172cb1280b8c5dd7f113a259b6655826936efcc";

interface SeedConceptInstallRow {
  stableConceptId: string;
  canonicalTerm: string;
  normalizedTerm: string;
  foreignStableRef: string | null;
  canonicality: string;
  promotionDisposition: string;
  conceptRoles: string[];
  categories: string[];
  domainFacets: string[];
  speciesFacets: unknown[];
  matchPolicy: Record<string, unknown>;
  metadata: Record<string, unknown>;
}

interface SeedSenseInstallRow {
  stableSenseId: string;
  stableConceptId: string;
  definition: string;
  sourceId: string;
  sourceSha256: string | null;
  locator: Record<string, unknown>;
  sourcePostures: string[];
  authorityRank: string;
  metadata: Record<string, unknown>;
}

interface SeedSurfaceInstallRow {
  stableSurfaceId: string;
  stableConceptId: string;
  surfaceForm: string;
  normalizedSurface: string;
  relationship: "canonical" | "alias";
  matchPolicy: Record<string, unknown>;
  ranking: "low" | "low_without_anchor" | "normal" | "source_local";
  metadata: Record<string, unknown>;
}

interface SeedRelationInstallRow {
  stableRelationId: string;
  sourceRef: string;
  predicate: string;
  targetRef: string;
  metadata: Record<string, unknown>;
}

export interface SeedInstallRows {
  concepts: SeedConceptInstallRow[];
  senses: SeedSenseInstallRow[];
  surfaces: SeedSurfaceInstallRow[];
  relations: SeedRelationInstallRow[];
}

export function buildSeedInstallRows(seed: LoadedSeedTerminology): SeedInstallRows {
  const sourceHashes = sourceHashMap(seed);
  const concepts: SeedConceptInstallRow[] = [];
  const senses: SeedSenseInstallRow[] = [];
  const surfaces: SeedSurfaceInstallRow[] = [];
  for (const term of seed.artifact.authoritative_terms) {
    concepts.push({
      stableConceptId: term.id,
      canonicalTerm: term.canonical_term,
      normalizedTerm: term.normalized,
      foreignStableRef:
        term.existing_base_coverage.length === 0
          ? null
          : `${ONTOLOGY_DATABASE_SHA256}#/coverage/${encodeURIComponent(term.existing_base_coverage[0] ?? term.canonical_term)}`,
      canonicality: term.canonicality,
      promotionDisposition: term.promotion_disposition,
      conceptRoles: [...term.concept_role_candidates],
      categories: [...term.base_category_candidates],
      domainFacets: [...term.domain_facets],
      speciesFacets: [...term.seed_species],
      matchPolicy: term.match_policy,
      metadata: {
        originScope: term.origin_scope,
        sensePolicy: term.sense_policy,
        surfaceEquivalenceKey: term.surface_equivalence_key,
        surfaceEquivalenceGroupSize: term.surface_equivalence_group_size,
        seedDocumentCount: term.seed_document_count,
      },
    });
    term.senses.forEach((sense, index) => {
      senses.push({
        stableSenseId: `${term.id}::sense:${index}`,
        stableConceptId: term.id,
        definition: sense.definition,
        sourceId: sense.source,
        sourceSha256: sourceHashes.get(sense.source) ?? null,
        locator: { source: sense.source, line: sense.line, section: sense.section },
        sourcePostures: normalizeSeedPostures(term.default_source_postures),
        authorityRank: authorityRankForSeedTier(sense.source_authority_tier),
        metadata: {
          authority: sense.authority,
          sourceAuthorityTier: sense.source_authority_tier,
        },
      });
    });
    for (const surface of new Set(term.surface_variants)) {
      const normalizedSurface = normalizeSurface(surface);
      surfaces.push({
        stableSurfaceId: `${term.id}::surface:${shortHash(surface.normalize("NFKC"))}`,
        stableConceptId: term.id,
        surfaceForm: surface,
        normalizedSurface,
        relationship:
          normalizedSurface === normalizeSurface(term.canonical_term) ? "canonical" : "alias",
        matchPolicy: term.match_policy,
        ranking: term.match_policy.ranking,
        metadata: { surfaceEquivalenceKey: term.surface_equivalence_key },
      });
    }
  }
  const relations = seed.artifact.relation_graph.map((relation, index) => ({
    stableRelationId: `seed-relation:${index}:${shortHash(`${relation.source}\n${relation.relation}\n${relation.target}`)}`,
    sourceRef: `surface:${normalizeSurface(relation.source)}`,
    predicate: relation.relation,
    targetRef: `surface:${normalizeSurface(relation.target)}`,
    metadata: { sourceGoverned: true, synonymy: false },
  }));
  return { concepts, senses, surfaces, relations };
}

export async function installTerminology(): Promise<void> {
  const ontology = loadOntologyDatabase();
  const runtime = new RegexOntology(ontology);
  const components = runtime.terminologyComponents;
  const seed = components.find(
    (component): component is LoadedSeedTerminology =>
      component.kind === "seed_terminology" &&
      component.entry.component_id === SEED_TERMINOLOGY_COMPONENT_ID,
  );
  if (!seed) throw new Error("The exact audited seed terminology component is not enabled.");

  const handle = createDatabase(databaseUrlFromEnvironment(), {
    applicationName: "agng-terminology-install",
    maxConnections: 1,
  });
  try {
    const databaseVersionId = await ensureDatabaseVersion(handle.db, ontology);
    await installSeedComponent(handle.db, databaseVersionId, seed);
    const correction = components.find(
      (component): component is LoadedCorpus17Correction =>
        component.kind === "critical_correction" &&
        component.entry.component_id === CORPUS17_CORRECTION_COMPONENT_ID,
    );
    if (!correction) throw new Error("The exact Corpus-17 critical correction is not enabled.");
    await installCorpus17Correction(handle.db, databaseVersionId, components, correction);
  } finally {
    await handle.close();
  }
}

async function ensureDatabaseVersion(db: Database, ontology: LoadedOntology): Promise<string> {
  const [existing] = await db
    .select({ id: regexDatabaseVersions.id })
    .from(regexDatabaseVersions)
    .where(eq(regexDatabaseVersions.databaseSha256, ONTOLOGY_DATABASE_SHA256))
    .limit(1);
  if (existing) return existing.id;
  const counts = ontology.database.counts;
  const [created] = await db
    .insert(regexDatabaseVersions)
    .values({
      schemaVersion: ontology.schemaVersion,
      databaseSha256: ontology.checksum,
      termsSha256: TERMS_SHA256,
      guideSha256: GUIDE_SHA256,
      canonicalSystemName: ontology.database.canonical_system_name,
      canonicalAcronym: ontology.database.canonical_acronym,
      sourceFileCount: counts.source_files,
      curatedUniqueTermCount: counts.curated_unique_terms,
      aliasSurfaceFormCount: counts.alias_surface_forms,
      explicitlyDefinedTermCount: counts.explicitly_defined_terms,
      namedPhraseCount: counts.named_phrases_and_headings,
      highSpecificityTermCount: counts.high_specificity_terms,
      comprehensiveUniqueTermCount: counts.comprehensive_unique_terms,
      categoryCount: Object.keys(ontology.database.categories).length,
    })
    .onConflictDoNothing({ target: regexDatabaseVersions.databaseSha256 })
    .returning({ id: regexDatabaseVersions.id });
  if (created) return created.id;
  const [winner] = await db
    .select({ id: regexDatabaseVersions.id })
    .from(regexDatabaseVersions)
    .where(eq(regexDatabaseVersions.databaseSha256, ONTOLOGY_DATABASE_SHA256))
    .limit(1);
  if (!winner) throw new Error("The immutable ontology database version could not be registered.");
  return winner.id;
}

async function installSeedComponent(
  db: Database,
  regexDatabaseVersionId: string,
  seed: LoadedSeedTerminology,
): Promise<void> {
  const [created] = await db
    .insert(ontologyComponents)
    .values({
      regexDatabaseVersionId,
      componentKey: seed.entry.component_id,
      componentKind: seed.entry.component_kind,
      schemaVersion: seed.artifact.schema_version,
      version: seed.entry.component_version,
      artifactSha256: seed.checksum,
      artifactBytes: seed.bytes,
      compositionOrder: seed.entry.composition_order,
      enabledByDefault: seed.entry.default_enabled,
      dependencies: seed.entry.depends_on,
      recordCounts: seed.artifact.counts,
      provenance: {
        title: seed.artifact.title,
        integrationMode: seed.artifact.integration_mode,
        filename: seed.entry.filename,
      },
    })
    .onConflictDoNothing({
      target: [
        ontologyComponents.regexDatabaseVersionId,
        ontologyComponents.componentKey,
        ontologyComponents.version,
      ],
    })
    .returning({ id: ontologyComponents.id });
  const componentId =
    created?.id ??
    (
      await db
        .select({
          id: ontologyComponents.id,
          artifactSha256: ontologyComponents.artifactSha256,
          artifactBytes: ontologyComponents.artifactBytes,
          schemaVersion: ontologyComponents.schemaVersion,
        })
        .from(ontologyComponents)
        .where(
          and(
            eq(ontologyComponents.regexDatabaseVersionId, regexDatabaseVersionId),
            eq(ontologyComponents.componentKey, seed.entry.component_id),
            eq(ontologyComponents.version, seed.entry.component_version),
          ),
        )
        .limit(1)
    )[0]?.id;
  if (!componentId)
    throw new Error("Seed terminology component registry could not be initialized.");
  const [identity] = await db
    .select({
      artifactSha256: ontologyComponents.artifactSha256,
      artifactBytes: ontologyComponents.artifactBytes,
      schemaVersion: ontologyComponents.schemaVersion,
    })
    .from(ontologyComponents)
    .where(eq(ontologyComponents.id, componentId))
    .limit(1);
  if (
    !identity ||
    identity.artifactSha256 !== seed.checksum ||
    identity.artifactBytes !== seed.bytes ||
    identity.schemaVersion !== seed.artifact.schema_version
  ) {
    throw new Error("Persisted seed terminology identity conflicts with the audited artifact.");
  }

  const rows = buildSeedInstallRows(seed);
  await db.transaction(async (transaction) => {
    await insertBatches(rows.concepts, async (batch) => {
      await transaction
        .insert(ontologyConcepts)
        .values(
          batch.map((row) => ({
            ...row,
            componentId,
            origin: "seed_terminology",
          })),
        )
        .onConflictDoNothing({ target: ontologyConcepts.stableConceptId });
    });
    await insertBatches(rows.senses, async (batch) => {
      await transaction
        .insert(ontologySenses)
        .values(batch.map((row) => ({ ...row, componentId })))
        .onConflictDoNothing({ target: ontologySenses.stableSenseId });
    });
    await insertBatches(rows.surfaces, async (batch) => {
      await transaction
        .insert(ontologySurfaces)
        .values(batch.map((row) => ({ ...row, componentId })))
        .onConflictDoNothing({ target: ontologySurfaces.stableSurfaceId });
    });
    await insertBatches(rows.relations, async (batch) => {
      await transaction
        .insert(ontologyRelations)
        .values(
          batch.map((row) => ({
            ...row,
            componentId,
            negative: false,
            runtimeExpandable: false,
            guardrail:
              "Source-governed adjacency only; never synonymy, factual proof, or action authority.",
          })),
        )
        .onConflictDoNothing({ target: ontologyRelations.stableRelationId });
    });
  });

  const actual = await installedCounts(db, componentId);
  const expected = {
    concepts: rows.concepts.length,
    senses: rows.senses.length,
    surfaces: rows.surfaces.length,
    relations: rows.relations.length,
  };
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(
      `Seed terminology installation is incomplete: expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}.`,
    );
  }
  process.stdout.write(
    `Installed ${seed.entry.component_id}@${seed.entry.component_version}: ${actual.concepts} concepts, ${actual.senses} senses, ${actual.surfaces} surfaces, ${actual.relations} relations.\n`,
  );
}

interface CorrectionRecordRow {
  stableRecordId: string;
  section: string;
  ordinal: number;
  disposition: string;
  payload: unknown;
  payloadSha256: string;
}

export function buildCorrectionRecordRows(
  correction: LoadedCorpus17Correction,
): CorrectionRecordRow[] {
  const sections: Array<[string, readonly unknown[]]> = [
    ["identity_repairs", correction.artifact.identity_repairs],
    ["blocked_alias_edges", correction.artifact.blocked_alias_edges],
    ["schema_repairs", correction.artifact.schema_repairs],
    ["role_and_category_repairs", correction.artifact.role_and_category_repairs],
    ...Object.entries(correction.artifact.essential_term_updates).map(
      ([key, records]) =>
        [`essential_term_updates.${key}`, records] as [string, readonly unknown[]],
    ),
    ...Object.entries(correction.artifact.developmental_sense_ledger).map(
      ([key, records]) =>
        [`developmental_sense_ledger.${key}`, records] as [string, readonly unknown[]],
    ),
    ...Object.entries(correction.artifact.relation_updates).map(
      ([key, records]) => [`relation_updates.${key}`, records] as [string, readonly unknown[]],
    ),
    ["recursion_architectures", correction.artifact.recursion_architectures],
    [
      "recall_only_and_constrained.tranche_b_technical_recall",
      correction.artifact.recall_only_and_constrained.tranche_b_technical_recall,
    ],
    [
      "recall_only_and_constrained.tranche_c_deprecated_or_constrained",
      correction.artifact.recall_only_and_constrained.tranche_c_deprecated_or_constrained,
    ],
    [
      "recall_only_and_constrained.generic_candidate_rule",
      [correction.artifact.recall_only_and_constrained.generic_candidate_rule],
    ],
    ["integration_guardrails", correction.artifact.integration_guardrails],
    ["rhizomic_evidence", [correction.artifact.rhizomic_evidence]],
    ["explicit_arrow_evidence", [correction.artifact.explicit_arrow_evidence]],
    ["document_overlap", [correction.artifact.document_overlap]],
    [
      "posture_referent_voice_requirements",
      [correction.artifact.posture_referent_voice_requirements],
    ],
  ];
  return sections.flatMap(([section, records]) =>
    records.map((payload, ordinal) => {
      const payloadSha256 = sha256Json(payload);
      return {
        stableRecordId: `corpus17-record:${shortHash(section)}:${ordinal}:${payloadSha256.slice(0, 16)}`,
        section,
        ordinal,
        disposition: correctionRecordDisposition(payload),
        payload,
        payloadSha256,
      };
    }),
  );
}

async function installCorpus17Correction(
  db: Database,
  regexDatabaseVersionId: string,
  components: readonly LoadedTerminologyComponent[],
  correction: LoadedCorpus17Correction,
): Promise<void> {
  const seedDependency = components.find((component) => component.kind === "seed_terminology");
  if (
    !seedDependency ||
    !correction.entry.depends_on.some((value) => value.includes(seedDependency.checksum))
  ) {
    throw new Error("Corpus-17 correction dependency does not match the loaded seed component.");
  }
  const [created] = await db
    .insert(ontologyComponents)
    .values({
      regexDatabaseVersionId,
      componentKey: correction.entry.component_id,
      componentKind: correction.entry.component_kind,
      schemaVersion: correction.artifact.schema_version,
      version: correction.entry.component_version,
      artifactSha256: correction.checksum,
      artifactBytes: correction.bytes,
      compositionOrder: correction.entry.composition_order,
      enabledByDefault: correction.entry.default_enabled,
      dependencies: correction.entry.depends_on,
      recordCounts: corpus17Completeness(correction.artifact),
      provenance: {
        auditId: correction.artifact.audit_id,
        title: correction.artifact.title,
        integrationMode: correction.artifact.integration_mode,
        filename: correction.entry.filename,
        supporting: correction.supporting.map((artifact) => ({
          key: artifact.key,
          checksum: artifact.checksum,
          bytes: artifact.bytes,
        })),
      },
    })
    .onConflictDoNothing({
      target: [
        ontologyComponents.regexDatabaseVersionId,
        ontologyComponents.componentKey,
        ontologyComponents.version,
      ],
    })
    .returning({ id: ontologyComponents.id });
  const [persisted] = await db
    .select({
      id: ontologyComponents.id,
      artifactSha256: ontologyComponents.artifactSha256,
      artifactBytes: ontologyComponents.artifactBytes,
    })
    .from(ontologyComponents)
    .where(
      and(
        eq(ontologyComponents.regexDatabaseVersionId, regexDatabaseVersionId),
        eq(ontologyComponents.componentKey, correction.entry.component_id),
        eq(ontologyComponents.version, correction.entry.component_version),
      ),
    )
    .limit(1);
  const componentId = created?.id ?? persisted?.id;
  if (
    !componentId ||
    persisted?.artifactSha256 !== correction.checksum ||
    persisted.artifactBytes !== correction.bytes
  ) {
    throw new Error("Persisted Corpus-17 correction identity conflicts with the audited artifact.");
  }

  const rows = buildCorpus17InstallRows(components, correction, seedDependency);
  const { concepts, senses, surfaces, relations, hyperedges, evidence, correctionRecords } = rows;
  const lexical = terminologyLexicalTerms(components).filter(
    (term) => term.component.id === correction.entry.component_id,
  );

  await db.transaction(async (transaction) => {
    await insertBatches(concepts, async (batch) => {
      await transaction
        .insert(ontologyConcepts)
        .values(batch.map((row) => ({ ...row, componentId, origin: "critical_correction" })))
        .onConflictDoNothing({ target: ontologyConcepts.stableConceptId });
    });
    await insertBatches(senses, async (batch) => {
      await transaction
        .insert(ontologySenses)
        .values(batch.map((row) => ({ ...row, componentId })))
        .onConflictDoNothing({ target: ontologySenses.stableSenseId });
    });
    await insertBatches(
      uniqueBy(surfaces, (row) => row.stableSurfaceId),
      async (batch) => {
        await transaction
          .insert(ontologySurfaces)
          .values(batch.map((row) => ({ ...row, componentId })))
          .onConflictDoNothing({ target: ontologySurfaces.stableSurfaceId });
      },
    );
    await insertBatches(relations, async (batch) => {
      await transaction
        .insert(ontologyRelations)
        .values(batch.map((row) => ({ ...row, componentId })))
        .onConflictDoNothing({ target: ontologyRelations.stableRelationId });
    });
    await insertBatches(hyperedges, async (batch) => {
      await transaction
        .insert(ontologyHyperedges)
        .values(batch.map((row) => ({ ...row, componentId })))
        .onConflictDoNothing({ target: ontologyHyperedges.stableHyperedgeId });
    });
    await insertBatches(evidence, async (batch) => {
      await transaction
        .insert(ontologyRelationEvidence)
        .values(batch.map((row) => ({ ...row, componentId })))
        .onConflictDoNothing({ target: ontologyRelationEvidence.stableEvidenceId });
    });
    await transaction
      .insert(ontologyRecursionArchitectures)
      .values(
        correction.artifact.recursion_architectures.map((record) => ({
          stableRecursionId: `corpus17-recursion:${String(record.id)}`,
          componentId,
          architectureKey: String(record.id),
          sequence: stringValues(record.sequence).map((endpoint) =>
            resolveCorrectionEndpoint(endpoint, lexical),
          ),
          locators: asUnknownArray(record.locators),
          guardrail: typeof record.guardrail === "string" ? record.guardrail : null,
          metadata: { calibrationProvenance: record.calibration_provenance ?? null },
        })),
      )
      .onConflictDoNothing({ target: ontologyRecursionArchitectures.stableRecursionId });
    await insertBatches(correctionRecords, async (batch) => {
      await transaction
        .insert(ontologyCorrectionRecords)
        .values(batch.map((row) => ({ ...row, componentId })))
        .onConflictDoNothing({ target: ontologyCorrectionRecords.stableRecordId });
    });
    await transaction
      .insert(ontologyContentEquivalenceGroups)
      .values({
        groupKey: "corpus17:C12-C13:sha256:820defa2",
        componentId,
        sourceIds: ["C12", "C13"],
        sourceSha256: "820defa2b04b277a81e0a848e4fa0f4662744e868bd2e569a9cdceb028f652b9",
        evidenceWeightDivisor: 2,
        metadata: {
          exactNormalizedDuplicate: true,
          preserveDistinctCitationIdentities: true,
          wordCountEach: 25_755,
        },
      })
      .onConflictDoNothing({ target: ontologyContentEquivalenceGroups.groupKey });
  });

  const expected = {
    concepts: concepts.length,
    senses: senses.length,
    surfaces: uniqueBy(surfaces, (row) => row.stableSurfaceId).length,
    relations: relations.length,
    hyperedges: hyperedges.length,
    evidence: evidence.length,
    correctionRecords: correctionRecords.length,
    recursion: 7,
    equivalenceGroups: 1,
  };
  const actual = await installedCorrectionCounts(db, componentId);
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(
      `Corpus-17 correction installation is incomplete: expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}.`,
    );
  }
  process.stdout.write(
    `Installed ${correction.entry.component_id}@${correction.entry.component_version}: ${actual.concepts} concepts, ${actual.senses} senses, ${actual.relations} relations, ${actual.hyperedges} hyperedges/raw clauses, ${actual.correctionRecords} correction records.\n`,
  );
}

export function buildCorpus17InstallRows(
  components: readonly LoadedTerminologyComponent[],
  correction: LoadedCorpus17Correction,
  seed: LoadedSeedTerminology,
) {
  const lexical = terminologyLexicalTerms(components).filter(
    (term) => term.component.id === correction.entry.component_id,
  );
  const surfaces = uniqueBy(
    lexical.flatMap((term) =>
      term.surfaces.map((surface) => ({
        stableSurfaceId: `${term.stableId}::surface:${shortHash(surface.normalize("NFKC"))}`,
        stableConceptId: term.stableId,
        surfaceForm: surface,
        normalizedSurface: normalizeSurface(surface),
        relationship:
          normalizeSurface(surface) === normalizeSurface(term.canonicalTerm)
            ? ("canonical" as const)
            : ("alias" as const),
        matchPolicy: { ranking: term.ranking, requiresAnchor: term.requiresAnchor },
        ranking: term.ranking,
        metadata: { rationale: term.rationale },
      })),
    ),
    (row) => row.stableSurfaceId,
  );
  return {
    concepts: aggregateCorrectionConcepts(lexical, seed, correction),
    senses: buildCorrectionSenses(correction, lexical, seed),
    surfaces,
    relations: buildCorrectionRelations(correction, lexical),
    hyperedges: buildCorrectionHyperedges(correction, lexical),
    evidence: buildArrowEvidence(correction, lexical),
    correctionRecords: buildCorrectionRecordRows(correction),
  };
}

function aggregateCorrectionConcepts(
  lexical: ReturnType<typeof terminologyLexicalTerms>,
  seed: LoadedSeedTerminology,
  correction: LoadedCorpus17Correction,
) {
  const seedByCanonical = new Map(
    seed.artifact.authoritative_terms.map((term) => [
      normalizeSurface(term.canonical_term),
      term.id,
    ]),
  );
  const concepts = new Map<
    string,
    {
      stableConceptId: string;
      canonicalTerm: string;
      normalizedTerm: string;
      foreignStableRef: string | null;
      canonicality: string;
      promotionDisposition: string;
      conceptRoles: string[];
      categories: string[];
      domainFacets: string[];
      speciesFacets: unknown[];
      matchPolicy: Record<string, unknown>;
      metadata: Record<string, unknown>;
    }
  >();
  for (const term of lexical) {
    const existing = concepts.get(term.stableId);
    const seedRef = seedByCanonical.get(normalizeSurface(term.canonicalTerm));
    if (existing) {
      existing.conceptRoles = [...new Set([...existing.conceptRoles, ...term.roles])];
      existing.categories = [...new Set([...existing.categories, ...term.categories])];
      continue;
    }
    concepts.set(term.stableId, {
      stableConceptId: term.stableId,
      canonicalTerm: term.canonicalTerm,
      normalizedTerm: normalizeSurface(term.canonicalTerm),
      foreignStableRef: term.stableId.startsWith("dfca8ee43152842d")
        ? `overlay:field-modulation:${term.stableId}`
        : seedRef
          ? `component:agng-seed-corpus-terminology-v1:${seedRef}`
          : null,
      canonicality: "source_audited_correction",
      promotionDisposition: term.rationale,
      conceptRoles: [...term.roles],
      categories: [...term.categories],
      domainFacets: [],
      speciesFacets: [],
      matchPolicy: { ranking: term.ranking, requiresSystemAnchor: term.requiresAnchor },
      metadata: {
        surfaces: [...term.surfaces],
        correctionComponent: term.component,
      },
    });
  }
  for (const endpoint of correctionGraphEndpointTerms(correction)) {
    const stableConceptId = resolveCorrectionEndpoint(endpoint, lexical);
    if (concepts.has(stableConceptId)) continue;
    concepts.set(stableConceptId, {
      stableConceptId,
      canonicalTerm: endpoint,
      normalizedTerm: normalizeSurface(endpoint),
      foreignStableRef: `${CORPUS17_CORRECTION_SHA256}#/graph-endpoints/${encodeURIComponent(endpoint.normalize("NFC"))}`,
      canonicality: "source_attested_graph_endpoint",
      promotionDisposition: "graph_navigation_only_not_lexical_promotion",
      conceptRoles: ["source_defined_extension"],
      categories: ["discipline_and_method"],
      domainFacets: [],
      speciesFacets: [],
      matchPolicy: { ranking: "source_local", lexicalPromotion: false },
      metadata: {
        correctionComponent: correction.entry.component_id,
        graphEndpointOnly: true,
      },
    });
  }
  return [...concepts.values()];
}

function buildCorrectionSenses(
  correction: LoadedCorpus17Correction,
  lexical: ReturnType<typeof terminologyLexicalTerms>,
  seed: LoadedSeedTerminology,
) {
  const byTerm = new Map(lexical.map((term) => [normalizeSurface(term.canonicalTerm), term]));
  const hashes = correctionSourceHashes(correction);
  const correctionSenses = correctionTermRecords(correction).flatMap(
    ({ section, record }, ordinal) => {
      const termName = typeof record.term === "string" ? record.term : undefined;
      if (!termName) return [];
      const term = byTerm.get(normalizeSurface(termName));
      if (!term) return [];
      const locators = normalizeLocators(record.locators ?? record.locator);
      const sourceId = firstCorpusId(locators);
      const definition = firstNonEmptyString(
        record.definition_or_sense,
        record.guardrail,
        record.reason,
        record.adjudication,
        record.disposition,
        record.recommended_status,
      );
      return [
        {
          stableSenseId: `${term.stableId}::sense:${shortHash(`${section}:${ordinal}:${canonicalJson(record)}`)}`,
          stableConceptId: term.stableId,
          definition: definition ?? `Source-audited Corpus-17 terminology update for ${termName}.`,
          sourceId,
          sourceSha256: sourceId ? (hashes.get(sourceId) ?? null) : null,
          locator: { corpus17: locators },
          sourcePostures: normalizeCorrectionPostures(record),
          grammaticalPolarity: "indeterminate",
          referentStatus: inferReferentStatus(record),
          authorityRank: inferAuthorityRank(record),
          scale: inferScale(record),
          voiceProvenance: "editorial_glossary_or_synthesis",
          metaphorPassport: inferMetaphorPassport(record),
          reviewState: "source_audited",
          metadata: {
            section,
            disposition: correctionRecordDisposition(record),
            operativeScale: "relationally_local",
          },
        },
      ];
    },
  );
  const seedHashes = sourceHashMap(seed);
  const copiedSeedSenses = seed.artifact.authoritative_terms.flatMap((seedTerm) => {
    const corrected = byTerm.get(normalizeSurface(seedTerm.canonical_term));
    if (!corrected) return [];
    return seedTerm.senses.map((sense, ordinal) => ({
      stableSenseId: `${corrected.stableId}::seed-sense:${shortHash(`${seedTerm.id}:${ordinal}:${sense.definition}`)}`,
      stableConceptId: corrected.stableId,
      definition: sense.definition,
      sourceId: sense.source,
      sourceSha256: seedHashes.get(sense.source) ?? null,
      locator: { source: sense.source, line: sense.line, section: sense.section },
      sourcePostures: normalizeSeedPostures(seedTerm.default_source_postures),
      grammaticalPolarity: "indeterminate",
      referentStatus: "indeterminate",
      authorityRank: authorityRankForSeedTier(sense.source_authority_tier),
      scale: "phenomenological",
      voiceProvenance: "authorial_transcription",
      metaphorPassport: null,
      reviewState: "source_audited",
      metadata: {
        copiedFromSeedComponent: seed.entry.component_id,
        copiedFromSeedConceptId: seedTerm.id,
        sourceAuthorityTier: sense.source_authority_tier,
      },
    }));
  });
  return uniqueBy([...correctionSenses, ...copiedSeedSenses], (sense) => sense.stableSenseId);
}

function correctionTermRecords(
  correction: LoadedCorpus17Correction,
): Array<{ section: string; record: Record<string, unknown> }> {
  const output: Array<{ section: string; record: Record<string, unknown> }> = [];
  for (const [section, records] of Object.entries(correction.artifact.essential_term_updates)) {
    for (const raw of records) {
      output.push({
        section: `essential_term_updates.${section}`,
        record:
          typeof raw === "string" ? { term: raw, disposition: "normal_source_defined_rank" } : raw,
      });
    }
  }
  for (const record of correction.artifact.developmental_sense_ledger
    .discipline_and_governance_name_history) {
    if (typeof record.concept !== "string") continue;
    output.push({
      section: "developmental_sense_ledger.discipline_and_governance_name_history",
      record: {
        ...record,
        term: record.concept,
        definition_or_sense: record.sense,
        disposition: `source_versioned_developmental_sense:${String(record.stage)}`,
      },
    });
  }
  for (const reconciliation of correction.artifact.developmental_sense_ledger
    .tranche_b_reconciliations) {
    if (typeof reconciliation.concept !== "string") continue;
    asRecordArray(reconciliation.senses).forEach((sense, ordinal) => {
      output.push({
        section: "developmental_sense_ledger.tranche_b_reconciliations",
        record: {
          ...sense,
          term: reconciliation.concept,
          definition_or_sense: sense.sense,
          disposition: `source_versioned_reconciled_sense:${ordinal}`,
          resolution: reconciliation.resolution,
        },
      });
    });
  }
  for (const record of correction.artifact.recall_only_and_constrained.tranche_b_technical_recall) {
    if (typeof record.term !== "string") continue;
    output.push({
      section: "recall_only_and_constrained.tranche_b_technical_recall",
      record,
    });
  }
  return output;
}

function buildCorrectionRelations(
  correction: LoadedCorpus17Correction,
  lexical: ReturnType<typeof terminologyLexicalTerms>,
) {
  const rows: Array<{
    stableRelationId: string;
    sourceRef: string;
    predicate: string;
    targetRef: string;
    negative: boolean;
    runtimeExpandable: boolean;
    guardrail: string | null;
    locators: unknown[];
    authorityRank: string;
    reviewState: string;
    metadata: Record<string, unknown>;
  }> = [];
  const add = (input: {
    source: string;
    predicate: string;
    target: string;
    locators?: unknown;
    guardrail?: string;
    negative?: boolean;
    runtimeExpandable?: boolean;
    metadata?: Record<string, unknown>;
  }) => {
    const negative =
      input.negative ?? /^(?:blocked_alias|is_not|does_not|must_not|not_)/u.test(input.predicate);
    const identity = `${input.source}\n${input.predicate}\n${input.target}\n${canonicalJson(input.locators ?? [])}`;
    rows.push({
      stableRelationId: `corpus17-relation:${shortHash(identity)}`,
      sourceRef: `concept:${resolveCorrectionEndpoint(input.source, lexical)}`,
      predicate: input.predicate,
      targetRef: `concept:${resolveCorrectionEndpoint(input.target, lexical)}`,
      negative,
      runtimeExpandable: input.runtimeExpandable ?? !negative,
      guardrail: input.guardrail ?? null,
      locators: normalizeLocators(input.locators),
      authorityRank: "phenomenological_descriptive",
      reviewState: "source_audited",
      metadata: input.metadata ?? {},
    });
  };
  for (const edge of correction.artifact.blocked_alias_edges) {
    add({
      source: String(edge.left),
      predicate: "blocked_alias",
      target: String(edge.right),
      locators: edge.locators,
      guardrail: String(edge.policy),
      negative: true,
      runtimeExpandable: false,
      metadata: { policy: edge.policy, comparativeRetrievalAllowed: true },
    });
  }
  for (const repair of correction.artifact.identity_repairs) {
    const surfaces = stringValues(repair.surfaces);
    const canonical = surfaces[0];
    if (!canonical || String(repair.action).startsWith("split_")) continue;
    for (const surface of surfaces.slice(1)) {
      add({
        source: surface,
        predicate: "same_concept_identity_as",
        target: canonical,
        locators: repair.evidence,
        guardrail: String(repair.action),
        runtimeExpandable: true,
      });
    }
  }
  for (const record of [
    ...correction.artifact.relation_updates.tranche_b,
    ...correction.artifact.relation_updates.tranche_c,
  ]) {
    const source = firstNonEmptyString(record.source, record.subject);
    const predicate = firstNonEmptyString(record.relation, record.predicate);
    const target = firstNonEmptyString(record.target, record.object);
    if (!source || !predicate || !target) continue;
    add({
      source,
      predicate: declaredEdgePredicate(predicate),
      target,
      locators: record.locators,
      ...(typeof record.guardrail === "string" ? { guardrail: record.guardrail } : {}),
      metadata: {
        rawPredicate: predicate,
        qualifier: record.qualifier ?? null,
        authority: record.authority ?? null,
      },
    });
  }
  for (const record of [
    ...correction.artifact.relation_updates.noncollapse_additions,
    ...correction.artifact.relation_updates.tranche_c_noncollapse_rules,
  ]) {
    const terms = stringValues(record.terms);
    for (const target of terms.slice(1)) {
      add({
        source: terms[0] ?? "unknown",
        predicate: "not_identical_to",
        target,
        locators: record.locators,
        ...(typeof record.rule === "string" ? { guardrail: record.rule } : {}),
        negative: true,
        runtimeExpandable: false,
      });
    }
  }
  const rhizomic = correction.supporting.find(
    (artifact) => artifact.key === "rhizomic_crosslinks",
  )?.artifact;
  for (const statement of asRecordArray(rhizomic?.records)) {
    for (const relation of asRecordArray(statement.parsed_relations)) {
      if (relation.kind !== "directed_cross_domain_translation") continue;
      add({
        source: String(relation.source),
        predicate: "analogical_translation",
        target: String(relation.target),
        locators: [`${String(statement.corpus_id)}:L${String(statement.line)}`],
        guardrail:
          "Cross-domain translation supports comparison only; never synonymy, causality, ontology transfer, or proof.",
        runtimeExpandable: true,
        metadata: { rawPredicate: relation.predicate, rawClause: statement.raw },
      });
    }
  }
  return uniqueBy(rows, (row) => row.stableRelationId);
}

function buildCorrectionHyperedges(
  correction: LoadedCorpus17Correction,
  lexical: ReturnType<typeof terminologyLexicalTerms>,
) {
  const rows: Array<{
    stableHyperedgeId: string;
    predicate: string;
    endpointRefs: unknown[];
    rawClause: string | null;
    locators: unknown[];
    runtimeExpandable: boolean;
    guardrail: string | null;
    metaphorPassport: Record<string, unknown> | null;
    reviewState: string;
    metadata: Record<string, unknown>;
  }> = [];
  for (const [section, records] of [
    ["architectonic_axes", correction.artifact.relation_updates.architectonic_axes],
    ["c08_ecological_axes", correction.artifact.relation_updates.c08_ecological_axes],
    ["c08_failure_pathways", correction.artifact.relation_updates.c08_failure_pathways],
  ] as const) {
    records.forEach((record, ordinal) => {
      const endpoints = stringValues(record.sequence ?? record.members).map((endpoint) =>
        resolveCorrectionEndpoint(endpoint, lexical),
      );
      rows.push({
        stableHyperedgeId: `corpus17-hyperedge:${section}:${ordinal}:${shortHash(canonicalJson(record))}`,
        predicate: firstNonEmptyString(record.edge_semantics) ?? "operational_sequence",
        endpointRefs: endpoints,
        rawClause: typeof record.semantic_qualifier === "string" ? record.semantic_qualifier : null,
        locators: normalizeLocators(record.locators),
        runtimeExpandable: true,
        guardrail: typeof record.semantic_qualifier === "string" ? record.semantic_qualifier : null,
        metaphorPassport: null,
        reviewState: "source_audited",
        metadata: { section },
      });
    });
  }
  const rhizomic = correction.supporting.find(
    (artifact) => artifact.key === "rhizomic_crosslinks",
  )?.artifact;
  for (const [statementIndex, statement] of asRecordArray(rhizomic?.records).entries()) {
    for (const [relationIndex, relation] of asRecordArray(statement.parsed_relations).entries()) {
      if (relation.kind !== "rhizomic_hyperedge") continue;
      rows.push({
        stableHyperedgeId: `corpus17-rhizomic:${statementIndex}:${relationIndex}`,
        predicate: "rhizomic_hyperedge",
        endpointRefs: stringValues([relation.hub, ...asUnknownArray(relation.members)]).map(
          (endpoint) => resolveCorrectionEndpoint(endpoint, lexical),
        ),
        rawClause: typeof statement.raw === "string" ? statement.raw : null,
        locators: [`${String(statement.corpus_id)}:L${String(statement.line)}`],
        runtimeExpandable: true,
        guardrail:
          "Analogical neighborhood navigation only; no synonym collapse, fact transfer, or proof by analogy.",
        metaphorPassport: {
          source_domain: "source_attested",
          target_domain: "cross_domain",
          invariant_cargo: "comparison_only",
          admissible_deformation: "retrieval_navigation",
          regularity_condition: "exact_source_locator",
          failure_point: "literal_or_causal_transfer",
        },
        reviewState: "source_audited",
        metadata: { source: statement.source },
      });
    }
    for (const [clauseIndex, clause] of asUnknownArray(statement.unparsed_clauses).entries()) {
      rows.push({
        stableHyperedgeId: `corpus17-raw-clause:${statementIndex}:${clauseIndex}`,
        predicate: "unparsed_relation_clause",
        endpointRefs: [],
        rawClause: String(clause),
        locators: [`${String(statement.corpus_id)}:L${String(statement.line)}`],
        runtimeExpandable: false,
        guardrail: "Retained as evidence only; no traversal until separately adjudicated.",
        metaphorPassport: null,
        reviewState: "evidence_only",
        metadata: { rawStatement: statement.raw },
      });
    }
  }
  return rows;
}

function buildArrowEvidence(
  correction: LoadedCorpus17Correction,
  lexical: ReturnType<typeof terminologyLexicalTerms>,
) {
  const graph = correction.supporting.find(
    (artifact) => artifact.key === "explicit_relation_graph",
  )?.artifact;
  return asRecordArray(graph?.chains).map((chain, ordinal) => ({
    stableEvidenceId: `corpus17-arrow-chain:${ordinal}:${shortHash(canonicalJson(chain))}`,
    sourceRef: stringValues(chain.nodes)[0]
      ? `concept:${resolveCorrectionEndpoint(stringValues(chain.nodes)[0]!, lexical)}`
      : null,
    predicate: "explicit_arrow_chain_evidence",
    targetRef: stringValues(chain.nodes).at(-1)
      ? `concept:${resolveCorrectionEndpoint(stringValues(chain.nodes).at(-1)!, lexical)}`
      : null,
    rawChain: chain,
    locators: [`${String(chain.corpus_id)}:L${String(chain.line)}`],
    evidenceOnly: true,
    metadata: {
      operators: asUnknownArray(chain.operators),
      genericExtractorEdgesAreNotRuntimeSemantics: true,
    },
  }));
}

function correctionGraphEndpointTerms(correction: LoadedCorpus17Correction): string[] {
  const endpoints = new Set<string>();
  const add = (value: unknown): void => {
    if (typeof value === "string" && value.trim()) endpoints.add(value.trim());
  };
  for (const edge of correction.artifact.blocked_alias_edges) {
    add(edge.left);
    add(edge.right);
  }
  for (const repair of correction.artifact.identity_repairs) {
    for (const surface of stringValues(repair.surfaces)) add(surface);
  }
  for (const record of [
    ...correction.artifact.relation_updates.tranche_b,
    ...correction.artifact.relation_updates.tranche_c,
  ]) {
    add(record.source ?? record.subject);
    add(record.target ?? record.object);
  }
  for (const record of [
    ...correction.artifact.relation_updates.noncollapse_additions,
    ...correction.artifact.relation_updates.tranche_c_noncollapse_rules,
    ...correction.artifact.relation_updates.architectonic_axes,
    ...correction.artifact.relation_updates.c08_ecological_axes,
    ...correction.artifact.relation_updates.c08_failure_pathways,
  ]) {
    for (const endpoint of stringValues(record.terms ?? record.sequence ?? record.members)) {
      add(endpoint);
    }
  }
  for (const architecture of correction.artifact.recursion_architectures) {
    for (const endpoint of stringValues(architecture.sequence)) add(endpoint);
  }
  const rhizomic = correction.supporting.find(
    (artifact) => artifact.key === "rhizomic_crosslinks",
  )?.artifact;
  for (const statement of asRecordArray(rhizomic?.records)) {
    for (const relation of asRecordArray(statement.parsed_relations)) {
      add(relation.source);
      add(relation.target);
      add(relation.hub);
      for (const member of stringValues(relation.members)) add(member);
    }
  }
  const arrows = correction.supporting.find(
    (artifact) => artifact.key === "explicit_relation_graph",
  )?.artifact;
  for (const chain of asRecordArray(arrows?.chains)) {
    for (const node of stringValues(chain.nodes)) add(node);
  }
  return [...endpoints];
}

function resolveCorrectionEndpoint(
  endpoint: string,
  lexical: ReturnType<typeof terminologyLexicalTerms>,
): string {
  const normalized = normalizeSurface(endpoint);
  const term = lexical.find(
    (candidate) =>
      normalizeSurface(candidate.canonicalTerm) === normalized ||
      candidate.surfaces.some((surface) => normalizeSurface(surface) === normalized),
  );
  if (term) return term.stableId;
  return `corpus17-v1__graph-endpoint__${shortHash(`${CORPUS17_CORRECTION_SHA256}\n${endpoint.normalize("NFC")}`)}`;
}

function declaredEdgePredicate(predicate: string): string {
  const normalized = normalizeSurface(predicate).replaceAll(" ", "_").replaceAll("-", "_");
  const declared = new Set([
    "formal_regime_transition",
    "operational_sequence",
    "architectonic_correspondence",
    "register_mediation",
    "risk_progression",
    "corrective_response_or_demotion",
    "threshold_crossing",
    "recursive_return",
    "analogical_translation",
    "developmental_sense_change",
    "reciprocal_tension",
    "document_cross_reference",
  ]);
  if (declared.has(normalized)) return normalized;
  if (/return|recur|loop|re_?ent/u.test(normalized)) return "recursive_return";
  if (/correct|demot|repair|inhibit|limit|constrain|block/u.test(normalized)) {
    return "corrective_response_or_demotion";
  }
  if (/risk|progress|escalat|leads?_to|produces?|generates?/u.test(normalized)) {
    return "risk_progression";
  }
  if (/threshold|cross/u.test(normalized)) return "threshold_crossing";
  if (/develop|revision|supersed|histor/u.test(normalized)) return "developmental_sense_change";
  if (/recipro|tension|mutual/u.test(normalized)) return "reciprocal_tension";
  if (/analog|translat|becomes?/u.test(normalized)) return "analogical_translation";
  if (/correspond|maps?_to/u.test(normalized)) return "architectonic_correspondence";
  if (/sequence|precedes|follows/u.test(normalized)) return "operational_sequence";
  if (/document|reference|cites?/u.test(normalized)) return "document_cross_reference";
  return "register_mediation";
}

async function installedCorrectionCounts(
  db: Database,
  componentId: string,
): Promise<Record<string, number>> {
  const tables = [
    ["concepts", ontologyConcepts],
    ["senses", ontologySenses],
    ["surfaces", ontologySurfaces],
    ["relations", ontologyRelations],
    ["hyperedges", ontologyHyperedges],
    ["evidence", ontologyRelationEvidence],
    ["correctionRecords", ontologyCorrectionRecords],
    ["recursion", ontologyRecursionArchitectures],
    ["equivalenceGroups", ontologyContentEquivalenceGroups],
  ] as const;
  const output: Record<string, number> = {};
  for (const [key, table] of tables) {
    const [row] = await db
      .select({ value: sql<number>`count(*)` })
      .from(table)
      .where(eq(table.componentId, componentId));
    output[key] = Number(row?.value ?? 0);
  }
  return output;
}

function correctionSourceHashes(correction: LoadedCorpus17Correction): Map<string, string> {
  const result = new Map<string, string>();
  for (const source of correction.artifact.corpus_contract.sources) {
    if (typeof source.corpus_id === "string" && typeof source.source_sha256 === "string") {
      result.set(source.corpus_id, source.source_sha256);
    }
  }
  return result;
}

function normalizeCorrectionPostures(record: Record<string, unknown>): string[] {
  const raw = [
    ...stringValues(record.source_postures),
    ...(typeof record.source_posture === "string" ? [record.source_posture] : []),
  ];
  const normalized = [
    ...new Set(
      raw.map((value) =>
        value === "phenomenological_report_or_description"
          ? "phenomenological_report"
          : value === "source_local_provisional"
            ? "indeterminate"
            : value === "cultural_or_linguistic_usage"
              ? "cultural_or_linguistic"
              : value,
      ),
    ),
  ];
  if (normalized.length > 0) return normalized;
  const value = canonicalJson(record).toLocaleLowerCase("en-US");
  if (/method|protocol|operat|rule|discipline/u.test(value)) return ["methodological_proposal"];
  if (/architecture|framework|synthesi/u.test(value)) return ["synthetic_framework"];
  if (/formal|technical|physics|invariant|topolog/u.test(value)) return ["formal_technical"];
  if (/clinical|ethical|consent|custody|conduct/u.test(value)) return ["clinical_ethical"];
  if (/poetic|philosoph|metaphys/u.test(value)) return ["poetic_philosophical"];
  return ["indeterminate"];
}

function inferReferentStatus(record: Record<string, unknown>): string {
  const value = canonicalJson(record).toLocaleLowerCase("en-US");
  if (/negat|disclaim|does_not|must_not|not_/u.test(value)) return "negated_referent";
  if (/quoted|attributed|citation/u.test(value)) return "quoted_referent";
  if (/hypothetical|para-real|paranormal/u.test(value)) return "hypothetical_referent";
  if (/technical|physics/u.test(value)) return "technical_external_domain";
  if (/cultural|linguistic|etymolog/u.test(value)) return "cultural_referent";
  if (/artifact|sign|token|trace|archive/u.test(value)) return "artifact_sign_token_or_trace";
  if (/self_state|bodily|phenomenolog/u.test(value)) return "self_state";
  if (/field|situation|relation/u.test(value)) return "relational_field_or_situation";
  return "indeterminate";
}

function inferAuthorityRank(record: Record<string, unknown>): string {
  const value = canonicalJson(record).toLocaleLowerCase("en-US");
  if (/low_weight|source_local|retain_|provisional|recall/u.test(value)) {
    return "source_local_provisional";
  }
  if (/hypothetical|model|para-real/u.test(value)) return "hypothetical_model";
  if (/ethical|conduct|consent|custody|vulnerability/u.test(value)) {
    return "ethical_orientational";
  }
  if (/symbolic|artistic|poetic|metaphor/u.test(value)) return "symbolic_or_artistic";
  return "phenomenological_descriptive";
}

function inferScale(record: Record<string, unknown>): string {
  const value = canonicalJson(record).toLocaleLowerCase("en-US");
  if (/cosmolog/u.test(value)) return "cosmological";
  if (/physical|physics|quantum/u.test(value)) return "physical";
  if (/formal|mathemat|topolog/u.test(value)) return "formal_mathematical";
  if (/archive|artifact|trace/u.test(value)) return "archival";
  if (/institution|social|collective/u.test(value)) return "social_or_institutional";
  if (/interpersonal|relation/u.test(value)) return "interpersonal";
  if (/body|bodily|mammal/u.test(value)) return "bodily";
  return "phenomenological";
}

function inferMetaphorPassport(record: Record<string, unknown>): Record<string, unknown> | null {
  const value = canonicalJson(record).toLocaleLowerCase("en-US");
  if (!/analog|metaphor|cross-domain|translation/u.test(value)) return null;
  return {
    source_domain: "source_attested_domain",
    target_domain: "source_named_comparison_domain",
    invariant_cargo: "explicitly_source_warranted_comparison_only",
    admissible_deformation: "retrieval_navigation_and_qualified_comparison",
    failure_point: "synonymy_causality_fact_or_action_authority_transfer",
  };
}

function correctionRecordDisposition(payload: unknown): string {
  if (typeof payload === "string") return "retained_exactly";
  if (typeof payload !== "object" || payload === null) return "retained_evidence";
  const record = payload as Record<string, unknown>;
  return (
    firstNonEmptyString(
      record.disposition,
      record.recommended_status,
      record.action,
      record.policy,
      record.integration_condition,
      record.issue,
    ) ?? "source_audited_record"
  );
}

function normalizeLocators(value: unknown): unknown[] {
  if (typeof value === "string") return [value];
  return asUnknownArray(value);
}

function firstCorpusId(locators: readonly unknown[]): string | null {
  for (const locator of locators) {
    if (typeof locator === "string") {
      const match = /^(C\d{2})/u.exec(locator);
      if (match?.[1]) return match[1];
    } else if (typeof locator === "object" && locator !== null) {
      const source = (locator as Record<string, unknown>).source;
      if (typeof source === "string" && /^C\d{2}$/u.test(source)) return source;
    }
  }
  return null;
}

function firstNonEmptyString(...values: unknown[]): string | undefined {
  return values.find((value): value is string => typeof value === "string" && value.length > 0);
}

function stringValues(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function asUnknownArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asRecordArray(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value)
    ? value.filter(
        (item): item is Record<string, unknown> => typeof item === "object" && item !== null,
      )
    : [];
}

function uniqueBy<T>(rows: readonly T[], identity: (row: T) => string): T[] {
  const seen = new Set<string>();
  return rows.filter((row) => {
    const key = identity(row);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function sha256Json(value: unknown): string {
  return createHash("sha256").update(canonicalJson(value)).digest("hex");
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (typeof value === "object" && value !== null) {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

async function installedCounts(db: Database, componentId: string): Promise<Record<string, number>> {
  const tables = [
    ["concepts", ontologyConcepts],
    ["senses", ontologySenses],
    ["surfaces", ontologySurfaces],
    ["relations", ontologyRelations],
  ] as const;
  const result: Record<string, number> = {};
  for (const [name, table] of tables) {
    const [row] = await db
      .select({ value: sql<number>`count(*)` })
      .from(table)
      .where(eq(table.componentId, componentId));
    result[name] = Number(row?.value ?? 0);
  }
  return result;
}

async function insertBatches<T>(
  rows: readonly T[],
  insert: (batch: T[]) => Promise<void>,
): Promise<void> {
  for (let offset = 0; offset < rows.length; offset += 200) {
    await insert(rows.slice(offset, offset + 200));
  }
}

function sourceHashMap(seed: LoadedSeedTerminology): Map<string, string> {
  const output = new Map<string, string>();
  for (const raw of seed.artifact.source_manifest) {
    const source = raw as Record<string, unknown>;
    const hash = typeof source.extracted_sha256 === "string" ? source.extracted_sha256 : undefined;
    if (!hash) continue;
    for (const key of ["original_filename", "extracted_analysis_filename"]) {
      const name = source[key];
      if (typeof name === "string") output.set(name, hash);
    }
  }
  return output;
}

function normalizeSeedPostures(values: readonly string[]): string[] {
  return [
    ...new Set(
      values.map((value) =>
        value === "phenomenological_report_or_description"
          ? "phenomenological_report"
          : value === "cultural_or_linguistic_usage"
            ? "cultural_or_linguistic"
            : value === "source_local_provisional"
              ? "indeterminate"
              : value,
      ),
    ),
  ];
}

function authorityRankForSeedTier(tier: string): string {
  if (tier.startsWith("D_")) return "source_local_provisional";
  if (tier.includes("formal")) return "hypothetical_model";
  return "phenomenological_descriptive";
}

function normalizeSurface(value: string): string {
  return value
    .normalize("NFKC")
    .replace(/[-‐‑‒–—]/gu, "-")
    .replace(/\s+/gu, " ")
    .trim()
    .toLocaleLowerCase("en-US");
}

function shortHash(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 16);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await installTerminology();
}
