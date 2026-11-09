import { describe, expect, it } from "vitest";

import {
  CORPUS17_QUERY_EXPANSION_PROFILE,
  corpus17BlockedExpansionCount,
  expandCorpus17Relations,
  passageRelationContributions,
} from "../src/index.js";

describe("Corpus-17 typed query expansion", () => {
  it("expands an adjudicated typed relation with stable endpoint provenance", () => {
    const result = expandCorpus17Relations("How does mirrorality change orientation?");
    expect(result.profile).toBe(CORPUS17_QUERY_EXPANSION_PROFILE);
    expect(result.relationContributions).toContainEqual(
      expect.objectContaining({
        source: "mirrorality",
        predicate: "preserves_form_while_reversing",
        target: "orientation",
        relationKind: "typed_relation",
        sourceConceptId: expect.stringMatching(/^corpus17-v1__/u),
        targetConceptId: expect.any(String),
        locators: ["C05:L2195-L2201", "C05:L2227"],
      }),
    );
    expect(result.semanticQuery).toContain("Source-audited relation search variants");
  });

  it("keeps an architectonic axis atomic rather than turning it into synonyms", () => {
    const result = expandCorpus17Relations("Compare Aspect in the architecture.");
    const axis = result.relationContributions.find(
      (relation) => relation.predicate === "architectonic_correspondence",
    );
    expect(axis).toMatchObject({
      source: "Aspect",
      relationKind: "atomic_hyperedge",
      hyperedgeId: expect.stringMatching(/^corpus17-axis:/u),
      locators: ["C10:L1121-L1151"],
    });
    expect(axis?.endpointConceptIds).toHaveLength(3);
    expect(axis?.guardrail).toMatch(/not synonymy|register_mediation/iu);
    expect(
      passageRelationContributions("This passage discusses its Respect endpoint.", [axis!]),
    ).toEqual([axis]);
  });

  it("enforces every blocked alias while retaining comparative lexical retrieval", () => {
    expect(corpus17BlockedExpansionCount()).toBe(17);
    const result = expandCorpus17Relations("Compare Introjection with Outrojection.");
    expect(result.relationContributions).toEqual([]);
    expect(result.originalQuery).toContain("Introjection");
  });

  it("records only relation contributions present in the retrieved passage", () => {
    const activated = expandCorpus17Relations("mirrorality").relationContributions;
    expect(
      passageRelationContributions("The mirrorality reverses orientation.", activated),
    ).toHaveLength(2);
    expect(passageRelationContributions("An unrelated paragraph.", activated)).toEqual([]);
  });
});
