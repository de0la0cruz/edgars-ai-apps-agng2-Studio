#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, lstatSync, realpathSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve, relative, extname, basename, sep } from 'node:path';

const PACKAGE_ROOT = resolve(new URL('..', import.meta.url).pathname);
const POLICY = JSON.parse(readFileSync(resolve(PACKAGE_ROOT, 'config/reference-classification.v1.json'), 'utf8'));
const INVENTORY = JSON.parse(readFileSync(resolve(PACKAGE_ROOT, 'config/sector-inventory.v1.json'), 'utf8'));
const TEXT_EXTENSIONS = new Set(['.md', '.txt', '.json', '.jsonl', '.yaml', '.yml', '.toml', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.py', '.sh', '.zsh', '.swift', '.go', '.rs', '.java', '.scala', '.sql', '.cypher', '.graphql', '.nix', '.tf', '.hcl', '.plist', '.xml', '.env', '.conf', '.cfg', '.ini', '.properties']);
const TEXT_BASENAMES = new Set(['AGENTS.md', 'Dockerfile', 'Makefile', 'Procfile', 'Justfile']);
const EXCLUDED = new Set(POLICY.default_excluded_trees.map((item) => item.toLowerCase()));

function sha(value) { return createHash('sha256').update(value).digest('hex'); }

function parseArgs(argv) {
  const args = { root: null, scope: null, outDir: null };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--root') args.root = argv[++i];
    else if (argv[i] === '--scope') args.scope = argv[++i];
    else if (argv[i] === '--out-dir') args.outDir = argv[++i];
    else throw new Error(`Unknown argument: ${argv[i]}`);
  }
  if (!args.root || !args.scope) throw new Error('Usage: scan-memory-assumptions.mjs --root <project> --scope <21-sector-scope.json> [--out-dir <new-dir>]');
  return args;
}

function excludedPath(pathParts) {
  return pathParts.some((part) => EXCLUDED.has(part.toLowerCase()));
}

function walk(target, root) {
  const info = lstatSync(target, { throwIfNoEntry: false });
  if (!info) throw new Error(`Scope path does not exist: ${target}`);
  if (info.isSymbolicLink()) throw new Error(`Symbolic-link scope is forbidden: ${target}`);
  if (info.isFile()) return [target];
  const files = [];
  for (const entry of readdirSync(target, { withFileTypes: true })) {
    const absolute = resolve(target, entry.name);
    const parts = relative(root, absolute).split(sep);
    if (entry.isDirectory() && excludedPath(parts)) continue;
    if (entry.isDirectory()) files.push(...walk(absolute, root));
    else if (entry.isFile() && (TEXT_EXTENSIONS.has(extname(entry.name).toLowerCase()) || TEXT_BASENAMES.has(entry.name))) files.push(absolute);
  }
  return files;
}

function classify(path, line) {
  const normalized = path.toLowerCase();
  const value = line.toLowerCase();
  if (/\b(receipt|checksums?|sha256sums?|manifest)\b/.test(normalized) || /(^|\/)archive(s)?\//.test(normalized)) return ['HISTORICAL_PACKAGE_OR_RECEIPT', 'Path is an archival/receipt surface; preserve bytes unless an adopted successor explicitly says otherwise.'];
  if (/\b(test|tests|fixture|fixtures)\b/.test(normalized)) return ['TEST_FIXTURE', 'Test or fixture reference; change only in the successor test tree.'];
  if (/\b(example|examples|sample|samples)\b/.test(normalized)) return ['EXAMPLE_NONLIVE', 'Non-live example reference.'];
  if (POLICY.active_hard_binding_indicators.some((token) => value.includes(token.toLowerCase()))) return ['ACTIVE_HARD_BINDING', 'Line contains an executable host/resource binding indicator.'];
  if (POLICY.resource_parameter_indicators.some((token) => value.includes(token.toLowerCase())) && /\.(json|ya?ml|toml|conf|plist|js|mjs|cjs|ts|py|sh|zsh)$/.test(normalized)) return ['ACTIVE_RESOURCE_PROFILE', 'Executable configuration or code contains a resource parameter.'];
  if (/\b(prompts?|workflows?|agents\.md|readme|docs?)\b/.test(normalized)) return ['ACTIVE_OPERATING_GUIDANCE', 'Operating or documentation surface requires reviewed successor precedence.'];
  return ['UNKNOWN_REQUIRES_ADJUDICATION', 'Context is insufficient for automatic classification.'];
}

function scanFile(absolute, root, seat) {
  const bytes = readFileSync(absolute);
  if (bytes.includes(0)) return null;
  const text = bytes.toString('utf8');
  const rel = relative(root, absolute);
  const hits = [];
  const lines = text.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    for (const literal of POLICY.memory_literals) {
      let from = 0;
      while (true) {
        const column = line.toLowerCase().indexOf(literal.toLowerCase(), from);
        if (column < 0) break;
        const [classification, reason] = classify(rel, line);
        hits.push({ line: index + 1, column: column + 1, literal: line.slice(column, column + literal.length), context_sha256: sha(line), classification, reason });
        from = column + Math.max(1, literal.length);
      }
    }
  }
  const resourceIndicators = POLICY.resource_parameter_indicators.filter((token) => text.toLowerCase().includes(token.toLowerCase()));
  return {
    schema: 'agng.sector10.10.scan-receipt.v1',
    sector_seat: seat,
    relative_path: rel,
    file_sha256: sha(bytes),
    hits,
    resource_indicators: [...new Set(resourceIndicators)].sort(),
    disposition: hits.length ? 'REVIEW_CLASSIFICATION_AND_CREATE_SUCCESSOR_IF_ACTIVE' : (resourceIndicators.length ? 'REVIEW_RESOURCE_PROFILE_WITHOUT_LITERAL_REPLACEMENT' : 'NO_MEMORY_REFERENCE_FOUND')
  };
}

const args = parseArgs(process.argv.slice(2));
const root = realpathSync(resolve(args.root));
const scopeBytes = readFileSync(resolve(args.scope));
const scope = JSON.parse(scopeBytes.toString('utf8'));
const requiredSeats = INVENTORY.sectors.map((sector) => sector.seat_id);
if (!Array.isArray(scope.sectors)) throw new Error('Scope must contain a sectors array.');
const seenSeats = scope.sectors.map((sector) => sector.seat_id);
const exactScope = seenSeats.length === 21 && new Set(seenSeats).size === 21 && requiredSeats.every((seat) => seenSeats.includes(seat));

const receipts = [];
const sectorReceipts = [];
for (const sector of scope.sectors) {
  if (!requiredSeats.includes(sector.seat_id)) throw new Error(`Unknown sector seat: ${sector.seat_id}`);
  if (!Array.isArray(sector.paths)) throw new Error(`Sector ${sector.seat_id} paths must be an array.`);
  const before = receipts.length;
  const uniqueFiles = new Set();
  for (const scopedPath of sector.paths) {
    const target = resolve(root, scopedPath);
    if (!(target === root || target.startsWith(`${root}${sep}`))) throw new Error(`Scope escapes project root: ${scopedPath}`);
    const targetInfo = lstatSync(target, { throwIfNoEntry: false });
    if (targetInfo?.isDirectory() && excludedPath(relative(root, target).split(sep))) throw new Error(`Broad scan of excluded runtime/content directory is forbidden: ${scopedPath}`);
    for (const file of walk(target, root)) uniqueFiles.add(file);
  }
  for (const file of [...uniqueFiles].sort()) {
    const receipt = scanFile(file, root, sector.seat_id);
    if (receipt) receipts.push(receipt);
  }
  const own = receipts.slice(before);
  sectorReceipts.push({
    seat_id: sector.seat_id,
    locators: sector.paths,
    files_scanned: own.length,
    files_with_hits: own.filter((item) => item.hits.length).length,
    hits: own.reduce((sum, item) => sum + item.hits.length, 0),
    locator_status: sector.paths.length ? 'LOCATED' : 'MISSING_LOCATOR'
  });
}

const unknownHits = receipts.flatMap((item) => item.hits).filter((hit) => hit.classification === 'UNKNOWN_REQUIRES_ADJUDICATION').length;
const manifest = {
  schema: 'agng.sector10.10.sector-scan-manifest.v1',
  protocol: 'AGNG-SECTOR10.10-24GB-UNIFIED-MEMORY-RECALIBRATION/1.0.0',
  captured_at: new Date().toISOString(),
  scan_root: root,
  scope_sha256: sha(scopeBytes),
  sectors: requiredSeats,
  files_scanned: receipts.length,
  files_with_hits: receipts.filter((item) => item.hits.length).length,
  hits: receipts.reduce((sum, item) => sum + item.hits.length, 0),
  unknown_hits: unknownHits,
  sector_receipts: sectorReceipts,
  file_receipts: receipts,
  status: !exactScope || sectorReceipts.some((item) => item.locator_status !== 'LOCATED') ? 'BLOCKED_INCOMPLETE_21_SECTOR_SCOPE' : (unknownHits ? 'SCAN_COMPLETE_REVIEW_REQUIRED' : 'SCAN_COMPLETE_ZERO_UNKNOWN')
};

const rendered = `${JSON.stringify(manifest, null, 2)}\n`;
if (args.outDir) {
  const output = resolve(args.outDir);
  mkdirSync(output, { recursive: false });
  writeFileSync(resolve(output, 'sector-scan-manifest.json'), rendered, { encoding: 'utf8', flag: 'wx' });
} else process.stdout.write(rendered);
process.exitCode = manifest.status === 'SCAN_COMPLETE_ZERO_UNKNOWN' ? 0 : 2;
