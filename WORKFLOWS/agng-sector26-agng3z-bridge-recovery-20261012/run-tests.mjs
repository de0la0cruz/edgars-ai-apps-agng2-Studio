import fs from 'node:fs';
import {spawnSync} from 'node:child_process';
import {REPO,create,need,reference} from '../agng-sector26-agng3z-producer-input-successor-20261004/common.mjs';
import {pinnedFile} from './contracts.mjs';
import {ROOT,OUT} from './prepare.mjs';
export const node={path:'/Users/edgardelacruz/.local/bin/node',bytes:122129232,sha256:'e4b5a3af0e05c75de2eae013904145f40fe7fc2a6e6f17510128bf45cca4e79b',version:'v24.21.0'};
need(process.argv.length===3&&/^[1-9][0-9]*$/.test(process.argv[2]),'TEST_ATTEMPT_REQUIRED');
const attempt=process.argv[2],reportOut=process.env.AGNG_TEST_REPORT_ROOT??OUT;pinnedFile(node);need(fs.realpathSync(process.execPath)===node.path&&process.version===node.version,'NODE_PIN');
const tmp=process.env.AGNG_TEST_TMP??OUT+'/.test-tmp';fs.mkdirSync(tmp,{recursive:true,mode:0o700});const tests=[];
const codeInputs=fs.readdirSync(ROOT,{withFileTypes:true}).filter(x=>x.isFile()).map(x=>reference(ROOT+'/'+x.name));
for(const [name,entry,extra]of [['bridge','bridge-tests.mjs',[]],['identity','tests.mjs',[]],['prior-repair','regression-repair.mjs',[]],['prior-local','regression-local.mjs',[]],['producers','regression-producers.mjs',['--import','tsx']],['packaging','packaging-tests.mjs',[]]]){
 const args=[...extra,'--test','--test-reporter=tap',ROOT+'/'+entry],start=new Date().toISOString();
 const r=spawnSync(node.path,args,{cwd:REPO,encoding:'utf8',timeout:60000,maxBuffer:4*1024*1024,env:{PATH:'/usr/bin:/bin',LANG:'C',NO_COLOR:'1',TMPDIR:tmp,AGNG_TEST_TMP:tmp,TSX_DISABLE_CACHE:'1'}});
 const raw=create(reportOut,'TEST.'+name+'.attempt'+attempt+'.json',{args,codeInputs,start,end:new Date().toISOString(),exitCode:r.status,signal:r.signal,error:r.error?.code??null,stdout:r.stdout??'',stderr:r.stderr??'',fixtureOnly:true,engineStarts:0,providerCalls:0});
 const count=Number(r.stdout?.match(/^# tests (\d+)$/m)?.[1]),passed=Number(r.stdout?.match(/^# pass (\d+)$/m)?.[1]),failed=Number(r.stdout?.match(/^# fail (\d+)$/m)?.[1]);
 tests.push({name,raw,count,passed,failed,success:r.status===0&&!r.signal&&!r.error&&count>0&&count===passed&&failed===0});
}
const summary=create(reportOut,'TEST_SUMMARY.attempt'+attempt+'.json',{tests,total:tests.reduce((n,x)=>n+x.count,0),passed:tests.reduce((n,x)=>n+x.passed,0),failed:tests.reduce((n,x)=>n+x.failed,0),success:tests.every(t=>t.success),engineStarts:0,providerCalls:0});
console.log(JSON.stringify({summary,tests:tests.map(({name,count,passed,failed,success})=>({name,count,passed,failed,success}))}));if(!tests.every(t=>t.success))process.exitCode=2;
