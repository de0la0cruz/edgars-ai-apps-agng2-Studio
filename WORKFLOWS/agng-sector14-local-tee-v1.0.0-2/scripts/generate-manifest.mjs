#!/usr/bin/env node
import { writeFile, access } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildManifest } from './package-lib.mjs';

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const target = resolve(packageRoot, 'MANIFEST.sha256');
const replace = process.argv.includes('--replace');
try {
  await access(target);
  if (!replace) throw new Error('MANIFEST.sha256 already exists; use --replace after intentional package changes');
} catch (error) {
  if (error.code !== 'ENOENT' && !replace) throw error;
}
await writeFile(target, await buildManifest(packageRoot), { encoding: 'utf8', mode: 0o644 });
process.stdout.write('MANIFEST_GENERATED\n');

