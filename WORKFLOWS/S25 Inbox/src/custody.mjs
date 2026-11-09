import {
  ERR_FOREIGN_INBOX,
  ERR_HISTORY_GRAVITY,
  ERR_RESTRICTED_BODY,
  ERR_UNCLAIMED,
  OWNER_ONLY_STATES
} from './constants.mjs';
import { canReadBody } from './projection.mjs';

export function assertOwner(callerLane, message) {
  if (!message?.owner_lane || message.unclaimed) {
    const error = new Error(ERR_UNCLAIMED);
    error.code = ERR_UNCLAIMED;
    throw error;
  }
  if (callerLane !== message.owner_lane) {
    const error = new Error(ERR_FOREIGN_INBOX);
    error.code = ERR_FOREIGN_INBOX;
    throw error;
  }
}

export function assertTransition(callerLane, message, toState) {
  if (OWNER_ONLY_STATES.includes(toState)) assertOwner(callerLane, message);
}

export function assertForeignRead(callerLane, message, { firstContact = false, tooNewDive = false, isFrontier = false } = {}) {
  if (callerLane === message.owner_lane) return;
  if (isFrontier) return;
  if (firstContact || tooNewDive) return;
  const error = new Error(ERR_HISTORY_GRAVITY);
  error.code = ERR_HISTORY_GRAVITY;
  throw error;
}

export function assertBodyRead(callerLane, message, gravity = {}) {
  if (!canReadBody(callerLane, message)) {
    const error = new Error(ERR_RESTRICTED_BODY);
    error.code = ERR_RESTRICTED_BODY;
    throw error;
  }
  assertForeignRead(callerLane, message, gravity);
}

export function requestOwnerAction(observerLane, foreignMessage, performative) {
  if (!['READ_RECEIPT', 'PREDICATE_REQUEST'].includes(performative)) {
    const error = new Error(ERR_FOREIGN_INBOX);
    error.code = ERR_FOREIGN_INBOX;
    throw error;
  }
  return {
    id: `msg_req_${observerLane}_${foreignMessage.id}_${performative}`,
    owner_lane: observerLane,
    from_lane: observerLane,
    to_lanes: [foreignMessage.owner_lane],
    kind: 'incoming',
    surface: 'incoming',
    addressed_to: foreignMessage.owner_lane,
    source_message_id: foreignMessage.id,
    performative,
    mutates_foreign: false
  };
}
