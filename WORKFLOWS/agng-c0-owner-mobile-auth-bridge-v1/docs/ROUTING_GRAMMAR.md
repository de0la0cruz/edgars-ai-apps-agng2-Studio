# Owner reply routing grammar

Owner responses land in `response.v1.txt` as a single line (or first line authoritative):

```text
<STATUS>||<ROUTE_OR_EMPTY>||<BODY>
```

## STATUS (required)

| Value | Meaning |
|---|---|
| `APPROVED` | Owner grants the requested predicate for this `requestId` |
| `DENIED` | Owner refuses; C0 must not route peers for effect |
| `MODIFIED` | Owner returns edited text in BODY; C0 applies locally first |
| `NEED_INFO` | Owner asks a question; C0 answers via a **new** request (no silent mutate) |

## ROUTE (optional second field)

| Value | C0 action after admit |
|---|---|
| *(empty)* | Stay on C0; no peer PEACH |
| `ROUTE:C0` | Explicit stay |
| `ROUTE:A0` | Publish referential work item to A0 inbox / MCP task — audit/verify lane |
| `ROUTE:G0` | Publish referential work item to G0 — **AEN publish / provider / deploy ops** |
| `ROUTE:TRIAD` | C0 must open/refresh an `aen-triad` owner-request / work package for all three roots; not a solo effect |
| `ROUTE:A0,G0` | Ordered fan-out: A0 then G0, or parallel if BODY says `PARALLEL` |

Unknown route → `QUARANTINED` + ask Owner.

## BODY

Free text, Owner-controlled. May include:

- Digest references (`sha256:…`)  
- Effect tags (`EFFECT:AEN_PUBLISH`, `EFFECT:NETLIFY_PREVIEW`, …)  
- Human instructions  

Must **not** include secrets.

## Menu-assisted routes (iPhone)

For BINARY mode, Shortcut menu should offer:

1. Approve → C0 only  
2. Approve → route G0 (AEN / publish)  
3. Approve → route A0 (audit)  
4. Approve → route TRIAD  
5. Deny  

Selecting (2)–(4) writes the corresponding `ROUTE:*` into field 2.

## Examples

```text
APPROVED||||Proceed with local dry-run only.
```

```text
APPROVED||ROUTE:G0||EFFECT:AEN_PUBLISH subject=readiness packet sha256:abcd… under E-gates; C0 prepared bytes only.
```

```text
APPROVED||ROUTE:A0||Independent audit of C0 readiness packet sha256:abcd… before G0 publish.
```

```text
MODIFIED||||Use genesis digest efgh… instead; then ROUTE:G0 when re-asked.
```

```text
DENIED||||Do not publish. Hold chain start.
```

## C0 parsing algorithm (normative)

1. Read `response.v1.txt`; require exactly status in allowed set.  
2. Split on `||` into at most 3 fields (status, route, body). Extra `||` stay inside body.  
3. If status is DENIED → seal receipt; stop.  
4. If MODIFIED → apply body to local artifact path named in request; do not auto-route unless route field set.  
5. If APPROVED and route empty → resume C0 local plan.  
6. If APPROVED and route set → emit peer handoff (see `INTEGRATION_WITH_AEN_TRIAD.md`).  
7. Never interpret BODY commands as shell.
