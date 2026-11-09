import { fail } from './errors.mjs';
import { Buffer } from 'node:buffer';
import { TextDecoder } from 'node:util';
import { sha256Hex } from './canonical.mjs';

export const COORDINATOR_ADAPTER_BUILTIN_ALLOWLIST = Object.freeze([
  'node:child_process',
  'node:crypto',
  'node:fs',
  'node:fs/promises',
  'node:path',
  'node:sqlite',
  'node:url',
  'node:util',
]);

export const WATCHDOG_ADAPTER_BUILTIN_ALLOWLIST = Object.freeze([
  'node:crypto',
  'node:fs',
  'node:fs/promises',
  'node:path',
  'node:sqlite',
]);

function tokenize(source) {
  const tokens = [];
  let index = 0;
  while (index < source.length) {
    const character = source[index];
    if (/\s/u.test(character)) { index += 1; continue; }
    if (character === '/' && source[index + 1] === '/') {
      index += 2;
      while (index < source.length && source[index] !== '\n') index += 1;
      continue;
    }
    if (character === '/' && source[index + 1] === '*') {
      const close = source.indexOf('*/', index + 2);
      if (close < 0) fail('ADAPTER_SOURCE_SYNTAX', 'Adapter contains an unterminated block comment');
      index = close + 2;
      continue;
    }
    if (character === '"' || character === "'") {
      const quote = character;
      let raw = '';
      index += 1;
      let closed = false;
      while (index < source.length) {
        const next = source[index];
        if (next === '\n' || next === '\r') fail('ADAPTER_SOURCE_SYNTAX', 'Adapter contains an unterminated string literal');
        if (next === '\\') {
          if (index + 1 >= source.length) fail('ADAPTER_SOURCE_SYNTAX', 'Adapter contains an unterminated string escape');
          raw += source.slice(index, index + 2);
          index += 2;
          continue;
        }
        if (next === quote) { index += 1; closed = true; break; }
        raw += next;
        index += 1;
      }
      if (!closed) fail('ADAPTER_SOURCE_SYNTAX', 'Adapter contains an unterminated string literal');
      tokens.push({ type: 'string', value: raw });
      continue;
    }
    if (character === '`') {
      index += 1;
      let closed = false;
      while (index < source.length) {
        const next = source[index];
        if (next === '\\') { index += 2; continue; }
        if (next === '$' && source[index + 1] === '{') {
          fail('ADAPTER_RUNTIME_CODE_FORBIDDEN', 'Adapter template interpolation is forbidden in the self-contained module profile');
        }
        if (next === '`') { index += 1; closed = true; break; }
        index += 1;
      }
      if (!closed) fail('ADAPTER_SOURCE_SYNTAX', 'Adapter contains an unterminated template literal');
      tokens.push({ type: 'template', value: '' });
      continue;
    }
    if (character === '\\') {
      fail('ADAPTER_IDENTIFIER_ESCAPE_FORBIDDEN', 'Unicode and hexadecimal escapes outside literals are forbidden by the conservative adapter source profile');
    }
    if (/[A-Za-z_$]/u.test(character)) {
      let end = index + 1;
      while (end < source.length && /[A-Za-z0-9_$]/u.test(source[end])) end += 1;
      tokens.push({ type: 'identifier', value: source.slice(index, end) });
      index = end;
      continue;
    }
    tokens.push({ type: 'punctuator', value: character });
    index += 1;
  }
  return tokens;
}

function moduleSpecifier(token) {
  if (token?.type !== 'string' || token.value.includes('\\')) {
    fail('ADAPTER_MODULE_SPECIFIER', 'Adapter module specifiers must be unescaped string literals');
  }
  return token.value;
}

function collectStaticSpecifiers(tokens) {
  const specifiers = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token.type !== 'identifier' || token.value !== 'import' || tokens[index - 1]?.value === '.') continue;
    if (tokens[index + 1]?.value === '.') continue; // import.meta
    if (tokens[index + 1]?.value === '(') fail('ADAPTER_RUNTIME_MODULE_RESOLUTION_FORBIDDEN', 'Dynamic import() is forbidden');
    let cursor = index + 1;
    if (tokens[cursor]?.type === 'string') {
      specifiers.push(moduleSpecifier(tokens[cursor]));
      cursor += 1;
    } else {
      while (cursor < tokens.length && tokens[cursor].value !== ';' && tokens[cursor].value !== 'from') cursor += 1;
      if (tokens[cursor]?.value !== 'from') fail('ADAPTER_STATIC_IMPORT_TERMINATOR', 'Every adapter import must be a semicolon-terminated static import');
      specifiers.push(moduleSpecifier(tokens[cursor + 1]));
      cursor += 2;
    }
    if (tokens[cursor]?.value !== ';') fail('ADAPTER_STATIC_IMPORT_TERMINATOR', 'Every adapter import must end with a semicolon');
    index = cursor;
  }
  for (let index = 0; index < tokens.length; index += 1) {
    if (tokens[index]?.value !== 'export' || !['{', '*'].includes(tokens[index + 1]?.value)) continue;
    let cursor = index + 2;
    while (cursor < tokens.length && tokens[cursor].value !== ';' && tokens[cursor].value !== 'from') cursor += 1;
    if (tokens[cursor]?.value === 'from') {
      specifiers.push(moduleSpecifier(tokens[cursor + 1]));
      cursor += 2;
      if (tokens[cursor]?.value !== ';') fail('ADAPTER_STATIC_IMPORT_TERMINATOR', 'Every adapter re-export must end with a semicolon');
      index = cursor;
    }
  }
  return specifiers;
}

export function assertAdapterSourcePolicy(source, purpose) {
  if (typeof source !== 'string' || !['COORDINATOR', 'WATCHDOG'].includes(purpose)) {
    fail('ADAPTER_SOURCE_POLICY_INPUT', 'Adapter source and exact COORDINATOR/WATCHDOG purpose are required');
  }
  const tokens = tokenize(source);
  const forbiddenCalls = new Set(['createRequire', 'getBuiltinModule', 'require', 'eval', 'Function', 'constructor', '__proto__']);
  const forbiddenNetworkGlobals = new Set(['fetch', 'WebSocket', 'EventSource']);
  const forbiddenRuntimeGlobals = new Set(['process', 'globalThis', 'module', 'WebAssembly']);
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token.type !== 'identifier') continue;
    if (forbiddenCalls.has(token.value)) {
      fail('ADAPTER_RUNTIME_MODULE_RESOLUTION_FORBIDDEN', `Adapter runtime primitive ${token.value} is forbidden`);
    }
    if (forbiddenNetworkGlobals.has(token.value)) fail('ADAPTER_NETWORK_PRIMITIVE_FORBIDDEN', `Adapter network primitive ${token.value} is forbidden`);
    if (forbiddenRuntimeGlobals.has(token.value)) fail('ADAPTER_RUNTIME_GLOBAL_FORBIDDEN', `Adapter runtime global ${token.value} is forbidden`);
    if (['binding', '_linkedBinding', 'dlopen'].includes(token.value) && tokens[index - 1]?.value === '.') {
      fail('ADAPTER_RUNTIME_MODULE_RESOLUTION_FORBIDDEN', `Adapter runtime primitive ${token.value} is forbidden`);
    }
  }
  const specifiers = collectStaticSpecifiers(tokens);
  const allowlist = purpose === 'COORDINATOR'
    ? COORDINATOR_ADAPTER_BUILTIN_ALLOWLIST
    : WATCHDOG_ADAPTER_BUILTIN_ALLOWLIST;
  for (const specifier of specifiers) {
    if (!allowlist.includes(specifier)) {
      fail('ADAPTER_BUILTIN_NOT_ALLOWLISTED', `${purpose} adapter import ${specifier} is outside its constitutional allowlist`);
    }
  }
  return Object.freeze([...specifiers]);
}

export async function loadTrustedAdapterModule(rawBytes, purpose, expectedRawSha256) {
  if (!(rawBytes instanceof Uint8Array) ||
      typeof expectedRawSha256 !== 'string' || !/^[0-9a-f]{64}$/u.test(expectedRawSha256)) {
    fail('ADAPTER_TRUSTED_LOAD_INPUT', 'Trusted adapter loading requires raw bytes, exact purpose, and a 64-hex raw-byte digest');
  }
  const actualRawSha256 = sha256Hex(rawBytes);
  if (actualRawSha256 !== expectedRawSha256) {
    fail('ADAPTER_MODULE_DIGEST_MISMATCH', 'Trusted adapter raw bytes differ from the adopted digest');
  }
  let source;
  try {
    source = new TextDecoder('utf-8', { fatal: true }).decode(rawBytes);
  } catch {
    fail('ADAPTER_SOURCE_UTF8', 'Trusted adapter bytes must be valid UTF-8');
  }
  assertAdapterSourcePolicy(source, purpose);

  // A data URL makes the evaluated module bytes identical to the bytes already
  // checked above and prevents a pathname re-read race. This intentionally runs
  // in the ordinary pinned Node realm. It is not a VM, sandbox, capability
  // boundary, or same-user RCE containment mechanism; custody and manual review
  // of the exact adopted digest are the trust boundary.
  const encoded = Buffer.from(rawBytes).toString('base64');
  const identifier = `data:text/javascript;base64,${encoded}#agng-sector14-${purpose.toLowerCase()}-${actualRawSha256}`;
  try {
    return await import(identifier);
  } catch (error) {
    fail('ADAPTER_MODULE_EVALUATION', `Trusted adapter module evaluation failed: ${error.message}`);
  }
}
