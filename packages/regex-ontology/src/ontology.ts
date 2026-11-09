import { createHash } from "node:crypto";

import type { SourceLocator } from "@agng/shared";

import {
  loadDefaultCalibrationOverlays,
  normalizeCalibrationSurface,
  type CalibrationOverlay,
  type LoadedCalibrationOverlay,
} from "./calibration.js";
import type { LoadedOntology } from "./loader.js";
import {
  REGEX_SCOPES,
  regexScopeSchema,
  type OntologyDatabase,
  type RegexScope,
} from "./schema.js";
import {
  loadDefaultSourceFolderOverlays,
  normalizeSourceFolderSurface,
  type LoadedSourceFolderOverlay,
  type SourceFolderOverlay,
} from "./source-folder.js";
import {
  loadDefaultTerminologyComponents,
  terminologyComponentIdentity,
  terminologyLexicalTerms,
  type LoadedTerminologyComponent,
  type OntologyComponentIdentity,
  type TerminologyLexicalTerm,
} from "./terminology.js";

export const DEFAULT_REGEX_SCOPE: RegexScope = "recommended_high_specificity_alternation";
export const AMBIGUOUS_TERMS = new Set(["field", "real", "good", "mode", "trace", "register"]);
export const SYSTEM_ANCHORS = ["AG:NG", "para-real", "topologicratic", "monad", "archive"] as const;

const MAX_MATCH_INPUT_CHARACTERS = 5_000_000;
const MAX_CONTROLLED_REGEX_SOURCE_CHARACTERS = 300_000;
const DEFAULT_CONTEXT_CHARACTERS = 180;
const DASHES_PATTERN = /[-‐‑‒–—]/gu;
const WHITESPACE_PATTERN = /\s+/gu;

export interface MatchDocumentContext {
  documentId: string;
  revisionId: string;
}

export interface OntologyMatchOptions extends MatchDocumentContext {
  scope?: RegexScope;
  categories?: readonly string[];
  contextCharacters?: number;
  maxInputCharacters?: number;
}

export interface OntologyMatch {
  canonicalTerm: string;
  matchedSurfaceForm: string;
  relationship: "canonical" | "alias" | "inflection";
  category: string;
  scope: RegexScope | `category:${string}`;
  documentId: string;
  revisionId: string;
  characterStart: number;
  characterEnd: number;
  locator: SourceLocator;
  context: string;
  /** Trusted normalized Markdown context for persistence; never display without marker stripping. */
  normalizedContext?: string;
  contextCharacterStart?: number;
  contextCharacterEnd?: number;
  ambiguous: boolean;
  anchored: boolean;
  origin:
    | "corpus_database"
    | "calibration_addendum"
    | "seed_terminology"
    | "critical_correction"
    | "source_folder_calibration";
  ontologyVersion: string;
  overlayId?: string;
  overlayVersion?: string;
  overlayChecksum?: string;
  overlayRationale?: string;
  componentId?: string;
  componentKind?: OntologyComponentIdentity["kind"];
  stableConceptId?: string;
  conceptRoles?: readonly string[];
  matchRanking?: "low" | "low_without_anchor" | "normal" | "source_local";
  specificity: "base" | "high";
  overlayBoostEligible: boolean;
}

interface SurfaceMetadata {
  canonicalTerm: string;
  relationship: OntologyMatch["relationship"];
  categories: string[];
  origin: OntologyMatch["origin"];
  ontologyVersion: string;
  overlayId?: string;
  overlayVersion?: string;
  overlayChecksum?: string;
  overlayRationale?: string;
  componentId?: string;
  componentKind?: OntologyComponentIdentity["kind"];
  stableConceptId?: string;
  conceptRoles?: string[];
  matchRanking?: "low" | "low_without_anchor" | "normal" | "source_local";
  requiresAnchor?: boolean;
  specificity: OntologyMatch["specificity"];
}

interface RawMatch {
  start: number;
  end: number;
  surface: string;
  category?: string;
}

interface StructuralMarker<T> {
  offset: number;
  value: T;
}

interface CompiledRuntime {
  scopes: ReadonlyMap<RegexScope, RegExp>;
  categories: ReadonlyMap<string, RegExp>;
}

export interface RegexOntologyOptions {
  /** Undefined loads the manifest's default-enabled overlays; [] explicitly disables overlays. */
  overlays?: readonly LoadedCalibrationOverlay[];
  /** Undefined loads default terminology components; [] explicitly disables terminology layers. */
  terminologyComponents?: readonly LoadedTerminologyComponent[];
  /** Undefined loads the 291-file source-folder overlay; [] explicitly disables it. */
  sourceFolderOverlays?: readonly LoadedSourceFolderOverlay[];
}

const COMPILED_RUNTIME_CACHE = new Map<string, CompiledRuntime>();

export class RegexOntology {
  readonly canonicalSystemName: string;
  readonly canonicalAcronym: string;
  readonly checksum: string;
  readonly baseChecksum: string;
  readonly runtimeChecksum: string;
  readonly compiledCacheKey: string;
  readonly overlayChecksums: readonly string[];
  readonly overlays: readonly CalibrationOverlay[];
  readonly sourceFolderOverlays: readonly SourceFolderOverlay[];
  readonly sourceFolderChecksums: readonly string[];
  readonly terminologyComponents: readonly LoadedTerminologyComponent[];
  readonly terminologyComponentIdentities: readonly OntologyComponentIdentity[];
  readonly componentChecksums: readonly string[];
  readonly categories: readonly string[];
  readonly scopes = REGEX_SCOPES;
  readonly database: OntologyDatabase;

  private readonly compiledScopes: ReadonlyMap<RegexScope, RegExp>;
  private readonly compiledCategories: ReadonlyMap<string, RegExp>;
  private readonly surfaceMetadata = new Map<string, SurfaceMetadata>();

  constructor(loaded: LoadedOntology, options: RegexOntologyOptions = {}) {
    const loadedOverlays = options.overlays ?? loadDefaultCalibrationOverlays(loaded.path);
    const loadedTerminology =
      options.terminologyComponents ?? loadDefaultTerminologyComponents(loaded.path);
    const loadedSourceFolder =
      options.sourceFolderOverlays ?? loadDefaultSourceFolderOverlays(loaded.path);
    validateTerminologyDependencies(loaded.checksum, loadedOverlays, loadedTerminology);
    validateOverlayCategories(loaded.checksum, loaded.database, loadedOverlays);
    validateTerminologyCategories(loaded.database, loadedTerminology);
    validateSourceFolderCategories(loaded.database, loadedSourceFolder);
    this.database = loaded.database;
    this.checksum = loaded.checksum;
    this.baseChecksum = loaded.checksum;
    this.overlayChecksums = Object.freeze(loadedOverlays.map((overlay) => overlay.checksum));
    this.overlays = Object.freeze(loadedOverlays.map((overlay) => overlay.overlay));
    this.sourceFolderChecksums = Object.freeze(
      loadedSourceFolder.map((overlay) => overlay.checksum),
    );
    this.sourceFolderOverlays = Object.freeze(loadedSourceFolder.map((overlay) => overlay.overlay));
    this.terminologyComponents = Object.freeze([...loadedTerminology]);
    this.terminologyComponentIdentities = Object.freeze(
      loadedTerminology.map(terminologyComponentIdentity),
    );
    this.componentChecksums = Object.freeze([
      loaded.checksum,
      ...this.overlayChecksums,
      ...this.terminologyComponentIdentities.map((component) => component.checksum),
      ...this.sourceFolderChecksums,
    ]);
    this.runtimeChecksum = runtimeChecksum(
      loaded.checksum,
      loadedOverlays,
      loadedTerminology,
      loadedSourceFolder,
    );
    this.compiledCacheKey = this.runtimeChecksum;
    this.canonicalSystemName = loaded.database.canonical_system_name;
    this.canonicalAcronym = loaded.database.canonical_acronym;
    this.categories = Object.freeze(Object.keys(loaded.database.categories));
    this.indexSurfaceMetadata(
      loaded.schemaVersion,
      loadedOverlays,
      loadedTerminology,
      loadedSourceFolder,
    );
    const compiled = compileRuntime(
      loaded.database,
      loadedOverlays,
      loadedTerminology,
      loadedSourceFolder,
      this.runtimeChecksum,
    );
    this.compiledScopes = compiled.scopes;
    this.compiledCategories = compiled.categories;
  }

  match(input: string, options: OntologyMatchOptions): OntologyMatch[] {
    const scope = regexScopeSchema.parse(options.scope ?? DEFAULT_REGEX_SCOPE);
    const maximum = options.maxInputCharacters ?? MAX_MATCH_INPUT_CHARACTERS;
    if (input.length > maximum) {
      throw new RangeError(`Ontology input exceeds the ${maximum}-character safety limit.`);
    }
    const contextCharacters = Math.min(
      Math.max(options.contextCharacters ?? DEFAULT_CONTEXT_CHARACTERS, 40),
      1_000,
    );
    const categories = this.validateCategories(options.categories ?? []);
    const rawMatches =
      categories.length > 0
        ? this.collectCategoryMatches(input, categories)
        : this.collectMatches(input, this.compiledScopes.get(scope) ?? missingCompiled(scope));
    const lineStarts = collectLineStarts(input);
    const structuralMarkers = collectStructuralMarkers(input);

    return rawMatches.map((match) => {
      const metadata = this.resolveSurface(match.surface, match.category);
      const category =
        match.category ??
        metadata.categories.find((value) => categories.includes(value)) ??
        metadata.categories[0] ??
        "uncategorized";
      const normalizedTerm = normalizeLookup(metadata.canonicalTerm);
      const ambiguous = AMBIGUOUS_TERMS.has(normalizedTerm) || metadata.requiresAnchor === true;
      const anchored = !ambiguous || hasNearbyAnchor(input, match.start, match.end);
      const context = boundedContext(input, match.start, match.end, contextCharacters);
      return {
        canonicalTerm: metadata.canonicalTerm,
        matchedSurfaceForm: match.surface,
        relationship: metadata.relationship,
        category,
        scope,
        documentId: options.documentId,
        revisionId: options.revisionId,
        characterStart: match.start,
        characterEnd: match.end,
        locator: locateMatch(
          lineStarts,
          structuralMarkers.headings,
          structuralMarkers.pages,
          match.start,
          match.end,
        ),
        context: context.text,
        contextCharacterStart: context.start,
        contextCharacterEnd: context.end,
        ambiguous,
        anchored,
        origin: metadata.origin,
        ontologyVersion: metadata.ontologyVersion,
        ...(metadata.overlayId === undefined ? {} : { overlayId: metadata.overlayId }),
        ...(metadata.overlayVersion === undefined
          ? {}
          : { overlayVersion: metadata.overlayVersion }),
        ...(metadata.overlayChecksum === undefined
          ? {}
          : { overlayChecksum: metadata.overlayChecksum }),
        ...(metadata.overlayRationale === undefined
          ? {}
          : { overlayRationale: metadata.overlayRationale }),
        ...(metadata.componentId === undefined ? {} : { componentId: metadata.componentId }),
        ...(metadata.componentKind === undefined ? {} : { componentKind: metadata.componentKind }),
        ...(metadata.stableConceptId === undefined
          ? {}
          : { stableConceptId: metadata.stableConceptId }),
        ...(metadata.conceptRoles === undefined
          ? {}
          : { conceptRoles: Object.freeze([...metadata.conceptRoles]) }),
        ...(metadata.matchRanking === undefined ? {} : { matchRanking: metadata.matchRanking }),
        specificity: metadata.specificity,
        overlayBoostEligible:
          metadata.origin !== "corpus_database" &&
          (!ambiguous || anchored || categories.length > 0),
      } satisfies OntologyMatch;
    });
  }

  private indexSurfaceMetadata(
    baseVersion: string,
    loadedOverlays: readonly LoadedCalibrationOverlay[],
    loadedTerminology: readonly LoadedTerminologyComponent[],
    loadedSourceFolder: readonly LoadedSourceFolderOverlay[],
  ): void {
    const baseConceptIds = baseConceptIdentities(this.database, this.baseChecksum);
    for (const [category, terms] of Object.entries(this.database.categories)) {
      for (const term of terms) {
        this.addSurface(term, term, "canonical", category, {
          origin: "corpus_database",
          ontologyVersion: baseVersion,
          stableConceptId: requireBaseConceptIdentity(baseConceptIds, term),
          specificity: "base",
        });
      }
    }
    for (const [label, aliases] of Object.entries(this.database.canonical_alias_map)) {
      const relationship = label.includes("[inflection]") ? "inflection" : "alias";
      const labelTerm = label.replace(/\s+\[(?:all-caps\s+)?inflection\]$/u, "");
      const canonicalTerm =
        relationship === "inflection" ? this.database.canonical_system_name : labelTerm;
      for (const alias of aliases) {
        const aliasRelationship =
          relationship === "inflection"
            ? "inflection"
            : alias === labelTerm
              ? "canonical"
              : relationship;
        const categories = this.categoriesForSurface(labelTerm, alias);
        for (const category of categories) {
          this.addSurface(alias, canonicalTerm, aliasRelationship, category, {
            origin: "corpus_database",
            ontologyVersion: baseVersion,
            stableConceptId: requireBaseConceptIdentity(baseConceptIds, canonicalTerm),
            specificity: "base",
          });
        }
      }
    }
    for (const loaded of loadedOverlays) {
      for (const [termIndex, term] of loaded.overlay.terms.entries()) {
        for (const surface of term.surface_forms) {
          for (const category of term.categories) {
            this.addSurface(surface.value, term.canonical_term, surface.relationship, category, {
              origin: "calibration_addendum",
              ontologyVersion: loaded.overlay.overlay_version,
              overlayId: loaded.overlay.overlay_id,
              overlayVersion: loaded.overlay.overlay_version,
              overlayChecksum: loaded.checksum,
              overlayRationale: term.rationale,
              componentId: loaded.overlay.overlay_id,
              stableConceptId: `${loaded.checksum}#/terms/${termIndex}`,
              conceptRoles: [],
              matchRanking: "normal",
              specificity: term.specificity,
            });
          }
        }
      }
    }
    for (const term of terminologyLexicalTerms(loadedTerminology)) {
      for (const surface of term.surfaces) {
        for (const category of term.categories) {
          this.addSurface(
            surface,
            term.canonicalTerm,
            surface === term.canonicalTerm ? "canonical" : "alias",
            category,
            {
              origin: term.origin,
              ontologyVersion: term.component.version,
              overlayId: term.component.id,
              overlayVersion: term.component.version,
              overlayChecksum: term.component.checksum,
              overlayRationale: term.rationale,
              componentId: term.component.id,
              componentKind: term.component.kind,
              stableConceptId: term.stableId,
              conceptRoles: [...term.roles],
              matchRanking: term.ranking,
              requiresAnchor: term.requiresAnchor,
              specificity: "high",
            },
            term.mergeIntoBase,
            term.replaceBlockedAliasSurface,
          );
        }
      }
    }
    for (const loaded of loadedSourceFolder) {
      for (const [termIndex, term] of loaded.overlay.terms.entries()) {
        for (const surface of term.surface_forms) {
          for (const category of term.categories) {
            this.addSurface(
              surface.value,
              term.canonical_term,
              surface.relationship,
              category,
              {
                origin: "source_folder_calibration",
                ontologyVersion: loaded.overlay.overlay_version,
                overlayId: loaded.overlay.overlay_id,
                overlayVersion: loaded.overlay.overlay_version,
                overlayChecksum: loaded.checksum,
                overlayRationale: term.rationale,
                componentId: loaded.overlay.overlay_id,
                stableConceptId: `${loaded.checksum}#/terms/${termIndex}`,
                conceptRoles: [],
                matchRanking: term.match_policy.ranking,
                requiresAnchor: term.match_policy.requires_system_anchor,
                specificity: term.specificity,
              },
              term.merge_into_existing,
            );
          }
        }
      }
    }
  }

  private addSurface(
    surface: string,
    canonicalTerm: string,
    relationship: OntologyMatch["relationship"],
    category: string,
    provenance: Omit<SurfaceMetadata, "canonicalTerm" | "relationship" | "categories">,
    explicitMerge = false,
    replaceBlockedAliasSurface = false,
  ): void {
    const key = normalizeLookup(surface);
    const existing = this.surfaceMetadata.get(key);
    if (!existing) {
      this.surfaceMetadata.set(key, {
        canonicalTerm,
        relationship,
        categories: [category],
        ...provenance,
      });
    } else {
      if (replaceBlockedAliasSurface) {
        this.surfaceMetadata.set(key, {
          canonicalTerm,
          relationship,
          categories: [...new Set([...existing.categories, category])],
          ...provenance,
        });
        return;
      }
      if (existing.origin !== provenance.origin && !explicitMerge) {
        throw new Error(`Calibration surface collides with immutable base vocabulary: ${surface}.`);
      }
      if (explicitMerge) {
        if (!existing.categories.includes(category)) existing.categories.push(category);
        if (provenance.componentId !== undefined) existing.componentId = provenance.componentId;
        if (provenance.componentKind !== undefined) {
          existing.componentKind = provenance.componentKind;
        }
        if (provenance.stableConceptId !== undefined) {
          existing.stableConceptId = provenance.stableConceptId;
        }
        existing.conceptRoles = [
          ...new Set([...(existing.conceptRoles ?? []), ...(provenance.conceptRoles ?? [])]),
        ];
        if (
          existing.origin !== "calibration_addendum" &&
          provenance.overlayChecksum !== undefined
        ) {
          existing.overlayChecksum = provenance.overlayChecksum;
        }
        if (existing.origin !== "calibration_addendum" && provenance.overlayVersion !== undefined) {
          existing.overlayVersion = provenance.overlayVersion;
        }
        if (
          existing.origin !== "calibration_addendum" &&
          provenance.overlayRationale !== undefined
        ) {
          existing.overlayRationale = provenance.overlayRationale;
        }
        if (provenance.matchRanking !== undefined) {
          existing.matchRanking = provenance.matchRanking;
        }
        existing.requiresAnchor =
          existing.requiresAnchor === true || provenance.requiresAnchor === true;
        return;
      }
      if (
        (existing.relationship === "canonical" && relationship !== "canonical") ||
        (existing.relationship === "alias" && relationship === "inflection")
      ) {
        existing.canonicalTerm = canonicalTerm;
        existing.relationship = relationship;
      }
      if (!existing.categories.includes(category)) existing.categories.push(category);
    }
  }

  private categoriesForSurface(canonicalTerm: string, alias: string): string[] {
    const keys = new Set([normalizeLookup(canonicalTerm), normalizeLookup(alias)]);
    const categories = Object.entries(this.database.categories)
      .filter(([, terms]) => terms.some((term) => keys.has(normalizeLookup(term))))
      .map(([category]) => category);
    return categories.length > 0 ? categories : ["system_names_and_operators"];
  }

  private resolveSurface(surface: string, category?: string): SurfaceMetadata {
    const normalized = normalizeLookup(surface);
    const direct =
      this.surfaceMetadata.get(normalized) ??
      this.surfaceMetadata.get(normalized.replaceAll("-", " ")) ??
      this.surfaceMetadata.get(normalized.replaceAll(" ", "-"));
    if (direct) return direct;
    return {
      canonicalTerm: surface,
      relationship: "canonical",
      categories: category ? [category] : ["uncategorized"],
      origin: "corpus_database",
      ontologyVersion: "2026-07-13",
      specificity: "base",
    };
  }

  private validateCategories(categories: readonly string[]): string[] {
    const unique = [...new Set(categories)];
    for (const category of unique) {
      if (!this.compiledCategories.has(category)) {
        throw new Error(`Unknown ontology category: ${category}`);
      }
    }
    return unique;
  }

  private collectCategoryMatches(input: string, categories: readonly string[]): RawMatch[] {
    const all = categories.flatMap((category) =>
      this.collectMatches(
        input,
        this.compiledCategories.get(category) ?? missingCompiled(category),
      ).map((match) => ({ ...match, category })),
    );
    all.sort(
      (left, right) => left.start - right.start || right.end - left.end || left.end - right.end,
    );
    const accepted: RawMatch[] = [];
    for (const candidate of all) {
      const previous = accepted.at(-1);
      if (!previous || candidate.start >= previous.end) accepted.push(candidate);
    }
    return accepted.sort((left, right) => left.start - right.start);
  }

  private collectMatches(input: string, regex: RegExp): RawMatch[] {
    const matches: RawMatch[] = [];
    regex.lastIndex = 0;
    try {
      let match: RegExpExecArray | null;
      while ((match = regex.exec(input)) !== null) {
        const surface = match[0];
        matches.push({ start: match.index, end: match.index + surface.length, surface });
        if (surface.length === 0) regex.lastIndex += 1;
      }
    } finally {
      regex.lastIndex = 0;
    }
    return matches;
  }
}

function baseConceptIdentities(
  database: OntologyDatabase,
  baseChecksum: string,
): ReadonlyMap<string, string> {
  const identities = new Map<string, string>();
  for (const [category, terms] of Object.entries(database.categories)) {
    terms.forEach((term, index) => {
      const key = normalizeLookup(term);
      if (!identities.has(key)) {
        identities.set(key, `${baseChecksum}#/categories/${escapeJsonPointer(category)}/${index}`);
      }
    });
  }
  for (const label of Object.keys(database.canonical_alias_map)) {
    const relationship = label.includes("[inflection]") ? "inflection" : "alias";
    const labelTerm = label.replace(/\s+\[(?:all-caps\s+)?inflection\]$/u, "");
    const canonicalTerm =
      relationship === "inflection" ? database.canonical_system_name : labelTerm;
    const key = normalizeLookup(canonicalTerm);
    if (!identities.has(key)) {
      identities.set(key, `${baseChecksum}#/canonical_alias_map/${escapeJsonPointer(label)}`);
    }
  }
  return identities;
}

function escapeJsonPointer(value: string): string {
  return value.replaceAll("~", "~0").replaceAll("/", "~1");
}

function requireBaseConceptIdentity(identities: ReadonlyMap<string, string>, term: string): string {
  const identity = identities.get(normalizeLookup(term));
  if (!identity) throw new Error(`Missing immutable-base concept locator for ${term}.`);
  return identity;
}

export function getCompiledOntologyCacheEntryCount(): number {
  return COMPILED_RUNTIME_CACHE.size;
}

function validateOverlayCategories(
  baseChecksum: string,
  database: OntologyDatabase,
  loadedOverlays: readonly LoadedCalibrationOverlay[],
): void {
  const validCategories = new Set(Object.keys(database.categories));
  for (const loaded of loadedOverlays) {
    if (loaded.overlay.base_database_sha256 !== baseChecksum) {
      throw new Error(
        `Calibration overlay ${loaded.overlay.overlay_id} targets a different base database.`,
      );
    }
    for (const term of loaded.overlay.terms) {
      for (const category of term.categories) {
        if (!validCategories.has(category)) {
          throw new Error(
            `Calibration term ${term.canonical_term} names unknown base category ${category}.`,
          );
        }
      }
    }
  }
}

function validateTerminologyCategories(
  database: OntologyDatabase,
  components: readonly LoadedTerminologyComponent[],
): void {
  const validCategories = new Set(Object.keys(database.categories));
  for (const term of terminologyLexicalTerms(components)) {
    for (const category of term.categories) {
      if (!validCategories.has(category)) {
        throw new Error(
          `Terminology concept ${term.stableId} names unknown base category ${category}.`,
        );
      }
    }
  }
}

function validateTerminologyDependencies(
  baseChecksum: string,
  overlays: readonly LoadedCalibrationOverlay[],
  components: readonly LoadedTerminologyComponent[],
): void {
  const available = new Set([
    `base:${baseChecksum}`,
    ...overlays.map(
      (overlay) =>
        `overlay:${overlay.overlay.overlay_id}:${overlay.overlay.overlay_version}:${overlay.checksum}`,
    ),
    ...components.map(
      (component) =>
        `component:${component.entry.component_id}:${component.entry.component_version}:${component.checksum}`,
    ),
  ]);
  for (const component of components) {
    for (const dependency of component.entry.depends_on) {
      if (!available.has(dependency)) {
        throw new Error(
          `Terminology component ${component.entry.component_id} dependency is unavailable: ${dependency}.`,
        );
      }
    }
  }
}

function runtimeChecksum(
  baseChecksum: string,
  loadedOverlays: readonly LoadedCalibrationOverlay[],
  terminologyComponents: readonly LoadedTerminologyComponent[],
  sourceFolderOverlays: readonly LoadedSourceFolderOverlay[] = [],
): string {
  const identity = [
    `base:${baseChecksum}`,
    ...loadedOverlays.map(
      (loaded) =>
        `overlay:${loaded.overlay.overlay_id}:${loaded.overlay.overlay_version}:${loaded.checksum}`,
    ),
    ...terminologyComponents.map(
      (loaded) =>
        `terminology:${loaded.entry.component_kind}:${loaded.entry.component_id}:${loaded.entry.component_version}:${loaded.checksum}`,
    ),
    ...sourceFolderOverlays.map(
      (loaded) =>
        `source-folder:${loaded.overlay.overlay_id}:${loaded.overlay.overlay_version}:${loaded.checksum}`,
    ),
  ].join("\n");
  return createHash("sha256").update(identity).digest("hex");
}

function compileRuntime(
  database: OntologyDatabase,
  loadedOverlays: readonly LoadedCalibrationOverlay[],
  terminologyComponents: readonly LoadedTerminologyComponent[],
  sourceFolderOverlays: readonly LoadedSourceFolderOverlay[],
  cacheKey: string,
): CompiledRuntime {
  const cached = COMPILED_RUNTIME_CACHE.get(cacheKey);
  if (cached) return cached;

  const wrapper = database.regex.javascript_unicode_wrapper;
  const scopes = new Map<RegexScope, RegExp>();
  for (const scope of REGEX_SCOPES) {
    const overlayPatterns = collectOverlayPatterns(loadedOverlays, (term) =>
      term.scopes.includes(scope),
    );
    const terminologyPatterns = collectTerminologyPatterns(terminologyComponents, (term) =>
      term.scopes.includes(scope),
    );
    const sourceFolderPatterns = collectSourceFolderPatterns(sourceFolderOverlays, (term) =>
      term.scopes.includes(scope),
    );
    const alternation = combineAlternations(database.regex[scope], [
      ...sourceFolderPatterns,
      ...overlayPatterns,
      ...terminologyPatterns,
    ]);
    scopes.set(scope, compileControlledRegex(wrapper.replace("ALTERNATION", alternation)));
  }

  const categories = new Map<string, RegExp>();
  for (const [category, baseAlternation] of Object.entries(database.regex_by_category)) {
    const overlayPatterns = collectOverlayPatterns(loadedOverlays, (term) =>
      term.categories.includes(category),
    );
    const terminologyPatterns = collectTerminologyPatterns(terminologyComponents, (term) =>
      term.categories.includes(category),
    );
    const sourceFolderPatterns = collectSourceFolderPatterns(sourceFolderOverlays, (term) =>
      term.categories.includes(category),
    );
    const alternation = combineAlternations(baseAlternation, [
      ...sourceFolderPatterns,
      ...overlayPatterns,
      ...terminologyPatterns,
    ]);
    categories.set(category, compileControlledRegex(wrapper.replace("ALTERNATION", alternation)));
  }

  const compiled = { scopes, categories } satisfies CompiledRuntime;
  COMPILED_RUNTIME_CACHE.set(cacheKey, compiled);
  return compiled;
}

function collectTerminologyPatterns(
  components: readonly LoadedTerminologyComponent[],
  accepts: (term: TerminologyLexicalTerm) => boolean,
): string[] {
  const surfaces = terminologyLexicalTerms(components)
    .filter(accepts)
    .flatMap((term) => term.surfaces);
  surfaces.sort(
    (left, right) =>
      normalizeCalibrationSurface(right).length - normalizeCalibrationSurface(left).length ||
      left.localeCompare(right),
  );
  return [...new Set(surfaces.map(surfaceToControlledPattern))];
}

function collectSourceFolderPatterns(
  loadedOverlays: readonly LoadedSourceFolderOverlay[],
  accepts: (term: SourceFolderOverlay["terms"][number]) => boolean,
): string[] {
  const surfaces = loadedOverlays.flatMap((loaded) =>
    loaded.overlay.terms
      .filter(accepts)
      .flatMap((term) => term.surface_forms.map((surface) => surface.value)),
  );
  surfaces.sort(
    (left, right) =>
      normalizeSourceFolderSurface(right).length - normalizeSourceFolderSurface(left).length ||
      left.localeCompare(right),
  );
  return [...new Set(surfaces.map(surfaceToControlledPattern))];
}

function validateSourceFolderCategories(
  database: OntologyDatabase,
  overlays: readonly LoadedSourceFolderOverlay[],
): void {
  const allowed = new Set(Object.keys(database.categories));
  for (const loaded of overlays) {
    for (const term of loaded.overlay.terms) {
      for (const category of term.categories) {
        if (!allowed.has(category)) {
          throw new Error(
            `Source-folder overlay ${loaded.overlay.overlay_id} uses unknown category ${category}.`,
          );
        }
      }
    }
  }
}

function collectOverlayPatterns(
  loadedOverlays: readonly LoadedCalibrationOverlay[],
  accepts: (term: CalibrationOverlay["terms"][number]) => boolean,
): string[] {
  const surfaces = loadedOverlays.flatMap((loaded) =>
    loaded.overlay.terms
      .filter(accepts)
      .flatMap((term) => term.surface_forms.map((surface) => surface.value)),
  );
  surfaces.sort(
    (left, right) =>
      normalizeCalibrationSurface(right).length - normalizeCalibrationSurface(left).length ||
      left.localeCompare(right),
  );
  return [...new Set(surfaces.map(surfaceToControlledPattern))];
}

function combineAlternations(baseAlternation: string, overlayPatterns: readonly string[]): string {
  if (overlayPatterns.length === 0) return baseAlternation;
  return `(?:${overlayPatterns.join("|")}|${baseAlternation})`;
}

function surfaceToControlledPattern(surface: string): string {
  const normalized = surface.normalize("NFKC");
  let source = "";
  for (let index = 0; index < normalized.length; index += 1) {
    const character = normalized[index] ?? "";
    if (/\s/u.test(character) || /[-‐‑‒–—]/u.test(character)) {
      while (
        index + 1 < normalized.length &&
        (/\s/u.test(normalized[index + 1] ?? "") || /[-‐‑‒–—]/u.test(normalized[index + 1] ?? ""))
      ) {
        index += 1;
      }
      source += "(?:\\s+|[-‐‑‒–—])";
      continue;
    }
    source += escapeRegexCharacter(character);
  }
  return source;
}

function escapeRegexCharacter(character: string): string {
  return /[\\^$.*+?()[\]{}|]/u.test(character) ? `\\${character}` : character;
}

function compileControlledRegex(source: string): RegExp {
  if (source.length > MAX_CONTROLLED_REGEX_SOURCE_CHARACTERS) {
    throw new Error("Controlled ontology regex exceeds safety budget.");
  }
  if (/\\[1-9]/u.test(source))
    throw new Error("Backreferences are not allowed in ontology regexes.");
  return new RegExp(source, "giu");
}

function missingCompiled(name: string): never {
  throw new Error(`Ontology expression was not compiled: ${name}`);
}

function normalizeLookup(value: string): string {
  return value
    .normalize("NFKC")
    .replace(DASHES_PATTERN, "-")
    .replace(WHITESPACE_PATTERN, " ")
    .trim()
    .toLocaleLowerCase("en-US");
}

function hasNearbyAnchor(input: string, start: number, end: number): boolean {
  const nearby = input.slice(Math.max(0, start - 240), Math.min(input.length, end + 240));
  const normalized = normalizeLookup(nearby);
  return SYSTEM_ANCHORS.some((anchor) => normalized.includes(normalizeLookup(anchor)));
}

function boundedContext(
  input: string,
  start: number,
  end: number,
  radius: number,
): { text: string; start: number; end: number } {
  const left = Math.max(0, start - radius);
  const right = Math.min(input.length, end + radius);
  return { text: input.slice(left, right), start: left, end: right };
}

function collectLineStarts(input: string): number[] {
  const starts = [0];
  for (let index = 0; index < input.length; index += 1) {
    if (input[index] === "\n") starts.push(index + 1);
  }
  return starts;
}

function locateMatch(
  lineStarts: readonly number[],
  headings: readonly StructuralMarker<string>[],
  pages: readonly StructuralMarker<number>[],
  start: number,
  end: number,
): SourceLocator {
  const lineStart = lineAtOffset(lineStarts, start);
  const lineEnd = lineAtOffset(lineStarts, Math.max(start, end - 1));
  const heading = markerBefore(headings, start);
  const page = markerBefore(pages, start);
  return {
    ...(page === undefined ? {} : { page }),
    ...(heading ? { heading } : {}),
    lineStart,
    lineEnd,
  };
}

function collectStructuralMarkers(input: string): {
  headings: StructuralMarker<string>[];
  pages: StructuralMarker<number>[];
} {
  const headings: StructuralMarker<string>[] = [];
  const pages: StructuralMarker<number>[] = [];
  for (const match of input.matchAll(/^#{1,6}\s+(.+)$/gmu)) {
    const value = match[1]?.trim();
    if (value) headings.push({ offset: match.index, value });
  }
  for (const match of input.matchAll(/(?:<!--\s*page:\s*|\[PAGE\s+)(\d+)(?:\s*-->|\])/gimu)) {
    const value = Number(match[1]);
    if (Number.isSafeInteger(value) && value > 0) pages.push({ offset: match.index, value });
  }
  return { headings, pages };
}

function markerBefore<T>(markers: readonly StructuralMarker<T>[], offset: number): T | undefined {
  let low = 0;
  let high = markers.length - 1;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    const markerOffset = markers[middle]?.offset ?? Number.POSITIVE_INFINITY;
    if (markerOffset <= offset) low = middle + 1;
    else high = middle - 1;
  }
  return high < 0 ? undefined : markers[high]?.value;
}

function lineAtOffset(lineStarts: readonly number[], offset: number): number {
  let low = 0;
  let high = lineStarts.length - 1;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    const value = lineStarts[middle] ?? 0;
    if (value <= offset) low = middle + 1;
    else high = middle - 1;
  }
  return high + 1;
}
