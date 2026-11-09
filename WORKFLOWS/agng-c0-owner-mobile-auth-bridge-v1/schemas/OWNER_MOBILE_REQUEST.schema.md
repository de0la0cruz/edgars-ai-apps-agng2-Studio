# Schema: OWNER_MOBILE_REQUEST (v1)

Text schema for `request.v1.json`.

## Required

| Field | Type | Rule |
|---|---|---|
| `schemaVersion` | string | `"1"` |
| `documentClass` | string | `C0_OWNER_MOBILE_REQUEST` |
| `requestId` | string | `^C0-[0-9]{8}T[0-9]{6}Z-[a-f0-9]{8}$` |
| `openedAtUtc` | string | ISO-8601 Z |
| `expiresAtUtc` | string | ISO-8601 Z; > openedAtUtc |
| `leadRoot` | string | `"C0"` |
| `mode` | string | `BINARY` \| `EDIT` |
| `effectClass` | string | see enum below |
| `subjectSummary` | string | ≤ 240 chars; no secrets |
| `worktreeAbsPath` | string | absolute path to this repo |

## Optional

| Field | Type | Rule |
|---|---|---|
| `subjectSha256` | string | 64 hex; required if effectClass is AEN_* |
| `suggestedRoute` | string | `ROUTE:C0` \| `ROUTE:A0` \| `ROUTE:G0` \| `ROUTE:TRIAD` \| `ROUTE:A0,G0` |
| `tty` | string | e.g. `/dev/ttys002` display only |
| `peerContext` | object | `{ "a0Connected": bool, "g0Connected": bool }` |
| `relatedReceiptPaths` | string[] | relative to worktree |
| `priority` | number | Pushover priority 0 or 1 |

## effectClass enum

```text
LOCAL_DANGEROUS
LOCAL_PUBLISH_PREP
AEN_EXTERNAL_REQUEST
AEN_SIGN_REQUEST
AEN_BROADCAST_REQUEST
NETLIFY_PREVIEW_REQUEST
NETLIFY_PROD_REQUEST
SUPABASE_MUTATION_REQUEST
OWNER_TEXT_EDIT
OTHER
```

## Example

See `templates/REQUEST.example.md`.
