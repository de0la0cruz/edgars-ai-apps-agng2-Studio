export function reciprocalRankFusion(rankedLists, options = {}) {
  const k = options.k ?? 60;
  const limit = options.limit ?? 20;
  if (!Number.isInteger(k) || k < 1 || k > 1000 || !Number.isInteger(limit) || limit < 1 || limit > 1000) throw new Error("RRF_OPTIONS_INVALID");
  const scores = new Map();
  for (const list of rankedLists) {
    if (!list || typeof list.name !== "string" || !Array.isArray(list.items)) throw new Error("RRF_LIST_INVALID");
    const seen = new Set();
    list.items.forEach((item, index) => {
      const id = typeof item === "string" ? item : item.id;
      if (typeof id !== "string" || !id || seen.has(id)) return;
      seen.add(id);
      const record = scores.get(id) ?? { id, score: 0, contributions: [] };
      const contribution = 1 / (k + index + 1);
      record.score += contribution;
      record.contributions.push({ tier: list.name, rank: index + 1, contribution });
      scores.set(id, record);
    });
  }
  return [...scores.values()]
    .sort((left, right) => right.score - left.score || left.id.localeCompare(right.id))
    .slice(0, limit);
}

export function assertEvidenceSemantics(result) {
  if (result.semanticSimilarity !== undefined && (result.contradiction === true || result.implication === true || result.truth === true || result.identity === true)) {
    throw new Error("SEMANTIC_SIMILARITY_ILLICITLY_PROMOTED");
  }
  return result;
}
