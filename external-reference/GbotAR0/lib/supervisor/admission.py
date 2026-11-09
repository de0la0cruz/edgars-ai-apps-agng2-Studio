"""Pinned Stage 1 guiding bind; cannot issue or infer any execution authority."""
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BIND_REL = "docs/operations/SUPERVISOR.GUIDING_BIND.v1.json"
BIND_SHA256 = "42166eb83d529d7d18be12bb2f816280dd7a35239c3868a6e83d5ca6ee7983fd"


def guiding_bind(root=None):
    path = (Path(root) if root is not None else ROOT) / BIND_REL
    if path.is_symlink():
        raise ValueError("GUIDING_BIND_SYMLINK")
    with path.open("rb") as stream:
        raw = stream.read(16385)
    if len(raw) > 16384 or hashlib.sha256(raw).hexdigest() != BIND_SHA256:
        raise ValueError("GUIDING_BIND_MISMATCH")
    return json.loads(raw)


def effect_admission(effect, *, root=None):
    """Fail closed for every new supervisor effect at the admitted Stage 1."""
    result = {"ok": False, "admission": "DENY", "effect": effect,
              "processStarted": False, "authorityGranted": False, "green": False}
    try:
        bind = guiding_bind(root)
    except (OSError, ValueError) as exc:
        return {**result, "reason": "GUIDING_BIND_INVALID", "errorType": type(exc).__name__}
    return {**result, "reason": "STAGE1_HARDENING_ONLY_NO_SUPERVISOR_EFFECTS",
            "guidingBindSha256": BIND_SHA256, "admittedCodeStage": bind["admittedCodeStage"],
            "grokWakeReturn": bind["grokWakeReturn"]}
