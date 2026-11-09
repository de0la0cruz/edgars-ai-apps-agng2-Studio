import type {
  DocumentIdentity,
  ExactSearch,
  RegexContribution,
  RelationContribution,
  RetrievedPassage,
  SourceLocator,
  TransitionContribution,
} from "@agng/shared";

import type { ContextualStatusAnnotation } from "./contextual-status.js";

export const CORPUS17_QUERY_EXPANSION_PROFILE = "corpus17-critical-v1" as const;

export interface SearchableDocument {
  identity: DocumentIdentity;
  filename: string;
  normalizedPath: string;
  modifiedAt: string;
  tombstoned: boolean;
}

export interface DocumentCandidate {
  document: SearchableDocument;
  signals: string[];
  deterministicRank: number;
}

export type DocumentResolution =
  | { status: "not_found"; candidates: [] }
  | { status: "resolved"; document: SearchableDocument; candidates: [DocumentCandidate] }
  | { status: "ambiguous"; candidates: DocumentCandidate[] };

export interface PassageInput {
  id: string;
  document: DocumentIdentity;
  locator: SourceLocator;
  excerpt: string;
  excerptHash: string;
  normalizedCharacterStart?: number;
  normalizedCharacterEnd?: number;
  openaiFileId?: string;
  vectorStoreId?: string;
  rank: number;
  score?: number;
  explanation: string;
  regexContributions?: RegexContribution[];
  transitionContributions?: TransitionContribution[];
  relationContributions?: RelationContribution[];
  independentEvidenceWeight?: number;
  contextualAnnotation?: ContextualStatusAnnotation;
}

export interface SemanticSearchRequest {
  tenantId: string;
  corpusRootId: string;
  corpusRootIds?: readonly string[];
  selectedDocumentIds: readonly string[];
  query: string;
  maxResults: number;
  scoreThreshold: number;
  signal?: AbortSignal;
}

export interface SemanticPassageProvider {
  search(request: SemanticSearchRequest): Promise<PassageInput[]>;
}

export interface ExactPassageProvider {
  searchPassages(request: SemanticSearchRequest, metadata: ExactSearch): Promise<PassageInput[]>;
}

export interface RegexPassageProvider {
  searchPassages(
    request: SemanticSearchRequest,
    options: { scope: string; categories: readonly string[] },
  ): Promise<PassageInput[]>;
}

export interface CorpusRetrievalRequest extends SemanticSearchRequest {
  metadata: ExactSearch;
  regexScope: string;
  regexCategories: readonly string[];
  sourcePostureFilters?: readonly string[];
  modalityPolarityFilters?: readonly string[];
  queryExpansionProfile?: string;
  maxPerDocument: number;
}

export interface CorpusRetrievalResult {
  passages: RetrievedPassage[];
  contributors: {
    exact: number;
    regex: number;
    semantic: number;
  };
  contextualAnnotations: Record<string, ContextualStatusAnnotation>;
  searchedDocumentIds: string[];
}
