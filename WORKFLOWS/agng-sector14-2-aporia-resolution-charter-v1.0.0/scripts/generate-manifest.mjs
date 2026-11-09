#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

async function walk(directory) {
  const output = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const absolute = resolve(directory, entry.name);
    if (entry.isDirectory()) output.push(...await walk(absolute));
    else {
      const path = relative(root, absolute).replaceAll('\\', '/');
      if (path !== 'MANIFEST.sha256') output.push(path);
    }
  }
  return output.sort();
}

function digest(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

const lines = [];
for (const path of await walk(root)) {
  lines.push(`${digest(await readFile(resolve(root, path)))}  ${path}`);
}
await writeFile(resolve(root, 'MANIFEST.sha256'), `${lines.join('\n')}\n`, { flag: 'w', mode: 0o644 });
process.stdout.write(JSON.stringify({
  schema: 'agng.sector14.2.manifest-generation.v1',
  status: 'MANIFEST_GENERATED',
  entries: lines.length
}) + '\n');
