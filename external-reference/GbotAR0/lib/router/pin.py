"""LOOK pin: hash, optional JSON assert, optional exclusive listing. No act."""
from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Any

from .decision import decision


def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def _parse_expect_val(raw: str) -> Any:
    text = raw.strip()
    low = text.lower()
    if low in {"null", "none"}:
        return None
    if low == "true":
        return True
    if low == "false":
        return False
    if text.startswith("{") or text.startswith("["):
        return json.loads(text)
    try:
        if "." in text:
            return float(text)
        return int(text)
    except ValueError:
        return text


def _walk(obj: Any, key: str) -> Any:
    cur = obj
    for part in key.split("."):
        if isinstance(cur, dict):
            cur = cur.get(part)
        else:
            raise KeyError(key)
    return cur


def _only_entries(dir_path: Path) -> list[str]:
    return sorted(p.name for p in dir_path.iterdir() if p.name and not p.name.startswith("."))


def pin(
    path: str | Path,
    *,
    expect: str | None = None,
    asserts: list[str] | None = None,
    only_dir: str | Path | None = None,
    only_name: str | None = None,
) -> dict[str, Any]:
    target = Path(path).expanduser()
    misses: list[str] = []
    digest = None
    if not target.exists():
        misses.append(f"ABSENT {target}")
    elif target.is_file() and expect:
        digest = _sha256(target)
        want = expect.strip().lower()
        if not digest.startswith(want) and digest != want:
            misses.append(f"SHA {digest[:16]}… ≠ {want}")
    elif expect and target.is_dir():
        misses.append("EXPECT_ON_DIR")

    assert_hits: list[dict[str, Any]] = []
    if asserts and target.is_file():
        try:
            blob = json.loads(target.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as exc:
            misses.append(f"JSON {exc}")
            blob = None
        if isinstance(blob, dict):
            for spec in asserts:
                if "=" not in spec:
                    misses.append(f"ASSERT_SYNTAX {spec}")
                    continue
                key, raw = spec.split("=", 1)
                want = _parse_expect_val(raw)
                try:
                    got = _walk(blob, key)
                except KeyError:
                    misses.append(f"ASSERT_MISSING {key}")
                    continue
                if got != want:
                    misses.append(f"ASSERT {key}={got!r} ≠ {want!r}")
                else:
                    assert_hits.append({"key": key, "value": got})

    only_names: list[str] | None = None
    if only_dir and only_name:
        folder = Path(only_dir).expanduser()
        if not folder.is_dir():
            misses.append(f"ONLY_DIR_ABSENT {folder}")
        else:
            only_names = _only_entries(folder)
            if only_names != [only_name]:
                misses.append(f"ONLY {only_names} ≠ [{only_name}]")

    match = not misses
    if match:
        try:
            from spine.cursor import advance_after_pin

            advance_after_pin(target)
        except Exception:
            pass
    card = decision(
        identity=str(target),
        provenance="sha256" if digest else ("assert" if asserts else "pin"),
        lifecycle="MATCH" if match else "MISMATCH",
        next_verb="STOP",
        stop_reason=None if match else misses[0],
        expect=expect,
        sha256=digest,
        asserts=assert_hits,
        only=only_names,
        misses=misses,
        match=match,
    )
    card["ok"] = match
    card["sentence"] = "MATCH" if match else f"MISMATCH · {misses[0]}"
    return card
