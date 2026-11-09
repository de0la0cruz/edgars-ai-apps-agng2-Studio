import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ERR_FORUM_NOT_DISPATCHABLE, ERR_NOT_COMPILE_READY } from '../src/constants.mjs';
import { assertDispatchable, isDispatchable, runnerPoll, visibilityEstablishesAenAuthority } from '../src/dispatch.mjs';

const readyUnlock = {
  kind: 'capsule',
  performative: 'UNLOCK',
  owner_lane: 'L-D',
  to_lanes: ['L-D'],
  compile_ready: true,
  lane_addressed: true,
  slice_hash: 'abc',
  effects_on_process: [],
  confidence: 0.88,
  hop: 0
};

test('forum is never dispatchable', () => {
  assert.equal(isDispatchable({ ...readyUnlock, kind: 'forum_post', surface: 'forum' }), false);
  assert.equal(isDispatchable({ ...readyUnlock, performative: 'FORUM_POST' }), false);
  assert.throws(() => assertDispatchable({ kind: 'forum_post', surface: 'forum', performative: 'FORUM_POST' }), (error) => error.code === ERR_FORUM_NOT_DISPATCHABLE);
});

test('observe-only performatives are not runner work', () => {
  for (const performative of ['READ_RECEIPT', 'MOVEMENT', 'CALIBRATION', 'NO_OP']) {
    assert.equal(isDispatchable({ ...readyUnlock, performative }), false);
  }
});

test('uncompiled or unaddressed capsules are not dispatchable', () => {
  assert.equal(isDispatchable({ ...readyUnlock, confidence: 0.5, owner_accepted_proposed_links: false, compile_ready: false }), false);
  assert.equal(isDispatchable({ ...readyUnlock, to_lanes: [], lane_addressed: false }), false);
  assert.equal(isDispatchable({ ...readyUnlock, unclaimed: true, owner_lane: '' }), false);
  assert.throws(() => assertDispatchable({ ...readyUnlock, slice_hash: undefined }), (error) => error.code === ERR_NOT_COMPILE_READY);
});

test('only compiled-ready lane-addressed capsules enter the runner poll', () => {
  const forum = { kind: 'forum_post', surface: 'forum', performative: 'FORUM_POST', owner_lane: 'L-A', to_lanes: ['L-A'] };
  const letter = { kind: 'inbox', performative: 'UNLOCK', owner_lane: 'L-A', to_lanes: ['L-A'], compile_ready: true, lane_addressed: true, slice_hash: 'x', effects_on_process: [], confidence: 0.9 };
  assert.deepEqual(runnerPoll([forum, letter, readyUnlock]).map((item) => item.performative), ['UNLOCK']);
});

test('visibility does not establish AEN authority', () => {
  assert.equal(visibilityEstablishesAenAuthority(), false);
});
