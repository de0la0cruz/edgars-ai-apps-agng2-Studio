# iOS Shortcut blueprint

Shortcut name: `AGNG_C0_OwnerAction`.

Transport: ordinary OpenSSH over the confirmed Edgars-Air Tailscale IP, user `_agngmobile`, bridge-only key, pinned Mac host-key fingerprint. Store no password in Shortcuts.

## Input

The Pushover supplementary URL runs the Shortcut with:

```text
MODE||C0-YYYYMMDDThhmmssZ-32hex
```

Accept only `BINARY` or `EDIT` and the exact 128-bit-suffix request-ID grammar.

## Inspect before presenting choices

Run exactly:

```text
inspect <requestId>
```

Parse strict JSON. Require `status=PENDING`, unexpired server deadline, expected protocol, and exact request ID. Display:

- effect class;
- exact target, surface, operation, and environment;
- AEN request ID;
- subject digest;
- target-scope digest;
- gate-bundle digest;
- execution-plan digest;
- suggested route;
- server expiry;
- authority notice.

For an external class, display this warning immediately before the menu:

> APPROVE WILL ESTABLISH THE EXACT E4 PERMIT AND AUTOMATICALLY EXECUTE THE DISPLAYED REGISTERED EFFECT. THERE IS NO SECOND DESKTOP APPROVAL. UNKNOWN OUTCOMES ARE QUARANTINED AND NOT RETRIED.

## Response

Construct strict JSON with exactly:

```json
{
  "schemaVersion": "2.0",
  "documentClass": "C0_OWNER_MOBILE_RESPONSE",
  "requestId": "<inspected>",
  "requestSha256": "<inspected>",
  "requestNonce": "<inspected>",
  "status": "APPROVED|DENIED|MODIFIED|NEED_INFO",
  "route": "<allowed exact route>",
  "body": "<bounded text>"
}
```

Encode UTF-8 bytes as unpadded base64url and run exactly:

```text
submit <requestId> <base64url>
```

For external requests, the only approval route is `ROUTE:G0`. Deny and Need Info use an empty route. Modified text never executes and requires a new request/digest.

## Forbidden Shortcut actions

- arbitrary shell or SFTP;
- use of response body as a command;
- `aenmesh owner approve`;
- direct Netlify, Supabase, Cosmos, or model-provider command;
- trust/key installation or rotation;
- route not returned by inspect;
- submission after deadline;
- treating Pushover notification tap alone as execution.

The supplementary custom URL must be opened by the Owner; notification delivery does not itself invoke approval.
