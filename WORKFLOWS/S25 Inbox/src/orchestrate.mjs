import { ERR_UNKNOWN_EFFECT, STORM } from './constants.mjs';
import { assertOwner } from './custody.mjs';
import { isDispatchable, isForum } from './dispatch.mjs';
import { capsuleId } from './idempotency.mjs';
import { applyMatcher, compileEffects, compileEffectsOrQuarantine } from './matcher.mjs';
import { capsuleInputDigest, consumePermit, mintPermit } from './permit.mjs';
import { applyQuarantine } from './quarantine.mjs';
import { transition } from './state-machine.mjs';

export function processOwn(callerLane, message, { sliceHash, admittedGraphChanged = true, ledger } = {}) {
  assertOwner(callerLane, message);
  const inbound = compileEffectsOrQuarantine(message.links || [], message.effects_on_process || []);
  const annotated = applyMatcher(message);
  const peeked = annotated.state === 'unseen'
    ? { ...annotated, state: 'peeked' }
    : annotated;
  const working = transition(peeked, callerLane, 'processing', { sliceHash: sliceHash || peeked.slice_hash });
  const compiled = inbound.quarantined
    ? inbound
    : compileEffectsOrQuarantine(working.links || [], working.effects_on_process);
  if (compiled.quarantined) {
    const quarantined = applyQuarantine(transition(working, callerLane, 'quarantined'), compiled.unknown);
    return {
      message: quarantined,
      staged: [],
      emitted: [],
      dispatchable: [],
      error: ERR_UNKNOWN_EFFECT
    };
  }
  const effects = compiled.effects.length ? compiled.effects : (working.effects_on_process || compileEffects(working.links || []));
  if (working.links?.some((link) => link.type === 'gate') && !working.gate_open) {
    return {
      message: { ...working, state: 'attesting' },
      staged: effects.filter((effect) => effect.op === 'request_attestation').slice(0, STORM.maxCapsulesPerProcess),
      emitted: [],
      dispatchable: []
    };
  }
  if (!admittedGraphChanged) {
    return { message: { ...working, state: 'acked' }, staged: [], emitted: [], dispatchable: [] };
  }
  const staged = transition({ ...working, effects_on_process: effects }, callerLane, 'capsules_staged');
  const capsules = effects.slice(0, STORM.maxCapsulesPerProcess).map((effect, index) => {
    const performative = effect.template || (effect.op === 'unlock' ? 'UNLOCK' : 'DEPENDENT_NOTICE');
    const to = effect.to?.length ? effect.to : [working.owner_lane];
    const capsule = {
      id: capsuleId({
        source_message_id: working.id,
        link_type: effect.op,
        target_id: effect.target || working.id,
        performative,
        effect_index: effect.effect_index ?? index
      }),
      from_lane: callerLane,
      to_lanes: to,
      owner_lane: to[0],
      performative,
      source_message_id: working.id,
      instruction: working.instruction?.intent || 'PROCESS',
      compile_ready: true,
      lane_addressed: true,
      slice_hash: working.slice_hash,
      effects_on_process: [],
      confidence: working.confidence ?? 0.82,
      owner_accepted_proposed_links: true,
      hop: 0,
      kind: 'capsule',
      admitted_graph_changed: true,
      one_shot: true,
      execution_allowed: true,
      consumed: false
    };
    capsule.input_sha256 = capsuleInputDigest(capsule);
    if (ledger) mintPermit(ledger, capsule);
    capsule.dispatchable = isDispatchable(capsule);
    return capsule;
  });
  return {
    message: { ...staged, state: 'capsules_emitted' },
    staged: capsules,
    emitted: capsules,
    dispatchable: capsules.filter(isDispatchable)
  };
}

export function processCapsule(callerLane, capsule, { ledger } = {}) {
  assertOwner(callerLane, capsule);
  if (isForum(capsule)) return { executed: null, replayed_source: false };
  if (ledger) consumePermit(ledger, capsule);
  return { executed: capsule.performative, replayed_source: false };
}
