import { describe, expect, it } from "vitest";

import {
  AMBIGUOUS_TERMS,
  DEFAULT_REGEX_SCOPE,
  ONTOLOGY_DATABASE_SHA256,
  REGEX_SCOPES,
  RegexOntology,
  loadOntologyDatabase,
} from "../src/index.js";

const loaded = loadOntologyDatabase();
const ontology = new RegexOntology(loaded);
const context = { documentId: "document_test", revisionId: "revision_test" };

describe("ontology schema and invariants", () => {
  it("validates the authoritative checksum and declared counts", () => {
    expect(loaded.checksum).toBe(ONTOLOGY_DATABASE_SHA256);
    expect(loaded.database.canonical_system_name).toBe("• AntiGod_:_NotGod •");
    expect(loaded.database.canonical_acronym).toBe("AG:NG");
    expect(loaded.database.counts).toEqual({
      source_files: 8,
      curated_unique_terms: 724,
      alias_surface_forms: 96,
      explicitly_defined_terms: 564,
      named_phrases_and_headings: 1495,
      high_specificity_terms: 926,
      comprehensive_unique_terms: 1996,
    });
    expect(Object.keys(loaded.database.categories)).toHaveLength(14);
  });

  it("compiles and exercises all four authoritative scopes", () => {
    for (const scope of REGEX_SCOPES) {
      const matches = ontology.match("AG:NG names the registerial monad.", { ...context, scope });
      expect(matches.some((match) => match.matchedSurfaceForm === "AG:NG")).toBe(true);
    }
    expect(DEFAULT_REGEX_SCOPE).toBe("recommended_high_specificity_alternation");
  });

  it("compiles and exercises each of the fourteen category expressions", () => {
    for (const [category, terms] of Object.entries(loaded.database.categories)) {
      const candidate = [...terms].sort((left, right) => right.length - left.length)[0];
      expect(candidate).toBeDefined();
      const matches = ontology.match(candidate ?? "", { ...context, categories: [category] });
      expect(matches.length, category).toBeGreaterThan(0);
      expect(matches[0]?.category).toBe(category);
    }
  });
});

describe("ontology matching", () => {
  it("preserves canonical naming and classifies inflections", () => {
    const matches = ontology.match(
      "• AntiGod_:_NotGod • is abbreviated AG:NG. AntiGod_in_NotGod and Sir Aging are inflections; AG|NG marks transcendent difference.",
      context,
    );
    expect(matches.map((match) => match.matchedSurfaceForm)).toEqual([
      "• AntiGod_:_NotGod •",
      "AG:NG",
      "AntiGod_in_NotGod",
      "Sir Aging",
      "AG|NG",
    ]);
    expect(matches.find((match) => match.matchedSurfaceForm === "Sir Aging")?.relationship).toBe(
      "inflection",
    );
  });

  it("accepts Unicode dash and whitespace variants while preserving surface and offsets", () => {
    const text = "Header\npara—real\u00a0register follows.";
    const [match] = ontology.match(text, context);
    expect(match?.matchedSurfaceForm).toBe("para—real\u00a0register");
    expect(text.slice(match?.characterStart, match?.characterEnd)).toBe("para—real\u00a0register");
    expect(match?.locator).toMatchObject({ lineStart: 2, lineEnd: 2 });
  });

  it("prioritizes the longer expression when terms overlap", () => {
    const matches = ontology.match("The real register must remain bounded.", context);
    expect(matches[0]?.matchedSurfaceForm).toBe("real register");
    expect(matches.some((match) => match.matchedSurfaceForm === "real")).toBe(false);
  });

  it("tracks headings and page markers without inventing locators", () => {
    const text = "<!-- page: 4 -->\n# Naming\nThe standard name is AG:NG.";
    const [match] = ontology.match(text, context);
    expect(match?.locator).toEqual({ page: 4, heading: "Naming", lineStart: 3, lineEnd: 3 });
  });

  it("marks ambiguous terms as unanchored unless a nearby system anchor is present", () => {
    expect(AMBIGUOUS_TERMS).toContain("field");
    const isolated = ontology.match("The field was green.", {
      ...context,
      categories: ["topology_relation_and_change"],
    });
    const anchored = ontology.match("AG:NG describes the field as a relational field.", {
      ...context,
      categories: ["topology_relation_and_change"],
    });
    expect(isolated[0]).toMatchObject({ canonicalTerm: "field", ambiguous: true, anchored: false });
    expect(anchored.some((match) => match.canonicalTerm === "field" && match.anchored)).toBe(true);
  });

  it("resets cached global regex state between calls", () => {
    const first = ontology.match("AG:NG", context);
    const second = ontology.match("AG:NG", context);
    expect(second).toEqual(first);
  });

  it("rejects unbounded input before matching", () => {
    expect(() =>
      ontology.match("AG:NG".repeat(100), { ...context, maxInputCharacters: 10 }),
    ).toThrow(RangeError);
  });

  it("matches a realistic broad document within a bounded benchmark", () => {
    const largeDocument = "AG:NG names a registerial monad and preserves archive trace.\n".repeat(
      20_000,
    );
    const started = performance.now();
    const matches = ontology.match(largeDocument, {
      ...context,
      scope: "comprehensive_named_phrases_alternation",
    });
    expect(matches.length).toBeGreaterThan(10_000);
    expect(performance.now() - started).toBeLessThan(5_000);
  });
});
