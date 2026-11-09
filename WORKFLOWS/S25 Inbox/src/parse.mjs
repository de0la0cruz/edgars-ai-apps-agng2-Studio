import { ERR_STRICT_PARSE } from './constants.mjs';

const FORBIDDEN_KEYS = new Set(['__proto__', 'prototype', 'constructor']);

export const MESSAGE_KEYS = Object.freeze([
  'id', 'thread_id', 'ts', 'host', 'app', 'kind', 'surface', 'from_lane', 'to_lanes',
  'owner_lane', 'subject', 'instruction', 'reference', 'assignment', 'links',
  'effects_on_process', 'regex_tags', 'confidence', 'owner_accepted_proposed_links',
  'slice_hash', 'visibility', 'audience', 'process_lock', 'state', 'lease',
  'watermark', 'first_seen_at', 'unclaimed', 'compile_ready', 'lane_addressed',
  'performative', 'quarantine', 'gate_open'
]);

export const CAPSULE_KEYS = Object.freeze([
  'id', 'from_lane', 'to_lanes', 'owner_lane', 'performative', 'source_message_id',
  'link_type', 'target_id', 'effect_index', 'work_tree_ids', 'critical_map_ids',
  'instruction', 'payload_uri', 'requires_ack', 'hop', 'ts', 'compile_ready',
  'lane_addressed', 'dispatchable', 'admitted_graph_changed', 'one_shot',
  'permit_id', 'input_sha256', 'execution_allowed', 'consumed', 'kind',
  'effects_on_process', 'confidence', 'owner_accepted_proposed_links', 'slice_hash'
]);

export const PERMIT_KEYS = Object.freeze([
  'schema', 'capsule_id', 'source_message_id', 'performative', 'input_sha256',
  'one_shot', 'execution_allowed', 'consumed'
]);

export const CLI_ALLOWED_KEYS = Object.freeze([...new Set([
  ...MESSAGE_KEYS,
  ...CAPSULE_KEYS,
  ...PERMIT_KEYS
])]);

function fail(detail) {
  const error = new Error(ERR_STRICT_PARSE);
  error.code = ERR_STRICT_PARSE;
  error.detail = detail;
  return error;
}

function assertNoDuplicateJsonKeys(text) {
  const tokens = [];
  for (let index = 0; index < text.length;) {
    const char = text[index];
    if (/\s/.test(char)) { index += 1; continue; }
    if ('{}[]:,'.includes(char)) { tokens.push({ type: char }); index += 1; continue; }
    if (char === '"') {
      const start = index++;
      let escaped = false;
      let closed = false;
      for (; index < text.length; index += 1) {
        const current = text[index];
        if (escaped) { escaped = false; continue; }
        if (current === '\\') { escaped = true; continue; }
        if (current === '"') { index += 1; closed = true; break; }
      }
      if (!closed) throw fail('unterminated string');
      let value;
      try { value = JSON.parse(text.slice(start, index)); }
      catch { throw fail('invalid string token'); }
      tokens.push({ type: 'string', value });
      continue;
    }
    const start = index;
    while (index < text.length && !/[\s{}[\],:]/.test(text[index])) index += 1;
    if (start === index) throw fail('tokenization failed');
    tokens.push({ type: 'primitive' });
  }
  const stack = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token.type === '{') stack.push({ type: 'object', keys: new Set() });
    else if (token.type === '[') stack.push({ type: 'array' });
    else if (token.type === '}' || token.type === ']') stack.pop();
    else if (token.type === 'string' && tokens[index + 1]?.type === ':') {
      const object = stack.at(-1);
      if (object?.type === 'object') {
        if (object.keys.has(token.value)) throw fail(`duplicate key ${token.value}`);
        object.keys.add(token.value);
      }
    }
  }
}

function rejectDangerousKeys(value) {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    value.forEach(rejectDangerousKeys);
    return;
  }
  for (const key of Object.keys(value)) {
    if (FORBIDDEN_KEYS.has(key)) throw fail(`forbidden key ${key}`);
    rejectDangerousKeys(value[key]);
  }
}

function rejectUnknownKeys(value, allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !allowed) return;
  const allow = new Set(allowed);
  for (const key of Object.keys(value)) {
    if (!allow.has(key)) throw fail(`unknown key ${key}`);
  }
}

function assertRequired(value, required) {
  if (!required?.length) return;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw fail('object required');
  for (const key of required) {
    if (!(key in value)) throw fail(`missing ${key}`);
  }
}

function assertTrimStableStrings(value, required = []) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  for (const key of required) {
    const field = value[key];
    if (typeof field === 'string' && field !== field.trim()) throw fail(`trim-unstable ${key}`);
  }
}

export function parseStrictJson(text, { required = [], allowed } = {}) {
  if (typeof text !== 'string') throw fail('UTF-8 text required');
  if (text !== text.trim()) throw fail('trim-unstable document');
  assertNoDuplicateJsonKeys(text);
  let value;
  try { value = JSON.parse(text); }
  catch { throw fail('malformed JSON'); }
  rejectDangerousKeys(value);
  rejectUnknownKeys(value, allowed);
  assertRequired(value, required);
  assertTrimStableStrings(value, required);
  return value;
}
