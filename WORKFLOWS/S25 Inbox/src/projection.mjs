import { ERR_RESTRICTED_BODY } from './constants.mjs';

export const SAFE_ROUTING_KEYS = Object.freeze([
  'id',
  'thread_id',
  'parent_id',
  'ts',
  'host',
  'app',
  'kind',
  'surface',
  'from_lane',
  'to_lanes',
  'owner_lane',
  'subject',
  'instruction',
  'assignment',
  'links',
  'effects_on_process',
  'regex_tags',
  'confidence',
  'owner_accepted_proposed_links',
  'slice_hash',
  'visibility',
  'process_lock',
  'state',
  'lease',
  'watermark',
  'first_seen_at',
  'unclaimed',
  'audience'
]);

const BODY_LEAK_KEYS = Object.freeze([
  'body',
  'payload',
  'content',
  'html',
  'text',
  'plaintext',
  'body_ref',
  'payload_uri',
  'citations',
  'aen_doc_ids'
]);

export function isRestricted(message) {
  return message?.visibility === 'restricted';
}

export function canReadBody(viewer, message) {
  if (!isRestricted(message)) return true;
  if (viewer && viewer === message.owner_lane) return true;
  const audience = Array.isArray(message.audience) ? message.audience : [];
  return Boolean(viewer && audience.includes(viewer));
}

export function assertRestrictedBody(viewer, message) {
  if (canReadBody(viewer, message)) return;
  const error = new Error(ERR_RESTRICTED_BODY);
  error.code = ERR_RESTRICTED_BODY;
  throw error;
}

function routingCopy(message) {
  const out = {};
  for (const key of SAFE_ROUTING_KEYS) {
    if (message[key] !== undefined) out[key] = message[key];
  }
  return out;
}

function projectReference(viewer, message) {
  const reference = message.reference && typeof message.reference === 'object'
    ? message.reference
    : {};
  if (canReadBody(viewer, message)) {
    return { ...reference };
  }
  const safe = { redacted: true };
  if (Array.isArray(reference.cosmos_regex_hits)) {
    safe.cosmos_regex_hits = reference.cosmos_regex_hits;
  }
  return safe;
}

export function projectFor(viewer, message) {
  if (!message || typeof message !== 'object') return message;
  const projected = routingCopy(message);
  projected.reference = projectReference(viewer, message);
  projected.body_readable = canReadBody(viewer, message);
  projected.body_redacted = !projected.body_readable;
  for (const key of BODY_LEAK_KEYS) {
    if (Object.hasOwn(projected, key)) delete projected[key];
  }
  return projected;
}

export function leaksRestrictedBody(view) {
  if (!view || typeof view !== 'object') return false;
  if (view.body_redacted === true) {
    const reference = view.reference || {};
    return BODY_LEAK_KEYS.some((key) => reference[key] != null || view[key] != null);
  }
  return false;
}
