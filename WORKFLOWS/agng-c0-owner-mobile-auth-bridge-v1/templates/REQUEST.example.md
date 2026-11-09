# Example: `request.v1.json`

```json
{
  "schemaVersion": "1",
  "documentClass": "C0_OWNER_MOBILE_REQUEST",
  "requestId": "C0-20260814T165312Z-a1b2c3d4",
  "openedAtUtc": "2026-08-14T16:53:12Z",
  "expiresAtUtc": "2026-08-14T17:08:12Z",
  "leadRoot": "C0",
  "mode": "BINARY",
  "effectClass": "AEN_EXTERNAL_REQUEST",
  "subjectSummary": "Authorize G0 to prepare AEN publish of readiness packet (digest only in sha field).",
  "subjectSha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "suggestedRoute": "ROUTE:G0",
  "worktreeAbsPath": "/Users/edgardelacruz/Desktop/Codex/2026-07-13/openai-codex-execution-prompt-ag-ng-2",
  "tty": "/dev/ttys002",
  "peerContext": {
    "a0Connected": true,
    "g0Connected": true
  },
  "relatedReceiptPaths": [
    ".agng/arm-a/live/EXAMPLE_READINESS.v1.json"
  ],
  "priority": 1
}
```

Notes:

- Placeholder sha256 is illustrative only.  
- Never put API keys in `subjectSummary`.
