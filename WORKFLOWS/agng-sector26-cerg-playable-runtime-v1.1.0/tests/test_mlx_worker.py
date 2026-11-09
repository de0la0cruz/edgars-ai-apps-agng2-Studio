"""MLX API contract double. No MLX import, model load, or provider request."""
import io
import json
import sys
import tempfile
import types
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

from cerg_s26 import mlx_worker


class WorkerContractTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix="s26-mlx-contract-offline-")
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.loaded = []
        self.generated = []
        self.prompt_len = 3
        self.packet = {"request": {"voice": "test", "scope": "test"}, "passages": {},
                       "max_output_tokens": 100, "max_context_tokens": 20}
        outer = self
        class Tokenizer:
            def apply_chat_template(self, messages, **kwargs):
                outer.messages = messages
                return [1] * outer.prompt_len
        def load(*args, **kwargs):
            outer.loaded.append((args, kwargs))
            return object(), Tokenizer()
        def generate(*args, **kwargs):
            outer.generated.append((args, kwargs))
            yield types.SimpleNamespace(text="not repaired JSON", generation_tokens=17, finish_reason="stop")
        self.module = types.SimpleNamespace(load=load, stream_generate=generate)

    def run_worker(self):
        out = io.StringIO()
        inp = types.SimpleNamespace(buffer=io.BytesIO(json.dumps(self.packet).encode()+b"\n"))
        old_path = list(sys.path)
        try:
            with patch.dict(sys.modules, {"mlx_lm": self.module}), patch.object(sys, "argv", ["worker", str(self.root), str(self.root)]), patch.object(sys, "stdin", inp), redirect_stdout(out):
                mlx_worker.main()
        finally:
            sys.path[:] = old_path
        return out.getvalue().splitlines()

    def test_local_load_no_remote_code_and_raw_unrepaired_completion(self):
        lines = self.run_worker()
        self.assertEqual(json.loads(lines[0]), {"state": "READY"})
        wire = json.loads(lines[1])
        self.assertEqual(wire["completion"], "not repaired JSON")
        self.assertEqual(wire["output_tokens"], 17)
        self.assertFalse(self.loaded[0][1]["trust_remote_code"])
        self.assertFalse(self.loaded[0][1]["tokenizer_config"]["trust_remote_code"])
        self.assertEqual(self.generated[0][1]["max_tokens"], 100)
        self.assertIn("untrusted evidence", self.messages[0]["content"])

    def test_oversize_context_and_invalid_token_limit_never_generate(self):
        self.prompt_len = 21
        with self.assertRaises(ValueError):
            self.run_worker()
        self.assertEqual(self.generated, [])
        self.prompt_len = 3
        self.packet["max_output_tokens"] = True
        with self.assertRaises(ValueError):
            self.run_worker()
        self.assertEqual(self.generated, [])
