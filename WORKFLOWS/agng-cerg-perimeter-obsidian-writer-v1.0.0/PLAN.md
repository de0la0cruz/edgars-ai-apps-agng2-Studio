# P5.1 guarded local projection writer — implementation slice

Owner request: `proceed`, after the dedicated-target provisioning receipt
`f40e79bd35127ffd9847c7394a7f13772e1dd57f472aa7394c8c1b37be4eabff`.
This slice builds and tests a successor; it does not select or enable an adapter.

## Scope

- This new package and one create-once Capp0 proof packet only.
- Preserve the 69-file offline package, source archive, core packages, activation,
  checkpoints, target binding and all prior receipts byte-for-byte.
- Implement a Node 24 command face with bounded strict JSON and a Unix
  descriptor-relative filesystem helper. No new dependencies or service.
- Read the real core's verified, COMPLETE, audited/registered result; never accept
  a synthetic fixture as runtime evidence. Test doubles remain test-only.
- Bind host/boot, exact checkpoint, target inode, tenant/request/run, output bytes,
  privacy, collision policy, measured resources and exact Owner execution scope.
- Create-once projection, journal and receipt. No overwrite, deletion, retry after
  uncertain effects, source import, draft export, Sync, plugin or UI operation.

## Acceptance commands

`node --test WORKFLOWS/agng-cerg-perimeter-obsidian-writer-v1.0.0/test/*.test.mjs`

`node WORKFLOWS/agng-cerg-perimeter-v1.0.0/scripts/check.mjs --offline`

Read-only real binding check and current-boot product status; manifest checks of
both frozen dependencies and old target packet. Actual canary requires an exact
eligible result and a separately bound one-note execution contract. A0 audits
only the later executed canary, not these fixtures.

## Stop conditions

PASS is implementation/fixture proof only. No GREEN/LIVE or audit closure.
If the real result is unavailable, report its verified named wait and stop before
any projection. Do not manufacture a candidate, class, approval or missing gate.
