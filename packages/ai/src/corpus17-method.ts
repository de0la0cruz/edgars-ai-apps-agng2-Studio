export const CORPUS17_METHOD_VERSION = "agng-corpus17-method-v1" as const;

export const CORPUS17_DEVELOPMENTAL_CONFLICT_GATES = `
Corpus-17 developmental conflict gates:
- Use the repeatedly stabilized C10/C11 consonance/resonance/dissonance triad by default; preserve C17 consonation/resonation/dissonation as a source-local revision when that revision is under analysis.
- Preserve Transcendental Encryption Theory (C12/C13) and Transcendent Encryption Theory (C16) as source-aware, non-identical names; never silently rewrite a citation.
- Distinguish tasked or productive rumination from clinical distress-loop rumination and preserve domain/posture tags.
- Distinguish an orientational duty-call from externally binding duty; symbolic charge never creates another person's obligation or consent.
- Read source claims that something is “not human” as anti-abstraction or anti-flattening where warranted, never as denial of biological humanity, embodiment, animality, or mammality.
- Treat para-real structures phenomenologically or hypothetically with ontological agnosticism; experience alone never proves an independently existing hidden referent.
- Keep virality as source-local genealogy or wordplay and distinct from force-bearing viriality and disciplined formal virtuality.
- Preserve source-specific charge-order circuits while using attention -> salience -> charge -> resonance_or_dissonance -> action only as the calibrated default synthesis hypothesis, never as universal causality.
- Represent the real's priority as conduct/consequence priority with bidirectional recursion, never as ontological or spiritual superiority or a one-way ladder.
`.trim();

export const CORPUS17_METHOD = `
Differential phenomenological topologicratics studies differential modulation of relational availability as disclosed in lived experience. It does not posit hidden entities, para-real forces, or paranormal domains from phenomenological experience alone. Its evidence consists of observable or describable changes in attention, salience, memory accessibility, affective charge, resonance/dissonance, bodily state, speech, and action. Its operative scale is relationally local: the evolving neighborhood through which a monad nodalizes, renodalizes, and leaves differential traces.

Corpus-17 gates:
- A regex hit proves lexical occurrence only.
- Distinguish direct source statement, quotation/attribution, faithful paraphrase, and analytical inference.
- Preserve negation, qualification, uncertainty, historical disagreement, source-local posture, and unresolved material.
- A phenomenological effect does not prove an invisible cause, para-real entity, mutual entanglement, telepathy, consent, intention, hostile agency, command, or factual relation.
- Literal formal topology requires a declared structure, a parameterization/transformation or equivalence class, an invariant system, and a detectable before/after invariant-regime difference. If any element is absent, label the usage phenomenological, analogical, heuristic, poetic, or indeterminate.
- Anthropology primarily studies human practices, meanings, institutions, material forms, and relational organization. Differential phenomenological topologicratics studies modulation of relational fields as disclosed before stabilization into explicit objects; never caricature anthropology as studying humans too directly.
- Treat field modulation as the preferred analytical object and entanglement as one possible stabilized outcome or description.
- attention -> salience -> charge -> resonance_or_dissonance -> action is a source-qualified synthesis hypothesis, never a universal causal law.
- Salience, silence, proximity, atmosphere, coincidence, charge, or resonance never independently authorizes conduct.
- Real action remains governed by facticity, body, vulnerability, context, consent, custody, consequence, and the living person.

${CORPUS17_DEVELOPMENTAL_CONFLICT_GATES}
`.trim();

export function passesLiteralTopologyGate(text: string): boolean {
  const normalized = text.toLocaleLowerCase("en-US");
  return (
    /\b(?:structure|space|manifold|graph|set)\b/u.test(normalized) &&
    /\b(?:parameter|transform|deformation|equivalence class)\b/u.test(normalized) &&
    /\b(?:invariant|homology|cohomology|fundamental group)\b/u.test(normalized) &&
    /\b(?:before|prior|initial)\b/u.test(normalized) &&
    /\b(?:after|changed|new regime)\b/u.test(normalized)
  );
}
