import { createHash } from 'node:crypto';
import { STORM } from './constants.mjs';

export function capsuleId({ source_message_id, link_type, target_id, performative, effect_index = 0 }) {
  const material = `${source_message_id}|${link_type}|${target_id}|${performative}|${effect_index}`;
  return createHash('sha256').update(material).digest('hex');
}

export function withinCooldown(lastTs, now = Date.now()) {
  if (!lastTs) return false;
  return now - Number(lastTs) < STORM.cooldownSeconds * 1000;
}

export function hopOk(hop) {
  return Number(hop) <= STORM.hopMax;
}
