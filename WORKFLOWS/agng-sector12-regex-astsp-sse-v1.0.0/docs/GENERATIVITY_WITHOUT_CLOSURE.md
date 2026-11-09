# Generativity from a fixed corpus without closure

A fixed corpus can generate new questions, comparisons, and syntheses; it
cannot generate new external evidence merely by recombination. Sector 12 makes
that distinction executable.

## Spark construction

A productive query should assemble a bounded evidence set with four positions:

1. **anchor** — an exact Regular Exchange identity or explicit source phrase;
2. **structure** — its heading, typed block, sibling, dependency, or explicit
   relation neighborhood;
3. **resonance** — a semantically nearby passage under the frozen model;
4. **remainder/counterpoint** — an objection, negation, orphan, distant source,
   or low-overlap neighbor that prevents easy self-confirmation.

The resulting writing is stored as a `SPARK_CANDIDATE` with source revisions,
line/offset ranges, tier contributions, and a content hash. It is a proposed
synthesis, not an extracted fact or canonical note.

## Anti-closure tests

- Require at least two cited chunks and measure distinct source revisions.
- Collapse byte-identical sources for independent-evidence weighting while
  preserving both citation identities.
- Track orphan nodes and low-degree concepts instead of deleting them.
- Retrieve negative/non-collapse edges and immediate qualifications.
- Include at least one `OBJECTION`, `REMAINDER`, negative posture, or explicitly
  recorded absence when available.
- Compare candidate novelty against its evidence; reject mere copy assembly.
- Record unsupported propositions as questions or hypotheses.
- Never let candidate frequency turn a derived phrase into ontology authority.

## Agent roles

- Registrar: validates and indexes; it does not groom source text automatically.
- Socratic critic: produces a candidate that cites both the claimed tension and
  counterevidence; semantic proximity alone cannot label a contradiction.
- Weaver: proposes bridges among islands and states what relation is inferred,
  what is explicit, and what remains missing.

Promotion into the corpus or public application remains a separately scoped
write governed by current AEN custody and Owner authorization.
