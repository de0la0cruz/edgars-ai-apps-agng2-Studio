import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {readFileSync,mkdirSync,realpathSync} from 'node:fs';
import {createHash} from 'node:crypto';
const home=fileURLToPath(new URL('./',import.meta.url));
const root=fileURLToPath(new URL('../../',import.meta.url));
const predecessor=fileURLToPath(new URL('../aen-triad-mcp-workflow/',import.meta.url));
const pins=JSON.parse(readFileSync(new URL('./predecessors.json',import.meta.url)));
const inventory=()=>Object.fromEntries(Object.keys(pins).map(p=>[p,createHash('sha256').update(readFileSync(root+p)).digest('hex')]));
const before=inventory();
const sourceFiles=['common.mjs','policy.mjs','process-identity.mjs','live-gates.mjs','reconcile.mjs','fixture.mjs','reconcile.test.mjs','adapter.test.mjs','suite.mjs','live-entry.mjs','authenticated-live-adapter','baseline.json','predecessors.json','apply-scopes.json','predecessor-apply-scopes.json','offline-fixture-test-runner.mjs'];
const sourceHashes=()=>Object.fromEntries(sourceFiles.map(p=>[p,createHash('sha256').update(readFileSync(home+p)).digest('hex')]));
const sourceBefore=sourceHashes();
if(JSON.stringify(before)!==JSON.stringify(pins))throw new Error('PREDECESSOR_PIN_MISMATCH');
if(process.platform!=='darwin')throw new Error('OS_SANDBOX_UNAVAILABLE_NO_UNSANDBOXED_FALLBACK');
if(process.argv.slice(2).some(x=>x!=='--a0-audit-output'))throw new Error('UNRECOGNIZED_RUNNER_ARGUMENT');
const output=root+(process.argv.includes('--a0-audit-output')?
  '.agng/state/a0/s26/agng3z-accepted-custody-state-reconciliation-scope-corrected-20261006/':
  '.agng/state/c0/s26/agng3z-accepted-custody-state-reconciliation-scope-corrected-20261006/');
mkdirSync(output,{recursive:true,mode:0o700});
if(realpathSync(output)!==output.slice(0,-1))throw new Error('FIXTURE_OUTPUT_SYMLINK_FORBIDDEN');
const fixtureHome=output+'.fixture-ledgers/';
mkdirSync(fixtureHome,{recursive:true,mode:0o700});
if(realpathSync(fixtureHome)!==fixtureHome.slice(0,-1))throw new Error('FIXTURE_OUTPUT_SYMLINK_FORBIDDEN');
const quote=s=>JSON.stringify(s);
const profile=`(version 1)(allow default)(deny network*)(deny file-write*)
  (allow file-write* (subpath ${quote(fixtureHome.slice(0,-1))}))
  (deny file-read* (subpath "/Users"))
  (allow file-read-metadata (subpath "/Users"))
  (allow file-read* (subpath ${quote(home.slice(0,-1))}) (subpath ${quote(predecessor.slice(0,-1))})
    (subpath ${quote(fixtureHome.slice(0,-1))}))`;
const r=spawnSync('/usr/bin/sandbox-exec',['-p',profile,process.execPath,'--permission',
  `--allow-fs-read=${home.slice(0,-1)}`,`--allow-fs-read=${predecessor.slice(0,-1)}`,
  `--allow-fs-read=${fixtureHome.slice(0,-1)}`,`--allow-fs-write=${fixtureHome.slice(0,-1)}`,`${home}suite.mjs`],
  {encoding:'utf8',env:{PATH:process.env.PATH,TZ:'UTC',AGNG_FIXTURE_OS_SANDBOX:'REQUIRED',AGNG_FIXTURE_HOME:fixtureHome},cwd:home});
process.stdout.write(r.stdout??'');process.stderr.write(r.stderr??'');
const after=inventory();
if(JSON.stringify(sourceBefore)!==JSON.stringify(sourceHashes()))throw new Error('CANDIDATE_DRIFT_DURING_TESTS');
process.stdout.write('\n# source_hashes '+JSON.stringify(sourceBefore)+'\n# fixture_output '+fixtureHome+'\n');
if(JSON.stringify(before)!==JSON.stringify(after))throw new Error('PREDECESSOR_DRIFT_DURING_TESTS');
process.stdout.write(`\n# predecessor_pins_unchanged ${Object.keys(pins).length}\n# offline_only true\n`);
process.exitCode=r.status??1;
