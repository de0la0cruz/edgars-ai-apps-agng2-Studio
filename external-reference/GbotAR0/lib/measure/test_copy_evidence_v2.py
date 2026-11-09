import copy
import json
from datetime import timedelta
import unittest
from measure import test_copy_evidence as fixtures
from copy_evidence_v2 import read_copy_evidence


class ExistingCopyEvidence(fixtures.CopyEvidence):
    def check(self):
        return read_copy_evidence(self.home, now=self.now)

    def existing(self):
        r = copy.deepcopy(self.receipt)
        r.update(status="COPY_VERIFIED_EXISTING", tool={"name": "CopyToBox", "ok": False, "invokedThisTurn": False})
        r['destination'].update(existedBefore=True, action="ALREADY_PRESENT_NO_COPY")
        return r

    def test_existing_bytes_not_copy_or_apply(self):
        self.pin(self.existing()); v=self.check()
        self.assertTrue(v['ok']); self.assertFalse(v['applied']); self.assertFalse(v['copyInvoked'])
        self.assertTrue(v['existingBytesReconciled'])

    def test_pull_neither_required_nor_proof(self):
        r=self.existing(); r['priorProof']={'export_sha':'WRONG'}
        self.pin(r); self.assertTrue(self.check()['ok'])
        del r['destination']; self.pin(r); self.assertFalse(self.check()['ok'])
        self.pin({'status':'COPY_VERIFIED_EXISTING','priorProof':{'export_sha':'MATCH'}})
        self.assertFalse(self.check()['ok'])

    def test_existing_missing_and_false_fields(self):
        for group,key,bad in [('destination','sha256','0'*64),('destination','bytes',True),
                ('destination','bytes',0),('destination','host','wrong'),('destination','path','/tmp/x'),
                ('destination','path','/workspace/mirrors/../x'),('destination','path','/workspace//mirrors/x'),
                ('destination','existedBefore','true'),('destination','action','COPIED_ONCE'),
                ('source','preCopyVerified',False),('tool','ok',True),('tool','ok',0),
                ('tool','invokedThisTurn',True),('tool','name','PULL')]:
            with self.subTest(group=group,key=key,bad=bad):
                r=self.existing(); r[group][key]=bad; self.pin(r); self.assertFalse(self.check()['ok'])
        for group in ['source','destination','expected','tool','measuredAtUtc']:
            r=self.existing();del r[group];self.pin(r);self.assertFalse(self.check()['ok'])

    def test_existing_clock_and_archive_changes(self):
        for at in [True,'2026-09-16T00:00:00',(self.now+timedelta(seconds=1)).isoformat(),
                   (self.now-timedelta(seconds=7201)).isoformat()]:
            r=self.existing();r['measuredAtUtc']=at;self.pin(r);self.assertFalse(self.check()['ok'])
        self.pin(self.existing());self.archive.write_bytes(b'X'*self.archive.stat().st_size)
        self.assertFalse(self.check()['ok'])

    def test_existing_export_advance_rejected(self):
        self.pin(self.existing()); e=json.loads(self.export.read_text());e['export_sha']='0'*64
        self.export.write_text(json.dumps(e));self.assertFalse(self.check()['ok'])

    def test_existing_pin_corruption_rejected(self):
        self.pin(self.existing());self.record.write_bytes(b'{}');self.assertFalse(self.check()['ok'])


if __name__ == '__main__': unittest.main()
