# Philosophical Epistemics Contract

## 1. Why philosophical text needs a witness layer

The unit “document” is too coarse for a philosophical canon. A sentence may be
an authorial claim, translation, quotation, editorial apparatus, dialogue voice,
reported objection, irony, later revision or fragment. Exact bytes remain the
least disputable anchor, but their intellectual office depends on a witness.

Sector 13 B therefore separates:

- `Work` — the abstract work identity used for grouping;
- `Witness` — one exact edition, translation, revision or manuscript-bearing
  source artifact;
- `Passage` — an exact source-positioned span in a witness;
- `Voice/Posture` — authorial, quoted, interlocutory, editorial, reported or
  unknown status when evidenced;
- `ExternalReference` — a separately frozen resource used for comparison.

Unknown dates, translators, original languages and quotations remain unknown.
The system must not infer bibliographic facts merely from embeddings or prose.

## 2. Concept topology

The following are non-equivalent:

```text
surface form
  != registry entry
  != exchange occurrence
  != source-local sense observation
  != project concept candidate
  != external reference concept
  != admitted interpretive mapping
```

A `ConceptSenseObservation` is anchored to one or more exact passages. It may
record gloss, scope note, nearby contrast, temporal/edition context and mapping
candidates. It does not create a universal definition.

### Mapping statuses

| Status | Meaning |
|---|---|
| `SOURCE_EXPLICIT_MAPPING` | The cited source explicitly equates or distinguishes the terms in the asserted scope |
| `EDITORIAL_MAPPING` | Named human/editorial office supplied the mapping |
| `EXTERNAL_REFERENCE_MAPPING` | A frozen external scheme supplies the mapping |
| `MODEL_PROPOSED_MAPPING` | A model or statistical process proposes a mapping |
| `OWNER_ADMITTED_INTERPRETIVE_MAPPING` | Owner admitted an interpretive project relation; still not source fact |
| `RELATION_UNKNOWN` | Evidence does not settle the relation |

Similarity, translation dictionaries and SKOS mapping vocabulary guide
comparison; they do not license global sameness. Scope can be author, work,
edition, passage, historical interval or named inquiry. A mapping without scope
is invalid.

## 3. External schemes

SKOS supplies a useful, deliberately lightweight representation for concepts,
labels, notes, semantic relations and mappings across schemes. SHACL may be
used to validate an RDF projection in addition to the constitutional
LinkML/Pydantic contracts. OWL may describe an explicitly bounded formal domain,
but is not the default vehicle for philosophical identity or truth.

The import protocol is:

1. fetch or locate an Owner-authorized reference version;
2. freeze bytes, license/terms, retrieval date and SHA-256;
3. store outside Tier 1A, Tier 1B, source and canon;
4. translate only through strict validated records;
5. label every resulting claim `EXTERNAL_REFERENCE`;
6. preserve the reference's own concept scheme and identifiers;
7. require G0 admission before Neo4j projection; and
8. allow complete removal/rebuild without changing source authority.

No network lookup occurs during a frozen synthesis run.

## 4. Cross-lingual and etymological restraint

The system records an original-language form only when supported by an exact
source witness, admitted bibliographic apparatus or frozen cited reference.
It separates:

- transcription;
- transliteration;
- lemma;
- inflected form;
- translation equivalent;
- etymological proposal; and
- philosophical-sense mapping.

Each has its own provenance and confidence/status. A shared etymon does not
prove a shared concept. A common English translation does not collapse distinct
source-language terms. A source-language form is never injected into the
Regular Expression Registry by this module; any later registry change follows
the registry's separate Owner-controlled successor process.

## 5. Argument and discourse topology

Argument mining identifies argumentative units and candidate relations. It is
not a mechanical proof of philosophical validity. Each `ArgumentCandidate`
contains:

- exact witness and span locators for every unit;
- unit type (`CLAIM`, `PREMISE_CANDIDATE`, `CONCLUSION_CANDIDATE`,
  `OBJECTION`, `REPLY`, `DEFINITION`, `DISTINCTION`, `QUESTION`, `OTHER`);
- relation type (`SUPPORTS`, `ATTACKS`, `QUALIFIES`, `REPLIES_TO`,
  `DEFINES`, `DISTINGUISHES`, `SEQUENCES`, `UNKNOWN`);
- relation status from the four-status constitutional set;
- deterministic cues, AST context and model/profile provenance used;
- counterevidence or an explicit absence record; and
- a digest over the exact candidate object.

### Upgrade rule

Only exact source language that expresses the relation can support
`SOURCE_EXPLICIT_ARGUMENT_RELATION`. Discourse markers are evidence to inspect,
not an automatic upgrade. Headings and adjacency establish structure and
sequence only. Embeddings establish a model-specific neighborhood only. A graph
path establishes stored connectivity only.

An editorial annotation may be admitted as editorial evidence after independent
review. A model proposal may be admitted as a candidate. Neither becomes source
fact by passing schema validation.

## 6. Negative tests

The module must reject:

- a concept mapping without source/witness scope;
- an external term represented as a Tier 1A registry term;
- a translation relation represented as identity;
- a semantic neighbor represented as historical influence;
- a heading child represented as entailed conclusion;
- a discourse marker represented as sufficient proof of premise/conclusion;
- a G0 admission represented as philosophical truth;
- a missing translator or date silently inferred by a model; and
- an argument candidate with no reconstructable exact source span.

These failures produce typed rejections and remain available as remainder for
later human inquiry.
