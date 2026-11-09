import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {ROOT,REPO,create,reference,need,FLAGS} from './common.mjs';
const out=path.join(REPO,'.agng/state/c0/s26/agng3z-producer-input-successor-20261004');
const suffix=process.argv[2]??'v1';need(/^v[1-9][0-9]*$/.test(suffix),'REPORT_VERSION');
const py=path.join(REPO,'runtime/sector13-g-rag-op-constitutional-v2.6.1/env/bin/python');
const checks=[['producer-input',process.execPath,['--import','tsx','--test',path.join(ROOT,'tests.mjs')]],
 ['execution-predecessor',py,['-I','-B',path.join(REPO,'WORKFLOWS/agng-sector26-agng3z-execution-successor-20261003/tests.py')]],
 ['claude-predecessor',py,['-I','-B',path.join(REPO,'WORKFLOWS/agng-sector26-claude-backend-successor-20261003/tests.py')]],
 ['runtime-v1.1',py,['-I','-B',path.join(REPO,'WORKFLOWS/agng-sector26-cerg-playable-runtime-v1.1.0/tests/run_suite.py')]]];
const results=[];for(const [name,exe,args] of checks){const start=new Date().toISOString();const r=spawnSync(exe,args,{cwd:REPO,encoding:'utf8',timeout:60000,maxBuffer:4*1024*1024,env:{...process.env,PYTHONDONTWRITEBYTECODE:'1'}});const report=create(out,'TEST.'+name+'.'+suffix+'.json',{name,startedAtUtc:start,finishedAtUtc:new Date().toISOString(),command:[exe,...args],exit_code:r.status,signal:r.signal,error_class:r.error?.code??null,stdout:r.stdout??'',stderr:r.stderr??'',evidence_class:'OFFLINE_TESTS_ONLY',providerCalls:0,heavyStarts:0});results.push({name,exit_code:r.status,report});console.log(JSON.stringify({name,exit_code:r.status,report}));}
const report=create(out,'TEST_REPORT.'+suffix+'.json',{schema:'agng3z.offline-regression.v1',checks:results,allCommandsPassed:results.every(x=>x.exit_code===0),providerCalls:0,heavyStarts:0,...FLAGS});console.log(JSON.stringify(report));process.exitCode=results.every(x=>x.exit_code===0)?0:1;
