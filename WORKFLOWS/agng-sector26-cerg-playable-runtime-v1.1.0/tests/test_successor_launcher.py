import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


class SuccessorLauncherTests(unittest.TestCase):
    def test_successor_face_is_executable_not_activation(self):
        result = subprocess.run([str(ROOT / "cerg-s26"), "face"], capture_output=True, text=True, timeout=20)
        self.assertEqual(result.returncode, 0, result.stderr+result.stdout)
        body = json.loads(result.stdout)
        self.assertEqual(body["terminal"], "S26_EXECUTABLE_SUCCESSOR_NOT_ACTIVATED")
        self.assertEqual(body["version"], "1.1.0")
        self.assertFalse(body["green"])
        self.assertFalse(body["live"])

    def test_missing_admission_denied_no_fallback(self):
        for verb in ("run", "resume", "doctor"):
            with self.subTest(verb=verb):
                result = subprocess.run([str(ROOT / "cerg-s26"), verb], capture_output=True, text=True, timeout=20)
                self.assertEqual(result.returncode, 2)
                body = json.loads(result.stdout)
                self.assertEqual(body["terminal"], "CUSTODY_HOLD")
                self.assertEqual(body["effectState"], "NOT_STARTED")

    def test_ambient_namespace_cannot_replace_entrypoint(self):
        with tempfile.TemporaryDirectory() as temp:
            namespace = Path(temp) / "cerg_s26"
            namespace.mkdir()
            (namespace/"__init__.py").write_text('raise RuntimeError("MUST_NOT_IMPORT")')
            result = subprocess.run([str(ROOT / "cerg-s26"), "face"], capture_output=True, text=True,
                                    env={**os.environ, "PYTHONPATH": temp}, timeout=20)
            self.assertEqual(result.returncode, 0, result.stderr+result.stdout)
