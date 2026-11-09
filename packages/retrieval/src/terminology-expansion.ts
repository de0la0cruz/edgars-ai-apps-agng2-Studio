import {
  CORPUS17_CORRECTION_COMPONENT_ID,
  CORPUS17_CORRECTION_SHA256,
  CORPUS17_CORRECTION_VERSION,
  corpus17BlockedAliasEdges,
  isBlockedAlias,
  loadDefaultTerminologyComponents,
  loadOntologyDatabase,
  normalizeTerminologySurface,
  terminologyLexicalTerms,
  type LoadedCorpus17Correction,
  type LoadedTerminologyComponent,
} from "@agng/regex-ontology";
import { sha256, type RelationContribution } from "@agng/shared";

import { CORPUS17_QUERY_EXPANSION_PROFILE } from "./types.js";

const NON_EXPANDING_PREDICATE = /^(?:is_not|does_not|must_not|not_|blocks$)/u;
const MAX_RELATION_EXPANSIONS = 12;
const MAX_QUERY_CHARACTERS = 8_000;

export interface Corpus17ExpandedQuery {
  profile: typeof CORPUS17_QUERY_EXPANSION_PROFILE;
  originalQuery: string;
  semanticQuery: string;
  relationContributions: RelationContribution[];
}

export function expandCorpus17Relations(query: string): Corpus17ExpandedQuery {
  const originalQuery = query.normalize("NFC").trim().slice(0, MAX_QUERY_CHARACTERS);
  const components = loadDefaultTerminologyComponents(loadOntologyDatabase().path);
  const correction = components.find(
    (component): component is LoadedCorpus17Correction => component.kind === "critical_correction",
  );
  if (!correction) {
    return {
      profile: CORPUS17_QUERY_EXPANSION_PROFILE,
      originalQuery,
      semanticQuery: originalQuery,
      relationContributions: [],
    };
  }
  const normalizedQuery = normalizeTerminologySurface(originalQuery);
  const relationContributions = correctionRuntimeRelations(correction, components)
    .filter((relation) =>
      includesBoundedPhrase(normalizedQuery, normalizeTerminologySurface(relation.source)),
    )
    .filter((relation) => !isBlockedAlias(components, relation.source, relation.target))
    .slice(0, MAX_RELATION_EXPANSIONS);
  const semanticQuery =
    relationContributions.length === 0
      ? originalQuery
      : `${originalQuery}\nSource-audited relation search variants: ${relationContributions
          .map((relation) => `${relation.source} ${relation.predicate} ${relation.target}`)
          .join("; ")}`.slice(0, MAX_QUERY_CHARACTERS);
  return {
    profile: CORPUS17_QUERY_EXPANSION_PROFILE,
    originalQuery,
    semanticQuery,
    relationContributions,
  };
}

export function passageRelationContributions(
  text: string,
  activated: readonly RelationContribution[],
): RelationContribution[] {
  const normalizedText = normalizeTerminologySurface(text.slice(0, MAX_QUERY_CHARACTERS));
  return activated.filter((relation) => {
    const endpoints = [
      relation.source,
      ...(relation.relationKind === "atomic_hyperedge"
        ? relation.target.split(" ⇄ ")
        : [relation.target]),
    ];
    return endpoints.some((endpoint) =>
      includesBoundedPhrase(normalizedText, normalizeTerminologySurface(endpoint)),
    );
  });
}

export function corpus17BlockedExpansionCount(): number {
  const components = loadDefaultTerminologyComponents(loadOntologyDatabase().path);
  return corpus17BlockedAliasEdges(components).length;
}

function correctionRuntimeRelations(
  correction: LoadedCorpus17Correction,
  components: readonly LoadedTerminologyComponent[],
): RelationContribution[] {
  const lexical = terminologyLexicalTerms(components);
  const raw = [
    ...correction.artifact.relation_updates.tranche_b,
    ...correction.artifact.relation_updates.tranche_c,
  ];
  const typedRelations = raw.flatMap((record, index) => {
    const source = firstString(record.source, record.subject);
    const predicate = firstString(record.relation, record.predicate);
    const target = firstString(record.target, record.object);
    if (!source || !predicate || !target || NON_EXPANDING_PREDICATE.test(predicate)) return [];
    return [
      {
        relationId: `corpus17-runtime:${index}:${shortIdentity(source, predicate, target)}`,
        source,
        predicate,
        target,
        sourceConceptId: resolveConceptId(source, lexical),
        targetConceptId: resolveConceptId(target, lexical),
        relationKind: "typed_relation" as const,
        componentId: CORPUS17_CORRECTION_COMPONENT_ID,
        componentVersion: CORPUS17_CORRECTION_VERSION,
        componentSha256: CORPUS17_CORRECTION_SHA256,
        locators: locatorStrings(record.locators),
        ...(typeof record.guardrail === "string" ? { guardrail: record.guardrail } : {}),
      },
    ];
  });
  const axisHyperedges = [
    ...correction.artifact.relation_updates.architectonic_axes,
    ...correction.artifact.relation_updates.c08_ecological_axes,
    ...correction.artifact.relation_updates.c08_failure_pathways,
  ].flatMap((record, index) => {
    const endpoints = stringArray(record.sequence ?? record.members);
    const predicate = firstString(record.edge_semantics) ?? "operational_sequence";
    const hyperedgeId = `corpus17-axis:${index}:${shortIdentity(predicate, ...endpoints)}`;
    return hyperedgeEntryContributions({
      endpoints,
      predicate,
      hyperedgeId,
      locators: locatorStrings(record.locators),
      guardrail:
        firstString(record.semantic_qualifier) ??
        "Source-qualified atomic structure; navigation is not synonymy or universal causality.",
      lexical,
      components,
    });
  });
  const rhizomic = correction.supporting.find(
    (artifact) => artifact.key === "rhizomic_crosslinks",
  )?.artifact;
  const rhizomicHyperedges = recordArray(rhizomic?.records).flatMap((statement, statementIndex) =>
    recordArray(statement.parsed_relations).flatMap((relation, relationIndex) => {
      if (relation.kind !== "rhizomic_hyperedge") return [];
      const endpoints = stringArray([relation.hub, ...unknownArray(relation.members)]);
      return hyperedgeEntryContributions({
        endpoints,
        predicate: "rhizomic_hyperedge",
        hyperedgeId: `corpus17-rhizomic:${statementIndex}:${relationIndex}`,
        locators: [`${String(statement.corpus_id)}:L${String(statement.line)}`],
        guardrail:
          "Source-attested analogical neighborhood navigation only; no synonymy, causality, fact transfer, consent, or action authority.",
        lexical,
        components,
      });
    }),
  );
  return [...typedRelations, ...axisHyperedges, ...rhizomicHyperedges];
}

function hyperedgeEntryContributions(input: {
  endpoints: string[];
  predicate: string;
  hyperedgeId: string;
  locators: string[];
  guardrail: string;
  lexical: ReturnType<typeof terminologyLexicalTerms>;
  components: readonly LoadedTerminologyComponent[];
}): RelationContribution[] {
  const endpointConceptIds = input.endpoints.map((endpoint) =>
    resolveConceptId(endpoint, input.lexical),
  );
  return input.endpoints.flatMap((source, index) => {
    const targets = input.endpoints.filter((_, targetIndex) => targetIndex !== index);
    if (targets.length === 0) return [];
    if (targets.some((target) => isBlockedAlias(input.components, source, target))) return [];
    return [
      {
        relationId: `${input.hyperedgeId}:entry:${index}`,
        source,
        predicate: input.predicate,
        target: targets.join(" ⇄ ").slice(0, 500),
        sourceConceptId: endpointConceptIds[index],
        relationKind: "atomic_hyperedge",
        hyperedgeId: input.hyperedgeId,
        endpointConceptIds,
        componentId: CORPUS17_CORRECTION_COMPONENT_ID,
        componentVersion: CORPUS17_CORRECTION_VERSION,
        componentSha256: CORPUS17_CORRECTION_SHA256,
        locators: input.locators,
        guardrail: input.guardrail,
      },
    ];
  });
}

function resolveConceptId(
  endpoint: string,
  lexical: ReturnType<typeof terminologyLexicalTerms>,
): string {
  const normalized = normalizeTerminologySurface(endpoint);
  const term = lexical.find(
    (candidate) =>
      normalizeTerminologySurface(candidate.canonicalTerm) === normalized ||
      candidate.surfaces.some((surface) => normalizeTerminologySurface(surface) === normalized),
  );
  return (
    term?.stableId ??
    `corpus17-v1__graph-endpoint__${sha256(`${CORPUS17_CORRECTION_SHA256}\n${endpoint.normalize("NFC")}`).slice(0, 16)}`
  );
}

function includesBoundedPhrase(haystack: string, phrase: string): boolean {
  if (!phrase) return false;
  if (/\s|-|\//u.test(phrase)) return haystack.includes(phrase);
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  return new RegExp(`\\b${escaped}\\b`, "u").test(haystack);
}

function firstString(...values: unknown[]): string | undefined {
  return values.find((value): value is string => typeof value === "string" && value.length > 0);
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function locatorStrings(value: unknown): string[] {
  return unknownArray(value).flatMap((locator) => {
    if (typeof locator === "string") return [locator];
    if (typeof locator !== "object" || locator === null) return [];
    const source = (locator as Record<string, unknown>).source;
    const line = (locator as Record<string, unknown>).line;
    return typeof source === "string" && typeof line === "number" ? [`${source}:L${line}`] : [];
  });
}

function unknownArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function recordArray(value: unknown): Array<Record<string, unknown>> {
  return unknownArray(value).filter(
    (item): item is Record<string, unknown> => typeof item === "object" && item !== null,
  );
}

function shortIdentity(...values: string[]): string {
  let hash = 2166136261;
  for (const character of values.join("\n")) {
    hash ^= character.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}
