#!/usr/bin/env node
// Receipt-only C0 planner. Does not open the live ledger, exec the adapter, or claim PASS/GREEN/LIVE.
import {createHash} from 'node:crypto';
import {readdirSync, readFileSync, statSync} from 'node:fs';
import {join, resolve} from 'node:path';

export const DEFAULT_RECEIPT_HOME =
  '/Users/edgardelacruz/Desktop/openai-codex-execution-prompt-ag-ng-2/.agng/state/g0/s26/agng3z-accepted-custody-state-reconciliation-scope-corrected-20261006';
export const STALE_CLAIM_DIGEST = '5c27f9b112818c51dd12a454916d8b3c1b58fd5e046ed264c2723c20466f9ab0';
export const MANIFEST_SHA = 'f2d250c9c4536c278e82c660a3dc008266a0dccf1838192cef37ac86bfdf845b';
export const AUDIT_PUBLICATION = 'pub_5a1ca681febf4dbc957ee56a097b6379';
export const ADAPTER =
  'WORKFLOWS/agng3z-accepted-custody-state-reconciliation-scope-corrected-20261006/authenticated-live-adapter';

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

export function listReceipts(home) {
  const root = resolve(home);
  const names = readdirSync(root).filter((name) => name.endsWith('.json') && !name.endsWith('.sha256'));
  const rows = [];
  for (const name of names) {
    const path = join(root, name);
    const sidecar = path + '.sha256';
    const bytes = readFileSync(path);
    const digest = sha256(bytes);
    const sidecarDigest = readFileSync(sidecar, 'utf8').trim().split(/\s+/)[0];
    if (digest !== sidecarDigest) {
      throw new Error(`RECEIPT_SIDECAR_MISMATCH ${name}`);
    }
    const st = statSync(path);
    if (st.mode & 0o022) throw new Error(`RECEIPT_WORLD_WRITABLE ${name}`);
    rows.push({name, path, digest, receipt: JSON.parse(bytes.toString('utf8'))});
  }
  rows.sort((a, b) => String(a.receipt.createdAtUtc).localeCompare(String(b.receipt.createdAtUtc)));
  return rows;
}

function tokenExpiresAt(receipt) {
  const tokens = receipt.result?.plan?.tokens ?? receipt.result?.result?.body?.tokensBefore ?? [];
  const times = tokens.map((t) => t.expires_at).filter(Boolean);
  if (!times.length) return null;
  const unique = [...new Set(times)];
  return unique.length === 1 ? unique[0] : `MIXED:${unique.sort().join(',')}`;
}

function classify({latest, nowMs}) {
  const decision = latest.receipt.decision;
  const phase = latest.receipt.result?.plan?.phase ?? latest.receipt.result?.result?.body?.phase ?? null;
  const planDigest = latest.receipt.result?.planDigest ?? latest.receipt.result?.result?.body?.planDigest ?? null;
  const expiresAt = tokenExpiresAt(latest.receipt);
  const expiredOnReceiptClock = expiresAt && !expiresAt.startsWith('MIXED:') && nowMs >= Date.parse(expiresAt);
  const staleClaimDigest = planDigest === STALE_CLAIM_DIGEST;

  let nextAction = 'FRESH_PLAN_ONLY';
  let expectedTypedMiss = null;
  const forbidden = [
    'APPLY_STALE_CLAIM_DIGEST_5c27f9b1',
    'SECOND_REOFFER_ON_THIS_PACKAGE',
    'INVENT_PASS_GREEN_LIVE_ADMITTED',
    'TTY_INJECT_AS_ACCEPT_OR_START',
    'OPEN_LIVE_LEDGER_FROM_C0',
  ];

  if (decision === 'PLAN_ONLY' && phase === 'CLAIM' && staleClaimDigest && expiredOnReceiptClock) {
    nextAction = 'FRESH_PLAN_ONLY_THEN_LIKELY_STOP';
    expectedTypedMiss = 'REPLACEMENT_EXPIRED_NO_SECOND_REOFFER';
  } else if (decision === 'PLAN_ONLY' && phase === 'CLAIM' && !expiredOnReceiptClock) {
    nextAction = 'APPLY_CURRENT_CLAIM_DIGEST_ONLY';
  } else if (decision === 'PLAN_ONLY' && phase === 'REOFFER') {
    nextAction = 'APPLY_CURRENT_REOFFER_DIGEST_THEN_EXPLICIT_ACCEPT';
  } else if (decision === 'REOFFERED_EXPLICIT_G0_ACCEPTANCE_REQUIRED') {
    nextAction = 'EXPLICIT_G0_ACCEPT_THEN_FRESH_PLAN';
  } else if (decision === 'TASK_STATE_RECONCILED_CLAIMED_NOT_ADMISSION') {
    nextAction = 'START_ORIGINAL_TASK_THEN_FRESH_M06';
  }

  return {
    schemaVersion: '1.0.0',
    documentClass: 'C0_RECEIPT_PLANNER_NOT_LIVE_REMEASURE',
    liveRemeasured: false,
    admitted: false,
    productGreen: false,
    productLive: false,
    path1Hold: true,
    latest: {
      path: latest.path,
      sha256: latest.digest,
      createdAtUtc: latest.receipt.createdAtUtc,
      decision,
      phase,
      planDigest,
      expiresAt,
      ledgerSeq: latest.receipt.result?.plan?.ledgerHead?.seq ?? null,
      taskId: latest.receipt.result?.plan?.taskId ?? latest.receipt.result?.result?.body?.taskId ?? null,
    },
    staleClaimDigest,
    expiredOnReceiptClock,
    nextAction,
    expectedTypedMiss,
    expectedTypedMissMeaning: expectedTypedMiss
      ? 'Prediction from last receipts plus reconcile.mjs. Not a live ledger claim.'
      : null,
    forbidden,
    commands: {
      freshPlan: `node ${ADAPTER} --manifest-sha ${MANIFEST_SHA} --audit-publication ${AUDIT_PUBLICATION}`,
      applyTemplate: `node ${ADAPTER} --manifest-sha ${MANIFEST_SHA} --audit-publication ${AUDIT_PUBLICATION} --apply --expected-plan <fresh-planDigest>`,
      neverApply: staleClaimDigest ? STALE_CLAIM_DIGEST : null,
      acceptTool: 'aen_accept_custody',
      startTool: 'aen_task_signal',
      startTaskId: 'task_f969eb25fa314db8b5adb95bf944313b',
    },
  };
}

export function planFromHome(home, nowMs = Date.now()) {
  const receipts = listReceipts(home);
  if (!receipts.length) throw new Error('NO_G0_RECONCILIATION_RECEIPTS');
  const history = receipts.map((row) => ({
    createdAtUtc: row.receipt.createdAtUtc,
    decision: row.receipt.decision,
    sha256: row.digest,
    phase: row.receipt.result?.plan?.phase ?? row.receipt.result?.result?.body?.phase ?? null,
  }));
  return {history, ...classify({latest: receipts[receipts.length - 1], nowMs})};
}

export function parseArgs(argv) {
  const out = {home: DEFAULT_RECEIPT_HOME};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--receipt-home') {
      if (typeof argv[i + 1] !== 'string') throw new Error('RECEIPT_HOME_REQUIRED');
      out.home = argv[++i];
      continue;
    }
    throw new Error(`UNRECOGNIZED_ARGUMENT ${argv[i]}`);
  }
  return out;
}

export function main(argv = process.argv.slice(2), write = (s) => process.stdout.write(s)) {
  try {
    const {home} = parseArgs(argv);
    const plan = planFromHome(home);
    write(JSON.stringify(plan, null, 2) + '\n');
    return 0;
  } catch (error) {
    write(JSON.stringify({decision: 'TYPED_MISS', firstMiss: String(error.message), liveRemeasured: false}) + '\n');
    return 1;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  process.exitCode = main();
}
