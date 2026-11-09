import { MATCHER } from './constants.mjs';
import { unknownEffects, quarantineRecord } from './quarantine.mjs';

const NO_LINK = /\b(unrelated|no tag|do not link|out of band|fyi only)\b/i;

const RELATION = [
  ['successor', /\b(unlocks?|unblocks?|successor|now runnable|ready set)\b/i],
  ['dependent', /\b(depends on|blocked by|cannot close until|waiting on)\b/i],
  ['predicate', /\b(predicate|precondition|requires that|iff|must hold)\b/i],
  ['gate', /\b(gate|quorum|k of n|attest|all parties|both must)\b/i],
  ['barrier', /\b(barrier|hard block|do not pass|held until)\b/i],
  ['attest', /\b(attest|sign off|confirm fact|verdict)\b/i],
  ['correlated', /\b(same locus|related|same map node|correlat)\b/i]
];

export function score({ text = '', assignmentExact = false, relationWithTarget = false, threadJoined = false, zeroFloat = false, laneExact = false, targetMissing = false, conflict = false }) {
  if (NO_LINK.test(text)) return 0;
  let base = 0;
  if (assignmentExact) base += 0.35;
  if (relationWithTarget) base += 0.25;
  if (threadJoined) base += 0.2;
  if (zeroFloat) base += 0.15;
  if (laneExact) base += 0.1;
  if (conflict) base -= 0.25;
  if (targetMissing) base -= 0.2;
  return Math.min(1, Math.max(0, base));
}

export function band(confidence) {
  if (confidence < MATCHER.unrelatedBelow) return 'unrelated';
  if (confidence < MATCHER.autoApplyAt) return 'propose';
  return 'auto-apply';
}

export function proposeLinks(text, { target } = {}) {
  if (NO_LINK.test(text) || !target) return [];
  const hits = RELATION.filter(([, re]) => re.test(text)).map(([type]) => ({ type, target }));
  return hits;
}

export function compileEffects(links = []) {
  const effects = [];
  const order = ['gate', 'attest', 'predicate', 'barrier', 'successor', 'unlocks', 'dependent'];
  let index = 0;
  for (const type of order) {
    for (const link of links.filter((item) => item.type === type)) {
      if (type === 'gate' || type === 'attest') effects.push({ op: 'request_attestation', target: link.target, effect_index: index++ });
      else if (type === 'predicate') effects.push({ op: 'satisfy_predicate', target: link.target, effect_index: index++ });
      else if (type === 'barrier') effects.push({ op: 'lift_barrier', target: link.target, effect_index: index++ });
      else if (type === 'successor' || type === 'unlocks') effects.push({ op: 'unlock', target: link.target, to: link.target_lane ? [link.target_lane] : [], effect_index: index++ });
      else if (type === 'dependent') effects.push({ op: 'emit_capsule', template: 'DEPENDENT_NOTICE', target: link.target, effect_index: index++ });
    }
  }
  return effects;
}

export function compileEffectsOrQuarantine(links = [], effects = null) {
  const compiled = effects ?? compileEffects(links);
  const unknown = unknownEffects(links, compiled);
  if (unknown.length) {
    return {
      quarantined: true,
      effects: [],
      unknown,
      quarantine: quarantineRecord(unknown)
    };
  }
  return { quarantined: false, effects: compiled, unknown: [], quarantine: null };
}

export function applyMatcher(message, indexes = {}) {
  const text = `${message.subject || ''} ${message.instruction?.intent || ''}`;
  const confidence = message.confidence ?? score({
    text,
    assignmentExact: Boolean(message.assignment?.work_tree_id && indexes.workTreeHas?.(message.assignment.work_tree_id)),
    relationWithTarget: (message.links || []).length > 0,
    threadJoined: Boolean(message.thread_id && indexes.threadJoined),
    zeroFloat: Boolean(indexes.zeroFloat),
    laneExact: Boolean(message.owner_lane)
  });
  const decision = band(confidence);
  if (decision === 'unrelated') {
    return { ...message, confidence, links: [], effects_on_process: [], regex_tags: ['COSMOS:unrelated'] };
  }
  const links = message.links?.length ? message.links : proposeLinks(text, { target: message.assignment?.node_id });
  if (decision === 'propose') {
    return { ...message, confidence, links: [], proposed_links: links, effects_on_process: [] };
  }
  return { ...message, confidence, links, effects_on_process: compileEffects(links) };
}
