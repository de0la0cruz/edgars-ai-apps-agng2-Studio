#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isLiveIsolatedProfileProduct } from './live-intake-products.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

async function walk(directory) {
  const paths = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const absolute = resolve(directory, entry.name);
    if (entry.isDirectory()) paths.push(...await walk(absolute));
    else paths.push(relative(root, absolute).replaceAll('\\', '/'));
  }
  return paths.sort();
}

const files = (await walk(root)).filter((path) => path !== 'MANIFEST.sha256' && !isLiveIsolatedProfileProduct(path));
const lines = [];
for (const path of files) {
  const digest = createHash('sha256').update(await readFile(resolve(root, path))).digest('hex');
  lines.push(`${digest}  ${path}`);
}
await writeFile(resolve(root, 'MANIFEST.sha256'), `${lines.join('\n')}\n`, 'utf8');
process.stdout.write(JSON.stringify({
  schema: 'agng.sector13b.manifest-generation.v1',
  status: 'MANIFEST_GENERATED',
  entries: lines.length
}) + '\n');
