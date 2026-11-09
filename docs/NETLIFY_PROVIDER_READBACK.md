# Netlify provider readback boundary

The live release workflow must pass every provider response through
`apps/cloud-web/scripts/provider-response-projector.mjs` before comparing, logging, or preserving
it. Provider objects and HTTP response bodies are not evidence. Only the frozen primitive output
of a named projector is evidence.

## Automated readbacks

- `getSiteDeploy` and `listSiteDeploys` use `netlify-deploy` and `netlify-deploys`. The projection
  includes the bounded deploy title used for interruption recovery and the closed compact subset
  of `available_functions` and `function_schedules` observed through the pinned Netlify CLI.
  Presence is recorded separately: an omitted or null inventory never means an observed empty
  inventory.
- `searchSiteFunctions` uses `netlify-site-function-search`. Netlify's live response is the
  `{ functions: [...] }` wrapper consumed by the pinned CLI, rather than the array described by the
  installed OpenAPI document. Only account/id, name, branch, runtime, and route metadata are
  accepted.
- `listSiteFiles` uses `netlify-site-files`. It proves the file inventory of the current publish,
  not an arbitrary historical deploy. Treat the provider `sha` as opaque unless its algorithm is
  independently established; exact artifact SHA-256 evidence comes from a bounded HTTP body read
  after `getSite` proves the current published deploy.
- Stable and atomic `<origin>/404.html` reads use `netlify-public-http-artifact`. Each read rejects
  redirects, streams at most 4096 bytes, discards the body after hashing, and projects only URL,
  status, content type, byte count, and SHA-256. Both URLs must return the exact checked 214-byte
  `404.html` artifact.
- `GET /.netlify/identity/settings` uses `netlify-identity-settings`. A 200 response exposes only
  `autoconfirm`, `disable_signup`, and the six supported public provider flags. A bodyless 404 is
  classified as unavailable. Any other status or response shape fails closed.

The new live-audit shapes reject unknown keys, symbols, and accessors before reading their values.
This is deliberate: provider drift requires a code-reviewed projector update, never an ad hoc raw
response printout or a broad shape probe. Unknown fields must not be copied into audit evidence.

## Evidence that remains provider-dashboard-only

The installed Netlify OpenAPI has no read operation for persisted `functions_config`. Consequently,
the API cannot prove either of these release facts:

1. the member site's Netlify Identity stable site URL and its exact `/auth/callback` registration;
2. the deployed Identity event subscriptions, which must be exactly `identity_validate` and
   `identity_signup`.

Public Identity settings can prove invite-only registration (`disable_signup=true`), confirmation
required (`autoconfirm=false`), and enabled providers. Function search and deploy inventories can
prove registered Function names and exposed route metadata. Local manifest projection can prove
what the release uploaded. None of those readbacks proves the two persisted dashboard settings
above. Record those settings through a redacted Netlify dashboard inspection unless Netlify later
provides a separately authenticated, documented read endpoint and a closed projector is added for
it.

Safe-baseline deployment does not itself disable site-level Identity. The member settings endpoint
must be available with `autoconfirm=false`, `disable_signup=true`, and all external-provider flags
false. Device, deletion/storage, and retention must each return the exact bodyless 404 unavailable
classification. The operator must separately inspect and explicitly confirm the member stable
Identity site URL and `/auth/callback` registration before the baseline checkpoint can be sealed.

The function-free baseline cannot prove the corrected Identity Function's future event
subscriptions. Exact `identity_validate` and `identity_signup` subscriptions, with no extras, are a
mandatory dashboard acceptance gate after the corrected deployment; they are deliberately not
claimed by the pre-release baseline seal.

The local `build-scan` intentionally performs no provider readback. Immediately before the first
corrected deploy mutation, the runner reprojects all four sealed baseline deploy IDs through these
same closed readbacks. Each deploy must still exist, be the site's current published deploy, and
produce the exact containment digest recorded in the aggregate seal. All four checks finish before
the deploy loop starts; deleted, stale-current, or changed evidence therefore fails closed with
zero corrected deploy mutations.

The full current-state proof repeats immediately before each site's corrected mutation, because an
earlier site may complete while an external actor changes a later rollback base. After each
mutation, the baseline is intentionally no longer current; the runner therefore performs a narrower
noncurrent proof that the sealed deploy still exists, its deploy-level Function/schedule inventories
remain explicitly present and empty, and its atomic 404 digest still matches the checkpoint. That
proof repeats before rollback output after a failure. A missing or changed artifact yields
`AGNG_NETLIFY_CONTAINMENT_REQUIRED`. These controls require an exclusive four-site release window;
Netlify cannot provide one cross-site atomic transaction.
