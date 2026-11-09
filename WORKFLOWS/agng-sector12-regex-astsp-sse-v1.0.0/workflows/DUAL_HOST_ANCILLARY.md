# Optional Sector 11 ancillary workflow

Use this only after the Mini-only system is correct and measurement shows a
useful parallel task.

1. Mini creates a read-only job manifest containing exact source revision,
   chunk text hashes, parser/chunker profile, embedding model digest,
   dimensions, and expected output schema.
2. Sector 11 routes the job to the exact Air counterpart.
3. Air computes in a disposable replica and returns a signed result capsule.
4. The exact Mini counterpart verifies every input/output digest.
5. G0 imports under the one-writer lease and records the Air provenance.
6. A0 samples vector equivalence/tolerance and counts.

Never copy or mount the live SQLite/AEN database as a shared writable file.
For derived data, rebuilding is safer than pretending the Macs share one
address space.
