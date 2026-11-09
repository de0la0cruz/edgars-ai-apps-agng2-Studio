import {execFileSync} from 'node:child_process';
import {basename} from 'node:path';
import {need, RecoveryMiss} from './common.mjs';
import {BASE, P} from './policy.mjs';
const KEYS = ['AEN_ROOT_ID','AEN_CHILD_ID','AEN_ENDPOINT_SUBJECT','AGENTASTIC_ENDPOINT_SUBJECT',
  'AGENTASTIC_WORKSPACE_ID','AGENTASTIC_TERMINAL_ID','AEN_MESH_DB'];
function fields(raw) {
  return Object.fromEntries(KEYS.map(k => [k, raw.match(new RegExp('(?:^|\\s)'+k+'=([^\\s]*)'))?.[1] ?? '']));
}
// Pure verifier is fixture-testable; it is NOT a live capability factory.
export function verifyProcessSnapshot(rows, selfPid, uid, policy = P) {
  const byId = new Map(rows.map(x=>[x.pid,x])); const ancestry=[]; const seen=new Set();
  for (let p=byId.get(selfPid); p && p.pid>1 && !seen.has(p.pid); p=byId.get(p.ppid)) {
    seen.add(p.pid); ancestry.push(p);
  }
  const session = ancestry.find(x=>basename(x.comm)==='grok');
  need(session && session.uid===uid, 'AUTHENTICATED_G0_SESSION_ANCESTRY_REQUIRED');
  need(ancestry.slice(0,ancestry.indexOf(session)+1).every(x=>x.uid===uid), 'PROCESS_OWNER_MISMATCH');
  const e=session.fields;
  need(e?.AGENTASTIC_WORKSPACE_ID===policy.workspace && e?.AGENTASTIC_TERMINAL_ID===policy.pane &&
    !e.AEN_CHILD_ID && (!e.AEN_ROOT_ID || e.AEN_ROOT_ID==='G0'), 'SESSION_PANE_IDENTITY_MISMATCH');
  const bridges=rows.filter(x=>x.ppid===session.pid && x.uid===uid && x.bridge===true &&
    x.fields?.AEN_ROOT_ID==='G0' && !x.fields.AEN_CHILD_ID &&
    x.fields.AGENTASTIC_WORKSPACE_ID===policy.workspace && x.fields.AGENTASTIC_TERMINAL_ID===policy.pane);
  need(bridges.length===1, 'EXACT_G0_BRIDGE_NOT_UNIQUE'); const b=bridges[0];
  for (const k of ['AEN_ENDPOINT_SUBJECT','AGENTASTIC_ENDPOINT_SUBJECT'])
    need(!b.fields[k] || b.fields[k]===policy.endpoint, 'BRIDGE_ENDPOINT_OVERRIDE_MISMATCH');
  need(!b.fields.AEN_MESH_DB || b.fields.AEN_MESH_DB==='/Users/edgardelacruz/.aen-mesh/state/aen-continuity.sqlite3', 'BRIDGE_DATABASE_OVERRIDE_MISMATCH');
  return Object.freeze({root:'G0',endpoint:policy.endpoint,sessionPid:session.pid,bridgePid:b.pid,
    trustBoundary:'SAME_EFFECTIVE_UID_TRUSTED_NOT_HOSTILE_SAME_OWNER_ISOLATION'});
}
export function authenticateOwnG0Process() {
  need(process.platform==='darwin' && process.getuid()===process.geteuid(), 'MACOS_EFFECTIVE_OWNER_REQUIRED');
  need(!process.env.NODE_OPTIONS && !process.execArgv.some(a=>/--(import|require|loader|inspect)/.test(a)), 'RUNTIME_INJECTION_OPTIONS_FORBIDDEN');
  try {
    const rows=execFileSync('/bin/ps',['-axo','pid=,ppid=,uid=,comm='],{encoding:'utf8',maxBuffer:8*1024*1024})
      .split('\n').map(line=>{const m=line.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(.+)$/);
        return m?{pid:+m[1],ppid:+m[2],uid:+m[3],comm:m[4]}:null;}).filter(Boolean);
    const sessionIds=new Set(rows.filter(x=>basename(x.comm)==='grok' && x.uid===process.getuid()).map(x=>x.pid));
    for(const x of rows.filter(x=>sessionIds.has(x.pid)||sessionIds.has(x.ppid))) {
      let raw; try { raw=execFileSync('/bin/ps',['eww','-p',String(x.pid),'-o','command='],{encoding:'utf8',maxBuffer:1024*1024}); }
      catch { continue; }
      x.fields=fields(raw); // raw process environment is never returned or logged
      x.bridge=raw.split(/\s+[A-Za-z_][A-Za-z0-9_]*=/,1)[0].split(/\s+/)
        .includes(BASE+'/WORKFLOWS/aen-triad-mcp-workflow/src/mcp-server.js');
    }
    return verifyProcessSnapshot(rows,process.pid,process.getuid());
  } catch(e) { if(e instanceof RecoveryMiss)throw e;throw new RecoveryMiss('PROCESS_IDENTITY_UNAVAILABLE'); }
}

