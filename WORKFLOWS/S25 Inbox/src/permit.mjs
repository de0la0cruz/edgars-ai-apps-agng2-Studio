import { createHash } from 'node:crypto';
import { ERR_PERMIT_CONSUMED, ERR_PERMIT_INPUT } from './constants.mjs';

export const PERMIT_SCHEMA = 'agng.cosmos-il.capsule-permit.v1';

export function capsuleInputDigest(capsule) {
  const lanes = Array.isArray(capsule.to_lanes) ? capsule.to_lanes.join(',') : '';
  return createHash('sha256')
    .update(`${capsule.id}|${capsule.source_message_id}|${capsule.performative}|${capsule.instruction}|${lanes}`)
    .digest('hex');
}

export function mintPermit(ledger, capsule) {
  const permit = {
    schema: PERMIT_SCHEMA,
    capsule_id: capsule.id,
    source_message_id: capsule.source_message_id,
    performative: capsule.performative,
    input_sha256: capsuleInputDigest(capsule),
    one_shot: true,
    execution_allowed: true,
    consumed: false
  };
  ledger.set(capsule.id, permit);
  return permit;
}

export function consumePermit(ledger, capsule) {
  const permit = ledger.get(capsule.id);
  if (!permit) {
    const error = new Error(ERR_PERMIT_INPUT);
    error.code = ERR_PERMIT_INPUT;
    throw error;
  }
  if (permit.consumed || permit.execution_allowed === false) {
    const error = new Error(ERR_PERMIT_CONSUMED);
    error.code = ERR_PERMIT_CONSUMED;
    throw error;
  }
  if (permit.one_shot !== true) {
    const error = new Error(ERR_PERMIT_INPUT);
    error.code = ERR_PERMIT_INPUT;
    throw error;
  }
  if (permit.performative !== capsule.performative) {
    const error = new Error(ERR_PERMIT_INPUT);
    error.code = ERR_PERMIT_INPUT;
    throw error;
  }
  if (permit.input_sha256 !== capsuleInputDigest(capsule)) {
    const error = new Error(ERR_PERMIT_INPUT);
    error.code = ERR_PERMIT_INPUT;
    throw error;
  }
  permit.consumed = true;
  permit.execution_allowed = false;
  return permit;
}

export class PermitLedger extends Map {}
