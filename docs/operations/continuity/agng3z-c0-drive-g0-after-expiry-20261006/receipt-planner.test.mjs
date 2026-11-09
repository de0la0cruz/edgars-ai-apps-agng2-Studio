import assert from 'node:assert/strict';
import {mkdirSync, writeFileSync, rmSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {
  STALE_CLAIM_DIGEST,
  listReceipts,
  planFromHome,
  parseArgs,
  main,
} from './receipt-planner.mjs';

function sha256(text) {
  return createHash('sha256').update(text).digest('hex');
}

function writeReceipt(dir, name, receipt) {
  const path = join(dir, name);
  const bytes = JSON.stringify(receipt, null, 2) + '\n';
  writeFileSync(path, bytes, {mode: 0o600});
  writeFileSync(path + '.sha256', sha256(bytes) + '\n', {mode: 0o600});
}

const home = join(tmpdir(), `agng3z-receipt-planner-${process.pid}`);
rmSync(home, {recursive: true, force: true});
mkdirSync(home, {mode: 0o700});

writeReceipt(home, 'older.json', {
  createdAtUtc: '2026-10-06T18:12:40.776Z',
  decision: 'REOFFERED_EXPLICIT_G0_ACCEPTANCE_REQUIRED',
  result: {result: {body: {phase: 'REOFFER', taskId: 'task_f969eb25fa314db8b5adb95bf944313b'}}},
});
writeReceipt(home, 'claim.json', {
  createdAtUtc: '2026-10-06T18:14:42.729Z',
  decision: 'PLAN_ONLY',
  result: {
    plan: {
      phase: 'CLAIM',
      taskId: 'task_f969eb25fa314db8b5adb95bf944313b',
      ledgerHead: {seq: 7700},
      tokens: [{expires_at: '2026-10-06T20:12:40.387Z'}],
    },
    planDigest: STALE_CLAIM_DIGEST,
  },
});

const listed = listReceipts(home);
assert.equal(listed.length, 2);
assert.equal(listed[1].receipt.decision, 'PLAN_ONLY');

const expired = planFromHome(home, Date.parse('2026-10-06T21:31:00.000Z'));
assert.equal(expired.liveRemeasured, false);
assert.equal(expired.productGreen, false);
assert.equal(expired.productLive, false);
assert.equal(expired.admitted, false);
assert.equal(expired.staleClaimDigest, true);
assert.equal(expired.expiredOnReceiptClock, true);
assert.equal(expired.nextAction, 'FRESH_PLAN_ONLY_THEN_LIKELY_STOP');
assert.equal(expired.expectedTypedMiss, 'REPLACEMENT_EXPIRED_NO_SECOND_REOFFER');
assert.equal(expired.commands.neverApply, STALE_CLAIM_DIGEST);
assert.match(expired.commands.freshPlan, /authenticated-live-adapter/);
assert.doesNotMatch(expired.commands.freshPlan, /--apply/);

const unexpired = planFromHome(home, Date.parse('2026-10-06T19:00:00.000Z'));
assert.equal(unexpired.expiredOnReceiptClock, false);
assert.equal(unexpired.nextAction, 'APPLY_CURRENT_CLAIM_DIGEST_ONLY');
assert.equal(unexpired.expectedTypedMiss, null);

assert.deepEqual(parseArgs(['--receipt-home', home]).home, home);
assert.throws(() => parseArgs(['--apply']), /UNRECOGNIZED_ARGUMENT/);

let out = '';
assert.equal(main(['--receipt-home', home], (s) => { out += s; }), 0);
assert.match(out, /FRESH_PLAN_ONLY/);
assert.doesNotMatch(out, /"productGreen": true/);

writeFileSync(join(home, 'claim.json.sha256'), '00'.repeat(32) + '\n');
assert.throws(() => listReceipts(home), /RECEIPT_SIDECAR_MISMATCH/);

out = '';
assert.equal(main(['--receipt-home', home], (s) => { out += s; }), 1);
assert.match(out, /RECEIPT_SIDECAR_MISMATCH/);

rmSync(home, {recursive: true, force: true});
process.stdout.write('receipt-planner.test.mjs OK\n');
