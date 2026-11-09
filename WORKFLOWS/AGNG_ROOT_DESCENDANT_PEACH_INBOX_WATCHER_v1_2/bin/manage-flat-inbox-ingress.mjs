#!/usr/bin/env node

import path from "node:path";
import { parseJsonFile, validateConfig } from "./common.mjs";
import { bridgeFlatInboxOnce, establishFlatInboxBaseline } from "./flat-inbox-ingress.mjs";

const argument = (name) => { const index = process.argv.indexOf(name); return index >= 0 ? process.argv[index + 1] : undefined; };
const configFile = argument("--config"); const baseline = process.argv.includes("--baseline"); const bridge = process.argv.includes("--bridge-once");
if (!configFile || baseline === bridge) { process.stderr.write("usage: manage-flat-inbox-ingress.mjs --config <endpoint-config.json> (--baseline|--bridge-once)\n"); process.exit(2); }
try { const absolute = path.resolve(configFile); const config = validateConfig(parseJsonFile(absolute), absolute); const result = baseline ? establishFlatInboxBaseline(config) : bridgeFlatInboxOnce(config); process.stdout.write(`${JSON.stringify(result, null, 2)}\n`); }
catch (error) { process.stderr.write(`${error.stack || error.message}\n`); process.exit(1); }
