import { describe, expect, it } from "vitest";

import {
  detectTransitionContributions,
  expandFieldModulationQuery,
  FIELD_MODULATION_QUERY_PROFILE,
} from "../src/query-expansion.js";

describe("field-modulation query expansion", () => {
  it("retrieves accessibility transitions for a forgetting query", () => {
    const expanded = expandFieldModulationQuery(
      "How does forgetting change what can later be remembered?",
    );
    expect(expanded.profile).toBe(FIELD_MODULATION_QUERY_PROFILE);
    expect(expanded.activations.map((activation) => activation.templateId)).toContain(
      "accessibility_transition",
    );
    expect(expanded.semanticQuery).toContain("changed accessibility");
    expect(expanded.semanticQuery).toContain("memory withdrawal and return");
  });

  it("does not inject the calibration into an unrelated exact-name query", () => {
    const expanded = expandFieldModulationQuery("Which file is named Guide.md?");
    expect(expanded.activations).toEqual([]);
    expect(expanded.semanticQuery).toBe(expanded.originalQuery);
  });

  it("keeps expansion bounded and describes it as observable search variants", () => {
    const expanded = expandFieldModulationQuery(
      "field modulation, attention, salience, memory, charge, resonance, threshold, nodalization",
    );
    expect(
      expanded.activations.flatMap((activation) => activation.terms).length,
    ).toBeLessThanOrEqual(18);
    expect(expanded.semanticQuery).toContain("Observable transition search variants:");
    expect(expanded.semanticQuery.length).toBeLessThanOrEqual(8_000);
  });

  it("emits a bounded contribution only when an observable transition and organizer coexist", () => {
    expect(
      detectTransitionContributions(
        "Attention narrowed, then widened again as the relational situation changed.",
      ),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          pattern: "attention_transition",
          organizingConcept: "field modulation",
          observable: "narrowed",
        }),
      ]),
    );
    expect(
      detectTransitionContributions("Attention was mentioned without any described change."),
    ).toEqual([]);
  });
});
