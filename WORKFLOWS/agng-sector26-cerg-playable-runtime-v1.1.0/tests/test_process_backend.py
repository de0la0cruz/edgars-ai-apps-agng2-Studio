"""Actual OS processes with deterministic fixtures, never a model canary."""
import json
import os
import sys
import tempfile
import unittest
from dataclasses import asdict
from pathlib import Path
from unittest.mock import patch

import fixtures_h5 as f
from cerg_s26.evidence import digest, ref
from cerg_s26.process_backend import ProcessBackend
from cerg_s26.membrane.contracts import MembraneHold

WORKER = Path(__file__).with_name("process_fixture.py").resolve()


def executable():
    path = Path(sys.executable).resolve()
    return {"path": str(path), "sha256": digest(path.read_bytes()), "bytes": path.stat().st_size}


def port(root, *, mode="normal", packet=None, **changes):
    exe = executable()
    holder = []
    def residents(pid):
        child = holder[0].process
        return (str(pid),) if pid is not None and child and child.poll() is None else ()
    values = dict(argv=[exe["path"], "-I", "-S", "-B", str(WORKER), mode],
        executable_ref=exe, worker_ref=ref(WORKER), cwd=root, timeout_seconds=3,
        preflight=lambda: None, residents=residents, packet=packet if packet is not None else {"ok": True})
    values.update(changes)
    backend = ProcessBackend(**values)
    holder.append(backend)
    return backend


class ProcessTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix="s26-process-offline-")
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()

    def run_port(self, backend):
        pid = backend.start()
        try:
            return backend.generate_raw(None)
        finally:
            backend.stop(pid)

    def test_constructor_inert_and_actual_process_single_use(self):
        p = port(self.root)
        self.assertIsNone(p.process)
        self.assertEqual(list(self.root.iterdir()), [])
        self.assertEqual(json.loads(self.run_port(p)), {"ok": True})
        self.assertTrue(p.observed_gone(str(p.process.pid)))
        with self.assertRaises(MembraneHold):
            p.start()
        with self.assertRaises(MembraneHold):
            p.generate_raw(None)
        self.assertEqual(p.calls, 1)

    def test_no_credentials_or_ambient_pythonpath(self):
        with patch.dict(os.environ, {"API_KEY": "must-not-propagate", "PYTHONPATH": "/invalid", "OPENAI_API_KEY": "secret"}):
            body = json.loads(self.run_port(port(self.root, mode="environment")))
        self.assertNotIn("API_KEY", body)
        self.assertNotIn("OPENAI_API_KEY", body)
        self.assertNotIn("PYTHONPATH", body)
        self.assertEqual(body["HF_HUB_OFFLINE"], "1")

    def test_no_ready_and_timeout_cleanup(self):
        for mode in ("no-ready", "timeout"):
            with self.subTest(mode=mode):
                p = port(self.root, mode=mode, timeout_seconds=1)
                with self.assertRaises(MembraneHold):
                    p.start()
                self.assertTrue(p.observed_gone(str(p.process.pid)))

    def test_partial_overflow_stderr_bounded_and_unloaded(self):
        for mode in ("partial", "overflow", "stderr"):
            with self.subTest(mode=mode):
                p = port(self.root, mode=mode, timeout_seconds=1, output_limit=1024)
                with self.assertRaises(MembraneHold):
                    self.run_port(p)
                self.assertLessEqual(len(p.raw), 1024)
                self.assertTrue(p.observed_gone(str(p.process.pid)))
                if mode == "partial":
                    self.assertIn(b"partial", p.raw)

    def test_preflight_and_hash_drift_never_spawn(self):
        p = port(self.root, preflight=lambda: (_ for _ in ()).throw(MembraneHold("RESOURCE_HOLD", "fixture")))
        with self.assertRaises(MembraneHold):
            p.start()
        self.assertIsNone(p.process)
        p = port(self.root)
        p.worker_ref = {**p.worker_ref, "sha256": "0" * 64}
        with self.assertRaises(MembraneHold):
            p.start()
        self.assertIsNone(p.process)

    def test_nonzero_length_and_duplicate_keys_rejected_after_raw(self):
        attempt = asdict(f.GenerationAttempt("EXACT_RESULT", f.draft(), output_tokens=1))
        wire = {"completion": json.dumps(attempt), "output_tokens": 180, "finish_reason": "stop"}
        p = port(self.root, mode="nonzero", packet=wire)
        raw = self.run_port(p)
        with self.assertRaises(MembraneHold):
            p.decode(raw)
        p = port(self.root, packet=wire)
        raw = self.run_port(p)
        self.assertEqual(p.decode(raw).output_tokens, 180)
        with self.assertRaises(MembraneHold):
            p.decode(json.dumps({**wire, "finish_reason": "length"}).encode())
        with self.assertRaises(ValueError):
            p.decode(b'{"completion":"x","completion":"y"}')

    def test_midflight_guard_and_prompt_bound_stop_before_send(self):
        p = port(self.root)
        pid = p.start()
        p.preflight = lambda: (_ for _ in ()).throw(MembraneHold("RESOURCE_HOLD", "fixture"))
        try:
            with self.assertRaises(MembraneHold):
                p.generate_raw(None)
        finally:
            p.stop(pid)
        self.assertEqual(p.calls, 0)
        self.assertTrue(p.observed_gone(pid))
        p = port(self.root, packet={"oversize": "x" * 1024 * 1024})
        with self.assertRaises(MembraneHold):
            self.run_port(p)
        self.assertEqual(p.calls, 0)
