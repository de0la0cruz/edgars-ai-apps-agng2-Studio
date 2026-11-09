import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ERR_DELIVERY_PLANE,
  ERR_FOURTH_BUS,
  ERR_PERMIT_CONSUMED,
  ERR_PERMIT_INPUT,
  ERR_STRICT_PARSE,
  ERR_UNKNOWN_EFFECT
} from '../src/constants.mjs';
import { classifyDeliveryPlane, s11ReceiptEstablishesAenAuthority, s11ReceiptEstablishesSemanticOutcome, visibilityCannotUnlock } from '../src/delivery.mjs';
import { isCompileReady, isDispatchable, visibilityEstablishesAenAuthority } from '../src/dispatch.mjs';
import { compileEffects, compileEffectsOrQuarantine } from '../src/matcher.mjs';
import { landPlan } from '../src/notify.mjs';
import { processCapsule, processOwn } from '../src/orchestrate.mjs';
import { parseStrictJson } from '../src/parse.mjs';
import { PermitLedger, consumePermit, mintPermit } from '../src/permit.mjs';
import { classifyWrite } from '../src/surfaces.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const own = {
  id: 'msg_A01',
  owner_lane: 'L-A',
  state: 'peeked',
  slice_hash: 's',
  instruction: { intent: 'seal' },
  links: [],
  confidence: 0.88
};

test('unknown link type quarantines and emits no UNLOCK', () => {
  const result = processOwn('L-A', {
    ...own,
    links: [
      { type: 'successor', target: 'wt:S1', target_lane: 'L-D' },
      { type: 'mutate_runtime', target: 'wt:S1' }
    ]
  });
  assert.equal(result.error, ERR_UNKNOWN_EFFECT);
  assert.equal(result.message.state, 'quarantined');
  assert.equal(result.message.compile_ready, false);
  assert.deepEqual(result.message.effects_on_process, []);
  assert.equal(result.message.quarantine.class, 'UNKNOWN_QUARANTINED');
  assert.equal(result.dispatchable.length, 0);
  assert.equal(result.emitted.length, 0);
  assert.equal(isCompileReady(result.message), false);
  assert.equal(isDispatchable(result.message), false);
});

test('unknown op quarantines even when a successor is also present', () => {
  const result = processOwn('L-A', {
    ...own,
    links: [{ type: 'successor', target: 'wt:S1', target_lane: 'L-D' }],
    effects_on_process: [{ op: 'rewrite_host', target: 'wt:S1' }]
  });
  assert.equal(result.error, ERR_UNKNOWN_EFFECT);
  assert.equal(result.dispatchable.length, 0);
});

test('known compile still returns an array and processOwn still unlocks', () => {
  const effects = compileEffects([{ type: 'successor', target: 's', target_lane: 'L-D' }]);
  assert.equal(Array.isArray(effects), true);
  assert.equal(effects[0].op, 'unlock');
  const compiled = compileEffectsOrQuarantine([{ type: 'correlated', target: 'same' }]);
  assert.equal(compiled.quarantined, false);
  assert.equal(compiled.effects.length, 0);
  const changed = processOwn('L-A', { ...own, links: [{ type: 'successor', target: 'wt:S1', target_lane: 'L-D' }] });
  assert.ok(changed.dispatchable.length >= 1);
});

test('one-shot permit consume then replay fails', () => {
  const ledger = new PermitLedger();
  const minted = processOwn('L-A', { ...own, links: [{ type: 'successor', target: 'wt:S1', target_lane: 'L-D' }] }, { ledger });
  const capsule = minted.dispatchable[0];
  const first = processCapsule(capsule.owner_lane, capsule, { ledger });
  assert.equal(first.executed, 'UNLOCK');
  assert.throws(() => processCapsule(capsule.owner_lane, capsule, { ledger }), (error) => error.code === ERR_PERMIT_CONSUMED);
});

test('permit cannot switch performative', () => {
  const ledger = new PermitLedger();
  const capsule = {
    id: 'cap_switch',
    owner_lane: 'L-D',
    source_message_id: 'msg_A01',
    performative: 'UNLOCK',
    instruction: 'run',
    to_lanes: ['L-D']
  };
  mintPermit(ledger, capsule);
  assert.throws(
    () => consumePermit(ledger, { ...capsule, performative: 'HANDOFF' }),
    (error) => error.code === ERR_PERMIT_INPUT
  );
});

test('processCapsule without ledger still executes once', () => {
  const result = processCapsule('L-D', { owner_lane: 'L-D', performative: 'UNLOCK', kind: 'capsule' });
  assert.equal(result.executed, 'UNLOCK');
  assert.equal(result.replayed_source, false);
});

test('strict parse rejects extra keys and proto pollution', () => {
  assert.throws(
    () => parseStrictJson('{"id":"msg_A01","evil":true}', { allowed: ['id'] }),
    (error) => error.code === ERR_STRICT_PARSE
  );
  assert.throws(
    () => parseStrictJson('{"__proto__":{"x":1}}'),
    (error) => error.code === ERR_STRICT_PARSE
  );
  assert.throws(
    () => parseStrictJson('{"constructor":{"prototype":{}}}'),
    (error) => error.code === ERR_STRICT_PARSE
  );
  assert.throws(
    () => parseStrictJson('{"id":"x"}', { required: ['owner_lane'] }),
    (error) => error.code === ERR_STRICT_PARSE
  );
  assert.throws(
    () => parseStrictJson(' {"id":"x"}', { allowed: ['id'] }),
    (error) => error.code === ERR_STRICT_PARSE
  );
  assert.deepEqual(parseStrictJson('{"id":"x"}', { allowed: ['id'], required: ['id'] }), { id: 'x' });
});

test('Mini destination lands on host-local notify', () => {
  const plan = landPlan({ performative: 'UNLOCK', source_message_id: 'msg_A01', instruction: 'run S1', dispatchable: true }, { host: 'mini' });
  assert.equal(plan.tool, 'dev-notify');
  assert.equal(plan.destination, 'mini');
  assert.equal(plan.isAck, false);
  assert.equal(plan.isSymphonyDone, false);
});

test('Air destination lands only on existing sector11', () => {
  const plan = landPlan({ performative: 'UNLOCK', source_message_id: 'msg_A01', instruction: 'run S1', dispatchable: true }, { host: 'air', endpoint: 'AIR/A0' });
  assert.equal(plan.tool, 'agng-sector11');
  assert.equal(plan.destination, 'air');
  assert.equal(plan.establishesAenAuthority, false);
  assert.equal(plan.establishesSemanticOutcome, false);
});

test('Air via notify is ERR_DELIVERY_PLANE and invented SSH is ERR_FOURTH_BUS', () => {
  assert.throws(
    () => classifyDeliveryPlane({ host: 'air', tool: 'dev-notify' }),
    (error) => error.code === ERR_DELIVERY_PLANE
  );
  assert.throws(
    () => classifyDeliveryPlane({ tool: 'cosmos-il-ssh' }),
    (error) => error.code === ERR_FOURTH_BUS
  );
  assert.throws(
    () => classifyWrite('cosmos-il-ssh'),
    (error) => error.code === ERR_FOURTH_BUS
  );
});

test('visibility and S11 receipts still cannot unlock or become AEN', () => {
  assert.equal(visibilityEstablishesAenAuthority(), false);
  assert.equal(visibilityCannotUnlock(), true);
  assert.equal(s11ReceiptEstablishesAenAuthority(), false);
  assert.equal(s11ReceiptEstablishesSemanticOutcome(), false);
});

test('edges machine file binds the four contracts', async () => {
  const edges = JSON.parse(await readFile(resolve(root, 'machine/edges.v1.json'), 'utf8'));
  assert.equal(edges.unknownEffectQuarantine.unknownCannotUnlock, true);
  assert.equal(edges.oneShotCapsulePermits.oneShot, true);
  assert.equal(edges.strictInputParsing.error, 'ERR_STRICT_PARSE');
  assert.equal(edges.deliveryPlanes.s11ReceiptEstablishesAenAuthority, false);
  assert.equal(edges.unlockOnlyOnAdmittedGraphChange.s11ReceiptCannotUnlock, true);
});
