import { chmod, mkdir, readFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { atomicWrite, canonicalJson, nowIsoUtc, sha256, stableId } from "./canonical.mjs";
import { assertSha256 } from "./security.mjs";

export const ENGINE_REGISTRY_SCHEMA = "engine-registry-v1";
export const ENGINE_PROJECTION_SCHEMA = "regular-exchange-engine-registry-v1";
export const ENGINE_REQUIRED_CORE_FIELDS = Object.freeze([
  "patterns",
  "pattern_family",
  "locked_terminology"
]);

const CORE_LIST_FIELDS = new Set(ENGINE_REQUIRED_CORE_FIELDS);

function scalar(value, label) {
  const text = value.trim();
  if (text === "") return null;
  if (text === "null") return null;
  if (text === "[]") return [];
  if (/^\d+$/u.test(text)) return Number(text);
  if (text.startsWith('"') && text.endsWith('"')) {
    try {
      return JSON.parse(text);
    } catch {
      throw new Error(`ENGINE_YAML_SCALAR_INVALID:${label}`);
    }
  }
  if (text.startsWith("'") && text.endsWith("'")) return text.slice(1, -1).replace(/''/gu, "'");
  return text;
}

function keyValue(content, label) {
  const match = /^(?<key>[A-Za-z_][A-Za-z0-9_]*):(?:[ \t]*(?<value>.*))?$/u.exec(content);
  if (!match) throw new Error(`ENGINE_YAML_LINE_INVALID:${label}`);
  return { key: match.groups.key, value: scalar(match.groups.value ?? "", `${label}.${match.groups.key}`) };
}

function listItem(content, label) {
  if (!content.startsWith("- ")) throw new Error(`ENGINE_YAML_LIST_ITEM_INVALID:${label}`);
  const value = scalar(content.slice(2), label);
  if (typeof value !== "string" || value.length === 0) throw new Error(`ENGINE_YAML_LIST_VALUE_INVALID:${label}`);
  return value;
}

function assertUnique(values, label) {
  const seen = new Set();
  for (const value of values) {
    if (seen.has(value)) throw new Error(`ENGINE_REGISTRY_DUPLICATE:${label}:${value}`);
    seen.add(value);
  }
}

/**
 * Parse the deliberately narrow engine-registry-v1 YAML shape without adding
 * a general YAML dependency. Unknown core subtrees are ignored as metadata;
 * the fields used for the exchange projection are parsed and validated.
 */
export function parseEngineRegistryYaml(sourceBytes) {
  const bytes = Buffer.isBuffer(sourceBytes) ? sourceBytes : Buffer.from(sourceBytes);
  const text = bytes.toString("utf8");
  if (!Buffer.from(text, "utf8").equals(bytes)) throw new Error("ENGINE_YAML_UTF8_REQUIRED");

  const root = {};
  const cores = [];
  let inCores = false;
  let current = null;
  let currentKeys = new Set();
  let activeList = null;
  const rootKeys = new Set();

  for (const [lineNumber, rawLine] of text.split("\n").entries()) {
    const lineLabel = String(lineNumber + 1);
    if (rawLine.includes("\t")) throw new Error(`ENGINE_YAML_TABS_FORBIDDEN:${lineLabel}`);
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const indent = rawLine.length - rawLine.trimStart().length;
    const content = rawLine.trimStart();

    if (indent === 0) {
      if (content.startsWith("- ")) throw new Error(`ENGINE_YAML_ROOT_SEQUENCE:${lineLabel}`);
      const item = keyValue(content, lineLabel);
      if (rootKeys.has(item.key)) throw new Error(`ENGINE_YAML_DUPLICATE_ROOT_KEY:${item.key}`);
      rootKeys.add(item.key);
      if (item.key === "cores") {
        if (item.value !== null) throw new Error(`ENGINE_YAML_CORES_VALUE_INVALID:${lineLabel}`);
        inCores = true;
        activeList = null;
      } else {
        root[item.key] = item.value;
        activeList = null;
      }
      continue;
    }

    if (indent === 2 && content.startsWith("- id:")) {
      if (!inCores) throw new Error(`ENGINE_YAML_CORE_OUTSIDE_CORES:${lineLabel}`);
      const id = scalar(content.slice("- id:".length), `${lineLabel}.id`);
      if (typeof id !== "string" || id.length === 0) throw new Error(`ENGINE_YAML_CORE_ID_INVALID:${lineLabel}`);
      current = { id };
      currentKeys = new Set(["id"]);
      cores.push(current);
      activeList = null;
      continue;
    }

    if (!current || !inCores) throw new Error(`ENGINE_YAML_INDENTATION_INVALID:${lineLabel}`);

    if (indent === 4) {
      const item = keyValue(content, lineLabel);
      if (currentKeys.has(item.key)) throw new Error(`ENGINE_YAML_DUPLICATE_CORE_KEY:${item.key}`);
      currentKeys.add(item.key);
      if (item.key === "name") {
        if (typeof item.value !== "string" || item.value.length === 0) throw new Error(`ENGINE_YAML_CORE_NAME_INVALID:${lineLabel}`);
        current.name = item.value;
        activeList = null;
      } else if (CORE_LIST_FIELDS.has(item.key)) {
        if (item.value !== null && !Array.isArray(item.value)) throw new Error(`ENGINE_YAML_LIST_REQUIRED:${lineLabel}`);
        current[item.key] = item.value ?? [];
        activeList = item.key;
      } else {
        activeList = null;
      }
      continue;
    }

    if (indent === 6 && content.startsWith("- ")) {
      if (CORE_LIST_FIELDS.has(activeList)) current[activeList].push(listItem(content, `${lineLabel}.${activeList}`));
      continue;
    }

    // provenance.categories is the only nested list needed for the mapping.
    if (indent === 6) {
      const item = keyValue(content, lineLabel);
      activeList = item.key === "categories" ? "categories" : null;
      if (item.key === "categories" && item.value !== null && !Array.isArray(item.value)) {
        throw new Error(`ENGINE_YAML_CATEGORIES_INVALID:${lineLabel}`);
      }
      if (item.key === "categories") current.categories = item.value ?? [];
      continue;
    }

    if (indent === 8 && content.startsWith("- ")) {
      if (activeList === "categories") current.categories.push(listItem(content, `${lineLabel}.categories`));
      continue;
    }

    throw new Error(`ENGINE_YAML_UNSUPPORTED_SHAPE:${lineLabel}`);
  }

  if (root.schema !== ENGINE_REGISTRY_SCHEMA) throw new Error("ENGINE_REGISTRY_SCHEMA_MISMATCH");
  if (typeof root.generated !== "string" || typeof root.authority !== "string") throw new Error("ENGINE_REGISTRY_METADATA_MISSING");
  if (!Number.isInteger(root.core_count) || root.core_count < 1) throw new Error("ENGINE_REGISTRY_CORE_COUNT_INVALID");
  if (root.core_count !== cores.length) throw new Error(`ENGINE_REGISTRY_CORE_COUNT_MISMATCH:declared=${root.core_count}:observed=${cores.length}`);

  assertUnique(cores.map((core) => core.id), "core_id");
  for (const [index, core] of cores.entries()) {
    if (typeof core.name !== "string" || core.name.length === 0) throw new Error(`ENGINE_CORE_NAME_MISSING:${index}`);
    for (const field of ENGINE_REQUIRED_CORE_FIELDS) {
      if (!Array.isArray(core[field])) throw new Error(`ENGINE_CORE_FIELD_MISSING:${index}:${field}`);
      if (core[field].some((value) => typeof value !== "string" || value.length === 0)) throw new Error(`ENGINE_CORE_FIELD_INVALID:${index}:${field}`);
    }
    if (!Array.isArray(core.categories)) core.categories = [];
  }

  return { schema: root.schema, generated: root.generated, authority: root.authority, core_count: root.core_count, cores };
}

function exchangeKey(value) {
  return String(value).normalize("NFKC").replace(/\s+/gu, " ").trim().toLocaleLowerCase("und");
}

function patternAuthorizesSurface(pattern, surface) {
  const variants = [surface, String(surface).normalize("NFKC").replace(/\s+/gu, "")];
  const flags = { sensitive: false, insensitive: false };
  for (const variant of variants) {
    try {
      if (new RegExp(pattern, "u").test(variant)) flags.sensitive = true;
      if (new RegExp(pattern, "ui").test(variant)) flags.insensitive = true;
    } catch {
      // Source patterns are the authority. An uncompilable pattern cannot authorize.
    }
  }
  return flags;
}

function bindLiteralSurfaces(source, surfaces) {
  if (surfaces === undefined) return null;
  if (!Array.isArray(surfaces) || surfaces.some((item) => typeof item !== "string" || item.length === 0)) {
    throw new Error("ENGINE_LITERAL_SURFACES_INVALID");
  }
  const mapped = [];
  let mappingEntryCount = 0;
  for (const surface of surfaces) {
    const mappings = [];
    let authorized = false;
    for (const core of source.cores) {
      let sensitive = false;
      for (const field of ["patterns", "pattern_family"]) {
        for (const pattern of core[field]) {
          const flags = patternAuthorizesSurface(pattern, surface);
          if (flags.insensitive) authorized = true;
          if (flags.sensitive) sensitive = true;
        }
      }
      if (sensitive) mappings.push({ coreId: core.id, coreName: core.name });
    }
    if (!authorized) throw new Error(`ENGINE_LITERAL_SURFACE_NOT_AUTHORIZED_BY_SOURCE:${surface}`);
    mappingEntryCount += mappings.length;
    mapped.push({ surface, mappings });
  }
  return {
    status: "DERIVED_FROM_BOUND_SOURCE_PATTERNS",
    surfaces: mapped,
    mappingEntryCount,
  };
}

function addEntry(entries, sourceDigest, core, coreIndex, field, value, valueIndex = null) {
  const suffix = valueIndex === null ? field : `${field}/${valueIndex}`;
  const locator = `/cores/${coreIndex}/${suffix}`;
  entries.push({
    exchangeId: stableId("rex-engine", sourceDigest, locator),
    coreId: core.id,
    coreName: core.name,
    surface: value,
    sourceDedupeKey: exchangeKey(value),
    sourceLocator: locator,
    surfaceKind: field,
    categories: [...(core.categories ?? [])].sort((left, right) => left.localeCompare(right)),
    evidenceClass: field === "patterns" || field === "pattern_family" ? "REGEX_PATTERN_OCCURRENCE_ONLY" : "LEXICAL_OCCURRENCE_ONLY"
  });
}

export function buildEngineRegistryExchangeProjection(sourceBytes, options = {}) {
  const bytes = Buffer.isBuffer(sourceBytes) ? sourceBytes : Buffer.from(sourceBytes);
  const sourceDigest = sha256(bytes);
  if (options.expectedSha256 && sourceDigest !== assertSha256(options.expectedSha256, "expected engine registry digest")) {
    throw new Error(`SOURCE_DIGEST_MISMATCH:expected=${options.expectedSha256}:observed=${sourceDigest}`);
  }
  const source = parseEngineRegistryYaml(bytes);
  const entries = [];
  const coreToExchange = [];
  for (const [coreIndex, core] of source.cores.entries()) {
    const start = entries.length;
    addEntry(entries, sourceDigest, core, coreIndex, "name", core.name);
    for (const field of ENGINE_REQUIRED_CORE_FIELDS) {
      core[field].forEach((value, valueIndex) => addEntry(entries, sourceDigest, core, coreIndex, field, value, valueIndex));
    }
    coreToExchange.push({ coreId: core.id, exchangeIds: entries.slice(start).map((entry) => entry.exchangeId) });
  }

  const patternCount = source.cores.reduce((sum, core) => sum + core.patterns.length, 0);
  const patternFamilyCount = source.cores.reduce((sum, core) => sum + core.pattern_family.length, 0);
  const lockedTerminologyCount = source.cores.reduce((sum, core) => sum + core.locked_terminology.length, 0);
  const nameCount = source.cores.length;
  const expectedEntries = nameCount + patternCount + patternFamilyCount + lockedTerminologyCount;
  if (entries.length !== expectedEntries || coreToExchange.length !== source.core_count || coreToExchange.some((item) => item.exchangeIds.length === 0)) {
    throw new Error("ENGINE_EXCHANGE_PARITY_MISMATCH");
  }

  const literalSurfaceMapping = bindLiteralSurfaces(source, options.literalSurfaces);

  return {
    schemaVersion: "1.0",
    documentClass: "REGULAR_EXCHANGE_REGISTRY_ENGINE_V1_PROJECTION",
    protocol: "REGEX-ASTsp-SSE/1.0.0",
    projectionSchema: ENGINE_PROJECTION_SCHEMA,
    projectionId: stableId("rexproj-engine", sourceDigest, ENGINE_PROJECTION_SCHEMA),
    status: "IMMUTABLE_DERIVED_PROJECTION",
    sourceRegistry: {
      registryKind: "REGULAR_EXPRESSION_REGISTRY",
      sourceFormat: "YAML",
      schema: source.schema,
      filename: options.filename ? basename(options.filename) : "registry.yaml",
      sha256: sourceDigest,
      sizeBytes: bytes.length,
      generated: source.generated,
      authority: source.authority,
      coreCount: source.core_count,
      mutationAllowed: false
    },
    separationContract: {
      registryKind: "REGULAR_EXCHANGE_REGISTRY",
      sourceIsReadOnly: true,
      sourceReplacement: false,
      sourceRewrite: false,
      projectionIsCanonicalTruth: false,
      lexicalOccurrenceIsTruth: false,
      engineCoreToExchangeMapping: true
    },
    derivedMatcherScopes: {
      provenance: "DERIVED_FROM_SOURCE_CORE_PATTERNS_NOT_A_SOURCE_MIRROR",
      note: "engine-registry-v1 carries no regex block to mirror, so this is COMPUTED from core.patterns in source order. It is evidence of derivation and never a source-structure claim. Do not read it as a sourceStructureMirror.",
      derivedFromField: "patterns",
      orderBasis: "source_core_order_then_source_pattern_order",
      regex: {
        comprehensive_named_phrases_alternation: source.cores.flatMap((core) => core.patterns).join("|"),
        javascript_unicode_wrapper: "(?:ALTERNATION)"
      }
    },
    parityContract: {
      sourceSchema: ENGINE_REGISTRY_SCHEMA,
      oneCoreToManyExchangeEntries: true,
      everyCoreMapped: true,
      stableIdBasis: "source_sha256_plus_source_json_pointer_equivalent",
      duplicateSurfaceFormsPreservedByLocator: true,
      patternEntriesAreOccurrenceEvidenceOnly: true
    },
    parity: {
      declaredCoreCount: source.core_count,
      observedCoreCount: source.cores.length,
      nameCount,
      patternCount,
      patternFamilyCount,
      lockedTerminologyCount,
      exchangeEntryCount: entries.length,
      mappedCoreCount: coreToExchange.length,
      unmappedCoreCount: source.cores.length - coreToExchange.length,
      ...(literalSurfaceMapping
        ? {
            literalSurfaceCount: literalSurfaceMapping.surfaces.length,
            literalMappingEntryCount: literalSurfaceMapping.mappingEntryCount,
          }
        : {}),
    },
    coreToExchange,
    entries,
    ...(literalSurfaceMapping
      ? {
          literalSurfaceMapping: {
            status: literalSurfaceMapping.status,
            surfaces: literalSurfaceMapping.surfaces,
          },
        }
      : {}),
  };
}

async function readExisting(path) {
  try {
    return await readFile(path);
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

/**
 * Materialize a verified Tier 1B projection without binding or indexing it.
 * The projection digest is the directory address; an existing address must
 * already contain identical bytes, and the resulting files are read-only.
 */
export async function materializeEngineRegistryExchangeProjection(sourceBytes, options = {}) {
  if (typeof options.outputRoot !== "string" || options.outputRoot.length === 0) {
    throw new Error("ENGINE_PROJECTION_OUTPUT_ROOT_REQUIRED");
  }
  const projection = buildEngineRegistryExchangeProjection(sourceBytes, options);
  const bytes = Buffer.from(canonicalJson(projection));
  const projectionSha256 = sha256(bytes);
  const outputDirectory = join(resolve(options.outputRoot), projectionSha256);
  const projectionPath = join(outputDirectory, "projection.json");
  const sidecarPath = `${projectionPath}.sha256`;
  const sidecar = `${projectionSha256}  projection.json\n`;

  await mkdir(outputDirectory, { recursive: true, mode: 0o755 });
  const existingProjection = await readExisting(projectionPath);
  if (existingProjection && sha256(existingProjection) !== projectionSha256) {
    throw new Error("ENGINE_PROJECTION_ADDRESS_CONTENT_MISMATCH");
  }
  if (!existingProjection) await atomicWrite(projectionPath, bytes, 0o444);

  const existingSidecar = await readExisting(sidecarPath);
  if (existingSidecar && existingSidecar.toString("utf8") !== sidecar) {
    throw new Error("ENGINE_PROJECTION_SIDECAR_MISMATCH");
  }
  if (!existingSidecar) await atomicWrite(sidecarPath, sidecar, 0o444);

  await chmod(projectionPath, 0o444);
  await chmod(sidecarPath, 0o444);
  await chmod(outputDirectory, 0o555);
  return {
    state: existingProjection ? "REGULAR_EXCHANGE_ENGINE_V1_PROJECTION_ALREADY_MATERIALIZED" : "REGULAR_EXCHANGE_ENGINE_V1_PROJECTION_MATERIALIZED_READ_ONLY",
    projectionPath,
    sidecarPath,
    projectionSha256,
    sourceSha256: projection.sourceRegistry.sha256,
    createdAtUtc: nowIsoUtc(),
    sourceMutationObserved: false,
    bindingPerformed: false,
    indexRun: false
  };
}

export function verifyEngineRegistryExchangeProjection(sourceBytes, projection, options = {}) {
  const rebuilt = buildEngineRegistryExchangeProjection(sourceBytes, options);
  const expected = canonicalJson(rebuilt);
  const observed = canonicalJson(projection);
  if (expected !== observed) throw new Error(`ENGINE_PROJECTION_REPRODUCTION_MISMATCH:expected=${sha256(expected)}:observed=${sha256(observed)}`);
  return {
    state: "REGULAR_EXCHANGE_ENGINE_V1_PROJECTION_VERIFIED",
    sourceSha256: rebuilt.sourceRegistry.sha256,
    projectionSha256: sha256(observed),
    coreCount: rebuilt.parity.observedCoreCount,
    entryCount: rebuilt.parity.exchangeEntryCount,
    sourceMutationObserved: false
  };
}

export async function loadEngineRegistry(path, expectedSha256) {
  const bytes = await readFile(path);
  return buildEngineRegistryExchangeProjection(bytes, { filename: basename(path), expectedSha256 });
}
