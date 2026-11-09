#!/usr/bin/env python3
"""Launch the frozen B4 module without legacy .pth/sitecustomize overlays.

Run with the existing pinned Python 3.12 interpreter and -I -S. Dependencies
are reused from the current nest; no install, global config or old venv edit.
"""
import hashlib
import json
import sys
from pathlib import Path

if not sys.flags.no_site or not sys.flags.isolated:
    raise SystemExit("B4_LAUNCH_REQUIRES_PYTHON_I_S")
package = Path(__file__).resolve().parents[1]
root = package.parents[1]
dependency_root = root / "runtime/sector13-g-rag-op-constitutional-v2/.venv/lib/python3.12/site-packages"
sys.path[:0] = [str(package / "src"), str(dependency_root)]
from agng_grag_op import runtime
if Path(runtime.__file__).resolve() != package / "src/agng_grag_op/runtime.py":
    raise SystemExit("B4_EFFECTIVE_IMPORT_MISMATCH")
from agng_grag_op.cli import main
sys.argv.insert(1, "b4-proof")
raise SystemExit(main())
