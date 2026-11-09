import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { canonicalJson, sha256, stableId } from "./canonical.mjs";
import { assertSha256, parseStrictJson } from "./security.mjs";

export const SOURCE_REGISTRY_SHA256 = "6282609efd8f88126b6cf4d7b81e82fa49b95d1125a98b21f51aacde7c5ee9d9";
export const SOURCE_REGISTRY_FILENAME = "Phenomenological_Differential_Topologics_Regex_Database.json";
export const REQUIRED_SCOPE_KEYS = Object.freeze([
  "recommended_high_specificity_alternation",
  "curated_architecture_alternation",
  "defined_terms_alternation",
  "comprehensive_named_phrases_alternation"
]);

export function cleanTerm(value) {
  return String(value).replace(/\u2028|\ufeff/gu, " ").replace(/\s+/gu, " ").trim().replace(/:+$/u, "").trim();
}

export function normalizationKey(value) {
  return cleanTerm(value)
    .normalize("NFKC")
    .replace(/[‐‑‒–—]/gu, "-")
    .replace(/\s*\/\s*/gu, " / ")
    .replace(/\s+/gu, " ")
    .toLocaleLowerCase("und");
}

export function sourceDedupeKey(value) {
  return cleanTerm(value).toLocaleLowerCase("und");
}

export function dedupeTerms(values) {
  const output = [];
  const seen = new Set();
  for (const value of values) {
    const term = cleanTerm(value);
    const key = sourceDedupeKey(term);
    if (term && !seen.has(key)) {
      seen.add(key);
      output.push(term);
    }
  }
  return output;
}

function assertSourceShape(source) {
  if (!source || typeof source !== "object" || Array.isArray(source)) throw new Error("SOURCE_REGISTRY_NOT_OBJECT");
  if (source.canonical_system_name !== "• AntiGod_:_NotGod •" || source.canonical_acronym !== "AG:NG") throw new Error("SOURCE_CANONICAL_NAMING_MISMATCH");
  if (!source.categories || Array.isArray(source.categories) || !source.canonical_alias_map || Array.isArray(source.canonical_alias_map)) throw new Error("SOURCE_LAYER_SHAPE_INVALID");
  if (!Array.isArray(source.explicitly_defined_terms) || !Array.isArray(source.corpus_named_phrases_and_headings)) throw new Error("SOURCE_TERM_ARRAYS_INVALID");
  if (!source.regex || !source.regex_by_category || !source.counts || !Array.isArray(source.sources)) throw new Error("SOURCE_REQUIRED_FIELDS_MISSING");
  for (const key of REQUIRED_SCOPE_KEYS) if (typeof source.regex[key] !== "string" || !source.regex[key].startsWith("(?:")) throw new Error(`SOURCE_SCOPE_INVALID:${key}`);
}

function pointerEscape(value) {
  return String(value).replace(/~/gu, "~0").replace(/\//gu, "~1");
}

function computeLayers(source) {
  const curated = dedupeTerms(Object.values(source.categories).flat());
  const aliases = dedupeTerms(Object.values(source.canonical_alias_map).flat());
  const defined = source.explicitly_defined_terms.map(cleanTerm).filter(Boolean);
  const named = source.corpus_named_phrases_and_headings.map(cleanTerm).filter(Boolean);
  const highSpecificity = dedupeTerms([...curated, ...aliases, ...defined].filter((term) => {
    const wordCount = term.match(/[\p{L}\p{N}_Λ]+/gu)?.length ?? 0;
    return wordCount >= 2 || ["AG:NG", "AG|NG", "AntiGod", "NotGod", "Topologicratics", "TET"].some((marker) => term.includes(marker));
  }));
  const comprehensive = dedupeTerms([...curated, ...aliases, ...defined, ...named]);
  return { curated, aliases, defined, named, highSpecificity, comprehensive };
}

function assertCounts(source, layers) {
  const observed = {
    source_files: source.sources.length,
    curated_unique_terms: layers.curated.length,
    alias_surface_forms: layers.aliases.length,
    explicitly_defined_terms: layers.defined.length,
    named_phrases_and_headings: layers.named.length,
    high_specificity_terms: layers.highSpecificity.length,
    comprehensive_unique_terms: layers.comprehensive.length
  };
  for (const [key, value] of Object.entries(observed)) {
    if (source.counts[key] !== value) throw new Error(`SOURCE_COUNT_MISMATCH:${key}:declared=${source.counts[key]}:observed=${value}`);
  }
  if (Object.keys(source.categories).length !== 14) throw new Error("SOURCE_CATEGORY_COUNT_MISMATCH");
  return observed;
}

function buildEntries(source, sourceDigest, layers) {
  const byKey = new Map();
  function record(surface, locator, membership, extra = {}) {
    const cleaned = cleanTerm(surface);
    const key = sourceDedupeKey(cleaned);
    let entry = byKey.get(key);
    if (!entry) {
      entry = {
        exchangeId: "",
        surface: cleaned,
        sourceDedupeKey: key,
        matchNormalizationKey: normalizationKey(cleaned),
        sourceLocators: [],
        layers: [],
        categories: [],
        aliasCanonicalForms: [],
        evidenceClass: "LEXICAL_OCCURRENCE_ONLY"
      };
      byKey.set(key, entry);
    }
    if (!entry.sourceLocators.includes(locator)) entry.sourceLocators.push(locator);
    if (membership && !entry.layers.includes(membership)) entry.layers.push(membership);
    if (extra.category && !entry.categories.includes(extra.category)) entry.categories.push(extra.category);
    if (extra.aliasCanonicalForm && !entry.aliasCanonicalForms.includes(extra.aliasCanonicalForm)) entry.aliasCanonicalForms.push(extra.aliasCanonicalForm);
  }

  for (const [category, terms] of Object.entries(source.categories)) {
    terms.forEach((term, index) => record(term, `/categories/${pointerEscape(category)}/${index}`, "curated_architecture", { category }));
  }
  for (const [canonical, surfaces] of Object.entries(source.canonical_alias_map)) {
    surfaces.forEach((term, index) => record(term, `/canonical_alias_map/${pointerEscape(canonical)}/${index}`, "alias_surface", { aliasCanonicalForm: canonical }));
  }
  source.explicitly_defined_terms.forEach((term, index) => record(term, `/explicitly_defined_terms/${index}`, "defined_term"));
  source.corpus_named_phrases_and_headings.forEach((term, index) => record(term, `/corpus_named_phrases_and_headings/${index}`, "named_phrase_or_heading"));

  const high = new Set(layers.highSpecificity.map(sourceDedupeKey));
  const comprehensive = new Set(layers.comprehensive.map(sourceDedupeKey));
  const entries = [...byKey.values()];
  for (const entry of entries) {
    entry.sourceLocators.sort();
    entry.layers.sort();
    entry.categories.sort();
    entry.aliasCanonicalForms.sort((a, b) => a.localeCompare(b));
    if (high.has(entry.sourceDedupeKey)) entry.layers.push("recommended_high_specificity");
    if (comprehensive.has(entry.sourceDedupeKey)) entry.layers.push("comprehensive");
    entry.layers = [...new Set(entry.layers)].sort();
    entry.exchangeId = stableId("rex", sourceDigest, entry.sourceLocators[0]);
  }
  return entries.sort((a, b) => a.sourceDedupeKey.localeCompare(b.sourceDedupeKey));
}

export function buildRegularExchangeProjection(sourceBytes, options = {}) {
  const bytes = Buffer.isBuffer(sourceBytes) ? sourceBytes : Buffer.from(sourceBytes);
  const sourceDigest = sha256(bytes);
  if (options.expectedSha256 && sourceDigest !== assertSha256(options.expectedSha256, "expected source digest")) {
    throw new Error(`SOURCE_DIGEST_MISMATCH:expected=${options.expectedSha256}:observed=${sourceDigest}`);
  }
  const source = parseStrictJson(bytes.toString("utf8"), "Regular Expression registry");
  assertSourceShape(source);
  const layers = computeLayers(source);
  const observedCounts = assertCounts(source, layers);
  const entries = buildEntries(source, sourceDigest, layers);
  if (entries.length !== observedCounts.comprehensive_unique_terms) throw new Error("EXCHANGE_ENTRY_PARITY_MISMATCH");

  return {
    schemaVersion: "1.0",
    documentClass: "REGULAR_EXCHANGE_REGISTRY_BASE_PROJECTION",
    protocol: "REGEX-ASTsp-SSE/1.0.0",
    projectionId: stableId("rexproj", sourceDigest, "v1"),
    status: "IMMUTABLE_DERIVED_PROJECTION",
    sourceRegistry: {
      registryKind: "REGULAR_EXPRESSION_REGISTRY",
      filename: options.filename ?? SOURCE_REGISTRY_FILENAME,
      sha256: sourceDigest,
      sizeBytes: bytes.length,
      title: source.title,
      generated: source.generated,
      canonicalSystemName: source.canonical_system_name,
      canonicalAcronym: source.canonical_acronym,
      mutationAllowed: false
    },
    separationContract: {
      registryKind: "REGULAR_EXCHANGE_REGISTRY",
      sourceIsReadOnly: true,
      sourceReplacement: false,
      sourceRewrite: false,
      projectionIsCanonicalTruth: false,
      lexicalOccurrenceIsTruth: false
    },
    parity: {
      declaredCounts: source.counts,
      observedCounts,
      categoryCount: Object.keys(source.categories).length,
      aliasGroupCount: Object.keys(source.canonical_alias_map).length,
      exchangeEntryCount: entries.length,
      layerDigests: {
        curated: sha256(canonicalJson(layers.curated)),
        aliases: sha256(canonicalJson(layers.aliases)),
        defined: sha256(canonicalJson(layers.defined)),
        named: sha256(canonicalJson(layers.named)),
        highSpecificity: sha256(canonicalJson(layers.highSpecificity)),
        comprehensive: sha256(canonicalJson(layers.comprehensive))
      }
    },
    sourceMetadataMirror: {
      scope: source.scope,
      sources: source.sources
    },
    sourceStructureMirror: {
      canonicalAliasMap: source.canonical_alias_map,
      categories: source.categories,
      explicitlyDefinedTerms: source.explicitly_defined_terms,
      corpusNamedPhrasesAndHeadings: source.corpus_named_phrases_and_headings,
      regexByCategory: source.regex_by_category,
      regex: source.regex
    },
    entries
  };
}

export function projectionDigest(projection) {
  return sha256(canonicalJson(projection));
}

export function verifyProjection(sourceBytes, projection, options = {}) {
  const rebuilt = buildRegularExchangeProjection(sourceBytes, options);
  const expected = canonicalJson(rebuilt);
  const observed = canonicalJson(projection);
  if (expected !== observed) throw new Error(`PROJECTION_REPRODUCTION_MISMATCH:expected=${sha256(expected)}:observed=${sha256(observed)}`);
  return {
    state: "REGULAR_EXCHANGE_PROJECTION_VERIFIED",
    sourceSha256: rebuilt.sourceRegistry.sha256,
    projectionSha256: sha256(observed),
    entryCount: rebuilt.entries.length,
    sourceMutationObserved: false
  };
}

export async function loadSourceRegistry(path, expectedSha256) {
  const bytes = await readFile(path);
  return buildRegularExchangeProjection(bytes, { filename: basename(path), expectedSha256 });
}

export function entryMap(projection) {
  if (projection?.documentClass !== "REGULAR_EXCHANGE_REGISTRY_BASE_PROJECTION") throw new Error("NOT_REGULAR_EXCHANGE_PROJECTION");
  const map = new Map();
  for (const entry of projection.entries) {
    const list = map.get(entry.matchNormalizationKey) ?? [];
    list.push(entry);
    map.set(entry.matchNormalizationKey, list);
  }
  return map;
}
