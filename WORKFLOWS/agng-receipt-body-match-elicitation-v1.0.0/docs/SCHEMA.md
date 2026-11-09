# Schema — closed funnel

## 0. Object

A **match-receipt** is a LOOK judgment about whether a claimant receipt’s successor claim corresponds to a named body. It is not a WORKFLOW edit, not a permit, not GREEN.

## 1. Elicitation (claimant, create-once)

Required to run apparatus:

- tag `BODY_MATCH_REQUIRED`
- `pins.bodyClass`
- `pins.workflowPackageId`
- `pins.workflowManifestSha256` (64 hex)
- `pins.successorClaim.{kind,id}`
- optional `pins.bodyPath`, `pins.writeClass`, `pins.successorPolicy`, `pins.allowedSuccessors[]`

Absent tag → no apparatus. Tag without pins → `STOP_NO_PIN`.

`SUCCESSOR` remains lineage. `allowedSuccessors[]` is optional and not universal across receipt families.

## 2. Judgment (LOOK issuer only)

Issuer: GbotAR0 (preferred) or `PACKAGE_LOOK`. Must not be the beneficiary of `CORRESPONDS`.

Required on match-receipt:

- `body_match` boolean
- `bodyDigest` and `claimDigest` (boolean is projection; digests are SoT)
- `outcomeTag` from the closed correspondence / refuse set
- `measureDigest` when Tower has a current measure; this runner may null it
- `measuredAt`
- `lookOnly: true`, `green: false`, `actuator: false`

Claimant must not carry `CORRESPONDS`.

## 3. Write-class seats (index, closed six)

Unknown class → STOP. Templates are append/new-directory only.

| writeClass | bodyClass | path shape |
|---|---|---|
| WF_SUCCESSOR_MAP | CRITICAL_MAP_SUCCESSOR | `.context/{lane}/SUCCESSOR_MAP.…` |
| WF_ADDENDUM_PACKAGE | WORKFLOW_PKG | new `WORKFLOWS/{id}/` |
| WF_NEW_VERSION | WORKFLOW_PKG | new `WORKFLOWS/{name}-v{n}/` |
| WF_STEP_SEAT | WORKFLOW_PKG | already-planned empty seat |
| GENERATIONS_ROUTE_ONLY | GENERATIONS_ROUTE | `GENERATIONS/RLDLOMLAN/{route}/` |
| NO_WF_WRITE | NONE | none |

This package **does not perform** those writes. It only names the lawful seat.

## 4. Planes

`PLANE_LANE` · `PLANE_WF_CP` · `PLANE_WORKFLOW_PKG` · `PLANE_CERG_META` · `PLANE_INCOMING`

Incoming and mail capsules cannot be the WORKFLOW body.

## 5. Explicitly not schematized as live

- Universal `allowedSuccessors[]` on all receipt classes
- Live may-act bind
- Auto-unpark / fourth injector
- Historical SUCCESSOR remint
- S13 LIVE-as-runtime
- Path-1 / S12A remint / REGEX SOURCE write
