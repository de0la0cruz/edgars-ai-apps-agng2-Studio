"""Look / coupling runners. Sequences live in sequences/cli.py so kinds stay split."""
from __future__ import annotations

from pathlib import Path
from typing import Any

from .standing import every_end_coupling
from .watch_card import watch_card


def run_capp0_courier(*, act: bool = False, key: str = "") -> dict[str, Any]:
    path = Path(key).expanduser() if key else None
    if not path or not path.is_file():
        return {
            "schema": "gbotar0.coupling/1.0",
            "ok": False,
            "name": "capp0-courier",
            "kind": "coupling",
            "green": False,
            "acted": False,
            "stop_reason": "NAME_A_FILE",
            "sentence": "capp0-courier needs --key PATH · dry first",
        }
    if not act:
        return {
            "schema": "gbotar0.coupling/1.0",
            "ok": True,
            "name": "capp0-courier",
            "kind": "coupling",
            "green": False,
            "acted": False,
            "look": True,
            "file": str(path),
            "would": f"gbotar0 capp0 send --file {path}",
            "next_verb": "STOP",
            "sentence": "LOOK courier — --act is Owner. PASTE_LANDED ≠ SIGNED",
            "never": ["fifth injector", "SIGNED from paste"],
        }
    import subprocess

    home = Path(__file__).resolve().parents[2]
    script = home / "scripts/capp0/send.sh"
    proc = subprocess.run([str(script), "--file", str(path), "--act"], capture_output=True, text=True)
    return {
        "schema": "gbotar0.coupling/1.0",
        "ok": proc.returncode == 0,
        "name": "capp0-courier",
        "kind": "coupling",
        "green": False,
        "acted": True,
        "file": str(path),
        "exit": proc.returncode,
        "stdout": (proc.stdout or "")[-2000:],
        "stderr": (proc.stderr or "")[-500:],
        "next_verb": "STOP",
        "sentence": "PASTE_LANDED ≠ SIGNED" if proc.returncode == 0 else "COMPOSER_STAGED or fail · not SIGNED",
        "never": ["fifth injector", "SIGNED from paste"],
    }


def run_wave_track(*, act: bool = False, key: str = "") -> dict[str, Any]:
    from .cursor import refresh_play_from_cursor

    play = refresh_play_from_cursor()
    return {
        "schema": "gbotar0.wave-track/1.0",
        "ok": bool(play),
        "look": True,
        "green": False,
        "play": play,
        "next_verb": "STOP",
        "jumpIsNotAct": True,
        "sentence": (play or {}).get("id") or "no cursor",
    }


def run_every_end(*, act: bool = False, key: str = "") -> dict[str, Any]:
    rec = every_end_coupling(next_exact=key or None)
    rec["acted"] = False
    return rec


def run_watch(key: str) -> dict[str, Any]:
    return watch_card(key)


__all__ = ["run_capp0_courier", "run_every_end", "run_watch", "run_wave_track"]
