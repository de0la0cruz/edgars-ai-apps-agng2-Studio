import copy
from datetime import datetime,timezone,timedelta
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from router import exact_ir_reconcile as r
from measure import may_act as gate

class ExactIRReconciliation(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory(prefix='exact-ir-reconcile-')
        self.addCleanup(self.tmp.cleanup)
        self.root=Path(self.tmp.name);self.home=self.root/'tower';self.wt=self.root/'wt'
        (self.home/'config').mkdir(parents=True)
        (self.home/'config/worktree.bind.json').write_text(json.dumps({'worktree':str(self.wt)}))
        self.route={'pane':'g0-pane','instance':'123','workspace':'ws','worktree':str(self.wt),'boot':'boot','socket':'fixture'}
        self.original=self.write(self.home/f'state/router/outbox/{r.MID}.tty.txt',b'original work card')
        self.delivery=self.write(self.home/f'state/router/receipts/{r.MID}.delivery.json',b'{"cli_confirmed":false}')
        self.body='RECONCILIATION ONLY — DO NOT REPLAY THE WORK CARD\n'+r.MID+'\nfind prior result first\n'
        self.notice=self.write(self.wt/'.agng/state/c0/s13/notice.txt',self.body.encode())
        now=datetime.now(timezone.utc)
        self.doc={'schema':'agng.owner.exact-ir-reconciliation.v1','decision':'AUTHORIZE_ONE_RECONCILIATION_NOTICE_ONLY',
          'message_id':r.MID,'lane':'G0','mode':'RECONCILE_ONLY_NO_WORK_CARD_REPLAY',
          'issuedAtUtc':(now-timedelta(seconds=5)).isoformat(),'expiresAtUtc':(now+timedelta(minutes=30)).isoformat(),
          'excludedAlert':{'code':'WHO_OWES_ER','detail':r.DEBT},
          'controlMessageOnly':True,'executionHoldsUnchanged':['WHO_OWES_ER','ER_STALE','GATE4_BLOCKED'],
          'bounds':{'maxNotices':1,'automaticRetries':0,'originalWorkCardReplays':0,'producerDispatches':0,'G0ReceiptWritesByC0':0,'otherHoldsPreserved':True},
          'originalOutbox':self.original,'originalDelivery':self.delivery,'notice':self.notice,
          'receiver':{k:v for k,v in self.route.items() if k!='socket'}}
        self.auth=self.wt/'.agng/state/owner/s13/authority.json'
        self.ref=self.save()
        self.calls=[];self.tails=['','']

    def write(self,p,b):
        p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(b)
        return {'path':str(p),'sha256':r.sha(b)}

    def save(self):
        return self.write(self.auth,json.dumps(self.doc).encode())

    def rpc(self,method,params):
        self.calls.append((method,params))
        if method=='terminal.tail':return {'result':{'text':self.tails.pop(0)}}
        return {'ok':True}

    def run_notice(self,**kw):
        return r.execute(self.ref,home=self.home,route_fn=lambda:self.route.copy(),rpc_fn=self.rpc,
                         gate_fn=lambda *a,**k:{'verdict':'ALLOW'},**kw)

    def debt(self,**kw):
        args={'lane':'G0','target':r.MID,'home':self.home};args.update(kw)
        return r.notice_admitted(self.ref,**args)

    def test_exact_authority_allows_only_named_debt(self):self.assertTrue(self.debt())
    def test_wrong_lane_denied(self):self.assertFalse(self.debt(lane='C0'))
    def test_wrong_ir_denied(self):self.assertFalse(self.debt(target='IR.G0.another'))
    def test_missing_control_scope_denied(self):del self.doc['controlMessageOnly'];self.ref=self.save();self.assertFalse(self.debt())
    def test_changed_debt_denied(self):self.doc['excludedAlert']['detail']+=',G0:ER_ABSENT';self.ref=self.save();self.assertFalse(self.debt())
    def test_modified_authority_denied(self):self.auth.write_text('{}');self.assertFalse(self.debt())
    def test_expired_denied(self):
        self.doc['expiresAtUtc']=(datetime.now(timezone.utc)-timedelta(seconds=1)).isoformat();self.ref=self.save();self.assertFalse(self.debt())
    def test_retry_authority_denied(self):self.doc['bounds']['automaticRetries']=1;self.ref=self.save();self.assertFalse(self.debt())
    def test_outbox_changed_denied(self):Path(self.original['path']).write_text('different');self.assertFalse(self.debt())
    def test_notice_changed_denied(self):Path(self.notice['path']).write_text('different');self.assertFalse(self.debt())
    def test_preview_no_send_no_claim(self):
        self.assertEqual(self.run_notice()['status'],'READY_FOR_ONE_RECONCILIATION_NOTICE')
        self.assertFalse((self.home/'state/router/reconciliations').exists())
        self.assertEqual([a for a,b in self.calls],['terminal.tail'])
    def test_one_send_and_exact_tail(self):
        self.tails=['',self.body];result=self.run_notice(act=True)
        self.assertTrue(result['tailConfirmed']);self.assertFalse(result['executionProven'])
        self.assertEqual([p['text'] for m,p in self.calls if m=='agent.send'],[self.body])
        self.assertFalse((self.home/f'state/router/receipts/{r.MID}.execution.json').exists())
        self.assertEqual(Path(self.original['path']).read_bytes(),b'original work card')
        before=len(self.calls);self.run_notice(act=True);self.assertEqual(len(self.calls),before)
    def test_unknown_outcome_no_second_send(self):
        self.assertEqual(self.run_notice(act=True)['status'],'NOTICE_EFFECT_UNKNOWN_NO_RETRY')
        self.run_notice(act=True)
        self.assertEqual(sum(m=='agent.send' for m,p in self.calls),1)
    def test_claim_without_result_never_resends(self):
        r.once(self.home/'state/router/reconciliations'/r.MID/'send.claim.json',{'unknown':True})
        self.assertEqual(self.run_notice(act=True)['status'],'EFFECT_UNKNOWN_RECONCILE_NO_RETRY');self.assertEqual(self.calls,[])
    def test_existing_er_no_send(self):
        self.write(self.home/f'state/router/receipts/{r.MID}.execution.json',b'{"lifecycle":"RECEIVED"}')
        self.assertEqual(self.run_notice(act=True)['status'],'ER_PRESENT_RECONCILE_RESULT_NO_SEND');self.assertEqual(self.calls,[])
    def test_wrong_pane_boot_or_workspace_zero_send(self):
        for key in ('pane','boot','workspace','worktree','instance'):
            old=self.route[key];self.route[key]='wrong'
            with self.assertRaisesRegex(ValueError,'RECEIVER_CHANGED'):self.run_notice(act=True)
            self.route[key]=old
        self.assertEqual(self.calls,[])
    def test_wrong_primary_during_send_no_effect(self):
        routes=[self.route,{**self.route,'instance':'new'}]
        got=r.execute(self.ref,home=self.home,act=True,route_fn=lambda:routes.pop(0),rpc_fn=self.rpc,gate_fn=lambda *a,**k:{'verdict':'ALLOW'})
        self.assertEqual(got['sendCalls'],0);self.assertIn('ROUTE_OR_ER',got['error'])
    def test_gate_preserves_other_holds(self):
        slim={'host':{'pulse':'CU_READY'},'alerts':[{'code':'WHO_OWES_ER','detail':r.DEBT,'blocks_act':True}]}
        with patch.object(gate,'_load_slim',return_value=slim),patch.object(gate,'HOME',self.home),patch('andon.andon_blocks',return_value=None):
            self.assertEqual(gate.may_act('receipt-reconcile-notice',lane='G0',target=r.MID,reconciliation=self.ref)['verdict'],'ALLOW')
            self.assertEqual(gate.may_act('receipt-reconcile-notice',lane='G0',target=r.MID)['verdict'],'BLOCK')
            self.assertEqual(gate.may_act('tty-inject',lane='G0',target=r.MID)['verdict'],'HOLD')
            self.assertEqual(gate.may_act('tty-inject',lane='G0',target=r.MID,reconciliation=self.ref)['verdict'],'HOLD')
            for code in ('ER_STALE','MEASURE_STALE','TRIAD_CLOCK_SPLIT','GATE4_BLOCKED','READY_NOT_INJECTABLE'):
                slim['alerts'].append({'code':code,'detail':'retain','blocks_act':True})
                self.assertEqual(gate.may_act('tty-inject',lane='G0',target=r.MID,reconciliation=self.ref)['verdict'],'HOLD',code)
                expected='HOLD' if code in ('MEASURE_STALE','TRIAD_CLOCK_SPLIT') else 'ALLOW'
                self.assertEqual(gate.may_act('receipt-reconcile-notice',lane='G0',target=r.MID,reconciliation=self.ref)['verdict'],expected,code)
                slim['alerts'].pop()
            slim['host']['pulse']='OFFLINE'
            self.assertEqual(gate.may_act('receipt-reconcile-notice',lane='G0',target=r.MID,reconciliation=self.ref)['verdict'],'BLOCK')
    def test_andon_preserved(self):
        with patch.object(gate,'_load_slim',return_value={}),patch.object(gate,'HOME',self.home),patch('andon.andon_blocks',return_value={'reason':'FROZEN'}):
            self.assertEqual(gate.may_act('receipt-reconcile-notice',lane='G0',target=r.MID,reconciliation=self.ref)['reason'],'FROZEN')

if __name__=='__main__':unittest.main()
