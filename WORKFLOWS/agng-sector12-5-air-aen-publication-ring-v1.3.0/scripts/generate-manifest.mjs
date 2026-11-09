#!/usr/bin/env node
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { manifestLines, packageRoot } from './package-lib.mjs';

const lines = await manifestLines();
await writeFile(join(packageRoot, 'MANIFEST.sha256'), `${lines.join('\n')}\n`, { flag: 'wx' });
process.stdout.write(`MANIFEST_CREATED ${lines.length}\n`);

