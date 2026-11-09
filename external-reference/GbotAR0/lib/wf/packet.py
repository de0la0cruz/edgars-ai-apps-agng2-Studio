"""Atomic .wf/ write. Persist before notify. Never the reverse."""
from __future__ import annotations

import json
import os
import re
import shutil
from pathlib import Path
from typing import Any

MUST = re.compile(r"\{\{must:[^}]+\}\}|\{\{must\}\}")

TEMPLATE = """# WORK_ORDER {wo_id}

## Goal
{goal}

## Constraints
{constraints}

## Acceptance
{acceptance}

## Artifact refs
{artifacts}

## Capsule path
`.wf/capsule.json`

## Lane finish contract
On success: write `.wf/capsule.json` with `status:"success"` and **non-empty** `evidence` (path + sha or type + ref of what this hop did).
`evidence:[]` is not success. The kernel will not mark the WO done.
On failure: write `.wf/capsule.json` `{{status:"fail", evidence:[...]}}` (name the fail).
The capsule file is the signal. Do not treat chat as the work record.
No reasoning in the capsule. Named fields only. Do not invent GREEN.

## Capsule (predecessor)
`{capsule_path}`
"""


def render(wo: dict[str, Any], pred_capsules: list[dict[str, Any]]) -> str:
    fields = {
        "wo_id": wo["id"],
        "goal": wo.get("title") or wo["id"],
        "constraints": wo.get("constraints")
        or "Appearing ≠ GREEN. Do not stamp LIVE, remint, start Path-1, or lift HOLDs.",
        "acceptance": wo.get("acceptance")
        or "Write `.wf/capsule.json` with status and evidence. Do not invent GREEN.",
        "artifacts": ", ".join(
            a if isinstance(a, str) else json.dumps(a)
            for cap in pred_capsules
            for a in (cap.get("artifacts") or [])
        )
        or "(none yet)",
        "capsule_path": ".wf/capsule.json",
    }
    body = TEMPLATE.format(**fields)
    if MUST.search(body):
        raise ValueError("incomplete_template")
    return body


def atomic_write_wf(worktree: Path, *, wo: dict[str, Any], body: str, pred: dict[str, Any] | None) -> Path:
    wf = worktree / ".wf"
    prior = read_capsule(worktree) or {}
    kept_ev = list(prior.get("evidence") or [])
    kept_art = list(prior.get("artifacts") or [])
    status = "queued"
    if kept_ev and str(prior.get("status") or "") == "success":
        status = "success"
    elif kept_ev and prior.get("status"):
        status = str(prior.get("status"))
    tmp = worktree / ".wf.tmp"
    if tmp.exists():
        shutil.rmtree(tmp)
    tmp.mkdir(parents=True)
    (tmp / "WORK_ORDER.md").write_text(body, encoding="utf-8")
    cap = {
        "wo_id": wo["id"],
        "action": prior.get("action") or "implement",
        "status": status,
        "artifacts": kept_art,
        "evidence": kept_ev,
        "unlocked": wo.get("succs") or [],
        "next_hint": {"wo_id": (wo.get("succs") or [None])[0], "fields": {}},
        "predecessor": (pred or {}).get("wo_id") or prior.get("predecessor"),
    }
    (tmp / "capsule.json").write_text(json.dumps(cap, indent=2) + "\n", encoding="utf-8")
    (tmp / "CRITICAL_PATH").write_text(wo["id"] + "\n", encoding="utf-8")
    (tmp / "RECEIPT").write_text("stored\n", encoding="utf-8")
    for p in tmp.iterdir():
        if p.is_file():
            with p.open("rb") as fh:
                os.fsync(fh.fileno())
    if wf.exists():
        shutil.rmtree(wf)
    os.rename(tmp, wf)
    return wf


def read_capsule(worktree: Path) -> dict[str, Any] | None:
    p = worktree / ".wf" / "capsule.json"
    if not p.is_file():
        return None
    try:
        data = json.loads(p.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    return data if isinstance(data, dict) else None


def read_receipt(worktree: Path) -> str | None:
    p = worktree / ".wf" / "RECEIPT"
    if not p.is_file():
        return None
    return p.read_text(encoding="utf-8").strip() or None


def write_receipt(worktree: Path, state: str) -> None:
    (worktree / ".wf" / "RECEIPT").write_text(state + "\n", encoding="utf-8")
