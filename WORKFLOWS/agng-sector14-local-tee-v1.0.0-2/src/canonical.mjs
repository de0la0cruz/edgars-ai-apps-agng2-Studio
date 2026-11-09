import { createHash } from 'node:crypto';
import { fail } from './errors.mjs';

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function canonicalJson(value, path = '$') {
  if (value === null) return 'null';
  if (typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) {
      fail('NON_CANONICAL_NUMBER', `${path} must be a safe integer; encode large integers as decimal strings`);
    }
    return String(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item, index) => canonicalJson(item, `${path}[${index}]`)).join(',')}]`;
  }
  if (isPlainObject(value)) {
    return `{${Object.keys(value)
      .sort()
      .map((key) => {
        if (value[key] === undefined) fail('UNDEFINED_VALUE', `${path}.${key} is undefined`);
        return `${JSON.stringify(key)}:${canonicalJson(value[key], `${path}.${key}`)}`;
      })
      .join(',')}}`;
  }
  fail('UNSUPPORTED_CANONICAL_TYPE', `${path} contains unsupported type ${typeof value}`);
}

export function sha256Hex(value) {
  const bytes = Buffer.isBuffer(value) || value instanceof Uint8Array
    ? value
    : Buffer.from(String(value), 'utf8');
  return createHash('sha256').update(bytes).digest('hex');
}

export function digestCanonical(value) {
  return sha256Hex(`${canonicalJson(value)}\n`);
}

// Native signing profile: UTF-8 encoded, sorted-key compact JSON followed by
// exactly one LF byte. This differs intentionally from content-object digests.
export function canonicalLine(value) {
  return `${canonicalJson(value)}\n`;
}

export function digestCanonicalLine(value) {
  return digestCanonical(value);
}

export function deepCloneCanonical(value) {
  return JSON.parse(canonicalJson(value));
}
