# CERG perimeter 1.1.0 — bounded proposal successor

Status: **P6 successor candidate**, not GREEN, LIVE, deployed, registered or independently audited.
It preserves the v1.0.0 offline fixtures and adds only local create-once P6 proposal and draft-export
paths. All provider/network effects remain disabled. The existing core and source archive are unchanged.

This package implements strict bounded contracts; five deterministic fixture transformations; a
same-process replay protocol model; and a bounded P6 command. It does not install provider SDKs,
contact providers, dispatch a CERG run, write source/core stores, or create a scheduler.

## Run

Node 24, pnpm 11. Zero third-party dependencies; no installation or credentials needed.
Run from this directory:

```sh
node scripts/verify-manifest.mjs
node scripts/check.mjs --offline
node bin/cerg-perimeter doctor
node bin/cerg-perimeter plan --request requests/obsidian.json
node bin/cerg-perimeter run --plan plans/obsidian.json
node bin/cerg-perimeter status --request-id fixture-obsidian
node bin/cerg-perimeter p6 --request p6/requests/yc-qm-proposal.json
node bin/cerg-perimeter p6 --request p6/requests/obsidian-draft-export.json
```

The other bundled names are apify, yc-qm, qm-tasks and voyage.
All legacy commands are read-only. P6 without `--act` is read-only; P6 with `--act` writes only the
bound create-once proposal/quarantine state and stops at `OWNER_ADMISSION_WAIT`. Invalid input exits 2.
No core bin/cerg extension or source-successor selection is made.

## What works, and what does not

| Adapter | Implemented offline behavior | Still held |
|---|---|---|
| Apify | Freeze synthetic pages, exact count/digest, untrusted candidate provenance | Actor/account/URL selection, acquisition, quarantine persistence, rights admission |
| Obsidian | Escaped Markdown, revision descriptors, evidence-class preservation, drift detection | Real vault selection, collision handling and guarded filesystem write |
| YC Quartermaster | Principal-scoped synthetic proposal, OWNER_ADMISSION_WAIT | Installed client, authentication, actual status proxy and deployment |
| Quartermaster Tasks | Exact synthetic task/repository/commit/receipt join; CODE_SHIPPED is independent | Connected service, authenticated endpoint and read-only project canary |
| Voyage | Deterministic fixture vector ranking and baseline recall; UNKNOWN provider cost | Provider model selection, data egress, provider response and substantive evaluation |

Synthetic /synthetic-not-on-disk/ references are content-addressed **in-memory** descriptors,
not paths claimed to exist. They never establish source or activation evidence.
Model vectors and judgments are synthetic, not performance results for Voyage or the corpus.

## Next

Read docs/IMPLEMENTATION.md, docs/OPERATIONS.md, docs/SECURITY.md and docs/AUDIT.md.
The first proposed P5 canary is a dedicated local Obsidian projection, after exact target selection,
current-boot core recovery and one designated canary auditor. Generic LIVE approval does not supply
those missing facts. Each integration has separate canary, audit, registration and LIVE predicates.
