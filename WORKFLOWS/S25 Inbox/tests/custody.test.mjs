import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ERR_FOREIGN_INBOX, ERR_HISTORY_GRAVITY } from '../src/constants.mjs';
import { assertOwner, assertForeignRead, requestOwnerAction } from '../src/custody.mjs';
import { transition } from '../src/state-machine.mjs';
import { processCapsule, processOwn } from '../src/orchestrate.mjs';

const own = { id: 'msg_A01', owner_lane: 'L-A', state: 'peeked', slice_hash: 's', instruction: { intent: 'seal' }, links: [], confidence: 0.88 };

test('foreign process is ERR_FOREIGN_INBOX', () => {
  assert.throws(() => assertOwner('L-B', own), (error) => error.code === ERR_FOREIGN_INBOX);
  assert.throws(() => transition(own, 'L-B', 'processing'), (error) => error.code === ERR_FOREIGN_INBOX);
});

test('foreign non-frontier body is ERR_HISTORY_GRAVITY', () => {
  assert.throws(() => assertForeignRead('L-B', own, { isFrontier: false }), (error) => error.code === ERR_HISTORY_GRAVITY);
  assertForeignRead('L-B', own, { isFrontier: true });
  assertForeignRead('L-B', own, { firstContact: true });
});

test('observer door cannot UNLOCK', () => {
  assert.throws(() => requestOwnerAction('L-B', own, 'UNLOCK'), (error) => error.code === ERR_FOREIGN_INBOX);
  const receipt = requestOwnerAction('L-B', own, 'READ_RECEIPT');
  assert.equal(receipt.owner_lane, 'L-B');
  assert.equal(receipt.mutates_foreign, false);
});

test('owner process emits dispatchable capsules only on admitted graph change', () => {
  const changed = processOwn('L-A', { ...own, links: [{ type: 'successor', target: 'wt:S1', target_lane: 'L-D' }] });
  assert.ok(changed.dispatchable.length >= 1);
  const silent = processOwn('L-A', own, { admittedGraphChanged: false });
  assert.equal(silent.dispatchable.length, 0);
});

test('capsule re-entry does not replay source effects', () => {
  const result = processCapsule('L-D', { owner_lane: 'L-D', performative: 'UNLOCK', kind: 'capsule' });
  assert.equal(result.executed, 'UNLOCK');
  assert.equal(result.replayed_source, false);
});
