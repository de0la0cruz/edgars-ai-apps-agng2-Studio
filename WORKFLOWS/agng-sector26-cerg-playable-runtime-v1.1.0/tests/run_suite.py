"""Offline test runner; never imports the reference prototype or starts engines."""
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REPO = ROOT.parents[1]
S13 = REPO / "WORKFLOWS/agng-sector13-g-rag-op-constitutional-v2.7.0-cerg-full-run-product"
sys.dont_write_bytecode = True
sys.path[:0] = [str(ROOT / "src"), str(S13 / "src"), str(ROOT / "tests"), str(S13 / "tests")]
if __name__ == "__main__":
    outcome = unittest.TextTestRunner(verbosity=2).run(unittest.defaultTestLoader.discover(str(ROOT / "tests"), pattern="test_*.py"))
    raise SystemExit(not outcome.wasSuccessful())
