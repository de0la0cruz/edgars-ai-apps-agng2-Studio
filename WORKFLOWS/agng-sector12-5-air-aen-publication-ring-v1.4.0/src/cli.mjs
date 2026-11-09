#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { evaluateReadGatewayAgreement, validateChainBinding } from './contract.mjs';
import {
  encodeProductTransaction,
  executeLiveHeaderVerifier,
  requireLiveHeaderVerifier,
  simulateProductTransaction,
  validateCommitmentReadbackObservation
} from './native-product-transaction.mjs';

async function jsonFile(path) {
  return JSON.parse(await readFile(path, 'utf8'));
}

function print(value) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

const [command, ...args] = process.argv.slice(2);
try {
  if (command === 'encode' && args.length === 1) {
    const encoded = encodeProductTransaction(await jsonFile(args[0]));
    print({ ...encoded, bytes: undefined, canonicalUtf8: encoded.bytes.toString('utf8') });
  } else if (command === 'simulate' && args.length === 3) {
    const state = await jsonFile(args[0]);
    const tx = await readFile(args[1]);
    print(simulateProductTransaction({ state, transactionBytes: tx, nextHeight: Number(args[2]) }));
  } else if (command === 'validate-binding' && args.length === 1) {
    print({ status: 'VALID_NON_LIVE_BINDING', binding: validateChainBinding(await jsonFile(args[0]), { allowDraft: true }) });
  } else if (command === 'gateway-agreement' && args.length === 2) {
    print(evaluateReadGatewayAgreement(await jsonFile(args[0]), await jsonFile(args[1])));
  } else if (command === 'validate-readback' && args.length === 2) {
    print(validateCommitmentReadbackObservation(await jsonFile(args[0]), await jsonFile(args[1])));
  } else if (command === 'proof-capability' && args.length === 0) {
    print(requireLiveHeaderVerifier());
  } else if (command === 'verify-live-header' && args.length === 1) {
    const { evidence } = await executeLiveHeaderVerifier(await jsonFile(args[0]));
    print(evidence);
  } else {
    throw new Error('usage: cli.mjs encode TX.json | simulate STATE.json TX.json NEXT_HEIGHT | validate-binding BINDING.json | gateway-agreement BINDING.json OBSERVATIONS.json | validate-readback EXPECTATION.json OBSERVATION.json | proof-capability | verify-live-header REQUEST.json');
  }
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 2;
}
