# Machine order (deterministic checklist)

Agents and Owner tools follow this order. Skip nothing that applies.

```text
M0  Read AGENTS_READ_FIRST.md
M1  Bind worktree abs path + leadRoot=C0
M2  Confirm role-map v5 triad (A0/C0/G0); do not treat Cursor as root
M3  Confirm bridge does not claim E4 / triad GREEN
M4  Owner audit constitution + threat model + routing grammar
M5  Confirm Tailscale IPv4 (live)
M6  Confirm Pushover credentials exist OUTSIDE git
M7  Create bridge state directories if missing
M8  Build/verify Shortcut name AGNG_C0_OwnerAction
M9  Open request: write request.v1.json + status PENDING + optional prepop
M10 Send Pushover with url text=MODE%7C%7CREQUEST_ID
M11 Poll response.v1.txt until admit or EXPIRED
M12 Parse STATUS||ROUTE||BODY per ROUTING_GRAMMAR.md
M13 Write admit.v1.json; archive request dir
M14 If ROUTE:G0/A0/TRIAD → emit referential PEACH/MCP handoff only
M15 External effect only if aen-triad surface gates + Owner seal allow
M16 Never replay EXPIRED or archived requestId as fresh APPROVED
```

## Fail-closed exits

| Condition | Exit |
|---|---|
| Missing requestId in Shortcut | Stop; no SSH |
| Parse failure | QUARANTINED; ask Owner |
| Timeout | EXPIRED |
| Suggested AEN publish but triad not ready | C0 may still record APPROVED intent; G0 must refuse effect |
| Secrets detected in summary | Refuse to send Pushover; local terminal only |
