#!/usr/bin/env python3
"""Run this entire package's tests with network connections forbidden.

The MLX fixture uses the local Metal device, but all embedding/generation model
responses are explicit test doubles. No model, daemon or durable store is run.
"""
import io
import json
import sys
import time
import unittest
from pathlib import Path

package = Path(__file__).resolve().parents[1]
root = package.parents[1]
sys.path[:0] = [str(package / "src"), str(package / "tests"),
               str(root / "runtime/sector13-g-rag-op-constitutional-v2/.venv/lib/python3.12/site-packages")]
attempts = []


def guard(event, args):
    if event in {"socket.connect", "socket.getaddrinfo"}:
        attempts.append(event)
        raise RuntimeError("OFFLINE_TEST_NETWORK_FORBIDDEN")


sys.addaudithook(guard)
started = time.monotonic()
suite = unittest.defaultTestLoader.discover(str(package / "tests"))
log = io.StringIO()
result = unittest.TextTestRunner(stream=log, verbosity=1).run(suite)
report = {"status": "OFFLINE_TESTS_PASS" if result.wasSuccessful() else "OFFLINE_TESTS_FAILED",
          "tests": result.testsRun, "failures": len(result.failures), "errors": len(result.errors),
          "skipped": len(result.skipped), "networkConnectionAttempts": len(attempts),
          "modelCalls": 0, "liveB4Pass": False, "elapsedSeconds": time.monotonic() - started}
print(json.dumps(report, sort_keys=True))
if not result.wasSuccessful():
    # These are repository-owned fixtures, not live source/candidate output.
    print(log.getvalue(), file=sys.stderr)
raise SystemExit(not result.wasSuccessful())
