# AGNG Convivio minutes ledger

This directory is the append-only operational minutes ledger defined by the
`AGNG_CONVIVIO` protocol. It stands beside, and is not part of, the rapport
ledger.

## Layout

- `minutes/` contains one human-readable Markdown record per meeting.
- `convenings.index.jsonl` contains one JSON object per meeting, in append-only
  order.
- `convening-index-entry.v1.schema.json` defines the minimum machine-readable
  shape of each index line.

Meeting filenames use:

`YYYYMMDDTHHMMSSZ-<meeting-type>-<meeting-id>.md`

Recognized meeting types are `BILATERAL_LIAISON_SESSION`,
`TRILATERAL_LIAISON_SESSION`, and `FULL_CONVIVIO`.

## Record lifecycle

Minutes begin as `DRAFT` while capsules, chair decisions, delivery evidence, or
acknowledgements remain outstanding. A draft may be saved and hashed, but it is
not a completed meeting and cannot support the Convivio operational milestone.
The index records the SHA-256 of the exact saved bytes. If the minutes change,
the index entry must be replaced before commit while still in `DRAFT`; after a
meeting is finalized and committed, corrections are additive supplemental
minutes rather than history rewrites.

The minutes file does not embed its own digest. Its `Minutes SHA-256` field
points to the detached value in the index, avoiding a self-referential hash.

Transmission states are `QUEUED`, `DELIVERED`, `ACKNOWLEDGED`, and
`INCORPORATED`. Delivery never implies acknowledgement.

No credentials, tokens, private signing material, raw medical information,
unnecessary personal data, or duplicated source documents belong here.
Protected evidence is referenced by canonical identifier, digest, or
authorized path.
