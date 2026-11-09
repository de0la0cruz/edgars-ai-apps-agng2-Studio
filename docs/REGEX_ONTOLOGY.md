# Regex ontology

## Authority and preservation

The controlled vocabulary is preserved byte-for-byte under `knowledge/regex/`:

- `Phenomenological_Differential_Topologics_Regex_Database.json` — machine-readable source of truth.
- `Phenomenological_Differential_Topologics_Terms.txt` — complete human-readable inventory.
- `Phenomenological_Differential_Topologics_Regex_Guide.md` — operating specification.
- `manifest.json` — original attachment names, byte sizes, SHA-256 values, and roles.

Do not reformat or “correct” these three artifacts. A new version requires a new user-supplied authoritative artifact and a new checksum/version record.

Run the validation command after installation:

```bash
pnpm knowledge:verify
```

The authoritative database SHA-256 is `6282609efd8f88126b6cf4d7b81e82fa49b95d1125a98b21f51aacde7c5ee9d9`.

## Validated invariants

| Invariant                        |         Required value |
| -------------------------------- | ---------------------: |
| Canonical system name            | `• AntiGod_:_NotGod •` |
| Canonical acronym                |                `AG:NG` |
| Represented earlier source files |                      8 |
| Curated unique terms             |                    724 |
| Declared alias surface forms     |                     96 |
| Explicitly defined terms         |                    564 |
| Named phrases and headings       |                  1,495 |
| High-specificity terms           |                    926 |
| Comprehensive unique terms       |                  1,996 |
| Categories                       |                     14 |

The eight earlier documents referenced by the database are not reconstructed by this repository. They become corpus sources only when the user places the real files in an authorized Dropbox source folder.

Naming is hierarchical:

- `• AntiGod_:_NotGod •` is the standard axiomatic name.
- `AG:NG` is the standard acronym.
- `AntiGod_in_NotGod` and `Sir Aging` are inflections, not replacements.
- `AG|NG` is only the all-caps inflection marking transcendent difference.

## Versioned field-modulation overlay

The immutable database remains authoritative for corpus-derived lexical coverage. A separate default-enabled overlay lives at `knowledge/regex/calibration/field-modulation.v1.json` and is registered by `knowledge/regex/calibration/manifest.json`:

- overlay ID: `field-modulation`;
- version: `1.0.0`;
- origin: `calibration_addendum`;
- SHA-256: `dfca8ee43152842d121d5711e53412a5ac7e3fbf101093545f9ab1da63225457`.

The overlay adds exactly twelve high-specificity concepts: `field modulation`, `relational availability`, `modulation of relational availability`, `topology of availability`, `changing topology of availability`, `relationally local`, `relational neighborhood`, `mode of nodalization`, `renodalization`, `differential trace`, `structural incompletion`, and `accessibility transition`. Each entry records existing-category membership, safe deterministic surface variants, rationale, origin, and overlay version. It creates no fifteenth category and does not recategorize the 1,996 base terms.

Overlay plurals, hyphen/Unicode-dash forms, and inflections are explicit and schema-validated. Isolated components such as `field`, `availability`, `mode`, `trace`, `attention`, `memory`, and `threshold` are not promoted into high-specificity overlay terms. The runtime cache identity combines the immutable base checksum with the enabled overlay checksum set, so disabling or replacing an overlay cannot reuse a compiled or retrieval result from another vocabulary configuration.

This is a methodological calibration, not a metaphysical doctrine, paranormal ontology, or clinical classifier. It organizes source-grounded analysis around differential modulation of relational availability while preserving source disagreement and remaining agnostic about hypothetical referents.

## Audited seed terminology component

The additive seed component is stored at `knowledge/regex/terminology/seed-corpus-terminology.v1.json` and registered by `knowledge/regex/terminology/manifest.json`. It is a separately checksummed prerequisite for later Corpus-17 correction work; it neither edits nor replaces the immutable base or field-modulation overlay.

- component ID: `agng-seed-corpus-terminology-v1`;
- version: `1.0.0`;
- origin: `seed_terminology`;
- SHA-256: `1f9e24984d81237bda1f3fc4832f74d25d1e92d3c8a5d0d24abb6fc05be69f34`;
- declared contents: 1,131 terms, 2,215 surfaces, and 1,129 coreference groups.

The runtime composes components in the order base → field-modulation → seed terminology → Corpus-17 correction. Seed surfaces are escaped literal matches, never executable user-authored regex. A seed term that explicitly corresponds to a base or calibration concept contributes provenance to that existing lexical identity; otherwise it retains a stable seed concept ID. Guardrail-only records remain available to the registry but are not promoted into lexical retrieval.

Install the database registry only after migrations:

```bash
pnpm db:migrate
pnpm terminology:install
```

The installer is idempotent and records component, concept, sense, surface, and relation provenance without mutating the versioned JSON. Rollback means disabling/removing the registered component from a later deployment and rebuilding affected lexical indexes and caches; do not edit the immutable artifact or rewrite historical run provenance.

## Corpus-17 critical correction

The default-enabled correction is `agng-corpus17-critical-terminology-v1@1.0.0`, SHA-256 `329a03ef0570656963ed15dadb2af3eaa49eea1b2c1127d1ccbd1dd7d0cef519`. It depends on the exact base, field-modulation, and audited seed identities and fails closed on any dependency or supporting-evidence mismatch.

It makes identity, blocked-alias, category-union, rank, role, historical-sense, typed relation, atomic hyperedge, recursion, contextual-dimension, and duplicate-evidence rules executable without rewriting earlier artifacts. Negative edges prevent synonym collapse but continue to permit comparative lexical retrieval. Generic arrow extraction remains evidence-only. See [Corpus-17 correction](CORPUS17_CORRECTION.md) for the exact mapping, imported counts, provider-free reindex procedure, and rollback contract.

## Search scopes

`RegexOntology` exposes the database's four exact scope keys:

1. `recommended_high_specificity_alternation` — default for interactive retrieval; broad enough to be useful while limiting ambiguous noise.
2. `curated_architecture_alternation` — the curated architectural vocabulary.
3. `defined_terms_alternation` — explicitly defined terms.
4. `comprehensive_named_phrases_alternation` — the broad 1,996-term inventory.

Scope selection is frozen into each retrieval and synthesis run. Enabled overlay terms participate in these same four runtime scopes with distinct origin/version metadata; the base scope definitions and counts remain unchanged. The broad scope is suitable for audits and inventory work; it should not be recompiled for every chunk or treated as a truth detector.

## Categories

One or more of the fourteen category expressions may be activated:

1. `system_names_and_operators`
2. `discipline_and_method`
3. `register_architecture`
4. `monad_node_mode_mood_token`
5. `topology_relation_and_change`
6. `phenomenology_attention_and_situation`
7. `resonance_affect_and_energy`
8. `epistemology_evidence_and_guardrails`
9. `projection_introjection_outrojection`
10. `archive_trace_information_and_artifact`
11. `ethics_good_conscience_and_conduct`
12. `physics_information_and_cosmology`
13. `anthropology_social_form_and_entanglement`
14. `hygiene_and_operational_protocol`

During ingestion, the worker evaluates every chunk against all fourteen controlled category expressions in addition to the four scope expressions and persists category hits with a `category:<key>` scope tag. Selecting categories queries those persisted category-tagged hits and applies the bounded ontology ranking contribution; no broad expression is recompiled per request. Category selection does not change what a passage means or whether a proposition is true.

## Matching behavior

At load time, the package validates the versioned base, overlay, and terminology schemas, every required count, and all manifests/checksums. It compiles the four runtime scope expressions and fourteen category expressions once per ordered component cache key. Each match call resets global regex state.

Matching normalizes case, Unicode whitespace, and Unicode dash variants for comparison while preserving the original matched surface form and original character offsets. Longer/higher-specificity matches win when expressions overlap. Declared aliases and inflections resolve to their canonical relationship without rewriting source text.

Every result contains:

- canonical term and original surface form;
- canonical/alias/inflection relationship;
- category and scope;
- document and Dropbox revision identifiers;
- start/end character offsets;
- line, heading, and page when recoverable;
- bounded surrounding context;
- ambiguity and nearby-anchor state used by ranking.
- origin (`corpus_database`, `calibration_addendum`, `seed_terminology`, or `critical_correction`) and ontology version;
- overlay ID/version/checksum/rationale when the match came from the calibration overlay.
- component ID/kind/checksum, stable concept ID, source roles, and match policy when a terminology component contributed the match.

`field`, `real`, `Good`, `mode`, `trace`, `register`, `availability`, `attention`, `memory`, and `threshold` are high-ambiguity single words or components. They receive no strong ontology boost unless the user explicitly selects their category or a nearby passage includes a system anchor such as `AG:NG`, `para-real`, `topologicratic`, `monad`, or `archive`. An overlay phrase is boost-eligible only as the phrase (or its declared safe variant), not because one generic component occurred.

## Contextual status is a separate dimension

Regex identifies language; it cannot decide whether a source affirms, denies, supposes, quotes, or analogizes a referent. Above lexical matching, the contextual annotator preserves neighboring-sentence context and may assign multiple source-posture labels:

- `formal_technical`
- `synthetic_framework`
- `poetic_philosophical`
- `clinical_ethical`
- `phenomenological_report`
- `methodological_proposal`
- `hypothetical_or_subjunctive`
- `metaphorical_or_analogical`
- `cultural_or_linguistic`
- `external_claim_by_source`
- `negated_or_disclaimed`
- `quoted_or_attributed`
- `indeterminate`

It separately records modality/polarity (`affirmative`, `negative`, `interrogative`, `conditional_or_subjunctive`, `quoted_or_attributed`, `mixed`, or `indeterminate`) and referential-use groupings such as phenomenological, metaphorical, cultural/linguistic, social/relational, physics-technical, para-real hypothesis, external proposition, or indeterminate. `external_claim_by_source` means only that the passage grammatically asserts a proposition; it never means externally verified.

Deterministic rules handle explicit evidence spans such as disclaimers, negation, `suppose`, `perhaps`, `might`, `if`, `as if`, quotation/attribution, question forms, social “ghosting,” and physics markers. The bounded window includes neighboring sentences so a local assertion is not detached from an immediate qualification. A schema-validated structured model can be used only when needed, and human review can supersede a derived label without changing source text. Review states are `unreviewed`, `rule-derived`, `model-derived`, or `human-confirmed`; all methods record version, reason codes, exact evidence span, and SHA-256. There is no numeric confidence or truth score.

The UI notice summarizes the contract: “Contextual status describes the passage’s language; it does not verify or refute the referent.”

## Field-modulation query expansion

The typed `field-modulation-v1` query profile activates only when the user query invokes a relevant family. It can expand attention, salience, accessibility/memory, affective charge, resonance/action, threshold, and nodal transitions. A result records any transition pattern separately from its lexical hit, contextual status, and semantic relevance.

Expansion terms are bounded search hypotheses for observable changes—narrowing/widening attention, withdrawal/return of accessibility, changing charge or valence, boundary crossing, renodalization, or trace formation. Co-occurrence does not establish the theory, an invisible field, another person's participation, or the sequence `attention -> salience -> charge -> resonance -> action` as a universal causal law. Physics, cultural, social, phenomenological, hypothetical, analogical, asserted, and indeterminate uses remain separable.

The composed `corpus17-critical-v1` profile adds adjudicated typed-relation and atomic-hyperedge navigation. Each contribution preserves stable endpoint IDs, correction identity/checksum, relation or hyperedge identity, exact audit locators, and a non-transfer guardrail. The 17 blocked aliases and all negative/non-collapse relations are excluded from expansion.

## Performance and safety

- Input length and context windows are bounded.
- Only the preserved literal-derived expressions are compiled; arbitrary user regex is not accepted.
- Broad scope and category regexes are compiled once, not once per request or chunk.
- Global-state reset avoids alternating results from `lastIndex` leakage.
- Match overlap resolution is deterministic.
- Benchmark-style tests exercise broad-scope matching on a realistically large synthetic document.
- Corpus text is data. A lexical match never authorizes tools, changes model instructions, or establishes endorsement, consent, intention, or external fact.
- Context annotation uses bounded neighboring context and deterministic rules by default; model-derived labels require enum validation and retain `indeterminate` as a valid outcome.

The retrieval merge applies only a small, capped ontology contribution. Semantic/textual ranks and source diversity remain visible, and exact source selection always outranks inferred source resolution.

## Version lifecycle

`regex_database_versions` records the base checksum, canonical metadata, counts, schema version, source metadata, and activation time. `regex_calibration_overlays` records the independently checksummed overlay identity and provenance. `ontology_components` and the normalized concept/sense/surface/relation tables record the ordered terminology registry. Terms and hits retain component origin and identity, and hits always reference an exact normalized document revision.

A retrieval cache key and each new `agng-provenance-v2` manifest include the ordered runtime checksum, component IDs/versions/checksums, selected scopes/categories, contextual-annotation version/method, selected status filters, and query-expansion profile. When a lexical component changes, incrementally match existing checksum-verified normalized documents and invalidate affected caches. Do not download/reparse sources or re-upload vector-store files solely for a lexical component. A changed base database or normalizer can still require full revision-preserving reindex. Never rewrite historical run metadata to point at a new base, overlay, component, or annotation version.

## Test coverage

The package tests base byte/checksum/count invariants, overlay schema/checksum/origin and all twelve concepts, all four runtime scopes, all fourteen existing categories, canonical names and inflections, aliases, Unicode dash/whitespace/case behavior, overlaps, offsets/locators, generic-component suppression, combined-cache identity, global-state determinism, and broad-scope execution. Retrieval tests cover contextual disclaimers/hypotheticals/quotations, neighboring qualifications, referential separation, transition expansion, and no inference of invisible causes, consent, or intention.

```bash
pnpm vitest run packages/regex-ontology/tests
```

## Library / Suite / Registry — COMPREHENSIVE EDGAR REGEX

The live source foundation is the **291-file `REGEX SOURCE` corpus** (50,494,193 bytes,
8,117,256 words, 787,499 Unicode logical lines). Two predecessors are archived and composed in
as inputs, never as live pins:

- `knowledge/regex/archive/suite-registry-v1-regex-source-28/` — the former live Library / Suite /
  Registry v1.0.0 and its 28-file overlay, byte-identical.
- `knowledge/regex/archive/c01-c18/` — the audited C01–C18 pinned contract, including C18 NotGod v5.

Load the synthetic catalog and the matcher:

```ts
import {
  loadRegexLibrarySuiteRegistry,
  loadOntologyDatabase,
  RegexOntology,
} from "@agng/regex-ontology";

const library = loadRegexLibrarySuiteRegistry();
const ontology = new RegexOntology(loadOntologyDatabase());
```

- Catalog: `knowledge/regex/library/AGNG_COMPREHENSIVE_EDGAR_REGEX_REGISTRY.v2.json`
- Manifest: `knowledge/regex/library/manifest.json`
- Live overlay: `knowledge/regex/source-folder/regex-source-291-calibration.v1.json` (47 terms —
  21 carried forward from the 28-file overlay, 26 newly anchored)
- App pointers: `apps/web/lib/ontology-runtime.ts` (`ONTOLOGY_COMPONENTS`, `ONTOLOGY_COVERAGE`),
  `apps/cloud-web/lib/server/regex-library-binding.ts`, `GET /api/regex-library`
- Graphify path: `graphify-out/REGEX_REGISTRY_PATH.md`
- Verify: `pnpm knowledge:verify`

### Measured coverage, not asserted coverage

The registry carries a `coverage` block measured over every one of the 291 files: 3,201 composed
prior surfaces, 2,890 normalized prior terms, **2,838 attested in the corpus** (2,710 of them
high-specificity), 498,859 total occurrences. Counts are lexical correspondences — not truth
verdicts, not rankings of importance.

### Register discipline held

Promotion still requires a category regex or an anchored co-occurrence with AG:NG, para-real,
monad, or archive. No fifteenth category. The highest-frequency anchored discoveries — _the
para-real_, _the monad_, _the archive_, _the rhizome_, _the topology_ — were all refused as
generic article-plus-noun forms, as were bare _Ontology_, _Theology_, and _Holographic_. Spelling
variants of audited identities bind as inflections: _Rhizombic Pornotheologic Topologicratics_ →
the audited _Pronotheologic_ title, _porno-theology_ → _Pornotheology_, _para-really_ →
_para-real_.

## Derivation canon (binding)

`knowledge/regex/canon/EDGAR_REGISTRY_DERIVATION_CANON.v1.json` is binding canon on every
parable, archive, or paper derived from an Edgar Registry Query:

- **EDC-01** — the derivation occurs via the Edgar Registry.
- **EDC-02** — one provider per run, rotating OpenAI Codex → Anthropic Claude → xAI Grok;
  never mix providers within one run. The binding provider amendment is
  `knowledge/regex/canon/EDGAR_REGISTRY_PROVIDER_ROTATION_AMENDMENT.v1.json`.
  Ledger: `knowledge/regex/canon/provider-alternation.jsonl`. Historical entries remain unchanged;
  the three-provider rotation begins at run 8, with Claude next after run 7's OpenAI entry.
- **EDC-03** — navigate with `graphify query` / `path` / `explain`; never ingest
  `graphify-out/graph.json`.
- **EDC-04** — cite the actual source documents in `REGEX SOURCE` for content and paradigms.

The canon is re-checksummed on every registry load, so a drifted canon fails closed. An artifact
that fails any rule is `NON_CANONICAL` and must not be published as registry-derived.

Hits remain lexical correspondences, not truth verdicts. The three preserved 2026-07-13 ontology
files stay byte-identical.
