#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fail, parseJsonFile, shaFile, writeCreateOnceJson } from "./common.mjs";

const argument = (name) => { const index = process.argv.indexOf(name); return index >= 0 ? process.argv[index + 1] : undefined; };
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const output = argument("--output");
if (!output) fail("usage: --output <new-run-directory>", "POST_DEPLOYMENT_BOOTSTRAP_FAIL");
const manifestPath = path.join(root, "PACKAGE_MANIFEST.v3.json");
if (!fs.statSync(manifestPath, { throwIfNoEntry: false })?.isFile()) fail("package manifest missing", "POST_DEPLOYMENT_BOOTSTRAP_FAIL");
const manifest = parseJsonFile(manifestPath);
if (manifest.documentClass !== "FORK_A_POST_DEPLOYMENT_SOFTWARE_CUSTODY_ASSURANCE_PACKAGE_MANIFEST" || manifest.packageStatus !== "DIRECT_OWNER_AUTHORIZED_DORMANT_UNTIL_EXACT_DEPLOYMENT_GREEN") fail("package manifest class/status mismatch", "POST_DEPLOYMENT_BOOTSTRAP_FAIL");
const state = {
  schemaVersion: "3.0.0",
  documentClass: "FORK_A_POST_DEPLOYMENT_SOFTWARE_CUSTODY_ASSURANCE_RUN_STATE",
  status: "DORMANT_AWAITING_EXACT_POST_DEPLOYMENT_TRIGGER",
  packageManifestSha256: shaFile(manifestPath),
  selectedImmediateMode: "ADDRESS_PRESERVING_ENCRYPTED_KEYRINGS_WITH_POLICY_QUORUM",
  optionalTrueMultisigSelected: false,
  currentWave: 0,
  requiredTrigger: {
    focusedCustodyStatus: "OWNER_ACCEPTED_SOFTWARE_ONLY_PRODUCTION_CUSTODY_GREEN",
    publicDeploymentStatus: "FORK_A_PUBLIC_DEPLOYMENT_GREEN_SOFTWARE_ONLY_CUSTODY",
    v2ArchiveSha256: "6b532b61e60e9eb79b79412f24666e215480ffc22d5d87e0525ee554e9d83ade",
    v2ManifestSha256: "e6239562fc576701db023c729332f0eca8472e47109c0c7982ad979c2c356709"
  },
  effectCount: 0,
  signingEnabledByBootstrap: false,
  transactionCreatedByBootstrap: false,
  broadcastByBootstrap: false,
  hardwareWaitStateCount: 0
};
const written = writeCreateOnceJson(path.resolve(output), "FORK_A_POST_DEPLOYMENT_SOFTWARE_CUSTODY_ASSURANCE_RUN_STATE.v3.json", state);
process.stdout.write(`${JSON.stringify({ status: state.status, ...written }, null, 2)}\n`);
