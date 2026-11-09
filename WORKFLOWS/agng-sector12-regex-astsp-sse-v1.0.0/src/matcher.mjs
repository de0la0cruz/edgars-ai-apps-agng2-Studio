import { stableId } from "./canonical.mjs";
import { entryMap, normalizationKey, sourceDedupeKey } from "./registry.mjs";

export function compileExchangeMatcher(projection, scope = "comprehensive_named_phrases_alternation") {
  // Tier 1B JSON registries mirror a source regex block; engine-registry-v1 has
  // none and instead carries scopes DERIVED from source core patterns. Accept
  // either, and never let the derived block masquerade as a source mirror.
  const scopes = projection?.sourceStructureMirror?.regex ?? projection?.derivedMatcherScopes?.regex;
  const alternation = scopes?.[scope];
  const wrapper = scopes?.javascript_unicode_wrapper;
  if (typeof alternation !== "string" || typeof wrapper !== "string" || !wrapper.includes("ALTERNATION")) throw new Error(`EXCHANGE_SCOPE_UNAVAILABLE:${scope}`);
  return new RegExp(wrapper.replace("ALTERNATION", alternation), "giu");
}

export function findExchangeOccurrences(text, projection, context = {}) {
  if (typeof text !== "string") throw new Error("MATCH_INPUT_MUST_BE_TEXT");
  const maxBytes = context.maxBytes ?? 2 * 1024 * 1024;
  if (Buffer.byteLength(text) > maxBytes) throw new Error("MATCH_INPUT_TOO_LARGE");
  const matcher = compileExchangeMatcher(projection, context.scope);
  const entries = entryMap(projection);
  const output = [];
  for (const match of text.matchAll(matcher)) {
    const key = normalizationKey(match[0]);
    const candidates = entries.get(key) ?? [];
    const entry = candidates.find((candidate) => candidate.sourceDedupeKey === sourceDedupeKey(match[0])) ?? candidates[0];
    if (!entry) throw new Error(`MATCH_WITHOUT_EXCHANGE_ENTRY:${match[0].slice(0, 120)}`);
    const startOffset = (context.baseOffset ?? 0) + match.index;
    const endOffset = startOffset + match[0].length;
    output.push({
      occurrenceId: stableId("occ", context.sourceRevisionId ?? "revision", entry.exchangeId, String(startOffset), String(endOffset)),
      exchangeId: entry.exchangeId,
      sourceRevisionId: context.sourceRevisionId,
      chunkId: context.chunkId,
      sourcePath: context.sourcePath,
      surface: match[0],
      canonicalSurface: entry.surface,
      alternativeExchangeIds: candidates.filter((candidate) => candidate.exchangeId !== entry.exchangeId).map((candidate) => candidate.exchangeId),
      startOffset,
      endOffset,
      evidenceClass: "LEXICAL_OCCURRENCE_ONLY"
    });
  }
  return output;
}
