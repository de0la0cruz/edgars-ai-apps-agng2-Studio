"""Scoped initialization of the existing B9 state machine, in v2 namespace."""
from datetime import datetime, timezone
from pathlib import Path
from bootstrap import REPO
from cerg_s26.evidence import RunStore, canonical, digest, physical, read_bytes, ref, strict_json, verify_ref
from agng_grag_op.admission import validate_run_plan
from contract import RUN, FLAGS, closed, require, utc
from operator_v2 import EVIDENCE_SCHEMA, create_plan_checkpoint, resume_checkpoint, status_projection
import product_v2

def initialize(path, admission_sha, manifest_sha):
    raw=read_bytes(Path(path));require(digest(raw)==admission_sha,'CONTROL_ADMISSION_PIN_MISMATCH')
    a=closed(strict_json(raw),'schema issued_by decision run_id runtime_manifest_sha256 plan case plan_schema input_audit state_root evidence_root issued_at expires_at')
    require((a['schema'],a['issued_by'],a['decision'],a['run_id'],a['runtime_manifest_sha256'])==
        ('agng.s26.agng3z-control-admission.v2','G0','ADMIT_CONTROL_ONLY',RUN,manifest_sha),'EXACT_CONTROL_ADMISSION_REQUIRED')
    now=datetime.now(timezone.utc)
    require(utc(a['issued_at'])<=now<utc(a['expires_at']),'CONTROL_ADMISSION_EXPIRED')
    audit=strict_json(verify_ref(a['input_audit']))
    require(audit.get('issued_by')=='A0' and audit.get('decision')=='PASS' and audit.get('runtime_manifest_sha256')==manifest_sha and audit.get('plan_sha256')==a['plan']['sha256'],'CONTROL_INPUT_AUDIT_REQUIRED')
    plan=strict_json(verify_ref(a['plan']));verify_ref(a['case']);verify_ref(a['plan_schema'])
    validate_run_plan(plan,Path(a['plan_schema']['path']))
    require(plan['run_id']==RUN,'CONTROL_RUN_MISMATCH')
    expected=(REPO/'GENERATIONS_WAREHOUSE/02_PRESENT/RLDLOMLAN_S13/LIVE/agng3z-gothic'/RUN).resolve(strict=True)
    require(Path(plan['output']['resolved_run_root']).resolve(strict=True)==expected,'CONTROL_OUTPUT_MISMATCH')
    state,evidence=[physical(Path(a[k])) for k in ('state_root','evidence_root')]
    require(expected in state.parents and state in evidence.parents,'CONTROL_OUTPUT_ESCAPE')
    with RunStore(state).lock():
        previous=sorted(state.glob('checkpoint-*.json'))
        if not previous:
            create_plan_checkpoint(Path(a['plan']['path']),plan,Path(a['case']['path']),state/'checkpoint-000.json')
        else:
            _,checkpoint=product_v2.verify_state_root(state,expected)
            require(checkpoint['plan']['sha256']==a['plan']['sha256'] and checkpoint['case']==a['case'],'CONTROL_BINDING_CONFLICT')
        descriptor=RunStore(evidence).write('admission.evidence.json',canonical(dict(schema=EVIDENCE_SCHEMA,run_id=RUN,
            kind='ADMISSION',status='ADMITTED',artifact=ref(Path(path)),bindings={})))
        current,checkpoint=product_v2.verify_state_root(state,expected)
        if 'ADMISSION' not in checkpoint['evidence']:
            destination=state/('checkpoint-%03d.json'%(int(current.stem.rsplit('-',1)[1])+1))
            resume_checkpoint(current,[('ADMISSION',Path(descriptor['path']))],destination)
            current=destination
        else:
            require(checkpoint['evidence']['ADMISSION']['artifact']==ref(Path(path)),'CONTROL_ADMISSION_CONFLICT')
        report=status_projection(current)
    return dict(terminal='AGNG3Z_CONTROL_INITIALIZED_NOT_GENERATED',checkpoint=ref(current),named_waits=report['named_waits'],**FLAGS)
