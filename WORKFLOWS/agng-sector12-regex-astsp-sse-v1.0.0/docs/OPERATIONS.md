# Operations

## Normal cycle

```text
verify package → verify source/projection → acquire G0 writer lease
→ index changed revisions → commit index receipt → release lease
→ multi-reader queries → cited candidate → separate promotion custody
```

Unchanged documents are skipped by content digest. A changed path creates a new
revision identity and marks the prior revision/chunks inactive. Old provenance
remains. The package does not silently mark absent paths deleted; run a future
explicit reconciliation work order after reviewing the exact missing set.

## Backup

Quiesce the one writer, use SQLite’s supported backup mechanism or copy the
database together with `-wal`/`-shm` only under a correct SQLite backup
procedure, hash the result, and record the active projection/profile identity.
Because AST and embeddings are derived, a verified rebuild from source is the
ultimate recovery path. Query receipts and candidates are durable audit data
and should be included in backup/deletion policy.

## Recovery

On corruption or identity mismatch:

1. stop the writer;
2. preserve the suspect runtime read-only;
3. verify source and projection bytes;
4. create a fresh runtime database;
5. rebuild AST, chunks, occurrences, and embeddings;
6. compare document/revision/chunk counts and evaluation results;
7. reactivate only through AEN.

Never “repair” a mismatch by editing the source registry or historical receipt.
