# Isolated profiles (S13B-08)

This tree is the **only** intake for `S13B_08_ISOLATED_PROFILE` documents.

It is **not** a Sector 12A generation tree. Files under
`.sector12/generations/sector12a-wave_*` are `SECTOR12A_WAVE1_GENERATION_RECEIPT`
and are **rejected** by `scripts/isolated-profile-run.mjs`. Relabeling those
receipts as isolated profiles is forbidden.

## Layout

```
isolated-profiles/
  1a_registry/<id>.json
  1b_exchange/<id>.json
  astsp/<id>.json
  sse/<id>.json
  spark_candidate/<id>.json
```

Each file must satisfy `schemas/isolated-profile.schema.json`:
`documentClass = S13B_08_ISOLATED_PROFILE`, `source_kind = S13B_ISOLATED_MEASUREMENT`,
`legacy_s12a_promoted = false`, `contribution >= 1`.

`isolatedReceipt` on the runner output is the SHA-256 of the accepted file bytes.
It is never derived from an S12A receipt.

An empty tree is the honest default. `fiveOk` is true only when all five lenses
have a schema-valid isolated profile. Live `{lens}/*.json` files are create-once
intake products, not seated package members. `verify-package.mjs` and
`generate-manifest.mjs` exclude them. Do not absorb them into `MANIFEST.sha256`.
`isolated-profiles/README.md` stays manifested.

`scripts/isolated-rase-producer.mjs` is the Owner/installer producer. It measures
`REGISTRY_LEXICAL`, `EXCHANGE_OCCURRENCE`, `ASTSP_STRUCTURAL`,
`SSE_RESONANCE_HYPOTHESIS`, and `RASE_SPARK_PROPOSAL` on lawful roots. It writes
here only when `contribution >= 1`. Dry-run is the default. It does not rewrite
001233Z files and does not relabel S12A.

Owner decision `SOURCE_COMMISSION_GAP_PRODUCER_KEY_HOLDS` remains the package
bind: the producer key holds; the seven current roots are binds, not feeds;
`boundFeed` is null. Do not rewrite that file. An Owner successor outside the
package may pin a dest. The producer walks that dest by citation on a default
dry-run. That walk is not a package-bind rewrite, not a producer-key retune,
and not S13B-10 unpark. Explicit `--source-root=` still wins. Do not count
REGEX SOURCE `*.txt` or S12A_RASe generations as isolated profiles.
