import copy
import hashlib
import json
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
from copy_evidence import read_copy_evidence
from flap import classify_flap


class CopyEvidence(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.home = Path(self.tmp.name).resolve()
        self.now = datetime.now(timezone.utc)
        self.archive = self.home / "archive.tgz"
        self.archive.write_bytes(b"frozen code archive")
        sha = hashlib.sha256(self.archive.read_bytes()).hexdigest()
        size = self.archive.stat().st_size
        self.receipt = {"schema": "agng.gbotar0.copy_receipt.v1", "status": "COPY_VERIFIED",
            "tool": {"name": "CopyToBox", "ok": True}, "missList": [],
            "shaMatch": True, "bytesMatch": True,
            "source": {"host": "Edgars-Mac-mini", "path": str(self.archive),
                       "sha256": sha, "bytes": size, "preCopyVerified": True},
            "destination": {"host": "gbotar0-box", "path": "/workspace/mirrors/exact.tgz",
                            "sha256": sha, "bytes": size},
            "expected": {"sha256": sha, "bytes": size}, "measuredAtUtc": self.now.isoformat()}
        self.export = self.home / "state/mirror/EXPORT_RECEIPT.json"
        self.export.parent.mkdir(parents=True)
        self.export.write_text(json.dumps({"tarball": str(self.archive), "export_sha": sha,
            "exported_at": (self.now - timedelta(hours=5)).isoformat(), "missing": []}))
        self.pointer = self.home / "state/minilink/COPY_EVIDENCE.v1.json"
        (self.pointer.parent / "copy-evidence").mkdir(parents=True)
        self.pin(self.receipt)

    def pin(self, receipt):
        raw = json.dumps(receipt).encode()
        sha = hashlib.sha256(raw).hexdigest()
        self.record = self.pointer.parent / "copy-evidence" / (sha + ".json")
        self.record.write_bytes(raw)
        self.pointer.write_text(json.dumps({"sha256": sha}))

    def check(self):
        return read_copy_evidence(self.home, now=self.now)

    def test_verified_copy_old_export(self):
        result = self.check()
        self.assertTrue(result["ok"])
        state = classify_flap(live_panes=["M-C0"], connected=True,
            copy_to_box_last_ok=result["at"], last_export_sha="old",
            last_export_at=(self.now - timedelta(hours=5)).isoformat(), now=self.now)
        self.assertEqual(state["state"], "CU_READY")
        self.assertFalse(result["applied"])

    def test_invalid_receipt_cases(self):
        changes = [("schema", "wrong"), ("status", "SPOOLED"), ("missList", ["MISS"]),
            ("shaMatch", "true"), ("bytesMatch", False),
            ("tool", {"name": "CopyToBox", "ok": "true"}),
            ("tool", {"name": "CopyToBox", "ok": False}),
            ("measuredAtUtc", (self.now + timedelta(seconds=1)).isoformat()),
            ("measuredAtUtc", (self.now - timedelta(seconds=7201)).isoformat()),
            ("measuredAtUtc", "2026-09-16T12:00:00"), ("measuredAtUtc", True)]
        for key, value in changes:
            with self.subTest(key=key, value=value):
                r = copy.deepcopy(self.receipt); r[key] = value
                self.pin(r); self.assertFalse(self.check()["ok"])

    def test_binding_rejections(self):
        for key, value in [("host", "other-box"), ("path", "/workspace/mirrors/../bad.tgz"),
                           ("sha256", "0" * 64), ("bytes", 999), ("bytes", True)]:
            with self.subTest(key=key, value=value):
                r = copy.deepcopy(self.receipt); r["destination"][key] = value
                self.pin(r); self.assertFalse(self.check()["ok"])

    def test_corrupt_receipt(self):
        self.record.write_bytes(b"{}")
        self.assertFalse(self.check()["ok"])

    def test_changed_archive(self):
        self.archive.write_bytes(b"changed")
        self.assertFalse(self.check()["ok"])

    def test_symlink_receipt(self):
        raw = self.record.read_bytes(); self.record.unlink()
        target = self.home / "target"; target.write_bytes(raw)
        self.record.symlink_to(target)
        self.assertFalse(self.check()["ok"])

    def test_oversize_receipt(self):
        self.record.write_bytes(b" " * 65537)
        self.assertFalse(self.check()["ok"])

    def test_export_only_is_not_copy(self):
        self.pointer.unlink()
        self.assertFalse(self.check()["ok"])

    def test_surface_consumes_only_pinned_copy(self):
        import surface
        with patch.object(surface, "HOME", self.home), patch.object(surface, "load_bind", return_value={}), \
                patch.object(surface, "_mini_panes_live", return_value=["M-C0"]), patch.object(Path, "home", return_value=self.home):
            self.assertEqual(surface._mini_link_block()["flap"]["state"], "CU_READY")
            self.pointer.unlink()
            (self.pointer.parent / "LATEST.json").write_text(json.dumps({"copy_to_box_last_ok": self.now.isoformat()}))
            self.assertEqual(surface._mini_link_block()["flap"]["state"], "CU_FLAPPING")

    def test_bad_clock_cannot_become_ready(self):
        for clock in [True, None, "nonsense", "2026-09-16T12:00:00",
                      (self.now + timedelta(seconds=1)).isoformat()]:
            with self.subTest(clock=clock):
                result = classify_flap(live_panes=["M-C0"], connected=True,
                    copy_to_box_last_ok=clock, last_export_sha="fresh-export",
                    last_export_at=self.now.isoformat(), now=self.now)
                self.assertNotEqual(result["state"], "CU_READY")


if __name__ == "__main__":
    unittest.main()
