#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { resolve, relative } from 'node:path';

const root = resolve(new URL('..', import.meta.url).pathname);
const manifestPath = resolve(root, 'MANIFEST.sha256.json');
function sha(bytes) { return createHash('sha256').update(bytes).digest('hex'); }
function walk(directory) {
  const output = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const absolute = resolve(directory, entry.name);
    if (absolute === manifestPath) continue;
    if (entry.isDirectory()) output.push(...walk(absolute));
    else if (entry.isFile()) output.push(absolute);
  }
  return output;
}
const files = walk(root).sort().map((absolute) => ({
  path: relative(root, absolute),
  bytes: statSync(absolute).size,
  sha256: sha(readFileSync(absolute))
}));
const manifest = {
  schema: 'agng.package-manifest.sha256.v1',
  protocol: 'AGNG-SECTOR10.10-24GB-UNIFIED-MEMORY-RECALIBRATION/1.0.0',
  excludes: ['MANIFEST.sha256.json'],
  entry_count: files.length,
  entries: files
};
writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
process.stdout.write(`${manifest.entry_count} entries\n`);
