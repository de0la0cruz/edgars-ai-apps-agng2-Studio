import { retrievedPassageSchema, type RetrievedPassage } from "@agng/shared";

import type {
  CorpusRetrievalRequest,
  CorpusRetrievalResult,
  ExactPassageProvider,
  PassageInput,
  RegexPassageProvider,
  SemanticPassageProvider,
} from "./types.js";

const RRF_K = 60;
const MAX_ONTOLOGY_BOOST = 0.012;
const MAX_TRANSITION_BOOST = 0.006;

export class CorpusRetriever {
  constructor(
    private readonly exact: ExactPassageProvider,
    private readonly regex: RegexPassageProvider,
    private readonly semantic: SemanticPassageProvider,
  ) {}

  async retrieve(request: CorpusRetrievalRequest): Promise<CorpusRetrievalResult> {
    if (request.selectedDocumentIds.length === 0) {
      return {
        passages: [],
        contributors: { exact: 0, regex: 0, semantic: 0 },
        contextualAnnotations: {},
        searchedDocumentIds: [],
      };
    }
    const selected = new Set(request.selectedDocumentIds);
    const [exact, regex, semantic] = await Promise.all([
      this.exact.searchPassages(request, request.metadata),
      this.regex.searchPassages(request, {
        scope: request.regexScope,
        categories: request.regexCategories,
      }),
      this.semantic.search(request),
    ]);
    const safeExact = enforceBoundary(exact, request, selected);
    const safeRegex = enforceBoundary(regex, request, selected);
    const safeSemantic = enforceBoundary(semantic, request, selected);
    const merged = fuseStreams(safeExact, safeRegex, safeSemantic, request.maxPerDocument).slice(
      0,
      request.maxResults,
    );
    const annotationsByPassageId = new Map(
      [...safeExact, ...safeRegex, ...safeSemantic].flatMap((passage) =>
        passage.contextualAnnotation ? ([[passage.id, passage.contextualAnnotation]] as const) : [],
      ),
    );
    return {
      passages: merged,
      contributors: {
        exact: safeExact.length,
        regex: safeRegex.length,
        semantic: safeSemantic.length,
      },
      contextualAnnotations: Object.fromEntries(
        merged.flatMap((passage) => {
          const annotation = annotationsByPassageId.get(passage.id);
          return annotation ? [[passage.id, annotation]] : [];
        }),
      ),
      searchedDocumentIds: [...selected].sort(),
    };
  }
}

function enforceBoundary(
  passages: readonly PassageInput[],
  request: CorpusRetrievalRequest,
  selected: ReadonlySet<string>,
): PassageInput[] {
  const corpusRootIds = new Set(request.corpusRootIds ?? [request.corpusRootId]);
  return passages.filter((passage) => {
    const annotation = passage.contextualAnnotation;
    const postureFilters = request.sourcePostureFilters ?? [];
    const modalityFilters = request.modalityPolarityFilters ?? [];
    const postureAllowed =
      postureFilters.length === 0 ||
      (annotation !== undefined &&
        annotation.sourcePostures.some((posture) => postureFilters.includes(posture)));
    const modalityAllowed =
      modalityFilters.length === 0 ||
      (annotation !== undefined && modalityFilters.includes(annotation.modalityPolarity));
    return (
      passage.document.tenantId === request.tenantId &&
      corpusRootIds.has(passage.document.corpusRootId) &&
      selected.has(passage.document.documentId) &&
      postureAllowed &&
      modalityAllowed
    );
  });
}

function fuseStreams(
  exact: readonly PassageInput[],
  regex: readonly PassageInput[],
  semantic: readonly PassageInput[],
  maxPerDocument: number,
): RetrievedPassage[] {
  const streams = [
    { mode: "exact" as const, passages: exact },
    { mode: "regex" as const, passages: regex },
    { mode: "semantic" as const, passages: semantic },
  ];
  const byKey = new Map<
    string,
    { passage: PassageInput; score: number; signals: RetrievedPassage["signals"] }
  >();
  for (const stream of streams) {
    for (const [index, passage] of stream.passages.entries()) {
      const key = `${passage.document.documentId}:${passage.excerptHash}`;
      const current = byKey.get(key) ?? { passage, score: 0, signals: [] };
      current.passage = mergePassageContributions(current.passage, passage);
      const rank = index + 1;
      current.score += independentEvidenceWeight(passage) / (RRF_K + rank);
      current.signals.push({
        mode: stream.mode,
        rank,
        ...(passage.score === undefined ? {} : { score: passage.score }),
        explanation: passage.explanation,
      });
      if (stream.mode === "regex") current.score += ontologyBoost(passage);
      byKey.set(key, current);
    }
  }
  for (const candidate of byKey.values()) {
    candidate.score += transitionBoost(candidate.passage);
  }
  const ranked = [...byKey.values()].sort(
    (left, right) => right.score - left.score || left.passage.id.localeCompare(right.passage.id),
  );
  const perDocument = new Map<string, number>();
  const accepted: RetrievedPassage[] = [];
  for (const candidate of ranked) {
    const documentId = candidate.passage.document.documentId;
    const count = perDocument.get(documentId) ?? 0;
    if (count >= maxPerDocument) continue;
    perDocument.set(documentId, count + 1);
    accepted.push(
      retrievedPassageSchema.parse({
        id: candidate.passage.id,
        document: candidate.passage.document,
        locator: candidate.passage.locator,
        excerpt: candidate.passage.excerpt,
        excerptHash: candidate.passage.excerptHash,
        ...(candidate.passage.normalizedCharacterStart === undefined
          ? {}
          : { normalizedCharacterStart: candidate.passage.normalizedCharacterStart }),
        ...(candidate.passage.normalizedCharacterEnd === undefined
          ? {}
          : { normalizedCharacterEnd: candidate.passage.normalizedCharacterEnd }),
        ...(candidate.passage.openaiFileId === undefined
          ? {}
          : { openaiFileId: candidate.passage.openaiFileId }),
        ...(candidate.passage.vectorStoreId === undefined
          ? {}
          : { vectorStoreId: candidate.passage.vectorStoreId }),
        signals: candidate.signals,
        regexContributions: candidate.passage.regexContributions ?? [],
        transitionContributions: candidate.passage.transitionContributions ?? [],
        relationContributions: candidate.passage.relationContributions ?? [],
        fusedRank: accepted.length + 1,
      }),
    );
  }
  return accepted;
}

function mergePassageContributions(primary: PassageInput, incoming: PassageInput): PassageInput {
  const regexByKey = new Map(
    [...(primary.regexContributions ?? []), ...(incoming.regexContributions ?? [])].map(
      (contribution) => [
        `${contribution.canonicalTerm}:${contribution.surfaceForm}:${contribution.scope}:${contribution.origin ?? "corpus_database"}`,
        contribution,
      ],
    ),
  );
  const transitionByKey = new Map(
    [...(primary.transitionContributions ?? []), ...(incoming.transitionContributions ?? [])].map(
      (contribution) => [
        `${contribution.pattern}:${contribution.observable}:${contribution.evidenceSpan}`,
        contribution,
      ],
    ),
  );
  const relationByKey = new Map(
    [...(primary.relationContributions ?? []), ...(incoming.relationContributions ?? [])].map(
      (contribution) => [contribution.relationId, contribution],
    ),
  );
  return {
    ...primary,
    regexContributions: [...regexByKey.values()],
    transitionContributions: [...transitionByKey.values()],
    relationContributions: [...relationByKey.values()],
    independentEvidenceWeight: Math.min(
      independentEvidenceWeight(primary),
      independentEvidenceWeight(incoming),
    ),
    ...(primary.contextualAnnotation
      ? { contextualAnnotation: primary.contextualAnnotation }
      : incoming.contextualAnnotation
        ? { contextualAnnotation: incoming.contextualAnnotation }
        : {}),
    ...(primary.normalizedCharacterStart !== undefined
      ? { normalizedCharacterStart: primary.normalizedCharacterStart }
      : incoming.normalizedCharacterStart === undefined
        ? {}
        : { normalizedCharacterStart: incoming.normalizedCharacterStart }),
    ...(primary.normalizedCharacterEnd !== undefined
      ? { normalizedCharacterEnd: primary.normalizedCharacterEnd }
      : incoming.normalizedCharacterEnd === undefined
        ? {}
        : { normalizedCharacterEnd: incoming.normalizedCharacterEnd }),
  };
}

export function independentEvidenceWeight(
  passage: Pick<PassageInput, "independentEvidenceWeight">,
): number {
  const weight = passage.independentEvidenceWeight ?? 1;
  return Number.isFinite(weight) && weight > 0 && weight <= 1 ? weight : 1;
}

function ontologyBoost(passage: PassageInput): number {
  const contributions = passage.regexContributions ?? [];
  const strong = contributions.filter(
    (contribution) => !contribution.ambiguous || contribution.anchored,
  ).length;
  return Math.min(MAX_ONTOLOGY_BOOST, strong * 0.003);
}

function transitionBoost(passage: PassageInput): number {
  const count = passage.transitionContributions?.length ?? 0;
  return Math.min(MAX_TRANSITION_BOOST, count * 0.003);
}
