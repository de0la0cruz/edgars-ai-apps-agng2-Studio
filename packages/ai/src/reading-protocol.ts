import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import {
  citationSchema,
  documentIdentitySchema,
  opaqueIdSchema,
  relationContributionSchema,
} from "@agng/shared";
import { z } from "zod";

export const CORPUS17_READING_PROTOCOL_ID = "agng-corpus18-reading-protocol-v2";
export const CORPUS17_READING_PROTOCOL_VERSION = "2.0.0";
export const CORPUS17_READING_PROMPT_VERSION = "corpus18-reading-protocol.v2";
export const CORPUS17_READING_PROTOCOL_FILENAME = "corpus18-reading-protocol.v2.json";
export const AUDITED_CORPUS_SOURCE_COUNT = 18;
export const AUDITED_CORPUS_BINDING_SCHEMA_VERSION = "agng-corpus18-binding-v1";
export const SOURCE_BOUNDARY_EXTENSION_ID = "agng-notgod-v5-c18-source-boundary-extension-v1";
export const SOURCE_BOUNDARY_EXTENSION_VERSION = "1.0.0";
export const SOURCE_BOUNDARY_EXTENSION_SHA256 =
  "6b3dd12ffff4d70edcc6b46e04b27a4b9950493e22d6b96782bb16a0908d0efd";

export const artifactKindSchema = z.enum([
  "monograph",
  "dictionary_entry",
  "summary",
  "synthesis",
  "mental_map",
  "conceptual_framework_map",
  "schema",
  "flowchart",
]);
export type ArtifactKind = z.infer<typeof artifactKindSchema>;

export const coverageModeSchema = z.enum(["focused", "exhaustive"]);
export type CoverageMode = z.infer<typeof coverageModeSchema>;

export const evidenceCoverageStatusSchema = z.enum([
  "not_assessed",
  "not_applicable",
  "confirmed_absence",
  "evidence_retrieved",
  "duplicate_equivalent_evidence",
  "no_evidence_retrieved_under_method",
  "indeterminate",
]);
export type EvidenceCoverageStatus = z.infer<typeof evidenceCoverageStatusSchema>;

export const validationIssueCodeSchema = z.enum([
  "schema",
  "ontology_identity",
  "protocol_identity",
  "source_boundary",
  "stale_source",
  "unknown_citation",
  "unknown_endpoint",
  "blocked_edge_expansion",
  "evidence_only_causality",
  "hyperedge_decomposition",
  "recursion_truncation",
  "duplicate_weighting",
  "required_section",
  "evidence_status",
  "epistemic_guardrail",
]);
export type ValidationIssueCode = z.infer<typeof validationIssueCodeSchema>;

const artifactProfileRequirementsSchema = z.record(
  artifactKindSchema,
  z.array(z.string().min(1).max(500)).min(1).max(20),
);

export const readingProtocolSchema = z
  .object({
    schema_version: z.literal("agng-reading-protocol-v1"),
    protocol_id: z.literal(CORPUS17_READING_PROTOCOL_ID),
    version: z.literal(CORPUS17_READING_PROTOCOL_VERSION),
    prompt_version: z.literal(CORPUS17_READING_PROMPT_VERSION),
    corpus_contract: z.literal("audited-corpus18-v1"),
    source_boundary_extension: z
      .object({
        extension_id: z.literal(SOURCE_BOUNDARY_EXTENSION_ID),
        version: z.literal(SOURCE_BOUNDARY_EXTENSION_VERSION),
        sha256: z.literal(SOURCE_BOUNDARY_EXTENSION_SHA256),
      })
      .strict(),
    required_ontology_components: z.tuple([
      z.literal("base"),
      z.literal("calibration"),
      z.literal("seed_terminology"),
      z.literal("critical_correction"),
    ]),
    default_limits: z.object({
      graph_discovery_hops: z.literal(1),
      diagram_graph_discovery_hops: z.literal(2),
      maximum_graph_discovery_hops: z.literal(2),
      maximum_passages: z.number().int().min(1).max(100),
      maximum_graph_records: z.number().int().min(1).max(100),
      maximum_evidence_characters: z.number().int().min(1_000).max(1_000_000),
      maximum_repair_calls: z.literal(1),
    }),
    deterministic_order: z.array(z.string().min(1).max(100)).min(4).max(20),
    procedure: z.array(z.string().min(1).max(2_000)).length(13),
    model_contract: z.string().min(100).max(8_000),
    artifact_profiles: artifactProfileRequirementsSchema,
    coverage_status_precedence: z.tuple([
      z.literal("not_assessed"),
      z.literal("not_applicable"),
      z.literal("confirmed_absence"),
      z.literal("evidence_retrieved"),
      z.literal("duplicate_equivalent_evidence"),
      z.literal("no_evidence_retrieved_under_method"),
      z.literal("indeterminate"),
    ]),
  })
  .strict();

const readingProtocolManifestSchema = z
  .object({
    schema_version: z.literal("agng-reading-protocol-manifest-v1"),
    protocols: z
      .array(
        z
          .object({
            protocol_id: z.string().min(1),
            version: z.string().min(1),
            filename: z.string().min(1),
            sha256: z.string().regex(/^[a-f0-9]{64}$/u),
            default_enabled: z.boolean(),
          })
          .strict(),
      )
      .min(1),
  })
  .strict()
  .superRefine((manifest, context) => {
    const defaults = manifest.protocols.filter((entry) => entry.default_enabled);
    if (
      defaults.length !== 1 ||
      defaults[0]?.protocol_id !== CORPUS17_READING_PROTOCOL_ID ||
      defaults[0]?.version !== CORPUS17_READING_PROTOCOL_VERSION ||
      defaults[0]?.filename !== CORPUS17_READING_PROTOCOL_FILENAME
    ) {
      context.addIssue({
        code: "custom",
        path: ["protocols"],
        message: "Exactly one current Corpus-18 reading protocol must be enabled by default.",
      });
    }
    const identities = manifest.protocols.map((entry) => `${entry.protocol_id}:${entry.version}`);
    if (new Set(identities).size !== identities.length) {
      context.addIssue({
        code: "custom",
        path: ["protocols"],
        message: "Reading-protocol identities must be unique.",
      });
    }
  });

export type ReadingProtocol = z.infer<typeof readingProtocolSchema>;

export interface LoadedReadingProtocol {
  protocol: ReadingProtocol;
  checksum: string;
  path: string;
  enabledByDefault: boolean;
}

let cachedProtocol: LoadedReadingProtocol | undefined;

export function findReadingProtocolDirectory(startDirectory = process.cwd()): string {
  let current = resolve(startDirectory);
  for (;;) {
    const candidate = join(current, "knowledge", "synthesis");
    if (existsSync(join(candidate, "manifest.json"))) return candidate;
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  throw new Error("Could not locate knowledge/synthesis/manifest.json.");
}

export function loadCorpus17ReadingProtocol(
  directory = findReadingProtocolDirectory(),
): LoadedReadingProtocol {
  if (cachedProtocol?.path.startsWith(resolve(directory))) return cachedProtocol;
  const manifestPath = join(directory, "manifest.json");
  const manifest = readingProtocolManifestSchema.parse(
    JSON.parse(readFileSync(manifestPath, "utf8")) as unknown,
  );
  const entry = manifest.protocols.find((candidate) => candidate.default_enabled);
  if (!entry) throw new Error("The current reading protocol is not enabled in its manifest.");
  const path = join(directory, entry.filename);
  const bytes = readFileSync(path);
  const checksum = createHash("sha256").update(bytes).digest("hex");
  if (checksum !== entry.sha256) {
    throw new Error(
      `Reading-protocol checksum mismatch: expected ${entry.sha256}, received ${checksum}.`,
    );
  }
  const protocol = readingProtocolSchema.parse(JSON.parse(bytes.toString("utf8")) as unknown);
  cachedProtocol = Object.freeze({
    protocol,
    checksum,
    path,
    enabledByDefault: entry.default_enabled,
  });
  return cachedProtocol;
}

export const corpus17BindingEntrySchema = z
  .object({
    corpusId: z.string().regex(/^C(?:0[1-9]|1[0-8])$/u),
    documentVersionId: opaqueIdSchema,
    document: documentIdentitySchema,
    normalizedDocumentId: opaqueIdSchema,
    locatorMapSha256: z.string().regex(/^[a-f0-9]{64}$/u),
    contentEquivalenceGroupKey: z.string().min(1).max(200).nullable(),
    independentEvidenceWeight: z.number().positive().max(1),
  })
  .strict();

export const corpus17BindingSchema = z
  .object({
    schemaVersion: z.literal(AUDITED_CORPUS_BINDING_SCHEMA_VERSION),
    corpusRootId: opaqueIdSchema,
    entries: z.array(corpus17BindingEntrySchema).length(AUDITED_CORPUS_SOURCE_COUNT),
  })
  .strict()
  .superRefine((binding, context) => {
    const expected = Array.from(
      { length: AUDITED_CORPUS_SOURCE_COUNT },
      (_, index) => `C${String(index + 1).padStart(2, "0")}`,
    );
    if (binding.entries.some((entry, index) => entry.corpusId !== expected[index])) {
      context.addIssue({
        code: "custom",
        path: ["entries"],
        message: "Audited bindings must be ordered exactly C01 through C18.",
      });
    }
    if (
      new Set(binding.entries.map((entry) => entry.documentVersionId)).size !==
      AUDITED_CORPUS_SOURCE_COUNT
    ) {
      context.addIssue({
        code: "custom",
        path: ["entries"],
        message: "Every audited corpus identity must bind to a distinct document version.",
      });
    }
    const c12 = binding.entries[11];
    const c13 = binding.entries[12];
    if (
      !c12 ||
      !c13 ||
      c12.document.sourceChecksum !== c13.document.sourceChecksum ||
      !c12.contentEquivalenceGroupKey ||
      c12.contentEquivalenceGroupKey !== c13.contentEquivalenceGroupKey ||
      c12.independentEvidenceWeight !== 0.5 ||
      c13.independentEvidenceWeight !== 0.5
    ) {
      context.addIssue({
        code: "custom",
        path: ["entries", 11],
        message:
          "C12 and C13 must remain distinct bindings in one exact-duplicate group at 0.5 weight.",
      });
    }
  });
export type Corpus17Binding = z.infer<typeof corpus17BindingSchema>;

export const readingPlanSchema = z
  .object({
    schemaVersion: z.literal("agng-reading-plan-v1"),
    tenantId: opaqueIdSchema,
    corpusRootId: opaqueIdSchema,
    orderedDocumentVersionIds: z.array(opaqueIdSchema).min(1).max(100),
    bindingSha256: z.string().regex(/^[a-f0-9]{64}$/u),
    ontologyRuntimeSha256: z.string().regex(/^[a-f0-9]{64}$/u),
    protocol: z.object({
      id: z.literal(CORPUS17_READING_PROTOCOL_ID),
      version: z.literal(CORPUS17_READING_PROTOCOL_VERSION),
      promptVersion: z.literal(CORPUS17_READING_PROMPT_VERSION),
      sha256: z.string().regex(/^[a-f0-9]{64}$/u),
    }),
    applicationVersion: z.string().min(1).max(200),
    request: z.string().min(1).max(8_000),
    artifactKind: artifactKindSchema.nullable(),
    coverageMode: coverageModeSchema,
    regexScope: z.string().min(1).max(200),
    regexCategories: z.array(z.string().min(1).max(200)).max(14),
    sourcePostureFilters: z.array(z.string().min(1).max(100)).max(20),
    modalityFilters: z.array(z.string().min(1).max(100)).max(20),
    queryExpansionProfile: z.string().min(1).max(200),
    retrieval: z.record(z.string(), z.unknown()),
    graph: z.object({
      maximumHops: z.number().int().min(1).max(2),
      maximumRecords: z.number().int().min(1).max(100),
      tieBreak: z.literal("stable_record_id"),
    }),
    evidence: z.object({
      maximumPassages: z.number().int().min(1).max(100),
      maximumCharacters: z.number().int().min(1_000).max(1_000_000),
      diversity: z.literal("audited_source_identity_then_fused_rank"),
    }),
    model: z.record(z.string(), z.unknown()),
  })
  .strict();
export type ReadingPlan = z.infer<typeof readingPlanSchema>;

export const evidenceCoverageEntrySchema = z.object({
  corpusId: z.string().regex(/^C(?:0[1-9]|1[0-8])$/u),
  documentVersionId: opaqueIdSchema,
  status: evidenceCoverageStatusSchema,
  channels: z.array(z.enum(["exact", "regex", "semantic"])).max(3),
  reasonCode: z.string().min(1).max(200),
  independentEvidenceWeight: z.number().positive().max(1),
});

export const evidencePacketSchema = z
  .object({
    schemaVersion: z.literal("agng-evidence-packet-v1"),
    readingPlanSha256: z.string().regex(/^[a-f0-9]{64}$/u),
    passages: z.array(citationSchema).max(100),
    conceptIds: z.array(z.string().min(1).max(300)).max(500),
    senseIds: z.array(z.string().min(1).max(300)).max(500),
    relations: z.array(relationContributionSchema).max(100),
    hyperedgeIds: z.array(z.string().min(1).max(300)).max(100),
    recursionIds: z.array(z.string().min(1).max(300)).max(100),
    distinctionIds: z.array(z.string().min(1).max(300)).max(100),
    contextualAnnotations: z.record(z.string(), z.unknown()),
    contentEquivalence: z.array(
      z.object({
        corpusId: z.string().regex(/^C(?:0[1-9]|1[0-8])$/u),
        groupKey: z.string().min(1).max(200).nullable(),
        independentEvidenceWeight: z.number().positive().max(1),
      }),
    ),
    coverage: z.array(evidenceCoverageEntrySchema).min(1).max(100),
    guardrails: z.array(z.string().min(1).max(2_000)).min(1).max(100),
  })
  .strict();
export type EvidencePacket = z.infer<typeof evidencePacketSchema>;

export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalize(value));
}

export function canonicalSha256(value: unknown): string {
  return createHash("sha256").update(canonicalJson(value)).digest("hex");
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([left], [right]) => left.localeCompare(right, "en-US"))
        .map(([key, item]) => [key, canonicalize(item)]),
    );
  }
  return value;
}

export function buildReadingPlan(input: z.input<typeof readingPlanSchema>): {
  plan: ReadingPlan;
  canonicalBytes: string;
  sha256: string;
} {
  const plan = readingPlanSchema.parse(input);
  const canonicalBytes = canonicalJson(plan);
  return { plan, canonicalBytes, sha256: canonicalSha256(plan) };
}

export function buildEvidencePacket(input: z.input<typeof evidencePacketSchema>): {
  packet: EvidencePacket;
  canonicalBytes: string;
  sha256: string;
  contentFingerprint: string;
} {
  const packet = evidencePacketSchema.parse(input);
  const canonicalBytes = canonicalJson(packet);
  const contentComparable = {
    ...packet,
    passages: packet.passages.map((citation) => ({
      documentVersion: `${citation.document.documentId}:${citation.document.dropboxRevision}`,
      locator: citation.locator,
      passageHash: citation.passageHash,
    })),
  };
  return {
    packet,
    canonicalBytes,
    sha256: canonicalSha256(packet),
    contentFingerprint: canonicalSha256(contentComparable),
  };
}

export function assignEvidenceCoverage(input: {
  binding: Corpus17Binding;
  citedDocumentVersionIds: ReadonlySet<string>;
  retrievalCompleted: boolean;
  coverageMode: CoverageMode;
  channelsByDocumentVersion?: ReadonlyMap<string, readonly ("exact" | "regex" | "semantic")[]>;
}): z.infer<typeof evidenceCoverageEntrySchema>[] {
  const firstCreditedByGroup = new Set<string>();
  return input.binding.entries.map((entry) => {
    let status: EvidenceCoverageStatus;
    let reasonCode: string;
    if (!input.retrievalCompleted) {
      status = "not_assessed";
      reasonCode = "retrieval_not_completed";
    } else if (input.citedDocumentVersionIds.has(entry.documentVersionId)) {
      const group = entry.contentEquivalenceGroupKey;
      if (group && firstCreditedByGroup.has(group)) {
        status = "duplicate_equivalent_evidence";
        reasonCode = "retained_duplicate_group_member";
      } else {
        status = "evidence_retrieved";
        reasonCode = "retained_validated_passage";
        if (group) firstCreditedByGroup.add(group);
      }
    } else if (input.coverageMode === "exhaustive") {
      status = "no_evidence_retrieved_under_method";
      reasonCode = "all_frozen_retrieval_channels_completed_without_retained_passage";
    } else {
      status = "indeterminate";
      reasonCode = "focused_mode_not_document_exhaustive";
    }
    return {
      corpusId: entry.corpusId,
      documentVersionId: entry.documentVersionId,
      status,
      channels: [
        ...new Set(input.channelsByDocumentVersion?.get(entry.documentVersionId) ?? []),
      ].sort(
        (left, right) =>
          ["exact", "regex", "semantic"].indexOf(left) -
          ["exact", "regex", "semantic"].indexOf(right),
      ),
      reasonCode,
      independentEvidenceWeight: entry.independentEvidenceWeight,
    };
  });
}

export function readingProtocolInstruction(protocol: LoadedReadingProtocol): string {
  return [
    `Reading protocol: ${protocol.protocol.protocol_id} ${protocol.protocol.version} (${protocol.checksum})`,
    protocol.protocol.model_contract,
    ...protocol.protocol.procedure.map((step, index) => `${index + 1}. ${step}`),
  ].join("\n");
}
