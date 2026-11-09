"""One Owner-pinned reconciliation notice; never replays the original work card.

This is an opt-in local Owner policy, not a signature or a general HOLD override.
One immutable claim per original IR. Unknown send outcomes are not retried.
"""
from datetime import datetime, timezone
from pathlib import Path
import hashlib
import json
import os
import subprocess

MID = 'IR.G0.20260915T000700Z.B6_FRESH_ADMIT_SUCCESSOR_a4213fe3'
DEBT = 'n=4: C1:ER_ABSENT,A1:ER_RECEIVED,A3:ER_ABSENT,A0:ER_RECEIVED'

def sha(raw):
    return hashlib.sha256(raw).hexdigest()

def read_pin(ref, root):
    if set(ref) != {'path', 'sha256'} or len(ref['sha256']) != 64:
        raise ValueError('PIN_FIELDS')
    p = Path(ref['path'])
    if not p.is_absolute() or p.is_symlink() or not p.resolve().is_relative_to(Path(root).resolve()):
        raise ValueError('PIN_ROOT_OR_SYMLINK')
    raw = p.read_bytes()
    if len(raw) > 65536 or sha(raw) != ref['sha256']:
        raise ValueError('PIN_MISMATCH')
    return raw

def load_authority(ref, *, home, now=None):
    home = Path(home)
    bind = json.loads((home / 'config/worktree.bind.json').read_bytes())
    wt = Path(bind['worktree']).resolve()
    authority_root = wt / '.agng/state/owner/s13'
    doc = json.loads(read_pin(ref, authority_root))
    if doc['schema'] != 'agng.owner.exact-ir-reconciliation.v1' or doc['decision'] != 'AUTHORIZE_ONE_RECONCILIATION_NOTICE_ONLY':
        raise ValueError('AUTHORITY_SCOPE')
    if doc['message_id'] != MID or doc['lane'] != 'G0' or doc['mode'] != 'RECONCILE_ONLY_NO_WORK_CARD_REPLAY':
        raise ValueError('SUBJECT_SCOPE')
    if doc['excludedAlert'] != {'code':'WHO_OWES_ER','detail':DEBT}:
        raise ValueError('ALERT_SCOPE')
    if doc.get('controlMessageOnly') is not True or doc.get('executionHoldsUnchanged') != ['WHO_OWES_ER','ER_STALE','GATE4_BLOCKED']:
        raise ValueError('CONTROL_NOTICE_NOT_EXECUTION_AUTHORITY')
    bounds = {'maxNotices':1,'automaticRetries':0,'originalWorkCardReplays':0,
              'producerDispatches':0,'G0ReceiptWritesByC0':0,'otherHoldsPreserved':True}
    if doc['bounds'] != bounds:
        raise ValueError('EFFECT_BOUNDS')
    clock = now or datetime.now(timezone.utc)
    issued = datetime.fromisoformat(doc['issuedAtUtc'].replace('Z','+00:00'))
    expires = datetime.fromisoformat(doc['expiresAtUtc'].replace('Z','+00:00'))
    if not issued <= clock < expires or not 0 < (expires-issued).total_seconds() <= 3600:
        raise ValueError('AUTHORITY_EXPIRED_OR_CLOCK')
    read_pin(doc['originalOutbox'], home)
    read_pin(doc['originalDelivery'], home)
    if Path(doc['originalOutbox']['path']) != home / f'state/router/outbox/{MID}.tty.txt':
        raise ValueError('OUTBOX_SUBJECT')
    if Path(doc['originalDelivery']['path']) != home / f'state/router/receipts/{MID}.delivery.json':
        raise ValueError('DELIVERY_SUBJECT')
    notice = read_pin(doc['notice'], wt / '.agng/state/c0/s13').decode('utf-8')
    if len(notice.encode()) > 8192 or MID not in notice or not notice.startswith('RECONCILIATION ONLY — DO NOT REPLAY THE WORK CARD\n'):
        raise ValueError('NOTICE_BOUNDARY')
    if read_pin(doc['originalOutbox'], home).decode('utf-8') == notice:
        raise ValueError('ORIGINAL_REPLAY_FORBIDDEN')
    return doc, notice

def notice_admitted(ref, lane, target, *, home):
    if (lane,target) != ('G0',MID) or not isinstance(ref,dict):
        return False
    try:
        load_authority(ref, home=home)
        return True
    except (OSError, ValueError, KeyError, TypeError, UnicodeError):
        return False

def once(p, obj):
    p.parent.mkdir(parents=True, exist_ok=True)
    raw = (json.dumps(obj, indent=2)+'\n').encode()
    fd = os.open(p, os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd,'wb') as f:
        f.write(raw); f.flush(); os.fsync(f.fileno())
    sidecar = p.with_name(p.name+'.sha256')
    fd = os.open(sidecar,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
    with os.fdopen(fd,'w') as f:
        f.write(f'{sha(raw)}  {p.name}\n'); f.flush(); os.fsync(f.fileno())
    return {'path':str(p),'sha256':sha(raw)}

def execute(ref, *, home, act=False, confirm=False, route_fn=None, rpc_fn=None, gate_fn=None):
    from router.tty_inject import capsule_live_route, rpc, _tail_text
    from measure.may_act import may_act
    home = Path(home)
    doc, notice = load_authority(ref,home=home)
    state = home / 'state/router/reconciliations' / MID
    claim = state / 'send.claim.json'
    result = state / 'result.json'
    er = home / f'state/router/receipts/{MID}.execution.json'
    if er.exists():
        return {'status':'ER_PRESENT_RECONCILE_RESULT_NO_SEND','executionReceipt':str(er),'sent':False}
    if result.exists() and not confirm:
        return {'status':'RECONCILIATION_ALREADY_RECORDED_NO_RETRY','result':str(result),'sent':False}
    if claim.exists() and not confirm:
        return {'status':'EFFECT_UNKNOWN_RECONCILE_NO_RETRY','claim':str(claim),'sent':False}
    def current_route():
        from router.registry import load_route_live
        route = capsule_live_route('G0')
        bound = load_route_live() or {}
        return {**route,'workspace':bound.get('workspace_id'),'worktree':bound.get('root'),
                'boot':subprocess.check_output(['sysctl','-n','kern.bootsessionuuid'],text=True).strip()}
    route_fn = route_fn or current_route
    live = route_fn()
    if any(live.get(k)!=v for k,v in doc['receiver'].items()) or set(doc['receiver'])!={'pane','instance','workspace','worktree','boot'}:
        raise ValueError('RECEIVER_CHANGED_NO_REBIND')
    call = rpc_fn or (lambda method,params:rpc(live['socket'],method,params))
    tail = call('terminal.tail',{'terminal_id':live['pane'],'lines':160})
    if tail.get('error') or tail.get('ok') is False:
        raise ValueError('TAIL_UNAVAILABLE_NO_SEND')
    seen = notice.replace('\r\n','\n') in _tail_text(tail).replace('\r\n','\n')
    if confirm or seen:
        return {'status':'NOTICE_VISIBLE_NOT_EXECUTION' if seen else 'NOTICE_NOT_VISIBLE_EFFECT_UNKNOWN',
                'sent':False,'tailConfirmed':seen,'liveRoute':live,'automaticRetry':False}
    gate_fn = gate_fn or may_act
    gate = gate_fn('receipt-reconcile-notice',lane='G0',target=MID,reconciliation=ref)
    if gate.get('verdict') != 'ALLOW':
        return {'status':'BLOCKED_BY_REMAINING_GATE','gate':gate,'sent':False}
    if not act:
        return {'status':'READY_FOR_ONE_RECONCILIATION_NOTICE','gate':gate,'liveRoute':live,'sent':False}
    # The claim survives every failure from here. It is never removed or reset.
    once(claim,{'message_id':MID,'authority':ref,'notice':doc['notice'],
                'liveRoute':live,'status':'EFFECT_UNKNOWN_UNTIL_READBACK','automaticRetry':False})
    rec={'schema':'gbotar0.exact-ir-reconciliation-result/1.0','message_id':MID,
         'at':datetime.now(timezone.utc).isoformat(),'authority':ref,'notice':doc['notice'],
         'liveRoute':live,'sendCalls':0,'sent':False,'tailConfirmed':False,'executionProven':False,
         'originalWorkCardReplayed':False,'automaticRetry':False,'green':False,'live':False}
    try:
        load_authority(ref,home=home)
        if route_fn()!=live or er.exists():
            raise ValueError('ROUTE_OR_ER_CHANGED_NO_SEND')
        gate=gate_fn('receipt-reconcile-notice',lane='G0',target=MID,reconciliation=ref)
        if gate.get('verdict')!='ALLOW':
            raise ValueError('GATE_CHANGED_NO_SEND:'+str(gate.get('reason')))
        focus=call('terminal.focus',{'terminal_id':live['pane']})
        if focus.get('error') or focus.get('ok') is False:
            raise ValueError('FOCUS_FAILED_NO_SEND')
        rec['sendCalls']=1
        reply=call('agent.send',{'terminal_id':live['pane'],'text':notice,'newline':True,'also_inbox':False})
        rec['rpcAccepted']=not reply.get('error') and reply.get('ok') is not False
        post=call('terminal.tail',{'terminal_id':live['pane'],'lines':160})
        rec['tailConfirmed']=not post.get('error') and post.get('ok') is not False and notice.replace('\r\n','\n') in _tail_text(post).replace('\r\n','\n')
        rec['sent']=rec['rpcAccepted']
        rec['status']='NOTICE_TAIL_CONFIRMED_EXECUTION_PENDING' if rec['tailConfirmed'] else 'NOTICE_EFFECT_UNKNOWN_NO_RETRY'
    except Exception as exc:
        rec['status']='NOTICE_EFFECT_UNKNOWN_NO_RETRY' if rec['sendCalls'] else 'CLAIMED_STOPPED_WITHOUT_SEND_NO_RETRY'
        rec['error']=str(exc)
    rec['receipt']=once(result,rec)
    return rec
