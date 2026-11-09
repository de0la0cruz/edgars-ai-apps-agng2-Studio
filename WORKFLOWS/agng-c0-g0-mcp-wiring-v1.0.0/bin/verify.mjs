#!/usr/bin/env node
import { formatReport, verifyWiring } from "../src/verify.mjs";

try {
  process.stdout.write(`${formatReport(verifyWiring())}\n`);
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
}
