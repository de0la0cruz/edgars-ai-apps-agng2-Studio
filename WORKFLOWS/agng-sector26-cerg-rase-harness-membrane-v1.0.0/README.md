# agng-sector26-cerg-rase-harness-membrane-v1.0.0

**Status:** `H1_IMPLEMENTED_AND_LOCALLY_TESTED` · `AWAITING_DESIGNATED_A0_AUDIT` · `NOT_ADMITTED` · `MEMBRANE_NOT_INTEGRATED` · `GREEN_NOT_CLAIMED` · `≠LIVE`

Human seat: [`../S26 Harness Membrane/`](../S26%20Harness%20Membrane/)

## What this is

Home for the **Cg-R / CERG-R(ASe)LDLOMLAN harness membrane** successor package (Owner t2390u–t2393u).

- Blueprint SoT: **v3.1** (`0171b572e4e49a92deb2ce29b226847387c0b773bb2ccfb96398210f87a5e7e5`), Capp0 review merged. v3.0 is the reviewed draft. v2.5 is the static-audit spine. v1, v2, v2.5, and v3.0 remain byte-intact. Historical v2.5 and H1 receipts are not rewritten.
- First build slice = **extract safe concepts into a versioned adapter**; reject prototype authority-bearing behavior.
- H0 **static** substep complete (`STATIC_READ_OK` / pin `7d92caef2d0a1d98846d0472b5c53f6100ad951d535c6db9d50dad478c93af75`). Parent lock still owed → not full H0 PASS.
- Parent remeasurement is frozen and **H1** source/output capabilities are implemented in `src/agng_grag_op/membrane/`; the slice remains unaudited and unintegrated.
- Do **not** install/import/execute `membrane.py`, do **not** claim GREEN/LIVE, do **not** lift Path-1 / Cosmos / Netlify HOLD, do **not** pip/model install.
- BIND: do **not** write into activated S13 predecessor; successor only.

## Enter

1. `docs/CERG_RASE_LDLOMLAN_HARNESS_MEMBRANE_INTEGRATION_BLUEPRINT.v3.1.md` (sha `0171b572e4e49a92deb2ce29b226847387c0b773bb2ccfb96398210f87a5e7e5`)
2. `docs/STATIC_CODE_AUDIT.md` · `docs/NEGATIVE_TESTS_V2.md`
3. `membrane/REFERENCE_ONLY.md` · `membrane/attachments/HYDRATE_STATUS.json`
4. `schemas/README.md` (successor stubs — do not mutate S13B v1)

## Layout

```text
docs/         v1–v3.0 intact + v3.1 SoT + STATIC_CODE_AUDIT + NEGATIVE_TESTS_V2 + INDEX
schemas/      MembraneToolCall / Result / SegmentationCandidate / InterpretationTrace stubs (+ BACKEND_UNBOUND note)
membrane/     REFERENCE_ONLY + attachments/ (pinned membrane.py)
profiles/     M06 profile pins later
fixtures/     empty home
tests/        H0–H7 stop-at-proof home
receipts/     create-once receipts (H0 static audit)
machine/      machine-local notes
```

## Current tip

`H0_PARENT_BIND_LOCK_CURRENT` + local H1 tests · nextExact → designated independent A0 H1 audit, then G0 successor integration only if that audit passes.
