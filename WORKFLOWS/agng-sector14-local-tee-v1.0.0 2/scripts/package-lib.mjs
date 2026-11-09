import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { lstat, readFile, readdir } from 'node:fs/promises';
import { basename, relative, resolve, sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { AGGREGATE_PUBLIC_ALLOWLIST, PER_ROOT_PUBLIC_ALLOWLIST } from '../src/constants.mjs';
import { validateRuntimeConfig } from '../src/runtime-config.mjs';
import { validateFinalActivationRecord } from '../src/final-activation.mjs';
import { validateCutoverConvergenceReceipt, validateCutoverPreparation } from '../src/cutover.mjs';
import { validateSector14Policy } from '../src/policy.mjs';

export const SCHEMA_ID_BASE = 'https://schemas.agng.local/sector14/1.0.0/';

const LAUNCHD_TEMPLATE_CONTRACTS = Object.freeze({
  'com.agng.sector14.coordinator.plist.template': Object.freeze({
    Label: 'com.agng.sector14.coordinator',
    ProgramArguments: Object.freeze([
      '@@NODE@@',
      '--disallow-code-generation-from-strings',
      '@@CLI@@',
      'coordinator',
      '--config',
      '@@CONFIG@@',
      '--runtime',
      '@@RUNTIME_CONFIG@@',
    ]),
    WorkingDirectory: '@@WORKDIR@@',
    RunAtLoad: true,
    KeepAlive: true,
    ThrottleInterval: 300,
    ProcessType: 'Background',
    LimitLoadToSessionType: 'Aqua',
    Umask: 63,
    StandardOutPath: '/dev/null',
    StandardErrorPath: '/dev/null',
  }),
  'com.agng.sector14.watchdog.plist.template': Object.freeze({
    Label: 'com.agng.sector14.watchdog',
    ProgramArguments: Object.freeze([
      '@@NODE@@',
      '--disallow-code-generation-from-strings',
      '@@CLI@@',
      'watchdog',
      '--config',
      '@@CONFIG@@',
      '--runtime',
      '@@RUNTIME_CONFIG@@',
      '--notify-only',
    ]),
    WorkingDirectory: '@@WORKDIR@@',
    RunAtLoad: true,
    StartInterval: 300,
    ProcessType: 'Background',
    LimitLoadToSessionType: 'Aqua',
    Umask: 63,
    StandardOutPath: '/dev/null',
    StandardErrorPath: '/dev/null',
  }),
});

function decodeXmlText(text, source) {
  const entities = Object.freeze({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" });
  const unknownEntityText = text.replace(/&(?:#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g, '');
  if (unknownEntityText.includes('&')) throw new Error(`${source}: unsupported or malformed XML entity`);
  return text.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g, (whole, entity) => {
    if (Object.hasOwn(entities, entity)) return entities[entity];
    const codePoint = entity.startsWith('#x')
      ? Number.parseInt(entity.slice(2), 16)
      : Number.parseInt(entity.slice(1), 10);
    if (!Number.isInteger(codePoint) || codePoint < 0 || codePoint > 0x10ffff || (codePoint >= 0xd800 && codePoint <= 0xdfff)) {
      throw new Error(`${source}: invalid XML character reference ${whole}`);
    }
    return String.fromCodePoint(codePoint);
  });
}

function tokenizePlistBody(body, source) {
  const tokens = [];
  const expression = /<(?:dict|array|key|string|integer)>|<\/(?:dict|array|key|string|integer)>|<(?:true|false)\/>|[^<]+/gy;
  let offset = 0;
  while (offset < body.length) {
    expression.lastIndex = offset;
    const match = expression.exec(body);
    if (!match) throw new Error(`${source}: unsupported or malformed XML at byte ${offset}`);
    tokens.push(match[0]);
    offset = expression.lastIndex;
  }
  return tokens;
}

function parsePlistXml(xml, source) {
  if (typeof xml !== 'string') throw new Error(`${source}: plist bytes must decode as text`);
  if (/<!ENTITY|<!\[CDATA\[/i.test(xml)) throw new Error(`${source}: entities and CDATA are forbidden`);
  let body = xml.trim();
  const declaration = '<?xml version="1.0" encoding="UTF-8"?>';
  if (!body.startsWith(declaration)) throw new Error(`${source}: exact XML declaration is required`);
  body = body.slice(declaration.length).trimStart();
  const doctype = '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">';
  if (!body.startsWith(doctype)) throw new Error(`${source}: exact Apple plist doctype is required`);
  body = body.slice(doctype.length).trimStart();
  const root = body.match(/^<plist version="1\.0">([\s\S]*)<\/plist>$/);
  if (!root) throw new Error(`${source}: exact plist 1.0 root is required`);
  const tokens = tokenizePlistBody(root[1], source);
  let index = 0;

  function skipWhitespace() {
    while (index < tokens.length && !tokens[index].startsWith('<') && tokens[index].trim() === '') index += 1;
  }

  function nextToken() {
    skipWhitespace();
    return tokens[index];
  }

  function parseTextElement(name) {
    if (nextToken() !== `<${name}>`) throw new Error(`${source}: expected <${name}>`);
    index += 1;
    let text = '';
    if (index < tokens.length && !tokens[index].startsWith('<')) {
      text = tokens[index];
      index += 1;
    }
    if (tokens[index] !== `</${name}>`) throw new Error(`${source}: expected </${name}>`);
    index += 1;
    return decodeXmlText(text, source);
  }

  function parseValue() {
    const token = nextToken();
    if (token === '<true/>' || token === '<false/>') {
      index += 1;
      return token === '<true/>';
    }
    if (token === '<string>') return parseTextElement('string');
    if (token === '<integer>') {
      const integer = parseTextElement('integer');
      if (!/^-?(0|[1-9][0-9]*)$/.test(integer)) throw new Error(`${source}: plist integer is not canonical`);
      const value = Number(integer);
      if (!Number.isSafeInteger(value)) throw new Error(`${source}: plist integer is outside the safe range`);
      return value;
    }
    if (token === '<array>') {
      index += 1;
      const values = [];
      while (nextToken() !== '</array>') {
        if (nextToken() === undefined) throw new Error(`${source}: unterminated array`);
        values.push(parseValue());
      }
      index += 1;
      return values;
    }
    if (token === '<dict>') {
      index += 1;
      const value = Object.create(null);
      while (nextToken() !== '</dict>') {
        if (nextToken() === undefined) throw new Error(`${source}: unterminated dictionary`);
        const key = parseTextElement('key');
        if (Object.hasOwn(value, key)) throw new Error(`${source}: duplicate plist key ${key}`);
        value[key] = parseValue();
      }
      index += 1;
      return value;
    }
    throw new Error(`${source}: unsupported plist value ${token ?? '<eof>'}`);
  }

  const value = parseValue();
  skipWhitespace();
  if (index !== tokens.length) throw new Error(`${source}: trailing plist content is forbidden`);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${source}: plist root must be a dictionary`);
  return value;
}

export async function validateLaunchdTemplates(root) {
  const errors = [];
  const launchdRoot = resolve(root, 'launchd');
  const expectedNames = Object.keys(LAUNCHD_TEMPLATE_CONTRACTS).sort();
  let entries;
  try { entries = await readdir(launchdRoot, { withFileTypes: true }); }
  catch (error) { return [`launchd: cannot enumerate template directory: ${error.message}`]; }
  const actualNames = entries.map((entry) => entry.name).sort();
  if (!isDeepStrictEqual(actualNames, expectedNames)) {
    errors.push(`launchd: entries must be exactly ${expectedNames.join(', ')}; received ${actualNames.join(', ') || '<empty>'}`);
  }
  for (const filename of expectedNames) {
    const path = resolve(launchdRoot, filename);
    let stat;
    try { stat = await lstat(path); }
    catch (error) { errors.push(`launchd/${filename}: cannot stat required template: ${error.message}`); continue; }
    if (stat.isSymbolicLink()) { errors.push(`launchd/${filename}: symbolic links are forbidden`); continue; }
    if (!stat.isFile()) { errors.push(`launchd/${filename}: must be a regular file`); continue; }
    let document;
    try { document = parsePlistXml(await readFile(path, 'utf8'), `launchd/${filename}`); }
    catch (error) { errors.push(error.message); continue; }
    const expected = LAUNCHD_TEMPLATE_CONTRACTS[filename];
    const actualKeys = Object.keys(document).sort();
    const expectedKeys = Object.keys(expected).sort();
    if (!isDeepStrictEqual(actualKeys, expectedKeys)) {
      errors.push(`launchd/${filename}: keys must be exactly ${expectedKeys.join(', ')}; received ${actualKeys.join(', ')}`);
    }
    for (const [key, expectedValue] of Object.entries(expected)) {
      if (!Object.hasOwn(document, key)) continue;
      if (!isDeepStrictEqual(document[key], expectedValue)) {
        errors.push(`launchd/${filename}: ${key} does not match the constitutional launchd contract`);
      }
    }
  }
  return errors;
}

export async function validateMjsSyntax(root, { nodeExecutable = process.execPath } = {}) {
  const errors = [];
  let filenames;
  try { filenames = (await listPackageFiles(root)).filter((item) => item.endsWith('.mjs')); }
  catch (error) { return [`cannot enumerate .mjs files: ${error.message}`]; }
  for (const filename of filenames) {
    const result = spawnSync(nodeExecutable, ['--check', resolve(root, filename)], {
      cwd: resolve(root),
      encoding: 'utf8',
      shell: false,
      timeout: 30_000,
    });
    if (result.error) {
      errors.push(`${filename}: node --check could not run: ${result.error.message}`);
      continue;
    }
    if (result.status !== 0) {
      const detail = (result.stderr || result.stdout || '').trim().replaceAll(resolve(root), '<package-root>');
      errors.push(`${filename}: node --check failed${detail ? `: ${detail}` : ` with status ${result.status}`}`);
    }
  }
  return errors;
}

const SCHEMA_KEYWORDS = new Set([
  '$schema', '$id', '$ref', '$defs', 'title', 'description', 'type', 'const', 'enum',
  'properties', 'required', 'additionalProperties', 'oneOf', 'allOf', 'if', 'then', 'else',
  'pattern', 'minLength', 'maxLength', 'minimum', 'maximum', 'minItems', 'maxItems',
  'prefixItems', 'items', 'uniqueItems', 'contains', 'minContains', 'maxContains',
]);
const JSON_TYPES = new Set(['null', 'boolean', 'object', 'array', 'number', 'integer', 'string']);

function inspectSchemaDefinition(schema, source, path, errors) {
  if (typeof schema === 'boolean') return;
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) {
    errors.push(`${source}${path}: schema must be an object or boolean`);
    return;
  }
  for (const keyword of Object.keys(schema)) {
    if (!SCHEMA_KEYWORDS.has(keyword)) errors.push(`${source}${path}: unsupported or unknown strict keyword ${keyword}`);
  }
  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (types.length === 0 || new Set(types).size !== types.length || types.some((type) => !JSON_TYPES.has(type))) {
      errors.push(`${source}${path}/type: invalid or duplicate JSON type`);
    }
  }
  const declaredTypes = new Set(Array.isArray(schema.type) ? schema.type : schema.type === undefined ? [] : [schema.type]);
  if (['properties', 'required', 'additionalProperties'].some((keyword) => schema[keyword] !== undefined) && !declaredTypes.has('object')) {
    errors.push(`${source}${path}: strictTypes requires type object for object keywords`);
  }
  if (['pattern', 'minLength', 'maxLength'].some((keyword) => schema[keyword] !== undefined) && !declaredTypes.has('string')) {
    errors.push(`${source}${path}: strictTypes requires type string for string keywords`);
  }
  if (['minimum', 'maximum'].some((keyword) => schema[keyword] !== undefined) && !declaredTypes.has('number') && !declaredTypes.has('integer')) {
    errors.push(`${source}${path}: strictTypes requires a numeric type for numeric keywords`);
  }
  if (['minItems', 'maxItems', 'prefixItems', 'items', 'uniqueItems', 'contains', 'minContains', 'maxContains'].some((keyword) => schema[keyword] !== undefined) && !declaredTypes.has('array')) {
    errors.push(`${source}${path}: strictTypes requires type array for array keywords`);
  }
  if (schema.prefixItems !== undefined) {
    const tupleLength = Array.isArray(schema.prefixItems) ? schema.prefixItems.length : 0;
    const hasRequiredTuplePrefix = Number.isInteger(schema.minItems) && schema.minItems >= tupleLength;
    const hasBoundedOrTypedTail = schema.items === false
      || (schema.items && typeof schema.items === 'object' && !Array.isArray(schema.items))
      || (Number.isInteger(schema.maxItems) && schema.maxItems <= tupleLength);
    if (!hasRequiredTuplePrefix || !hasBoundedOrTypedTail) {
      errors.push(`${source}${path}/prefixItems: strict tuple requires minItems for the complete prefix and items:false, a typed items tail, or maxItems within the prefix`);
    }
  }
  if (schema.required !== undefined && (!Array.isArray(schema.required) || new Set(schema.required).size !== schema.required.length || schema.required.some((key) => typeof key !== 'string'))) {
    errors.push(`${source}${path}/required: must be an array of unique strings`);
  }
  for (const keyword of ['minItems', 'maxItems', 'minContains', 'maxContains']) {
    if (schema[keyword] !== undefined && (!Number.isInteger(schema[keyword]) || schema[keyword] < 0)) {
      errors.push(`${source}${path}/${keyword}: must be a nonnegative integer`);
    }
  }
  if (schema.pattern !== undefined) {
    if (typeof schema.pattern !== 'string') errors.push(`${source}${path}/pattern: must be a string`);
    else {
      try { new RegExp(schema.pattern, 'u'); }
      catch (error) { errors.push(`${source}${path}/pattern: ${error.message}`); }
    }
  }
  if (schema.format !== undefined) errors.push(`${source}${path}/format: formats require an unbound plugin and are forbidden`);
  for (const keyword of ['properties', '$defs']) {
    if (schema[keyword] === undefined) continue;
    if (!schema[keyword] || typeof schema[keyword] !== 'object' || Array.isArray(schema[keyword])) {
      errors.push(`${source}${path}/${keyword}: must be an object`);
      continue;
    }
    for (const [key, child] of Object.entries(schema[keyword])) inspectSchemaDefinition(child, source, `${path}/${keyword}/${key}`, errors);
  }
  for (const keyword of ['oneOf', 'allOf', 'prefixItems']) {
    if (schema[keyword] === undefined) continue;
    if (!Array.isArray(schema[keyword]) || schema[keyword].length === 0) errors.push(`${source}${path}/${keyword}: must be a nonempty array`);
    else schema[keyword].forEach((child, index) => inspectSchemaDefinition(child, source, `${path}/${keyword}/${index}`, errors));
  }
  for (const keyword of ['additionalProperties', 'items', 'contains', 'if', 'then', 'else']) {
    if (schema[keyword] !== undefined) inspectSchemaDefinition(schema[keyword], source, `${path}/${keyword}`, errors);
  }
}

function decodeJsonPointer(document, hash, source) {
  if (!hash || hash === '#') return document;
  const fragment = decodeURIComponent(hash.slice(1));
  if (!fragment.startsWith('/')) throw new Error(`${source}: only JSON Pointer fragments are permitted, received ${hash}`);
  let value = document;
  for (const encoded of fragment.slice(1).split('/')) {
    const key = encoded.replace(/~1/g, '/').replace(/~0/g, '~');
    if (!value || typeof value !== 'object' || !Object.hasOwn(value, key)) throw new Error(`${source}: unresolved JSON Pointer ${hash}`);
    value = value[key];
  }
  return value;
}

function visitReferences(schema, callback, path = '#') {
  if (!schema || typeof schema !== 'object') return;
  if (typeof schema.$ref === 'string') callback(schema.$ref, `${path}/$ref`);
  if (Array.isArray(schema)) schema.forEach((child, index) => visitReferences(child, callback, `${path}/${index}`));
  else for (const [key, child] of Object.entries(schema)) visitReferences(child, callback, `${path}/${key}`);
}

export async function compileSchemaGraph(root) {
  const schemaRoot = resolve(root, 'schemas');
  const filenames = (await readdir(schemaRoot)).filter((name) => name.endsWith('.schema.json')).sort();
  const schemas = new Map();
  const byId = new Map();
  const errors = [];
  for (const filename of filenames) {
    let schema;
    try { schema = JSON.parse(await readFile(resolve(schemaRoot, filename), 'utf8')); }
    catch (error) { errors.push(`schemas/${filename}: invalid JSON: ${error.message}`); continue; }
    const expectedId = `${SCHEMA_ID_BASE}${filename}`;
    if (schema.$schema !== 'https://json-schema.org/draft/2020-12/schema') errors.push(`schemas/${filename}: Draft 2020-12 declaration is required`);
    if (schema.$id !== expectedId) errors.push(`schemas/${filename}: $id must equal ${expectedId}`);
    if (byId.has(schema.$id)) errors.push(`schemas/${filename}: duplicate $id ${schema.$id}`);
    schemas.set(filename, schema);
    byId.set(schema.$id, { filename, schema });
    inspectSchemaDefinition(schema, `schemas/${filename}`, '#', errors);
  }
  for (const [filename, schema] of schemas) {
    visitReferences(schema, (reference, pointerPath) => {
      let target;
      try { target = new URL(reference, schema.$id); }
      catch (error) { errors.push(`schemas/${filename}${pointerPath}: invalid $ref ${reference}: ${error.message}`); return; }
      const documentId = new URL(target.href);
      documentId.hash = '';
      const loaded = byId.get(documentId.href);
      if (!loaded) {
        errors.push(`schemas/${filename}${pointerPath}: $ref resolves outside the offline graph: ${target.href}`);
        return;
      }
      try { decodeJsonPointer(loaded.schema, target.hash, `schemas/${filename}${pointerPath}`); }
      catch (error) { errors.push(error.message); }
    });
  }
  if (errors.length > 0) throw new Error(errors.join('\n'));
  return Object.freeze({ schemas, byId });
}

function instanceTypeMatches(value, type) {
  if (type === 'null') return value === null;
  if (type === 'array') return Array.isArray(value);
  if (type === 'object') return value !== null && typeof value === 'object' && !Array.isArray(value);
  if (type === 'integer') return typeof value === 'number' && Number.isInteger(value);
  if (type === 'number') return typeof value === 'number' && Number.isFinite(value);
  return typeof value === type;
}

function validateAgainstSchema(graph, schema, value, schemaId, instancePath, errors) {
  if (schema === true) return;
  if (schema === false) { errors.push(`${instancePath}: forbidden by schema`); return; }
  if (schema.$ref) {
    const target = new URL(schema.$ref, schemaId);
    const documentId = new URL(target.href); documentId.hash = '';
    const loaded = graph.byId.get(documentId.href);
    validateAgainstSchema(graph, decodeJsonPointer(loaded.schema, target.hash, instancePath), value, loaded.schema.$id, instancePath, errors);
  }
  if (schema.if) {
    const conditionErrors = [];
    validateAgainstSchema(graph, schema.if, value, schemaId, instancePath, conditionErrors);
    if (conditionErrors.length === 0 && schema.then) validateAgainstSchema(graph, schema.then, value, schemaId, instancePath, errors);
    if (conditionErrors.length !== 0 && schema.else) validateAgainstSchema(graph, schema.else, value, schemaId, instancePath, errors);
  }
  if (schema.allOf) schema.allOf.forEach((child) => validateAgainstSchema(graph, child, value, schemaId, instancePath, errors));
  if (schema.oneOf) {
    const matches = schema.oneOf.filter((child) => {
      const branchErrors = [];
      validateAgainstSchema(graph, child, value, schemaId, instancePath, branchErrors);
      return branchErrors.length === 0;
    });
    if (matches.length !== 1) errors.push(`${instancePath}: must match exactly one oneOf branch, matched ${matches.length}`);
  }
  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some((type) => instanceTypeMatches(value, type))) { errors.push(`${instancePath}: type must be ${types.join('|')}`); return; }
  }
  if (Object.hasOwn(schema, 'const') && !isDeepStrictEqual(value, schema.const)) errors.push(`${instancePath}: const mismatch`);
  if (schema.enum && !schema.enum.some((candidate) => isDeepStrictEqual(value, candidate))) errors.push(`${instancePath}: enum mismatch`);
  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) errors.push(`${instancePath}: shorter than minLength`);
    if (schema.maxLength !== undefined && value.length > schema.maxLength) errors.push(`${instancePath}: longer than maxLength`);
    if (schema.pattern !== undefined && !new RegExp(schema.pattern, 'u').test(value)) errors.push(`${instancePath}: pattern mismatch`);
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) errors.push(`${instancePath}: below minimum`);
    if (schema.maximum !== undefined && value > schema.maximum) errors.push(`${instancePath}: above maximum`);
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) errors.push(`${instancePath}: fewer than minItems`);
    if (schema.maxItems !== undefined && value.length > schema.maxItems) errors.push(`${instancePath}: more than maxItems`);
    if (schema.uniqueItems === true && value.some((item, index) => value.slice(0, index).some((earlier) => isDeepStrictEqual(item, earlier)))) errors.push(`${instancePath}: duplicate array item`);
    const prefixLength = schema.prefixItems?.length ?? 0;
    schema.prefixItems?.forEach((child, index) => { if (index < value.length) validateAgainstSchema(graph, child, value[index], schemaId, `${instancePath}/${index}`, errors); });
    if (schema.items === false && value.length > prefixLength) errors.push(`${instancePath}: items beyond prefixItems are forbidden`);
    else if (schema.items && typeof schema.items === 'object') {
      for (let index = prefixLength; index < value.length; index += 1) validateAgainstSchema(graph, schema.items, value[index], schemaId, `${instancePath}/${index}`, errors);
    }
    if (schema.contains !== undefined) {
      const matchCount = value.filter((item, index) => {
        const matchErrors = [];
        validateAgainstSchema(graph, schema.contains, item, schemaId, `${instancePath}/${index}`, matchErrors);
        return matchErrors.length === 0;
      }).length;
      const minimum = schema.minContains ?? 1;
      if (matchCount < minimum) errors.push(`${instancePath}: fewer than minContains`);
      if (schema.maxContains !== undefined && matchCount > schema.maxContains) errors.push(`${instancePath}: more than maxContains`);
    }
  }
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    for (const key of schema.required ?? []) if (!Object.hasOwn(value, key)) errors.push(`${instancePath}/${key}: required property missing`);
    const properties = schema.properties ?? {};
    for (const [key, child] of Object.entries(properties)) if (Object.hasOwn(value, key)) validateAgainstSchema(graph, child, value[key], schemaId, `${instancePath}/${key}`, errors);
    for (const key of Object.keys(value)) {
      if (Object.hasOwn(properties, key)) continue;
      if (schema.additionalProperties === false) errors.push(`${instancePath}/${key}: additional property forbidden`);
      else if (schema.additionalProperties && typeof schema.additionalProperties === 'object') validateAgainstSchema(graph, schema.additionalProperties, value[key], schemaId, `${instancePath}/${key}`, errors);
    }
  }
}

export function validateSchemaInstance(graph, schemaFilename, instance) {
  const schema = graph.schemas.get(basename(schemaFilename));
  if (!schema) throw new Error(`Unknown offline schema ${schemaFilename}`);
  const errors = [];
  validateAgainstSchema(graph, schema, instance, schema.$id, '#', errors);
  return errors;
}

export async function validateSchemaGraphAndFixtures(root) {
  const errors = [];
  let graph;
  try { graph = await compileSchemaGraph(root); }
  catch (error) { return [`schema graph compile: ${error.message}`]; }
  for (const [template, schema] of [
    ['machine/runtime-config.template.json', 'runtime-config.schema.json'],
    ['machine/final-activation-record.template.json', 'final-activation-record.schema.json'],
    ['machine/final-activation-validation-receipt.template.json', 'final-activation-validation-receipt.schema.json'],
    ['machine/cutover-preparation.template.json', 'cutover-preparation.schema.json'],
    ['machine/cutover-convergence-receipt.template.json', 'cutover-convergence-receipt.schema.json'],
  ]) {
    try {
      const instance = JSON.parse(await readFile(resolve(root, template), 'utf8'));
      errors.push(...validateSchemaInstance(graph, schema, instance).map((error) => `${template} against schemas/${schema}: ${error}`));
    } catch (error) {
      errors.push(`${template} against schemas/${schema}: ${error.message}`);
    }
  }
  return errors;
}

export const REQUIRED_COMPONENTS = Object.freeze([
  'README.md',
  'AGENTS_READ_FIRST.md',
  'package.json',
  'docs/ARCHITECTURE.md',
  'docs/CONSTITUTIONAL_SUCCESSOR.md',
  'docs/TRUTH_AND_THREAT_MODEL.md',
  'docs/INSTALL_MACOS_M4.md',
  'docs/OPERATIONS_AND_RECOVERY.md',
  'docs/AEN_AND_CHAIN_INTEGRATION.md',
  'docs/RESEARCH_SOURCES.md',
  'docs/AUTHORITY_MATRIX.md',
  'docs/GAP_ANALYSIS.md',
  'docs/RESOURCE_BUDGET.md',
  'config/policy.v1.json',
  'config/host-binding.template.json',
  'machine/enforcement-admission-proof.template.json',
  'machine/final-activation-record.template.json',
  'machine/final-activation-validation-receipt.template.json',
  'machine/cutover-preparation.template.json',
  'machine/cutover-convergence-receipt.template.json',
  'machine/work-package.template.json',
  'docker/Dockerfile',
  'docker/compose.yaml',
  'docker/verifier.mjs',
  'launchd/com.agng.sector14.coordinator.plist.template',
  'launchd/com.agng.sector14.watchdog.plist.template',
  'migrations/004_sector14_hardware_attestation.sql',
  'prompts/SECTOR14_IDENTICAL_OWNER_STEERING_PROMPT.md',
  'prompts/SECTOR14_UNIVERSAL_SESSION_ADOPTION_PROMPT.md',
  'scripts/generate-manifest.mjs',
  'scripts/package-lib.mjs',
  'scripts/render-launchd.mjs',
  'scripts/verify-package.mjs',
  'swift/Package.swift',
  'swift/Sources/Sector14Attestor/main.swift',
  'workflows/ACTIVATION.md',
  'workflows/HOURLY_ATTESTATION.md',
  'docs/ADAPTER_CONTRACT.md',
  'machine/runtime-config.template.json',
  'schemas/hardware-attestation-envelope.schema.json',
  'schemas/evidence-manifest.schema.json',
  'schemas/precheck-request.schema.json',
  'schemas/precheck-receipt.schema.json',
  'schemas/postcheck-receipt.schema.json',
  'schemas/attestation-state.schema.json',
  'schemas/gap-receipt.schema.json',
  'schemas/aggregate-gap-receipt.schema.json',
  'schemas/stale-slot-directive-gap-closure.schema.json',
  'schemas/stale-slot-directive-gap-closure-admission-receipt.schema.json',
  'schemas/boot-transition.schema.json',
  'schemas/boot-transition-reanchor-bundle.schema.json',
  'schemas/boot-transition-reanchor-admission-receipt.schema.json',
  'schemas/commit-timing-receipt.schema.json',
  'schemas/durable-slot-directive-admission-receipt.schema.json',
  'schemas/public-commitment.schema.json',
  'schemas/aggregate-public-commitment.schema.json',
  'schemas/aggregate-chain-finality-receipt.schema.json',
  'schemas/runtime-config.schema.json',
  'schemas/final-activation-record.schema.json',
  'schemas/authorization-revocation-directive.schema.json',
  'schemas/authorization-status-receipt.schema.json',
  'schemas/slot-admission-clock-receipt.schema.json',
  'schemas/slot-execution-binding-receipt.schema.json',
  'schemas/finality-timing-receipt.schema.json',
  'schemas/runtime-health-observation.schema.json',
  'schemas/current-live-state-snapshot-receipt.schema.json',
  'schemas/current-live-decision.schema.json',
  'schemas/current-live-decision-admission-receipt.schema.json',
  'schemas/final-activation-validation-receipt.schema.json',
  'schemas/final-activation-registration-receipt.schema.json',
  'schemas/cutover-preparation.schema.json',
  'schemas/cutover-convergence-receipt.schema.json',
  'src/host-binding.mjs',
  'src/adapter-source-policy.mjs',
  'src/boot-reanchor.mjs',
  'src/canonical.mjs',
  'src/commit-timing.mjs',
  'src/constants.mjs',
  'src/crypto.mjs',
  'src/errors.mjs',
  'src/enforcement-admission.mjs',
  'src/final-activation.mjs',
  'src/liveness-receipts.mjs',
  'src/gap.mjs',
  'src/cutover.mjs',
  'src/slot-source.mjs',
  'src/stale-slot-closure.mjs',
  'src/cli.mjs',
  'src/coordinator.mjs',
  'src/index.mjs',
  'src/mock-signer.mjs',
  'src/policy.mjs',
  'src/precheck.mjs',
  'src/public-commitment.mjs',
  'src/runtime-config.mjs',
  'src/sqlite-guards.mjs',
  'src/state-machine.mjs',
  'src/validation.mjs',
  'src/watchdog.mjs',
  'tests/advanced-contract.test.mjs',
  'tests/boot-reanchor.test.mjs',
  'tests/contract.test.mjs',
  'tests/cutover-schema.test.mjs',
  'tests/cutover.test.mjs',
  'tests/gap-continuity.test.mjs',
  'tests/fixtures/sector12_5-chain-finality-receipt.json',
  'tests/helpers.mjs',
  'tests/liveness-contract.test.mjs',
  'tests/migration.test.mjs',
  'tests/native-runtime.test.mjs',
  'tests/release-verifier.test.mjs',
]);

export async function listPackageFiles(root, { includeManifest = false } = {}) {
  const base = resolve(root);
  const files = [];
  async function walk(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const absolute = resolve(directory, entry.name);
      const stat = await lstat(absolute);
      if (stat.isSymbolicLink()) throw new Error(`Symbolic links are forbidden: ${relative(base, absolute)}`);
      if (entry.isDirectory()) await walk(absolute);
      else if (entry.isFile()) {
        const rel = relative(base, absolute).split(sep).join('/');
        if (includeManifest || rel !== 'MANIFEST.sha256') files.push(rel);
      }
    }
  }
  await walk(base);
  return files.sort();
}

export async function sha256File(path) {
  const hash = createHash('sha256');
  hash.update(await readFile(path));
  return hash.digest('hex');
}

export async function buildManifest(root) {
  const lines = [];
  for (const rel of await listPackageFiles(root)) {
    lines.push(`${await sha256File(resolve(root, rel))}  ${rel}`);
  }
  return `${lines.join('\n')}\n`;
}

export async function verifyManifest(root) {
  const manifestPath = resolve(root, 'MANIFEST.sha256');
  let text;
  try { text = await readFile(manifestPath, 'utf8'); }
  catch { return { ok: false, missing: true, errors: ['MANIFEST.sha256 is absent'] }; }
  const actual = await buildManifest(root);
  return actual === text
    ? { ok: true, missing: false, errors: [] }
    : { ok: false, missing: false, errors: ['MANIFEST.sha256 does not match current package bytes'] };
}

export async function missingComponents(root) {
  const present = new Set(await listPackageFiles(root, { includeManifest: true }));
  return REQUIRED_COMPONENTS.filter((item) => !present.has(item));
}

export async function unexpectedComponents(root) {
  const expected = new Set(REQUIRED_COMPONENTS);
  return (await listPackageFiles(root)).filter((item) => !expected.has(item));
}

const DOCUMENTATION_CONTRACT_TOKENS = Object.freeze({
  'AGENTS_READ_FIRST.md': Object.freeze([
    'PRAGMA foreign_keys=ON',
    'PRAGMA recursive_triggers=ON',
    'ON CONFLICT ... DO UPDATE',
    'no transaction or savepoint',
    'PRAGMA journal_mode=WAL',
    'PRAGMA synchronous=FULL',
    'PRAGMA busy_timeout=5000',
    "journalMode:'wal'",
    "synchronous:'FULL'",
    'synchronousValue:2',
    'busyTimeoutMs:5000',
    'verifiedEveryTransaction:true',
    'SQLITE_CONNECTION_BOOTSTRAP_GUARD_FAILED',
    'DURABLE_SLOT_DIRECTIVE_ADMITTED_CURRENT',
    'bindPendingDirectiveForExecution({directiveDigest})',
    'SLOT_EXECUTION_BINDING_AUTHENTICATED_CURRENT',
    'SLOT_START/DURABLE_SLOT_DIRECTIVE',
    'ADOPTED_ANCHOR_BOOTSTRAP',
    'SECTOR14_VALIDATED_FINALITY',
    'slot_directive_admission_receipt_digest',
    'slot_execution_binding_receipt_digest',
    'slot_execution_provenance_evidence_digest',
    'slot_start_authorization_status_receipt',
    'ADMITTED_GREEN_TRIAD_BLOCKED',
    'STALE_EXECUTION_BINDING_RED_GAP_DURABLY_CLOSED',
    'SECTOR14_STALE_CLOSURE_REQUIRES_ADAPTER_OWNED_ATOMIC_PRIMITIVE',
    'SECTOR14_BOOT_REANCHOR_REQUIRES_ADAPTER_OWNED_ATOMIC_PRIMITIVE',
    'ROOT_GAP',
  ]),
  'docs/ADAPTER_CONTRACT.md': Object.freeze([
    'finalActivationAuthority',
    'FINAL_ACTIVATION_VALIDATION_READ_ONLY',
    'loadCompleteValidationEvidence({ recordDigest, observation })',
    'finalActivationRegistrationAuthority',
    'FINAL_ACTIVATION_REGISTRATION_ATOMIC',
    'registerValidatedFinalActivation({ record, validationReceipt })',
    'registration_authorization_status_receipt',
    'registration_authorization_state_events',
    'registration_authorization_ledger_event',
    'registration_authorization_ledger_predecessor',
    'registration_predecessor_binding',
    'currentLiveEvidenceReader',
    'CURRENT_LIVE_HISTORICAL_READ_ONLY',
    'loadCurrentLiveHistoricalEvidence()',
    'currentStateReader',
    'CURRENT_LIVE_READ_ONLY',
    'readAtomicCurrentLiveEvidence({ observation })',
    'currentLiveDecisionStore',
    'CURRENT_LIVE_DECISION_ATOMIC',
    'commitCurrentLiveDecision({ decision })',
    'CURRENT_LIVE_DECISION_DURABLY_ADMITTED',
    'NON_AUTHORIZING_HEALTH_FAILURE',
    'AUTHORIZATIONS_INACTIVE',
    'CURRENT_LIVE_DECISION_CONFLICT',
    'CURRENT_LIVE_SNAPSHOT_CAS_CONFLICT',
    'sector14_registration_clock_boot_session_id',
    'sector14_registration_clock_continuous_ns',
    'sector14_registration_clock_utc',
    'BEGIN_IMMEDIATE',
    'PRAGMA foreign_keys=ON',
    'PRAGMA recursive_triggers=ON',
    'INSERT OR REPLACE',
    'ON CONFLICT ... DO UPDATE',
    'no transaction or savepoint',
    'PRAGMA journal_mode=WAL',
    'PRAGMA synchronous=FULL',
    'PRAGMA busy_timeout=5000',
    "journalMode: 'wal'",
    "synchronous: 'FULL'",
    'synchronousValue: 2',
    'busyTimeoutMs: 5000',
    'verifiedEveryTransaction: true',
    'SQLITE_CONNECTION_BOOTSTRAP_GUARD_FAILED',
    'slotDirectiveDigest',
    'atomicSlotDirectiveCas',
    'advancesSlotDirectiveAtomically',
    'loadCurrentSlotDirective()',
    'AGNG-SECTOR14-DURABLE-SLOT-DIRECTIVE-ADMISSION/1.0',
    'DURABLE_SLOT_DIRECTIVE_ADMITTED_CURRENT',
    'bindPendingDirectiveForExecution({directiveDigest})',
    '{ receipt, provenance_evidence }',
    'AGNG-SECTOR14-SLOT-EXECUTION-BINDING/1.0',
    'SLOT_EXECUTION_BINDING_AUTHENTICATED_CURRENT',
    'canonicalFinalitySelectionByG0LedgerOrder',
    'anchorFallbackPermanentlyForbiddenAfterSector14Finality',
    'failsClosedOnMalformedNewerFinality',
    'signsExecutionReceiptWhileSnapshotHeld',
    'SLOT_START',
    'DURABLE_SLOT_DIRECTIVE',
    'ADOPTED_ANCHOR_BOOTSTRAP',
    'SECTOR14_VALIDATED_FINALITY',
    'finality_ancestry_validation_admission_digest',
    'aggregate_commitment_digest',
    'finalized_aggregate_digest',
    'finality_projection_digest',
    'sector12_5_full_finality_receipt_digest',
    'signed_validation_wrapper_digest',
    'finality_validation_admission_digest',
    'slot_directive_admission_receipt_digest',
    'slot_execution_binding_receipt_digest',
    'slot_execution_provenance_evidence_digest',
    'slot_start_authorization_status_receipt',
    'slot_start_latest_authorization_state_events',
    'ADMITTED_GREEN_TRIAD_BLOCKED',
    'LATEST_GREEN_AGGREGATE_FINALITY_PENDING',
    'runtime_health_observation',
    'closeStaleSlotDirectiveGapAtomic',
    'SECTOR14_STALE_CLOSURE_REQUIRES_ADAPTER_OWNED_ATOMIC_PRIMITIVE',
    'SECTOR14_BOOT_REANCHOR_REQUIRES_ADAPTER_OWNED_ATOMIC_PRIMITIVE',
    'atomicBootTransitionReanchor',
    'reanchorAfterBootTransition(...)',
    'final_activation_record_digest',
    'final_activation_registration_receipt_digest',
  ]),
  'workflows/ACTIVATION.md': Object.freeze([
    'validate-final-activation',
    'register-final-activation',
    'ATOMIC_G0_REGISTRATION_COMMITTED',
    'FINAL_ACTIVATION_REGISTERED',
    'current-live',
    'CURRENT_LIVE_GREEN',
    'CURRENT_LIVE_RED',
    'currentLiveDecisionStore',
    'CURRENT_LIVE_DECISION_DURABLY_ADMITTED',
    'NON_AUTHORIZING_HEALTH_FAILURE',
    'CURRENT_LIVE_DECISION_CONFLICT',
    'CURRENT_LIVE_SNAPSHOT_CAS_CONFLICT',
    'PRAGMA foreign_keys=ON',
    'PRAGMA recursive_triggers=ON',
    'INSERT OR REPLACE',
    'ON CONFLICT ... DO UPDATE',
    'no transaction or savepoint',
    'PRAGMA journal_mode=WAL',
    'PRAGMA synchronous=FULL',
    'PRAGMA busy_timeout=5000',
    "journalMode:'wal'",
    "synchronous:'FULL'",
    'synchronousValue:2',
    'busyTimeoutMs:5000',
    'verifiedEveryTransaction:true',
    'SQLITE_CONNECTION_BOOTSTRAP_GUARD_FAILED',
    'DURABLE_SLOT_DIRECTIVE_ADMITTED_CURRENT',
    'bindPendingDirectiveForExecution({directiveDigest})',
    'SLOT_EXECUTION_BINDING_AUTHENTICATED_CURRENT',
    'ADOPTED_ANCHOR_BOOTSTRAP',
    'SECTOR14_VALIDATED_FINALITY',
    'slot_directive_admission_receipt_digest',
    'slot_execution_binding_receipt_digest',
    'slot_execution_provenance_evidence_digest',
    'slot_start_authorization_status_receipt',
    'STALE_EXECUTION_BINDING_RED_GAP_DURABLY_CLOSED',
    'ROOT_GAP',
  ]),
  'workflows/HOURLY_ATTESTATION.md': Object.freeze([
    'commitSlotAdmissions',
    'slotDirectiveDigest',
    'require_pending_slot_directive_cas',
    'PRAGMA foreign_keys=ON',
    'PRAGMA recursive_triggers=ON',
    'ON CONFLICT ... DO UPDATE',
    'no transaction/savepoint',
    'PRAGMA journal_mode=WAL',
    'PRAGMA synchronous=FULL',
    'PRAGMA busy_timeout=5000',
    "journalMode:'wal'",
    "synchronous:'FULL'",
    'synchronousValue:2',
    'busyTimeoutMs:5000',
    'verifiedEveryTransaction:true',
    'SQLITE_CONNECTION_BOOTSTRAP_GUARD_FAILED',
    'loadCurrentSlotDirective()',
    'AGNG-SECTOR14-DURABLE-SLOT-DIRECTIVE-ADMISSION/1.0',
    'DURABLE_SLOT_DIRECTIVE_ADMITTED_CURRENT',
    'bindPendingDirectiveForExecution({directiveDigest})',
    'AGNG-SECTOR14-SLOT-EXECUTION-BINDING/1.0',
    'SLOT_EXECUTION_BINDING_AUTHENTICATED_CURRENT',
    'SLOT_START/DURABLE_SLOT_DIRECTIVE',
    'ADOPTED_ANCHOR_BOOTSTRAP',
    'SECTOR14_VALIDATED_FINALITY',
    'finality_ancestry_validation_admission_digest',
    'slot_directive_admission_receipt_digest',
    'slot_execution_binding_receipt_digest',
    'slot_execution_provenance_evidence_digest',
    'ADMITTED_GREEN_TRIAD_BLOCKED',
    'LATEST_GREEN_AGGREGATE_FINALITY_PENDING',
    'STALE_EXECUTION_BINDING_RED_GAP_DURABLY_CLOSED',
  ]),
  'prompts/SECTOR14_IDENTICAL_OWNER_STEERING_PROMPT.md': Object.freeze([
    'finalActivationRegistrationAuthority',
    'currentLiveEvidenceReader',
    'currentStateReader',
    'register-final-activation',
    'current-live',
    'currentLiveDecisionStore',
    'CURRENT_LIVE_DECISION_ATOMIC',
    'commitCurrentLiveDecision({ decision })',
    'CURRENT_LIVE_DECISION_DURABLY_ADMITTED',
    'NON_AUTHORIZING_HEALTH_FAILURE',
    'CURRENT_LIVE_DECISION_CONFLICT',
    'CURRENT_LIVE_SNAPSHOT_CAS_CONFLICT',
    'sector14_registration_clock_boot_session_id',
    'sector14_registration_clock_continuous_ns',
    'sector14_registration_clock_utc',
    'PRAGMA foreign_keys=ON',
    'PRAGMA recursive_triggers=ON',
    'INSERT OR REPLACE',
    'ON CONFLICT ... DO UPDATE',
    'no transaction or savepoint',
    'PRAGMA journal_mode=WAL',
    'PRAGMA synchronous=FULL',
    'PRAGMA busy_timeout=5000',
    "journalMode:'wal'",
    "synchronous:'FULL'",
    'synchronousValue:2',
    'busyTimeoutMs:5000',
    'verifiedEveryTransaction:true',
    'SQLITE_CONNECTION_BOOTSTRAP_GUARD_FAILED',
    'loadCurrentSlotDirective()',
    'AGNG-SECTOR14-DURABLE-SLOT-DIRECTIVE-ADMISSION/1.0',
    'DURABLE_SLOT_DIRECTIVE_ADMITTED_CURRENT',
    'bindPendingDirectiveForExecution({directiveDigest})',
    '{ receipt, provenance_evidence }',
    'AGNG-SECTOR14-SLOT-EXECUTION-BINDING/1.0',
    'SLOT_EXECUTION_BINDING_AUTHENTICATED_CURRENT',
    'SLOT_START/DURABLE_SLOT_DIRECTIVE',
    'canonicalFinalitySelectionByG0LedgerOrder',
    'anchorFallbackPermanentlyForbiddenAfterSector14Finality',
    'failsClosedOnMalformedNewerFinality',
    'signsExecutionReceiptWhileSnapshotHeld',
    'ADOPTED_ANCHOR_BOOTSTRAP',
    'SECTOR14_VALIDATED_FINALITY',
    'finality_ancestry_validation_admission_digest',
    'slot_directive_admission_receipt_digest',
    'slot_execution_binding_receipt_digest',
    'slot_execution_provenance_evidence_digest',
    'slot_start_authorization_status_receipt',
    'ADMITTED_GREEN_TRIAD_BLOCKED',
    'LATEST_GREEN_AGGREGATE_FINALITY_PENDING',
    'ROOT_GAP',
  ]),
  'prompts/SECTOR14_UNIVERSAL_SESSION_ADOPTION_PROMPT.md': Object.freeze([
    'HOST_ASSISTED_HARDWARE_BACKED_ATTESTATION_NOT_CONFIDENTIAL_TEE',
    'FINAL_ACTIVATION_REGISTERED',
    'CURRENT_LIVE_GREEN',
    'CURRENT_LIVE_RED',
    'currentLiveDecisionStore',
    'CURRENT_LIVE_DECISION_DURABLY_ADMITTED',
    'PRAGMA foreign_keys=ON',
    'PRAGMA recursive_triggers=ON',
    'ON CONFLICT ... DO UPDATE',
    'no transaction/savepoint',
    'PRAGMA journal_mode=WAL',
    'PRAGMA synchronous=FULL',
    'PRAGMA busy_timeout=5000',
    "journalMode:'wal'",
    "synchronous:'FULL'",
    'synchronousValue:2',
    'busyTimeoutMs:5000',
    'verifiedEveryTransaction:true',
    'SQLITE_CONNECTION_BOOTSTRAP_GUARD_FAILED',
    'DURABLE_SLOT_DIRECTIVE_ADMITTED_CURRENT',
    'bindPendingDirectiveForExecution({directiveDigest})',
    'SLOT_EXECUTION_BINDING_AUTHENTICATED_CURRENT',
    'SLOT_START/DURABLE_SLOT_DIRECTIVE',
    'ADOPTED_ANCHOR_BOOTSTRAP',
    'SECTOR14_VALIDATED_FINALITY',
    'slot_directive_admission_receipt_digest',
    'slot_execution_binding_receipt_digest',
    'slot_execution_provenance_evidence_digest',
    'slot_start_authorization_status_receipt',
    'ADMITTED_GREEN_TRIAD_BLOCKED',
    'ROOT_GAP',
  ]),
});

export async function validateDocumentationContracts(root) {
  const errors = [];
  for (const [relativePath, tokens] of Object.entries(DOCUMENTATION_CONTRACT_TOKENS)) {
    let contents;
    try { contents = await readFile(resolve(root, relativePath), 'utf8'); }
    catch (error) {
      errors.push(`${relativePath}: cannot read documentation contract: ${error.message}`);
      continue;
    }
    for (const token of tokens) {
      if (!contents.includes(token)) errors.push(`${relativePath}: missing frozen contract token ${token}`);
    }
  }
  return errors;
}

export async function validateJsonFiles(root) {
  const errors = [];
  for (const rel of (await listPackageFiles(root)).filter((item) => item.endsWith('.json'))) {
    try { JSON.parse(await readFile(resolve(root, rel), 'utf8')); }
    catch (error) { errors.push(`${rel}: ${error.message}`); }
  }
  return errors;
}

export async function validatePolicyAndRuntimeContracts(root) {
  const errors = [];
  try {
    const policy = JSON.parse(await readFile(resolve(root, 'config/policy.v1.json'), 'utf8'));
    validateSector14Policy(policy, { expectedStatus: 'CONSTITUTIONAL_POLICY_CANDIDATE_NOT_ACTIVE' });
    const projection = policy.public_projection ?? {};
    for (const [key, expected] of [
      ['per_root_allowlisted_fields', PER_ROOT_PUBLIC_ALLOWLIST],
      ['aggregate_allowlisted_fields', AGGREGATE_PUBLIC_ALLOWLIST],
    ]) {
      const actual = projection[key];
      if (!Array.isArray(actual) || actual.length !== expected.length || actual.some((field, index) => field !== expected[index])) {
        errors.push(`config/policy.v1.json public_projection.${key} differs from executable allowlist`);
      }
    }
    if (projection.maximum_canonical_bytes !== 8192) errors.push('public projection maximum must be exactly 8192 bytes');
    if (policy.schedule?.interval_seconds !== 3600 || policy.schedule?.allowed_early_seconds !== 30 || policy.schedule?.allowed_lateness_seconds !== 120) {
      errors.push('adopted schedule must be exactly 3600s interval, 30s early, 120s late');
    }
    if (policy.root_record_quorum?.max_loop_age_seconds !== 300) {
      errors.push('root_record_quorum.max_loop_age_seconds must be exactly 300');
    }
  } catch (error) {
    errors.push(`cannot validate policy contract: ${error.message}`);
  }
  try {
    validateRuntimeConfig(JSON.parse(await readFile(resolve(root, 'machine/runtime-config.template.json'), 'utf8')), { allowTemplate: true });
  } catch (error) {
    errors.push(`runtime template contract: ${error.message}`);
  }
  try {
    validateFinalActivationRecord(JSON.parse(await readFile(resolve(root, 'machine/final-activation-record.template.json'), 'utf8')), { allowTemplate: true });
  } catch (error) {
    errors.push(`final activation template contract: ${error.message}`);
  }
  try {
    validateCutoverPreparation(
      JSON.parse(await readFile(resolve(root, 'machine/cutover-preparation.template.json'), 'utf8')),
      {},
      { allowTemplate: true },
    );
  } catch (error) {
    errors.push(`cutover preparation template contract: ${error.message}`);
  }
  try {
    validateCutoverConvergenceReceipt(
      JSON.parse(await readFile(resolve(root, 'machine/cutover-convergence-receipt.template.json'), 'utf8')),
      {},
      { allowTemplate: true },
    );
  } catch (error) {
    errors.push(`cutover convergence template contract: ${error.message}`);
  }
  return errors;
}
