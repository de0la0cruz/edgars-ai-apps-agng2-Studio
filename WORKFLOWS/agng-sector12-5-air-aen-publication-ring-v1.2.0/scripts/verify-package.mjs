#!/usr/bin/env node
import { verifyPackage } from './package-lib.mjs';

try {
  process.stdout.write(`${JSON.stringify(await verifyPackage(), null, 2)}\n`);
} catch (error) {
  process.stderr.write(`${error.stack ?? error.message}\n`);
  process.exitCode = 1;
}

