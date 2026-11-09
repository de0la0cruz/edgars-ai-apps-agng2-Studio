# Example responses (`response.v1.txt`)

## Approve C0 only

```text
APPROVED|||
```

## Approve and route G0 for AEN publish prep

```text
APPROVED||ROUTE:G0||EFFECT:AEN_PUBLISH subjectSha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa under E-gates; dry-run first if triad not GREEN.
```

## Approve and route A0 audit

```text
APPROVED||ROUTE:A0||Independent audit of subjectSha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa before any G0 publish.
```

## Deny

```text
DENIED|||Hold. Do not publish.
```

## Modify then stay on C0

```text
MODIFIED|||Use alternate subject path docs/operations/continuity/EXAMPLE.md; re-open BINARY gate when ready for ROUTE:G0.
```

## Need info

```text
NEED_INFO|||Which chain id and H1 digest are bound to this readiness packet?
```
