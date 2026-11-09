import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from cerg_s26.evidence import RunStore
from cerg_s26.membrane.contracts import MembraneHold

ROOT = Path(__file__).resolve().parents[1]
REPO = ROOT.parents[1]


class BoundaryTests(unittest.TestCase):
    def test_namespace_shadow_ignored_by_isolated_entry(self):
        with tempfile.TemporaryDirectory() as temp:
            bad = Path(temp) / "agng_grag_op"
            bad.mkdir()
            (bad / "__init__.py").write_text('raise RuntimeError("SHADOW_IMPORTED")')
            response = subprocess.run([str(REPO / "bin/cerg-s26"), "face"],
                env={**os.environ, "PYTHONPATH": temp}, capture_output=True, text=True, timeout=20)
            self.assertEqual(response.returncode, 0, response.stdout + response.stderr)
            self.assertEqual(json.loads(response.stdout)["terminal"], "S26_SUCCESSOR_CONTROL_FACE_NOT_SELECTED")

    def test_live_commands_fail_closed_without_effect_or_false_green(self):
        for command in ("doctor", "run", "resume"):
            with self.subTest(command=command):
                response = subprocess.run([str(REPO / "bin/cerg-s26"), command], capture_output=True, text=True, timeout=20)
                self.assertEqual(response.returncode, 2)
                report = json.loads(response.stdout)
                self.assertFalse(report["effectsPerformed"])
                self.assertFalse(report["green"])
                self.assertIn("REAL_BACKEND_UNBOUND", report["missList"])

    def test_manifest_digest_mismatch_never_imports(self):
        response = subprocess.run([sys.executable, "-I", "-B", str(ROOT / "bootstrap.py"),
            str(ROOT / "MANIFEST.v1.json"), "0" * 64, "face"], capture_output=True, text=True, timeout=20)
        self.assertEqual(response.returncode, 2)
        self.assertEqual(json.loads(response.stdout)["terminal"], "EXECUTABLE_CLOSURE_UNVERIFIED")

    def test_import_and_constructor_have_no_writes(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp).resolve()
            before = list(root.iterdir())
            RunStore(root)
            self.assertEqual(list(root.iterdir()), before)
            with self.assertRaises(FileNotFoundError):
                RunStore(root / "uncreated")
            self.assertFalse((root / "uncreated").exists())

    def test_real_process_lock_excludes_another_process(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp).resolve()
            with RunStore(root).lock():
                code = "import fcntl,os,sys;fd=os.open(sys.argv[1],os.O_RDWR);fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB)"
                result = subprocess.run([sys.executable, "-I", "-c", code, str(root / "run.lock")], capture_output=True, timeout=10)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(b"BlockingIOError", result.stderr)

    def test_create_once_conflict_and_symlink_are_not_overwritten(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp).resolve()
            store = RunStore(root)
            first = store.write("once.json", b"first")
            self.assertEqual(store.write("once.json", b"first"), first)
            with self.assertRaises(MembraneHold):
                store.write("once.json", b"changed")
            (root / "link.json").symlink_to(root / "once.json")
            with self.assertRaises(MembraneHold):
                store.write("link.json", b"first")
            self.assertEqual((root / "once.json").read_bytes(), b"first")
