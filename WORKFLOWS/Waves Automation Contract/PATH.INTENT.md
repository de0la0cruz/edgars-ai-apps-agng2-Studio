# PATH.INTENT
Status: SPINE — edit only when DESTINATION or a source-doc addendum changes purpose.

## DESTINATION
Unlock all sectors listed in `agent/SECTORS.md` in their latest addendum form
as dictated by `agent/SOURCE.INDEX.md`.

## CONSTRAINTS (non-negotiable)
- Source documents govern sector content. Agents do not invent sector doctrine.
- Dual map: this file is purpose; PATH.LIVE is trajectory.
- Successors may not alter this file.
- Wave close without REMAP is forbidden.
- Do not push. Do not destroy source docs.

## SECTOR ORDER
Load from `agent/SECTORS.md`. Do not duplicate the registry here.
This file only records the intended unlock sequence:

1. [sector ids in driving order — fill from SECTORS.md]
2. …
12.5 [half-sector / hinge — fill from SECTORS.md]

## WAVE SEQUENCE (planning packages)
Far waves stay coarse. Only the next wave is a work package.

| wave | intent (one line) | unlocks | depends on |
|---|---|---|---|
| W0 | Adequate source index + sector registry + contract | operating map | — |
| W1 | [fill] | [sector ids] | W0 |
| W2 | [fill] | [sector ids] | W1 |
| … | | | |

## DONE WHEN
Every sector in SECTORS.md has status UNLOCKED against its current addendum hash,
and PATH.LIVE records no open NECESSARY items.
