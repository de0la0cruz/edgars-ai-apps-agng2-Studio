"""Admitted Spark catalysis step. Produces a staged result, not acceptance."""
from datetime import datetime, timezone
from pathlib import Path
from bootstrap import REPO
from cerg_s26.evidence import RunStore, canonical, digest, physical, read_bytes, ref, strict_json, verify_ref
from contract import RUN, FLAGS, closed, require, utc, hex64
from inputs import read_selection
from journal import Journal
from paths import verify_paths
from resources import ResourceGuard
from spark_process import SparkProcess

def execute(path, admission_sha, manifest_sha):
    raw=read_bytes(Path(path)); require(digest(raw)==admission_sha,'ADMISSION_PIN_MISMATCH')
    a=closed(strict_json(raw),'schema issued_by decision run_id wave_set_id runtime_manifest_sha256 issued_at expires_at last_start_at selection precursors staging_root phase_lock_root local_dir resource backend audit')
    require((a['schema'],a['issued_by'],a['decision'],a['run_id'],a['runtime_manifest_sha256']) ==
        ('agng.s26.agng3z-spark-admission.v1','G0','ADMIT_ONE_SPARK_CATALYSIS',RUN,manifest_sha),'SPARK_ADMISSION_REQUIRED')
    audit=strict_json(verify_ref(a['audit']))
    require(audit.get('issued_by')=='A0' and audit.get('decision')=='PASS' and audit.get('runtime_manifest_sha256')==manifest_sha,'INDEPENDENT_IMPLEMENTATION_AUDIT_REQUIRED')
    selection=strict_json(verify_ref(a['selection']));read_selection(selection)
    _,results=verify_paths(a['precursors'],selection,wave_set_id=a['wave_set_id'],precursors=True)
    spans={x['span']['span_id'] for x in selection['passages']}
    rows=[]
    for result in results:
        require(type(result.get('rows')) is list and result['rows'],'RANKED_PRECURSOR_ROWS_REQUIRED')
        for r in result['rows']:
            closed(r,'span_id lens rank evidence_class')
            require(r['span_id'] in spans and result['terminal']=='RESULT_'+r['lens'],'PRECURSOR_ROW_SCOPE_MISMATCH')
            require(type(r['rank']) is int and r['rank']>0 and isinstance(r['evidence_class'],str) and r['evidence_class'],'PRECURSOR_RANK_OR_CLASS_MISSING')
            rows.append(r)
    stage,phase,local=[physical(Path(a[k])) for k in ('staging_root','phase_lock_root','local_dir')]
    root=(REPO/'GENERATIONS_WAREHOUSE/02_PRESENT/RLDLOMLAN_S13/LIVE/agng3z-gothic'/RUN).resolve(strict=True)
    require(root in stage.parents and stage in local.parents and stage!=phase and local!=phase,'SPARK_OUTPUT_BOUNDARY')
    require('CloudDocs' not in phase.parts,'CLOUD_PHASE_ROOT_FORBIDDEN')
    body=canonical(dict(run_id=RUN,rows=rows,local_dir=str(local)))
    require(len(body)<=2*1024*1024,'SPARK_INPUT_BOUND')
    spec=strict_json(verify_ref(a['backend']))
    guard=ResourceGuard(a['resource'],manifest_sha,digest(body),'SPARK_CATALYSIS',stage,spec['timeout_seconds'])
    worker=SparkProcess(spec,guard)
    binding=dict(run_id=RUN,admission_sha256=admission_sha,runtime_manifest_sha256=manifest_sha,request_sha256=digest(body))
    journal=Journal(stage,binding)
    with RunStore(phase).lock(),journal.store.lock():
        started=journal.store.path('SPARK.intent.json').exists()
        if not started:
            now=datetime.now(timezone.utc)
            require(utc(a['issued_at'])<=now<utc(a['last_start_at']) and (utc(a['expires_at'])-now).total_seconds()>=spec['timeout_seconds'],'SPARK_WINDOW_CLOSED')
            guard.check(starting=True)
        journal.bind()
        def postcheck(raw):
            value=closed(strict_json(raw),'run_id terminal engine engine_version evidence_class rank_semantics rows')
            require((value['run_id'],value['terminal'],value['engine'],value['engine_version'])==(RUN,'RESULT_RASE_SPARK','APACHE_SPARK','3.5.7'),'SPARK_RESULT_INVALID')
            require(value['evidence_class']=='CO_RETRIEVAL_NOT_SEMANTIC_AGREEMENT' and value['rank_semantics']=='PER_LENS_RANK_RETAINED_NO_CROSS_LENS_RANK_COLLAPSE','SPARK_RELATION_PROMOTION')
            measured=[]
            for group in value['rows']:
                closed(group,'span_id contributions')
                for c in group['contributions']:
                    closed(c,'lens rank evidence_class');measured.append(dict(span_id=group['span_id'],**c))
            require(sorted(map(canonical,rows))==sorted(map(canonical,measured)),'SPARK_RANK_OR_CLASS_LOSS')
            return value
        try: result=journal.effect('SPARK',body,worker.invoke,postcheck=postcheck)
        except BaseException:
            if worker.raw and not journal.store.path('SPARK.raw').exists():journal.store.write('SPARK.partial.raw',worker.raw)
            raise
        release_path=journal.store.path('SPARK.release.json')
        if not release_path.exists():
            require(not started and worker.observed_gone,'SPARK_RELEASE_OBSERVATION_REQUIRED')
            require(worker.pid not in guard.check()['pids'],'SPARK_PID_STILL_PRESENT')
            read_selection(selection)
            journal.store.write('SPARK.release.json',canonical(dict(run_id=RUN,terminal='SPARK_STOPPED_OBSERVED_GONE',process_id=worker.pid,request_sha256=digest(body),**FLAGS)))
        release=strict_json(read_bytes(release_path))
        require(release.get('request_sha256')==digest(body) and release.get('terminal')=='SPARK_STOPPED_OBSERVED_GONE','SPARK_RELEASE_BINDING_DRIFT')
        return dict(terminal='SPARK_RESULT_STAGED_NOT_ACCEPTED',result=ref(journal.store.path('SPARK.validated.json')),release=ref(release_path),nextExact='G0_ACCEPT_EXACT_RUN_SPARK_RESULT_OR_EXACT_MISS',**FLAGS)
