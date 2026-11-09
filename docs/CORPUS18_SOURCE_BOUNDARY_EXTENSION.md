# Corpus-18 source-boundary extension

## Decision and scope

On 2026-07-16, the owner explicitly directed that `NotGod v5.docx` is related corpus evidence and
must be included. The active source boundary therefore appends it as `C18`. It does not replace,
renumber, or remove any identity in the immutable C01–C17 ledger.

This is a source-boundary and reading-protocol extension, not a mutation of the Corpus-17 critical
terminology correction. The immutable ontology base, field-modulation overlay, audited seed, and
Corpus-17 correction remain independently checksummed and composed in their prior order.

## Versioned identities

| Identity                 | Value                                                              |
| ------------------------ | ------------------------------------------------------------------ |
| Base source contract     | `audited-corpus17-v1` (17 immutable identities)                    |
| Extended source contract | `audited-corpus18-v1`                                              |
| Boundary profile         | `audited_corpus18_v1`                                              |
| Binding schema           | `agng-corpus18-binding-v1`                                         |
| Extension                | `agng-notgod-v5-c18-source-boundary-extension-v1@1.0.0`            |
| Extension file           | `knowledge/regex/source-boundary/notgod-v5-c18-extension.v1.json`  |
| Extension SHA-256        | `6b3dd12ffff4d70edcc6b46e04b27a4b9950493e22d6b96782bb16a0908d0efd` |
| Reading protocol         | `agng-corpus18-reading-protocol-v2@2.0.0`                          |
| Prompt version           | `corpus18-reading-protocol.v2`                                     |
| Protocol SHA-256         | `3679c40940d2e7db78d875f23805087161fc18e3c29f9e71096f0fbc0c8d80c7` |

The authorized C18 identity is `NotGod v5.docx`, source SHA-256
`9c012801d5717227c639c310f822bb494a946be68a05d779813a3dfa414c0618`. The repository parser
contract records 1,014 non-empty logical blocks, 459,081 extracted characters, 460,094 composed
analysis characters, 80,211 words, no extraction warning, and analysis SHA-256
`7aee688de3f15fe4dbb9a29df41c31576c19a952f4199a411f61652ff12db4a9`.

## Runtime and persistence

Migration `0008_corpus18_source_boundary_extension.sql` adds the new profile and C18 constraints,
retires active pre-extension bindings, advances workspace protocol selectors and the built-in
Corpus Artifact template, and preserves historical rows. The physical table/API names beginning
with `corpus17` remain compatibility names; current records are distinguished by the v2 schema,
protocol, and profile identities.

Preflight must match 18 unique Dropbox file identities. Synchronization filters Dropbox input to
that exact set. Binding still requires exact filename plus source checksum, a searchable active
revision, normalized locator, and ready hosted mapping. C12 and C13 remain distinct identities with
their established duplicate-equivalence weighting; C18 has full independent-evidence weight.

## Activation and rollback

1. Run `pnpm knowledge:verify`, the focused source/protocol/schema tests, and `pnpm test:all` in
   provider-free mode.
2. Back up PostgreSQL and inventory normalized storage before applying migration 0008.
3. Start web and worker with the same build, protocol, and normalized-storage identities.
4. Open **Settings → Corpus-18 boundary**, inspect `/Corpus/Input`, and require `18/18`.
5. Activate the exact set and run one manual synchronization. Do not begin retrieval until all 18
   revisions are searchable and the v2 binding is active.

Rollback disables the Phase-7 selector, pauses the current audited root, and retires the v2
binding. It does not delete Dropbox sources, rewrite C01–C17, mutate C18, or alter historical
provenance. A database restore must be coordinated with any provider objects created after the
backup.

## Live activation result

The 2026-07-16 authenticated preflight passed exact 18/18 and the owner activated the boundary.
Initial sync `9e127b11-e9ab-4426-a5b1-b24298835d95` completed all 18 included sources; same-session
repeat sync `e564a7ed-0373-4811-ae8a-ea551c9c326b` completed with zero changed files, uploads,
downloaded bytes, retries, or failures. The active binding is
`48e1e213-8526-4cd8-b8fc-65157fe478bd`, SHA-256
`5487af8ec7a7ab412b3510eeb112a771c518ed69f84506d06f76045b3eb12883`, with 18 ordered members.

Chat reloaded to 18/18 authorization and retrieval `2426f6f4-8c58-4514-9fe7-36b9989b55d0`
froze all 18 exact revisions before the genuine provider request. Two citations were persisted and
remain inside that frozen set. No Corpus-18 synthesis or output write was performed. Overall Phase
7 resumes at the separate Artifact Studio generation, owner approval, and save acceptance.
