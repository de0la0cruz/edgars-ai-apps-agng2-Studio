import { z } from "zod";

import { sha256 } from "@agng/shared";

/**
 * Versioned independently from the lexical ontology. Changing a rule in a way
 * that can change persisted labels requires a new version.
 */
export const CONTEXTUAL_ANNOTATION_VERSION = "corpus17-context.v2" as const;

export const sourcePostureSchema = z.enum([
  "formal_technical",
  "synthetic_framework",
  "poetic_philosophical",
  "clinical_ethical",
  "phenomenological_report",
  "methodological_proposal",
  "hypothetical_or_subjunctive",
  "metaphorical_or_analogical",
  "cultural_or_linguistic",
  "external_claim_by_source",
  "negated_or_disclaimed",
  "quoted_or_attributed",
  "indeterminate",
]);
export type SourcePosture = z.infer<typeof sourcePostureSchema>;

export const modalityPolaritySchema = z.enum([
  "affirmative",
  "negative",
  "interrogative",
  "conditional_or_subjunctive",
  "quoted_or_attributed",
  "mixed",
  "indeterminate",
]);
export type ModalityPolarity = z.infer<typeof modalityPolaritySchema>;

/**
 * Referential context names the passage's use of language, not what reality
 * contains. In particular, `external_proposition` is not external verification.
 */
export const referentialContextSchema = z.enum([
  "paranormal_or_invisible_referent",
  "para_real_hypothesis",
  "phenomenological_experience",
  "metaphorical_or_analogical",
  "cultural_or_linguistic",
  "social_or_relational",
  "physics_technical",
  "external_proposition",
  "indeterminate",
]);
export type ReferentialContext = z.infer<typeof referentialContextSchema>;

export const annotationMethodSchema = z.enum([
  "deterministic_rules",
  "structured_model",
  "human_review",
]);
export type AnnotationMethod = z.infer<typeof annotationMethodSchema>;

export const annotationReviewStateSchema = z.enum([
  "unreviewed",
  "rule-derived",
  "model-derived",
  "human-confirmed",
]);
export type AnnotationReviewState = z.infer<typeof annotationReviewStateSchema>;

export const contextualReasonCodeSchema = z.enum([
  "explicit_disclaimer",
  "explicit_negation",
  "conditional_marker",
  "possibility_marker",
  "question_form",
  "quotation_boundary",
  "attribution_marker",
  "analogy_marker",
  "linguistic_object_marker",
  "social_ghosting_marker",
  "first_person_experience_marker",
  "observed_modulation_marker",
  "methodological_marker",
  "synthetic_framework_marker",
  "formal_technical_marker",
  "poetic_philosophical_marker",
  "clinical_ethical_marker",
  "physics_context_marker",
  "paranormal_topic_marker",
  "para_real_topic_marker",
  "social_relational_marker",
  "external_declarative_marker",
  "neighboring_qualification",
  "no_narrower_rule",
]);
export type ContextualReasonCode = z.infer<typeof contextualReasonCodeSchema>;

const characterSpanSchema = z
  .object({
    startOffset: z.number().int().nonnegative(),
    endOffset: z.number().int().positive(),
    text: z.string().min(1).max(16_000),
    sha256: z.string().regex(/^[a-f0-9]{64}$/u),
  })
  .superRefine((span, context) => {
    if (span.endOffset <= span.startOffset) {
      context.addIssue({
        code: "custom",
        message: "endOffset must be greater than startOffset",
        path: ["endOffset"],
      });
    }
    if (span.endOffset - span.startOffset !== span.text.length) {
      context.addIssue({
        code: "custom",
        message: "Character offsets must describe the exact UTF-16 evidence span",
        path: ["text"],
      });
    }
    if (sha256(span.text) !== span.sha256) {
      context.addIssue({
        code: "custom",
        message: "Evidence span checksum does not match its text",
        path: ["sha256"],
      });
    }
  });

export const contextualEvidenceSpanSchema = characterSpanSchema.extend({
  reasonCode: contextualReasonCodeSchema,
});
export type ContextualEvidenceSpan = z.infer<typeof contextualEvidenceSpanSchema>;

export const contextualStatusAnnotationSchema = z.object({
  sourcePostures: z.array(sourcePostureSchema).min(1),
  modalityPolarity: modalityPolaritySchema,
  referentialContexts: z.array(referentialContextSchema).min(1),
  focusSpan: characterSpanSchema,
  contextWindow: characterSpanSchema,
  supportingEvidence: z.array(contextualEvidenceSpanSchema).max(64),
  reasonCodes: z.array(contextualReasonCodeSchema).min(1),
  annotationMethod: annotationMethodSchema,
  annotationVersion: z.literal(CONTEXTUAL_ANNOTATION_VERSION),
  derivedFromAnnotationVersion: z.literal("field-modulation-context.v1").optional(),
  reviewState: annotationReviewStateSchema,
});
export type ContextualStatusAnnotation = z.infer<typeof contextualStatusAnnotationSchema>;

export interface ContextualStatusInput {
  /** Exact source excerpt. Offsets returned by this module refer to this string. */
  text: string;
  /** Optional match or proposition span to center in neighboring-sentence context. */
  focus?: { startOffset: number; endOffset: number };
  /** Hard-capped at 4,000 characters even if a caller requests more. */
  maxContextCharacters?: number;
  /** Number of complete sentences retained on each side, from zero through two. */
  neighboringSentences?: number;
}

const MAX_INPUT_CHARACTERS = 16_000;
const MAX_CONTEXT_CHARACTERS = 4_000;
const DEFAULT_CONTEXT_CHARACTERS = 2_400;
const DEFAULT_NEIGHBORING_SENTENCES = 1;

interface LocatedSpan {
  startOffset: number;
  endOffset: number;
}

interface EvidenceRule {
  source: string;
  flags?: string;
  reasonCode: ContextualReasonCode;
}

const DISCLAIMER_RULES: readonly EvidenceRule[] = [
  {
    source:
      "\\b(?:zero|no)\\s+(?:(?:credible|independent|direct|empirical)\\s+)?evidence\\b|\\b(?:absence|lack)\\s+of\\s+evidence\\b|\\bwithout\\s+evidence\\b",
    reasonCode: "explicit_disclaimer",
  },
  {
    source:
      "\\b(?:do|does|did)\\s+not\\s+(?:believe|claim|know|accept|infer|conclude)\\b|\\b(?:cannot|can't|can\\s+not)\\s+(?:infer|conclude|establish|verify|confirm)\\b|\\b(?:does?|did|is|are|was|were|has|have|can|could|would|will)\\s+not\\b|\\b(?:not|never)\\s+(?:proof|evidence|confirmed|verified|established)\\b|\\b(?:unsupported|unverified|unproven)\\b",
    reasonCode: "explicit_negation",
  },
];

const HYPOTHETICAL_RULES: readonly EvidenceRule[] = [
  {
    source:
      "\\b(?:suppose|supposing|assume|assuming|imagine|imagining|hypothetical(?:ly)?|subjunctive|counterfactual(?:ly)?)\\b|\\bwhat\\s+if\\b|\\bif\\s+(?:there|it|this|that|we|one|a|an|the)\\b",
    reasonCode: "conditional_marker",
  },
  {
    source:
      "\\b(?:perhaps|possibly|possible|possibility|might|may|could|would|conceivably|potentially)\\b",
    reasonCode: "possibility_marker",
  },
];

const ANALOGY_RULES: readonly EvidenceRule[] = [
  {
    source:
      "\\bas\\s+if\\b|\\b(?:analogy|analogical(?:ly)?|analogous)\\b|\\b(?:metaphor|metaphorical(?:ly)?)\\b|\\bfigurative(?:ly)?\\b|\\bnot\\s+literally\\b|\\btopological\\s+analogy\\b|\\bmodel\\s+under\\s+which\\b",
    reasonCode: "analogy_marker",
  },
];

const LINGUISTIC_RULES: readonly EvidenceRule[] = [
  {
    source:
      "\\b(?:the\\s+)?(?:word|term|phrase|signifier|symbol|idiom|expression)\\s+[\u2018\u2019\u201c\u201d\"']?[\\p{L}][\\p{L}\\p{N}_:-]*|\\b(?:linguistic|lexical|etymological|in\\s+language|social\\s+usage|cultural\\s+usage|folklore|inherited\\s+story)\\b",
    flags: "u",
    reasonCode: "linguistic_object_marker",
  },
  {
    source:
      "\\bghosting\\b|\\bghosted\\b|\\bghost(?:s|ed|ing)?\\s+(?:a|an|the|my|his|her|their)?\\s*(?:message|text|date|friend|partner|conversation|relationship)\\b",
    reasonCode: "social_ghosting_marker",
  },
];

const PHENOMENOLOGICAL_RULES: readonly EvidenceRule[] = [
  {
    source:
      "\\b(?:I|we)\\s+(?:feel|felt|notice|noticed|experience|experienced|remember|remembered|forget|forgot|attend|attended|perceive|perceived|sense|sensed|observe|observed|hesitate|hesitated)\\b|\\b(?:my|our)\\s+(?:attention|memory|salience|body|breath|affect|tension|calm|urgency)\\b",
    reasonCode: "first_person_experience_marker",
  },
  {
    source:
      "\\b(?:attention|salience|memory|accessibility|affective\\s+charge|charge|resonance|tension|hesitation|urgency)\\s+(?:narrows?|widens?|shifts?|stabilizes?|increases?|decreases?|transfers?|reorganizes?|returns?|withdraws?|changes?|quiets?|intensifies?|relaxes?|rises?|falls?)\\b|\\b(?:remembering|forgetting|withdrawal|return|latency)\\b",
    reasonCode: "observed_modulation_marker",
  },
];

const METHODOLOGICAL_RULES: readonly EvidenceRule[] = [
  {
    source:
      "\\b(?:should|must|ought\\s+to)\\s+(?:study|analy[sz]e|distinguish|treat|describe|organize|preserve|avoid|proceed)\\b|\\b(?:methodology|methodological(?:ly)?|the\\s+discipline|object\\s+of\\s+(?:study|analysis)|we\\s+propose|this\\s+analysis|the\\s+method)\\b",
    reasonCode: "methodological_marker",
  },
];

const SYNTHETIC_FRAMEWORK_RULE: EvidenceRule = {
  source:
    "\\b(?:synthetic\\s+(?:architecture|framework)|conceptual\\s+architecture|framework\\s+(?:organizes|describes|maps)|architecture\\s+(?:of|for))\\b",
  reasonCode: "synthetic_framework_marker",
};

const FORMAL_TECHNICAL_RULE: EvidenceRule = {
  source:
    "\\b(?:formal\\s+(?:system|structure|regime|model)|parameteri[sz]ation|equivalence\\s+class|invariant(?:s|\\s+system)?|homology|cohomology|fundamental\\s+group)\\b",
  reasonCode: "formal_technical_marker",
};

const POETIC_PHILOSOPHICAL_RULE: EvidenceRule = {
  source:
    "\\b(?:poetic|philosophical|aphorism|mythic|allegor(?:y|ical)|lyrical|metaphysical\\s+meditation)\\b",
  reasonCode: "poetic_philosophical_marker",
};

const CLINICAL_ETHICAL_RULE: EvidenceRule = {
  source:
    "\\b(?:clinical|diagnostic|therapeutic|ethical|ethics|consent|custody|vulnerability|duty|responsibility|conduct)\\b",
  reasonCode: "clinical_ethical_marker",
};

const PHYSICS_RULE: EvidenceRule = {
  source:
    "\\b(?:quantum(?:\\s+mechanics?)?|particle|photon|electron|spin|Bell(?:'s)?(?:\\s+inequality)?|wavefunction|Hilbert\\s+space|nonlocality|laboratory|physics|physical\\s+system)\\b",
  reasonCode: "physics_context_marker",
};

const PARANORMAL_RULE: EvidenceRule = {
  source:
    "\\b(?:paranormal|telepath(?:y|ic)|invisible\\s+(?:entity|force|domain)|(?:a|an|the)\\s+ghost|ghosts|spirit\\s+entity)\\b",
  reasonCode: "paranormal_topic_marker",
};

const PARA_REAL_RULE: EvidenceRule = {
  source: "\\bpara[\\s\u2010-\u2015-]?real(?:ity|ities|\\s+world|\\s+structure|\\s+domain)?\\b",
  reasonCode: "para_real_topic_marker",
};

const SOCIAL_RULE: EvidenceRule = {
  source:
    "\\b(?:social|interpersonal|relationship|relational|collective|community|romantic|friendship|between\\s+us|with\\s+one\\s+another|conversation|texting)\\b",
  reasonCode: "social_relational_marker",
};

const SENSITIVE_USAGE_PATTERN =
  /\b(?:ghost(?:s|ed|ing)?|paranormal|para[\s\u2010-\u2015-]?real|entanglement|charge|resonance|topology|field)\b/iu;

const EXTERNAL_ASSERTION_RULE: EvidenceRule = {
  source:
    "\\b(?:exists?|causes?|proves?|demonstrates?|objectively\\s+(?:exists?|is)|actually\\s+(?:exists?|happened)|in\\s+fact|there\\s+(?:is|are|was|were))\\b",
  reasonCode: "external_declarative_marker",
};

const ATTRIBUTION_RULE: EvidenceRule = {
  source:
    "\\baccording\\s+to\\b|\\b(?:writes?|wrote|says?|said|states?|stated|argues?|argued|claims?|claimed|reports?|reported|describes?|described)\\s+(?:that|:)\\b",
  reasonCode: "attribution_marker",
};

const QUOTATION_RULE: EvidenceRule = {
  source: '\u201c[^\u201d\\n]{1,1000}\u201d|"[^"\\n]{1,1000}"|\u2018[^\u2019\\n]{2,1000}\u2019',
  reasonCode: "quotation_boundary",
};

/**
 * Applies conservative lexical/grammatical rules to bounded neighboring
 * sentence context. It classifies how a passage speaks; it neither verifies nor
 * refutes any referent and never emits a probability.
 */
export function annotateContextualStatus(input: ContextualStatusInput): ContextualStatusAnnotation {
  validateInput(input);
  const maxContextCharacters = clampInteger(
    input.maxContextCharacters ?? DEFAULT_CONTEXT_CHARACTERS,
    256,
    MAX_CONTEXT_CHARACTERS,
  );
  const neighboringSentences = clampInteger(
    input.neighboringSentences ?? DEFAULT_NEIGHBORING_SENTENCES,
    0,
    2,
  );
  const selectionFocus = input.focus ?? {
    startOffset: 0,
    endOffset: Math.min(input.text.length, maxContextCharacters),
  };
  const context = selectContext(
    input.text,
    selectionFocus,
    neighboringSentences,
    maxContextCharacters,
  );
  const focus = input.focus ?? context;
  const contextText = input.text.slice(context.startOffset, context.endOffset);
  const evidence: ContextualEvidenceSpan[] = [];

  const disclaimer = collectRuleEvidence(input.text, context, DISCLAIMER_RULES, evidence);
  const hypothetical = collectRuleEvidence(input.text, context, HYPOTHETICAL_RULES, evidence);
  const analogy = collectRuleEvidence(input.text, context, ANALOGY_RULES, evidence);
  const linguistic = collectRuleEvidence(input.text, context, LINGUISTIC_RULES, evidence);
  const phenomenological = collectRuleEvidence(
    input.text,
    context,
    PHENOMENOLOGICAL_RULES,
    evidence,
  );
  const methodological = collectRuleEvidence(input.text, context, METHODOLOGICAL_RULES, evidence);
  const syntheticFramework =
    !methodological &&
    collectRuleEvidence(input.text, context, [SYNTHETIC_FRAMEWORK_RULE], evidence);
  const formalTechnical = collectRuleEvidence(
    input.text,
    context,
    [FORMAL_TECHNICAL_RULE],
    evidence,
  );
  const poeticPhilosophical = collectRuleEvidence(
    input.text,
    context,
    [POETIC_PHILOSOPHICAL_RULE],
    evidence,
  );
  const clinicalEthical = collectRuleEvidence(
    input.text,
    context,
    [CLINICAL_ETHICAL_RULE],
    evidence,
  );
  const attributed = collectRuleEvidence(
    input.text,
    context,
    [QUOTATION_RULE, ATTRIBUTION_RULE],
    evidence,
  );
  const physics =
    /\bentangl(?:e|ed|ement|ements|ing)\b/iu.test(contextText) &&
    collectRuleEvidence(input.text, context, [PHYSICS_RULE], evidence);
  const paraReal = collectRuleEvidence(input.text, context, [PARA_REAL_RULE], evidence);
  const paranormal =
    !linguistic && collectRuleEvidence(input.text, context, [PARANORMAL_RULE], evidence);
  const social =
    SENSITIVE_USAGE_PATTERN.test(contextText) &&
    collectRuleEvidence(input.text, context, [SOCIAL_RULE], evidence);
  const interrogative = collectQuestionEvidence(input.text, context, evidence);

  const directExternalAssertion = collectRuleEvidence(
    input.text,
    context,
    [EXTERNAL_ASSERTION_RULE],
    evidence,
  );
  const external =
    directExternalAssertion &&
    !disclaimer &&
    !linguistic &&
    !attributed &&
    !interrogative &&
    hasUnqualifiedExternalAssertion(input.text, evidence);
  if (!external) removeEvidenceByReason(evidence, "external_declarative_marker");

  const sourcePostures = new Set<SourcePosture>();
  if (formalTechnical) sourcePostures.add("formal_technical");
  if (syntheticFramework) sourcePostures.add("synthetic_framework");
  if (poeticPhilosophical) sourcePostures.add("poetic_philosophical");
  if (clinicalEthical) sourcePostures.add("clinical_ethical");
  if (phenomenological) sourcePostures.add("phenomenological_report");
  if (methodological) sourcePostures.add("methodological_proposal");
  if (hypothetical) sourcePostures.add("hypothetical_or_subjunctive");
  if (analogy) sourcePostures.add("metaphorical_or_analogical");
  if (linguistic) sourcePostures.add("cultural_or_linguistic");
  if (external) sourcePostures.add("external_claim_by_source");
  if (disclaimer) sourcePostures.add("negated_or_disclaimed");
  if (attributed) sourcePostures.add("quoted_or_attributed");
  if (sourcePostures.size === 0) sourcePostures.add("indeterminate");

  const referentialContexts = new Set<ReferentialContext>();
  if (physics) referentialContexts.add("physics_technical");
  if (linguistic) referentialContexts.add("cultural_or_linguistic");
  if (social) referentialContexts.add("social_or_relational");
  if (phenomenological) referentialContexts.add("phenomenological_experience");
  if (analogy) referentialContexts.add("metaphorical_or_analogical");
  if (paraReal && hypothetical) referentialContexts.add("para_real_hypothesis");
  if (paranormal) referentialContexts.add("paranormal_or_invisible_referent");
  if (external) referentialContexts.add("external_proposition");
  if (referentialContexts.size === 0) referentialContexts.add("indeterminate");

  addNeighboringQualificationEvidence(input.text, focus, evidence);
  const reasonCodes = uniqueSorted(evidence.map((item) => item.reasonCode));
  if (reasonCodes.length === 0) reasonCodes.push("no_narrower_rule");

  return contextualStatusAnnotationSchema.parse({
    sourcePostures: uniqueSorted([...sourcePostures]),
    modalityPolarity: determineModality({
      disclaimer,
      hypothetical,
      interrogative,
      attributed,
      affirmative:
        external ||
        phenomenological ||
        methodological ||
        syntheticFramework ||
        formalTechnical ||
        poeticPhilosophical ||
        clinicalEthical ||
        linguistic ||
        analogy ||
        physics,
    }),
    referentialContexts: uniqueSorted([...referentialContexts]),
    focusSpan: makeSpan(input.text, focus),
    contextWindow: makeSpan(input.text, context),
    supportingEvidence: evidence,
    reasonCodes,
    annotationMethod: "deterministic_rules",
    annotationVersion: CONTEXTUAL_ANNOTATION_VERSION,
    reviewState: "rule-derived",
  });
}

function validateInput(input: ContextualStatusInput): void {
  if (input.text.length === 0) throw new RangeError("Annotation text must not be empty");
  if (input.text.length > MAX_INPUT_CHARACTERS) {
    throw new RangeError(`Annotation text exceeds ${MAX_INPUT_CHARACTERS} characters`);
  }
  if (input.focus === undefined) return;
  if (
    !Number.isInteger(input.focus.startOffset) ||
    !Number.isInteger(input.focus.endOffset) ||
    input.focus.startOffset < 0 ||
    input.focus.endOffset <= input.focus.startOffset ||
    input.focus.endOffset > input.text.length
  ) {
    throw new RangeError("Focus offsets must identify a non-empty span inside annotation text");
  }
}

function selectContext(
  text: string,
  focus: LocatedSpan,
  neighboringSentences: number,
  maxCharacters: number,
): LocatedSpan {
  const sentences = sentenceSpans(text);
  const overlapping = sentences
    .map((sentence, index) => ({ sentence, index }))
    .filter(
      ({ sentence }) =>
        sentence.endOffset > focus.startOffset && sentence.startOffset < focus.endOffset,
    );
  const firstIndex = overlapping[0]?.index ?? 0;
  const lastIndex = overlapping.at(-1)?.index ?? firstIndex;
  const selectedStart = sentences[Math.max(0, firstIndex - neighboringSentences)]?.startOffset ?? 0;
  const selectedEnd =
    sentences[Math.min(sentences.length - 1, lastIndex + neighboringSentences)]?.endOffset ??
    text.length;
  if (selectedEnd - selectedStart <= maxCharacters) {
    return trimOuterWhitespace(text, { startOffset: selectedStart, endOffset: selectedEnd });
  }

  const desiredStart = Math.max(
    selectedStart,
    Math.min(
      focus.startOffset - Math.floor((maxCharacters - (focus.endOffset - focus.startOffset)) / 2),
      selectedEnd - maxCharacters,
    ),
  );
  const desiredEnd = Math.min(selectedEnd, desiredStart + maxCharacters);
  return trimOuterWhitespace(text, { startOffset: desiredStart, endOffset: desiredEnd });
}

function sentenceSpans(text: string): LocatedSpan[] {
  const spans: LocatedSpan[] = [];
  let start = 0;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (character !== "." && character !== "?" && character !== "!" && character !== "\n") {
      continue;
    }
    let end = index + 1;
    while (end < text.length && /[\u2019\u201d"')\]}]/u.test(text[end] ?? "")) end += 1;
    const trimmed = trimOuterWhitespace(text, { startOffset: start, endOffset: end });
    if (trimmed.endOffset > trimmed.startOffset) spans.push(trimmed);
    start = end;
  }
  const remaining = trimOuterWhitespace(text, { startOffset: start, endOffset: text.length });
  if (remaining.endOffset > remaining.startOffset) spans.push(remaining);
  return spans.length > 0 ? spans : [{ startOffset: 0, endOffset: text.length }];
}

function trimOuterWhitespace(text: string, span: LocatedSpan): LocatedSpan {
  let startOffset = span.startOffset;
  let endOffset = span.endOffset;
  while (startOffset < endOffset && /\s/u.test(text[startOffset] ?? "")) startOffset += 1;
  while (endOffset > startOffset && /\s/u.test(text[endOffset - 1] ?? "")) endOffset -= 1;
  return { startOffset, endOffset };
}

function collectRuleEvidence(
  text: string,
  context: LocatedSpan,
  rules: readonly EvidenceRule[],
  evidence: ContextualEvidenceSpan[],
): boolean {
  let matched = false;
  const contextText = text.slice(context.startOffset, context.endOffset);
  for (const rule of rules) {
    const flags = uniqueFlags(`${rule.flags ?? "u"}gi`);
    for (const match of contextText.matchAll(new RegExp(rule.source, flags))) {
      if (match.index === undefined || match[0].length === 0) continue;
      matched = true;
      const startOffset = context.startOffset + match.index;
      appendEvidence(evidence, text, {
        startOffset,
        endOffset: startOffset + match[0].length,
        reasonCode: rule.reasonCode,
      });
    }
  }
  return matched;
}

function collectQuestionEvidence(
  text: string,
  context: LocatedSpan,
  evidence: ContextualEvidenceSpan[],
): boolean {
  const contextText = text.slice(context.startOffset, context.endOffset);
  let matched = false;
  for (const match of contextText.matchAll(/\?/gu)) {
    if (match.index === undefined) continue;
    matched = true;
    const startOffset = context.startOffset + match.index;
    appendEvidence(evidence, text, {
      startOffset,
      endOffset: startOffset + 1,
      reasonCode: "question_form",
    });
  }
  return matched;
}

function addNeighboringQualificationEvidence(
  text: string,
  focus: LocatedSpan,
  evidence: ContextualEvidenceSpan[],
): void {
  const qualification = evidence.find(
    (item) =>
      (item.reasonCode === "explicit_disclaimer" ||
        item.reasonCode === "explicit_negation" ||
        item.reasonCode === "conditional_marker" ||
        item.reasonCode === "possibility_marker") &&
      (item.endOffset <= focus.startOffset || item.startOffset >= focus.endOffset),
  );
  if (qualification === undefined) return;
  appendEvidence(evidence, text, {
    startOffset: qualification.startOffset,
    endOffset: qualification.endOffset,
    reasonCode: "neighboring_qualification",
  });
}

function hasUnqualifiedExternalAssertion(
  text: string,
  evidence: readonly ContextualEvidenceSpan[],
): boolean {
  const assertions = evidence.filter((item) => item.reasonCode === "external_declarative_marker");
  const qualifications = evidence.filter(
    (item) => item.reasonCode === "conditional_marker" || item.reasonCode === "possibility_marker",
  );
  if (qualifications.length === 0) return assertions.length > 0;
  const sentences = sentenceSpans(text);
  return assertions.some((assertion) => {
    const sentence = sentences.find(
      (item) => item.startOffset <= assertion.startOffset && item.endOffset >= assertion.endOffset,
    );
    if (sentence === undefined) return false;
    return qualifications.every(
      (qualification) =>
        qualification.endOffset <= sentence.startOffset ||
        qualification.startOffset >= sentence.endOffset,
    );
  });
}

function appendEvidence(
  evidence: ContextualEvidenceSpan[],
  text: string,
  item: LocatedSpan & { reasonCode: ContextualReasonCode },
): void {
  if (evidence.length >= 64) return;
  if (
    evidence.some(
      (existing) =>
        existing.startOffset === item.startOffset &&
        existing.endOffset === item.endOffset &&
        existing.reasonCode === item.reasonCode,
    )
  ) {
    return;
  }
  const value = text.slice(item.startOffset, item.endOffset);
  evidence.push({
    ...item,
    text: value,
    sha256: sha256(value),
  });
}

function removeEvidenceByReason(
  evidence: ContextualEvidenceSpan[],
  reasonCode: ContextualReasonCode,
): void {
  for (let index = evidence.length - 1; index >= 0; index -= 1) {
    if (evidence[index]?.reasonCode === reasonCode) evidence.splice(index, 1);
  }
}

function determineModality(input: {
  disclaimer: boolean;
  hypothetical: boolean;
  interrogative: boolean;
  attributed: boolean;
  affirmative: boolean;
}): ModalityPolarity {
  const modes = new Set<ModalityPolarity>();
  if (input.disclaimer) modes.add("negative");
  if (input.interrogative) modes.add("interrogative");
  if (input.hypothetical) modes.add("conditional_or_subjunctive");
  if (input.attributed) modes.add("quoted_or_attributed");
  if (input.affirmative) modes.add("affirmative");
  if (modes.size === 0) return "indeterminate";
  if (modes.size > 1) return "mixed";
  return [...modes][0] ?? "indeterminate";
}

function makeSpan(text: string, span: LocatedSpan): z.infer<typeof characterSpanSchema> {
  const value = text.slice(span.startOffset, span.endOffset);
  return {
    startOffset: span.startOffset,
    endOffset: span.endOffset,
    text: value,
    sha256: sha256(value),
  };
}

function uniqueFlags(flags: string): string {
  return [...new Set(flags)].join("");
}

function uniqueSorted<T extends string>(values: readonly T[]): T[] {
  return [...new Set(values)].sort((left, right) => left.localeCompare(right));
}

function clampInteger(value: number, minimum: number, maximum: number): number {
  if (!Number.isFinite(value)) return minimum;
  return Math.min(maximum, Math.max(minimum, Math.trunc(value)));
}
