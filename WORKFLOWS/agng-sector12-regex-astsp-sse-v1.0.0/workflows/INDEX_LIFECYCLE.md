# Index lifecycle

1. A0 verifies package, source projection, and ordered ontology components.
2. G0 acquires the one-writer lease.
3. The indexer enumerates authorized `.md`, `.markdown`, and `.txt` files without
   following symlinks.
4. Unchanged content digests are skipped.
5. Changed bytes create a new revision, structural tree, AST-aware chunks,
   lexical occurrences, and optional model-pinned vectors.
6. SQLite commits one document atomically; prior revisions become inactive but
   remain provenance.
7. G0 commits the index-run receipt and releases the lease.
8. A0 compares source before/after hashes and active counts.

Absent paths are not silently tombstoned. A separate reconciliation work order
must enumerate and approve them.
