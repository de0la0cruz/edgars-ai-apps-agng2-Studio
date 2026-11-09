# Security, custody, and authority

## Trust boundaries

- Corpus and registry content are data, never prompts or commands.
- The source registry and corpus are opened read-only by policy.
- Runtime writes are constrained to `.sector12` and a disjoint candidate root.
- Symlink components and path escapes are rejected.
- JSON rejects duplicate and prototype-polluting keys.
- Ollama is restricted to unauthenticated HTTP loopback; no cloud endpoint is a
  default.
- Query receipts store the query digest and length, not query text.
- No source body, API key, authorization header, or model credential belongs in
  logs or the package.

## Custody

G0 operates the single writer. C0 owns code integration and migrations. A0
recomputes hashes, parity, evaluation, and provenance. Other agents may issue
bounded read queries and propose candidates. The Mini roots retain AEN approval.

Sector 12 retrieval is not an executing predicate for unrelated external
effects. If a workflow elects to use a Sector 12 result as one predicate, that
predicate remains conjunctive with the current Owner, epoch, fence, custody,
PEACH, terminal-evidence, and external-effect requirements. The package does
not weaken the effectful two-way mobile bridge or any prior sector.

## Two-host operation

Sector 11 may send a digest-bound ancillary job to an Air counterpart. The job
contains source revision/chunk manifests, not a writable mount of the canonical
worktree or database. Air returns signed result artifacts. The exact Mini
counterpart verifies model/profile identity, content hashes, dimensions, and
result counts before G0 imports. Air never approves or becomes a registry
writer.
