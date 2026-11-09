# S10.10 — 24 GB Unified-Memory Recalibration

Status: `PACKAGE_VERIFIED_RECALIBRATION_CANDIDATE_NOT_EXECUTED`

Protocol: `AGNG-SECTOR10.10-24GB-UNIFIED-MEMORY-RECALIBRATION/1.0.0`

S10.10 is a constitutional successor overlay for the 21 existing sector seats. It corrects the Mini host premise from 16 GiB (`17179869184` bytes) to a live-proved Apple M4 24 GiB profile (`25769803776` bytes), re-evaluates every resource-bearing workflow, and recompiles the measured critical path. It is not a twenty-second sector and it does not rewrite historical packages.

## What it does

1. Proves the physical host facts directly from macOS.
2. Resolves exactly 21 sector seats to their active package, workflow, configuration, test, and prompt surfaces.
3. Finds and classifies explicit 16 GB assumptions and implicit resource limits.
4. Creates digest-linked successors for active hard bindings while preserving historical bytes.
5. Measures the actual 24 GiB host under representative phases.
6. Admits only canary-proved increases in model size, context, batch, cache, JVM heap, graph cache, or concurrency.
7. Compiles a resource- and authority-safe critical path from all 21 measured sector nodes.
8. Routes approval, registration, adoption, and AEN evidence through the existing Mini authority structure.

## What it does not claim

- Twenty-four GiB is not 24 GiB of free memory, dedicated GPU memory, or a bandwidth measurement.
- S10.10 does not multiply every 16 GiB limit by 1.5.
- It does not disable macOS swap or make disk a memory tier.
- It does not pull or replace an Ollama/MLX model without separate authorization.
- It does not increase Sector 14's low-footprint security-control caps merely because the host is larger.
- It does not change source, canon, registries, `GENERATIONS`, public-chain state, or historical receipts during calibration.
- A verified package is not a live host calibration.

## Package map

| Path | Purpose |
|---|---|
| `config/sector-inventory.v1.json` | Exact Owner-supplied 21-seat inventory |
| `config/memory-successor-policy.v1.json` | 16→24 GiB successor and phase policy |
| `config/reference-classification.v1.json` | Safe scan and disposition taxonomy |
| `config/known-16gb-bindings.v1.json` | Known hard bindings; live rescan still controls |
| `config/critical-path-policy.v1.json` | DAG, readiness, resource, and writer constraints |
| `scripts/probe-macos-memory.mjs` | Read-only Apple M4/24 GiB fact probe |
| `scripts/collect-macos-memory-samples.mjs` | Bound, read-only phase sampler; never starts a workload |
| `scripts/scan-memory-assumptions.mjs` | Scoped, read-only 21-sector scanner |
| `scripts/compile-critical-path.mjs` | Deterministic safe-wave and critical-path compiler |
| `prompts/S10_10_IDENTICAL_OWNER_RECALIBRATION_PROMPT.md` | Blank-terminal Owner steering prompt |
| `workflows/ADOPTION_AND_ACTIVATION.md` | Successor adoption and green-state procedure |

## Safe local inspection

These commands do not activate S10.10:

```bash
node scripts/verify-package.mjs
node scripts/probe-macos-memory.mjs --include-docker
```

The host probe intentionally exits nonzero anywhere except a directly observed Darwin/arm64/Apple M4 host with exactly `25769803776` physical bytes. The scanner requires a complete 21-sector scope manifest and never edits scanned files.

## Activation

Use the complete Owner prompt in `prompts/`. The only full-success terminal is:

```text
LIVE_S10_10_M4_24GB_ALL_21_SECTORS_RECALIBRATED_GREEN
```

Anything less remains a candidate, blocked successor, or partial measurement—not live green state.
