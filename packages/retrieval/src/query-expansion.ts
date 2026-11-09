export const FIELD_MODULATION_QUERY_PROFILE = "field-modulation-v1" as const;

export interface QueryExpansionTemplate {
  id: string;
  organizingConcept: string;
  triggers: readonly string[];
  expansions: readonly string[];
}

export interface ActivatedQueryExpansion {
  templateId: string;
  organizingConcept: string;
  terms: string[];
}

export interface ExpandedRetrievalQuery {
  profile: typeof FIELD_MODULATION_QUERY_PROFILE;
  originalQuery: string;
  semanticQuery: string;
  activations: ActivatedQueryExpansion[];
}

export interface TransitionContribution {
  pattern: string;
  observable: string;
  organizingConcept: string;
  evidenceSpan: string;
}

export const FIELD_MODULATION_QUERY_TEMPLATES: readonly QueryExpansionTemplate[] = [
  {
    id: "attention_transition",
    organizingConcept: "field modulation",
    triggers: ["attention", "attend", "focus", "field modulation"],
    expansions: [
      "attention narrowing",
      "attention widening",
      "attention shifting",
      "attention stabilizing",
      "attention becoming captured",
    ],
  },
  {
    id: "salience_transition",
    organizingConcept: "relational availability",
    triggers: ["salience", "salient", "reorganize", "field modulation"],
    expansions: [
      "salience increasing",
      "salience decreasing",
      "salience transferring",
      "salience reorganizing",
    ],
  },
  {
    id: "accessibility_transition",
    organizingConcept: "accessibility transition",
    triggers: [
      "memory",
      "remember",
      "forget",
      "forgotten",
      "availability",
      "accessibility",
      "latency",
    ],
    expansions: [
      "remembering forgetting",
      "memory withdrawal and return",
      "changed accessibility",
      "becoming available",
      "remaining latent",
      "ceasing to matter",
    ],
  },
  {
    id: "affective_transition",
    organizingConcept: "field modulation",
    triggers: ["affect", "charge", "valence", "field modulation"],
    expansions: [
      "affective charge increasing",
      "affective charge decreasing",
      "charge quieting",
      "charge changing valence",
    ],
  },
  {
    id: "resonance_action_transition",
    organizingConcept: "relational availability",
    triggers: ["resonance", "consonance", "dissonance", "hesitation", "urgency", "action"],
    expansions: [
      "resonance changing",
      "consonance and dissonance",
      "hesitation becoming action",
      "calm and urgency transition",
      "action transition",
    ],
  },
  {
    id: "threshold_transition",
    organizingConcept: "topology of availability",
    triggers: ["threshold", "boundary", "prohibition", "caution", "accessibility"],
    expansions: [
      "threshold formation",
      "approaching a threshold",
      "crossing or touching a threshold",
      "boundary change",
      "prohibition and caution",
    ],
  },
  {
    id: "nodal_transition",
    organizingConcept: "mode of nodalization",
    triggers: [
      "nodal",
      "nodalization",
      "renodalization",
      "mode of nodalization",
      "nodal mode",
      "monad",
    ],
    expansions: [
      "nodalizing differently",
      "modal change",
      "renodalization",
      "nodal stabilization",
      "nodal deformation",
      "changed relational posture",
      "differential trace formation",
    ],
  },
] as const;

const TRANSITION_RULES = [
  {
    pattern: "attention_transition",
    organizingConcept: "field modulation",
    concept: /\b(?:attention|focus|salience|field modulation)\b/iu,
    observable:
      /\b(?:narrow(?:s|ed|ing)?|widen(?:s|ed|ing)?|shift(?:s|ed|ing)?|stabili[sz](?:e|es|ed|ing)|captur(?:e|es|ed|ing))\b/iu,
  },
  {
    pattern: "availability_transition",
    organizingConcept: "relational availability",
    concept:
      /\b(?:memory|availability|accessibility|remember(?:s|ed|ing)?|forget(?:s|ting)?|forgotten)\b/iu,
    observable:
      /\b(?:withdraw(?:s|n|al|ing)?|return(?:s|ed|ing)?|latent|available|unavailable|ceas(?:e|es|ed|ing)|reorgani[sz](?:e|es|ed|ing))\b/iu,
  },
  {
    pattern: "affective_transition",
    organizingConcept: "field modulation",
    concept: /\b(?:affect(?:ive)?|charge|valence|resonance|consonance|dissonance)\b/iu,
    observable:
      /\b(?:increase(?:s|d|ing)?|decrease(?:s|d|ing)?|quiet(?:s|ed|ing)?|chang(?:e|es|ed|ing)|calm|urgent|urgency|hesitat(?:e|es|ed|ing|ion))\b/iu,
  },
  {
    pattern: "threshold_transition",
    organizingConcept: "topology of availability",
    concept: /\b(?:threshold|boundary|prohibition|caution)\b/iu,
    observable:
      /\b(?:form(?:s|ed|ing)?|approach(?:es|ed|ing)?|cross(?:es|ed|ing)?|touch(?:es|ed|ing)?|chang(?:e|es|ed|ing))\b/iu,
  },
  {
    pattern: "nodal_transition",
    organizingConcept: "mode of nodalization",
    concept:
      /\b(?:nodali[sz](?:e|es|ed|ing|ation)|renodali[sz](?:e|es|ed|ing|ation)|monad|nodal mode)\b/iu,
    observable:
      /\b(?:stabili[sz](?:e|es|ed|ing|ation)|deform(?:s|ed|ing|ation)?|withdraw(?:s|n|al|ing)?|return(?:s|ed|ing)?|chang(?:e|es|ed|ing)|trace formation)\b/iu,
  },
] as const;

const MAX_QUERY_CHARACTERS = 8_000;
const MAX_EXPANSION_TERMS = 18;
const MAX_ANALYZED_PASSAGE_CHARACTERS = 8_000;

/**
 * Expands only a query family the user actually invoked. The added phrases are
 * search hypotheses for observable transitions, never assertions that a source
 * instantiates a causal sequence or an invisible field.
 */
export function expandFieldModulationQuery(query: string): ExpandedRetrievalQuery {
  const originalQuery = query.normalize("NFC").trim().slice(0, MAX_QUERY_CHARACTERS);
  const normalized = originalQuery.toLocaleLowerCase("en-US");
  const activations: ActivatedQueryExpansion[] = [];
  let remaining = MAX_EXPANSION_TERMS;
  for (const template of FIELD_MODULATION_QUERY_TEMPLATES) {
    if (
      remaining <= 0 ||
      !template.triggers.some((trigger) => includesPhrase(normalized, trigger))
    ) {
      continue;
    }
    const terms = template.expansions.slice(0, remaining);
    remaining -= terms.length;
    activations.push({
      templateId: template.id,
      organizingConcept: template.organizingConcept,
      terms: [...terms],
    });
  }
  const expansionTerms = activations.flatMap((activation) => activation.terms);
  const semanticQuery =
    expansionTerms.length === 0
      ? originalQuery
      : `${originalQuery}\nObservable transition search variants: ${expansionTerms.join("; ")}`.slice(
          0,
          MAX_QUERY_CHARACTERS,
        );
  return {
    profile: FIELD_MODULATION_QUERY_PROFILE,
    originalQuery,
    semanticQuery,
    activations,
  };
}

export function detectTransitionContributions(text: string): TransitionContribution[] {
  const bounded = text.normalize("NFC").slice(0, MAX_ANALYZED_PASSAGE_CHARACTERS);
  const contributions: TransitionContribution[] = [];
  for (const rule of TRANSITION_RULES) {
    const concept = rule.concept.exec(bounded);
    const observable = rule.observable.exec(bounded);
    if (!concept || !observable || Math.abs(concept.index - observable.index) > 480) continue;
    const start = Math.max(0, Math.min(concept.index, observable.index) - 100);
    const end = Math.min(
      bounded.length,
      Math.max(concept.index + concept[0].length, observable.index + observable[0].length) + 100,
    );
    contributions.push({
      pattern: rule.pattern,
      observable: observable[0],
      organizingConcept: rule.organizingConcept,
      evidenceSpan: bounded.slice(start, end).trim(),
    });
  }
  return contributions;
}

function includesPhrase(haystack: string, phrase: string): boolean {
  if (phrase.includes(" ")) return haystack.includes(phrase);
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  return new RegExp(`\\b${escaped}`, "u").test(haystack);
}
