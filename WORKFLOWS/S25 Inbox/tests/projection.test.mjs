import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ERR_RESTRICTED_BODY } from '../src/constants.mjs';
import { assertBodyRead } from '../src/custody.mjs';
import { isDispatchable, observabilityPoll, visibilityEstablishesAenAuthority } from '../src/dispatch.mjs';
import { peekLane } from '../src/frontier.mjs';
import {
  assertRestrictedBody,
  canReadBody,
  leaksRestrictedBody,
  projectFor
} from '../src/projection.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const restricted = {
  id: 'msg_R01',
  thread_id: 'bd-restricted-1',
  host: 'mini-ag-ng-2',
  app: 'cosmos-il',
  kind: 'inbox',
  surface: 'inbox',
  from_lane: 'L-A',
  to_lanes: ['L-B', 'L-C', 'L-D'],
  owner_lane: 'L-A',
  subject: 'restricted successor at S13A',
  instruction: {
    intent: 'unlock routing contract successor',
    action: 'PROCESS',
    work_tree_ids: ['wt:S13A'],
    critical_map_ids: ['docs/operations/CRITICAL_MAP.v8.md']
  },
  reference: {
    body_ref: 'secret://restricted-body',
    payload_uri: 'file:///tmp/restricted-payload.json',
    citations: ['do-not-leak'],
    aen_doc_ids: ['aen-secret'],
    cosmos_regex_hits: ['S13A']
  },
  assignment: {
    work_tree_id: 'wt:S13A',
    critical_map_id: 'docs/operations/CRITICAL_MAP.v8.md',
    node_id: 'M-G0'
  },
  links: [{ type: 'successor', target: 'wt:S13A', target_lane: 'L-D' }],
  effects_on_process: [{ op: 'unlock', target: 'wt:S13A' }],
  regex_tags: ['S13A'],
  confidence: 0.9,
  visibility: 'restricted',
  audience: ['L-C'],
  process_lock: 'owner_only',
  state: 'peeked',
  watermark: 'wm-7',
  slice_hash: 'slice-r',
  compile_ready: true,
  lane_addressed: true,
  performative: 'UNLOCK'
};

test('restricted stays globally visible as safe routing metadata', () => {
  const stranger = projectFor('L-B', restricted);
  assert.equal(stranger.id, 'msg_R01');
  assert.equal(stranger.visibility, 'restricted');
  assert.equal(stranger.owner_lane, 'L-A');
  assert.equal(stranger.subject, restricted.subject);
  assert.deepEqual(stranger.to_lanes, ['L-B', 'L-C', 'L-D']);
  assert.deepEqual(stranger.audience, ['L-C']);
  assert.deepEqual(stranger.assignment, restricted.assignment);
  assert.deepEqual(stranger.links, restricted.links);
  assert.equal(stranger.watermark, 'wm-7');
  assert.equal(stranger.instruction.intent, restricted.instruction.intent);
  assert.deepEqual(stranger.reference.cosmos_regex_hits, ['S13A']);
  const poll = observabilityPoll([restricted], 'L-B');
  assert.equal(poll.length, 1);
  assert.equal(poll[0].id, 'msg_R01');
  const peeked = peekLane([restricted], 7, 'L-B');
  assert.equal(peeked[0].id, 'msg_R01');
});

test('negative: unauthorized viewer cannot read a restricted body', () => {
  assert.equal(canReadBody('L-B', restricted), false);
  const stranger = projectFor('L-B', restricted);
  assert.equal(stranger.body_redacted, true);
  assert.equal(stranger.body_readable, false);
  assert.equal(stranger.reference.redacted, true);
  assert.equal(stranger.reference.body_ref, undefined);
  assert.equal(stranger.reference.payload_uri, undefined);
  assert.equal(stranger.reference.citations, undefined);
  assert.equal(stranger.reference.aen_doc_ids, undefined);
  assert.equal(leaksRestrictedBody(stranger), false);
  assert.throws(() => assertRestrictedBody('L-B', restricted), (error) => error.code === ERR_RESTRICTED_BODY);
  assert.throws(() => assertBodyRead('L-B', restricted, { isFrontier: true }), (error) => error.code === ERR_RESTRICTED_BODY);
  const anonymous = projectFor(null, restricted);
  assert.equal(anonymous.body_redacted, true);
  assert.equal(anonymous.reference.body_ref, undefined);
});

test('authorized audience and owner can read the restricted body', () => {
  assert.equal(canReadBody('L-A', restricted), true);
  assert.equal(canReadBody('L-C', restricted), true);
  const owner = projectFor('L-A', restricted);
  const audience = projectFor('L-C', restricted);
  assert.equal(owner.body_redacted, false);
  assert.equal(audience.body_redacted, false);
  assert.equal(owner.reference.body_ref, 'secret://restricted-body');
  assert.equal(audience.reference.payload_uri, 'file:///tmp/restricted-payload.json');
  assertRestrictedBody('L-C', restricted);
  assertBodyRead('L-C', restricted, { isFrontier: true });
});

test('negative: to_lanes are routing, not body audience', () => {
  assert.equal(restricted.to_lanes.includes('L-B'), true);
  assert.equal(canReadBody('L-B', restricted), false);
  assert.throws(() => assertRestrictedBody('L-B', restricted), (error) => error.code === ERR_RESTRICTED_BODY);
});

test('negative: restricted visibility is not dispatch and not AEN authority', () => {
  assert.equal(isDispatchable(restricted), false);
  assert.equal(visibilityEstablishesAenAuthority(), false);
});

test('projection machine file binds public topology without leaking content', async () => {
  const projection = JSON.parse(await readFile(resolve(root, 'machine/projection.v1.json'), 'utf8'));
  assert.equal(projection.restrictedIsGloballyVisible, true);
  assert.equal(projection.restrictedBodyReadableBy.includes('audience'), true);
  assert.equal(projection.unauthorizedBodyError, 'ERR_RESTRICTED_BODY');
  assert.equal(projection.publicTopologyWithoutLeakingRestrictedContent, true);
  assert.equal(projection.restrictedDoesNotEstablishAenAuthority, true);
  assert.equal(projection.restrictedDoesNotBecomeDispatchableByVisibility, true);
  assert.equal(projection.toLanesAreRoutingNotBodyAudience, true);
});
