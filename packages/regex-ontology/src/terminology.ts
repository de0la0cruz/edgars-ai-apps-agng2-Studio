import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { z } from "zod";

import {
  FIELD_MODULATION_OVERLAY_ID,
  FIELD_MODULATION_OVERLAY_SHA256,
  FIELD_MODULATION_OVERLAY_VERSION,
} from "./calibration.js";
import { ONTOLOGY_DATABASE_SHA256, loadOntologyDatabase } from "./loader.js";
import { REGEX_SCOPES, type RegexScope } from "./schema.js";

export const TERMINOLOGY_MANIFEST_FILENAME = "manifest.json";
export const SEED_TERMINOLOGY_FILENAME = "seed-corpus-terminology.v1.json";
export const SEED_TERMINOLOGY_COMPONENT_ID = "agng-seed-corpus-terminology-v1";
export const SEED_TERMINOLOGY_VERSION = "1.0.0";
export const SEED_TERMINOLOGY_SHA256 =
  "1f9e24984d81237bda1f3fc4832f74d25d1e92d3c8a5d0d24abb6fc05be69f34";
export const SEED_TERMINOLOGY_BYTES = 3_657_721;
export const CORPUS17_CORRECTION_FILENAME = "corpus17-critical-terminology.v1.json";
export const CORPUS17_CORRECTION_COMPONENT_ID = "agng-corpus17-critical-terminology-v1";
export const CORPUS17_CORRECTION_VERSION = "1.0.0";
export const CORPUS17_CORRECTION_SHA256 =
  "329a03ef0570656963ed15dadb2af3eaa49eea1b2c1127d1ccbd1dd7d0cef519";
export const CORPUS17_CORRECTION_BYTES = 193_983;
export const AUDITED_CORPUS_SOURCE_COUNT = 18;
export const AUDITED_CORPUS_CONTRACT_ID = "audited-corpus18-v1";
export const AUDITED_CORPUS_BOUNDARY_PROFILE = "audited_corpus18_v1";
export const AUDITED_CORPUS_BINDING_SCHEMA_VERSION = "agng-corpus18-binding-v1";
export const SOURCE_BOUNDARY_EXTENSION_ID = "agng-notgod-v5-c18-source-boundary-extension-v1";
export const SOURCE_BOUNDARY_EXTENSION_VERSION = "1.0.0";
export const SOURCE_BOUNDARY_EXTENSION_FILENAME = "notgod-v5-c18-extension.v1.json";
export const SOURCE_BOUNDARY_EXTENSION_SHA256 =
  "6b3dd12ffff4d70edcc6b46e04b27a4b9950493e22d6b96782bb16a0908d0efd";
export const SOURCE_BOUNDARY_EXTENSION_BYTES = 1_631;

export const CORPUS17_SUPPORTING_ARTIFACTS = Object.freeze([
  {
    key: "rhizomic_crosslinks",
    filename: "supporting/corpus17_rhizomic_crosslinks.json",
    sha256: "40e72ee744d240adca3cc325547100c6eb40f288d5f83f7051394b1bb7933f4f",
    bytes: 94_895,
  },
  {
    key: "explicit_relation_graph",
    filename: "supporting/corpus17_explicit_relation_graph.json",
    sha256: "4557ef651800ce44e0187d50a515d5af31b8990450a080785a86ac61f169c4eb",
    bytes: 254_004,
  },
  {
    key: "document_overlap",
    filename: "supporting/corpus17_document_overlap.json",
    sha256: "71afb7752ca6bb746d88165ad5b419a1204819b219038f16c3f1af0d1bda5743",
    bytes: 2_612,
  },
] as const);

export const terminologyComponentKindSchema = z.enum(["seed_terminology", "critical_correction"]);

const checksumSchema = z.string().regex(/^[a-f0-9]{64}$/u);
const nonEmptyString = z.string().trim().min(1);

const terminologyManifestEntrySchema = z
  .object({
    component_id: nonEmptyString,
    component_version: nonEmptyString,
    component_kind: terminologyComponentKindSchema,
    filename: nonEmptyString,
    sha256: checksumSchema,
    bytes: z.number().int().positive(),
    composition_order: z.number().int().positive(),
    default_enabled: z.boolean(),
    depends_on: z.array(nonEmptyString).min(1),
    supporting_artifacts: z
      .array(
        z
          .object({
            key: nonEmptyString,
            filename: nonEmptyString,
            sha256: checksumSchema,
            bytes: z.number().int().positive(),
          })
          .strict(),
      )
      .optional(),
  })
  .strict();

export const terminologyManifestSchema = z
  .object({
    schema_version: z.literal("agng-terminology-manifest-v1"),
    base_database_sha256: z.literal(ONTOLOGY_DATABASE_SHA256),
    provenance_note: z.string().trim().min(40),
    components: z.array(terminologyManifestEntrySchema).min(1),
  })
  .strict()
  .superRefine((manifest, context) => {
    const identities = manifest.components.map(
      (component) => `${component.component_id}:${component.component_version}`,
    );
    if (new Set(identities).size !== identities.length) {
      context.addIssue({
        code: "custom",
        path: ["components"],
        message: "Terminology component identities must be unique.",
      });
    }
    const orders = manifest.components.map((component) => component.composition_order);
    if (new Set(orders).size !== orders.length) {
      context.addIssue({
        code: "custom",
        path: ["components"],
        message: "Terminology composition orders must be unique.",
      });
    }
    const seed = manifest.components.find(
      (component) => component.component_id === SEED_TERMINOLOGY_COMPONENT_ID,
    );
    if (
      !seed ||
      seed.component_kind !== "seed_terminology" ||
      seed.component_version !== SEED_TERMINOLOGY_VERSION ||
      seed.filename !== SEED_TERMINOLOGY_FILENAME ||
      seed.sha256 !== SEED_TERMINOLOGY_SHA256 ||
      seed.bytes !== SEED_TERMINOLOGY_BYTES ||
      !seed.default_enabled
    ) {
      context.addIssue({
        code: "custom",
        path: ["components"],
        message: "The exact audited seed terminology component is required and enabled.",
      });
    }
    const fieldDependency = `overlay:${FIELD_MODULATION_OVERLAY_ID}:${FIELD_MODULATION_OVERLAY_VERSION}:${FIELD_MODULATION_OVERLAY_SHA256}`;
    if (seed && !seed.depends_on.includes(fieldDependency)) {
      context.addIssue({
        code: "custom",
        path: ["components"],
        message: "The seed terminology component must depend on the installed field overlay.",
      });
    }
    const correction = manifest.components.find(
      (component) => component.component_id === CORPUS17_CORRECTION_COMPONENT_ID,
    );
    if (
      !correction ||
      correction.component_kind !== "critical_correction" ||
      correction.component_version !== CORPUS17_CORRECTION_VERSION ||
      correction.filename !== CORPUS17_CORRECTION_FILENAME ||
      correction.sha256 !== CORPUS17_CORRECTION_SHA256 ||
      correction.bytes !== CORPUS17_CORRECTION_BYTES ||
      !correction.default_enabled
    ) {
      context.addIssue({
        code: "custom",
        path: ["components"],
        message: "The exact Corpus-17 critical-correction component is required and enabled.",
      });
    }
    const seedDependency = `component:${SEED_TERMINOLOGY_COMPONENT_ID}:${SEED_TERMINOLOGY_VERSION}:${SEED_TERMINOLOGY_SHA256}`;
    if (correction && !correction.depends_on.includes(seedDependency)) {
      context.addIssue({
        code: "custom",
        path: ["components"],
        message: "The Corpus-17 correction must depend on the exact installed seed terminology.",
      });
    }
    if (correction && !correction.depends_on.includes(fieldDependency)) {
      context.addIssue({
        code: "custom",
        path: ["components"],
        message: "The Corpus-17 correction must depend on the installed field overlay.",
      });
    }
    const baseDependency = `base:${ONTOLOGY_DATABASE_SHA256}`;
    if (
      (seed && !seed.depends_on.includes(baseDependency)) ||
      (correction && !correction.depends_on.includes(baseDependency))
    ) {
      context.addIssue({
        code: "custom",
        path: ["components"],
        message: "Every terminology component must depend on the immutable base identity.",
      });
    }
    if (
      correction &&
      JSON.stringify(correction.supporting_artifacts ?? []) !==
        JSON.stringify(CORPUS17_SUPPORTING_ARTIFACTS)
    ) {
      context.addIssue({
        code: "custom",
        path: ["components"],
        message: "The Corpus-17 supporting artifact identities do not match the audit package.",
      });
    }
  });

const seedMatchPolicySchema = z
  .object({
    mode: z.enum([
      "context_required",
      "exact_phrase",
      "exact_source_local",
      "high_specificity_phrase",
    ]),
    ranking: z.enum(["low", "low_without_anchor", "normal", "source_local"]),
    requires_system_anchor: z.boolean(),
  })
  .strict();

const seedSenseSchema = z
  .object({
    definition: nonEmptyString,
    source: nonEmptyString,
    line: z.number().int().positive(),
    section: z.string(),
    authority: nonEmptyString,
    source_authority_tier: nonEmptyString,
  })
  .strict();

export const seedAuthoritativeTermSchema = z
  .object({
    id: nonEmptyString,
    canonical_term: nonEmptyString,
    normalized: nonEmptyString,
    surface_variants: z.array(nonEmptyString).min(1),
    canonicality: nonEmptyString,
    promotion_disposition: nonEmptyString,
    concept_role_candidates: z.array(nonEmptyString),
    base_category_candidates: z.array(nonEmptyString).min(1),
    seed_species: z.array(nonEmptyString),
    domain_facets: z.array(nonEmptyString),
    origin_scope: nonEmptyString,
    default_source_postures: z.array(nonEmptyString),
    match_policy: seedMatchPolicySchema,
    existing_base_coverage: z.array(nonEmptyString),
    seed_document_count: z.number().int().positive(),
    senses: z.array(seedSenseSchema).min(1),
    provenance: z
      .array(z.object({ source: nonEmptyString, line: z.number().int().positive() }).strict())
      .min(1),
    sense_policy: nonEmptyString,
    surface_equivalence_key: nonEmptyString,
    surface_equivalence_group_size: z.number().int().positive(),
    suggested_surface_representative: nonEmptyString,
  })
  .strict();

const seedCountsSchema = z
  .object({
    source_documents: z.literal(9),
    authoritative_unique_terms: z.literal(1131),
    authoritative_exact_normalized_terms: z.literal(1131),
    deterministic_surface_equivalence_groups: z.literal(1129),
    authoritative_new_exact_surfaces_vs_base: z.literal(890),
    source_named_surfaces: z.literal(2215),
    source_named_new_exact_surfaces_vs_base: z.literal(1933),
    canonicality_breakdown: z.record(nonEmptyString, z.number().int().nonnegative()),
    match_policy_breakdown: z.record(nonEmptyString, z.number().int().nonnegative()),
    promotion_disposition_breakdown: z.record(nonEmptyString, z.number().int().nonnegative()),
  })
  .strict();

export const seedTerminologySchema = z
  .object({
    schema_version: z.literal(SEED_TERMINOLOGY_VERSION),
    overlay_id: z.literal(SEED_TERMINOLOGY_COMPONENT_ID),
    title: nonEmptyString,
    generated_from: nonEmptyString,
    integration_mode: z.literal("additive_non_destructive_terminology_only"),
    base_contract: z
      .object({
        canonical_system_name: z.literal("• AntiGod_:_NotGod •"),
        canonical_acronym: z.literal("AG:NG"),
        base_categories_unchanged: z.array(nonEmptyString).length(14),
        base_term_count: z.literal(1996),
        base_artifact_sha256: z.literal(ONTOLOGY_DATABASE_SHA256),
        required_behavior: nonEmptyString,
      })
      .strict(),
    source_manifest: z.array(z.object({}).passthrough()).length(9),
    methodological_center: z.object({}).passthrough(),
    formal_event_architecture: z.object({}).passthrough(),
    factual_authority_ladder: z.object({}).passthrough(),
    correction_ledger: z.array(z.object({}).passthrough()),
    relation_and_alias_corrections: z.object({}).passthrough(),
    relation_graph: z.array(
      z
        .object({ source: nonEmptyString, relation: nonEmptyString, target: nonEmptyString })
        .strict(),
    ),
    referent_and_posture_schema: z.object({}).passthrough(),
    seed_species_facets: z.array(z.unknown()),
    ecological_role_facets: z.object({}).passthrough(),
    concept_role_vocabulary: z.array(nonEmptyString).length(32),
    domain_facet_vocabulary: z.array(nonEmptyString).min(1),
    term_status_vocabulary: z.array(nonEmptyString).min(1),
    promotion_disposition_vocabulary: z.array(nonEmptyString).min(1),
    authoritative_terms: z.array(seedAuthoritativeTermSchema).length(1131),
    source_named_surfaces: z.array(z.object({}).passthrough()).length(2215),
    retrieval_expansion: z.object({}).passthrough(),
    counts: seedCountsSchema,
    quality_notes: z.array(nonEmptyString),
  })
  .strict()
  .superRefine((overlay, context) => {
    const ids = overlay.authoritative_terms.map((term) => term.id);
    if (new Set(ids).size !== ids.length) {
      context.addIssue({
        code: "custom",
        path: ["authoritative_terms"],
        message: "Seed term IDs must be unique.",
      });
    }
    const normalized = overlay.authoritative_terms.map((term) => term.normalized);
    if (new Set(normalized).size !== overlay.counts.authoritative_exact_normalized_terms) {
      context.addIssue({
        code: "custom",
        path: ["authoritative_terms"],
        message: "Seed normalized-term count does not match its contract.",
      });
    }
    const groups = new Set(overlay.authoritative_terms.map((term) => term.surface_equivalence_key));
    if (groups.size !== overlay.counts.deterministic_surface_equivalence_groups) {
      context.addIssue({
        code: "custom",
        path: ["authoritative_terms"],
        message: "Seed surface-equivalence count does not match its contract.",
      });
    }
  });

const correctionRecordSchema = z.object({}).passthrough();
const correctionRecordArraySchema = z.array(correctionRecordSchema);

export const corpus17CorrectionSchema = z
  .object({
    schema_version: z.literal(CORPUS17_CORRECTION_VERSION),
    audit_id: z.literal("agng_corpus17_critical_correction_delta_v1"),
    title: nonEmptyString,
    integration_status: nonEmptyString,
    integration_mode: nonEmptyString,
    application_mutated: z.literal(false),
    corpus_contract: z
      .object({
        source_identities: z.literal(17),
        seed_sources: z.literal(9),
        later_sources: z.literal(8),
        word_count_all_identities: z.literal(842164),
        word_count_unique_text: z.literal(816409),
        word_definition: nonEmptyString,
        canonical_line_convention: nonEmptyString,
        duplicate_content_groups: z.tuple([z.tuple([z.literal("C12"), z.literal("C13")])]),
        reading_chunks: z.literal(81),
        chunk_words: z.literal(842164),
        all_sources_reassemble_byte_exactly: z.literal(true),
        sources: z.array(correctionRecordSchema).length(17),
      })
      .passthrough(),
    library_contract: correctionRecordSchema,
    verdict: correctionRecordSchema,
    identity_repairs: correctionRecordArraySchema.length(3),
    blocked_alias_edges: correctionRecordArraySchema.length(17),
    schema_repairs: correctionRecordArraySchema.length(8),
    role_and_category_repairs: correctionRecordArraySchema.length(4),
    essential_term_updates: z
      .object({
        tranche_a: correctionRecordArraySchema.length(13),
        tranche_b: correctionRecordArraySchema.length(69),
        tranche_c: correctionRecordArraySchema.length(22),
        essential_contextual_relation_nodes: correctionRecordArraySchema.length(2),
        formal_minimal_event_components_to_normal_rank: z.array(nonEmptyString).length(13),
      })
      .strict(),
    developmental_sense_ledger: z
      .object({
        discipline_and_governance_name_history: correctionRecordArraySchema.length(5),
        tranche_a_curated_findings: correctionRecordArraySchema.length(22),
        tranche_b_reconciliations: correctionRecordArraySchema.length(6),
        tranche_c_conflicts: correctionRecordArraySchema.length(9),
      })
      .strict(),
    relation_updates: z
      .object({
        edge_semantics_vocabulary: z.array(nonEmptyString).length(12),
        architectonic_axes: correctionRecordArraySchema.length(6),
        c08_ecological_axes: correctionRecordArraySchema.length(10),
        c08_failure_pathways: correctionRecordArraySchema.length(5),
        tranche_b: correctionRecordArraySchema.length(14),
        tranche_c: correctionRecordArraySchema.length(33),
        noncollapse_additions: correctionRecordArraySchema.length(12),
        tranche_c_noncollapse_rules: correctionRecordArraySchema.length(27),
      })
      .strict(),
    recursion_architectures: correctionRecordArraySchema.length(7),
    rhizomic_evidence: correctionRecordSchema,
    explicit_arrow_evidence: correctionRecordSchema,
    document_overlap: correctionRecordSchema,
    posture_referent_voice_requirements: correctionRecordSchema,
    recall_only_and_constrained: z
      .object({
        tranche_b_technical_recall: correctionRecordArraySchema.length(8),
        tranche_c_deprecated_or_constrained: correctionRecordArraySchema.length(5),
        generic_candidate_rule: nonEmptyString,
      })
      .strict(),
    supporting_artifacts: correctionRecordSchema,
    integration_guardrails: z.array(nonEmptyString).length(8),
  })
  .strict()
  .superRefine((correction, context) => {
    const genericRepair = correction.schema_repairs.find(
      (repair) => repair.issue === "unanchored_generic_single_word_high_specificity",
    );
    if (
      genericRepair?.count !== 86 ||
      !Array.isArray(genericRepair.affected_records) ||
      genericRepair.affected_records.length !== 86
    ) {
      context.addIssue({
        code: "custom",
        path: ["schema_repairs"],
        message: "The exact 86-record single-token risk repair is required.",
      });
    }
    const categoryRepair = correction.schema_repairs.find(
      (repair) => repair.issue === "category_continuity_mismatch",
    );
    if (
      categoryRepair?.count !== 41 ||
      !Array.isArray(categoryRepair.affected_records) ||
      categoryRepair.affected_records.length !== 41
    ) {
      context.addIssue({
        code: "custom",
        path: ["schema_repairs"],
        message: "The exact 41-record category-union repair is required.",
      });
    }
  });

export type TerminologyManifest = z.infer<typeof terminologyManifestSchema>;
export type TerminologyManifestEntry = z.infer<typeof terminologyManifestEntrySchema>;
export type SeedTerminology = z.infer<typeof seedTerminologySchema>;
export type SeedAuthoritativeTerm = z.infer<typeof seedAuthoritativeTermSchema>;
export type Corpus17Correction = z.infer<typeof corpus17CorrectionSchema>;

export interface OntologyComponentIdentity {
  id: string;
  version: string;
  kind: z.infer<typeof terminologyComponentKindSchema>;
  checksum: string;
  bytes: number;
  compositionOrder: number;
}

export interface LoadedSeedTerminology {
  kind: "seed_terminology";
  entry: TerminologyManifestEntry;
  artifact: SeedTerminology;
  checksum: string;
  bytes: number;
  path: string;
}

export interface LoadedCorrectionSupportingArtifact {
  key: (typeof CORPUS17_SUPPORTING_ARTIFACTS)[number]["key"];
  path: string;
  checksum: string;
  bytes: number;
  artifact: Record<string, unknown>;
}

export interface LoadedCorpus17Correction {
  kind: "critical_correction";
  entry: TerminologyManifestEntry;
  artifact: Corpus17Correction;
  supporting: readonly LoadedCorrectionSupportingArtifact[];
  checksum: string;
  bytes: number;
  path: string;
}

export const corpus17SourceIdentitySchema = z.object({
  corpus_id: z.string().regex(/^C(?:0[1-9]|1[0-8])$/u),
  phase: z.enum(["seed", "later"]),
  filename: z.string().min(1),
  source_format: z.enum(["txt", "docx"]),
  word_count: z.number().int().positive(),
  unicode_logical_line_count: z.number().int().positive(),
  source_sha256: z.string().regex(/^[a-f0-9]{64}$/u),
  analysis_sha256: z.string().regex(/^[a-f0-9]{64}$/u),
});
export type Corpus17SourceIdentity = z.infer<typeof corpus17SourceIdentitySchema>;
export type AuditedCorpusSourceIdentity = Corpus17SourceIdentity;

const sourceBoundaryManifestSchema = z
  .object({
    schema_version: z.literal("agng-source-boundary-extension-manifest-v1"),
    extensions: z
      .array(
        z
          .object({
            extension_id: z.literal(SOURCE_BOUNDARY_EXTENSION_ID),
            version: z.literal(SOURCE_BOUNDARY_EXTENSION_VERSION),
            base_contract_id: z.literal("audited-corpus17-v1"),
            extended_contract_id: z.literal(AUDITED_CORPUS_CONTRACT_ID),
            filename: z.literal(SOURCE_BOUNDARY_EXTENSION_FILENAME),
            sha256: z.literal(SOURCE_BOUNDARY_EXTENSION_SHA256),
            bytes: z.literal(SOURCE_BOUNDARY_EXTENSION_BYTES),
            default_enabled: z.literal(true),
          })
          .strict(),
      )
      .length(1),
  })
  .strict();

const sourceBoundaryExtensionSchema = z
  .object({
    schema_version: z.literal("agng-source-boundary-extension-v1"),
    extension_id: z.literal(SOURCE_BOUNDARY_EXTENSION_ID),
    version: z.literal(SOURCE_BOUNDARY_EXTENSION_VERSION),
    title: nonEmptyString,
    authorization: z
      .object({
        basis: z.literal("owner_direct_instruction"),
        authorized_on: z.literal("2026-07-16"),
        instruction: nonEmptyString,
      })
      .strict(),
    base_contract: z
      .object({
        contract_id: z.literal("audited-corpus17-v1"),
        source_count: z.literal(17),
        critical_correction_id: z.literal(CORPUS17_CORRECTION_COMPONENT_ID),
        critical_correction_version: z.literal(CORPUS17_CORRECTION_VERSION),
        critical_correction_sha256: z.literal(CORPUS17_CORRECTION_SHA256),
        preserve_immutable: z.literal(true),
      })
      .strict(),
    extended_contract: z
      .object({
        contract_id: z.literal(AUDITED_CORPUS_CONTRACT_ID),
        source_count: z.literal(AUDITED_CORPUS_SOURCE_COUNT),
        composition: z.literal("append_C18_without_renumbering_or_replacing_C01_C17"),
      })
      .strict(),
    analysis_contract: z
      .object({
        parser: z.literal("agng-document-processing"),
        extraction: z.literal("mammoth_extract_raw_text_nfc_nonempty_logical_blocks"),
        block_count: z.literal(1014),
        extracted_characters: z.literal(459081),
        analysis_characters: z.literal(460094),
        warnings: z.literal(0),
      })
      .strict(),
    sources: z.array(corpus17SourceIdentitySchema).length(1),
  })
  .strict()
  .superRefine((extension, context) => {
    const source = extension.sources[0];
    if (
      !source ||
      source.corpus_id !== "C18" ||
      source.filename !== "NotGod v5.docx" ||
      source.source_sha256 !== "9c012801d5717227c639c310f822bb494a946be68a05d779813a3dfa414c0618" ||
      source.analysis_sha256 !== "7aee688de3f15fe4dbb9a29df41c31576c19a952f4199a411f61652ff12db4a9"
    ) {
      context.addIssue({
        code: "custom",
        path: ["sources", 0],
        message: "The exact owner-authorized NotGod v5 C18 identity is required.",
      });
    }
  });

export interface LoadedSourceBoundaryExtension {
  extension: z.infer<typeof sourceBoundaryExtensionSchema>;
  checksum: string;
  bytes: number;
  path: string;
}

export type LoadedTerminologyComponent = LoadedSeedTerminology | LoadedCorpus17Correction;

export interface TerminologyLexicalTerm {
  stableId: string;
  canonicalTerm: string;
  surfaces: readonly string[];
  categories: readonly string[];
  roles: readonly string[];
  ranking: "low" | "low_without_anchor" | "normal" | "source_local";
  requiresAnchor: boolean;
  scopes: readonly RegexScope[];
  origin: "seed_terminology" | "critical_correction";
  component: OntologyComponentIdentity;
  rationale: string;
  mergeIntoBase: boolean;
  replaceBlockedAliasSurface: boolean;
}

export interface FieldModulationIdentityCandidate {
  canonicalTerm: string;
  jsonPointer?: string;
  stableConceptId?: string;
}

export interface FieldModulationOverlayDescriptor {
  overlayId?: string;
  overlayVersion?: string;
  checksum?: string;
  candidates?: readonly FieldModulationIdentityCandidate[];
}

export interface FieldModulationIdentityResolution {
  stableConceptId: string;
  strategy: "existing_stable_id" | "checksum_json_pointer" | "correction_layer";
}

/** Resolves the correction's field center before any ontology or database writes occur. */
export function resolveFieldModulationIdentity(
  overlay: FieldModulationOverlayDescriptor | undefined,
): FieldModulationIdentityResolution {
  if (!overlay) throw new Error("The field-modulation dependency is absent.");
  if (
    overlay.overlayId !== FIELD_MODULATION_OVERLAY_ID ||
    overlay.overlayVersion !== FIELD_MODULATION_OVERLAY_VERSION ||
    overlay.checksum !== FIELD_MODULATION_OVERLAY_SHA256
  ) {
    throw new Error("The field-modulation dependency is unidentifiable or checksum-mismatched.");
  }
  const candidates = (overlay.candidates ?? []).filter(
    (candidate) => normalizeTerminologySurface(candidate.canonicalTerm) === "field modulation",
  );
  if (candidates.length > 1) {
    throw new Error("The field-modulation dependency is semantically ambiguous.");
  }
  const candidate = candidates[0];
  if (!candidate) {
    return {
      stableConceptId: correctionStableId("field modulation"),
      strategy: "correction_layer",
    };
  }
  if (candidate.stableConceptId) {
    return { stableConceptId: candidate.stableConceptId, strategy: "existing_stable_id" };
  }
  if (!candidate.jsonPointer?.match(/^\/terms\/\d+$/u)) {
    throw new Error("The field-modulation concept lacks a stable ID and stable JSON pointer.");
  }
  return {
    stableConceptId: `${overlay.checksum}#${candidate.jsonPointer}`,
    strategy: "checksum_json_pointer",
  };
}

const LOADED_COMPONENT_CACHE = new Map<string, LoadedTerminologyComponent>();

export function findTerminologyDirectory(baseDatabasePath: string): string {
  return join(dirname(baseDatabasePath), "terminology");
}

export function loadTerminologyManifest(directory: string): TerminologyManifest {
  const path = join(directory, TERMINOLOGY_MANIFEST_FILENAME);
  if (!existsSync(path)) throw new Error(`Terminology manifest not found: ${path}.`);
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
  return terminologyManifestSchema.parse(parsed);
}

export function loadDefaultTerminologyComponents(
  baseDatabasePath: string,
): LoadedTerminologyComponent[] {
  const directory = findTerminologyDirectory(baseDatabasePath);
  const manifest = loadTerminologyManifest(directory);
  return manifest.components
    .filter((entry) => entry.default_enabled)
    .sort((left, right) => left.composition_order - right.composition_order)
    .map((entry) => loadTerminologyComponent(directory, entry));
}

export function loadTerminologyComponent(
  directory: string,
  entry: TerminologyManifestEntry,
): LoadedTerminologyComponent {
  const path = join(directory, entry.filename);
  const cacheKey = `${path}:${entry.sha256}`;
  const cached = LOADED_COMPONENT_CACHE.get(cacheKey);
  if (cached) return cached;
  const bytes = readFileSync(path);
  const checksum = createHash("sha256").update(bytes).digest("hex");
  if (checksum !== entry.sha256 || bytes.byteLength !== entry.bytes) {
    throw new Error(
      `Terminology component integrity mismatch for ${entry.filename}: expected ${entry.sha256}/${entry.bytes}, received ${checksum}/${bytes.byteLength}.`,
    );
  }
  const parsed: unknown = JSON.parse(bytes.toString("utf8"));
  const loaded =
    entry.component_kind === "seed_terminology"
      ? loadSeedTerminology(entry, parsed, path, checksum, bytes.byteLength)
      : loadCorpus17Correction(entry, parsed, directory, path, checksum, bytes.byteLength);
  LOADED_COMPONENT_CACHE.set(cacheKey, loaded);
  return loaded;
}

function loadSeedTerminology(
  entry: TerminologyManifestEntry,
  parsed: unknown,
  path: string,
  checksum: string,
  bytes: number,
): LoadedSeedTerminology {
  const artifact = seedTerminologySchema.parse(parsed);
  if (
    artifact.overlay_id !== entry.component_id ||
    artifact.schema_version !== entry.component_version
  ) {
    throw new Error(`Terminology manifest metadata mismatch for ${entry.filename}.`);
  }
  return { kind: "seed_terminology", entry, artifact, checksum, bytes, path };
}

function loadCorpus17Correction(
  entry: TerminologyManifestEntry,
  parsed: unknown,
  directory: string,
  path: string,
  checksum: string,
  bytes: number,
): LoadedCorpus17Correction {
  if (entry.component_id !== CORPUS17_CORRECTION_COMPONENT_ID) {
    throw new Error(`Unexpected critical-correction identity: ${entry.component_id}.`);
  }
  const artifact = corpus17CorrectionSchema.parse(parsed);
  const supporting = CORPUS17_SUPPORTING_ARTIFACTS.map((identity) => {
    const artifactPath = join(directory, identity.filename);
    const artifactBytes = readFileSync(artifactPath);
    const artifactChecksum = createHash("sha256").update(artifactBytes).digest("hex");
    if (artifactChecksum !== identity.sha256 || artifactBytes.byteLength !== identity.bytes) {
      throw new Error(`Corpus-17 supporting artifact integrity mismatch for ${identity.filename}.`);
    }
    const supportingArtifact = JSON.parse(artifactBytes.toString("utf8")) as Record<
      string,
      unknown
    >;
    validateSupportingArtifact(identity.key, supportingArtifact);
    return {
      key: identity.key,
      path: artifactPath,
      checksum: artifactChecksum,
      bytes: artifactBytes.byteLength,
      artifact: supportingArtifact,
    } satisfies LoadedCorrectionSupportingArtifact;
  });
  return {
    kind: "critical_correction",
    entry,
    artifact,
    supporting: Object.freeze(supporting),
    checksum,
    bytes,
    path,
  };
}

function validateSupportingArtifact(
  key: LoadedCorrectionSupportingArtifact["key"],
  artifact: Record<string, unknown>,
): void {
  const counts = artifact.counts as Record<string, unknown> | undefined;
  if (
    key === "rhizomic_crosslinks" &&
    (!Array.isArray(artifact.records) ||
      artifact.records.length !== 143 ||
      counts?.parsed_relations !== 163 ||
      counts?.unparsed_clauses !== 17 ||
      counts?.hyperedges !== 128)
  ) {
    throw new Error("Corpus-17 rhizomic evidence counts do not match the audit contract.");
  }
  if (
    key === "explicit_relation_graph" &&
    (!Array.isArray(artifact.chains) ||
      artifact.chains.length !== 166 ||
      !Array.isArray(artifact.edges) ||
      artifact.edges.length !== 348)
  ) {
    throw new Error("Corpus-17 arrow evidence counts do not match the audit contract.");
  }
  if (
    key === "document_overlap" &&
    (!Array.isArray(artifact.exact_duplicate_pairs) || artifact.exact_duplicate_pairs.length !== 1)
  ) {
    throw new Error("Corpus-17 content-equivalence evidence does not match the audit contract.");
  }
}

export function terminologyComponentIdentity(
  component: LoadedTerminologyComponent,
): OntologyComponentIdentity {
  return {
    id: component.entry.component_id,
    version: component.entry.component_version,
    kind: component.entry.component_kind,
    checksum: component.checksum,
    bytes: component.bytes,
    compositionOrder: component.entry.composition_order,
  };
}

/** Exact audited C01-C17 source contract carried by the immutable correction layer. */
export function corpus17SourceContract(
  correction = loadDefaultTerminologyComponents(loadOntologyDatabase().path).find(
    (component): component is LoadedCorpus17Correction => component.kind === "critical_correction",
  ),
): readonly Corpus17SourceIdentity[] {
  if (!correction) throw new Error("The Corpus-17 critical-correction component is unavailable.");
  const sources = corpus17SourceIdentitySchema
    .array()
    .length(17)
    .parse(correction.artifact.corpus_contract.sources);
  const expected = Array.from(
    { length: 17 },
    (_, index) => `C${String(index + 1).padStart(2, "0")}`,
  );
  if (sources.some((source, index) => source.corpus_id !== expected[index])) {
    throw new Error("The Corpus-17 source contract is not ordered C01 through C17.");
  }
  return Object.freeze(sources.map((source) => Object.freeze(source)));
}

let cachedSourceBoundaryExtension: LoadedSourceBoundaryExtension | undefined;

export function loadSourceBoundaryExtension(
  directory = join(dirname(loadOntologyDatabase().path), "source-boundary"),
): LoadedSourceBoundaryExtension {
  const manifest = sourceBoundaryManifestSchema.parse(
    JSON.parse(readFileSync(join(directory, "manifest.json"), "utf8")) as unknown,
  );
  const entry = manifest.extensions[0]!;
  const path = join(directory, entry.filename);
  if (cachedSourceBoundaryExtension?.path === path) return cachedSourceBoundaryExtension;
  const bytes = readFileSync(path);
  const checksum = createHash("sha256").update(bytes).digest("hex");
  if (checksum !== entry.sha256 || bytes.byteLength !== entry.bytes) {
    throw new Error(
      `Source-boundary extension integrity mismatch: expected ${entry.sha256}/${entry.bytes}, received ${checksum}/${bytes.byteLength}.`,
    );
  }
  const extension = sourceBoundaryExtensionSchema.parse(
    JSON.parse(bytes.toString("utf8")) as unknown,
  );
  cachedSourceBoundaryExtension = Object.freeze({
    extension,
    checksum,
    bytes: bytes.byteLength,
    path,
  });
  return cachedSourceBoundaryExtension;
}

/**
 * Current owner-authorized source boundary. The immutable Corpus-17 correction
 * remains byte-identical; its C01-C17 ledger is composed with the separately
 * checksummed NotGod v5 extension as C18.
 */
export function auditedCorpusSourceContract(): readonly AuditedCorpusSourceIdentity[] {
  const base = corpus17SourceContract();
  const extension = loadSourceBoundaryExtension();
  const sources = [...base, ...extension.extension.sources];
  const expected = Array.from(
    { length: AUDITED_CORPUS_SOURCE_COUNT },
    (_, index) => `C${String(index + 1).padStart(2, "0")}`,
  );
  if (
    sources.length !== AUDITED_CORPUS_SOURCE_COUNT ||
    sources.some((source, index) => source.corpus_id !== expected[index])
  ) {
    throw new Error("The extended audited source contract is not ordered C01 through C18.");
  }
  return Object.freeze(sources.map((source) => Object.freeze(source)));
}

export function terminologyLexicalTerms(
  components: readonly LoadedTerminologyComponent[],
): TerminologyLexicalTerm[] {
  const correction = components.find(
    (component): component is LoadedCorpus17Correction => component.kind === "critical_correction",
  );
  return components.flatMap((component) =>
    component.kind === "seed_terminology"
      ? seedLexicalTerms(component, correction)
      : correctionLexicalTerms(component),
  );
}

function seedLexicalTerms(
  component: LoadedSeedTerminology,
  correction?: LoadedCorpus17Correction,
): TerminologyLexicalTerm[] {
  const seedIdentity = terminologyComponentIdentity(component);
  const correctionIdentity = correction ? terminologyComponentIdentity(correction) : undefined;
  const riskIds = correction
    ? correctionAffectedIds(correction, "unanchored_generic_single_word_high_specificity")
    : new Set<string>();
  const categoryUnions = correction
    ? correctionCategoryUnions(correction)
    : new Map<string, string[]>();
  return component.artifact.authoritative_terms
    .filter(
      (term) =>
        term.promotion_disposition !== "retain_as_guardrail_or_source_attributed_example_only",
    )
    .map((term) => {
      const identityStableId = correctedSeedStableId(term);
      const categories = [
        ...new Set([
          ...term.base_category_candidates,
          ...(categoryUnions.get(term.id) ?? []),
          ...roleRepairCategories(correction, term.canonical_term),
        ]),
      ];
      const roles = applyRoleRepairs(correction, term.canonical_term, term.concept_role_candidates);
      const identityRepaired = identityStableId !== term.id;
      const roleRepaired = !sameStringSet(roles, term.concept_role_candidates);
      const categoryRepaired = !sameStringSet(categories, term.base_category_candidates);
      const riskRepaired = riskIds.has(term.id);
      const malformedRepaired = term.normalized.startsWith(
        "🧧differential topologicratics (post-phd research syllabus",
      );
      const corrected =
        correction !== undefined &&
        (identityRepaired || roleRepaired || categoryRepaired || riskRepaired || malformedRepaired);
      const stableId =
        corrected && identityStableId === term.id
          ? correctionStableId(`seed:${term.id}`)
          : identityStableId;
      return {
        stableId,
        canonicalTerm: term.canonical_term,
        surfaces: Object.freeze([...new Set(term.surface_variants)]),
        categories: Object.freeze(categories),
        roles: Object.freeze(roles),
        ranking: riskRepaired ? "low_without_anchor" : term.match_policy.ranking,
        requiresAnchor:
          riskRepaired ||
          term.match_policy.requires_system_anchor ||
          term.match_policy.mode === "context_required",
        scopes: Object.freeze(
          riskRepaired ? ["comprehensive_named_phrases_alternation"] : scopesForSeedTerm(term),
        ),
        origin: corrected ? ("critical_correction" as const) : ("seed_terminology" as const),
        component: corrected ? (correctionIdentity ?? seedIdentity) : seedIdentity,
        rationale: corrected
          ? `Corpus-17 correction of ${term.id}; ${term.canonicality}; ${term.promotion_disposition}`
          : `${term.canonicality}; ${term.promotion_disposition}`,
        mergeIntoBase:
          corrected ||
          term.promotion_disposition === "merge_seed_senses_without_duplicating_base_term" ||
          term.existing_base_coverage.length > 0,
        replaceBlockedAliasSurface: false,
      } satisfies TerminologyLexicalTerm;
    });
}

function correctionLexicalTerms(correction: LoadedCorpus17Correction): TerminologyLexicalTerm[] {
  const identity = terminologyComponentIdentity(correction);
  const fieldModulationIdentity = resolveFieldModulationIdentity({
    overlayId: FIELD_MODULATION_OVERLAY_ID,
    overlayVersion: FIELD_MODULATION_OVERLAY_VERSION,
    checksum: FIELD_MODULATION_OVERLAY_SHA256,
    candidates: [{ canonicalTerm: "field modulation", jsonPointer: "/terms/0" }],
  });
  const candidates: Array<Record<string, unknown> & { term: string }> = [];
  for (const repair of correction.artifact.identity_repairs) {
    const surfaces = stringArray(repair.surfaces);
    const action = String(repair.action);
    if (action.startsWith("merge_") && surfaces[0]) {
      const stableId = correctionStableId(surfaces[0]);
      for (const term of surfaces) {
        candidates.push({
          term,
          stable_id: stableId,
          disposition: action,
          roles: ["source_defined_extension"],
          categories: inferIdentityCategories(term),
        });
      }
    } else if (action.startsWith("split_")) {
      candidates.push(
        {
          term: "Protected Element",
          stable_id: correctionStableId("Protected Element:object"),
          disposition: "source_defined_protected_object",
          roles: ["protected_unit"],
          categories: ["ethics_good_conscience_and_conduct"],
        },
        {
          term: "Protective Element",
          stable_id: correctionStableId("Protective Element:role"),
          disposition: "source_defined_stabilizing_role",
          roles: ["protective_role"],
          categories: ["hygiene_and_operational_protocol"],
        },
        {
          term: "Protected / Protective Element",
          stable_id: correctionStableId("Protected / Protective Element:source-attestation"),
          disposition: "retain_source_attested_slash_form_low_weight",
          roles: ["source_local_defined_term"],
          categories: ["ethics_good_conscience_and_conduct"],
        },
      );
    }
  }
  for (const section of ["tranche_a", "tranche_b", "tranche_c"] as const) {
    for (const record of correction.artifact.essential_term_updates[section]) {
      if (typeof record.term === "string") candidates.push({ ...record, term: record.term });
    }
  }
  for (const record of correction.artifact.essential_term_updates
    .essential_contextual_relation_nodes) {
    if (typeof record.term === "string") candidates.push({ ...record, term: record.term });
  }
  for (const term of correction.artifact.essential_term_updates
    .formal_minimal_event_components_to_normal_rank) {
    candidates.push({
      term,
      disposition: "promote_source_defined_formal_component_normal_rank",
      categories: ["discipline_and_method", "topology_relation_and_change"],
      roles: ["formal_or_technical_term", "framework_operator"],
    });
  }
  for (const record of correction.artifact.developmental_sense_ledger
    .discipline_and_governance_name_history) {
    if (typeof record.concept !== "string") continue;
    candidates.push({
      term: record.concept,
      disposition: `source_versioned_developmental_sense:${String(record.stage)}`,
      categories: ["discipline_and_method", "topology_relation_and_change"],
      roles: ["source_defined_extension", "framework_operator"],
    });
  }
  for (const record of correction.artifact.developmental_sense_ledger.tranche_b_reconciliations) {
    if (typeof record.concept !== "string") continue;
    candidates.push({
      term: record.concept,
      disposition: "source_versioned_reconciled_sense",
      categories: inferCorrectionCategories(record),
      roles: ["source_defined_extension"],
    });
  }
  for (const record of correction.artifact.recall_only_and_constrained.tranche_b_technical_recall) {
    if (typeof record.term === "string") candidates.push({ ...record, term: record.term });
  }

  const byTerm = new Map<string, TerminologyLexicalTerm>();
  const blockedAliasTerms = new Set(
    correction.artifact.blocked_alias_edges.flatMap((edge) => [
      normalizeTerminologySurface(String(edge.left)),
      normalizeTerminologySurface(String(edge.right)),
    ]),
  );
  for (const record of candidates) {
    const term = record.term.trim();
    if (!term) continue;
    const key = normalizeTerminologySurface(term);
    const disposition = correctionDisposition(record);
    const lowWeight =
      /low_weight|context_required|source_local|retain_|source_attributed_technical_recall/u.test(
        disposition,
      );
    const sourceLocal = /source_local|source_attributed_technical_recall/u.test(disposition);
    const categories = inferCorrectionCategories(record);
    const roles = stringArray(record.roles);
    const existing = byTerm.get(key);
    const next: TerminologyLexicalTerm = {
      stableId:
        typeof record.stable_id === "string"
          ? record.stable_id
          : normalizeTerminologySurface(term) === "field modulation"
            ? fieldModulationIdentity.stableConceptId
            : correctionStableId(term),
      canonicalTerm: term,
      surfaces: Object.freeze([term]),
      categories: Object.freeze(categories),
      roles: Object.freeze(roles),
      ranking: sourceLocal ? "source_local" : lowWeight ? "low" : "normal",
      requiresAnchor: lowWeight || /^[\p{L}]+$/u.test(term),
      scopes: Object.freeze(
        lowWeight ? ["comprehensive_named_phrases_alternation"] : [...REGEX_SCOPES],
      ),
      origin: "critical_correction",
      component: identity,
      rationale: disposition,
      mergeIntoBase: true,
      replaceBlockedAliasSurface: blockedAliasTerms.has(key),
    };
    if (!existing) {
      byTerm.set(key, next);
      continue;
    }
    byTerm.set(key, {
      ...existing,
      categories: Object.freeze([...new Set([...existing.categories, ...next.categories])]),
      roles: Object.freeze([...new Set([...existing.roles, ...next.roles])]),
      ranking:
        existing.ranking === "normal" || next.ranking === "normal" ? "normal" : existing.ranking,
      requiresAnchor: existing.requiresAnchor && next.requiresAnchor,
      scopes: Object.freeze([...new Set([...existing.scopes, ...next.scopes])]),
      rationale: `${existing.rationale}; ${next.rationale}`,
    });
  }
  return [...byTerm.values()];
}

export interface BlockedAliasEdge {
  left: string;
  right: string;
  policy: string;
  locators: readonly string[];
}

export function corpus17BlockedAliasEdges(
  components: readonly LoadedTerminologyComponent[],
): BlockedAliasEdge[] {
  const correction = components.find(
    (component): component is LoadedCorpus17Correction => component.kind === "critical_correction",
  );
  if (!correction) return [];
  return correction.artifact.blocked_alias_edges.map((edge) => ({
    left: String(edge.left),
    right: String(edge.right),
    policy: String(edge.policy),
    locators: Object.freeze(stringArray(edge.locators)),
  }));
}

export function isBlockedAlias(
  components: readonly LoadedTerminologyComponent[],
  left: string,
  right: string,
): boolean {
  const normalizedLeft = normalizeTerminologySurface(left);
  const normalizedRight = normalizeTerminologySurface(right);
  return corpus17BlockedAliasEdges(components).some((edge) => {
    const edgeLeft = normalizeTerminologySurface(edge.left);
    const edgeRight = normalizeTerminologySurface(edge.right);
    return (
      (edgeLeft === normalizedLeft && edgeRight === normalizedRight) ||
      (edgeLeft === normalizedRight && edgeRight === normalizedLeft)
    );
  });
}

export function corpus17Completeness(artifact: Corpus17Correction): Record<string, number> {
  return {
    identityRepairs: artifact.identity_repairs.length,
    blockedAliases: artifact.blocked_alias_edges.length,
    schemaRepairs: artifact.schema_repairs.length,
    roleRepairs: artifact.role_and_category_repairs.length,
    essentialTerms:
      artifact.essential_term_updates.tranche_a.length +
      artifact.essential_term_updates.tranche_b.length +
      artifact.essential_term_updates.tranche_c.length +
      artifact.essential_term_updates.essential_contextual_relation_nodes.length +
      artifact.essential_term_updates.formal_minimal_event_components_to_normal_rank.length,
    developmentalRecords: Object.values(artifact.developmental_sense_ledger).reduce(
      (total, records) => total + records.length,
      0,
    ),
    relationRecords:
      artifact.relation_updates.architectonic_axes.length +
      artifact.relation_updates.c08_ecological_axes.length +
      artifact.relation_updates.c08_failure_pathways.length +
      artifact.relation_updates.tranche_b.length +
      artifact.relation_updates.tranche_c.length +
      artifact.relation_updates.noncollapse_additions.length +
      artifact.relation_updates.tranche_c_noncollapse_rules.length,
    recursionArchitectures: artifact.recursion_architectures.length,
    recallOnly: artifact.recall_only_and_constrained.tranche_b_technical_recall.length,
    constrained: artifact.recall_only_and_constrained.tranche_c_deprecated_or_constrained.length,
  };
}

function correctionAffectedIds(correction: LoadedCorpus17Correction, issue: string): Set<string> {
  const repair = correction.artifact.schema_repairs.find((candidate) => candidate.issue === issue);
  if (!repair || !Array.isArray(repair.affected_records)) return new Set();
  return new Set(
    repair.affected_records.flatMap((record: unknown) => {
      if (typeof record !== "object" || record === null || !("id" in record)) return [];
      return [String((record as Record<string, unknown>).id)];
    }),
  );
}

function correctionCategoryUnions(correction: LoadedCorpus17Correction): Map<string, string[]> {
  const repair = correction.artifact.schema_repairs.find(
    (candidate) => candidate.issue === "category_continuity_mismatch",
  );
  const result = new Map<string, string[]>();
  if (!repair || !Array.isArray(repair.affected_records)) return result;
  for (const raw of repair.affected_records as unknown[]) {
    if (typeof raw !== "object" || raw === null || !("id" in raw)) continue;
    const record = raw as Record<string, unknown>;
    result.set(String(record.id), stringArray(record.missing_categories));
  }
  return result;
}

function correctedSeedStableId(term: SeedAuthoritativeTerm): string {
  const normalized = normalizeTerminologySurface(term.canonical_term);
  if (normalized === "field custody" || normalized === "field-custody") {
    return correctionStableId("Field Custody");
  }
  if (normalized === "fortune past-telling" || normalized === "fortune-past-telling") {
    return correctionStableId("Fortune Past-Telling");
  }
  if (normalized === "protected element") return correctionStableId("Protected Element:object");
  if (normalized === "protective element") return correctionStableId("Protective Element:role");
  if (normalized === "protected / protective element") {
    return correctionStableId("Protected / Protective Element:source-attestation");
  }
  return term.id;
}

function roleRepairCategories(
  correction: LoadedCorpus17Correction | undefined,
  canonicalTerm: string,
): string[] {
  if (!correction) return [];
  const normalized = normalizeTerminologySurface(canonicalTerm);
  return correction.artifact.role_and_category_repairs.flatMap((repair) => {
    const concepts = [
      ...(typeof repair.concept === "string" ? [repair.concept] : []),
      ...stringArray(repair.concepts),
    ].map(normalizeTerminologySurface);
    return concepts.includes(normalized) ? stringArray(repair.add_categories) : [];
  });
}

function applyRoleRepairs(
  correction: LoadedCorpus17Correction | undefined,
  canonicalTerm: string,
  originalRoles: readonly string[],
): string[] {
  if (!correction) return [...originalRoles];
  const normalized = normalizeTerminologySurface(canonicalTerm);
  const roles = new Set(originalRoles);
  for (const repair of correction.artifact.role_and_category_repairs) {
    const concepts = [
      ...(typeof repair.concept === "string" ? [repair.concept] : []),
      ...stringArray(repair.concepts),
    ].map(normalizeTerminologySurface);
    if (!concepts.includes(normalized)) continue;
    for (const role of stringArray(repair.add_roles)) roles.add(role);
    if (typeof repair.remove_role === "string") roles.delete(repair.remove_role);
  }
  return [...roles];
}

function inferCorrectionCategories(record: Record<string, unknown>): string[] {
  const explicit = stringArray(record.categories);
  if (explicit.length > 0) return [...new Set(explicit)];
  const searchable = [
    correctionDisposition(record),
    ...stringArray(record.roles),
    typeof record.term === "string" ? record.term : "",
  ]
    .join(" ")
    .toLocaleLowerCase("en-US");
  const categories = new Set<string>();
  if (/epistem|validation|fact|evidence|guardrail|knowing/u.test(searchable)) {
    categories.add("epistemology_evidence_and_guardrails");
  }
  if (/protocol|operational|hygiene|custody|repair/u.test(searchable)) {
    categories.add("hygiene_and_operational_protocol");
  }
  if (/ethic|conduct|conscience|good|mammal/u.test(searchable)) {
    categories.add("ethics_good_conscience_and_conduct");
  }
  if (/archive|trace|memory|digest/u.test(searchable)) {
    categories.add("archive_trace_information_and_artifact");
  }
  if (/attention|phenomen|situation|atmosphere|salience/u.test(searchable)) {
    categories.add("phenomenology_attention_and_situation");
  }
  if (/relation|social|vicarious|proxy|anthropologic/u.test(searchable)) {
    categories.add("anthropology_social_form_and_entanglement");
  }
  if (/resonan|energy|charge|affect/u.test(searchable)) {
    categories.add("resonance_affect_and_energy");
  }
  if (/formal|technical|topologic|critical|invariant|hysteresis|deformation/u.test(searchable)) {
    categories.add("topology_relation_and_change");
    categories.add("discipline_and_method");
  }
  if (categories.size === 0) categories.add("discipline_and_method");
  return [...categories];
}

function inferIdentityCategories(term: string): string[] {
  const normalized = normalizeTerminologySurface(term);
  if (normalized.includes("custody")) {
    return ["ethics_good_conscience_and_conduct", "hygiene_and_operational_protocol"];
  }
  if (normalized.includes("fortune")) {
    return ["archive_trace_information_and_artifact", "epistemology_evidence_and_guardrails"];
  }
  return ["discipline_and_method"];
}

function correctionDisposition(record: Record<string, unknown>): string {
  for (const key of ["disposition", "recommended_status", "action", "integration_condition"]) {
    if (typeof record[key] === "string" && record[key]) return record[key];
  }
  return "source_audited_correction";
}

function correctionStableId(term: string): string {
  const normalized = normalizeTerminologySurface(term);
  const slug = normalized
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-|-$/gu, "")
    .slice(0, 72);
  const suffix = createHash("sha256").update(normalized).digest("hex").slice(0, 12);
  return `corpus17-v1__${slug || "concept"}__${suffix}`;
}

export function normalizeTerminologySurface(value: string): string {
  return value
    .normalize("NFKC")
    .replace(/[-‐‑‒–—]/gu, "-")
    .replace(/\s+/gu, " ")
    .trim()
    .toLocaleLowerCase("en-US");
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function sameStringSet(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value) => right.includes(value));
}

function scopesForSeedTerm(term: SeedAuthoritativeTerm): RegexScope[] {
  if (
    term.match_policy.mode === "exact_source_local" ||
    term.match_policy.mode === "context_required" ||
    term.match_policy.ranking === "low" ||
    term.match_policy.ranking === "source_local"
  ) {
    return ["comprehensive_named_phrases_alternation"];
  }
  return [...REGEX_SCOPES];
}
