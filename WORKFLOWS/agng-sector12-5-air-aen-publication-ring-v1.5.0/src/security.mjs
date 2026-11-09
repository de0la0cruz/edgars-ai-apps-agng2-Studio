import { URL } from 'node:url';

export function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function assertPlainObject(value, label) {
  if (!isPlainObject(value)) throw new TypeError(`${label} must be an object`);
  return value;
}

export function assertExactKeys(value, keys, label) {
  assertPlainObject(value, label);
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) {
    throw new Error(`${label} must contain exactly: ${expected.join(', ')}`);
  }
}

export function assertString(value, label, { min = 1, max = 4096, pattern } = {}) {
  if (typeof value !== 'string' || value.length < min || value.length > max) {
    throw new TypeError(`${label} must be a string of length ${min}..${max}`);
  }
  if (pattern && !pattern.test(value)) throw new Error(`${label} has invalid syntax`);
  return value;
}

export function assertLowerSha256(value, label) {
  return assertString(value, label, { min: 64, max: 64, pattern: /^[0-9a-f]{64}$/ });
}

export function assertSafeInteger(value, label, { min = 0 } = {}) {
  if (!Number.isSafeInteger(value) || value < min) throw new TypeError(`${label} must be a safe integer >= ${min}`);
  return value;
}

export function assertBoolean(value, label) {
  if (typeof value !== 'boolean') throw new TypeError(`${label} must be boolean`);
  return value;
}

export function assertHttpsUrl(value, label) {
  assertString(value, label, { max: 2048 });
  const parsed = new URL(value);
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.hash) {
    throw new Error(`${label} must be a credential-free HTTPS URL`);
  }
  return value;
}

export function assertIsoUtc(value, label) {
  assertString(value, label, { max: 64 });
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp) || !value.endsWith('Z')) throw new Error(`${label} must be an ISO UTC timestamp`);
  return timestamp;
}

export function parseStrictJson(text, label = 'JSON') {
  if (typeof text !== 'string') throw new TypeError(`${label} must be text`);
  const duplicates = [];
  const keyPattern = /"((?:\\.|[^"\\])*)"\s*:/g;
  const stack = [new Set()];
  let inString = false;
  let escaped = false;
  let pendingKey = null;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      keyPattern.lastIndex = index;
      const match = keyPattern.exec(text);
      if (match?.index === index) pendingKey = JSON.parse(`"${match[1]}"`);
      inString = true;
    } else if (char === '{') {
      stack.push(new Set());
    } else if (char === '}') {
      stack.pop();
    } else if (char === ':' && pendingKey !== null) {
      const keys = stack.at(-1);
      if (keys?.has(pendingKey)) duplicates.push(pendingKey);
      keys?.add(pendingKey);
      pendingKey = null;
    } else if (char === ',') {
      pendingKey = null;
    }
  }
  if (duplicates.length) throw new Error(`${label} contains duplicate keys: ${[...new Set(duplicates)].join(', ')}`);
  return JSON.parse(text);
}

