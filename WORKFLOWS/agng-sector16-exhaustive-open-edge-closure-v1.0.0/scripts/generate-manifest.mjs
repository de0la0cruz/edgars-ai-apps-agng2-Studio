#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

async function walk(directory) {
  const paths = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const absolute = resolve(directory, entry.name);
    if (entry.isDirectory()) paths.push(...await walk(absolute));
    else {
      const path = relative(root, absolute).replaceAll('\\', '/');
      if (path !== 'MANIFEST.sha256') paths.push(path);
    }
  }
  return paths.sort();
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const lines = [];
for (const path of await walk(root)) {
  lines.push(`${sha256(await readFile(resolve(root, path)))}  ${path}`);
}
await writeFile(resolve(root, 'MANIFEST.sha256'), `${lines.join('\n')}\n`, { mode: 0o644 });
process.stdout.write(`${JSON.stringify({
  schema: 'agng.sector16.manifest-generation.v1',
  status: 'MANIFEST_GENERATED',
  entries: lines.length
})}\n`);

