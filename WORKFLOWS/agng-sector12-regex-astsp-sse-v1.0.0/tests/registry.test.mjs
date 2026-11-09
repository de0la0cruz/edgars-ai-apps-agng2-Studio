import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { canonicalJson, sha256 } from "../src/canonical.mjs";
import {
  buildRegularExchangeProjection,
  projectionDigest,
  verifyProjection,
} from "../src/registry.mjs";

function syntheticRegistry() {
  const categories = {};
  for (let index = 1; index <= 14; index += 1) categories[`category_${index}`] = [`Term ${index}`];
  const aliases = { "Term 1": ["Term 1", "First Term"] };
  const defined = ["Defined Alpha"];
  const named = ["Named Alpha"];
  const curated = Object.values(categories).flat();
  const aliasTerms = ["Term 1", "First Term"];
  const high = [...curated, "First Term", "Defined Alpha"];
  const comprehensive = [...curated, "First Term", "Defined Alpha", "Named Alpha"];
  const alt = (values) =>
    `(?:${[...values]
      .sort((a, b) => b.length - a.length)
      .map((value) => value.replace(/ /gu, "\\s+"))
      .join("|")})`;
  return {
    title: "Synthetic Regex Database",
    generated: "2026-08-25",
    canonical_system_name: "• AntiGod_:_NotGod •",
    canonical_acronym: "AG:NG",
    scope: { description: "test", caution: "test", normalization: "test" },
    counts: {
      source_files: 1,
      curated_unique_terms: 14,
      alias_surface_forms: 2,
      explicitly_defined_terms: 1,
      named_phrases_and_headings: 1,
      high_specificity_terms: 16,
      comprehensive_unique_terms: 17,
    },
    sources: [
      {
        file: "test.md",
        lines: 2,
        sha256: "0".repeat(64),
        named_phrases_extracted: 1,
        defined_terms_extracted: 1,
      },
    ],
    canonical_alias_map: aliases,
    categories,
    explicitly_defined_terms: defined,
    corpus_named_phrases_and_headings: named,
    regex_by_category: Object.fromEntries(
      Object.entries(categories).map(([key, value]) => [key, alt(value)]),
    ),
    regex: {
      recommended_high_specificity_alternation: alt(high),
      curated_architecture_alternation: alt([...curated, ...aliasTerms]),
      defined_terms_alternation: alt([...defined, ...aliasTerms]),
      comprehensive_named_phrases_alternation: alt(comprehensive),
      javascript_unicode_wrapper: "(?<![\\p{L}\\p{N}_])(?:ALTERNATION)(?![\\p{L}\\p{N}_])",
      python_unicode_wrapper: "(?<!\\w)(?:ALTERNATION)(?!\\w)",
      recommended_flags: { javascript: "giu", python: "i", PCRE2: "giu" },
    },
  };
}

test("the embedded Regular Exchange registry has exact base parity", async () => {
  const projection = JSON.parse(
    await readFile(
      new URL("../knowledge/regular-exchange/base-projection.v1.json", import.meta.url),
      "utf8",
    ),
  );
  assert.equal(
    projection.sourceRegistry.sha256,
    "6282609efd8f88126b6cf4d7b81e82fa49b95d1125a98b21f51aacde7c5ee9d9",
  );
  assert.equal(projection.parity.exchangeEntryCount, 1996);
  assert.equal(projection.parity.observedCounts.curated_unique_terms, 724);
  assert.equal(projection.parity.observedCounts.alias_surface_forms, 96);
  assert.equal(projection.parity.observedCounts.explicitly_defined_terms, 564);
  assert.equal(projection.parity.observedCounts.named_phrases_and_headings, 1495);
  assert.equal(projection.parity.observedCounts.high_specificity_terms, 926);
  assert.equal(projection.entries.length, 1996);
  assert.equal(projection.separationContract.sourceRewrite, false);
});

test("projection is deterministic, one-to-one, and leaves source bytes unchanged", () => {
  const sourceBytes = Buffer.from(JSON.stringify(syntheticRegistry()));
  const before = sha256(sourceBytes);
  const first = buildRegularExchangeProjection(sourceBytes, {
    expectedSha256: before,
    filename: "synthetic.json",
  });
  const second = buildRegularExchangeProjection(sourceBytes, {
    expectedSha256: before,
    filename: "synthetic.json",
  });
  assert.equal(canonicalJson(first), canonicalJson(second));
  assert.equal(first.entries.length, 17);
  assert.equal(projectionDigest(first), projectionDigest(second));
  assert.equal(sha256(sourceBytes), before);
  assert.equal(
    verifyProjection(sourceBytes, first, { expectedSha256: before, filename: "synthetic.json" })
      .state,
    "REGULAR_EXCHANGE_PROJECTION_VERIFIED",
  );
});

test("projection fails closed on source digest mismatch", () => {
  const sourceBytes = Buffer.from(JSON.stringify(syntheticRegistry()));
  assert.throws(
    () => buildRegularExchangeProjection(sourceBytes, { expectedSha256: "f".repeat(64) }),
    /SOURCE_DIGEST_MISMATCH/u,
  );
});
