"""Host-bound runtime assembly.

The package supplies contracts and wiring. Activation supplies concrete
service adapters after all constitutional canaries pass.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path

from .orchestrator import build_graph
from .settings import load_settings


@dataclass
class BoundRuntime:
    settings: dict
    gateway: object
    orchestration_graph: object


def build_runtime(config_path: Path, request_path: Path) -> tuple[BoundRuntime, dict]:
    settings = load_settings(config_path)
    request = json.loads(request_path.read_text(encoding="utf-8"))
    raise RuntimeError(
        "Host service assembly must be generated during activation after component "
        "digests, credentials, live RASe paths, and G0 writer lease are bound."
    )
