import { sha256 } from "@agng/shared";

import {
  provenanceManifestSchema,
  provenanceManifestV2Schema,
  type ProvenanceInput,
  type ProvenanceManifest,
  type ProvenanceManifestV2,
} from "./types.js";

export function createArtifactFilename(input: {
  title: string;
  runId: string;
  generatedAt: Date;
}): string {
  const date = input.generatedAt.toISOString().slice(0, 10);
  const slug = input.title
    .normalize("NFKD")
    .toLocaleLowerCase("en-US")
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "")
    .slice(0, 72);
  const runSuffix = input.runId
    .replace(/[^A-Za-z0-9]/gu, "")
    .slice(-10)
    .toLocaleLowerCase();
  if (slug.length === 0 || runSuffix.length < 3) {
    throw new Error("Artifact title and run ID must produce a stable collision-resistant name.");
  }
  return `${date}__${slug}__${runSuffix}.md`;
}

export function provenancePathForArtifact(artifactPath: string): string {
  if (!artifactPath.startsWith("/") || !artifactPath.toLocaleLowerCase().endsWith(".md")) {
    throw new Error("A Dropbox artifact path must be absolute and end in .md.");
  }
  return `${artifactPath}.provenance.json`;
}

export function createProvenanceManifest(input: ProvenanceInput): ProvenanceManifestV2 {
  const created = Date.parse(input.createdAt);
  const approved = Date.parse(input.approvedAt);
  const written = Date.parse(input.writtenAt);
  if (![created, approved, written].every(Number.isFinite)) {
    throw new Error("Provenance timestamps must be valid ISO dates.");
  }
  if (approved < created || written < approved) {
    throw new Error("Provenance timestamps must follow created → approved → written order.");
  }

  const sourceByKey = new Map(
    input.sources.map(
      (source) => [`${source.documentId}:${source.dropboxRevision}`, source] as const,
    ),
  );
  const vectorStoreIds = new Set(input.vectorStoreIds ?? [input.vectorStoreId]);
  if (!vectorStoreIds.has(input.vectorStoreId)) {
    throw new Error("The primary vector store must be present in provenance vectorStoreIds.");
  }
  for (const passage of input.passages) {
    const source = sourceByKey.get(`${passage.documentId}:${passage.dropboxRevision}`);
    if (!source) {
      throw new Error(
        `Retrieved passage ${passage.passageId} is outside the frozen synthesis revisions.`,
      );
    }
    if (
      passage.dropboxFileId !== source.dropboxFileId ||
      passage.displayPath !== source.displayPath
    ) {
      throw new Error(
        `Retrieved passage ${passage.passageId} does not match its frozen Dropbox identity.`,
      );
    }
    if (passage.vectorStoreId !== undefined && !vectorStoreIds.has(passage.vectorStoreId)) {
      throw new Error(
        `Retrieved passage ${passage.passageId} references an unauthorized vector store.`,
      );
    }
  }

  const synthesisSettings = stableRecord(input.synthesisSettings);
  const modelConfiguration = stableRecord(synthesisSettings.model);
  const retrievalConfiguration = stableRecord(input.retrievalConfiguration);
  const settingsRetrievalConfiguration = stableRecord(synthesisSettings.retrieval);
  if (Object.keys(modelConfiguration).length === 0) {
    throw new Error("The actual model configuration is required for provenance.");
  }
  if (Object.keys(retrievalConfiguration).length === 0) {
    throw new Error("The actual retrieval configuration is required for provenance.");
  }
  if (stableJson(settingsRetrievalConfiguration) !== stableJson(retrievalConfiguration)) {
    throw new Error("Synthesis settings must reproduce the actual retrieval configuration.");
  }

  return provenanceManifestV2Schema.parse({
    schemaVersion: "agng-provenance-v2",
    runId: input.runId,
    tenantRef: input.tenantRef,
    workspaceRef: input.workspaceRef,
    corpusRootRef: input.corpusRootRef,
    output: {
      path: input.outputPath,
      dropboxRevision: input.outputDropboxRevision,
      artifactSha256: sha256(input.artifactMarkdown),
    },
    model: {
      id: input.model,
      adapterVersion: "agng-openai-adapter-v1",
      ...(input.requestId === undefined ? {} : { requestId: input.requestId }),
      usage: input.usage,
      configuration: modelConfiguration,
    },
    retrieval: {
      vectorStoreId: input.vectorStoreId,
      vectorStoreIds: [...vectorStoreIds].sort(),
      configuration: retrievalConfiguration,
      passages: input.passages,
    },
    regex: {
      baseDatabaseSha256: input.regexDatabaseSha256,
      scopes: input.regexScopes,
      categories: input.regexCategories,
    },
    calibration: {
      overlay: {
        sha256: input.calibrationOverlaySha256,
        version: input.calibrationOverlayVersion,
      },
      contextualAnnotation: {
        version: input.contextualAnnotationVersion,
        methods: [...new Set(input.contextualAnnotationMethods)].sort(),
      },
      selectedFilters: {
        sourcePostures: [...new Set(input.selectedSourcePostureFilters)].sort(),
        modalities: [...new Set(input.selectedModalityFilters)].sort(),
      },
      queryExpansionProfile: input.queryExpansionProfile,
    },
    ontology: {
      runtimeSha256: input.ontologyRuntimeSha256,
      components: input.ontologyComponents,
    },
    ...(input.phase7 ? { phase7: input.phase7 } : {}),
    sources: input.sources,
    synthesis: {
      recipe: input.recipe,
      promptVersion: input.promptVersion,
      plan: input.plan,
      planSha256: sha256(stableJson(input.plan)),
      settings: synthesisSettings,
      settingsSha256: sha256(stableJson(synthesisSettings)),
    },
    applicationVersion: input.applicationVersion,
    createdAt: new Date(created).toISOString(),
    approvedAt: new Date(approved).toISOString(),
    writtenAt: new Date(written).toISOString(),
  });
}

function stableRecord(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return {};
  return sortJson(value) as Record<string, unknown>;
}

export function serializeProvenanceManifest(manifest: ProvenanceManifest): string {
  return `${stableJson(provenanceManifestSchema.parse(manifest), 2)}\n`;
}

export function stableJson(value: unknown, space?: number): string {
  const serialized = JSON.stringify(sortJson(value), undefined, space);
  if (serialized === undefined) throw new Error("Value cannot be represented as canonical JSON.");
  return serialized;
}

function sortJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortJson);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, child]) => [key, sortJson(child)]),
    );
  }
  return value;
}
