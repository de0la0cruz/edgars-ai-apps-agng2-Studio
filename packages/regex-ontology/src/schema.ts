import { z } from "zod";

export const REGEX_SCOPES = [
  "recommended_high_specificity_alternation",
  "curated_architecture_alternation",
  "defined_terms_alternation",
  "comprehensive_named_phrases_alternation",
] as const;

export const regexScopeSchema = z.enum(REGEX_SCOPES);
export type RegexScope = z.infer<typeof regexScopeSchema>;

const sourceSchema = z.object({
  file: z.string().min(1),
  lines: z.number().int().positive(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/u),
  named_phrases_extracted: z.number().int().nonnegative(),
  defined_terms_extracted: z.number().int().nonnegative(),
});

export const ontologySchema = z
  .object({
    title: z.literal("Phenomenological Differential Topologics Regex Database"),
    generated: z.literal("2026-07-13"),
    canonical_system_name: z.literal("• AntiGod_:_NotGod •"),
    canonical_acronym: z.literal("AG:NG"),
    scope: z.object({
      description: z.string().min(1),
      caution: z.string().min(1),
      normalization: z.string().min(1),
    }),
    counts: z.object({
      source_files: z.literal(8),
      curated_unique_terms: z.literal(724),
      alias_surface_forms: z.literal(96),
      explicitly_defined_terms: z.literal(564),
      named_phrases_and_headings: z.literal(1495),
      high_specificity_terms: z.literal(926),
      comprehensive_unique_terms: z.literal(1996),
    }),
    sources: z.array(sourceSchema).length(8),
    canonical_alias_map: z.record(z.string().min(1), z.array(z.string().min(1)).min(1)),
    categories: z.record(z.string().min(1), z.array(z.string().min(1)).min(1)),
    explicitly_defined_terms: z.array(z.string().min(1)).length(564),
    corpus_named_phrases_and_headings: z.array(z.string().min(1)).length(1495),
    regex_by_category: z.record(z.string().min(1), z.string().min(1)),
    regex: z.object({
      recommended_high_specificity_alternation: z.string().min(1),
      curated_architecture_alternation: z.string().min(1),
      defined_terms_alternation: z.string().min(1),
      comprehensive_named_phrases_alternation: z.string().min(1),
      javascript_unicode_wrapper: z.string().includes("ALTERNATION"),
      python_unicode_wrapper: z.string().includes("ALTERNATION"),
      recommended_flags: z.object({
        javascript: z.literal("giu"),
        python: z.string().min(1),
        PCRE2: z.string().min(1),
      }),
    }),
  })
  .superRefine((database, context) => {
    const categories = Object.keys(database.categories);
    if (categories.length !== 14) {
      context.addIssue({
        code: "custom",
        path: ["categories"],
        message: "Expected 14 categories.",
      });
    }
    if (!sameSet(categories, Object.keys(database.regex_by_category))) {
      context.addIssue({
        code: "custom",
        path: ["regex_by_category"],
        message: "Category regex keys must exactly match category vocabulary keys.",
      });
    }
    const uniqueCurated = new Set(Object.values(database.categories).flat());
    if (uniqueCurated.size !== database.counts.curated_unique_terms) {
      context.addIssue({
        code: "custom",
        path: ["counts", "curated_unique_terms"],
        message: "Curated unique-term count does not match the category vocabulary.",
      });
    }
  });

function sameSet(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value) => right.includes(value));
}

export type OntologyDatabase = z.infer<typeof ontologySchema>;

export const ONTOLOGY_INVARIANTS = {
  canonicalSystemName: "• AntiGod_:_NotGod •",
  canonicalAcronym: "AG:NG",
  sourceFiles: 8,
  curatedUniqueTerms: 724,
  aliasSurfaceForms: 96,
  explicitlyDefinedTerms: 564,
  namedPhrasesAndHeadings: 1495,
  highSpecificityTerms: 926,
  comprehensiveUniqueTerms: 1996,
  categoryCount: 14,
} as const;
