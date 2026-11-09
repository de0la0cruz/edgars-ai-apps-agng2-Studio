# Schema: STATE_FILE (v1)

## `status.v1.txt`

Single line, one of:

```text
PENDING
APPROVED
DENIED
MODIFIED
NEED_INFO
EXPIRED
QUARANTINED
```

C0 helper writes `PENDING` at open and `EXPIRED`/`QUARANTINED` on failure.  
Owner Shortcut may mirror STATUS into this file after writing `response.v1.txt`.

## Directory lifecycle

```text
requests/<id>/   → active
archive/<id>/    → after admit or expire
```

Do not reuse `<id>`.

## Concurrency

At most one active Owner write per `requestId`.  
C0 must not open a second request that reuses the same id.
