import { ERR_UNKNOWN_EFFECT, GRAPH_OPS, LINK_TYPES } from './constants.mjs';

export function unknownEffects(links = [], effects = []) {
  const unknown = [];
  for (const link of links) {
    if (link?.type && !LINK_TYPES.includes(link.type)) {
      unknown.push({ kind: 'link_type', value: link.type });
    }
  }
  for (const effect of effects) {
    if (effect?.op && !GRAPH_OPS.includes(effect.op)) {
      unknown.push({ kind: 'op', value: effect.op });
    }
  }
  return unknown;
}

export function quarantineRecord(unknown) {
  return {
    class: 'UNKNOWN_QUARANTINED',
    unknown
  };
}

export function applyQuarantine(message, unknown) {
  return {
    ...message,
    state: 'quarantined',
    compile_ready: false,
    effects_on_process: [],
    quarantine: quarantineRecord(unknown)
  };
}

export function unknownEffectError() {
  const error = new Error(ERR_UNKNOWN_EFFECT);
  error.code = ERR_UNKNOWN_EFFECT;
  return error;
}
