# Claude-compatible S13–S26 successor candidate

Status: OFFLINE CANDIDATE WITH EXACT CONTRACT BLOCK. Not independently audited, selected,
admitted, integrated, GREEN or LIVE. This directory does not change `bin/cerg`,
the local MLX predecessor, H5's local-only contract, the old audit-only STOP,
any corpus, canon, provider ledger, or GbotAR0 tip.

**New exact blocker discovered during implementation:**
`S13_LOCAL_ONLY_CANDIDATE_CONTRACT_REQUIRES_ADMITTED_SUCCESSOR`.
S13 `operator_surface.py:189` and `docs/B10_INTEGRATION_ACCEPTANCE.md` require
`sourceLocalOnly=true`; `docs/COMPATIBILITY_MATRIX.md` forbids silently moving
to a cloud inference provider. A real Claude request cannot be represented as
local-only processing. The CLI deliberately stops before any real request.
The real branch is an implementation candidate, not acceptance evidence.
`CONTRACT_PROPOSAL.v1.json` names the necessary versioned change; A0/G0 must
reconcile it before removal of this stop under a separately admitted successor.
No flag waives this stop.

## What this implements

A concrete standard-library HTTPS Anthropic Messages client in a bounded child
process; exact G0-admission decoding; same-run five-RASe and H4 exact-span checks;
one generation attempt; raw evidence persisted before interpretation; run-local
candidate/critique; and offline-tested run/resume wiring that consumes only S13's
CANDIDATE edge and stops at independent AUDIT. Real execution is blocked by the
contract conflict above. No audit or registration is manufactured.
An interrupted or uncertain send is never retried. Both adapters see a shared
generation-start fence. The effective local uid remains trusted.

All tests use synthetic evidence, fake API responses and harmless local workers.
No real model or corpus has been exercised. The remote client imports neither
the reference `membrane.py` nor an SDK with implicit retries. It contacts only
`api.anthropic.com:443/v1/messages`; redirects, tools, agent config, ambient
proxy variables and fallback providers are not supported. The worker receives
only the API key and a minimal environment, never a copied user environment.
The API key is never placed in a request journal or command argument.

API contract consulted: https://platform.claude.com/docs/en/api/messages/create
(2026-10-03). Model is not chosen here; exact model identity, rates and limits
must be independently admitted. Completion must be text-only `end_turn` with
matching model and measured usage; truncation, refusal and malformed output stop.

## Offline verification

From the AGNG2 repository:

```sh
runtime/sector13-g-rag-op-constitutional-v2.6.1/env/bin/python -I -B WORKFLOWS/agng-sector26-claude-backend-successor-20261003/tests.py
runtime/sector13-g-rag-op-constitutional-v2.6.1/env/bin/python -I -B WORKFLOWS/agng-sector26-cerg-playable-runtime-v1.1.0/tests/run_suite.py
```

No installation or provider call is part of these commands. System Python lacks
the predecessor's jsonschema dependency; use the existing environment above.

## Candidate CLI (not a current permission to generate)

Use the frozen manifest SHA from the implementation receipt:

```text
<pinned-python> -I -B <this-directory>/cerg-claude.py face --manifest-sha <sha>
<pinned-python> -I -B <this-directory>/cerg-claude.py doctor --manifest-sha <sha> --admission <G0-file> --admission-sha <sha>
<pinned-python> -I -B <this-directory>/cerg-claude.py run --manifest-sha <sha> --admission <G0-file> --admission-sha <sha>
<pinned-python> -I -B <this-directory>/cerg-claude.py resume --manifest-sha <sha> --admission <same-G0-file> --admission-sha <same-sha>
```

Run/resume are identical with respect to invocation idempotency. Missing pins
fail closed. No CLI option permits test fixtures as real generation. An expired
admission may only read back an already complete, byte-intact result; it cannot
start a call. Partial/malformed/uncertain completion requires explicit external
reconciliation, not a blind successor invocation. `doctor` never dispatches.

## Proposed versioned contract — A0/G0 must decide, not implied by this code

`runtime.py` defines closed schemas. The input is an operator-pinned G0
`agng.s26.claude-execution-admission.v1`, scope
`ONE_CLAUDE_MESSAGES_GENERATION_NO_EXPORT`. It must bind:

- This exact manifest, a distinct G0 Claude runtime selection and exact A0 audit.
- A run-specific bundle, single M01 witness <=1 MiB, bounded selected quotes,
  exact revision/edition/UTF8_BYTE spans with qualifications and countercontext,
  and five already accepted independent same-run RASe descriptors.
- An explicit Claude model/profile, one-call authorization, decimal rate strings,
  positive spend ceiling, exact request-digest-bound input-token upper-bound
  evidence, and G0's EDC policy with exact registry/canon/provider-ledger/Graphify
  references. The upper bound and rates must be substantiated by G0; this client
  does not guess a tokenizer or perform an unadmitted token-count API call.
- Fresh `agng.s26.m06-claude-remote.v1` resource evidence, exact boot/chip,
  >=6 GiB reserve, <=512 MiB swap delta, exclusive phase, and observed absence of
  the exact accepted Spark PID. Remote generation is named explicitly, never
  disguised as MLX. Resource observations recur during the child lifetime.
- A pinned Python executable plus exact standard-library and site-packages
  inventories (`agng.s26.python-runtime-inventories.v1`), Python/OpenSSL versions,
  private run staging, and a G0-selected common phase-lock directory.

Input-token/rate bounds are admission evidence, not a provider billing guarantee.
Actual billing remains UNKNOWN pending reconciliation after a real call. Usage
outside bound is rejected after raw persistence; it cannot undo provider spend.
API credentials and explicit authorization for disclosing the exact selected
excerpts to Claude are separate prerequisites, not created by this package.

## Still missing for the actual AGNG3z deliverable

1. Independent A0 audit of this candidate and G0's non-live candidate binding.
2. A separately admitted exact runtime selection / run effect, including the new
   remote M06 policy, real model, limits, budget, credentials and source disclosure.
3. Bounded semantic selection and five-lens execution against the **real generations
   corpus**, not reuse of the 312-document SOURCE metadata intake or AGNG1/AGNG2
   lens results. This successor is a downstream continuation, not those producers.
4. Full inquiry architecture / historical external-reference admission and a
   result audit contract covering the requested >=25 forms. The one-witness
   candidate interface is not evidence of full-corpus coverage or scholarly quality.

The Owner's reported generations SHA
`59ffad8499ecf2665f3611b66da2b1c17e34ee49bab5b0cc41eae2f9cb080cf2`
and 82/84/281 counts are **reported, not remeasured by this offline task**. No real
generations were read, changed or invented. The August 20 protected snapshot is
untouched. No export, publication, canonical promotion, Path-1, Cosmos, Netlify,
P2 RFI, Graphify rebuild, runtime launcher switch or provider spend is authorized
by this implementation receipt. Next: designated A0 audit, then G0 candidate bind.
