import { canonicalJson, sha256, stableId } from "./canonical.mjs";
import { projectionDigest } from "./registry.mjs";
import { assertSafeText, assertSha256 } from "./security.mjs";

export function buildCompositeRuntimeIdentity(options) {
  const projection = options.projection;
  const components = options.components;
  if (!Array.isArray(components) || components.length === 0) throw new Error("ONTOLOGY_COMPONENTS_REQUIRED");
  const normalized = components.map((component, index) => {
    if (component.order !== index) throw new Error(`ONTOLOGY_COMPONENT_ORDER_INVALID:${index}`);
    return {
      order: index,
      kind: assertSafeText(component.kind, `component[${index}].kind`, 128),
      id: assertSafeText(component.id, `component[${index}].id`, 256),
      version: assertSafeText(component.version, `component[${index}].version`, 128),
      sha256: assertSha256(component.sha256, `component[${index}].sha256`)
    };
  });
  if (normalized[0].kind !== "immutable_base" || normalized[0].sha256 !== projection.sourceRegistry.sha256) throw new Error("ONTOLOGY_BASE_COMPONENT_MISMATCH");
  const identity = {
    schemaVersion: "1.0",
    documentClass: "SECTOR12_COMPOSITE_RUNTIME_IDENTITY",
    protocol: projection.protocol,
    projectionSha256: projectionDigest(projection),
    sourceRegistrySha256: projection.sourceRegistry.sha256,
    orderedOntologyComponents: normalized,
    parserProfileSha256: assertSha256(options.parserProfileSha256, "parser profile digest"),
    chunkerProfileSha256: assertSha256(options.chunkerProfileSha256, "chunker profile digest"),
    embeddingProfileSha256: options.embeddingProfileSha256 ? assertSha256(options.embeddingProfileSha256, "embedding profile digest") : null
  };
  return {
    ...identity,
    runtimeIdentityId: stableId("s12runtime", sha256(canonicalJson(identity))),
    runtimeIdentitySha256: sha256(canonicalJson(identity))
  };
}
