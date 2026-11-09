import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isFourthBus, classifyWrite } from '../src/surfaces.mjs';
import { SURFACES, STATUS } from '../src/constants.mjs';
import { band, compileEffects, score } from '../src/matcher.mjs';
import { capsuleId } from '../src/idempotency.mjs';
import { extremities } from '../src/frontier.mjs';
import { landPlan } from '../src/notify.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('status is not green and not a seat', async () => {
  const protocol = JSON.parse(await readFile(resolve(root, 'machine/protocol.v1.json'), 'utf8'));
  assert.equal(protocol.status, STATUS);
  assert.equal(protocol.isV8Seat, false);
  assert.equal(protocol.isS09Cosmos, false);
  assert.equal(protocol.isFourthBus, false);
  assert.equal(protocol.isAuthorityPlane, false);
});

test('three surfaces only', () => {
  assert.equal(isFourthBus(SURFACES.AGENTASTIC), false);
  assert.equal(isFourthBus(SURFACES.SECTOR9), false);
  assert.equal(isFourthBus(SURFACES.SECTOR11), false);
  assert.equal(isFourthBus('cosmos-inbox-bus.db'), true);
  assert.equal(classifyWrite('direct-redis').allowed, false);
  assert.equal(classifyWrite('dev-notify').allowed, true);
});

test('schemas are draft 2020-12 and closed', async () => {
  for (const name of ['message', 'capsule', 'link', 'attestation', 'permit']) {
    const schema = JSON.parse(await readFile(resolve(root, `schemas/${name}.schema.json`), 'utf8'));
    assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema');
    assert.equal(schema.additionalProperties, false);
  }
});

test('matcher bands and compile order', () => {
  assert.equal(band(0.69), 'unrelated');
  assert.equal(band(0.7), 'propose');
  assert.equal(band(0.82), 'auto-apply');
  assert.equal(score({ text: 'unrelated fyi only', assignmentExact: true }), 0);
  const effects = compileEffects([
    { type: 'dependent', target: 'd' },
    { type: 'successor', target: 's', target_lane: 'L-D' },
    { type: 'gate', target: 'G1' }
  ]);
  assert.equal(effects[0].op, 'request_attestation');
  assert.equal(effects.at(-2).op, 'unlock');
});

test('idempotency includes effect_index', () => {
  const a = capsuleId({ source_message_id: 'm', link_type: 'successor', target_id: 't', performative: 'UNLOCK', effect_index: 0 });
  const b = capsuleId({ source_message_id: 'm', link_type: 'successor', target_id: 't', performative: 'UNLOCK', effect_index: 1 });
  assert.equal(a.length, 64);
  assert.notEqual(a, b);
});

test('frontier is extremities not last-N', () => {
  const items = [
    { id: 'a', thread_id: 'bd-1' },
    { id: 'b', thread_id: 'bd-1', parent_id: 'a' },
    { id: 'c', thread_id: 'bd-2' }
  ];
  assert.deepEqual(extremities(items).map((item) => item.id).sort(), ['b', 'c']);
});

test('notify landing is not ack or symphony done', () => {
  const plan = landPlan({ performative: 'UNLOCK', source_message_id: 'msg_A01', instruction: 'run S1', dispatchable: true });
  assert.equal(plan.isAck, false);
  assert.equal(plan.isSymphonyDone, false);
  assert.equal(plan.isDispatch, true);
});

test('tracker adapter machine file binds the split', async () => {
  const adapter = JSON.parse(await readFile(resolve(root, 'machine/tracker-adapter.v1.json'), 'utf8'));
  assert.equal(adapter.forumIsDispatchable, false);
  assert.equal(adapter.openingMailIsDispatch, false);
  assert.equal(adapter.visibilityEstablishesAenAuthority, false);
  const protocol = JSON.parse(await readFile(resolve(root, 'machine/protocol.v1.json'), 'utf8'));
  assert.equal(protocol.restrictedIsGloballyVisible, true);
  assert.equal(protocol.restrictedBodyAudienceOnly, true);
  assert.equal(adapter.pollSourceForRunner, 'dispatchable-capsules-only');
});
