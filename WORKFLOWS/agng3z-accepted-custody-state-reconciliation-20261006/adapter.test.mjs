import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {openAuthenticatedLive} from './reconcile.mjs';
import {RecoveryMiss} from './common.mjs';
import {parseArgs} from './live-entry.mjs';
import {verifyProcessSnapshot} from './process-identity.mjs';
import {canonicalJson as cj,sha256} from '../aen-triad-mcp-workflow/src/util.js';
import {P,HOME} from './policy.mjs';
const digest='a'.repeat(64), pubId='pub_'+'b'.repeat(32);
const code=c=>e=>e instanceof RecoveryMiss && e.code===c;
const validArgs=['--manifest-sha',digest,'--audit-publication',pubId];
test('default command is plan; apply requires separate exact plan digest',()=>{
  assert.equal(parseArgs(validArgs).apply,false);
  assert.throws(()=>parseArgs([...validArgs,'--apply']),code('EXPLICIT_APPLY_PLAN_REQUIRED'));
  assert.equal(parseArgs([...validArgs,'--apply','--expected-plan',digest]).apply,true);
});
for(const flag of ['--now','--root','--database','--private-key','--fixtureFault','--ttl','--receipt'])
  test('command rejects override '+flag,()=>assert.throws(()=>parseArgs([...validArgs,flag,'value']),code('UNRECOGNIZED_OR_MISSING_ARGUMENT')));
test('duplicate arguments rejected',()=>assert.throws(()=>parseArgs([...validArgs,'--manifest-sha',digest]),code('DUPLICATE_ARGUMENT')));
for(const k of ['now','root','database','ledger','clock','ownerPublicKey','fixtureDependencies'])
  test('live factory rejects caller '+k+' before any process/DB access',()=>assert.throws(()=>openAuthenticatedLive({[k]:'spoof'}),code('LIVE_ARGUMENT_NOT_ALLOWED')));
function processes() {
  const fields={AEN_ROOT_ID:'',AEN_CHILD_ID:'',AGENTASTIC_WORKSPACE_ID:P.workspace,AGENTASTIC_TERMINAL_ID:P.pane};
  return [{pid:1,ppid:0,uid:0,comm:'launchd'}, {pid:10,ppid:1,uid:501,comm:'Agentastic'},
    {pid:20,ppid:10,uid:501,comm:'grok',fields:{...fields}},
    {pid:30,ppid:20,uid:501,comm:'node',bridge:true,fields:{...fields,AEN_ROOT_ID:'G0'}},
    {pid:40,ppid:20,uid:501,comm:'zsh'}, {pid:50,ppid:40,uid:501,comm:'node'}];
}
test('own process plus sibling own-root bridge establishes bounded G0 identity',()=>{
  const p=verifyProcessSnapshot(processes(),50,501);assert.equal(p.root,'G0');assert.equal(p.bridgePid,30);
});
for(const [name,mutate,c] of [
  ['C0 session',r=>{r[2].comm='codex';},'AUTHENTICATED_G0_SESSION_ANCESTRY_REQUIRED'],
  ['borrowed G0 sibling',r=>{r[4].ppid=10;},'AUTHENTICATED_G0_SESSION_ANCESTRY_REQUIRED'],
  ['wrong pane',r=>{r[2].fields.AGENTASTIC_TERMINAL_ID='other';},'SESSION_PANE_IDENTITY_MISMATCH'],
  ['child bridge',r=>{r[3].fields.AEN_CHILD_ID='G1';},'EXACT_G0_BRIDGE_NOT_UNIQUE'],
  ['duplicate bridges',r=>{r.push({...r[3],pid:31});},'EXACT_G0_BRIDGE_NOT_UNIQUE'],
  ['foreign uid',r=>{r[4].uid=502;},'PROCESS_OWNER_MISMATCH'],
  ['wrong DB',r=>{r[3].fields.AEN_MESH_DB='/wrong';},'BRIDGE_DATABASE_OVERRIDE_MISMATCH'],
  ['endpoint override',r=>{r[3].fields.AEN_ENDPOINT_SUBJECT='agentastic://other/G0';},'BRIDGE_ENDPOINT_OVERRIDE_MISMATCH']
])test('identity fails closed: '+name,()=>{const r=processes();mutate(r);assert.throws(()=>verifyProcessSnapshot(r,50,501),code(c));});
