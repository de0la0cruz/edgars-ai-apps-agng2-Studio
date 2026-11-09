# Retrieval and ranking

Each query freezes the source projection and optional embedding profile.

1. Match controlled exchange identities in the query.
2. Retrieve active chunks containing those exact identities.
3. Run bounded FTS5 lexical retrieval.
4. Retrieve AST nodes matching typed/structural evidence and structural
   neighbors of exact/lexical seeds.
5. If a valid local profile is supplied, embed the query and rank active vectors
   by cosine similarity.
6. Fuse per-tier ranks with RRF.
7. Return exact source revision, path, lines, offsets, and text digest.
8. Persist an append-only receipt without raw query text.

Every result distinguishes the fused score from semantic similarity. A caller
must not compare SQLite’s negative BM25 value directly with cosine similarity.

The current structural query is intentionally conservative: source label/value
matching plus same-revision/same-heading neighborhoods. Future graph traversal
may add typed explicit relations, blocked edges, and component-defined
relations only after the existing ontology component manifest is bound.
