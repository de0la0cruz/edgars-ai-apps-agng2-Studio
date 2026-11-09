import { describe, expect, it } from "vitest";

import { sha256 } from "@agng/shared";

import {
  CONTEXTUAL_ANNOTATION_VERSION,
  annotateContextualStatus,
  contextualStatusAnnotationSchema,
  sourcePostureSchema,
} from "../src/index.js";

describe("contextual status annotation", () => {
  it("classifies an explicit lack of paranormal evidence as negation, not confirmation", () => {
    const text = "I have zero evidence of anything paranormal.";
    const result = annotateContextualStatus({ text });

    expect(result.sourcePostures).toContain("negated_or_disclaimed");
    expect(result.sourcePostures).not.toContain("external_claim_by_source");
    expect(result.referentialContexts).toContain("paranormal_or_invisible_referent");
    expect(result.modalityPolarity).toBe("negative");
    const evidence = result.supportingEvidence.find(
      (item) => item.reasonCode === "explicit_disclaimer",
    );
    expect(evidence?.text).toBe("zero evidence");
    expect(evidence?.sha256).toBe(sha256("zero evidence"));
    expect(text.slice(evidence?.startOffset, evidence?.endOffset)).toBe(evidence?.text);
  });

  it("keeps a para-real supposition hypothetical rather than rendering it as fact", () => {
    const result = annotateContextualStatus({ text: "Supposing there was a para-real world." });

    expect(result.sourcePostures).toContain("hypothetical_or_subjunctive");
    expect(result.sourcePostures).not.toContain("external_claim_by_source");
    expect(result.referentialContexts).toContain("para_real_hypothesis");
    expect(result.modalityPolarity).toBe("conditional_or_subjunctive");
    expect(result.reasonCodes).not.toContain("external_declarative_marker");
  });

  it("separates words and social ghosting from a paranormal-entity assertion", () => {
    const lexical = annotateContextualStatus({ text: "The word ghost exists in this archive." });
    const social = annotateContextualStatus({
      text: "They described social ghosting after an unanswered text message.",
    });

    expect(lexical.sourcePostures).toContain("cultural_or_linguistic");
    expect(lexical.sourcePostures).not.toContain("external_claim_by_source");
    expect(lexical.referentialContexts).toContain("cultural_or_linguistic");
    expect(lexical.referentialContexts).not.toContain("paranormal_or_invisible_referent");
    expect(lexical.reasonCodes).not.toContain("external_declarative_marker");
    expect(social.sourcePostures).toContain("cultural_or_linguistic");
    expect(social.referentialContexts).toEqual(
      expect.arrayContaining(["cultural_or_linguistic", "social_or_relational"]),
    );
  });

  it("retains a neighboring subjunctive qualification around a local assertion", () => {
    const text =
      "Entanglement exists. Yet that conclusion is only subjunctive and hypothetical. Nothing here verifies an invisible cause.";
    const focusText = "Entanglement exists.";
    const result = annotateContextualStatus({
      text,
      focus: { startOffset: 0, endOffset: focusText.length },
      neighboringSentences: 1,
    });

    expect(result.contextWindow.text).toContain("Entanglement exists.");
    expect(result.contextWindow.text).toContain("only subjunctive and hypothetical");
    expect(result.sourcePostures).toEqual(
      expect.arrayContaining(["external_claim_by_source", "hypothetical_or_subjunctive"]),
    );
    expect(result.modalityPolarity).toBe("mixed");
    expect(result.reasonCodes).toContain("neighboring_qualification");
  });

  it("marks lived reports and observed modulations without inferring a cause", () => {
    const result = annotateContextualStatus({
      text: "I noticed my attention narrows while the affective charge quiets.",
    });

    expect(result.sourcePostures).toContain("phenomenological_report");
    expect(result.referentialContexts).toContain("phenomenological_experience");
    expect(result.sourcePostures).not.toContain("external_claim_by_source");
    expect(result.reasonCodes).toEqual(
      expect.arrayContaining(["first_person_experience_marker", "observed_modulation_marker"]),
    );
  });

  it("recognizes methodological proposals and disciplined analogy", () => {
    const result = annotateContextualStatus({
      text: "The methodology should distinguish topology used as an analogy from literal mathematics.",
    });

    expect(result.sourcePostures).toEqual(
      expect.arrayContaining(["methodological_proposal", "metaphorical_or_analogical"]),
    );
    expect(result.referentialContexts).toContain("metaphorical_or_analogical");
  });

  it("distinguishes a synthetic framework from an operational method proposal", () => {
    const framework = annotateContextualStatus({
      text: "This synthetic architecture maps the framework of attention and archive.",
    });
    const method = annotateContextualStatus({
      text: "The method should distinguish direct evidence from analogy.",
    });
    expect(framework.sourcePostures).toContain("synthetic_framework");
    expect(framework.sourcePostures).not.toContain("methodological_proposal");
    expect(method.sourcePostures).toContain("methodological_proposal");
  });

  it("exposes the exact thirteen Corpus-17 posture values", () => {
    expect(sourcePostureSchema.options).toEqual([
      "formal_technical",
      "synthetic_framework",
      "poetic_philosophical",
      "clinical_ethical",
      "phenomenological_report",
      "methodological_proposal",
      "hypothetical_or_subjunctive",
      "metaphorical_or_analogical",
      "cultural_or_linguistic",
      "external_claim_by_source",
      "negated_or_disclaimed",
      "quoted_or_attributed",
      "indeterminate",
    ]);
    expect(CONTEXTUAL_ANNOTATION_VERSION).toBe("corpus17-context.v2");
  });

  it("marks attributed language without adopting it as the document's external claim", () => {
    const result = annotateContextualStatus({
      text: 'According to the earlier essay, "the field exists independently."',
    });

    expect(result.sourcePostures).toContain("quoted_or_attributed");
    expect(result.sourcePostures).not.toContain("external_claim_by_source");
    expect(result.modalityPolarity).toBe("quoted_or_attributed");
  });

  it("distinguishes physics entanglement from social and metaphorical usage", () => {
    const physics = annotateContextualStatus({
      text: "Quantum entanglement correlates photon spin in the physical system.",
    });
    const social = annotateContextualStatus({
      text: "Their social entanglement became a metaphor for the relationship.",
    });

    expect(physics.referentialContexts).toContain("physics_technical");
    expect(physics.referentialContexts).not.toContain("social_or_relational");
    expect(physics.referentialContexts).not.toContain("metaphorical_or_analogical");
    expect(social.referentialContexts).toEqual(
      expect.arrayContaining(["social_or_relational", "metaphorical_or_analogical"]),
    );
    expect(social.referentialContexts).not.toContain("physics_technical");
  });

  it("keeps questions and unclassified fragments explicit", () => {
    const question = annotateContextualStatus({ text: "Are ghosts real?" });
    const fragment = annotateContextualStatus({ text: "A quiet blue interval" });

    expect(question.modalityPolarity).toBe("interrogative");
    expect(question.sourcePostures).toEqual(["indeterminate"]);
    expect(fragment.sourcePostures).toEqual(["indeterminate"]);
    expect(fragment.referentialContexts).toEqual(["indeterminate"]);
    expect(fragment.reasonCodes).toEqual(["no_narrower_rule"]);
  });

  it("emits schema-valid, versioned, bounded, checksum-backed spans", () => {
    const text = `${"Before. ".repeat(500)}Suppose this might change. ${"After. ".repeat(500)}`;
    const focusStart = text.indexOf("Suppose");
    const focusEnd = focusStart + "Suppose this might change.".length;
    const result = annotateContextualStatus({
      text,
      focus: { startOffset: focusStart, endOffset: focusEnd },
      maxContextCharacters: 512,
      neighboringSentences: 2,
    });

    expect(contextualStatusAnnotationSchema.parse(result)).toEqual(result);
    expect(result.annotationVersion).toBe(CONTEXTUAL_ANNOTATION_VERSION);
    expect(result.annotationMethod).toBe("deterministic_rules");
    expect(result.reviewState).toBe("rule-derived");
    expect(result.contextWindow.text.length).toBeLessThanOrEqual(512);
    expect(result.focusSpan.text).toBe("Suppose this might change.");
    expect(result.contextWindow.sha256).toBe(sha256(result.contextWindow.text));
  });

  it("rejects unbounded or invalid annotation inputs", () => {
    expect(() => annotateContextualStatus({ text: "" })).toThrow(/must not be empty/u);
    expect(() => annotateContextualStatus({ text: "x".repeat(16_001) })).toThrow(/exceeds/u);
    expect(() =>
      annotateContextualStatus({ text: "short", focus: { startOffset: 0, endOffset: 20 } }),
    ).toThrow(/Focus offsets/u);
  });
});
