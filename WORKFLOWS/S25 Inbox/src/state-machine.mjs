import { ERR_SLICE_HASH, STORM } from './constants.mjs';
import { assertTransition } from './custody.mjs';

const FORWARD = {
  unseen: ['peeked'],
  peeked: ['processing'],
  processing: ['capsules_staged', 'attesting', 'waiting', 'stale', 'quarantined'],
  capsules_staged: ['capsules_emitted'],
  capsules_emitted: ['acked'],
  acked: ['sealed'],
  attesting: ['capsules_staged', 'waiting', 'stale'],
  waiting: ['processing', 'stale'],
  stale: ['processing'],
  quarantined: ['processing']
};

export function canTransition(from, to) {
  return (FORWARD[from] || []).includes(to);
}

export function transition(message, callerLane, toState, { sliceHash } = {}) {
  assertTransition(callerLane, message, toState);
  if (toState === 'processing' && sliceHash && message.slice_hash && sliceHash !== message.slice_hash) {
    const error = new Error(ERR_SLICE_HASH);
    error.code = ERR_SLICE_HASH;
    throw error;
  }
  if (!canTransition(message.state, toState)) {
    const error = new Error(`illegal transition ${message.state} → ${toState}`);
    error.code = 'ERR_ILLEGAL_TRANSITION';
    throw error;
  }
  const next = { ...message, state: toState };
  if (toState === 'processing') {
    next.lease = {
      holder: callerLane,
      expires_at: new Date(Date.now() + STORM.leaseSeconds * 1000).toISOString()
    };
  }
  return next;
}

export function leaseSeconds() {
  return STORM.leaseSeconds;
}
