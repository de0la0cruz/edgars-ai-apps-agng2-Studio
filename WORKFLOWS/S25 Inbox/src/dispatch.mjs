import {
  DISPATCH_PERFORMATIVES,
  ERR_FORUM_NOT_DISPATCHABLE,
  ERR_NOT_COMPILE_READY,
  ERR_NOT_LANE_ADDRESSED,
  MATCHER,
  OBSERVE_ONLY_PERFORMATIVES,
  STORM
} from './constants.mjs';
import { projectFor } from './projection.mjs';

export function isForum(item) {
  return item?.kind === 'forum_post' || item?.surface === 'forum' || item?.performative === 'FORUM_POST';
}

export function isCompileReady(item) {
  if (!item) return false;
  if (item.unclaimed || !item.owner_lane) return false;
  if (item.state === 'stale' || item.state === 'quarantined') return false;
  if (item.quarantine) return false;
  if (!item.slice_hash) return false;
  const compiled = Array.isArray(item.effects_on_process);
  if (!compiled) return false;
  const accepted = item.confidence >= MATCHER.autoApplyAt || item.owner_accepted_proposed_links === true;
  if (!accepted) return false;
  if (item.compile_ready === false) return false;
  return true;
}

export function isLaneAddressed(item) {
  const lanes = item?.to_lanes || [];
  if (!Array.isArray(lanes) || lanes.length < 1) return false;
  if (!item.owner_lane) return false;
  if (item.unclaimed) return false;
  return item.lane_addressed !== false;
}

export function isDispatchable(item) {
  if (isForum(item)) return false;
  if (item?.kind && item.kind !== 'capsule') return false;
  if (OBSERVE_ONLY_PERFORMATIVES.includes(item?.performative)) return false;
  if (!DISPATCH_PERFORMATIVES.includes(item?.performative)) return false;
  if (!isCompileReady(item)) return false;
  if (!isLaneAddressed(item)) return false;
  if (Number(item.hop || 0) > STORM.hopMax) return false;
  return true;
}

export function assertDispatchable(item) {
  if (isForum(item)) {
    const error = new Error(ERR_FORUM_NOT_DISPATCHABLE);
    error.code = ERR_FORUM_NOT_DISPATCHABLE;
    throw error;
  }
  if (!isCompileReady(item)) {
    const error = new Error(ERR_NOT_COMPILE_READY);
    error.code = ERR_NOT_COMPILE_READY;
    throw error;
  }
  if (!isLaneAddressed(item)) {
    const error = new Error(ERR_NOT_LANE_ADDRESSED);
    error.code = ERR_NOT_LANE_ADDRESSED;
    throw error;
  }
  if (!isDispatchable(item)) {
    const error = new Error(ERR_FORUM_NOT_DISPATCHABLE);
    error.code = ERR_FORUM_NOT_DISPATCHABLE;
    throw error;
  }
}

export function visibilityEstablishesAenAuthority() {
  return false;
}

export function runnerPoll(items) {
  return items.filter(isDispatchable);
}

export function observabilityPoll(items, viewer = null) {
  return items.map((item) => projectFor(viewer, item));
}
