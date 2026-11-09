#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { canonicalDigest } from "./canonical.mjs";
import { parseStrictJson } from "./security.mjs";
import { publicationRoute, txRawHashFromBase64, validateBroadcastAttempt, validateChainBinding, validateFinalityReceipt, validatePublicationProposal, validateRootApproval, validateSignedRelease } from "./contract.mjs";

async function json(path, label) {
  return parseStrictJson(await readFile(path, "utf8"), label);
}

function usage() {
  return "usage: agng-sector12-5 <route AIR/ID | validate-binding FILE [--allow-draft] | validate-proposal BINDING PROPOSAL | validate-release BINDING PROPOSAL APPROVAL RELEASE | validate-finality BINDING PROPOSAL APPROVAL RELEASE ATTEMPT FINALITY | txhash-base64 FILE | canonical-sha FILE>";
}

async function main(argv) {
  const [command, ...args] = argv;
  if (command === "route" && args.length === 1) return publicationRoute(args[0]);
  if (command === "validate-binding" && (args.length === 1 || args.length === 2)) {
    const binding = await json(args[0], "chain binding");
    validateChainBinding(binding, { allowDraft: args[1] === "--allow-draft" });
    return { state: "CHAIN_BINDING_VALID", status: binding.status, bindingSha256: canonicalDigest(binding) };
  }
  if (command === "validate-proposal" && args.length === 2) {
    const binding = await json(args[0], "chain binding");
    const proposal = await json(args[1], "publication proposal");
    validatePublicationProposal(proposal, binding);
    return { state: "AIR_PUBLICATION_PROPOSAL_VALID", proposalId: proposal.proposalId, proposalSha256: canonicalDigest(proposal), route: publicationRoute(proposal.originEndpoint) };
  }
  if (command === "validate-release" && args.length === 4) {
    const binding = await json(args[0], "chain binding");
    const proposal = await json(args[1], "publication proposal");
    const approval = await json(args[2], "root approval");
    const release = await json(args[3], "signed release");
    validateSignedRelease(release, approval, proposal, binding);
    return { state: "SIGNED_TX_RELEASE_VALID_FOR_ONE_INITIAL_BROADCAST", releaseId: release.releaseId, txHash: release.txRaw.txHash, destinationEndpoint: release.destinationEndpoint };
  }
  if (command === "validate-finality" && args.length === 6) {
    const binding = await json(args[0], "chain binding");
    const proposal = await json(args[1], "publication proposal");
    const approval = await json(args[2], "root approval");
    const release = await json(args[3], "signed release");
    const attempt = await json(args[4], "broadcast attempt");
    const finality = await json(args[5], "finality receipt");
    validateSignedRelease(release, approval, proposal, binding);
    validateFinalityReceipt(finality, release, attempt, binding);
    return { state: "AEN_COSMOS_EVENT_FINAL", txHash: finality.txHash, height: finality.commit.height, rootEndpoint: finality.closure.rootEndpoint };
  }
  if (command === "txhash-base64" && args.length === 1) return txRawHashFromBase64((await readFile(args[0], "utf8")).trim());
  if (command === "canonical-sha" && args.length === 1) return { sha256: canonicalDigest(await json(args[0], "canonical input")) };
  throw new Error(usage());
}

try { process.stdout.write(`${JSON.stringify(await main(process.argv.slice(2)), null, 2)}\n`); }
catch (error) { process.stderr.write(`${JSON.stringify({ state: "SECTOR12_5_COMMAND_FAILED", error: error.message })}\n`); process.exitCode = 1; }
