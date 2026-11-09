# Schema: OWNER_MOBILE_RESPONSE (v1)

Authoritative line in `response.v1.txt`:

```text
STATUS||ROUTE||BODY
```

## STATUS

`APPROVED` | `DENIED` | `MODIFIED` | `NEED_INFO`

## ROUTE

Empty, or one of:

```text
ROUTE:C0
ROUTE:A0
ROUTE:G0
ROUTE:TRIAD
ROUTE:A0,G0
```

## BODY

UTF-8 text; may be empty. No secrets. Newlines discouraged in v1 (use single line); if multi-line needed, prefer base64 in v1.1.

## admit.v1.json (helper-written)

| Field | Rule |
|---|---|
| `documentClass` | `C0_OWNER_MOBILE_ADMIT` |
| `requestId` | matches request |
| `admittedAtUtc` | ISO Z |
| `status` | from STATUS |
| `route` | parsed or empty |
| `body` | string |
| `requestSha256` | sha256 of request.v1.json bytes |
| `responseSha256` | sha256 of response.v1.txt bytes |
| `completionCanSatisfyTriadGate` | always `false` |
| `custodyEffectAllowed` | always `false` |

See `templates/RESPONSE.example.md`.
