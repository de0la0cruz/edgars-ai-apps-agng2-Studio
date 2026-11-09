# Registry separation contract

## Names are normative

- `REGULAR_EXPRESSION_REGISTRY`: the preserved source artifact and its existing
  separately versioned ontology components.
- `REGULAR_EXCHANGE_REGISTRY`: the new independent projection and exchange
  graph used by REGEX-ASTsp-SSE.
- In the protocol acronym, **REGEX means REGular EXchange**. It does not rename
  the source regex technology.

## Base projection proof

`knowledge/regular-exchange/base-projection.v1.json` is deterministic and
contains:

- the source filename, byte length, and SHA-256;
- exact source metadata, categories, alias groups, term arrays, category
  expressions, and four aggregate regex scopes;
- stable exchange entries anchored to source JSON pointers;
- declared and recomputed counts plus per-layer digests;
- explicit statements that the projection is derived and non-truth-bearing.

The generator recomputes the same layer rules used by the source builder. It
refuses a count or checksum discrepancy. Each exchange ID derives from the
immutable source digest plus the entry’s first stable JSON pointer, not from a
normalized phrase alone.

## Component composition

The base projection does not erase the existing field-modulation, seed, or
Corpus-17 components. During live integration, the installer must discover the
current ordered runtime component manifest and bind each component by ID,
version, checksum, schema, and stable record locator. The composed exchange
identity is:

```text
base projection digest
+ ordered component IDs/versions/checksums
+ parser profile digest
+ chunker profile digest
+ embedding profile/model digest
```

An unidentifiable component blocks activation. Never copy a term out of an
overlay into the immutable base projection, and never flatten blocked aliases,
negative relations, source-local senses, or historical conflicts into synonymy.

## Lifecycle

1. Read and hash source bytes.
2. Recompute the new projection in memory.
3. Compare its canonical bytes with the installed projection.
4. Verify current component manifests.
5. Bind a new composite runtime identity.
6. Incrementally reindex derived evidence.
7. Preserve historical receipts against their prior identity.

Rollback disables the new composite identity and restores the prior active
identity. It never rewrites the Regular Expression registry or historical
evidence.
