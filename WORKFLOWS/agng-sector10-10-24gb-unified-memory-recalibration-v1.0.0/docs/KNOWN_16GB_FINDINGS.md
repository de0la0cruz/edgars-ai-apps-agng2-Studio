# Known 16-GiB Findings

This package's build-environment scan found 18 explicit references across the locally available Sector 13B, Sector 14, Sector 16, and top-level Sector 14 delivery-prompt surfaces. This is an accelerator for the physical-host scan, not evidence that the live project contains only 18 references.

## Material findings

| Sector | Surface | Why it matters | Required disposition |
|---|---|---|---|
| S14 | `config/policy.v1.json` | Binds expected physical memory to `17179869184` | Versioned policy successor bound to live-proved `25769803776` |
| S14 | `src/validation.mjs` | Executable platform-green equality uses the old byte count | Versioned code successor plus positive/negative tests |
| S14 | `tests/helpers.mjs` | Test host default encodes the old host | Successor fixture; retain negative 16 GiB rejection test |
| S13B | resource policy template | Names `APPLE_SILICON_M4_16GB` | Successor host class; keep measured values unbound until canaries |
| S13B | Owner prompt and resource documents | Guides a 16 GiB operating phase | Add 24 GiB measured-successor guidance; do not impose a fixed model-size ceiling |
| S16 | Owner closeout prompt | Directs protection of a 16 GB host | Point closeout to the adopted S10.10 measured profile |
| S14 | historical top-level delivery prompt | Records the prior package's actual premise | Preserve bytes and publish an explicit supersession pointer |

## Why a global replace is prohibited

The token `16` can be a sector number, schema version, line count, hash fragment, timeout, port, historical quotation, or a true predecessor fact. Even `16 GB` may correctly describe an Air host, a Docker allocation that should stay smaller, or the prior run. Each occurrence requires a typed disposition. Unknown occurrences block green until reviewed.

## Live scan controls

The local agent must resolve all 21 sector roots and scan their active workflows, code, configuration, prompts, tests, and examples. It must also hash preserved archives before and after. Source/canon and runtime database directories are excluded because this is a workflow calibration, not a content rewrite.
